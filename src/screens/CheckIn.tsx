'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, accessOf, api, type AttendanceRecord } from '../api';
import { bestMatch, MIN_MATCH, MIN_REAL, MIN_LIVE, SCAN_POSES } from '../face-scan';
import type { DemoProfile } from './Signup';
import { useSWRConfig } from 'swr';
import { HISTORY_KEY, useTodayAttendance, type AttendanceWeek } from '../attendance-data';
import { useAuth } from '../auth';
import dynamic from 'next/dynamic';
import type { GeoFix } from '../components/CameraCapture';
import type { FaceCaptureResult } from '../components/LiveFaceCapture';
import { loadFaceDetector, loadFaceLandmarker } from '../face';
import { useClockFormat } from '../clock-format';
import { iosMode } from '../phone-app';
import { formatDuration, todayLocal } from '../format';
import ClockFace from '../components/ClockFace';
import DayStatusTags from '../components/DayStatusTags';
import Dialog from '../components/Dialog';
import Icon from '../components/Icon';
import Punch from '../components/Punch';
import { Skeleton } from '../components/Skeleton';
import UsualHours from '../components/UsualHours';
import PillSwitch from '../components/ui/PillSwitch';
import SlideToConfirm from '../components/ui/SlideToConfirm';

const openingCamera = () => <div className="camera" role="status"><div className="preview-camera"><p>Opening your camera…</p></div></div>;
const CameraCapture = dynamic(() => import('../components/CameraCapture'), { ssr: false, loading: openingCamera });
const LiveFaceCapture = dynamic(() => import('../components/LiveFaceCapture'), { ssr: false, loading: openingCamera });

type Capture = { enroll: boolean } & ({ action: 'in' } | { action: 'out'; record: AttendanceRecord });

function geoErrorMessage(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) {
    return iosMode()
      ? 'Location access is blocked. In Settings → Privacy & Security → Location Services, turn it on and set Safari Websites to While Using. Then close Studio99, open it again and tap Allow.'
      : 'Location access is blocked. Allow location for this app (App info → Permissions), then try again.';
  }
  if (err.code === err.TIMEOUT) return 'Finding your location took too long. Move near a window or outside and try again.';
  return 'Could not get your location. Make sure location (GPS) is turned on.';
}

/** The sandbox keeps its scan and times here while the person looks at other screens; a reload forgets them. */
export interface DemoMemory { face: number[][]; record: AttendanceRecord | null }

export default function CheckIn({ preview = false, demo }: { preview?: boolean; demo?: DemoProfile & { endDemo: () => void; memory?: DemoMemory } }) {
  const memory = demo?.memory;
  const demoFace = useRef<number[][]>(memory?.face ?? []);
  const clearDemo = () => {
    for (const pose of demoFace.current) pose.fill(0);
    demoFace.current = [];
  };
  useEffect(() => { if (!memory) return clearDemo; }, [memory]);
  const { data: liveToday, error: loadError, mutate: updateToday } = useTodayAttendance(!preview && !demo);
  const [previewRecord, setPreviewRecord] = useState<AttendanceRecord | null>(memory?.record ?? null);
  useEffect(() => { if (memory) Object.assign(memory, { face: demoFace.current, record: previewRecord }); }, [memory, previewRecord]);
  const today = demo ? { date: previewRecord?.date ?? todayLocal(), record: previewRecord } : preview ? { date: '2026-01-26', record: previewRecord } : liveToday;
  const { mutate: refreshCache } = useSWRConfig();
  const load = () => { void updateToday(); };
  // Replace the cached punch immediately, then reconcile the salon date after midnight.
  const syncHistory = (rec: AttendanceRecord) => void refreshCache<AttendanceWeek>(
    HISTORY_KEY, data => data && { ...data, records: [rec, ...data.records.filter(r => r.id !== rec.id)] },
    { revalidate: true },
  );
  const [capture, setCapture] = useState<Capture | null>(null);
  const [location, setLocation] = useState<GeoFix | null>(null);
  const latestLocation = useRef<GeoFix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<{ id: number; action: 'in' | 'out'; photo: Blob } | null>(null);
  useEffect(() => {
    if (!receipt) return;
    const timer = window.setTimeout(() => setReceipt(null), 4000);
    return () => window.clearTimeout(timer);
  }, [receipt]);
  const watchId = useRef<number | null>(null);
  const submitting = useRef(false);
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
    let enrolled = false;
    const showSaved = (id: number) => setReceipt({ id, action: capture.action, photo: blob });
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
        showSaved(-1);
        return;
      }
      if (preview) {
        if (capture.action === 'in') {
          setPreviewRecord({ id: -4, date: '2026-01-26', checkedInAt: Date.parse('2026-01-26T09:00:00+05:30'), siteId: 0, siteName: 'Studio99', distanceM: 12, accuracyM: 8, faceScore, checkedOutAt: null, workMinutes: null });
        } else {
          const at = Date.parse('2026-01-26T18:10:00+05:30');
          setPreviewRecord({ ...capture.record, checkedOutAt: at, workMinutes: Math.round((at - capture.record.checkedInAt) / 60000), hasCheckoutPhoto: true });
        }
        showSaved(-4);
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
      showSaved(record.id);
    } catch (e) {
      const err = e as ApiError;
      if (!demo && (err.status === 409 || err.status === 0)) load();
      setError(enrolled ? 'Face saved. ' + err.message : err.message);
    } finally {
      finishCapture();
      setBusy(false);
      submitting.current = false;
    }
  };

  const { hour12, setHour12, time, clock } = useClockFormat();
  const record = today?.record;
  const finished = !!record?.checkedOutAt;
  const rules = liveToday?.rules;
  const timeZone = liveToday?.timezone;
  const hours = liveToday?.usualHours;
  const setup = !preview && !optedOut && !record && hours === null && !!rules;
  const schedule = !preview && !optedOut && rules && hours !== undefined && <UsualHours hours={hours} rules={rules} onSaved={async (usualHours) => {
    await updateToday((previous) => previous && { ...previous, usualHours }, { revalidate: false });
  }} />;
  const shift = hours ?? (rules && { start: rules.shiftStart, end: rules.shiftEnd });
  const saved = receipt && record?.id === receipt.id ? receipt : null;
  const photoPath = (query = '') => preview || demo || record?.manual ? undefined : `/api/attendance/photo/${record!.id}${query}`;
  // One sentence for where the day stands, with a small note beside it.
  const [headline, note] = finished ? ['Done for today', <>{formatDuration(record!.workMinutes)}<br />worked</>]
    : record ? [`On shift since ${time(record.checkedInAt, timeZone)}`, null]
    : optedOut ? ['Clocking in is off', null]
    : needsScan ? ['Set up your face check', <>Turn your head,<br />then blink</>]
    : ['Ready for your shift?', shift && <>{clock(shift.start)}–<br />{clock(shift.end)}</>];

  return (
    <div className="attendance-page">
      <h1 className="sr-only">Attendance</h1>
      <div className="top-row">
        {demo && !memory ? <span className="muted">{demo.name}<br />{clock(demo.start)}–{clock(demo.end)}</span>
          : <Link className="icon-button" href={preview || memory ? '/preview/history' : '/history'} aria-label="Shift history"><Icon name="history" size={24} /></Link>}
        {demo ? <button data-android-back className="text-button" onClick={() => { clearDemo(); demo.endDemo(); }}>{memory ? 'Start again' : 'End demo'}</button>
          : <PillSwitch small label="Clock format" options={[{ value: '12', label: '12h' }, { value: '24', label: '24h' }]} value={hour12 ? '12' : '24'} onChange={(value) => setHour12(value === '12')} />}
      </div>
      {setup ? schedule : <>
        <ClockFace timeZone={timeZone} hour12={hour12} date={preview ? { weekday: 'Mon', day: '26 Jan' } : undefined} />
        {!today ? !loadError && <div className="clock-line" role="status" aria-label="Loading attendance"><Skeleton style={{ width: '80%', height: 72 }} /></div> : <>
          <div className="clock-line"><h2>{headline}</h2>{note && <p>{note}</p>}</div>
          {optedOut && !record && <p className="clock-note">You turned off {optedOutWhat} in Privacy, so your manager adds your attendance.</p>}
          {!finished && !optedOut && <SlideToConfirm key={record ? 'out' : 'in'} icon="camera" engaged={!!capture || busy} onConfirm={start}
            label={needsScan ? `Slide to scan and clock ${record ? 'out' : 'in'}` : `Slide to clock ${record ? 'out' : 'in'}`} />}
          {!finished && optedOut && <Link className="btn" href="/settings/privacy">Change in Privacy</Link>}
        </>}
      </>}
      {(error || loadError) && <div className="error" role="alert">{error || loadError?.message}{loadError && <button className="link" onClick={load}>Try again</button>}</div>}
      <p className="sr-only" role="status">{saved && (saved.action === 'in' ? 'Check-in saved' : 'Check-out saved')}</p>
      {today && record && <>
        <div className="punches">
          <Punch kind="In" time={time(record.checkedInAt, timeZone)} path={photoPath()} photo={receipt?.action === 'in' ? receipt.photo : undefined} justSaved={saved?.action === 'in'}
            note={preview ? 'Sample attendance' : demo ? 'Demo attendance' : record.manual ? 'Added by your manager' : [record.siteName, `${record.distanceM} m away`].filter(Boolean).join(', ')} />
          {record.checkedOutAt && <Punch kind="Out" time={time(record.checkedOutAt, timeZone)} path={record.hasCheckoutPhoto ? photoPath('?kind=checkout') : undefined}
            photo={receipt?.action === 'out' ? receipt.photo : undefined} justSaved={saved?.action === 'out'} />}
        </div>
        <DayStatusTags record={record} />
      </>}
      {today && !setup && schedule}
      {memory && <p className="demo-note muted small">Real camera and location, checked on this phone only. It works away from the salon.</p>}
      {demo && !memory && <p className="demo-note muted small">Demo only. Face and GPS checks run on this phone without a branch boundary. End demo to erase your scan and times.</p>}
      {!demo && !preview && accessOf(user) !== 'staff' && <Link className="btn team-link" href="/admin/">Team attendance<Icon name="chevron" size={18} /></Link>}
      {capture && <Dialog label={capture.enroll ? 'Face scan' : capture.action === 'out' ? 'Face check to clock out' : 'Face check to clock in'} className="camera-dialog" onClose={cancel} dismissible={!busy}>
        {basic
          ? <LiveFaceCapture purpose={capture.enroll ? 'enroll' : capture.action} location={location} busy={busy} onCapture={(result) => void submit(result.photo, result.faceScore, undefined, result)} onCancel={cancel} />
          : <CameraCapture action={capture.action} shiftId={capture.action === 'out' ? capture.record.id : undefined} preview={preview} location={location} busy={busy} onCapture={submit} onCancel={cancel} />}
      </Dialog>}
    </div>
  );
}
