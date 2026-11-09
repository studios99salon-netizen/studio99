'use client';

import { Capacitor, registerPlugin } from '@capacitor/core';
import { useRef, useState, type FormEvent } from 'react';
import { dateInTimezone } from '../../../worker/geo';
import { zonedEpoch } from '../../../worker/rules';
import useSWR from 'swr';
import { ApiError, api, apiFetch, type AttendanceRecord, type Rules } from '../../api';
import AttendanceThumbnail from '../../components/AttendanceThumbnail';
import DayStatusTags from '../../components/DayStatusTags';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { ListSkeleton } from '../../components/Skeleton';
import { formatClock, formatDate, formatDay, formatDuration, formatTime, todayLocal } from '../../format';

const attendanceExport = registerPlugin<{ saveCsv(options: { filename: string; csv: string }): Promise<void> }>('AttendanceExport');

interface Person { id: number; name: string; email: string }
interface DayData {
  date: string; timezone: string; rules?: Rules; present: { user: Person; record: AttendanceRecord }[]; absent: Person[];
  summary?: { present: number; absent: number; late: number; missedCheckout: number };
}

const hhmm = (ms: number, timeZone: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
}).format(ms);

function CorrectDialog({ person, record, timezone, onClose, onSaved }: { person: Person; record: AttendanceRecord; timezone: string; onClose: () => void; onSaved: () => void }) {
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

export default function Dashboard() {
  const [selectedDate, setDate] = useState('');
  const { data, error, mutate } = useSWR<DayData, Error>(
    selectedDate ? `/api/admin/attendance?date=${selectedDate}` : '/api/admin/attendance',
    { keepPreviousData: false },
  );
  const today = data ? dateInTimezone(new Date(), data.timezone) : todayLocal();
  const date = selectedDate || data?.date || today;
  const [exportError, setExportError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ url: string; label: string } | null>(null);
  const [correcting, setCorrecting] = useState<{ user: Person; record: AttendanceRecord } | null>(null);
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
    <div className="dash-head"><h2>{date === today ? 'Today' : formatDay(date)}</h2><label><span className="sr-only">Attendance date</span><input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} /></label></div>
    {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
    {!data && !error && <ListSkeleton rows={4} label="Loading team attendance" />}
    {data && <>
      <div className="stats four">
        <div className="stat ok"><b>{s?.present ?? data.present.length}</b><span>Present</span></div>
        <div className="stat accent"><b>{s?.late ?? 0}</b><span>Late</span></div>
        <div className="stat bad"><b>{s?.absent ?? data.absent.length}</b><span>Absent</span></div>
        <div className="stat bad"><b>{s?.missedCheckout ?? 0}</b><span>No check-out</span></div>
      </div>
      {data.rules && <p className="muted small rules-line">Shift {formatClock(data.rules.shiftStart)}–{formatClock(data.rules.shiftEnd)} · {data.rules.graceMinutes} min grace</p>}
      <h3>Present · {data.present.length}</h3><ul className="list">{data.present.map(({ user, record }) => <li key={record.id} className="person">
        <div className="attendance-photos">
          <AttendanceThumbnail id={record.id} name={user.name} onOpen={(url) => setViewing({ url, label: 'Check-in photo' })} />
          {record.hasCheckoutPhoto && <AttendanceThumbnail id={record.id} name={user.name} checkout onOpen={(url) => setViewing({ url, label: 'Check-out photo' })} />}
        </div>
        <div className="grow"><div>{user.name}</div><div className="muted small">In {formatTime(record.checkedInAt, data.timezone)}{record.checkedOutAt ? ` · Out ${formatTime(record.checkedOutAt, data.timezone)} (${formatDuration(record.workMinutes)})` : ' · Still in'} · {record.siteName ?? 'Removed location'} · {record.distanceM} m away</div><DayStatusTags record={record} compact /></div>
        <button className="link" onClick={() => setCorrecting({ user, record })} aria-label={`Correct ${user.name}’s attendance`}>Correct</button>
      </li>)}{data.present.length === 0 && <li className="muted">No check-ins recorded for this date.</li>}</ul>
      <h3>Absent · {data.absent.length}</h3><ul className="list">{data.absent.map((p) => <li key={p.id}><span>{p.name}</span><span className="muted small">{p.email}</span></li>)}{data.absent.length === 0 && <li className="muted">Everyone has checked in.</li>}</ul>
    </>}
    <form className="card" onSubmit={exportCsv}><h3>Export attendance</h3><p className="muted small">Download check-in and check-out records, with lateness, overtime and corrections, as a CSV file.</p><div className="row wrap"><label>From<input type="date" required value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label><label>To<input type="date" required value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></label></div>{exportError && <p className="error" role="alert">{exportError}</p>}<button className="btn secondary" disabled={exporting}><Icon name="doc" size={18} />{exporting ? 'Preparing…' : 'Download CSV'}</button></form>
    {viewing && <Dialog label={viewing.label} className="photo-dialog" onClose={() => setViewing(null)}><div className="section-heading"><h2>{viewing.label}</h2><button autoFocus className="icon-button" onClick={() => setViewing(null)} aria-label="Close photo"><Icon name="close" /></button></div><img src={viewing.url} alt={viewing.label} decoding="async" /></Dialog>}
    {correcting && data && <CorrectDialog timezone={data.timezone} person={correcting.user} record={correcting.record} onClose={() => setCorrecting(null)} onSaved={() => { setCorrecting(null); void mutate(); }} />}
  </div>;
}
