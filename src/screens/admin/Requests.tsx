'use client';

import { useState } from 'react';
import { useSWRConfig } from 'swr';
import { ApiError, api, type RequestStatus, type WorkRequest } from '../../api';
import { ToolAction, ToolListSkeleton, ToolPane, useDashboardTool } from '../dashboard/ToolPage';
import { dateSpan } from '../Requests';
import { requestStatusLabel, requestStatusTone, requestTypeLabel, useAdminRequests } from '../../work-data';

const FILTERS: { key: RequestStatus | null; label: string }[] = [{ key: 'pending', label: 'Pending' }, { key: 'approved', label: 'Approved' }, { key: 'declined', label: 'Declined' }, { key: null, label: 'All' }];

export default function AdminRequests() {
  const dashboard = useDashboardTool();
  const [status, setStatus] = useState<RequestStatus | null>('pending');
  const { data, error, mutate } = useAdminRequests(status);
  const { mutate: refreshAll } = useSWRConfig();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ id: number; action: 'approved' | 'declined' } | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});

  const review = async (r: WorkRequest, next: 'approved' | 'declined') => {
    if (busy) return;
    setBusy({ id: r.id, action: next });
    setFailure(null);
    try {
      await api(`/api/admin/requests/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status: next, note: notes[r.id] ?? '' }) });
      setNotes(({ [r.id]: _, ...rest }) => rest);
      await refreshAll((key) => typeof key === 'string' && (key.startsWith('/api/admin/requests') || key.startsWith('/api/requests')));
    } catch (e) {
      setFailure((e as ApiError).message);
      void mutate();
    } finally {
      setBusy(null);
    }
  };

  return <ToolPane>
    <div className="segmented" role="group" aria-label="Filter requests">{FILTERS.map((f) => <button key={f.label} className={status === f.key ? 'selected' : ''} aria-pressed={status === f.key} onClick={() => { setFailure(null); setStatus(f.key); }}>{f.label}{data && f.key && <b className="chip-count">{data.counts[f.key]}</b>}</button>)}</div>
    {failure && <p className="error" role="alert">{failure}</p>}
    <div className="request-results">{error && !data ? <div className="error" role="alert">{error.message}<ToolAction kind="retry" onClick={() => void mutate()}>Try again</ToolAction></div>
      : !data ? <ToolListSkeleton label="Loading requests" />
      : data.requests.length === 0 ? <div className="empty-card"><p>{status === 'pending' ? 'No requests waiting for review.' : 'Nothing here yet.'}</p></div>
      : <ul className="request-list admin-list">{data.requests.map((r) => <li key={r.id} className="request-item">
          <div className="item-head"><strong>{r.user?.name ?? 'Someone'} · {requestTypeLabel[r.type]}</strong><span className={`pill ${requestStatusTone[r.status]}`}>{requestStatusLabel[r.status]}</span></div>
          <p className="muted small">{dateSpan(r)}</p>
          <p className="item-body">{r.reason}</p>
          {r.status === 'pending'
            ? <><label className="sr-only" htmlFor={`note-${r.id}`}>Note to {r.user?.name}</label><input id={`note-${r.id}`} placeholder="Optional note" maxLength={300} disabled={!!busy} value={notes[r.id] ?? ''} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))} />
              <div className="item-actions"><ToolAction disabled={!!busy} onClick={() => void review(r, 'declined')}>{busy?.id === r.id && busy.action === 'declined' ? 'Declining…' : 'Decline'}</ToolAction><ToolAction kind={dashboard ? 'secondary' : 'primary'} disabled={!!busy} onClick={() => void review(r, 'approved')}>{busy?.id === r.id && busy.action === 'approved' ? 'Approving…' : 'Approve'}</ToolAction></div></>
            : r.reviewNote && <p className="small muted">Note: {r.reviewNote}</p>}
        </li>)}</ul>}</div>
  </ToolPane>;
}
