'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import useSWRInfinite from 'swr/infinite';
import { ApiError, api, signInName, type AdminUser, type AuditEntry } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { formatJournalTime, readableSummary, todayLocal } from '../../format';
import { ERASE_WORD, type EraseBackupsResult, type EraseHistoryResult, type EraseWaiting } from '../../erase';
import { DashHeader, Section, StatRow } from './parts';

/** One record change from the journal (worker/journal.ts): the whole record before and after. */
export interface Change {
  id: string; at: number; collection: string; label: string; docId: number | string; op: 'insert' | 'update' | 'delete';
  before: Record<string, unknown> | null; after: Record<string, unknown> | null; fields: string[]; userId: number | null;
  batch: string; actor: string; actorId: number | null; requestId: string | null; method: string | null; path: string | null;
}
export interface Freeze { id: number; collection: string | null; docId: number | string | null; userId: number | null; month: string | null; label: string; reason: string; by: string; at: number }
interface System { counts: { activeUsers: number; sessions: number; failedLogins24h: number; changes24h: number } }

type View = 'activity' | 'signins' | 'changes';
const VIEWS: { value: View; label: string }[] = [
  { value: 'activity', label: 'Activity' },
  { value: 'signins', label: 'Sign-ins' },
  { value: 'changes', label: 'Record changes' },
];

/** Kinds of record that can be frozen on their own, as the server names them. */
const KINDS: { value: string; label: string }[] = [
  { value: 'attendance', label: 'Attendance' }, { value: 'employee_pay', label: 'Pay & targets' }, { value: 'requests', label: 'Requests' },
  { value: 'users', label: 'People' }, { value: 'tasks', label: 'Tasks' }, { value: 'employee_goals', label: 'Goals' },
  { value: 'sites', label: 'Branches' }, { value: 'settings', label: 'Settings' }, { value: 'invoices', label: 'Invoices' },
];

const when = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const humanize = (field: string) => (field.charAt(0).toUpperCase() + field.slice(1)).replace(/_/g, ' ').replace(/\bid\b/, 'ID');

/** A field value as a person reads it: times as dates, hidden secrets as words, nothing as a dash. */
function value(field: string, v: unknown, timezone: string): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string' && v.startsWith('secret:')) return `Hidden · ${v.slice(7, 11)}`;
  if (typeof v === 'number' && /_at$/.test(field) && v > 1e9) return formatJournalTime(v > 1e12 ? v : v * 1000, timezone);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

const OP_LABEL: Record<Change['op'], string> = { insert: 'Created', update: 'Changed', delete: 'Deleted' };
const OP_TONE: Record<Change['op'], string> = { insert: 'green', update: 'accent', delete: 'red' };

function Diff({ change, timezone, all }: { change: Change; timezone: string; all?: boolean }) {
  const fields = all ? [...new Set([...Object.keys(change.before ?? {}), ...Object.keys(change.after ?? {})])].filter((f) => f !== '_id') : change.fields;
  if (!fields.length) return <p className="muted small">No field values changed.</p>;
  return <dl className="db-diff">
    {fields.map((f) => {
      const changed = change.fields.includes(f);
      return <div key={f} className={changed ? 'changed' : ''}>
        <dt>{humanize(f)}</dt>
        {change.op !== 'insert' && <dd className="before"><span className="sr-only">Before: </span>{value(f, change.before?.[f], timezone)}</dd>}
        {change.op !== 'delete' && <dd className="after"><span className="sr-only">After: </span>{value(f, change.after?.[f], timezone)}</dd>}
      </div>;
    })}
  </dl>;
}

/** Undo needs a reason. When the record changed again since, the server says so and the admin can undo anyway. */
function UndoDialog({ title, path, onClose, onDone }: { title: string; path: string; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (force: boolean) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await api(path, { method: 'POST', body: JSON.stringify({ reason, force }) });
      onDone(`${title} — done. The undo is in the activity log and can itself be undone.`);
    } catch (err) {
      setError((err as ApiError).message);
      setConflict((err as ApiError).status === 409 && /changed again/.test((err as ApiError).message));
      setBusy(false);
    }
  };
  return <Dialog label={title} onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void submit(false); }}>
      <div className="section-heading"><h2>{title}</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p className="muted small">The record goes back to how it was before this change. Passwords and face references are never kept in history, so they stay as they are now.</p>
      <label>Reason<input autoFocus required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Corrected by mistake" /><span className="small">Saved to the activity log.</span></label>
      {error && <p className="error" role="alert">{error}</p>}
      {conflict ? <button type="button" className="btn danger" disabled={busy || reason.trim().length < 3} onClick={() => void submit(true)}>{busy ? 'Undoing…' : 'Undo anyway and overwrite'}</button>
        : <button className="btn primary" disabled={busy}>{busy ? 'Undoing…' : 'Undo'}</button>}
    </form>
  </Dialog>;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** Erases the copies an undone import left in history, then replaces the backups that held them. Both are permanent. */
function EraseDialog({ waiting, onClose, onDone, onChanged }: { waiting: EraseWaiting; onClose: () => void; onDone: (message: string) => void; onChanged: () => void }) {
  const [reason, setReason] = useState('');
  const [word, setWord] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [historyDone, setHistoryDone] = useState(waiting.imports.length === 0);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (step) return;
    setError(null);
    const body = JSON.stringify({ confirm: word, reason });
    try {
      let erased = 0;
      if (!historyDone) {
        setStep('Erasing history…');
        erased = (await api<EraseHistoryResult>('/api/admin/erase/history', { method: 'POST', body })).erased;
        setHistoryDone(true);
        onChanged();
      }
      setStep('Replacing backups…');
      const left = await api<EraseWaiting>('/api/admin/erase');
      const backups = left.backups.length ? await api<EraseBackupsResult>('/api/admin/erase/backups', { method: 'POST', body }) : null;
      onDone(`Erased for good: ${plural(erased, 'history entry', 'history entries')}. ${backups ? `New backup saved as ${backups.fresh}; older ones removed: ${backups.removed.join(', ') || 'none'}.` : 'No backup held these records.'}`);
    } catch (err) { setError((err as ApiError).message); setStep(null); }
  };
  return <Dialog label="Erase for good" onClose={onClose} dismissible={!step}>
    <form className="dialog-form" onSubmit={submit}>
      <div className="section-heading"><h2>Erase for good</h2><button type="button" className="icon-button" disabled={!!step} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      {!historyDone && <p>{plural(waiting.entries, 'history entry', 'history entries')} about {plural(waiting.imports.reduce((n, i) => n + i.records, 0), 'imported client')} who are no longer on the client list.</p>}
      <p className="muted small">A new backup is made first, then every backup saved while these clients were stored is removed. You won’t be able to restore the app to those days, and the undo can no longer be undone. The activity log stays.</p>
      <label>Reason<input autoFocus required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Clients of another branch" /></label>
      <label>Type {ERASE_WORD} to confirm<input required autoComplete="off" value={word} onChange={(e) => setWord(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn danger" disabled={!!step || word !== ERASE_WORD}>{step ?? 'Erase for good'}</button>
    </form>
  </Dialog>;
}

type FreezeScope = 'person' | 'month' | 'record' | 'kind';
export interface FreezePreset { scope: FreezeScope; collection?: string; docId?: number | string; userId?: number; label?: string }

function FreezeDialog({ people, preset, onClose, onDone }: { people: AdminUser[]; preset?: FreezePreset; onClose: () => void; onDone: (message: string) => void }) {
  const [scope, setScope] = useState<FreezeScope>(preset?.scope ?? 'person');
  const [userId, setUserId] = useState(preset?.userId ? String(preset.userId) : '');
  const [collection, setCollection] = useState(preset?.collection ?? 'attendance');
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    const body: Record<string, unknown> = { reason };
    if (scope === 'person') { body.userId = Number(userId); }
    if (scope === 'month') { body.collection = collection; body.month = month; if (userId) body.userId = Number(userId); }
    if (scope === 'record') { body.collection = preset?.collection; body.docId = preset?.docId; }
    if (scope === 'kind') { body.collection = collection; }
    try {
      const { freeze } = await api<{ freeze: Freeze }>('/api/admin/freezes', { method: 'POST', body: JSON.stringify(body) });
      onDone(`Frozen: ${freeze.label}. Nobody can change it until it is unfrozen.`);
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };
  const scopes: { value: FreezeScope; label: string; summary: string }[] = [
    { value: 'person', label: 'A person', summary: 'Their account, attendance, pay, requests, tasks and goals. They also cannot clock in.' },
    { value: 'month', label: 'A month', summary: 'Lock attendance, pay or requests for a month, for example once payroll is done.' },
    ...(preset?.scope === 'record' ? [{ value: 'record' as const, label: 'This record', summary: preset.label ?? 'Only this one record.' }] : []),
    { value: 'kind', label: 'All of one kind', summary: 'Every record of one kind, such as all branches or all settings.' },
  ];
  return <Dialog label="Freeze data" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form db-dialog-wide" onSubmit={submit}>
      <div className="section-heading"><h2>Freeze data</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p className="muted small">Frozen data cannot be changed by anyone, admins included, until it is unfrozen. People who try see your reason.</p>
      <fieldset className="db-levels" disabled={busy}>
        <legend className="sr-only">What to freeze</legend>
        {scopes.map((s) => <label key={s.value} className={scope === s.value ? 'active' : ''}>
          <input type="radio" name="freeze-scope" value={s.value} checked={scope === s.value} onChange={() => setScope(s.value)} />
          <span><b>{s.label}</b><span className="small muted">{s.summary}</span></span>
        </label>)}
      </fieldset>
      {(scope === 'person' || scope === 'month') && <label>{scope === 'month' ? 'Only for this person (optional)' : 'Person'}
        <select required={scope === 'person'} value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">{scope === 'month' ? 'Everyone' : 'Choose a person'}</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name} · {signInName(p)}</option>)}
        </select></label>}
      {(scope === 'month' || scope === 'kind') && <div className="when-fields two">
        <label>Kind of record<select value={collection} onChange={(e) => setCollection(e.target.value)}>
          {KINDS.filter((k) => scope === 'kind' || ['attendance', 'employee_pay', 'requests', 'invoices'].includes(k.value)).map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select></label>
        {scope === 'month' && <label>Month<input type="month" required value={month} onChange={(e) => setMonth(e.target.value)} /></label>}
      </div>}
      <label>Reason<input required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. March payroll closed" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Freezing…' : 'Freeze'}</button>
    </form>
  </Dialog>;
}

function UnfreezeDialog({ freeze, onClose, onDone }: { freeze: Freeze; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await api(`/api/admin/freezes/${freeze.id}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
      onDone(`Unfrozen: ${freeze.label}. It can be changed again.`);
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };
  return <Dialog label={`Unfreeze ${freeze.label}`} onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={submit}>
      <div className="section-heading"><h2>Unfreeze</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p>{freeze.label}</p>
      <p className="muted small">Frozen by {freeze.by} on {when(freeze.at)}: “{freeze.reason}”</p>
      <label>Reason (optional)<input autoFocus maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Dispute resolved" /><span className="small">Saved to the activity log.</span></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Unfreezing…' : 'Unfreeze'}</button>
    </form>
  </Dialog>;
}

function FreezeList({ freezes, onDone }: { freezes: Freeze[] | undefined; onDone: (message: string) => void }) {
  const [lifting, setLifting] = useState<Freeze | null>(null);
  if (!freezes) return <span className="skeleton sk-line" style={{ width: '60%' }} />;
  return <>
    {lifting && <UnfreezeDialog freeze={lifting} onClose={() => setLifting(null)} onDone={(m) => { setLifting(null); onDone(m); }} />}
    {freezes.length === 0 ? <p className="muted">Nothing is frozen. Freeze a person, a month or a record to stop any change to it.</p>
      : <ul className="db-freezes">{freezes.map((f) => <li key={f.id}>
          <Icon name="lock" size={16} />
          <span className="grow"><b>{f.label.charAt(0).toUpperCase() + f.label.slice(1)}</b><span className="muted small">“{f.reason}” · {f.by} · {when(f.at)}</span></span>
          <button className="btn secondary compact" onClick={() => setLifting(f)}>Unfreeze</button>
        </li>)}</ul>}
  </>;
}

/** Side panel for an activity entry: the record changes it saved, with undo for the lot. */
function ActivityPanel({ entry, onClose, onUndo }: { entry: AuditEntry; onClose: () => void; onUndo: (title: string, path: string) => void }) {
  const batch = entry.batch;
  const { data, error } = useSWR<ChangePage, Error>(batch ? `/api/admin/history?batch=${batch}` : null);
  const changes = data?.changes ?? [];
  return <aside className="db-panel" aria-label="Activity details">
    <div className="db-panel-head"><span><b>{readableSummary(entry.summary)}</b><span className="muted small" style={{ display: 'block' }}>{entry.actor} · {when(entry.at)}</span></span>
      <button className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button></div>
    {entry.reason && <dl className="db-facts"><dt>Reason</dt><dd>{entry.reason}</dd></dl>}
    <h3 className="db-subhead">Records changed{data ? ` · ${changes.length}` : ''}</h3>
    {error ? <p className="error" role="alert">{error.message}</p> : !batch ? <p className="muted small">Recorded before record history began.</p>
      : !data ? <span className="skeleton sk-line" style={{ width: '70%' }} />
      : !changes.length ? <p className="muted small">This action did not change any stored record{entry.action.startsWith('auth.') ? ' (sign-ins are kept here, in the activity log)' : ''}.</p>
      : changes.map((c) => <div key={c.id} className="db-change">
          <p><span className={`pill ${OP_TONE[c.op]}`}>{OP_LABEL[c.op]}</span> {c.label} #{c.docId}</p>
          <Diff change={c} timezone={data.timezone} />
        </div>)}
    {changes.length > 0 && <button className="btn secondary compact" onClick={() => onUndo('Undo this action', `/api/admin/history/batch/${batch}/undo`)}><Icon name="history" size={16} />Undo this action</button>}
    <p className="muted small db-panel-note">{entry.action} · #{entry.id}</p>
  </aside>;
}

function ChangePanel({ change, timezone, onClose, onUndo, onFreeze, onRecord }: {
  change: Change; timezone: string; onClose: () => void; onUndo: (title: string, path: string) => void; onFreeze: (p: FreezePreset) => void; onRecord: () => void;
}) {
  const [all, setAll] = useState(false);
  return <aside className="db-panel" aria-label="Record change details">
    <div className="db-panel-head"><span><b><span className={`pill ${OP_TONE[change.op]}`}>{OP_LABEL[change.op]}</span> {change.label} #{change.docId}</b>
      <span className="muted small" style={{ display: 'block' }}>{change.actor} · {formatJournalTime(change.at, timezone)}</span></span>
      <button className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button></div>
    <div className="db-diff-head"><h3 className="db-subhead">{change.op === 'update' ? 'Before → after' : change.op === 'insert' ? 'Created with' : 'Held before deletion'}</h3>
      <button className="link" onClick={() => setAll((v) => !v)} aria-pressed={all}>{all ? 'Changed fields only' : 'All fields'}</button></div>
    <Diff change={change} timezone={timezone} all={all} />
    <div className="db-panel-actions">
      <button className="btn secondary compact" onClick={() => onUndo('Undo this change', `/api/admin/history/${change.id}/undo`)}><Icon name="history" size={16} />Undo</button>
      <button className="btn secondary compact" onClick={onRecord}><Icon name="clipboard" size={16} />Record history</button>
      {change.op !== 'delete' && change.collection !== 'freezes' && <button className="btn secondary compact" onClick={() => onFreeze({ scope: 'record', collection: change.collection, docId: change.docId, label: `${change.label} #${change.docId}` })}><Icon name="lock" size={16} />Freeze</button>}
    </div>
    <dl className="db-facts db-panel-note">
      <dt>Request</dt><dd>{change.method} {change.path ?? '—'}</dd>
      <dt>Request ID</dt><dd>{change.requestId ?? '—'}</dd>
      <dt>Change ID</dt><dd>{change.id}</dd>
    </dl>
  </aside>;
}

interface AuditPage { entries: AuditEntry[]; next: number | null }
interface ChangePage { changes: Change[]; timezone: string; next: string | null }

export default function History() {
  const [view, setView] = useState<View>('activity');
  const [person, setPerson] = useState('');
  // One local day to look at, or '' for everything newest first.
  const [day, setDay] = useState('');
  const [record, setRecord] = useState<{ collection: string; docId: number | string; label: string } | null>(null);
  const [openAudit, setOpenAudit] = useState<AuditEntry | null>(null);
  const [openChange, setOpenChange] = useState<Change | null>(null);
  const [undo, setUndo] = useState<{ title: string; path: string } | null>(null);
  const [freezing, setFreezing] = useState<FreezePreset | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { data: people } = useSWR<{ users: AdminUser[] }, Error>('/api/admin/users');
  const { data: system, mutate: refreshSystem } = useSWR<System, Error>('/api/admin/system');
  const { data: freezeData, mutate: refreshFreezes } = useSWR<{ freezes: Freeze[] }, Error>('/api/admin/freezes');

  const { data: waiting, mutate: refreshWaiting } = useSWR<EraseWaiting, Error>('/api/admin/erase');
  const [erasing, setErasing] = useState<EraseWaiting | null>(null);

  const auditKey = (i: number, prev: AuditPage | null) => {
    if (view === 'changes' || (prev && prev.next === null)) return null;
    const p = new URLSearchParams();
    if (view === 'signins') p.set('action', 'auth.');
    if (person) p.set(view === 'signins' ? 'entityId' : 'actorId', person);
    if (day) p.set('day', day);
    if (i > 0 && prev?.next) p.set('before', String(prev.next));
    return `/api/admin/audit?${p}`;
  };
  const changeKey = (i: number, prev: ChangePage | null) => {
    if (view !== 'changes' || (prev && prev.next === null)) return null;
    const p = new URLSearchParams();
    if (record) { p.set('collection', record.collection); p.set('docId', String(record.docId)); }
    else if (person) p.set('userId', person);
    if (day) p.set('day', day);
    if (i > 0 && prev?.next) p.set('before', prev.next);
    return `/api/admin/history?${p}`;
  };
  const audit = useSWRInfinite<AuditPage, Error>(auditKey, { revalidateFirstPage: true });
  const changes = useSWRInfinite<ChangePage, Error>(changeKey, { revalidateFirstPage: true });
  const list = view === 'changes' ? changes : audit;
  const auditRows = audit.data?.flatMap((p) => p.entries) ?? [];
  const changeRows = changes.data?.flatMap((p) => p.changes) ?? [];
  const journalTimezone = changes.data?.[0]?.timezone;
  const more = view === 'changes' ? changes.data?.[changes.data.length - 1]?.next != null : audit.data?.[audit.data.length - 1]?.next != null;
  const loading = !list.data && !list.error;
  const panelOpen = (view === 'changes' && openChange) || (view !== 'changes' && openAudit);

  const nameOf = (id: number | null) => (id === null ? null : people?.users.find((p) => p.id === id)?.name ?? null);
  const done = (message: string) => {
    setNotice(message); setErasing(null); setUndo(null); setFreezing(null); setOpenAudit(null); setOpenChange(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    void audit.mutate(); void changes.mutate(); void refreshFreezes(); void refreshSystem(); void refreshWaiting();
  };
  const switchView = (v: View) => { setView(v); setOpenAudit(null); setOpenChange(null); setRecord(null); };

  return <div className="db-page">
    <DashHeader eyebrow="History & control" title="History">
      <button className="btn primary compact" onClick={() => { setNotice(null); setFreezing({ scope: 'person' }); }}><Icon name="lock" size={16} />Freeze data</button>
    </DashHeader>

    {notice && <p className="notice" role="status">{notice}</p>}
    <StatRow label="Last 24 hours" stats={[
      { label: 'Actions (24 h)', value: system ? system.counts.changes24h : '—', tone: 'accent' },
      { label: 'Failed sign-ins (24 h)', value: system ? system.counts.failedLogins24h : '—', tone: system?.counts.failedLogins24h ? 'bad' : undefined },
      { label: 'Signed-in devices', value: system ? system.counts.sessions : '—' },
      { label: 'Frozen', value: freezeData ? freezeData.freezes.length : '—', tone: freezeData?.freezes.length ? 'accent' : undefined },
    ]} />

    <Section label="Frozen" count={freezeData?.freezes.length}>
      <FreezeList freezes={freezeData?.freezes} onDone={done} />
    </Section>

    {waiting && (waiting.imports.length > 0 || waiting.backups.length > 0) && <Section label="Undone imports still stored" count={waiting.imports.length + waiting.backups.length}>
      <ul className="db-freezes">
        {waiting.imports.map((i) => <li key={i.at}><Icon name="history" size={16} /><span className="grow"><b>{readableSummary(i.summary)}</b><span className="muted small">{when(i.at)} · {plural(i.records, 'client')}, removed from the list but kept in history</span></span></li>)}
        {waiting.backups.map((b) => <li key={b.name}><Icon name="doc" size={16} /><span className="grow"><b>{b.name}</b><span className="muted small">Backup from {when(b.savedAt)}, holding erased clients</span></span></li>)}
      </ul>
      <button className="btn secondary compact" onClick={() => { setNotice(null); setErasing(waiting); }}>Erase for good</button>
    </Section>}

    <div className="db-toolbar">
      <div className="db-filters" role="group" aria-label="Show">
        {VIEWS.map((v) => <button key={v.value} className={view === v.value ? 'active' : ''} aria-pressed={view === v.value} onClick={() => switchView(v.value)}>{v.label}</button>)}
      </div>
      {record ? <span className="db-status"><span className="pill accent">{record.label}</span><button className="link" onClick={() => setRecord(null)}>Show all records</button></span>
        : <label><span className="sr-only">Person</span><select className="db-select" value={person} onChange={(e) => { setPerson(e.target.value); setOpenAudit(null); setOpenChange(null); }}>
          <option value="">{view === 'activity' ? 'By anyone' : view === 'signins' ? 'Every account' : 'Anyone’s records'}</option>
          {(people?.users ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>}
      <label><span className="sr-only">On this date</span><input className="db-month" type="date" aria-label="On this date" value={day} max={todayLocal()} onChange={(e) => { setDay(e.target.value); setOpenAudit(null); setOpenChange(null); }} /></label>
      {day && <button className="link" onClick={() => setDay('')}>All dates</button>}
    </div>
    <p className="muted small">{view === 'activity' ? 'Every action, with who did it and why. Open one to see each record it changed and undo it.'
      : view === 'signins' ? 'Every sign-in, sign-out and failed attempt, with the approximate place. Passwords are never recorded.'
      : 'Every stored record change, with the full record before and after. Nothing changes without an entry here.'}
      {day && ` Showing ${new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} only.`}</p>

    {list.error && !list.data && <div className="error" role="alert">{list.error.message}<button className="link" onClick={() => void list.mutate()}>Try again</button></div>}
    <div className={`db-split db-split-wide ${panelOpen ? 'has-panel' : ''}`}>
      <div className="db-table-wrap">
        <table className="db-table db-stack db-table-select">
          <caption className="sr-only">{VIEWS.find((v) => v.value === view)!.label}</caption>
          {view === 'changes'
            ? <thead><tr><th scope="col">Record</th><th scope="col">Change</th><th scope="col">By</th><th scope="col">When</th></tr></thead>
            : <thead><tr><th scope="col">What happened</th><th scope="col">By</th><th scope="col">When</th></tr></thead>}
          <tbody>
            {loading && Array.from({ length: 6 }, (_, i) => <tr key={i} aria-hidden="true"><td colSpan={4}><span className="skeleton sk-line" style={{ width: `${80 - i * 8}%` }} /></td></tr>)}
            {view === 'changes' ? changeRows.map((c) => <tr key={c.id} className={openChange?.id === c.id ? 'selected' : ''}>
              <th scope="row"><button className="db-row-button" aria-expanded={openChange?.id === c.id} onClick={() => setOpenChange(openChange?.id === c.id ? null : c)}>
                <span className="db-person"><span><b>{c.label} #{c.docId}</b>{nameOf(c.userId) && <span className="muted small">{nameOf(c.userId)}</span>}</span></span>
              </button></th>
              <td data-label="Change" className="db-wide"><span className="db-status"><span className={`pill ${OP_TONE[c.op]}`}>{OP_LABEL[c.op]}</span>{c.op === 'update' && <span className="muted small">{c.fields.map(humanize).join(', ')}</span>}</span></td>
              <td data-label="By">{c.actor}</td>
              <td data-label="When" className="db-span2">{journalTimezone ? formatJournalTime(c.at, journalTimezone) : '—'}</td>
            </tr>) : auditRows.map((e) => <tr key={e.id} className={openAudit?.id === e.id ? 'selected' : ''}>
              <th scope="row"><button className="db-row-button" aria-expanded={openAudit?.id === e.id} onClick={() => setOpenAudit(openAudit?.id === e.id ? null : e)}>
                <span className="db-history-what">{e.action === 'auth.failed' && <span className="pill red">Failed</span>}<span>{readableSummary(e.summary)}{e.reason && <span className="muted small"> · “{e.reason}”</span>}</span></span>
              </button></th>
              <td data-label="By">{e.actor}</td>
              <td data-label="When" className="db-span2">{when(e.at)}</td>
            </tr>)}
          </tbody>
        </table>
        {list.data && (view === 'changes' ? changeRows : auditRows).length === 0 && <p className="muted db-empty">{day ? "Nothing recorded on this date." : "Nothing recorded here yet."}</p>}
        {more && <button className="btn secondary compact load-more" disabled={list.isValidating} onClick={() => void list.setSize(list.size + 1)}>{list.isValidating ? 'Loading…' : 'Show older'}</button>}
      </div>
      {view !== 'changes' && openAudit && <ActivityPanel key={openAudit.id} entry={openAudit} onClose={() => setOpenAudit(null)} onUndo={(title, path) => { setNotice(null); setUndo({ title, path }); }} />}
      {view === 'changes' && openChange && journalTimezone && <ChangePanel key={openChange.id} change={openChange} timezone={journalTimezone} onClose={() => setOpenChange(null)}
        onUndo={(title, path) => { setNotice(null); setUndo({ title, path }); }}
        onFreeze={(p) => { setNotice(null); setFreezing(p); }}
        onRecord={() => { setRecord({ collection: openChange.collection, docId: openChange.docId, label: `${openChange.label} #${openChange.docId}` }); setOpenChange(null); }} />}
    </div>

    {erasing && <EraseDialog waiting={erasing} onClose={() => { setErasing(null); void refreshWaiting(); }} onDone={done} onChanged={() => { void changes.mutate(); }} />}
    {undo && <UndoDialog title={undo.title} path={undo.path} onClose={() => setUndo(null)} onDone={done} />}
    {freezing && <FreezeDialog people={people?.users ?? []} preset={freezing} onClose={() => setFreezing(null)} onDone={done} />}
  </div>;
}
