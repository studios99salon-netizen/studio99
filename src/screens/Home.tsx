'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '../auth';
import { goTo, landingFor } from '../landing';
import { todayLocal } from '../format';
import TaskCards from '../components/TaskCards';
import { RequestGridSkeleton } from '../components/Skeleton';
import { previewRequestCounts, previewTasks, previewUser } from '../reference-data';
import Icon from '../components/Icon';
import WorkspaceIcon from '../components/WorkspaceIcon';
import { sentLabel, useInbox, useMarkRead } from '../messages-data';
import { useMyRequests, useMyTasks, useTaskStatus } from '../work-data';
import FlashText from '../motion/FlashText';
import HoverStagger from '../motion/HoverStagger';
import { useReveal } from '../motion/useReveal';

const TILES = [{ key: 'pending', label: 'Pending', tone: 'accent' }, { key: 'approved', label: 'Approved', tone: 'ok' }, { key: 'declined', label: 'Declined', tone: 'bad' }] as const;

const longDate = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const greeting = (hour: number) => (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening');

export default function Home({ preview = false }: { preview?: boolean }) {
  const { user: signedInUser } = useAuth();
  const router = useRouter();
  const user = preview ? previewUser : signedInUser;
  // One address for everyone: owners opening it in a browser go on to the dashboard (landing.ts).
  useEffect(() => {
    if (preview || !signedInUser) return;
    const destination = landingFor(signedInUser);
    if (destination === '/attendance/' && (window.location.search === '?home' || window.location.search === '?tour')) return;
    if (destination !== '/') goTo(destination, router.replace);
  }, [preview, signedInUser, router]);
  const requests = useMyRequests(null, !preview);
  const tasks = useMyTasks(!preview);
  const setStatus = useTaskStatus();
  const inbox = useInbox(!preview);
  const markRead = useMarkRead();
  const unread = inbox.data?.messages.filter((m) => !m.read) ?? [];
  const counts = preview ? previewRequestCounts : requests.data?.counts;
  const openTasks = (preview ? previewTasks : tasks.data?.tasks)?.filter((t) => t.status !== 'done').slice(0, 3);
  const prefix = preview ? '/preview' : '';
  const today = preview ? '2026-01-26' : todayLocal();
  const firstName = user?.name.split(' ')[0] ?? '';
  const initials = user?.name.split(' ').map((part) => part[0]).slice(0, 2).join('');
  const actions = useReveal({ preset: 'rise', items: true, delay: 0.2 });
  const tiles = useReveal({ preset: 'fade', items: true, trigger: 'visible', stagger: 0.03 });

  return <div className="home-page">
    <header className="home-top">
      <time className="eyebrow" dateTime={today}>{longDate(today)}</time>
      <div className="home-actions" {...actions}>
        {!preview && <Link href="/messages" className="icon-button home-bell" aria-label={unread.length ? `Messages, ${unread.length} new` : 'Messages'}><Icon name="bell" size={22} />{unread.length > 0 && <b className="badge-count" aria-hidden="true">{unread.length > 9 ? '9+' : unread.length}</b>}</Link>}
        <Link href={`${prefix}/settings`} className="avatar" aria-label="Your profile">{initials}</Link></div>
    </header>

    <FlashText as="h1" className="home-greeting" text={[`${greeting(preview ? 9 : new Date().getHours())},`, firstName]} />
    <Link href={`${prefix}/attendance`} className="shift-link">
      <WorkspaceIcon name="clock" />Today’s attendance<Icon name="chevron" size={18} />
    </Link>

    {unread.length > 0 && <section className="section home-messages" aria-label="New messages">
      <div className="section-heading"><h2>New {unread.length === 1 ? 'message' : 'messages'}</h2><Link href="/messages">See all</Link></div>
      <ul className="message-cards">{unread.slice(0, 3).map((m) => <li key={m.id}>
        <p className="message-body">{m.body}</p>
        <div><span className="muted small">{m.from} · {sentLabel(m.sentAt)}</span><button className="text-button" onClick={() => void markRead([m.id]).catch(() => {})}><Icon name="check" size={16} />Got it</button></div>
      </li>)}</ul>
      {unread.length > 3 && <p className="muted small">And {unread.length - 3} more in Messages.</p>}
    </section>}

    <section className="section" data-tour="home-requests">
      <div className="section-heading"><h2><WorkspaceIcon name="history" size={21} /><FlashText text="Requests" trigger="visible" /></h2><Link href={`${prefix}/requests`}><HoverStagger text="See all" /></Link></div>
      {!counts && requests.error ? <div className="empty-card">
        <strong>Requests unavailable</strong>
        <p role="alert">{requests.error.message}</p>
        <button className="link" onClick={() => void requests.mutate()}>Try again</button>
      </div> : !counts ? <RequestGridSkeleton /> : <div className="stat-strip" {...tiles}>{TILES.map((item) => <Link href={`${prefix}/requests?status=${item.key}`} key={item.key} className={counts[item.key] ? item.tone : undefined}><strong>{counts[item.key]}</strong><span>{item.label}</span></Link>)}</div>}
    </section>

    <section className="section">
      <div className="section-heading"><h2><WorkspaceIcon name="clipboard" size={21} /><FlashText text="Open tasks" trigger="visible" /></h2><Link href={`${prefix}/tasks`}><HoverStagger text="See all" /></Link></div>
      <TaskCards tasks={openTasks} error={tasks.error} onRetry={() => void tasks.mutate()} onStatus={preview ? undefined : setStatus} skeletons={2} emptyText="You’re all caught up." />
    </section>
  </div>;
}
