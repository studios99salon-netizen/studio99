'use client';

import { useEffect, useRef } from 'react';
import PageHeader from '../components/PageHeader';
import { ListSkeleton } from '../components/Skeleton';
import { sentLabel, useInbox, useMarkRead } from '../messages-data';

/** Everything sent to me, newest first. Opening the screen marks it all as read; what was new stays tagged until I leave. */
export default function Messages() {
  const { data, error, mutate } = useInbox();
  const markRead = useMarkRead();
  const fresh = useRef<Set<number> | null>(null);
  if (data && !fresh.current) fresh.current = new Set(data.messages.filter((m) => !m.read).map((m) => m.id));
  const unread = data?.unread ?? 0;
  useEffect(() => {
    if (unread > 0) void markRead().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread]);

  return <><PageHeader title="Messages" backHref="/" />
    {error && !data ? <div className="card"><p className="error" role="alert">{error.message}</p><button className="btn secondary" onClick={() => void mutate()}>Try again</button></div>
      : !data ? <ListSkeleton rows={3} label="Loading messages" />
      : data.messages.length === 0 ? <div className="empty-card"><strong>No messages yet</strong><p>Updates from the salon owner or your branch manager will appear here.</p></div>
      : <ul className="request-list message-list">{data.messages.map((m) => <li key={m.id} className="request-item">
          <div className="row between"><strong>{m.from}</strong>{fresh.current?.has(m.id) && <span className="pill accent">New</span>}</div>
          <p className="item-body message-body">{m.body}</p>
          <p className="muted small">{sentLabel(m.sentAt)}{m.toEveryone && ' · Sent to everyone'}</p>
        </li>)}</ul>}
  </>;
}
