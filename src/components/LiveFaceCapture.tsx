'use client';

import { useEffect, useRef, useState } from 'react';
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { blinkWatch, EYES_OPEN } from '../blink';
import { cameraErrorMessage, faceCheckFailedMessage } from '../camera';
import { distrustGpu, landmarkerInfo, loadFaceLandmarker } from '../face';
import { analyzeFace, engineInfo, FaceFilesError, loadFaceEngine, readFace, type FaceReading } from '../face-engine';
import { faceClarity, faceSimilarity, MIN_CLARITY, MIN_LIVE, MIN_POSE_MATCH, MIN_REAL } from '../face-scan';
import { traceFace } from '../face-trace';
import type { GeoFix } from './CameraCapture';
import { iosMode } from '../phone-app';
import AttendanceAnimation from './AttendanceAnimation';
import Icon from './Icon';

/**
 * Basic-mode face check, all on the phone (FACE_CHECK_MODE=basic):
 * - `enroll`: a one-time scan: look straight, turn to one side, then the other, close and open the eyes, look straight.
 *   A printed photo or a still on a screen cannot do these on cue, so the stored scan comes from a live person.
 * - `in`/`out`: look at the camera and blink once. The photo is taken as the eyes open again, so it always shows the face
 *   that blinked. A picture cannot blink, and the anti-spoofing models alone let most pictures through.
 * Kept frames go through Human's face embedding, anti-spoofing and liveness models, and the Worker matches them against
 * the employee's saved scan.
 */

export interface FaceCaptureResult { photo: Blob; faceScore: number; embeddings: number[][]; real: number; live: number }

interface Props {
  purpose: 'enroll' | 'in' | 'out';
  /** Latest fix for the attendance punch, including the initial face scan. */
  location: GeoFix | null;
  busy: boolean;
  /** Why the server turned down the last picture. The camera stays open so the person can try again at once. */
  refused?: string;
  onCapture: (result: FaceCaptureResult) => void;
  onCancel: () => void;
}

/** `turn-1` accepts either side; `turn-2` must go the opposite way. */
type Step = 'center' | 'turn-1' | 'turn-2' | 'blink' | 'final';

const INSTRUCTIONS: Record<Step, string> = {
  center: 'Look straight at the camera',
  'turn-1': 'Turn your head to one side',
  'turn-2': 'Now turn your head to the other side',
  blink: 'Close your eyes, then open them',
  final: 'Look straight at the camera',
};

const TIMEOUT_MESSAGES: Record<Step, string> = {
  center: 'Look straight at the camera with your eyes open, then try again.',
  'turn-1': 'We didn’t see your head turn. Turn it further, as if looking over your shoulder.',
  'turn-2': 'We didn’t see you turn to the other side. Turn your head the other way, a little further.',
  blink: 'We didn’t see your eyes close. Close them fully for about a second, then open them.',
  final: 'Look straight at the camera with your eyes open, then try again.',
};

const stepsFor = (purpose: Props['purpose']): Step[] => purpose === 'enroll'
  ? ['center', 'turn-1', 'turn-2', 'blink', 'final']
  : ['center', 'blink'];

/** Frames kept for the face embedding, in the order the server expects them (front-facing scan pose first). */
const KEEP: Record<'enroll' | 'clock', Step[]> = { enroll: ['final', 'turn-1', 'turn-2'], clock: ['blink'] };

// MediaPipe gives head angles in degrees and a trained 0–1 blink score, so these need little tuning.
const MIN_FACE_SIZE = 0.25;
const CENTER_DEG = 12;
const TURN_DEG = 22;
/** At clock-in the eyes must open this soon after they were last shut, so nothing can be swapped in between. */
const BLINK_OPENS_MS = 1000;
/** Tracking runs on a small copy of each frame: MediaPipe resizes to its own model size anyway, and copying a
 * full-resolution frame was most of the cost on mid-range phones. */
const TRACK_WIDTH = 360;
const HOLD_FRAMES = 3;
/** Between attempts the camera only has to notice a face, so it looks ten times a second instead of at every frame. */
const IDLE_EVERY_MS = 100;
const LOST_MS = 1000;
/** At clock-in, someone passing behind or a mirror may add a second face for a moment. Longer than this ends the check. */
const CROWD_MS = 1000;
/** A blink not seen after this long gets a clearer instruction instead of silence until the step times out. */
const BLINK_HELP_MS = 4000;
const STEP_TIMEOUT_MS = 15_000;
const GPU_SILENT_MS = 2500;
const MAX_ACCURACY_M = 100;
/** An iPhone with Precise Location off reports a circle of several kilometres and never gets better. */
const ROUGH_LOCATION_M = 1000;
/** A longer pause between two frames means the phone was busy, so it does not count as time the person took. */
const FROZEN_MS = 400;
/** Eyes tilted further than this mean the picture itself lies on its side (some iPhones do this in Home Screen apps). */
const SIDEWAYS_DEG = 45;
const SIDEWAYS_LOOKS = 4;
const PHOTO_MAX_SIDE = 720;
const EMBEDDING_DECIMALS = 1e5;

type Phase = { kind: 'loading' } | { kind: 'ready' } | { kind: 'running'; step: number } | { kind: 'checking'; downloading?: boolean };

const LOAD_FAILED = 'Could not load the face check. Check your connection and try again.';

/** Draws the frame upright, `turn` degrees clockwise from how the camera delivered it. */
const drawUpright = (canvas: HTMLCanvasElement, video: HTMLVideoElement, turn: number) => {
  const context = canvas.getContext('2d')!;
  const onSide = turn % 180 !== 0;
  const [width, height] = onSide ? [canvas.height, canvas.width] : [canvas.width, canvas.height];
  context.setTransform(1, 0, 0, 1, canvas.width / 2, canvas.height / 2);
  context.rotate((turn * Math.PI) / 180);
  context.drawImage(video, -width / 2, -height / 2, width, height);
  context.setTransform(1, 0, 0, 1, 0, 0);
};
const uprightSize = (video: HTMLVideoElement, turn: number) =>
  (turn % 180 ? [video.videoHeight, video.videoWidth] : [video.videoWidth, video.videoHeight]);

const debugOn = () => { try { return !!localStorage.getItem('studio99.faceDebug'); } catch { return false; } };

export default function LiveFaceCapture({ purpose, location, busy, refused, onCapture, onCancel }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const meterRef = useRef<HTMLSpanElement>(null);
  const tracker = useRef<FaceLandmarker | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [steps, setSteps] = useState<Step[]>(() => stepsFor(purpose));
  const [faceOk, setFaceOk] = useState(false);
  const [hint, setHint] = useState('');
  const [retry, setRetry] = useState('');
  const run = useRef<{ cancel: boolean } | null>(null);
  const trace = useRef<ReturnType<typeof traceFace> | null>(null);
  const trackCanvas = useRef<HTMLCanvasElement | null>(null);
  const enroll = purpose === 'enroll';
  /** Clockwise degrees that bring the camera picture upright. Zero except on iPhones that deliver it sideways. */
  const turn = useRef(0);
  const [preview, setPreview] = useState<React.CSSProperties>();

  /** Runs the tracker on a downscaled copy of the current frame. */
  const track = (detector: FaceLandmarker, video: HTMLVideoElement, t: number) => {
    const canvas = (trackCanvas.current ??= document.createElement('canvas'));
    const [fullWidth, fullHeight] = uprightSize(video, turn.current);
    const height = Math.round((fullHeight / fullWidth) * TRACK_WIDTH);
    if (canvas.width !== TRACK_WIDTH || canvas.height !== height) { canvas.width = TRACK_WIDTH; canvas.height = height; }
    drawUpright(canvas, video, turn.current);
    return detector.detectForVideo(canvas, t);
  };
  const located = !!location && location.accuracy <= MAX_ACCURACY_M;

  // Camera and tracker. Between attempts a light loop shows whether one face is in view.
  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    let raf = 0;
    loadFaceEngine().catch(() => {}); // Human is only needed at the end; fetch it while the person follows the prompts
    const start = async () => {
      trace.current = traceFace(purpose);
      if (!navigator.mediaDevices?.getUserMedia) return setError('This browser cannot use the camera. On iPhone, open Studio99 from your Home Screen.');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 960 } }, audio: false });
      } catch (err) {
        return setError(cameraErrorMessage(err));
      }
      if (cancelled) return stream.getTracks().forEach((t) => t.stop());
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play().catch(() => {});
      try {
        tracker.current = await loadFaceLandmarker();
      } catch {
        return setError(LOAD_FAILED);
      }
      if (cancelled) return;
      setPhase((p) => (p.kind === 'loading' ? { kind: 'ready' } : p));
      trace.current?.at('ready');
      let onCpu = false;
      let gpu: 'untested' | 'works' | 'silent' = 'untested';
      let firstRun = 0;
      let lastFrame = -1;
      let lastLook = 0;
      let sideways = 0;
      const idle = (t: number) => {
        raf = requestAnimationFrame(idle);
        if (run.current || !tracker.current || video.readyState < 2 || !video.videoWidth) return;
        if (lastFrame === video.currentTime || t - lastLook < IDLE_EVERY_MS) return;
        lastLook = t;
        lastFrame = video.currentTime;
        firstRun ||= t;
        let result;
        try {
          result = track(tracker.current, video, t);
        } catch {
          if (onCpu) { cancelAnimationFrame(raf); setError(faceCheckFailedMessage()); return; }
          onCpu = true;
          tracker.current = null;
          loadFaceLandmarker(true).then((cpu) => { if (!cancelled) tracker.current = cpu; }).catch(() => setError(LOAD_FAILED));
          return;
        }
        const count = result.faceLandmarks.length;
        if (count > 0) {
          if (!onCpu) gpu = 'works';
          else if (gpu === 'silent') { gpu = 'works'; distrustGpu(); }
        } else if (!onCpu && gpu === 'untested' && t - firstRun > GPU_SILENT_MS) {
          // Some phones load the GPU tracker and then see nothing through it, with no error to catch.
          gpu = 'silent';
          onCpu = true;
          tracker.current = null;
          loadFaceLandmarker(true).then((cpu) => { if (!cancelled) tracker.current = cpu; }).catch(() => setError(LOAD_FAILED));
          return;
        }
        const canvas = trackCanvas.current!;
        const face = count === 1 ? readFace(result, 0, canvas.height / canvas.width) : null;
        sideways = iosMode() && face && Math.abs(face.tilt) > SIDEWAYS_DEG ? sideways + 1 : 0;
        // No prompt can succeed on a sideways picture, so the scan waits until it is upright.
        if (sideways && sideways < SIDEWAYS_LOOKS) return setFaceOk(false);
        if (sideways) {
          sideways = 0;
          turn.current = (((turn.current - Math.round(face!.tilt / 90) * 90) % 360) + 360) % 360;
          const frame = video.parentElement!;
          const onSide = turn.current % 180 !== 0;
          setPreview(turn.current ? {
            position: 'absolute', left: '50%', top: '50%', maxWidth: 'none',
            width: onSide ? frame.clientHeight : frame.clientWidth, height: onSide ? frame.clientWidth : frame.clientHeight,
            transform: `translate(-50%, -50%) scaleX(-1) rotate(${turn.current}deg)`,
          } : undefined);
          return;
        }
        setFaceOk(!!face && face.size >= MIN_FACE_SIZE);
        setHint(count > 1 ? 'Only you in view, please' : !face ? 'Fit your face in the oval' : face.size < MIN_FACE_SIZE ? 'Move a little closer' : '');
      };
      raf = requestAnimationFrame(idle);
    };
    // Next tick, so React StrictMode's throwaway mount never opens the camera (it crashes Capacitor's permission handler).
    const timer = window.setTimeout(start, 0);
    return () => {
      window.clearTimeout(timer);
      cancelled = true;
      if (run.current) run.current.cancel = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      trace.current?.closed();
    };
  }, []);

  /** Copies the current video frame so the photo and its analysis come from the same pixels. */
  const grab = (video: HTMLVideoElement) => {
    const canvas = document.createElement('canvas');
    const [width, height] = uprightSize(video, turn.current);
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    drawUpright(canvas, video, turn.current);
    return canvas;
  };

  const meter = (share: number) => {
    if (meterRef.current) meterRef.current.style.transform = `scaleX(${Math.max(0, Math.min(1, share))})`;
  };

  const begin = async () => {
    const video = videoRef.current;
    if (!video || !tracker.current || run.current || busy || !located || !faceOk) return;
    const token = { cancel: false };
    run.current = token;
    // The server turned down the last picture, so this is a new check with a trace of its own.
    if (trace.current?.over) trace.current = traceFace(purpose);
    const sequence = stepsFor(purpose);
    setSteps(sequence);
    setRetry('');
    const keep = KEEP[enroll ? 'enroll' : 'clock'];
    /** The front-facing frame that becomes the photo and carries the anti-spoofing and liveness scores. */
    const photoStep: Step = enroll ? 'final' : 'blink';
    // The first face match on an iPhone stops the page for seconds while Safari prepares the models. In the middle of the
    // prompts that looks stuck and can lose the face, so there it runs after the last prompt.
    const matchAtEnd = !!iosMode();
    let engineFailed: unknown;
    const results: Partial<Record<Step, () => ReturnType<typeof analyzeFace>>> = {};
    let photoReady: Promise<Blob | null> | undefined;
    let baseYaw = 0;
    let baseBlink = 0.15; // the person's own open-eye blink score, measured while they look straight (blink.ts)
    let firstTurn = 0; // which side turn-1 went (+1 or -1)
    const debug = debugOn();
    const fail = (message: string) => { throw new Error(message); };
    const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

    try {
      for (let index = 0; index < sequence.length; index++) {
        const step = sequence[index];
        setPhase({ kind: 'running', step: index });
        trace.current?.at(step);
        setHint('');
        meter(0);
        let started = performance.now();
        let lastSeen = started;
        let lastTick = started;
        let lastTime = -1;
        let held = 0;
        let frames = 0;
        let spent = 0;
        let crowdedSince = 0;
        const eyes = blinkWatch(baseBlink, enroll ? Infinity : BLINK_OPENS_MS);
        const center: number[] = [];
        const openEyes: number[] = [];
        for (;;) {
          if (token.cancel) return;
          if (document.hidden) fail('The camera was interrupted. Keep the app open and try again.');
          if (performance.now() - started > STEP_TIMEOUT_MS) fail(TIMEOUT_MESSAGES[step]);
          const t = await nextFrame();
          const pause = performance.now() - lastTick;
          if (pause > FROZEN_MS) { started += pause; lastSeen += pause; if (crowdedSince) crowdedSince += pause; }
          lastTick = performance.now();
          const detector = tracker.current;
          if (!detector || video.readyState < 2 || video.currentTime === lastTime) continue;
          lastTime = video.currentTime;
          const before = performance.now();
          const result = track(detector, video, t);
          spent += performance.now() - before;
          frames++;
          if (result.faceLandmarks.length > 1) {
            crowdedSince ||= performance.now();
            // The one-time scan stays strict: nobody may take over partway through it.
            if (enroll || performance.now() - crowdedSince > CROWD_MS) fail('Only you should be in view. Please start again.');
            setHint('Only you in view, please');
            held = 0;
            eyes.reset(); // the blink must be one unbroken look at one face
            lastSeen = performance.now();
            continue;
          }
          crowdedSince = 0;
          const face: FaceReading | null = readFace(result);
          if (debug && frames % 4 === 0) {
            console.debug('[face]', JSON.stringify({
              step, yaw: +face?.yaw.toFixed(1)!, blink: +face?.blink.toFixed(2)!, size: +face?.size.toFixed(2)!, base: +baseYaw.toFixed(1),
              open: +baseBlink.toFixed(2), fps: Math.round(frames / ((performance.now() - started) / 1000)), ms: Math.round(spent / frames), on: landmarkerInfo.delegate,
            }));
          }
          if (!face) {
            if (!enroll) eyes.reset(); // the blink and the photo must be one unbroken look at the same face
            // A face that leaves the frame could come back as a different one, so the check starts over.
            if (performance.now() - lastSeen > LOST_MS) fail('Keep your face inside the oval the whole time. Please start again.');
            continue;
          }
          lastSeen = performance.now();
          if (face.size < MIN_FACE_SIZE) { setHint('Move a little closer'); held = 0; continue; }
          const turned = face.yaw - baseYaw;
          let met = false;
          switch (step) {
            case 'center':
              met = Math.abs(face.yaw) < CENTER_DEG && face.blink < EYES_OPEN;
              setHint(met ? '' : face.blink >= EYES_OPEN ? 'Open your eyes' : 'Face the camera');
              if (met) { center.push(face.yaw); openEyes.push(face.blink); }
              break;
            case 'turn-1':
              meter(Math.abs(turned) / TURN_DEG);
              met = Math.abs(turned) > TURN_DEG;
              break;
            case 'turn-2':
              meter((-turned * firstTurn) / TURN_DEG);
              met = -turned * firstTurn > TURN_DEG;
              break;
            case 'blink':
              met = eyes.read(face.blink, lastSeen) && (enroll || Math.abs(face.yaw) < CENTER_DEG);
              trace.current?.blink({ ...eyes.reading, fps: (frames * 1000) / Math.max(1, lastSeen - started) });
              setHint(met ? '' : eyes.closed ? 'Now open your eyes'
                : !enroll && Math.abs(face.yaw) >= CENTER_DEG ? 'Face the camera'
                : lastSeen - started > BLINK_HELP_MS ? 'Shut your eyes fully, then open them' : '');
              break;
            case 'final':
              met = Math.abs(turned) < CENTER_DEG && face.blink < EYES_OPEN;
              setHint(met ? '' : face.blink >= EYES_OPEN ? 'Open your eyes' : 'Face the camera');
              break;
          }
          held = met ? held + 1 : 0;
          if (step === 'blink' ? !met : held < (step.startsWith('turn') ? 2 : HOLD_FRAMES)) continue;
          if (step === 'center') {
            const median = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
            baseYaw = median(center);
            baseBlink = median(openEyes);
          }
          if (step === 'turn-1') firstTurn = Math.sign(turned);
          if (keep.includes(step)) {
            // Start each turn as it is captured so the next prompts overlap the work.
            const frame = grab(video);
            const front = step === photoStep;
            if (front) photoReady = new Promise((resolve) => frame.toBlob(resolve, 'image/jpeg', 0.85));
            const match = () => analyzeFace(frame, front, token).catch((err: unknown) => { engineFailed = err ?? true; return []; });
            const early = matchAtEnd ? null : match();
            results[step] = early ? () => early : match;
          }
          meter(1);
          break;
        }
      }

      // Compare in reference order even though the side poses started first.
      // The matching files may still be arriving on a slow connection; say so instead of looking stuck.
      setPhase({ kind: 'checking', downloading: !engineInfo.ready });
      trace.current?.at('checking');
      if (matchAtEnd) { await nextFrame(); await nextFrame(); } // show “Checking your face…” before the page is busy
      const embeddings: number[][] = [];
      let finalFace: { real: number; live: number; score: number } | null = null;
      for (const step of keep) {
        if (token.cancel) return;
        const faces = await results[step]!();
        if (token.cancel) return;
        if (engineFailed) fail(engineFailed instanceof FaceFilesError ? LOAD_FAILED : faceCheckFailedMessage());
        setPhase({ kind: 'checking' });
        if (faces.length !== 1 || faces[0].embedding?.length !== 1024) fail('Hold still for a moment at each prompt. Please start again.');
        const embedding = faces[0].embedding!;
        if (step === photoStep && faceClarity(embedding) < MIN_CLARITY) {
          fail('The picture is too blurry or dark to check. Wipe the camera, face the light and try again.');
        }
        // Every kept frame must be the same person, so nobody can swap in a photo partway through.
        if (embeddings.length && faceSimilarity(embeddings[0], embedding) < MIN_POSE_MATCH) {
          fail('The camera saw a different face. Only you should be in view. Please start again.');
        }
        embeddings.push(embedding.map((n) => Math.round(n * EMBEDDING_DECIMALS) / EMBEDDING_DECIMALS));
        if (step === photoStep) finalFace = { real: faces[0].real ?? 0, live: faces[0].live ?? 0, score: faces[0].boxScore ?? faces[0].score };
      }
      if (debug) console.debug('[face]', JSON.stringify({ final: finalFace }));
      const { real, live, score } = finalFace!;
      if (real < MIN_REAL || live < MIN_LIVE) {
        fail('The camera could not confirm a live face. Hold the phone yourself in good light, with nothing covering your face, and try again.');
      }
      const photo = await photoReady;
      if (token.cancel) return;
      if (!photo || photo.type !== 'image/jpeg') fail('Could not take the photo. Try again.');
      trace.current?.done();
      onCapture({ photo: photo!, faceScore: Math.min(1, score), real, live, embeddings });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The face check did not finish. Please try again.';
      if (!token.cancel) { setRetry(message); trace.current?.failed(message); }
    } finally {
      if (run.current === token) run.current = null;
      if (!token.cancel) setPhase({ kind: 'ready' });
      token.cancel = true;
    }
  };

  // Clock in/out starts by itself once one face is in view and the location is good; after a failure the person
  // taps Try again, so a problem never loops.
  const problem = retry || refused;
  const autoReady = phase.kind === 'ready' && faceOk && located && !busy && !problem;
  useEffect(() => {
    if (autoReady) void begin();
    // begin reads the latest state through refs and props on each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoReady]);

  if (error) {
    return <div className="camera-error">
      <p className="error" role="alert">{error}</p>
      <button autoFocus className="btn secondary" onClick={onCancel}>Back to attendance</button>
    </div>;
  }

  const running = phase.kind === 'running' || phase.kind === 'checking';
  const current = phase.kind === 'running' ? steps[phase.step] : null;
  const title = enroll ? 'Face scan' : purpose === 'out' ? 'Clock out' : 'Clock in';
  const instruction = busy ? 'Saving attendance…'
    : phase.kind === 'loading' ? 'Starting the camera…'
    : phase.kind === 'checking' ? (phase.downloading ? 'Getting the face check ready. Keep the app open…' : 'Checking your face…')
    : current ? (enroll ? INSTRUCTIONS[current] : current === 'blink' ? 'Blink slowly' : 'Look at the camera')
    : enroll ? 'Look at the camera to begin.'
    : 'Look at the camera to begin.';
  const roughLocation = !!iosMode() && !!location && location.accuracy > ROUGH_LOCATION_M;
  const ready = phase.kind === 'ready' && faceOk && located && !busy;
  return (
    <div className="camera live-camera" aria-busy={busy}>
      <div className="camera-topbar">
        <button autoFocus className="round-button" onClick={onCancel} disabled={busy} aria-label="Back to attendance"><Icon name="close" size={22} /></button>
        <span className="camera-title">{title}</span>
        <span className="round-button-spacer" aria-hidden />
      </div>
      <div className={`camera-frame ${faceOk || running ? 'good' : ''}`}>
        <video ref={videoRef} playsInline muted autoPlay style={preview} />
        {!busy && <div className="face-guide" aria-hidden />}
        {busy && <div className="camera-saving" aria-hidden="true"><AttendanceAnimation kind="loader" /></div>}
      </div>
      <div className="camera-bottom">
        <p className="camera-instruction" aria-live="polite">{instruction}</p>
        {enroll && <div className="scan-progress">
          {running && <ol className="scan-steps" aria-label={`Step ${(phase.kind === 'running' ? phase.step : steps.length - 1) + 1} of ${steps.length}`}>
            {steps.map((s, i) => <li key={`${s}-${i}`} data-state={phase.kind === 'running' ? (i < phase.step ? 'done' : i === phase.step ? 'now' : 'next') : 'done'} />)}
          </ol>}
          {current?.startsWith('turn') && <div className="scan-meter" aria-hidden><span ref={meterRef} /></div>}
        </div>}
        <div className="camera-status" aria-live="polite">
          {!busy && phase.kind !== 'checking' && <span className={`chip ${faceOk || running ? 'ok' : ''}`}>{hint || (phase.kind === 'loading' ? 'Loading face check…' : faceOk || running ? 'Face found' : 'Fit your face in the oval')}</span>}
          <span className={`chip ${located ? 'ok' : ''}`}><Icon name="pin" size={13} />{!location ? 'Locating…' : located ? `±${Math.round(location.accuracy)} m` : `±${Math.round(location.accuracy)} m · move near a window`}</span>
        </div>
        {roughLocation && <p className="error" role="alert">Your iPhone is sharing only a rough location. In Settings → Privacy &amp; Security → Location Services → Safari Websites, turn on Precise Location.</p>}
        {problem && !running && !busy && <p className="error" role="alert">{problem}</p>}
        {problem && !running && !busy && <button className="btn primary" disabled={!ready} onClick={() => void begin()}>Try again</button>}
      </div>
    </div>
  );
}
