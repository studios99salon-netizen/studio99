'use client';

import useSWR, { useSWRConfig } from 'swr';
import { api } from './api';
import type { Inbox } from './messages';

const INBOX = '/api/messages';

/** My messages, checked again every minute and whenever the app comes back to the front. */
export function useInbox(enabled = true) {
  return useSWR<Inbox, Error>(enabled ? INBOX : null, { refreshInterval: 60_000, revalidateOnFocus: true });
}

/** Marks the given messages (or all of them) as read, updating every screen that shows the inbox at once. */
export function useMarkRead() {
  const { mutate } = useSWRConfig();
  return async (ids?: number[]) => {
    const seen = (m: { id: number }) => !ids || ids.includes(m.id);
    await mutate<Inbox>(INBOX, async (current) => {
      await api(`${INBOX}/read`, { method: 'POST', body: JSON.stringify(ids ? { ids } : {}) });
      const list = (current?.messages ?? []).map((m) => (seen(m) ? { ...m, read: true } : m));
      return { messages: list, unread: list.filter((m) => !m.read).length };
    }, {
      optimisticData: (current) => {
        const list = (current?.messages ?? []).map((m) => (seen(m) ? { ...m, read: true } : m));
        return { messages: list, unread: list.filter((m) => !m.read).length };
      },
      rollbackOnError: true, revalidate: false,
    });
  };
}

/** "10:42" today, "Yesterday", or "3 Dec". */
export function sentLabel(ms: number): string {
  const d = new Date(ms);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
