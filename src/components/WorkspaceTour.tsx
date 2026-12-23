'use client';

import { useEffect, useRef, useState } from 'react';
import AttendanceAnimation from './AttendanceAnimation';
import Wordmark from './Wordmark';
import Icon from './Icon';

const pages = [
  { art: 'scissors', title: 'Welcome to Studio 99', body: 'Start each day on Home. Check your messages, open tasks and requests before your first appointment.',
    question: 'Where are my messages?', tip: 'Tap the bell on Home to read updates from your team.' },
  { art: 'clock', title: 'Start your shift', body: 'Open Attendance at the salon. Tap Clock in and take a selfie. Clock out before you leave.',
    question: 'Where can I check my hours?', tip: 'Open History in Attendance. Choose a month to see each shift and its total hours.' },
  { art: 'calendar', title: 'Plan time off', body: 'Open Requests, choose New request and add your dates. You can check the answer here later.',
    question: 'What does pending mean?', tip: 'Your manager hasn’t reviewed the request yet. Check for approval before taking leave.' },
  { art: 'tasks', title: 'Keep track of tasks', body: 'Tap a task to see the details. When you finish, change its status to Done.',
    question: 'Try a sample task', tip: 'Clean the styling station' },
  { art: 'profile', title: 'Your profile', body: 'Check your pay and targets, review privacy choices and find help in Profile.',
    question: 'How can I replay this?', tip: 'Open Profile and tap Take the tour whenever you need a refresher.' },
] as const;

export const tourKey = 'studio99.tour.app.v1';

export default function WorkspaceTour({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const touch = useRef<[number, number] | null>(null);
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [done, setDone] = useState(false);
  const page = pages[index];
  const last = index === pages.length - 1;

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    dialog.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [index]);

  function go(next: number) {
    if (next === index || next < 0 || next >= pages.length) return;
    setExpanded(false);
    setIndex(next);
  }
  function finish() {
    try { localStorage.setItem(tourKey, 'done'); } catch { /* Storage is optional. */ }
    onClose();
  }
  return <dialog className="workspace-tour" ref={dialog} aria-labelledby="guide-heading"
    onCancel={event => { event.preventDefault(); finish(); }}
    onKeyDown={event => {
      if (event.key === 'ArrowLeft') go(index - 1);
      if (event.key === 'ArrowRight') go(index + 1);
    }}
    onTouchStart={event => {
      const t = event.touches[0];
      touch.current = event.touches.length === 1 ? [t.clientX, t.clientY] : null;
    }}
    onTouchEnd={event => {
      if (!touch.current) return;
      const t = event.changedTouches[0];
      const dx = t.clientX - touch.current[0], dy = t.clientY - touch.current[1];
      touch.current = null;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 2) go(index + (dx < 0 ? 1 : -1));
    }}>
    <div className="guide-body">
      <header><Wordmark /><button className="text-button" onClick={finish}>Skip tour</button></header>
      <div className="guide-art" data-art={page.art}><AttendanceAnimation key={page.art} kind={page.art} /></div>
      <div className="guide-pages" aria-label="Tour pages" role="group">{pages.map((item,i) =>
        <button key={item.art} aria-current={i === index ? 'step' : undefined} aria-label={`Step ${i+1} of ${pages.length}, ${item.title}`} onClick={() => go(i)} />)}</div>
      <h1 id="guide-heading" tabIndex={-1} ref={heading}>{page.title}</h1>
      <p className="muted">{page.body}</p>
      {page.art === 'tasks'
        ? <div className="guide-tip"><p className="small muted">{page.question}</p>
            <label><input type="checkbox" checked={done} onChange={event => setDone(event.target.checked)} />
              {done ? <s>{page.tip}</s> : page.tip}</label></div>
        : <div className="guide-tip"><button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {page.question}<Icon name={expanded ? 'minus' : 'plus'} size={18} /></button>
          {expanded && <p className="muted small">{page.tip}</p>}</div>}
      <footer>
        {index > 0 && <button className="text-button" onClick={() => go(index - 1)}><Icon name="arrow" size={18} />Back</button>}
        <button className="btn primary" onClick={() => last ? finish() : go(index+1)}>{last ? 'Get started' : 'Next'}<Icon name={last ? 'check' : 'chevron'} size={18} /></button>
      </footer>
    </div>
  </dialog>;
}
