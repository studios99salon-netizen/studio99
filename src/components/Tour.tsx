'use client';

import { AnimatePresence } from 'motion/react';
import * as m from 'motion/react-m';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * A short guided tour: a spotlight on one part of the screen at a time with a card that says what it is for.
 * It starts once for someone new (after consent onboarding), can be skipped at any step, and can be replayed
 * with `startTour(id)` from anywhere (Profile in the app, the dock in the dashboard).
 */
export interface TourStep {
  /** A `[data-tour="…"]` name to spotlight. Without one the card sits in the middle of the screen. */
  target?: string;
  title: string;
  body: string;
}

const START = 'studio99-tour';
const seenKey = (id: string) => `studio99.tour.${id}.v1`;

function tourSeen(id: string) {
  try { return localStorage.getItem(seenKey(id)) === 'done'; } catch { return true; }
}

/** Replays a tour now, wherever its host is mounted. */
export function startTour(id: string) {
  window.dispatchEvent(new CustomEvent(START, { detail: id }));
}

type Box = { x: number; y: number; w: number; h: number; r: number };
const PAD = 8;

function measure(name: string | undefined): Box | null {
  if (!name) return null;
  const el = document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(name)}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const radius = Math.min(28, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 16) + 4;
  return { x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2, r: radius };
}

export default function Tour({ id, steps, autoStart = false, onFinish }: { id: string; steps: TourStep[]; autoStart?: boolean; onFinish?: () => void }) {
  const [index, setIndex] = useState<number | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const card = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const step = index === null ? null : steps[index];
  // Each step's card mounts after the last one leaves, so its main button takes focus as it appears.
  const focusOnMount = useCallback((el: HTMLButtonElement | null) => { el?.focus({ preventScroll: true }); }, []);

  const close = useCallback(() => {
    try { localStorage.setItem(seenKey(id), 'done'); } catch { /* storage unavailable: it may show again */ }
    setIndex(null);
    back.current?.focus?.();
    onFinish?.();
  }, [id, onFinish]);

  const open = useCallback(() => {
    back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setIndex(0);
  }, []);

  // First visit: wait for the screen's entrance to settle, then begin.
  useEffect(() => {
    if (!autoStart || tourSeen(id)) return;
    const t = window.setTimeout(open, 1100);
    return () => window.clearTimeout(t);
  }, [autoStart, id, open]);

  useEffect(() => {
    const onStart = (e: Event) => { if ((e as CustomEvent<string>).detail === id) open(); };
    window.addEventListener(START, onStart);
    return () => window.removeEventListener(START, onStart);
  }, [id, open]);

  // Bring the target into view, then keep the spotlight on it while the page scrolls or resizes.
  useLayoutEffect(() => {
    if (!step) return;
    const el = step.target ? document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(step.target)}"]`) : null;
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { setBox(measure(step.target)); setView({ w: window.innerWidth, h: window.innerHeight }); });
    };
    sync();
    const settle = window.setTimeout(sync, 420);
    window.addEventListener('resize', sync);
    window.addEventListener('scroll', sync, true);
    return () => { cancelAnimationFrame(frame); window.clearTimeout(settle); window.removeEventListener('resize', sync); window.removeEventListener('scroll', sync, true); };
  }, [step]);

  // Keyboard: Esc skips, arrows move, focus stays inside the card.
  useEffect(() => {
    if (index === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); if (index < steps.length - 1) setIndex(index + 1); else close(); return; }
      if (e.key === 'ArrowLeft' && index > 0) { e.preventDefault(); setIndex(index - 1); return; }
      if (e.key !== 'Tab' || !card.current) return;
      const els = [...card.current.querySelectorAll<HTMLElement>('button')];
      const first = els[0], last = els[els.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, steps.length, close]);

  if (index === null || !step) return null;
  const last = index === steps.length - 1;
  // The card goes below the spotlight when there is room, otherwise above it; centred when there is no target.
  const cardW = Math.min(340, view.w - 32);
  const below = box ? box.y + box.h + 14 + 190 < view.h : false;
  const left = box ? Math.max(16, Math.min(view.w - cardW - 16, box.x + box.w / 2 - cardW / 2)) : (view.w - cardW) / 2;
  // A tall, narrow target (the dashboard's side dock) gets the card beside it instead.
  const beside = !!box && box.h > box.w * 2 && box.x + box.w + 14 + cardW < view.w - 16;
  const pos = !box ? { left, top: '50%', translateY: '-50%' }
    : beside ? { left: box.x + box.w + 14, top: Math.max(16, Math.min(view.h - 216, box.y + box.h / 2 - 100)) }
    : below ? { left, top: box.y + box.h + 14 } : { left, bottom: view.h - box.y + 14 };

  return <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body">
    <button type="button" className="tour-scrim" aria-label="Skip the tour" tabIndex={-1} onClick={close} />
    <m.span className="tour-spot" aria-hidden="true" initial={false}
      animate={box ? { x: box.x, y: box.y, width: box.w, height: box.h, borderRadius: box.r, opacity: 1 } : { x: view.w / 2, y: view.h / 2, width: 0, height: 0, borderRadius: 999, opacity: 1 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} />
    <AnimatePresence mode="wait">
      <m.div key={index} ref={card} className="tour-card" style={{ width: cardW, ...pos }}
        initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4, transition: { duration: 0.15 } }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
        <p className="tour-count">{index + 1} of {steps.length}</p>
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-body">{step.body}</p>
        <div className="tour-actions">
          <span className="tour-dots" aria-hidden="true">{steps.map((_, i) => <i key={i} className={i === index ? 'on' : undefined} />)}</span>
          {!last && <button type="button" className="tour-skip" onClick={close}>Skip</button>}
          {index > 0 && <button type="button" className="tour-back" onClick={() => setIndex(index - 1)}>Back</button>}
          <button type="button" className="tour-next" ref={focusOnMount} onClick={() => (last ? close() : setIndex(index + 1))}>{last ? 'Got it' : index === 0 ? 'Show me' : 'Next'}</button>
        </div>
      </m.div>
    </AnimatePresence>
  </div>;
}
