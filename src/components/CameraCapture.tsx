'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { cameraErrorMessage } from '../camera';
import { distrustGpu, loadFaceDetector } from '../face';
import { CENTER_FRAME, FRAME_COUNT, FRAME_INTERVAL_MS, LIVENESS_MOVES, MAX_FRAME_BYTES, MOVE_FRAME, type LivenessResult, type LivenessStep } from '../liveness';
import Icon from './Icon';
import AttendanceAnimation from './AttendanceAnimation';

export interface GeoFix { lat: number; lng: number; accuracy: number }

interface Props {
  /** One selfie with on-device face detection instead of the server's movement prompts. */
  basic?: boolean;
  action: 'in' | 'out';
  shiftId?: number;
  preview?: boolean;
  /** Latest location fix, or null while still locating. */
  location: GeoFix | null;
  busy: boolean;
  saved: boolean;
  onLoaderReady: () => void;
  onCapture: (photo: Blob, faceScore: number, ticket?: string) => void;
  onCancel: () => void;
}

type FaceState =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'many' }
  | { kind: 'far' }
  | { kind: 'ok'; score: number };

const FACE_MESSAGES: Record<FaceState['kind'], string> = {
  loading: 'Starting face check…',
  none: 'Fit your face in the oval',
  many: 'Only you in the photo, please',
  far: 'Move a little closer',
  ok: 'Ready to start face verification',
};

const MIN_SCORE = 0.7;
const MIN_FACE_WIDTH = 0.18; // fraction of frame width
const MAX_SIDE = 640;
/** A GPU detector that has seen no face at all for this long is retried on the CPU: it can fail without an error. */
const GPU_SILENT_MS = 2500;
/** The server refuses a less accurate fix (MAX_GPS_ACCURACY_M in worker/attendance.ts), so wait for a better one. */
const MAX_ACCURACY_M = 100;

function showStep(step: LivenessStep, instruction: string) {
  return `Step ${step.step + 1} of ${step.total} · ${instruction}`;
}

async function captureStep(video: HTMLVideoElement, step: LivenessStep, signal: AbortSignal, show: (message: string) => void) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not read the camera. Try again.');
  const form = new FormData();
  form.set('nonce', step.nonce);
  let lastFrame: Blob | undefined;
  let lastVideoTime = -1;
  show(showStep(step, 'Face the camera'));
  for (let i = 0; i < FRAME_COUNT; i++) {
    const started = performance.now();
    signal.throwIfAborted();
    if (document.hidden || video.readyState < 2 || video.currentTime === lastVideoTime) {
      throw new Error('Camera capture was interrupted. Keep the app open and try again.');
    }
    lastVideoTime = video.currentTime;
    if (i === MOVE_FRAME) show(showStep(step, LIVENESS_MOVES[step.move]));
    if (i === CENTER_FRAME) show(showStep(step, 'Face the camera again'));
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const frame = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.78));
    if (!frame || frame.type !== 'image/jpeg' || frame.size > MAX_FRAME_BYTES) {
      throw new Error('Could not capture a camera frame. Try again.');
    }
    form.append('frame', frame, 'frame.jpg');
    lastFrame = frame;
    if (i < FRAME_COUNT - 1) await new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, FRAME_INTERVAL_MS - (performance.now() - started))));
  }
  show(showStep(step, 'Checking your movement…'));
  const result = await api<LivenessResult>(`/api/attendance/liveness/${step.id}`, { method: 'POST', body: form, signal });
  return { result, frame: lastFrame! };
}

const SELFIE_MAX_SIDE = 960;

/** The current camera frame as a JPEG selfie. */
async function snapshot(video: HTMLVideoElement): Promise<Blob> {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, SELFIE_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not read the camera. Try again.');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const photo = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!photo || photo.type !== 'image/jpeg') throw new Error('Could not take the photo. Try again.');
  return photo;
}

export default function CameraCapture({ basic = false, action, shiftId, preview = false, location, busy, saved, onLoaderReady, onCapture, onCancel }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [retry, setRetry] = useState('');
  const [face, setFace] = useState<FaceState>(preview ? { kind: 'ok', score: .96 } : { kind: 'loading' });
  const faceRef = useRef<FaceState>(face);
  const attempt = useRef<AbortController | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const [light, setLight] = useState(false);
  const toggleLight = () => {
    const next = !light;
    setLight(next);
    const track = trackRef.current;
    const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
    if (track && caps?.torch) track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] }).catch(() => {});
  };

  useEffect(() => {
    if (preview) return;
    let stream: MediaStream | null = null;
    let raf = 0;
    let cancelled = false;
    let lastRun = 0;

    const update = (s: FaceState) => {
      const prev = faceRef.current;
      faceRef.current = s;
      if (prev.kind !== s.kind) setFace(s);
    };

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('This browser cannot use the camera. On iPhone, open the app in Safari.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 960 } },
          audio: false,
        });
      } catch (err) {
        setError(cameraErrorMessage(err));
        return;
      }
      if (cancelled) return stream.getTracks().forEach((t) => t.stop());
      trackRef.current = stream.getVideoTracks()[0] ?? null;
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play().catch(() => {});

      let detector: Awaited<ReturnType<typeof loadFaceDetector>>;
      try {
        detector = await loadFaceDetector();
      } catch {
        setError('Could not load the face check. Check your connection and try again.');
        return;
      }
      if (cancelled) return;

      let onCpu = false;
      // 'silent': the GPU detector ran but never saw a face, so the CPU one took over to find out which is right.
      let gpu: 'untested' | 'works' | 'silent' = 'untested';
      let firstRun = 0;
      const switchToCpu = () => {
        cancelAnimationFrame(raf);
        onCpu = true;
        loadFaceDetector(true).then((cpu) => { if (cancelled) return; detector = cpu; raf = requestAnimationFrame(loop); })
          .catch(() => { if (!cancelled) setError('Could not load the face check. Check your connection and try again.'); });
      };
      const loop = (t: number) => {
        raf = requestAnimationFrame(loop);
        if (attempt.current || t - lastRun < 150 || video.readyState < 2 || !video.videoWidth) return;
        lastRun = t;
        firstRun ||= t;
        let faces;
        try {
          faces = detector.detectForVideo(video, t).detections;
        } catch {
          // A GPU detector can load yet fail on the first frame (WebGL blocked or lost). Retry once on the CPU;
          // if that fails too, say so instead of leaving the person stuck on "Starting face check…".
          if (onCpu) { cancelAnimationFrame(raf); setError('The face check can’t run on this phone. Update “Android System WebView” from the Play Store, then try again.'); return; }
          switchToCpu();
          return;
        }
        if (faces.length > 0) {
          if (!onCpu) gpu = 'works';
          else if (gpu === 'silent') { gpu = 'works'; distrustGpu(); }
        } else if (!onCpu && gpu === 'untested' && t - firstRun > GPU_SILENT_MS) {
          gpu = 'silent';
          switchToCpu();
          return;
        }
        if (faces.length === 0) return update({ kind: 'none' });
        if (faces.length > 1) return update({ kind: 'many' });
        const score = faces[0].categories[0]?.score ?? 0;
        const width = (faces[0].boundingBox?.width ?? 0) / video.videoWidth;
        if (score < MIN_SCORE) return update({ kind: 'none' });
        if (width < MIN_FACE_WIDTH) return update({ kind: 'far' });
        update({ kind: 'ok', score });
      };
      raf = requestAnimationFrame(loop);
    };
    // Start on the next tick so React StrictMode's throwaway first mount never calls getUserMedia.
    // Two overlapping camera requests crash Capacitor's Android permission handler.
    const timer = window.setTimeout(start, 0);

    return () => {
      window.clearTimeout(timer);
      cancelled = true;
      attempt.current?.abort();
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [preview]);

  const capture = async () => {
    const video = videoRef.current;
    const state = faceRef.current;
    if (attempt.current || busy || !location || location.accuracy > MAX_ACCURACY_M || state.kind !== 'ok') return;
    if (preview) { onCapture(new Blob(), state.score); return; }
    if (!video || !video.videoWidth) return;
    if (basic) {
      setRetry('');
      try { onCapture(await snapshot(video), state.score); } catch (err) { setRetry(err instanceof Error ? err.message : 'Could not take the photo. Try again.'); }
      return;
    }
    const controller = new AbortController();
    attempt.current = controller;
    const signal = controller.signal;
    setRetry('');
    setPrompt('Starting face verification…');
    try {
      let step = await api<LivenessStep>('/api/attendance/liveness', {
        method: 'POST', body: JSON.stringify({ action, shiftId }), signal,
      });
      for (;;) {
        const { result, frame } = await captureStep(video, step, signal, setPrompt);
        signal.throwIfAborted();
        if ('ticket' in result) {
          onCapture(frame, result.faceScore, result.ticket);
          return;
        }
        step = result.next;
      }
    } catch (err) {
      if (!signal.aborted) setRetry(err instanceof Error ? err.message : 'Face verification failed. Try again.');
    } finally {
      attempt.current = null;
      if (!signal.aborted) setPrompt('');
    }
  };

  if (error) {
    return (
      <div className="camera-error">
        <p className="error" role="alert">{error}</p>
        <button autoFocus className="btn secondary" onClick={onCancel}>Back to attendance</button>
      </div>
    );
  }

  const located = !!location && location.accuracy <= MAX_ACCURACY_M;
  const ready = face.kind === 'ok' && located && !busy && !prompt;
  return (
    <div className={`camera${light ? ' front-light' : ''}`} aria-busy={busy}>
      <div className="camera-topbar">
        <button autoFocus className="round-button" onClick={onCancel} disabled={busy} aria-label="Back to attendance"><Icon name="close" size={22} /></button>
        <span className="camera-title">{action === 'out' ? 'Clock out' : 'Clock in'}</span>
        <button className="round-button" onClick={toggleLight} aria-pressed={light} aria-label={light ? 'Turn light off' : 'Turn light on'}><Icon name="flash" size={20} /></button>
      </div>
      <div className={`camera-frame ${face.kind === 'ok' ? 'good' : ''}`}>
        {preview ? <div className="preview-camera"><Icon name="camera" size={48} /><p>Camera preview</p><span>No camera or location access is used.</span></div> : <video ref={videoRef} playsInline muted autoPlay />}
        {!preview && !busy && <div className="face-guide" aria-hidden />}
        {busy && <div className="camera-saving" role="status"><AttendanceAnimation kind="loader" onReady={onLoaderReady} /><p>{saved ? 'Attendance saved' : 'Saving attendance…'}</p></div>}
      </div>
      <div className="camera-bottom">
        {!preview && <p className="camera-instruction" aria-live="polite">{busy ? (saved ? 'Attendance saved' : 'Saving attendance…') : prompt || (basic ? 'Look at the camera, then take your selfie.' : 'Follow four short camera prompts.')}</p>}
        <div className="camera-status" aria-live="polite">
          {!(prompt || busy) && <span className={`chip ${face.kind === 'ok' ? 'ok' : ''}`}>{preview ? 'Sample face check ready' : basic && face.kind === 'ok' ? 'Face found' : FACE_MESSAGES[face.kind]}</span>}
          <span className={`chip ${located ? 'ok' : ''}`}><Icon name="pin" size={13} />{!location ? 'Locating…' : located ? `±${Math.round(location.accuracy)} m` : `±${Math.round(location.accuracy)} m · move near a window`}</span>
        </div>
        {retry && <p className="error" role="alert">{retry}</p>}
        {preview
          ? <button className="capture-button" disabled={!ready} onClick={capture} aria-label={`Take sample photo and clock ${action}`} />
          : <button className="btn primary" disabled={!ready} onClick={capture}>{basic ? `Take selfie and clock ${action}` : retry ? 'Try face check again' : 'Start face check'}</button>}
      </div>
    </div>
  );
}
