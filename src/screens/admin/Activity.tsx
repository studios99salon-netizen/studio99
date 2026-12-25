'use client';

import { useState } from 'react';
import useSWR from 'swr';
import useSWRInfinite from 'swr/infinite';
import type { AuditEntry } from '../../api';
import Icon from '../../components/Icon';
import { readableSummary } from '../../format';
import { ListSkeleton } from '../../components/Skeleton';

const FILTERS = [
  { key: '', label: 'All' }, { key: 'attendance', label: 'Attendance' }, { key: 'request', label: 'Requests' },
  { key: 'task', label: 'Tasks' }, { key: 'user', label: 'People' }, { key: 'settings', label: 'Rules' }, { key: 'export', label: 'Exports' },
  { key: 'compensation', label: 'Pay and targets' },
] as const;

interface Page { entries: AuditEntry[]; next: number | null }
interface System {
  health: { ok: boolean; database: { ok: boolean; ms: number }; storage: { ok: boolean; ms: number } };
  counts: { activeUsers: number; sessions: number; missedCheckouts: number; failedLogins24h: number; changes24h: number };
}

const when = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
/** Readable before/after values: timestamps become dates, nested objects become "key: value" lines. */
function show(v: unknown): string {
  if (v === null || v === undefined) return '';
  const readable = JSON.stringify(v, (key, value) => {
    if (typeof value === 'number' && /At$/.test(key)) return value > 1e12 ? when(value) : value > 1e9 ? when(value * 1000) : value;
    return value;
  }, 1);
  return readable.replace(/[{}"]/g, '').replace(/^\s*\n/gm, '').trim();
}

function SystemCard() {
  const { data, error, mutate, isValidating } = useSWR<System, Error>('/api/admin/system', { refreshInterval: 60_000 });
  return <section className="card system-card" aria-label="System status">
    <div className="section-heading"><h2>System status</h2><button className="link" disabled={isValidating} onClick={() => void mutate()}>{isValidating ? 'Checking…' : 'Check now'}</button></div>
    {error ? <p className="error" role="alert">{error.message}</p> : <>
      <p className={`pill ${!data ? 'neutral' : data.health.ok ? 'green' : 'red'}`}>{!data ? <span role="status">Checking…</span> : data.health.ok ? 'All systems working' : 'Something needs attention'}</p>
      <dl className="system-grid">{([
        ['Database', data && (data.health.database.ok ? `OK · ${data.health.database.ms} ms` : 'Down')],
        ['Photo storage', data && (data.health.storage.ok ? `OK · ${data.health.storage.ms} ms` : 'Down')],
        ['Missed check-outs', data?.counts.missedCheckouts],
        ['Failed sign-ins (24 h)', data?.counts.failedLogins24h],
        ['Changes (24 h)', data?.counts.changes24h],
        ['Active people', data?.counts.activeUsers],
      ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? <span className="ghost" aria-hidden="true">00</span>}</dd></div>)}</dl>
    </>}
  </section>;
}

export default function Activity() {
  const [entity, setEntity] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const key = (index: number, previous: Page | null) => {
    if (previous && previous.next === null) return null;
    const params = new URLSearchParams();
    if (entity) params.set('entity', entity);
    if (index > 0 && previous?.next) params.set('before', String(previous.next));
    return `/api/admin/audit?${params}`;
  };
  const { data, error, size, setSize, isValidating, mutate } = useSWRInfinite<Page, Error>(key, { revalidateFirstPage: true });
  const entries = data?.flatMap((p) => p.entries) ?? [];
  const more = data?.[data.length - 1]?.next != null;

  return <div>
    <SystemCard />
    <h2 className="list-title">Recent changes</h2>
    <p className="muted small">Every change to attendance, requests, tasks, people and rules, with who made it and why.</p>
    <div className="chip-row scroll-row" role="group" aria-label="Filter activity">{FILTERS.map((f) => <button key={f.key} className={`chip${entity === f.key ? ' selected' : ''}`} aria-pressed={entity === f.key} onClick={() => { setOpen(null); setEntity(f.key); }}>{f.label}</button>)}</div>
    {error && !data ? <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>
      : !data ? <ListSkeleton rows={5} label="Loading activity" />
      : entries.length === 0 ? <div className="empty-card"><p>No activity recorded yet.</p></div>
      : <ul className="list activity-list">{entries.map((e) => <li key={e.id}>
          <button className="activity-row" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
            <span className="grow"><span className="activity-summary">{readableSummary(e.summary)}</span><span className="muted small">{e.actor} · {when(e.at)}{e.reason ? ` · “${e.reason}”` : ''}</span></span>
            <Icon name="chevronDown" size={16} />
          </button>
          {open === e.id && <div className="activity-detail">
            {e.reason && <p><b>Reason:</b> {e.reason}</p>}
            {e.before != null && <p><b>Before:</b> <code>{show(e.before)}</code></p>}
            {e.after != null && <p><b>After:</b> <code>{show(e.after)}</code></p>}
            <p className="muted small">{e.action} · #{e.id}</p>
          </div>}
        </li>)}</ul>}
    {more && <button className="btn secondary load-more" disabled={isValidating} onClick={() => void setSize(size + 1)}>{isValidating ? 'Loading…' : 'Show older activity'}</button>}
  </div>;
}
