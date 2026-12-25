'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTodayAttendance } from '../attendance-data';
import { useAuth } from '../auth';
import { useClockFormat } from '../clock-format';
import { goTo, landingFor } from '../landing';
import { formatDay, formatDuration, todayLocal } from '../format';
import Icon from '../components/Icon';
import LiveClock from '../components/LiveClock';
import { initialsOf } from '../components/ui/AvatarStack';
import Figure from '../components/ui/Figure';
import SmoothHeight from '../components/ui/SmoothHeight';
import Tile, { TileIcon } from '../components/ui/Tile';
import { sentLabel, useInbox, useMarkRead } from '../messages-data';
import { previewRequestCounts, previewTasks, previewUser } from '../reference-data';
import { useMyRequests, useMyTasks } from '../work-data';

const greeting = (hour: number) => (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening');

const Loading = () => <><span className="sr-only">Loading…</span><span className="ghost" aria-hidden="true">Waiting for it</span></>;

/** Today on one screen: the shift first, then whatever is waiting. Each card opens its own screen. */
export default function Home({ preview = false }: { preview?: boolean }) {
  const { user: signedInUser } = useAuth();
  const router = useRouter();
  const user = preview ? previewUser : signedInUser;
  // One address for everyone: owners opening it in a browser go on to the dashboard (landing.ts).
  useEffect(() => {
    if (preview || !signedInUser) return;
    const destination = landingFor(signedInUser);
    if (destination !== '/') goTo(destination, router.replace);
  }, [preview, signedInUser, router]);
  const { time } = useClockFormat();
  const shift = useTodayAttendance(!preview);
  const attendance = shift.data;
  const requests = useMyRequests(null, !preview);
  const tasks = useMyTasks(!preview);
  const inbox = useInbox(!preview);
  const markRead = useMarkRead();
  const unread = inbox.data?.messages.filter((message) => !message.read) ?? [];
  const waiting = (preview ? previewRequestCounts : requests.data?.counts)?.pending;
  const open = (preview ? previewTasks : tasks.data?.tasks)?.filter((task) => task.status !== 'done');
  const next = open?.find((task) => task.status === 'in_progress') ?? open?.[0];
  const prefix = preview ? '/preview' : '';
  const today = preview ? '2026-01-26' : attendance?.date ?? todayLocal();
  const record = attendance?.record;

  const loading = !preview && [shift, requests, tasks, inbox].some((source) => !source.data && !source.error);

  return <div className="home-page" data-loading={loading || undefined}>
    <header className="home-top">
      <Link href={`${prefix}/settings`} className="avatar" aria-label="Your profile">{user && initialsOf(user.name)}</Link>
      {!preview && <Link href="/messages" className="icon-button" aria-label={unread.length ? `Messages, ${unread.length} new` : 'Messages'}><Icon name="bell" size={24} />{unread.length > 0 && <b className="badge-count" aria-hidden="true">{unread.length > 9 ? '9+' : unread.length}</b>}</Link>}
    </header>
    <h1 className="home-greeting"><span>{greeting(preview ? 9 : new Date().getHours())},</span> <span>{user?.name.split(' ')[0]}</span></h1>

    <Tile size="main" morph href={`${prefix}/attendance`} lead={<TileIcon><Icon name="clock" size={22} /></TileIcon>} eyebrow={formatDay(today)}
      title={record?.checkedOutAt ? 'Worked today' : record ? 'On shift since' : 'Clock in'}
      figure={record?.checkedOutAt ? <Figure>{formatDuration(record.workMinutes)}</Figure> : record ? <Figure>{time(record.checkedInAt, attendance?.timezone)}</Figure> : <LiveClock timeZone={attendance?.timezone} />} />
    <SmoothHeight className="home-tiles"><Tile size={open && !open.length ? 'slim' : undefined} href={`${prefix}/tasks`} lead={<TileIcon><Icon name="clipboard" size={20} /></TileIcon>} eyebrow={next ? 'Next task' : open ? undefined : 'Tasks'}
      title={next ? next.title : open ? 'No open tasks' : tasks.error ? 'Couldn’t load' : <Loading />} figure={open?.length || undefined} />
    <Tile size={waiting === 0 ? 'slim' : undefined} href={`${prefix}/requests`} lead={<TileIcon><Icon name="calendar" size={20} /></TileIcon>} eyebrow={waiting === 0 ? undefined : 'Requests'}
      title={waiting ? 'Waiting for an answer' : waiting === 0 ? 'No requests waiting' : requests.error ? 'Couldn’t load' : <Loading />} figure={waiting || undefined} /></SmoothHeight>

    {unread.length > 0 && <>
      <div className="section-heading"><h2>New {unread.length === 1 ? 'message' : 'messages'}</h2><Link href="/messages">See all</Link></div>
      <ul className="message-cards">{unread.slice(0, 2).map((message) => <li key={message.id}>
        <p className="message-body">{message.body}</p>
        <div><span className="muted small">{message.from} · {sentLabel(message.sentAt)}</span><button className="text-button" onClick={() => void markRead([message.id]).catch(() => {})}><Icon name="check" size={16} />Got it</button></div>
      </li>)}</ul>
    </>}
  </div>;
}
