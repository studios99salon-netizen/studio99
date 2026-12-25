'use client';

import { Capacitor, registerPlugin } from '@capacitor/core';
import { useRef, useState, type FormEvent } from 'react';
import { dateInTimezone } from '../../../worker/geo';
import { zonedEpoch } from '../../../worker/rules';
import useSWR from 'swr';
import { ApiError, accessOf, api, apiFetch, type AttendanceRecord, type Rules, signInName } from '../../api';
import { canEditAttendance } from '../../attendance-actions';
import { useAuth } from '../../auth';
import AttendanceThumbnail from '../../components/AttendanceThumbnail';
import DayStatusTags from '../../components/DayStatusTags';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import PhotoMorph from '../../components/PhotoMorph';
import { ListSkeleton } from '../../components/Skeleton';
import { formatClock, formatDate, formatDay, formatDuration, formatTime, todayLocal } from '../../format';
import ShiftHistory from './ShiftHistory';

const attendanceExport = registerPlugin<{ saveCsv(options: { filename: string; csv: string }): Promise<void> }>('AttendanceExport');

export interface Person { id: number; name: string; email: string; username: string | null }
export interface DayData {
  date: string; timezone: string; rules?: Rules; present: { user: Person; record: AttendanceRecord }[]; absent: Person[];
  /** Not checked in, with approved leave or work from home for the day. */
  onLeave?: (Person & { type: 'leave' | 'remote' })[];
  /** Why the salon was closed that day (a holiday or weekly day off), or null when it was open. */
  closed?: string | null;
  /** Not in on a closed day: off, not absent. */
  dayOff?: Person[];
  /** Not in before attendance started: not absent, simply not counted yet. */
  notStarted?: Person[];
  /** The first day attendance counts, or null while it has not started. */
  attendanceStart?: string | null;
  summary?: { present: number; absent: number; onLeave?: number; dayOff?: number; notStarted?: number; late: number; missedCheckout: number };
}

const hhmm = (ms: number, timeZone: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
}).format(ms);

export function CorrectDialog({ person, record, timezone, onClose, onSaved }: { person: Person; record: AttendanceRecord; timezone: string; onClose: () => void; onSaved: () => void }) {
  const originalIn = hhmm(record.checkedInAt, timezone);
  const originalOut = record.checkedOutAt === null ? '' : hhmm(record.checkedOutAt, timezone);
  const [checkIn, setCheckIn] = useState(originalIn);
  const [checkOut, setCheckOut] = useState(originalOut);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const inMs = checkIn === originalIn ? record.checkedInAt : zonedEpoch(record.date, checkIn, timezone) * 1000;
      let outMs = record.checkedOutAt;
      if (checkOut !== originalOut) {
        if (checkOut) {
          const sameDay = zonedEpoch(record.date, checkOut, timezone) * 1000;
          outMs = checkOut < checkIn ? zonedEpoch(record.date, checkOut, timezone, 1) * 1000 : sameDay;
        } else {
          outMs = null;
        }
      }
      await api(`/api/admin/attendance/${record.id}`, { method: 'PATCH', body: JSON.stringify({
        checkedInAt: inMs, checkedOutAt: outMs, reason,
      }) });
      onSaved();
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };
  return <Dialog label={`Correct ${person.name}’s attendance`} onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={save}>
      <div className="section-heading"><h2>Correct attendance</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Cancel correction"><Icon name="close" /></button></div>
      <p>{person.name} · {formatDate(record.date)}</p>
      <p className="muted small">Times use the attendance timezone ({timezone}).</p>
      <div className="when-fields two"><label>Check-in<input type="time" required value={checkIn} onChange={(e) => setCheckIn(e.target.value)} /></label><label>Check-out<input type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} /></label></div>
      <label>Reason<textarea required minLength={5} maxLength={300} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Forgot to clock out; confirmed with the manager" /><span className="small">Saved to the activity log with your name.</span></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save correction'}</button>
    </form>
  </Dialog>;
}

/** Records a day for someone who could not clock in (a dead phone, no GPS, a face check that would not pass). */
export function AddAttendanceDialog({ person, date, timezone, onClose, onSaved }: { person: Person; date: string; timezone: string; onClose: () => void; onSaved: () => void }) {
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const checkedInAt = zonedEpoch(date, checkIn, timezone) * 1000;
      // A check-out earlier than the check-in is the next morning (an overnight shift).
      const checkedOutAt = checkOut ? zonedEpoch(date, checkOut, timezone, checkOut < checkIn ? 1 : 0) * 1000 : null;
      await api('/api/admin/attendance', { method: 'POST', body: JSON.stringify({ userId: person.id, date, checkedInAt, checkedOutAt, reason }) });
      onSaved();
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };
  return <Dialog label={`Add ${person.name}’s attendance`} onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={save}>
      <div className="section-heading"><h2>Add attendance</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Cancel"><Icon name="close" /></button></div>
      <p>{person.name} · {formatDate(date)}</p>
      <p className="muted small">For a day they worked but could not clock in. There is no selfie or location, so it is marked as added by a manager. Times use the attendance timezone ({timezone}).</p>
      <div className="when-fields two"><label>Check-in<input type="time" required value={checkIn} onChange={(e) => setCheckIn(e.target.value)} /></label><label>Check-out (optional)<input type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} /></label></div>
      <label>Reason<textarea required minLength={5} maxLength={300} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Phone battery died; worked the full shift" /><span className="small">Saved to the activity log with your name.</span></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Add attendance'}</button>
    </form>
  </Dialog>;
}

export default function Dashboard() {
  const { user: me } = useAuth();
  const [selectedDate, setDate] = useState('');
  const { data, error, mutate } = useSWR<DayData, Error>(
    selectedDate ? `/api/admin/attendance?date=${selectedDate}` : '/api/admin/attendance',
    { keepPreviousData: false, refreshInterval: selectedDate ? 0 : 30_000, revalidateOnFocus: true, revalidateOnReconnect: true },
  );
  const today = data ? dateInTimezone(new Date(), data.timezone) : todayLocal();
  const date = selectedDate || data?.date || today;
  const [exportError, setExportError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ url: string; label: string; from: HTMLElement } | null>(null);
  const [correcting, setCorrecting] = useState<{ user: Person; record: AttendanceRecord } | null>(null);
  // Pay comes with the same record, so only the owner can open someone's 30 days.
  const owner = accessOf(me) === 'admin';
  const [timesFor, setTimesFor] = useState<Person | null>(null);
  const name = (person: Person) => (owner
    ? <button type="button" className="name-link" aria-label={`${person.name}’s last 30 days`} onClick={() => setTimesFor(person)}>{person.name}</button>
    : person.name);
  const [adding, setAdding] = useState<Person | null>(null);
  // Managers cannot add or correct their own day; the server enforces it, the button is just hidden.
  const canEdit = (p: Person) => canEditAttendance(accessOf(me), me?.id, p.id);
  const [exportFrom, setFrom] = useState('');
  const [exportTo, setTo] = useState('');
  const from = exportFrom || today.slice(0, 8) + '01';
  const to = exportTo || today;
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);

  const exportCsv = async (event: FormEvent) => {
    event.preventDefault();
    if (exportingRef.current) return;
    setExportError(null);
    if (from > to) { setExportError('Choose an end date on or after the start date.'); return; }
    exportingRef.current = true;
    setExporting(true);
    try {
      const response = await apiFetch(`/api/admin/export.csv?from=${from}&to=${to}`);
      const filename = `attendance-${from}-to-${to}.csv`;
      if (Capacitor.getPlatform() === 'android') {
        await attendanceExport.saveCsv({ filename, csv: await response.text() });
        return;
      }
      const blob = await response.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      setExportError((e as ApiError).message);
    } finally {
      setExporting(false);
      exportingRef.current = false;
    }
  };

  const s = data?.summary;
  return <div>
    <div className="dash-head"><h2>{date === today ? 'Today' : formatDay(date)}</h2><label><span className="sr-only">Attendance date</span><input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value === today ? '' : e.target.value)} /></label></div>
    {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
    {!data && !error && <ListSkeleton rows={4} label="Loading team attendance" />}
    {data && <>
      <div className="stats">
        <div className="stat"><b>{s?.present ?? data.present.length}</b><span>Present</span></div>
        <div className="stat"><b>{s?.late ?? 0}</b><span>Late</span></div>
        <div className="stat"><b>{s?.absent ?? data.absent.length}</b><span>Absent</span></div>
        <div className="stat"><b>{s?.missedCheckout ?? 0}</b><span>No check-out</span></div>
      </div>
      {data.rules && <p className="muted small rules-line">Shift {formatClock(data.rules.shiftStart)}–{formatClock(data.rules.shiftEnd)} · {data.rules.graceMinutes} min grace</p>}
      <h3>Present · {data.present.length}</h3><ul className="list">{data.present.map(({ user, record }) => <li key={record.id} className="person">
        {!record.manual && <div className="attendance-photos">
          <AttendanceThumbnail id={record.id} name={user.name} onOpen={(url, from) => setViewing({ url, label: 'Check-in photo', from })} />
          {record.hasCheckoutPhoto && <AttendanceThumbnail id={record.id} name={user.name} checkout onOpen={(url, from) => setViewing({ url, label: 'Check-out photo', from })} />}
        </div>}
        <div className="grow"><div>{name(user)}</div><div className="muted small">In {formatTime(record.checkedInAt, data.timezone)}{record.checkedOutAt ? ` · Out ${formatTime(record.checkedOutAt, data.timezone)} (${formatDuration(record.workMinutes)})` : ' · Still in'} · {record.siteName ?? (record.manual ? 'No branch' : 'Removed location')}{record.manual ? '' : ` · ${record.distanceM} m away`}</div><DayStatusTags record={record} compact /></div>
        {canEdit(user) && <button className="link" onClick={() => setCorrecting({ user, record })} aria-label={`Correct ${user.name}’s attendance`}>Correct</button>}
      </li>)}{data.present.length === 0 && <li className="muted">No check-ins recorded for this date.</li>}</ul>
      <h3>Absent · {data.absent.length}</h3><ul className="list">{data.absent.map((p) => <li key={p.id} className="person">
        <div className="grow"><div>{name(p)}</div><div className="muted small">{signInName(p)}</div></div>
        {canEdit(p) && <button className="link" onClick={() => setAdding(p)} aria-label={`Add ${p.name}’s attendance`}>Add attendance</button>}
      </li>)}{data.absent.length === 0 && <li className="muted">{data.notStarted?.length ? 'Attendance hasn’t started yet.' : data.closed ? `Salon closed: ${data.closed}.` : data.onLeave?.length ? 'Everyone else has checked in.' : 'Everyone has checked in.'}</li>}</ul>
      {!!data.notStarted?.length && <>
        <h3>Not clocked in · {data.notStarted.length}</h3>
        <ul className="list">{data.notStarted.map((person) => <li key={person.id} className="person">
          <div className="grow"><div>{name(person)}</div><div className="muted small">{signInName(person)}</div></div>
        </li>)}</ul>
      </>}
      {!!data.onLeave?.length && <><h3>On leave · {data.onLeave.length}</h3><ul className="list">{data.onLeave.map((p) => <li key={p.id} className="person">
        <div className="grow"><div>{name(p)}</div><div className="muted small">{signInName(p)}</div></div>
        <span className="pill small-pill neutral">{p.type === 'remote' ? 'Working from home' : 'Approved leave'}</span>
      </li>)}</ul></>}
    </>}
    {(data || error) && <form className="card" onSubmit={exportCsv}><h3>Download records</h3><div className="row wrap"><label>From<input type="date" required value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label><label>To<input type="date" required value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></label></div>{exportError && <p className="error" role="alert">{exportError}</p>}<button className="btn secondary" disabled={exporting}><Icon name="doc" size={18} />{exporting ? 'Preparing…' : 'Download CSV'}</button></form>}
    {timesFor && <ShiftHistory person={timesFor} onClose={() => setTimesFor(null)} />}
    {viewing && <PhotoMorph key={viewing.url} url={viewing.url} label={viewing.label} from={viewing.from} onClose={() => setViewing(null)} />}
    {adding && data && <AddAttendanceDialog timezone={data.timezone} person={adding} date={data.date} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); void mutate(); }} />}
    {correcting && data && <CorrectDialog timezone={data.timezone} person={correcting.user} record={correcting.record} onClose={() => setCorrecting(null)} onSaved={() => { setCorrecting(null); void mutate(); }} />}
  </div>;
}
