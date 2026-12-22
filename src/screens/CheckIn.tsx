'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, accessOf, api, photoUrl, type AttendanceRecord } from '../api';
import { bestMatch, MIN_MATCH, MIN_REAL, MIN_LIVE, SCAN_POSES } from '../face-scan';
import type { DemoProfile } from './Signup';
import { useSWRConfig } from 'swr';
import { useTodayAttendance } from '../attendance-data';
import { useAuth } from '../auth';
import dynamic from 'next/dynamic';
import type { GeoFix } from '../components/CameraCapture';
import type { FaceCaptureResult } from '../components/LiveFaceCapture';
import { loadFaceDetector, loadFaceLandmarker } from '../face';
import { formatClock, formatDuration, formatTime, todayLocal } from '../format';
import UsualHours from '../components/UsualHours';
import TodayTimes from '../components/TodayTimes';
import LiveClock from '../components/LiveClock';
import PageHeader from '../components/PageHeader';
import Icon from '../components/Icon';
import AttendanceLog from '../components/AttendanceLog';
import DayStatusTags from '../components/DayStatusTags';
import Dialog from '../components/Dialog';
import AttendanceAnimation from '../components/AttendanceAnimation';

const openingCamera = () => <div className="camera" role="status"><div className="preview-camera"><p>Opening your camera…</p></div></div>;
const CameraCapture = dynamic(() => import('../components/CameraCapture'), { ssr: false, loading: openingCamera });
const LiveFaceCapture = dynamic(() => import('../components/LiveFaceCapture'), { ssr: false, loading: openingCamera });

type Capture = { enroll: boolean } & ({ action: 'in' } | { action: 'out'; record: AttendanceRecord });

function SelfieReceipt({ path, title, detail }: { path?: string; title: string; detail: string }) {
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => {
    setPhoto(null);
    if (!path) return;
    const controller = new AbortController();
    let url: string | undefined;
    photoUrl(path, controller.signal).then((next) => {
      if (controller.signal.aborted) return URL.revokeObjectURL(next);
      url = next;
      setPhoto(next);
    }).catch(() => {});
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [path]);
  return <div className="checkin-receipt" role="status">
    {photo && <img src={photo} alt="Your attendance selfie" width={40} height={44} decoding="async" onError={() => setPhoto(null)} />}
    <div><strong>{title}</strong><span>{detail}</span></div><AttendanceAnimation kind="approved" />
  </div>;
}

function geoErrorMessage(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) {
    return 'Location access is blocked. Allow location for this app (iPhone: Settings → Privacy → Location Services → Safari Websites; Android: App info → Permissions), then try again.';
  }
  if (err.code === err.TIMEOUT) return 'Finding your location took too long. Move near a window or outside and try again.';
  return 'Could not get your location. Make sure location (GPS) is turned on.';
}

export default function CheckIn({ preview = false, demo }: { preview?: boolean; demo?: DemoProfile & { endDemo: () => void } }) {
  const demoFace = useRef<number[][]>([]);
  const clearDemo = () => {
    for (const pose of demoFace.current) pose.fill(0);
    demoFace.current = [];
  };
  useEffect(() => clearDemo, []);
  const { data: liveToday, error: loadError, mutate: updateToday } = useTodayAttendance(!preview && !demo);
  const [previewRecord, setPreviewRecord] = useState<AttendanceRecord | null>(null);
  const today = demo ? { date: previewRecord?.date ?? todayLocal(), record: previewRecord } : preview ? { date: '2026-01-26', record: previewRecord } : liveToday;
  const { mutate: refreshCache } = useSWRConfig();
  const load = () => { void updateToday(); };
  // Put the server's record straight into the cached month log so it changes with the button, not after a refetch.
  const syncHistory = (rec: AttendanceRecord) => void refreshCache<{ records: AttendanceRecord[] }>(
    (key) => key === `/api/attendance/me?month=${rec.date.slice(0, 7)}`,
    (data) => data && { ...data, records: data.records.some((r) => r.id === rec.id) ? data.records.map((r) => (r.id === rec.id ? rec : r)) : [rec, ...data.records] },
    { revalidate: false },
  );
  const [capture, setCapture] = useState<Capture | null>(null);
  const [location, setLocation] = useState<GeoFix | null>(null);
  const latestLocation = useRef<GeoFix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const watchId = useRef<number | null>(null);
  const submitting = useRef(false);
  const loaderReady = useRef<(() => void) | null>(null);
  const capturing = useRef(false);

  const stopWatching = () => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
  };
  useEffect(() => stopWatching, []);

  useEffect(() => {
    const onBack = () => {
      if (!capturing.current) {
        // Forward navigation must never resurrect an expired capture session.
        if (window.location.hash === '#check-in') window.history.replaceState(null, '', window.location.pathname + window.location.search);
        return;
      }
      if (submitting.current) {
        window.history.pushState(null, '', '#check-in');
        return;
      }
      stopWatching();
      capturing.current = false;
      setCapture(null);
      if (window.location.hash === '#check-in') window.history.replaceState(null, '', window.location.pathname + window.location.search);
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);

  const finishCapture = () => {
    stopWatching();
    capturing.current = false;
    setCapture(null);
    if (window.location.hash === '#check-in') window.history.replaceState(null, '', window.location.pathname + window.location.search);
  };

  // Someone who said no to face check or location in Privacy has their attendance added by their manager.
  const { user } = useAuth();
  const optedOut = !preview && (user?.consent?.face === false || user?.consent?.location === false);
  const optedOutWhat = user?.consent?.face === false ? (user?.consent?.location === false ? 'face check and location' : 'face check') : 'location';
  const basic = !!demo || (!preview && liveToday?.faceCheck === 'basic');
  // Basic mode: each employee scans their own face once before their first clock-in.
  const needsScan = demo ? !previewRecord : basic && liveToday?.faceEnrolled === false;
  const dayOpen = !!today && !today.record?.checkedOutAt;
  // Basic mode: load the face models while this screen sits idle, so they never compete with the live camera prompts.
  useEffect(() => {
    if (!basic || !dayOpen) return;
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 1500));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const handle = idle(() => { void import('../face-engine').then((m) => m.loadFaceEngine()).catch(() => {}); }, { timeout: 4000 });
    return () => cancel(handle);
  }, [basic, dayOpen]);

  const start = () => {
    if (!today || today.record?.checkedOutAt || capturing.current || submitting.current) return;
    if (!preview && !('geolocation' in navigator)) return setError('This device cannot share its location.');
    setError(null);
    latestLocation.current = preview ? { lat: 12.9716, lng: 77.5946, accuracy: 8 } : null;
    setLocation(latestLocation.current);
    window.history.pushState(null, '', '#check-in');
    capturing.current = true;
    setCapture(today.record ? { action: 'out', record: today.record, enroll: needsScan } : { action: 'in', enroll: needsScan });
    if (!preview) {
      (basic ? loadFaceLandmarker() : loadFaceDetector()).catch(() => {}); // warm up while the camera opens
      watchId.current = navigator.geolocation.watchPosition(
        (pos) => {
          latestLocation.current = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
          setLocation(latestLocation.current);
        },
        (err) => { finishCapture(); setError(geoErrorMessage(err)); },
        { enableHighAccuracy: true, timeout: 30_000, maximumAge: 0 },
      );
    }
  };

  const cancel = () => {
    if (submitting.current) return;
    stopWatching();
    capturing.current = false;
    setCapture(null);
    if (window.location.hash === '#check-in') window.history.back();
  };

  const saveScan = async (scan: FaceCaptureResult) => {
    const form = new FormData();
    form.append('photo', scan.photo, 'face.jpg');
    form.append('embeddings', JSON.stringify(scan.embeddings));
    form.append('real', String(scan.real));
    form.append('live', String(scan.live));
    await api('/api/attendance/face', { method: 'POST', body: form });
    await updateToday((previous) => previous && { ...previous, faceEnrolled: true }, { revalidate: false });
  };

  const submit = async (blob: Blob, faceScore: number, ticket?: string, live?: FaceCaptureResult) => {
    const location = latestLocation.current;
    if (!capture || !capturing.current || !location || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setSaved(false);
    let enrolled = false;
    // Count from playback readiness so a cold player load does not consume the display time.
    let fallbackTimer = 0;
    const readyAt = new Promise<number>((resolve) => {
      loaderReady.current = () => resolve(Date.now());
      fallbackTimer = window.setTimeout(() => resolve(Date.now()), 3000);
    });
    const showSaved = async () => {
      setSaved(true);
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const startedAt = await readyAt;
      const remaining = 900 - (Date.now() - startedAt);
      if (remaining > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, remaining));
    };
    stopWatching();
    try {
      // A demo has no session. Keep only its reference vectors and times until the screen closes.
      if (demo) {
        if (!live || !(live.live >= MIN_LIVE && live.real >= MIN_REAL) || !live.embeddings.length) throw new Error('Try the face check again in good light.');
        const at = Date.now();
        if (capture.action === 'in') {
          if (live.embeddings.length !== SCAN_POSES.length) throw new Error('Finish the face scan to clock in.');
          demoFace.current = live.embeddings;
          setPreviewRecord({ id: -1, date: todayLocal(), checkedInAt: at, siteId: 0, siteName: 'Demo', distanceM: 0, accuracyM: location.accuracy, faceScore, checkedOutAt: null, workMinutes: null });
        } else {
          if (!(bestMatch(live.embeddings[0], demoFace.current) >= MIN_MATCH)) throw new Error('This face does not match your first scan. Please try again.');
          setPreviewRecord({ ...capture.record, checkedOutAt: at, workMinutes: Math.max(0, Math.round((at - capture.record.checkedInAt) / 60000)) });
        }
        setSaved(true);
        return;
      }
      if (preview) {
        if (capture.action === 'in') {
          setPreviewRecord({ id: -4, date: '2026-01-26', checkedInAt: Date.parse('2026-01-26T09:00:00+05:30'), siteId: 0, siteName: 'Studio99', distanceM: 12, accuracyM: 8, faceScore, checkedOutAt: null, workMinutes: null });
        } else {
          const at = Date.parse('2026-01-26T18:10:00+05:30');
          setPreviewRecord({ ...capture.record, checkedOutAt: at, workMinutes: Math.round((at - capture.record.checkedInAt) / 60000), hasCheckoutPhoto: true });
        }
        await showSaved();
        return;
      }
      if (capture.enroll && live) {
        await saveScan(live);
        enrolled = true;
        // Enrollment keeps the final front-facing photo first. Send that frame for the punch.
        live = { ...live, embeddings: [live.embeddings[0]] };
      }
      const form = new FormData();
      form.append('photo', blob, 'selfie.jpg');
      form.append('lat', String(location.lat));
      form.append('lng', String(location.lng));
      form.append('accuracy', String(location.accuracy));
      // Basic mode has no ticket: the server accepts the on-device detection score instead.
      form.append('faceScore', String(faceScore));
      if (ticket) form.append('livenessTicket', ticket);
      // Basic mode: the phone's live check and face embeddings, matched by the server against the saved scan.
      if (live) {
        form.append('embeddings', JSON.stringify(live.embeddings));
        form.append('real', String(live.real));
        form.append('live', String(live.live));
      }
      if (capture.action === 'out') form.append('shiftId', String(capture.record.id));
      const { record } = await api<{ record: AttendanceRecord }>(`/api/attendance/check-${capture.action}`, { method: 'POST', body: form });
      await updateToday((previous) => ({ ...previous, date: previous?.date ?? record.date, record }), { revalidate: false });
      syncHistory(record);
      await showSaved();
    } catch (e) {
      const err = e as ApiError;
      if (!demo && (err.status === 409 || err.status === 0)) load();
      setError(enrolled ? 'Face saved. ' + err.message : err.message);
    } finally {
      window.clearTimeout(fallbackTimer);
      loaderReady.current = null;
      finishCapture();
      setBusy(false);
      submitting.current = false;
    }
  };

  const record = today?.record;
  const finished = !!record?.checkedOutAt;
  const dateLabel = new Date(`${today?.date ?? (preview ? '2026-01-26' : todayLocal())}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const rules = liveToday?.rules;
  const timeZone = liveToday?.timezone;
  const hours = liveToday?.usualHours;
  const setup = !preview && !optedOut && !record && hours === null && !!rules;
  const schedule = !preview && !optedOut && rules && hours !== undefined && <UsualHours hours={hours} rules={rules} onSaved={async (usualHours) => {
    await updateToday((previous) => previous && { ...previous, usualHours }, { revalidate: false });
  }} />;
  return (
    <div className="attendance-page">
      <PageHeader title="Attendance" action={demo ? <button className="text-button" onClick={() => { clearDemo(); demo.endDemo(); }}>End demo</button> : <Link className="text-button" href={preview ? '/preview/history' : '/history'}>History</Link>} />
      {demo && <p className="page-intro">Employee demo · {demo.name} · {demo.start}–{demo.end}</p>}
      {!demo && !preview && accessOf(user) !== 'staff' && <Link className="link-arrow" href="/admin/">Team attendance</Link>}
      {setup ? schedule : <>
      <section className="clock-panel" data-state={today ? (finished ? 'done' : record ? 'in' : optedOut ? 'off' : 'out') : undefined} aria-busy={!today && !loadError}>
        <div className="clock-heading"><div><span className="eyebrow">Now</span><LiveClock timeZone={timeZone} className="clock-now" /></div><p className="clock-date">{dateLabel}</p></div>
        <p className="clock-caption">
          {!today ? (loadError ? 'Attendance unavailable' : 'Checking attendance…')
            : finished ? <>Day complete<span className="muted">Clocked out at {formatTime(record!.checkedOutAt!, timeZone)} · {formatDuration(record!.workMinutes)} worked</span></>
            : record ? <>Clocked in at {formatTime(record.checkedInAt, timeZone)}<span className="muted">{record.siteName ?? 'Work location'} · clock out when you leave</span></>
            : optedOut && !record ? <>Clocking in from the app is off<span className="muted">You turned off {optedOutWhat} in Privacy, so your manager adds your attendance.</span></>
            : needsScan ? <>Save your face once<span className="muted">Turn your head and blink. This scan also clocks you {record ? 'out' : 'in'}.</span></>
            : <>Not clocked in yet<span className="muted">{hours ? 'Look at the camera at your work location' : rules ? `Shift ${formatClock(rules.shiftStart)}–${formatClock(rules.shiftEnd)} · clock in at your work location` : 'Take a selfie at your work location to clock in'}</span></>}
        </p>
        {record && <DayStatusTags record={record} />}
        {!today ? null
          : finished ? <button className="btn secondary block" disabled><Icon name="check" size={20} />Day complete</button>
          : optedOut ? <Link className="link-arrow" href="/settings/privacy">Change in Privacy</Link>
          : <button className="btn primary block" onClick={start}><Icon name="camera" size={20} />{needsScan ? (record ? 'Save face and clock out' : 'Save face and clock in') : record ? 'Clock out' : 'Clock in'}</button>}
      </section>
      {schedule}
      </>}
      {(error || loadError) && <div className="error" role="alert">{error || loadError?.message}{loadError && <button className="link" onClick={load}>Try again</button>}</div>}
      {!setup && <>
        {!demo && record && (record.manual
          ? <SelfieReceipt title="Check-in added by your manager" detail={record.siteName ?? 'Work location'} />
          : <SelfieReceipt path={preview ? undefined : `/api/attendance/photo/${record.id}`} title="Check-in saved" detail={preview ? 'Sample attendance' : `${record.siteName ?? 'Work location'} · ${record.distanceM} m away`} />)}
        {!demo && record?.hasCheckoutPhoto && <SelfieReceipt path={preview ? undefined : `/api/attendance/photo/${record.id}?kind=checkout`} title="Check-out saved" detail={preview ? 'Sample attendance' : formatTime(record.checkedOutAt!, timeZone)} />}
        <div className="attendance-today"><span className="eyebrow">Today</span><TodayTimes record={record} timeZone={timeZone} /></div>
        {demo ? <p className="muted small">This demo checks your face and GPS on this phone. It skips the branch boundary. End demo to erase your scan and times.</p> : <AttendanceLog preview={preview} />}
      </>}
      {capture && <Dialog label={capture.enroll ? 'Face scan' : capture.action === 'out' ? 'Face check to clock out' : 'Face check to clock in'} className="camera-dialog" onClose={cancel} dismissible={!busy}>
        {basic
          ? <LiveFaceCapture purpose={capture.enroll ? 'enroll' : capture.action} location={location} busy={busy} saved={saved} onLoaderReady={() => loaderReady.current?.()} onCapture={(result) => void submit(result.photo, result.faceScore, undefined, result)} onCancel={cancel} />
          : <CameraCapture action={capture.action} shiftId={capture.action === 'out' ? capture.record.id : undefined} preview={preview} location={location} busy={busy} saved={saved} onLoaderReady={() => loaderReady.current?.()} onCapture={submit} onCancel={cancel} />}
      </Dialog>}
    </div>
  );
}
