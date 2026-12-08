'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, accessOf, api, type AdminUser } from '../../api';
import { useAuth } from '../../auth';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { ToolAction, ToolListSkeleton, ToolPane } from '../dashboard/ToolPage';
import { MAX_MESSAGE, MAX_RECIPIENTS, type SentMessage } from '../../messages';
import { sentLabel } from '../../messages-data';

const SENT = '/api/admin/messages';

function audience(m: SentMessage) {
  if (m.toEveryone) return 'Everyone';
  const more = m.recipients - m.to.length;
  return `${m.to.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** Write a note to one person, a few people or everyone; it shows in their app until they read it. */
export default function AdminMessages() {
  const { user: me } = useAuth();
  const isAdmin = accessOf(me) === 'admin';
  const { data, error, mutate } = useSWR<{ messages: SentMessage[] }, Error>(SENT, { refreshInterval: 60_000 });
  const { data: people, error: peopleError, mutate: refreshPeople } = useSWR<{ users: AdminUser[] }, Error>('/api/admin/users');
  const team = useMemo(() => (people?.users ?? []).filter((u) => u.active && u.id !== me?.id), [people, me?.id]);
  const [body, setBody] = useState('');
  const [toAll, setToAll] = useState(true);
  const [chosen, setChosen] = useState<number[]>([]);
  const [query, setQuery] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<SentMessage | null>(null);
  const pending = useRef(false);

  // "Message" on an employee's dashboard profile opens this screen with that person already chosen.
  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get('to'));
    if (Number.isSafeInteger(id) && id > 0) { setToAll(false); setChosen([id]); }
  }, []);

  const shown = team.filter((u) => !query.trim() || u.name.toLowerCase().includes(query.trim().toLowerCase()));
  const picked = chosen.filter((id) => team.some((u) => u.id === id));
  const everyone = isAdmin ? 'Everyone' : 'My whole team';
  const sendLabel = busy && !removing ? 'Sending…' : toAll ? `Send to ${everyone.toLowerCase()}` : picked.length > 1 ? `Send to ${picked.length} people` : 'Send message';

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (pending.current) return;
    if (!toAll && !picked.length) { setFailure('Choose at least one person, or send it to everyone.'); return; }
    pending.current = true; setBusy(true); setFailure(null); setNotice(null);
    try {
      await api(SENT, { method: 'POST', body: JSON.stringify({ body, to: toAll ? 'all' : picked }) });
      setNotice(toAll ? `Sent to ${everyone.toLowerCase()}.` : picked.length === 1 ? `Sent to ${team.find((u) => u.id === picked[0])?.name}.` : `Sent to ${picked.length} people.`);
      setBody(''); setChosen([]); setQuery('');
      await mutate();
    } catch (err) { setFailure((err as ApiError).message); } finally { pending.current = false; setBusy(false); }
  };

  const remove = async () => {
    if (!removing || pending.current) return;
    pending.current = true; setBusy(true); setFailure(null);
    try { await api(`${SENT}/${removing.id}`, { method: 'DELETE' }); setRemoving(null); await mutate(); }
    catch (err) { setFailure((err as ApiError).message); } finally { pending.current = false; setBusy(false); }
  };

  return <div>
    {notice && <p className="notice" role="status">{notice}</p>}
    {failure && !removing && <p className="error" role="alert">{failure}</p>}
    <div className="admin-columns">
      <ToolPane title="New message" onSubmit={send} submit={{ label: sendLabel, disabled: busy }}>
        <label>Message<textarea required rows={4} maxLength={MAX_MESSAGE} value={body} onChange={(e) => setBody(e.target.value)} placeholder="e.g. Priya, please set up station 2 for the 4 pm bridal trial." />
          <span className="small">{body.length} of {MAX_MESSAGE} · It appears in their app straight away.</span></label>
        <div className="segmented" role="group" aria-label="Send to">
          <button type="button" className={toAll ? 'selected' : ''} aria-pressed={toAll} onClick={() => setToAll(true)}>{everyone}</button>
          <button type="button" className={toAll ? '' : 'selected'} aria-pressed={!toAll} onClick={() => setToAll(false)}>Choose people{picked.length > 0 && <b className="chip-count">{picked.length}</b>}</button>
        </div>
        {!toAll && <>
          {team.length > 8 && <label><span className="sr-only">Search people</span><input type="search" placeholder="Search by name" value={query} onChange={(e) => setQuery(e.target.value)} /></label>}
          <fieldset className="check-list message-people" disabled={busy}>
            <legend>Send to</legend>
            {!people && peopleError ? <div className="error" role="alert">Could not load people. <ToolAction kind="retry" type="button" onClick={() => void refreshPeople()}>Try again</ToolAction></div>
              : !people ? <p className="muted small" role="status">Loading people…</p>
              : shown.length === 0 ? <p className="muted small">{team.length ? 'Nobody matches that name.' : 'There is nobody else in your team yet.'}</p>
              : shown.map((u) => <label key={u.id} className="check"><input type="checkbox" checked={chosen.includes(u.id)}
                  onChange={(e) => setChosen(e.target.checked ? (chosen.length < MAX_RECIPIENTS ? [...chosen, u.id] : chosen) : chosen.filter((id) => id !== u.id))} />{u.name}</label>)}
          </fieldset>
        </>}
      </ToolPane>

      <ToolPane title="Sent" i={1}>
        {error && !data ? <div className="error" role="alert">{error.message}<ToolAction kind="retry" onClick={() => void mutate()}>Try again</ToolAction></div>
          : !data ? <ToolListSkeleton label="Loading sent messages" />
          : data.messages.length === 0 ? <div className="empty-card"><p>Nothing sent yet. Your first message will be listed here with who has read it.</p></div>
          : <ul className="request-list admin-list">{data.messages.map((m) => <li key={m.id} className="request-item">
              <div className="item-head"><strong>{audience(m)}</strong><span className={`pill ${m.recipients > 0 && m.readBy >= m.recipients ? 'green' : 'neutral'}`}>Read by {Math.min(m.readBy, m.recipients)} of {m.recipients}</span></div>
              <p className="item-body message-body">{m.body}</p>
              <p className="muted small">{sentLabel(m.sentAt)}{m.from !== me?.name && ` · From ${m.from}`}</p>
              <ToolAction kind="danger" disabled={busy} onClick={() => { setFailure(null); setRemoving(m); }}>Remove</ToolAction>
            </li>)}</ul>}
      </ToolPane>
    </div>
    {removing && <Dialog label="Remove message" onClose={() => { setRemoving(null); setFailure(null); }} dismissible={!busy}><div className="dialog-form">
      <div className="section-heading"><h2>Remove this message?</h2><button autoFocus className="icon-button" disabled={busy} onClick={() => { setRemoving(null); setFailure(null); }} aria-label="Keep the message"><Icon name="close" /></button></div>
      <p className="message-body">{removing.body}</p><p className="muted">It disappears from everyone’s app, including people who have already read it.</p>
      {failure && <p className="error" role="alert">{failure}</p>}
      <ToolAction kind="danger" appClassName="btn danger" disabled={busy} onClick={() => void remove()}>{busy ? 'Removing…' : 'Remove message'}</ToolAction>
    </div></Dialog>}
  </div>;
}
