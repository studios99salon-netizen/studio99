'use client';

import { useEffect, useRef, useState } from 'react';
import AttendanceAnimation from './AttendanceAnimation';
import Wordmark from './Wordmark';
import Icon from './Icon';

const pages = [
  { art: 'clock', title: 'Start your shift', body: 'At the salon, tap Clock in on Attendance. Follow the camera prompts and check your start time.',
    question: 'First shift here?', tip: 'Save your usual hours if asked. Your first face scan also clocks you in.' },
  { art: 'scissors', title: 'End your shift', body: 'Before you leave the salon, tap Clock out. You’ll see your finish time and total hours.',
    question: 'Forgot to clock out?', tip: 'Open History, find the shift and tell your manager the date and the time you left.' },
  { art: 'calendar', title: 'Check your hours', body: 'Tap History in Attendance and choose a month to see each shift and the hours you worked.',
    question: 'Need leave or a late start?', tip: 'Open Requests, tap New request and choose Leave or Late arrival. Add your dates and reason, then check back for approval.' },
  { art: 'tasks', title: 'Your shift tasks', body: 'Open a task on Home to see the details. Mark it Done when you finish.',
    question: 'Try a sample task', tip: 'Restock clean towels' },
  { art: 'profile', title: 'Check your pay', body: 'In Profile, choose a month under Pay and targets to review your take-home pay and deductions.',
    question: 'Something looks off?', tip: 'Check your shifts in Attendance history and share any missing dates or hours with your manager.' },
] as const;

export const tourKey = 'studio99.tour.app.v1';

export default function WorkspaceTour({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const touch = useRef<[number, number] | null>(null);
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [done, setDone] = useState(false);
  const [replay, setReplay] = useState(0);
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
      <header><Wordmark /><button className="text-button" onClick={finish}>Skip</button></header>
      <div className="guide-art"><AttendanceAnimation fullScreen key={page.art + replay} kind={page.art} />
      <button className="guide-replay" aria-label="Replay mascot animation" onClick={() => setReplay(n => n + 1)} /></div>
      <div className="guide-pages" aria-label="Tour pages" role="group">{pages.map((item,i) =>
        <button key={item.art} aria-current={i === index ? 'step' : undefined} aria-label={`Step ${i+1} of ${pages.length}, ${item.title}`} onClick={() => go(i)} />)}</div>
      <h1 id="guide-heading" tabIndex={-1} ref={heading}>{page.title}</h1>
      <p className="muted">{page.body}</p>
      {page.art === 'tasks'
        ? <div className="guide-tip"><p className="small muted">{page.question}</p>
            <label><input type="checkbox" checked={done} onChange={event => setDone(event.target.checked)} />
              {done ? <s>{page.tip}</s> : page.tip}</label></div>
        : <div className="guide-tip"><button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {page.question}<Icon name="chevronDown" size={18} /></button>
          {expanded && <p className="muted small">{page.tip}</p>}</div>}
      <footer>
        {index > 0 && <button className="guide-back" aria-label="Previous step" onClick={() => go(index - 1)}><Icon name="arrow" size={20} /></button>}
        <button className="btn primary" onClick={() => last ? finish() : go(index+1)}>{last ? 'Get started' : 'Next'}<Icon name={last ? 'check' : 'chevron'} size={18} /></button>
      </footer>
    </div>
  </dialog>;
}
