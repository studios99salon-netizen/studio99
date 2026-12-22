'use client';

import { useMemo, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { dateInTimezone } from '../../../worker/geo';
import { ApiError, accessOf, apiFetch, signInName, type AttendanceRecord } from '../../api';
import { attendanceForDate, canEditAttendance } from '../../attendance-actions';
import { useAuth } from '../../auth';
import AttendanceThumbnail from '../../components/AttendanceThumbnail';
import DayStatusTags from '../../components/DayStatusTags';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import PhotoMorph from '../../components/PhotoMorph';
import { formatClock, formatDate, formatDuration, formatTime, todayLocal } from '../../format';
import { AddAttendanceDialog, CorrectDialog, type DayData, type Person } from '../admin/Dashboard';
import { DashHeader, NotStartedNotice, PersonCell, StatePill, StatRow, dayStates, longDate, type DayState } from './parts';

type Filter = 'all' | 'in' | 'late' | 'absent' | 'leave';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'in', label: 'Present' },
  { value: 'late', label: 'Late' },
  { value: 'absent', label: 'Absent' },
  { value: 'leave', label: 'On leave or off' },
];

const shiftDate = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

function matches(state: DayState, filter: Filter) {
  if (filter === 'all') return true;
  if (filter === 'in') return state.kind === 'in' || state.kind === 'late' || state.kind === 'done' || state.kind === 'present';
  if (filter === 'late') return 'record' in state && !!state.record.status?.late;
  if (filter === 'leave') return state.kind === 'leave' || state.kind === 'remote' || state.kind === 'off';
  return state.kind === 'absent';
}

function ExportDialog({ today, onClose }: { today: string; onClose: () => void }) {
  const [from, setFrom] = useState(today.slice(0, 8) + '01');
  const [to, setTo] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const download = async (e: FormEvent) => {
    e.preventDefault();
    if (running.current) return;
    if (from > to) { setError('Choose an end date on or after the start date.'); return; }
    running.current = true; setBusy(true); setError(null);
    try {
      const blob = await (await apiFetch(`/api/admin/export.csv?from=${from}&to=${to}`)).blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `attendance-${from}-to-${to}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      onClose();
    } catch (err) { setError((err as ApiError).message); } finally { running.current = false; setBusy(false); }
  };
  return <Dialog label="Export attendance" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={download}>
      <div className="section-heading"><h2>Export attendance</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p className="muted small">Check-in and check-out records, with lateness, overtime and corrections, as a CSV file.</p>
      <div className="when-fields two"><label>From<input type="date" required value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label><label>To<input type="date" required value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></label></div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Preparing…' : 'Download CSV'}</button>
    </form>
  </Dialog>;
}

interface Row { person: Person; state: DayState; meta?: string }

export default function Attendance() {
  const { user: me } = useAuth();
  const [selected, setSelected] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const { data: response, error, mutate, isLoading } = useSWR<DayData, Error>(selected ? `/api/admin/attendance?date=${selected}` : '/api/admin/attendance', { refreshInterval: selected ? 0 : 30_000 });
  const today = response ? dateInTimezone(new Date(), response.timezone) : todayLocal();
  const date = selected || today;
  const data = attendanceForDate(response, date);
  const [viewing, setViewing] = useState<{ url: string; label: string; from: HTMLElement } | null>(null);
  const [correcting, setCorrecting] = useState<{ user: Person; record: AttendanceRecord } | null>(null);
  const [adding, setAdding] = useState<Person | null>(null);
  const [exporting, setExporting] = useState(false);
  // Managers cannot add or correct their own day; the server enforces it, the button is just hidden.
  const canEdit = (p: Person) => canEditAttendance(accessOf(me), me?.id, p.id);

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    const states = dayStates(data);
    const people: Person[] = [...data.present.map((p) => p.user), ...data.absent, ...(data.onLeave ?? []), ...(data.dayOff ?? []), ...(data.notStarted ?? [])];
    const q = query.trim().toLowerCase();
    return people
      .map((person) => ({ person, state: states.get(person.id)! }))
      .filter((r) => matches(r.state, filter) && (!q || `${r.person.name} ${r.person.username ?? ''} ${r.person.email}`.toLowerCase().includes(q)));
  }, [data, filter, query]);

  const s = data?.summary;
  const go = (d: string) => {
    setViewing(null);
    setCorrecting(null);
    setAdding(null);
    setSelected(d >= today ? '' : d);
  };

  return <div className="db-page">
    <DashHeader eyebrow="Attendance" title={date === today ? 'Today' : formatDate(date)}>
      <div className="db-datepicker">
        <button className="icon-button" onClick={() => go(shiftDate(date, -1))} aria-label="Previous day"><Icon name="chevronLeft" size={18} /></button>
        <label><span className="sr-only">Attendance date</span><input type="date" value={date} max={today} onChange={(e) => e.target.value && go(e.target.value)} /></label>
        <button className="icon-button" onClick={() => go(shiftDate(date, 1))} disabled={date >= today} aria-label="Next day"><Icon name="chevron" size={18} /></button>
      </div>
      {date !== today && <button className="btn secondary compact" onClick={() => go('')}>Today</button>}
      <button className="btn primary compact" onClick={() => setExporting(true)}><Icon name="doc" size={16} />Export CSV</button>
    </DashHeader>

    {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
    {data && <>
      <StatRow label="Attendance summary" stats={[
        { label: 'Present', value: s?.present ?? data.present.length, tone: 'ok' },
        { label: 'Late', value: s?.late ?? 0, tone: 'accent' },
        { label: 'Absent', value: s?.absent ?? data.absent.length, tone: 'bad' },
        { label: 'On leave', value: s?.onLeave ?? data.onLeave?.length ?? 0 },
        { label: 'No check-out', value: s?.missedCheckout ?? 0, tone: 'bad' },
      ]} />
      <NotStartedNotice start={data.attendanceStart} date={date} />
      {data.closed && <p className="notice" role="status">Salon closed: {data.closed}. Nobody is counted absent; anyone who came in is still listed with their times.</p>}
      {data.rules && <p className="small muted db-hint">Shift {formatClock(data.rules.shiftStart)}–{formatClock(data.rules.shiftEnd)} · {data.rules.graceMinutes} min grace · times in {data.timezone}{date !== today && ' · the rules that applied on this day'}</p>}
    </>}

    <div className="db-toolbar">
      <div className="db-filters" role="group" aria-label="Show">
        {FILTERS.map((f) => <button key={f.value} className={filter === f.value ? 'active' : ''} aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>{f.label}</button>)}
      </div>
      <label className="db-search"><span className="sr-only">Search people</span><input type="search" placeholder="Search by name or username" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
    </div>

    <div className="db-table-wrap" aria-busy={isLoading}>
      <table className="db-table db-stack">
        <caption className="sr-only">Attendance for {longDate(date)}</caption>
        <thead><tr>
          <th scope="col">Employee</th><th scope="col">Status</th><th scope="col" className="num">In</th><th scope="col" className="num">Out</th>
          <th scope="col" className="num">Hours</th><th scope="col">Branch</th><th scope="col">Photos</th><th scope="col"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>
          {!data && !error && Array.from({ length: 5 }, (_, i) => <tr key={i} aria-hidden="true"><td colSpan={8}><span className="skeleton sk-line" style={{ width: `${70 - i * 8}%` }} /></td></tr>)}
          {data && rows.map(({ person, state }) => {
            const record = 'record' in state ? state.record : null;
            return <tr key={person.id}>
              <th scope="row"><PersonCell person={person} meta={signInName(person)} /></th>
              <td data-label="Status" className="db-wide"><span className="db-status"><StatePill state={state} />{record && <DayStatusTags record={record} compact />}</span></td>
              <td data-label="In" className="num">{record ? formatTime(record.checkedInAt, data.timezone) : <span className="muted db-dash">—</span>}</td>
              <td data-label="Out" className="num">{record?.checkedOutAt ? formatTime(record.checkedOutAt, data.timezone) : record ? <span className="db-quiet">Still in</span> : <span className="muted db-dash">—</span>}</td>
              <td data-label="Hours" className="num">{record?.checkedOutAt ? formatDuration(record.workMinutes) : <span className="muted db-dash">—</span>}</td>
              <td data-label="Branch">{record ? (record.siteName ?? <span className="muted">{record.manual ? 'No branch' : 'Removed location'}</span>) : <span className="muted db-dash">—</span>}</td>
              <td data-label="Photos">{record && !record.manual ? <span className="db-photos">
                <AttendanceThumbnail id={record.id} name={person.name} onOpen={(url, from) => setViewing({ url, label: `${person.name}, check-in`, from })} />
                {record.hasCheckoutPhoto && <AttendanceThumbnail id={record.id} name={person.name} checkout onOpen={(url, from) => setViewing({ url, label: `${person.name}, check-out`, from })} />}
              </span> : <span className="muted db-dash">—</span>}</td>
              <td className="db-actions">
                {record && canEdit(person) && <button className="link" onClick={() => setCorrecting({ user: person, record })} aria-label={`Correct ${person.name}’s attendance`}>Correct</button>}
                {state.kind === 'absent' && canEdit(person) && <button className="link" onClick={() => setAdding(person)} aria-label={`Add ${person.name}’s attendance`}>Add attendance</button>}
              </td>
            </tr>;
          })}
        </tbody>
      </table>
      {data && rows.length === 0 && <p className="muted db-empty">{query || filter !== 'all' ? 'No one matches this filter.' : 'Nobody was on the team on this date.'}</p>}
    </div>

    {viewing && <PhotoMorph key={viewing.url} url={viewing.url} label={viewing.label} from={viewing.from} onClose={() => setViewing(null)} />}
    {exporting && <ExportDialog today={today} onClose={() => setExporting(false)} />}
    {adding && data && <AddAttendanceDialog timezone={data.timezone} person={adding} date={data.date} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); void mutate(); }} />}
    {correcting && data && <CorrectDialog timezone={data.timezone} person={correcting.user} record={correcting.record} onClose={() => setCorrecting(null)} onSaved={() => { setCorrecting(null); void mutate(); }} />}
  </div>;
}
