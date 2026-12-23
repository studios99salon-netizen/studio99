'use client';

import { useState, type FormEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useSWRConfig } from 'swr';
import { ApiError, api, type RequestStatus, type RequestType, type WorkRequest } from '../api';
import Dialog from '../components/Dialog';
import Icon from '../components/Icon';
import PageHeader from '../components/PageHeader';
import { ListSkeleton } from '../components/Skeleton';
import { formatDay, todayLocal } from '../format';
import { previewRequestCounts, previewRequestList } from '../reference-data';
import { requestStatusLabel, requestStatusTone, requestTypeLabel, useMyRequests } from '../work-data';

const TILES: { key: RequestStatus; label: string }[] = [{ key: 'pending', label: 'Pending' }, { key: 'approved', label: 'Approved' }, { key: 'declined', label: 'Declined' }];
const ALIAS: Record<string, RequestStatus> = { request: 'pending', pending: 'pending', approved: 'approved', decline: 'declined', declined: 'declined' };
const TYPES = Object.keys(requestTypeLabel) as RequestType[];

export const dateSpan = (r: Pick<WorkRequest, 'startDate' | 'endDate'>) => (r.startDate === r.endDate ? formatDay(r.startDate) : `${formatDay(r.startDate)} – ${formatDay(r.endDate)}`);

function NewRequest({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [type, setType] = useState<RequestType>('leave');
  const [start, setStart] = useState(todayLocal());
  const [end, setEnd] = useState(todayLocal());
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/requests', { method: 'POST', body: JSON.stringify({ type, startDate: start, endDate: end, reason }) });
      onCreated();
    } catch (err) {
      setError((err as ApiError).message);
      setBusy(false);
    }
  };
  return <Dialog label="New request" className="request-sheet" onClose={onClose} dismissible={!busy}>
    <form className="form-stack" onSubmit={submit}>
      <div className="section-heading"><h2>New request</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close" disabled={busy}><Icon name="close" /></button></div>
      <div className="request-sheet-fields form-stack">
        <div role="group" aria-label="Request type"><p className="field-label" style={{ fontSize: '.8125rem', fontWeight: 500, color: 'var(--muted)', marginBottom: 6 }}>Type</p><div className="chip-row">{TYPES.map((t) => <button type="button" key={t} className={`chip${type === t ? ' selected' : ''}`} aria-pressed={type === t} onClick={() => setType(t)}>{requestTypeLabel[t]}</button>)}</div></div>
        <div className="row wrap"><label>From<input type="date" required value={start} min={todayLocal()} onChange={(e) => { setStart(e.target.value); if (e.target.value > end) setEnd(e.target.value); }} /></label><label>To<input type="date" required value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></label></div>
        <label>Reason<textarea required rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tell your manager why you’re requesting this" /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy} onMouseDown={(event) => {
        if (event.currentTarget.closest('dialog[data-sheet]') && document.documentElement.hasAttribute('data-keyboard')) event.preventDefault();
      }}>{busy ? 'Sending…' : 'Send request'}</button>
    </form>
  </Dialog>;
}

export default function Requests({ preview = false }: { preview?: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { mutate } = useSWRConfig();
  const filter = params.get('status') ?? '';
  const selected = Object.hasOwn(ALIAS, filter) ? ALIAS[filter] : 'pending';
  const { data, error, mutate: reload } = useMyRequests(selected, !preview);
  const counts = preview ? previewRequestCounts : data?.counts;
  const list = preview ? previewRequestList.filter((request) => request.status === selected) : data?.requests;
  const [composing, setComposing] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<number | null>(null);

  const refresh = () => mutate((key) => typeof key === 'string' && key.startsWith('/api/requests'));
  const cancel = async (id: number) => {
    setCancelling(id);
    setCancelError(null);
    try { await api(`/api/requests/${id}`, { method: 'DELETE' }); await refresh(); } catch (e) { setCancelError((e as ApiError).message); } finally { setCancelling(null); }
  };

  return <><PageHeader illustration="calendar" title="My requests" action={!preview && <button type="button" className="btn primary compact" onClick={() => setComposing(true)} aria-haspopup="dialog"><Icon name="plus" size={16} />New request</button>} />
    {preview && <p className="page-intro">Sample overview · preview only.</p>}
    <div className="segmented" role="group" aria-label="Filter requests by status">{TILES.map((t) => <button key={t.key} aria-pressed={selected === t.key} className={selected === t.key ? 'selected' : ''} onClick={() => router.replace(`${pathname}?status=${t.key}`, { scroll: false })}>{t.label}{counts && <b className="chip-count">{counts[t.key]}</b>}</button>)}</div>
    {cancelError && <p className="error" role="alert">{cancelError}</p>}
    {error && !data ? <div className="card"><p className="error" role="alert">{error.message}</p><button className="btn secondary" onClick={() => void reload()}>Try again</button></div>
      : !list ? <ListSkeleton rows={3} label="Loading requests" />
      : list.length === 0 ? <div className="empty-card"><strong>No {requestStatusLabel[selected].toLowerCase()} requests</strong><p>{selected === 'pending' ? (preview ? 'Requests you send appear here until your admin reviews them.' : 'Need leave, a late start or a day from home? Tap New request.') : 'You’ll see your manager’s decision here.'}</p></div>
      : <ul className="request-list">{list.map((r) => <li key={r.id} className="request-item">
          <div className="row between"><strong>{requestTypeLabel[r.type]}</strong><span className={`pill ${requestStatusTone[r.status]}`}>{requestStatusLabel[r.status]}</span></div>
          <p className="muted small">{dateSpan(r)}</p>
          <p className="item-body">{r.reason}</p>
          {r.reviewNote && <p className="small muted item-body">Note from admin: {r.reviewNote}</p>}
          {!preview && r.status === 'pending' && <button className="link" disabled={cancelling === r.id} onClick={() => void cancel(r.id)}>{cancelling === r.id ? 'Cancelling…' : 'Cancel request'}</button>}
        </li>)}</ul>}
    {composing && <NewRequest onClose={() => setComposing(false)} onCreated={() => { setComposing(false); void refresh(); }} />}
  </>;
}
