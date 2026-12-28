'use client';

import { useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { api, type AttendanceRecord, type Site } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { ListSkeleton } from '../../components/Skeleton';
import { formatLastActive, type DeviceSession, type LatestRelease } from '../../device';
import { CODE_LENGTH } from '../../employee-codes';
import { formatDuration, formatTime } from '../../format';
import { DeviceRow } from '../Devices';
import PersonAccess from './PersonAccess';

/** One employee code (worker/codes.ts). `person` is null until somebody sets up a profile with it. */
interface EmployeeCode {
  id: number; code: string; label: string; branch: string | null; createdAt: number;
  firstUsedAt: number | null; lastUsedAt: number | null; signIns: number;
  person: { id: number; name: string; phone: string; active: boolean; admin: boolean } | null;
  /** The last two weeks, newest first. */
  attendance: AttendanceRecord[];
  devices: DeviceSession[]; lastDevice: string | null;
}
interface CodeEvent { id: number; at: number; kind: 'sign-in' | 'joined' | 'code' | 'wrong'; summary: string; device: string | null }
interface EmployeeCodes {
  today: string; timezone: string; latest: LatestRelease;
  /** Wrong codes typed in the last 24 hours; code sign-in pauses for everyone at the limit. */
  wrongCodes: { today: number; limit: number };
  activity: CodeEvent[];
  codes: EmployeeCode[]; withoutCode: { id: number; name: string }[];
}

const when = (ms: number, timeZone: string) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone });
const dayName = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const hours = (r: AttendanceRecord, timeZone: string) =>
  `In ${formatTime(r.checkedInAt, timeZone)}${r.checkedOutAt ? ` · Out ${formatTime(r.checkedOutAt, timeZone)} (${formatDuration(r.workMinutes)})` : ''}${r.siteName ? ` · ${r.siteName}` : ''}`;
const nameOf = (c: EmployeeCode) => c.person?.name || c.label || 'New employee';

function Status({ code, today }: { code: EmployeeCode; today: string }) {
  if (!code.person || !code.signIns) return <span className="tag">Not used yet</span>;
  const day = code.attendance.find((r) => r.date === today);
  if (day) return <span className="tag green">{day.checkedOutAt ? 'Clocked out' : 'Clocked in'}</span>;
  return <span className="tag">Not in today</span>;
}

type Filter = 'all' | 'in' | 'out' | 'unused';
const inToday = (c: EmployeeCode, today: string) => c.attendance.some((r) => r.date === today);
const MATCHES: Record<Filter, (c: EmployeeCode, today: string) => boolean> = {
  all: () => true,
  in: (c, today) => !!c.person?.active && inToday(c, today),
  out: (c, today) => !!c.person?.active && !inToday(c, today),
  unused: (c) => !c.signIns,
};
const FEED_START = 8;

type Open = { kind: 'new' } | { kind: 'details' | 'replace' | 'remove' | 'access'; id: number };

/** The Login codes part of Employees. `startNew` opens the new-code form straight away. */
export default function Codes({ startNew = false }: { startNew?: boolean }) {
  const { data, error: loadError, mutate } = useSWR<EmployeeCodes, Error>('/api/admin/codes', { refreshInterval: 30_000 });
  const { data: siteData } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const [open, setOpen] = useState<Open | null>(startNew ? { kind: 'new' } : null);
  const [made, setMade] = useState<{ code: string; name: string } | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [wholeFeed, setWholeFeed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  const show = (next: Open) => { setCopied(false); setError(''); setNotice(''); setMade(null); setOpen(next); };
  const close = () => { setOpen(null); setMade(null); setError(''); };
  const run = async (work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try { await work(); await mutate().catch(() => {}); } catch (err) { setError((err as Error).message); }
    finally { pending.current = false; setBusy(false); }
  };
  const create = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const userId = Number(fields.get('person')) || null;
    const name = userId ? data?.withoutCode.find((p) => p.id === userId)?.name ?? '' : String(fields.get('name') ?? '').trim();
    void run(async () => {
      const { code } = await api<{ code: string }>('/api/admin/codes', {
        method: 'POST', body: JSON.stringify(userId ? { userId } : { siteId: Number(fields.get('site')), name }),
      });
      setMade({ code, name });
    });
  };

  const sites = siteData?.sites ?? [];
  const selected = open && open.kind !== 'new' ? data?.codes.find((c) => c.id === open.id) : undefined;
  const count = (f: Filter) => data?.codes.filter((c) => MATCHES[f](c, data.today)).length ?? 0;
  const q = query.trim().toLowerCase();
  const rows = data?.codes.filter((c) => MATCHES[filter](c, data.today) && (!q || `${nameOf(c)} ${c.code} ${c.branch ?? ''}`.toLowerCase().includes(q))) ?? [];
  const wrong = data?.wrongCodes;
  const paused = !!wrong && wrong.today >= wrong.limit;
  const copy = (code: string) => <button type="button" className="text-button" onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy code'}</button>;
  const tiles: { filter: Filter; label: string }[] = [
    { filter: 'in', label: 'In today' }, { filter: 'out', label: 'Not in yet' },
    { filter: 'unused', label: 'Codes not used' }, { filter: 'all', label: 'All codes' },
  ];

  return <div>
    {notice && <p className="notice" role="status">{notice}</p>}
    <p className="page-intro">Each {CODE_LENGTH}-digit code signs in one employee, once. For a new phone or after signing out, replace their code.</p>
    <button type="button" className="btn block" onClick={() => show({ kind: 'new' })}><Icon name="plus" size={20} />New code</button>
    {loadError && <div className="error" role="alert">{loadError.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
    {!data && !loadError && <ListSkeleton rows={4} label="Loading codes" />}
    {data && <>
      {!!wrong?.today && <div className="code-alert" role="status"><span>
        {paused ? 'Code sign-in is paused after too many wrong codes.' : `${wrong.today} wrong ${wrong.today === 1 ? 'code' : 'codes'} typed in the last 24 hours.`}</span>
        <button type="button" className="link" disabled={busy} onClick={() => void run(async () => { await api('/api/admin/codes/resume', { method: 'POST' }); })}>{paused ? 'Allow sign-in again' : 'Clear'}</button>
      </div>}
      {error && !open && <p className="error" role="alert">{error}</p>}
      {data.codes.length > 0 && <>
        <div className="stats code-stats">{tiles.map((t) => <button key={t.filter} type="button" className="stat code-stat" aria-pressed={filter === t.filter} onClick={() => setFilter(t.filter)}><b>{count(t.filter)}</b><span>{t.label}</span></button>)}</div>
        <label className="code-search"><span className="sr-only">Search codes</span><input type="search" placeholder="Search by name, code or branch" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      </>}
      <ul className="list code-list">{rows.map((c) => {
        const active = c.devices[0] && formatLastActive(c.devices[0]);
        const device = c.devices[0]?.device ?? c.lastDevice;
        return <li key={c.id}>
          <button type="button" className="code-row" onClick={() => show({ kind: 'details', id: c.id })}>
            <span className="code-digits">{c.code}</span>
            <span className="grow">
              <span className="code-name">{nameOf(c)}</span>
              <span className="muted small">{c.person ? [device ?? 'No device yet', c.devices.length ? active : 'Signed out', c.devices.length > 1 && `${c.devices.length} devices`].filter(Boolean).join(' · ') : c.branch ?? 'No branch'}</span>
            </span>
            <Status code={c} today={data.today} />
          </button>
        </li>;
      })}{data.codes.length === 0 && <li className="muted">No codes yet. Make one for each employee.</li>}
        {data.codes.length > 0 && rows.length === 0 && <li className="muted">{q ? 'No codes match your search.' : 'Nobody here right now.'}</li>}</ul>
      {data.withoutCode.length > 0 && <p className="muted small">No code yet: {data.withoutCode.map((p) => p.name).join(', ')}. Make one for each of them.</p>}
      <h3>Sign-in activity</h3>
      <ul className="list">{(wholeFeed ? data.activity : data.activity.slice(0, FEED_START)).map((e) => <li key={e.id}>
        <div className="grow"><div>{e.summary}</div><div className="muted small">{[when(e.at, data.timezone), e.device].filter(Boolean).join(' · ')}</div></div>
        {e.kind === 'wrong' && <span className="tag bad">Refused</span>}
        {e.kind === 'joined' && <span className="tag green">New profile</span>}
      </li>)}{data.activity.length === 0 && <li className="muted">Sign-ins, new profiles and wrong codes will show here.</li>}</ul>
      {!wholeFeed && data.activity.length > FEED_START && <button type="button" className="text-button" onClick={() => setWholeFeed(true)}>Show more</button>}
    </>}

    {open?.kind === 'new' && <Dialog label="New employee code" onClose={close} dismissible={!busy}><form className="dialog-form" onSubmit={create}>
      <div className="section-heading"><h2>{made ? 'Code ready' : 'New employee code'}</h2><button type="button" className="icon-button" disabled={busy} onClick={close} aria-label="Close"><Icon name="close" /></button></div>
      {made ? <>
        <p className="code-digits large">{made.code}</p>
        <p className="muted">Give this to {made.name || 'one employee'} only. It works once, on one phone.</p>
        {copy(made.code)}
        <button type="button" className="btn primary" onClick={close}>Done</button>
      </> : <NewCode sites={sites} people={data?.withoutCode ?? []} busy={busy} error={error} />}
    </form></Dialog>}

    {open?.kind === 'details' && selected && data && <Dialog label={nameOf(selected)} onClose={close}><div className="dialog-form">
      <div className="section-heading"><h2>{nameOf(selected)}</h2><button type="button" className="icon-button" onClick={close} aria-label="Close"><Icon name="close" /></button></div>
      <p className="code-digits large">{selected.code}</p>
      <p className="muted small">{[selected.branch ?? 'No branch', selected.person?.phone].filter(Boolean).join(' · ')}</p>
      {selected.person ? <>
        <p className="small">{selected.lastUsedAt
          ? `First used ${when(selected.firstUsedAt ?? selected.lastUsedAt, data.timezone)} · Last sign-in ${when(selected.lastUsedAt, data.timezone)} · ${selected.signIns} ${selected.signIns === 1 ? 'sign-in' : 'sign-ins'}`
          : 'They haven’t signed in with this code yet.'}{selected.signIns > 0 && ' This code is used up. Replace it to sign them in again.'}</p>
        <h3>Attendance, last 14 days</h3>
        <ul className="list">{selected.attendance.map((r) => <li key={r.id}><div className="grow"><div>{r.date === data.today ? 'Today' : dayName(r.date)}</div><div className="muted small">{hours(r, data.timezone)}</div></div></li>)}
          {selected.attendance.length === 0 && <li className="muted">No clock-ins yet.</li>}</ul>
        <h3>Devices signed in</h3>
        {selected.devices.length > 0 ? <ul className="device-list">{selected.devices.map((d) => <DeviceRow key={d.id} session={d} latest={data.latest} />)}</ul>
          : <p className="muted small">None right now.{selected.lastDevice && ` Last used on ${selected.lastDevice}.`}</p>}
      </> : <p className="muted">Nobody has used this code yet. Made {when(selected.createdAt, data.timezone)}.</p>}
      {!selected.person?.admin && <button type="button" className="text-button" onClick={() => show({ kind: 'replace', id: selected.id })}>Replace code</button>}
      {selected.person && !selected.person.admin && <button type="button" className="link danger" onClick={() => show({ kind: 'access', id: selected.id })}>Remove access</button>}
      {!selected.person && <button type="button" className="link danger" onClick={() => show({ kind: 'remove', id: selected.id })}>Remove code</button>}
    </div></Dialog>}

    {open?.kind === 'access' && selected?.person && <PersonAccess person={selected.person} onClose={close} onDone={(message) => { close(); setNotice(message); void mutate(); }} />}

    {(open?.kind === 'replace' || open?.kind === 'remove') && (selected || made) && <Dialog label={open.kind === 'replace' ? 'Replace code' : 'Remove code'} onClose={close} dismissible={!busy}><div className="dialog-form">
      <div className="section-heading"><h2>{made ? 'New code ready' : open.kind === 'replace' ? 'Replace code?' : 'Remove code?'}</h2><button type="button" className="icon-button" disabled={busy} onClick={close} aria-label="Close"><Icon name="close" /></button></div>
      {made ? <>
        <p className="code-digits large">{made.code}</p>
        <p className="muted">Give this to {made.name} only. It works once, and the old code no longer works.</p>
        {copy(made.code)}
        <button type="button" className="btn primary" onClick={close}>Done</button>
      </> : selected && <>
        <p className="muted">{open.kind === 'remove' ? `${selected.code} will stop working.`
          : selected.person ? `${selected.code} will stop working and ${selected.person.name} will be signed out on every device. Their profile and attendance stay.`
          : `${selected.code} will stop working and you get a new one to share.`}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className={`btn ${open.kind === 'remove' ? 'danger' : 'primary'}`} disabled={busy} onClick={() => void run(async () => {
          if (open.kind === 'remove') {
            await api(`/api/admin/codes/${selected.id}`, { method: 'DELETE' });
            close();
          } else {
            const { code } = await api<{ code: string }>(`/api/admin/codes/${selected.id}/replace`, { method: 'POST' });
            setMade({ code, name: selected.person?.name || selected.label || 'one employee' });
          }
        })}>{busy ? 'Saving…' : open.kind === 'replace' ? 'Replace code' : 'Remove code'}</button>
      </>}
    </div></Dialog>}
  </div>;
}

function NewCode({ sites, people, busy, error }: { sites: Site[]; people: { id: number; name: string }[]; busy: boolean; error: string }) {
  const [person, setPerson] = useState('');
  return <>
    {people.length > 0 && <label>For<select name="person" value={person} disabled={busy} onChange={(e) => setPerson(e.target.value)}>
      <option value="">Someone new</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>}
    {!person && (sites.length ? <>
      <label>Name (optional)<input name="name" autoComplete="off" maxLength={100} disabled={busy} /></label>
      <label>Branch<select name="site" required disabled={busy}>
        {sites.length > 1 && <option value="">Choose branch</option>}
        {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
    </> : <p>Add a work location in Branches first.</p>)}
    {error && <p className="error" role="alert">{error}</p>}
    {(person || sites.length > 0) && <button className="btn primary" disabled={busy}>{busy ? 'Making code…' : 'Make code'}</button>}
  </>;
}
