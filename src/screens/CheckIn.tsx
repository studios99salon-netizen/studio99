'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, api, photoUrl, type AttendanceRecord } from '../api';
import { useSWRConfig } from 'swr';
import { useTodayAttendance } from '../attendance-data';
import dynamic from 'next/dynamic';
import type { GeoFix } from '../components/CameraCapture';
import { loadFaceDetector } from '../face';
import { formatClock, formatDuration, formatTime, todayLocal } from '../format';
import TodayTimes from '../components/TodayTimes';
import LiveClock from '../components/LiveClock';
import PageHeader from '../components/PageHeader';
import Icon from '../components/Icon';
import AttendanceLog from '../components/AttendanceLog';
import DayStatusTags from '../components/DayStatusTags';
import Dialog from '../components/Dialog';
import AttendanceAnimation from '../components/AttendanceAnimation';
import { Skeleton } from '../components/Skeleton';

const CameraCapture = dynamic(() => import('../components/CameraCapture'), {
  ssr: false,
  loading: () => <div className="camera" role="status"><div className="preview-camera"><p>Opening your camera…</p></div></div>,
});

type Capture = { action: 'in' } | { action: 'out'; record: AttendanceRecord };

const OPENING_DURATION_MS = 3500;
const PLAYER_START_TIMEOUT_MS = 3000;
const playedIntros = new Set<string>();

function claimAttendanceIntro(preview: boolean) {
  const key = preview ? 'studio99.preview-attendance-intro' : 'studio99.attendance-intro';
  if (playedIntros.has(key)) return false;
  playedIntros.add(key);
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, 'seen');
  } catch { /* The in-memory marker still covers tab switches. */ }
  return true;
}

function AttendanceOpeningLoader({ onFinish }: { onFinish: () => void }) {
  const [staticOnly, setStaticOnly] = useState(false);
  const firstFrame = useRef<(() => void) | null>(null);
  const handleFirstFrame = useCallback(() => firstFrame.current?.(), []);

  useEffect(() => {
    const openedAt = performance.now();
    let startupTimer: number | undefined;
    let finishTimer: number | undefined;

    const finishAfter = (duration: number) => {
      window.clearTimeout(startupTimer);
      firstFrame.current = null;
      finishTimer = window.setTimeout(onFinish, Math.max(0, duration));
    };
    const keepPlaceholder = () => {
      setStaticOnly(true);
      finishAfter(OPENING_DURATION_MS - (performance.now() - openedAt));
    };

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      keepPlaceholder();
    } else {
      firstFrame.current = () => finishAfter(OPENING_DURATION_MS);
      startupTimer = window.setTimeout(keepPlaceholder, PLAYER_START_TIMEOUT_MS);
    }

    return () => {
      window.clearTimeout(startupTimer);
      window.clearTimeout(finishTimer);
      firstFrame.current = null;
    };
  }, [onFinish]);

  return <div className="attendance-opening" role="status" aria-label="Opening attendance">
    <div className="attendance-intro"><AttendanceAnimation kind="loader" staticOnly={staticOnly} onFirstFrame={handleFirstFrame} /></div>
    <div className="attendance-intro-skeletons" aria-hidden="true">
      {[72, 58, 66].map((width) => <div className="attendance-intro-skeleton" key={width}>
        <Skeleton className="sk-line" style={{ width: '32%', height: 16 }} />
        <Skeleton className="sk-line" style={{ width: `${width}%` }} />
      </div>)}
    </div>
    <span className="sr-only">Opening attendance…</span>
  </div>;
}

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

export default function CheckIn({ preview = false }: { preview?: boolean }) {
  const { data: liveToday, error: loadError, mutate: updateToday } = useTodayAttendance(!preview);
  const [intro, setIntro] = useState<'checking' | 'playing' | 'done'>('checking');
  const introChecked = useRef(false);
  const finishOpening = useCallback(() => setIntro('done'), []);
  useEffect(() => {
    if (introChecked.current) return;
    introChecked.current = true;
    setIntro(claimAttendanceIntro(preview) ? 'playing' : 'done');
  }, [preview]);
  const [previewRecord, setPreviewRecord] = useState<AttendanceRecord | null>(null);
  const today = preview ? { date: '2026-01-26', record: previewRecord } : liveToday;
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

  const start = () => {
    if (intro !== 'done' || !today || today.record?.checkedOutAt || capturing.current || submitting.current) return;
    if (!preview && !('geolocation' in navigator)) return setError('This device cannot share its location.');
    setError(null);
    latestLocation.current = preview ? { lat: 12.9716, lng: 77.5946, accuracy: 8 } : null;
    setLocation(latestLocation.current);
    window.history.pushState(null, '', '#check-in');
    capturing.current = true;
    setCapture(today.record ? { action: 'out', record: today.record } : { action: 'in' });
    if (!preview) {
      loadFaceDetector().catch(() => {}); // warm up while the camera opens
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

  const submit = async (blob: Blob, faceScore: number, ticket?: string) => {
    const location = latestLocation.current;
    if (!capture || !capturing.current || !location || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setSaved(false);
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
      const remaining = 5000 - (Date.now() - startedAt);
      if (remaining > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, remaining));
    };
    stopWatching();
    try {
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
      const form = new FormData();
      form.append('photo', blob, 'selfie.jpg');
      form.append('lat', String(location.lat));
      form.append('lng', String(location.lng));
      form.append('accuracy', String(location.accuracy));
      // Basic mode has no ticket: the server accepts the on-device detection score instead.
      form.append('faceScore', String(faceScore));
      if (ticket) form.append('livenessTicket', ticket);
      if (capture.action === 'out') form.append('shiftId', String(capture.record.id));
      const { record } = await api<{ record: AttendanceRecord }>(`/api/attendance/check-${capture.action}`, { method: 'POST', body: form });
      await updateToday((previous) => ({ ...previous, date: previous?.date ?? record.date, record }), { revalidate: false });
      syncHistory(record);
      await showSaved();
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 409 || err.status === 0) load();
      setError(err.message);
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
  return (
    <div className="attendance-page">
      <PageHeader title="Attendance" action={<Link className="text-button" href={preview ? '/preview/history' : '/history'}>History</Link>} />
      {intro === 'playing' && <AttendanceOpeningLoader onFinish={finishOpening} />}
      {intro === 'done' && <section className="clock-panel" data-state={today ? (finished ? 'done' : record ? 'in' : 'out') : undefined} aria-busy={!today && !loadError}>
        <div className="clock-heading"><div><span className="eyebrow">Now</span><LiveClock className="clock-now" /></div><p className="clock-date">{dateLabel}</p></div>
        <p className="clock-caption">
          {!today ? (loadError ? 'Attendance unavailable' : 'Checking attendance…')
            : finished ? <>Day complete<span className="muted">Clocked out at {formatTime(record!.checkedOutAt!, timeZone)} · {formatDuration(record!.workMinutes)} worked</span></>
            : record ? <>Clocked in at {formatTime(record.checkedInAt, timeZone)}<span className="muted">{record.siteName ?? 'Work location'} · clock out when you leave</span></>
            : <>Not clocked in yet<span className="muted">{rules ? `Shift ${formatClock(rules.shiftStart)}–${formatClock(rules.shiftEnd)} · clock in at your work location` : 'Take a selfie at your work location to clock in'}</span></>}
        </p>
        {record && <DayStatusTags record={record} />}
        {!today ? null
          : finished ? <button className="btn secondary block" disabled><Icon name="check" size={20} />Day complete</button>
          : <button className="btn primary block" onClick={start}><Icon name="camera" size={20} />{record ? 'Clock out with selfie' : 'Clock in with selfie'}</button>}
      </section>}
      {(error || loadError) && <div className="error" role="alert">{error || loadError?.message}{loadError && <button className="link" onClick={load}>Try again</button>}</div>}
      {intro === 'done' && <>
        {record && <SelfieReceipt path={preview ? undefined : `/api/attendance/photo/${record.id}`} title="Check-in saved" detail={preview ? 'Sample attendance' : `${record.siteName ?? 'Work location'} · ${record.distanceM} m away`} />}
        {record?.hasCheckoutPhoto && <SelfieReceipt path={preview ? undefined : `/api/attendance/photo/${record.id}?kind=checkout`} title="Check-out saved" detail={preview ? 'Sample attendance' : formatTime(record.checkedOutAt!, timeZone)} />}
        <div className="attendance-today"><span className="eyebrow">Today</span><TodayTimes record={record} timeZone={timeZone} /></div>
        <AttendanceLog preview={preview} />
      </>}
      {capture && <Dialog label={capture.action === 'out' ? 'Selfie check-out' : 'Selfie check-in'} className="camera-dialog" onClose={cancel} dismissible={!busy}>
        <CameraCapture basic={liveToday?.faceCheck === 'basic'} action={capture.action} shiftId={capture.action === 'out' ? capture.record.id : undefined} preview={preview} location={location} busy={busy} saved={saved} onLoaderReady={() => loaderReady.current?.()} onCapture={submit} onCancel={cancel} />
      </Dialog>}
    </div>
  );
}
