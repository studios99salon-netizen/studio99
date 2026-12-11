'use client';

/*
 * Dashboard building blocks, adapted from "Corbel", a free sales-dashboard piece by Code and Chill
 * (codeandchill.store). Count-ups, pill tabs, solid figure tiles, the score gauge, month bars with a travelling
 * lens, a heatmap and a donut, all fed with Studio99's own data. Styles: ./corbel.css.
 */

import Link from 'next/link';
import {
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode,
} from 'react';
import { AnimatePresence, animate, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform } from 'motion/react';
import * as m from 'motion/react-m';
import { ArrowRight, ArrowUp, Info } from 'lucide-react';
import { tabScrollTarget } from './tab-scroll';

/*
 * Motion vocabulary, the same as corbel.css: one expo-out curve (starts fast, settles slowly, no overshoot) and short
 * durations. A page arrives in one go, in well under half a second; charts take a little longer to draw. Staggers are
 * tiny and capped, so the last item never waits, and nothing animates but opacity and transform (plus SVG strokes).
 */
export const EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
export const DUR = { fast: 0.16, base: 0.26, draw: 0.6 } as const;
/** The delay for item `i` of a group: a small step, capped so a long list still lands together. */
export const step = (i: number, gap = 0.03, cap = 6) => Math.min(i, cap) * gap;

const fillY = (v: number, max: number) => (max > 0 ? (1 - Math.min(1, v / max)) * 100 : 100);
const initialsOf = (name: string) => name.replace(/&/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('') || '?';

/** A figure that counts up to its value, through a formatter, from wherever it is. */
function Count({ value, format, duration = DUR.draw, delay = 0, className }: { value: number; format: (n: number) => string; duration?: number; delay?: number; className?: string }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => format(v));
  useEffect(() => {
    if (reduce) { mv.set(value); return; }
    const c = animate(mv, value, { duration, delay, ease: EXPO });
    return () => c.stop();
  }, [value, duration, delay, reduce, mv]);
  return <m.span className={className}>{text}</m.span>;
}

/** A change chip. `good` says which direction is good news (fewer late arrivals is good). */
export function Delta({ v, text, good = 'up' }: { v: number; text: string; good?: 'up' | 'down' }) {
  const flat = Math.abs(v) < 1e-9;
  const bad = !flat && (good === 'up' ? v < 0 : v > 0);
  return <span className={`cb-delta ${flat ? 'is-flat' : bad ? 'is-down' : ''}`}>
    {!flat && <ArrowUp size={12} strokeWidth={2.4} aria-hidden="true" style={v < 0 ? { transform: 'rotate(180deg)' } : undefined} />}
    <span className="sr-only">{flat ? 'no change, ' : v > 0 ? 'up ' : 'down '}</span>
    {text}
  </span>;
}

function InfoDot({ text }: { text: string }) {
  return <span className="cb-faint inline-grid place-items-center rounded-full" tabIndex={0} role="note" aria-label={text} title={text}>
    <Info size={14} aria-hidden="true" />
  </span>;
}

/** Equal-column segmented control: the pill only ever moves on x. */
function Segmented<T extends string>({ items, value, onChange, label, small = false }: {
  items: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string; small?: boolean;
}) {
  const i = Math.max(0, items.findIndex((x) => x.id === value));
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const n = (i + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length;
    const next = items[n];
    if (!next) return;
    onChange(next.id);
    e.currentTarget.querySelectorAll('button')[n]?.focus();
  };
  return <div role="group" aria-label={label} onKeyDown={onKey} className="relative inline-grid auto-cols-fr grid-flow-col rounded-full p-[3px] shadow-[inset_0_0_0_1px_var(--cb-line)]">
    <span className="pointer-events-none absolute inset-y-[3px] left-[3px]" style={{ width: `calc((100% - 6px) / ${items.length})` }} aria-hidden="true">
      <m.span className="block h-full rounded-full bg-[var(--cb-soft)]"
        initial={false} animate={{ x: `${i * 100}%` }} transition={{ duration: DUR.base, ease: EXPO }} />
    </span>
    {items.map((it) => {
      const on = it.id === value;
      return <button key={it.id} type="button" aria-pressed={on} onClick={() => onChange(it.id)}
        className={`relative z-[1] inline-flex items-center justify-center whitespace-nowrap rounded-full font-medium transition-colors ${small ? 'h-8 px-3 text-xs max-sm:h-9' : 'h-9 px-3.5 text-[12.5px]'} ${on ? '' : 'cb-muted hover:text-[var(--cb-text)]'}`}>
        {it.label}
      </button>;
    })}
  </div>;
}

/**
 * Navigation tabs: quiet grey labels, the current one in an ink-at-7% pill whose two edges travel on their own, so it
 * stretches toward the new tab and never scales. A clipped copy of the row sits on top so the label darkens exactly
 * at the pill's edge.
 */
export interface PillItem { href: string; label: string; count?: number }
export function PillTabs({ items, value, label }: { items: PillItem[]; value: string | null; label: string }) {
  const track = useRef<HTMLDivElement>(null);
  const l = useMotionValue(0), r = useMotionValue(0), t = useMotionValue(0), b = useMotionValue(0), op = useMotionValue(0);
  const clip = useTransform([l, r, t, b], ([a, c, d, e]) => `inset(${d}px ${c}px ${e}px ${a}px round 999px)`);
  const prev = useRef<[number, number] | null>(null);
  const reduce = useReducedMotion();
  const place = useCallback((animated: boolean) => {
    const box = track.current;
    if (!box) return;
    const el = value ? box.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`) : null;
    if (!el || !el.offsetWidth) { animate(op, 0, { duration: DUR.fast }); prev.current = null; return; }
    const W = box.scrollWidth, H = box.offsetHeight;
    const L0 = el.offsetLeft, R0 = W - (el.offsetLeft + el.offsetWidth);
    t.set(el.offsetTop); b.set(H - (el.offsetTop + el.offsetHeight));
    const p = prev.current;
    prev.current = [L0, R0];
    const scroller = box.parentElement;
    if (scroller) {
      const padding = box.clientLeft + parseFloat(getComputedStyle(box).paddingLeft);
      const left = tabScrollTarget(L0 - padding, L0 + el.offsetWidth + padding, scroller.scrollLeft, scroller.clientWidth);
      if (left !== scroller.scrollLeft) {
        scroller.scrollTo({ left, behavior: animated && p && !reduce ? 'smooth' : 'instant' });
      }
    }
    if (!animated || reduce || !p) { l.set(L0); r.set(R0); animate(op, 1, { duration: p || !animated ? 0 : DUR.base }); return; }
    animate(op, 1, { duration: DUR.fast });
    // The leading edge goes first and the trailing edge follows a beat later, so the pill stretches toward the tab.
    const right = L0 > p[0];
    const lead = { duration: DUR.base, ease: EXPO }, trail = { duration: DUR.base + 0.1, ease: EXPO };
    animate(l, L0, right ? trail : lead);
    animate(r, R0, right ? lead : trail);
  }, [value, reduce, l, r, t, b, op]);
  useLayoutEffect(() => { place(true); }, [place]);
  useEffect(() => {
    const box = track.current;
    if (!box) return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(box);
    if (box.parentElement) ro.observe(box.parentElement);
    return () => ro.disconnect();
  }, [place]);
  const cls = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2.5 text-[13.5px] font-medium max-lg:min-h-[var(--hit)]';
  const inner = (it: PillItem) => <>
    {it.label}
    {it.count ? <span className="cb-well min-w-5 rounded-full px-1.5 text-center text-[12px] font-medium leading-4">{it.count}</span> : null}
  </>;
  return <nav aria-label={label} className="cb-noscroll min-w-0 max-w-full overflow-x-auto rounded-full">
    <div ref={track} className="relative flex w-max gap-0.5 p-1">
      {items.map((it) => <Link key={it.href} href={it.href} data-tab={it.href} aria-current={it.href === value ? 'page' : undefined}
        className={`${cls} cb-muted relative z-[1] transition-colors hover:text-[var(--cb-text)]`}>{inner(it)}</Link>)}
      <m.span aria-hidden="true" style={{ clipPath: clip, opacity: op }}
        className="pointer-events-none absolute inset-0 z-[2] flex gap-0.5 bg-[var(--cb-soft)] p-1 text-[var(--cb-text)]">
        {items.map((it) => <span key={it.href} className={cls}>{inner(it)}</span>)}
      </m.span>
    </div>
  </nav>;
}

/** The page title: a plain fade in. */
export function RiseTitle({ text }: { text: string }) {
  return <m.h1 className="text-[clamp(32px,3.4vw,52px)] font-normal leading-[1.06] tracking-[-0.03em]"
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO }}>{text}</m.h1>;
}

/** An odometer: each digit is a rolling strip. */
export function Odometer({ value }: { value: number }) {
  const s = Math.round(value).toLocaleString('en-IN');
  return <span className="inline-flex h-[1.3em] overflow-hidden leading-[1.3]" aria-hidden="true">
    {[...s].map((ch, i) => /\d/.test(ch)
      ? <span key={s.length - i} className="inline-block h-[1.3em] w-[.6em] overflow-hidden text-center">
        <m.span className="flex flex-col" initial={false} animate={{ y: `${-Number(ch) * 1.3}em` }} transition={{ duration: DUR.draw, ease: EXPO }}>
          {'0123456789'.split('').map((d) => <span key={d} className="h-[1.3em]">{d}</span>)}
        </m.span>
      </span>
      : <span key={`s${s.length - i}`}>{ch}</span>)}
  </span>;
}

/** A pane fading in, a few pixels up, in reading order with a small capped stagger. */
export function Land({ i = 0, className = '', children, label, tour }: { i?: number; className?: string; children: ReactNode; label?: string; tour?: string }) {
  return <m.section aria-label={label} className={className} data-tour={tour}
    initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EXPO, delay: step(i) }}>
    {children}
  </m.section>;
}

export function PaneHeader({ title, info, children }: { title: string; info?: string; children?: ReactNode }) {
  return <header className="mb-3.5 flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1">
    <h2 className="flex items-center gap-1.5 text-[17px] font-medium tracking-[-0.02em]">{title} {info && <InfoDot text={info} />}</h2>
    {children}
  </header>;
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { if (e) setSize({ w: e.contentRect.width, h: e.contentRect.height }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/* ── Figure tiles ─────────────────────────────────────────────────────── */

export function KpiTile({ i, label, tip, value, format, foot, more, children }: {
  i: number; label: string; tip: string; value: number; format: (n: number) => string;
  foot: ReactNode; more?: { href: string; label: string }; children: ReactNode;
}) {
  return <m.article className="cb-pane grid min-w-0 gap-3 px-5 pb-4 pt-[18px] max-sm:gap-2 max-sm:p-3.5"
    initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: DUR.base, ease: EXPO, delay: step(i) }}>
    <h2 className="cb-muted flex items-center gap-1.5 text-[13px]">{label} <InfoDot text={tip} /></h2>
    <div className="flex items-end justify-between gap-3">
      <div className="grid min-w-0 gap-2">
        <p className="whitespace-nowrap text-[clamp(28px,2.4vw,38px)] font-normal leading-[1.05] tracking-[-0.035em]"><Count value={value} format={format} /></p>
        <div className="cb-faint flex flex-wrap items-center gap-1.5 text-[12.5px]">{foot}</div>
      </div>
      <div className="flex h-11 w-[84px] flex-none items-end justify-end max-sm:hidden" aria-hidden="true">{children}</div>
    </div>
    {more && <Link href={more.href} className="cb-link -mb-2.5 min-h-10 w-full border-t border-[var(--cb-line)] py-2 text-[12.5px] max-sm:-mb-1.5 max-sm:min-h-[var(--hit)] max-sm:text-xs">{more.label}<ArrowRight size={13} aria-hidden="true" /></Link>}
  </m.article>;
}

export function MiniBars({ values, delay }: { values: number[]; delay: number }) {
  const max = Math.max(1, ...values);
  return <span className="flex h-[42px] items-stretch gap-[4px]">
    {values.map((v, i) => <span key={i} className="cb-well relative w-[9px] overflow-hidden rounded-[4px]">
      <m.span className="absolute inset-0 rounded-[4px]" style={{ background: i === values.length - 1 ? 'var(--cb-primary)' : 'var(--cb-c2)' }}
        initial={{ y: '100%' }} animate={{ y: `${fillY(v * 0.92, max)}%` }} transition={{ duration: DUR.draw, ease: EXPO, delay: delay + step(i, 0.02, 10) }} />
    </span>)}
  </span>;
}

export function Spark({ values, delay }: { values: number[]; delay: number }) {
  const id = useId().replace(/:/g, '');
  const pts = values.length > 1 ? values : [0, 0];
  const lo = Math.min(...pts), hi = Math.max(...pts);
  const span = hi - lo || 1;
  const xy = pts.map((v, i) => [4 + i * (76 / (pts.length - 1)), 34 - ((v - lo) / span) * 28] as const);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const end = xy[xy.length - 1] ?? [80, 20];
  return <svg viewBox="0 0 84 40" className="h-10 w-[84px] overflow-visible">
    <defs>
      <linearGradient id={`${id}g`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" style={{ stopColor: 'var(--cb-c1)', stopOpacity: 0.28 }} />
        <stop offset="1" style={{ stopColor: 'var(--cb-c1)', stopOpacity: 0 }} />
      </linearGradient>
    </defs>
    <m.path d={`${line} L80 40 L4 40 Z`} fill={`url(#${id}g)`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO, delay: delay + 0.2 }} />
    <m.path d={line} fill="none" stroke="var(--cb-c1)" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: DUR.draw, ease: EXPO, delay }} />
    <m.circle cx={end[0]} cy={end[1]} r={3.2} fill="var(--cb-surface)" stroke="var(--cb-c1)" strokeWidth={2.2} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ duration: DUR.base, ease: EXPO, delay: delay + 0.3 }} />
  </svg>;
}

export function MiniRing({ share, delay }: { share: number; delay: number }) {
  return <span className="relative h-[46px] w-[46px]">
    <svg viewBox="0 0 44 44" className="h-full w-full -rotate-90">
      <circle cx="22" cy="22" r="17" fill="none" strokeWidth={5} stroke="var(--cb-well)" />
      <m.circle cx="22" cy="22" r="17" fill="none" strokeWidth={5} stroke="var(--cb-c3)" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: Math.max(0.001, share) }} transition={{ duration: DUR.draw, ease: EXPO, delay }} />
    </svg>
    <b className="absolute inset-0 grid place-items-center text-[12px] font-medium"><Count value={share * 100} format={(n) => `${Math.round(n)}%`} /></b>
  </span>;
}

export function Equaliser({ values, delay }: { values: number[]; delay: number }) {
  return <span className="flex h-[42px] items-stretch gap-[3px]">
    {values.map((v, i) => <span key={i} className="cb-well relative w-[5px] overflow-hidden rounded-[3px]">
      <m.span className="absolute inset-0 rounded-[3px]" style={{ background: i === values.length - 1 ? 'var(--cb-primary)' : 'var(--cb-c2)' }}
        initial={{ y: '100%' }} animate={{ y: `${fillY(v, 1)}%` }} transition={{ duration: DUR.draw, ease: EXPO, delay: delay + step(i, 0.015, 12) }} />
    </span>)}
  </span>;
}

/* ── The score gauge: one tweened value drives the arc, the knob, the ticks and the figure. ───────────── */

const TICKS = 31;
const GAUGE_ARC = 'M30 125 A90 90 0 0 1 210 125';
const TICK_LINES = Array.from({ length: TICKS }, (_, i) => {
  const a = Math.PI - (i / (TICKS - 1)) * Math.PI;
  const r1 = 104, r2 = i % 5 === 0 ? 113 : 109;
  return { x1: 120 + r1 * Math.cos(a), y1: 125 - r1 * Math.sin(a), x2: 120 + r2 * Math.cos(a), y2: 125 - r2 * Math.sin(a) };
});

export function Gauge({ score, delta, label }: { score: number; delta: number | null; label: string }) {
  const reduce = useReducedMotion();
  const v = useMotionValue(0);
  const first = useRef(true);
  useEffect(() => {
    if (reduce) { v.set(score); return; }
    const c = animate(v, score, { duration: DUR.draw + 0.2, delay: first.current ? 0.1 : 0, ease: EXPO });
    first.current = false;
    return () => c.stop();
  }, [score, reduce, v]);
  const len = useTransform(v, (x) => Math.max(0.001, x / 100));
  // A near-zero dash still paints a round cap at the arc's far end, so the arc is hidden until there is a score.
  const arcOn = useTransform(v, (x) => (x > 0.5 ? 1 : 0));
  const kx = useTransform(v, (x) => 120 + 90 * Math.cos(Math.PI - (x / 100) * Math.PI));
  const ky = useTransform(v, (x) => 125 - 90 * Math.sin(Math.PI - (x / 100) * Math.PI));
  const txt = useTransform(v, (x) => String(Math.round(x)));
  const [lit, setLit] = useState(-1);
  useMotionValueEvent(v, 'change', (x) => {
    const n = x > 0.5 ? Math.round((x / 100) * (TICKS - 1)) : -1;
    setLit((p) => (p === n ? p : n));
  });
  return <div className="relative mx-auto mt-0.5 w-full max-w-[290px]">
    <svg viewBox="0 0 240 136" className="block h-auto w-full overflow-visible" role="img" aria-label={`${label}: ${score} of 100`}>
      <g>{TICK_LINES.map((t, i) => <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="var(--cb-primary)" strokeWidth={2} strokeLinecap="round" style={{ opacity: i <= lit ? 0.85 : 0.14, transition: 'opacity .16s' }} />)}</g>
      <path d={GAUGE_ARC} fill="none" stroke="var(--cb-well)" strokeWidth={16} strokeLinecap="round" />
      <m.path d={GAUGE_ARC} fill="none" stroke="var(--cb-c1)" strokeWidth={16} strokeLinecap="round" style={{ pathLength: len, opacity: arcOn }} />
      <m.circle r={10} cx={kx} cy={ky} fill="var(--cb-surface)" stroke="var(--cb-primary)" strokeWidth={3} />
      <m.circle r={4} cx={kx} cy={ky} fill="var(--cb-primary)" />
    </svg>
    <div className="absolute inset-x-0 bottom-0 grid justify-items-center gap-0.5">
      <p className="flex items-center gap-1.5">
        <m.b className="text-[44px] font-normal leading-none tracking-[-0.04em]">{txt}</m.b>
        {delta !== null && <Delta v={delta} text={`${delta >= 0 ? '+' : '−'}${Math.abs(delta)}`} />}
      </p>
      <small className="cb-faint text-xs">of 100 points</small>
    </div>
  </div>;
}

/* ── Month bars: twelve columns, a lens that glides between them and a tooltip that rides along. ───────── */

export interface TipRow { label: string; value: string; tone?: 'up' | 'down' }

function niceMax(top: number) {
  if (top <= 0) return 4;
  const raw = (top * 1.04) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw) ?? 10 * mag;
  return step * 4;
}

export function MonthBars({ title, info, labels, cur, prev, years, nowIndex, format, axis, summary, tip }: {
  title: string; info: string; labels: string[]; cur: number[]; prev: number[]; years: [number, number];
  /** The current month; later months have not happened yet. */
  nowIndex: number;
  format: (n: number) => string; axis: (n: number) => string;
  summary: (which: 'cur' | 'prev') => string;
  tip: (i: number, which: 'cur' | 'prev') => TipRow[];
}) {
  const [which, setWhich] = useState<'cur' | 'prev'>('cur');
  const [pinned, setPinned] = useState(nowIndex);
  const [shown, setShown] = useState(nowIndex);
  const [capKey, setCapKey] = useState(0);
  const [entered, setEntered] = useState(false);
  const [plotRef, plot] = useSize<HTMLDivElement>();
  const colsRef = useRef<HTMLDivElement>(null);
  const btns = useRef<(HTMLButtonElement | null)[]>([]);
  const reduce = useReducedMotion();
  useEffect(() => { const t = window.setTimeout(() => setEntered(true), reduce ? 0 : 1500); return () => window.clearTimeout(t); }, [reduce]);
  const data = which === 'cur' ? cur : prev;
  const n = labels.length;
  const max = niceMax(Math.max(...cur, ...prev));
  const future = (i: number) => which === 'cur' && i > nowIndex;
  // The current month is still running, so the average uses finished months only.
  const done = data.filter((_, i) => which === 'prev' || i < nowIndex || nowIndex === 0 && i === 0);
  const avg = done.length ? done.reduce((a, b) => a + b, 0) / done.length : 0;
  const yr = which === 'cur' ? years[1] : years[0];
  const v = data[shown] ?? 0;
  const H = plot.h || 238;
  const barTop = (H * fillY(v, max)) / 100;
  const rows = tip(shown, which);
  const tipY = Math.max(-10, barTop - (34 + rows.length * 20) - 14);
  const nearest = (x: number) => {
    const box = colsRef.current?.getBoundingClientRect();
    if (!box || !box.width) return shown;
    return Math.max(0, Math.min(n - 1, Math.floor(((x - box.left) / box.width) * n)));
  };
  const onKey = (i: number) => (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const k = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (k < 0 || k > n - 1) return;
    e.preventDefault();
    setPinned(k); setShown(k);
    btns.current[k]?.focus();
  };
  const glide = entered ? { duration: DUR.base + 0.1, ease: EXPO } : { duration: DUR.draw, ease: EXPO, delay: 0.3 };
  return <>
    <PaneHeader title={title} info={info}>
      <span className="cb-faint text-[12.5px] max-sm:order-3 max-sm:w-full">{summary(which)}</span>
      <div className="ml-auto">
        <Segmented small label="Year" items={[{ id: 'prev', label: String(years[0]) }, { id: 'cur', label: String(years[1]) }]} value={which} onChange={(y) => setWhich(y as 'cur' | 'prev')} />
      </div>
    </PaneHeader>
    <div className="relative pb-7">
      <div ref={plotRef} className="relative h-[238px] max-sm:h-[210px]">
        <div className="absolute inset-0 flex flex-col justify-between" aria-hidden="true">
          {Array.from({ length: 5 }, (_, i) => <div key={i} className="relative h-0 pl-11 max-sm:pl-[38px]">
            <m.i className="block origin-left border-t border-dashed border-[var(--cb-line-2)]" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: DUR.draw, ease: EXPO, delay: step(i, 0.02) }} />
            <span className="cb-faint absolute -top-2 left-0 w-9 text-right text-[12px] max-sm:w-8"><Count value={max * (1 - i / 4)} format={axis} /></span>
          </div>)}
        </div>
        {avg > 0 && <m.div className="pointer-events-none absolute left-11 right-0 top-0 z-[2] h-0 border-t-[1.5px] border-dashed border-[var(--cb-c4)] max-sm:left-[38px]"
          initial={{ opacity: 0, y: H }} animate={{ opacity: 1, y: H * (1 - avg / max) }} transition={{ duration: DUR.draw, ease: EXPO, delay: entered ? 0 : 0.2 }} aria-hidden="true">
          <span className="absolute -top-[21px] right-0 rounded-md bg-[var(--cb-sea-soft)] px-[7px] py-px text-[12px] font-semibold text-[var(--cb-sea)]">avg {format(avg)}</span>
        </m.div>}
        <div ref={colsRef} role="group" aria-label={`${title}, ${yr}. Use the arrow keys to read each month.`}
          className="absolute inset-y-0 left-11 right-0 grid max-sm:left-[38px]" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
          onPointerMove={(e) => { if (e.pointerType === 'mouse') { const i = nearest(e.clientX); if (i !== shown) setShown(i); } }}
          onPointerLeave={(e) => { if (e.pointerType === 'mouse') setShown(pinned); }}
          onClick={(e) => { const i = nearest(e.clientX); setPinned(i); setShown(i); setCapKey((k) => k + 1); }}>
          <m.div className="pointer-events-none absolute inset-y-0 left-0 z-[1] flex justify-center" style={{ width: `calc(100% / ${n})` }}
            initial={{ x: '0%', opacity: 0 }} animate={{ x: `${shown * 100}%`, opacity: 1 }} transition={{ x: glide, opacity: { duration: DUR.base, delay: entered ? 0 : 0.3 } }} aria-hidden="true">
            <span className="relative h-full w-[min(30px,66%)] overflow-hidden rounded-full">
              <m.span className="cb-lens absolute inset-0 rounded-full" initial={{ y: '100%' }} animate={{ y: `${fillY(v, max)}%` }}
                transition={entered ? { duration: DUR.base + 0.1, ease: EXPO } : { duration: DUR.draw, ease: EXPO, delay: 0.3 }}>
                <m.span key={capKey} className="absolute left-1/2 top-[7px] -ml-[5px] h-2.5 w-2.5 rounded-full bg-[var(--cb-glass)] shadow-[0_0_0_4px_rgba(252,252,251,.3)]" initial={{ scale: capKey ? 1.6 : 1 }} animate={{ scale: 1 }} transition={{ duration: DUR.base + 0.1, ease: EXPO }} />
              </m.span>
            </span>
          </m.div>
          {labels.map((month, i) => <button key={month} ref={(el) => { btns.current[i] = el; }} type="button" tabIndex={i === pinned ? 0 : -1}
            aria-label={`${month} ${yr}: ${format(data[i] ?? 0)}${future(i) ? ', not yet' : ''}`}
            onFocus={() => setShown(i)} onBlur={() => setShown(pinned)} onKeyDown={onKey(i)}
            className="relative flex h-full justify-center rounded-[var(--cb-radius-sm)] focus-visible:outline-offset-[-2px]">
            <span className="relative h-full w-[min(30px,66%)] overflow-hidden rounded-full">
              <m.span className={`absolute inset-0 rounded-full ${future(i) ? 'cb-hatch-now' : 'cb-hatch'}`} initial={{ y: '100%' }}
                animate={{ y: `${future(i) ? 96 : fillY(data[i] ?? 0, max)}%` }}
                transition={{ duration: DUR.draw, ease: EXPO, delay: step(i, entered ? 0.015 : 0.02, 12) }} />
            </span>
            <m.span className={`absolute -bottom-[25px] text-[12px] transition-colors ${i === shown ? 'font-semibold' : 'cb-faint'}`}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO, delay: step(i, 0.015, 12) }}>{month}</m.span>
          </button>)}
          <m.div className="pointer-events-none absolute left-0 top-0 z-[3]" style={{ width: `calc(100% / ${n})` }}
            initial={{ x: '0%', y: tipY, opacity: 0, scale: 0.9 }} animate={{ x: `${shown * 100}%`, y: tipY, opacity: 1, scale: 1 }}
            transition={{ x: glide, y: glide, opacity: { duration: DUR.base, delay: entered ? 0 : 0.45 }, scale: { duration: DUR.base, ease: EXPO, delay: entered ? 0 : 0.45 } }} aria-hidden="true">
            <m.div className="cb-tip absolute left-1/2 top-0 min-w-[164px] rounded-[var(--cb-radius-sm)] px-3 py-2.5 text-xs" initial={false} animate={{ x: `-${10 + (shown / Math.max(1, n - 1)) * 80}%` }} transition={glide}>
              <p className="mb-[7px] flex items-center justify-between gap-2 font-medium">
                <span>{labels[shown]} {yr}</span>
                {future(shown) && <em className="rounded-[5px] bg-[rgba(252,252,251,.2)] px-1.5 py-px text-[12px] not-italic">Not yet</em>}
              </p>
              <dl className="m-0 grid gap-1">
                {rows.map((row) => <div key={row.label} className="flex justify-between gap-[18px]">
                  <dt className="opacity-70">{row.label}</dt><dd className={`m-0 font-semibold ${row.tone === 'up' ? 'is-up' : row.tone === 'down' ? 'is-down' : ''}`}>{row.value}</dd>
                </div>)}
              </dl>
            </m.div>
          </m.div>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">{labels[shown]} {yr}: {format(v)}.</p>
    </div>
  </>;
}

/* ── Heatmap ──────────────────────────────────────────────────────────── */

export function Heatmap({ title, info, rows, rowsShort, cols, data, cell, empty }: {
  title: string; info: string; rows: string[]; rowsShort: string[]; cols: string[]; data: number[][];
  /** Tooltip lines for one cell. */
  cell: (v: number, r: number, c: number) => [string, string];
  empty?: string;
}) {
  const max = Math.max(0, ...data.flat());
  const level = (v: number) => (v <= 0 || max <= 0 ? 0 : Math.max(1, Math.ceil((v / max) * 4)));
  const [hot, setHot] = useState<{ r: number; c: number; x: number; y: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const busiest = data.flatMap((row, r) => row.map((v, c) => ({ v, r, c }))).sort((a, b) => b.v - a.v)[0];
  const show = (r: number, c: number, el: HTMLElement) => {
    const card = cardRef.current?.getBoundingClientRect();
    const rc = el.getBoundingClientRect();
    if (!card) return;
    setHot({ r, c, x: rc.left - card.left + rc.width / 2, y: rc.top - card.top });
  };
  return <div ref={cardRef} className="relative">
    <PaneHeader title={title} info={info}>
      <div className="cb-faint ml-auto flex items-center gap-1 text-[12px]" aria-hidden="true">
        <span className="mx-[3px]">0</span>
        {[0, 1, 2, 3, 4].map((l) => <i key={l} className={`h-3.5 w-3.5 rounded ${l >= 3 ? 'max-sm:hidden' : ''}`} style={{ background: `var(--cb-heat-${l})` }} />)}
        <span className="mx-[3px]">{max}</span>
      </div>
    </PaneHeader>
    <div className="grid grid-cols-[112px_repeat(7,minmax(0,1fr))] items-center gap-[7px] max-md:grid-cols-[56px_repeat(7,minmax(0,1fr))] max-md:gap-[5px]" role="img"
      aria-label={busiest && busiest.v > 0 ? `Most common: ${rows[busiest.r]} on ${cols[busiest.c]}, ${busiest.v} times.` : empty ?? title} onPointerLeave={() => setHot(null)}>
      <span />
      {cols.map((d) => <span key={d} className="cb-faint text-center text-[12px]">{d}</span>)}
      {data.map((row, r) => <div key={r} className="contents">
        <span className="cb-faint whitespace-nowrap text-[12px]"><span className="max-md:hidden">{rows[r]}</span><span className="md:hidden">{rowsShort[r]}</span></span>
        {row.map((v, c) => <span key={c} className="h-8 max-md:h-[26px]" onPointerEnter={(e) => show(r, c, e.currentTarget)}>
          <m.i className="block h-full rounded-[var(--cb-radius-xs)] max-md:rounded-[4px]"
            style={{ background: `var(--cb-heat-${level(v)})`, boxShadow: hot && hot.r === r && hot.c === c ? '0 0 0 2px var(--cb-surface), 0 0 0 3.5px var(--cb-primary)' : undefined, transition: 'background-color .26s, box-shadow .16s' }}
            initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO, delay: 0.05 + (r + c) * 0.015 }} />
        </span>)}
      </div>)}
    </div>
    {empty && max === 0 && <p className="cb-faint mt-3 text-[12.5px]">{empty}</p>}
    <AnimatePresence>
      {hot && <m.div className="cb-tip pointer-events-none absolute left-0 top-0 z-[3] grid gap-px whitespace-nowrap rounded-[var(--cb-radius-sm)] px-[11px] py-[7px] text-xs"
        initial={{ opacity: 0, scale: 0.94, x: hot.x, y: hot.y - 52 }} animate={{ opacity: 1, scale: 1, x: hot.x, y: hot.y - 52 }} exit={{ opacity: 0, scale: 0.94 }}
        transition={{ x: { duration: DUR.base, ease: EXPO }, y: { duration: DUR.base, ease: EXPO }, default: { duration: DUR.fast, ease: EXPO } }}
        style={{ translateX: '-50%' }} aria-hidden="true">
        {(() => { const [a, b] = cell(data[hot.r]?.[hot.c] ?? 0, hot.r, hot.c); return <><b className="font-semibold">{a}</b><span className="opacity-70">{b}</span></>; })()}
      </m.div>}
    </AnimatePresence>
  </div>;
}

/* ── Donut ────────────────────────────────────────────────────────────── */

const GAP = 1.4;
export function Donut({ title, info, total, totalFoot, parts }: {
  title: string; info: string; total: number; totalFoot?: ReactNode; parts: { label: string; value: number }[];
}) {
  const [focus, setFocus] = useState(-1);
  const sum = parts.reduce((s, p) => s + p.value, 0);
  let acc = 0;
  const segs = parts.map((p) => { const s = { start: acc, len: sum ? (p.value / sum) * 100 : 0 }; acc += s.len; return s; });
  const big = parts.reduce((b, p, j) => (p.value > (parts[b]?.value ?? 0) ? j : b), 0);
  const k = focus < 0 ? big : focus;
  const p = parts[k];
  const share = (v: number) => (sum ? Math.round((v / sum) * 100) : 0);
  return <>
    <PaneHeader title={title} info={info} />
    <div className="grid grid-cols-[minmax(0,1fr)_168px] items-center gap-[18px] max-sm:grid-cols-1">
      <div className="min-w-0">
        <p className="text-[34px] font-normal leading-[1.05] tracking-[-0.035em]"><Count value={total} format={(n) => Math.round(n).toLocaleString('en-IN')} /></p>
        {totalFoot && <p className="cb-faint mt-1.5 flex items-center gap-1.5 text-[12.5px]">{totalFoot}</p>}
        <ul className="m-0 mt-3.5 grid list-none gap-0.5 p-0">
          {parts.map((part, i) => <li key={part.label}>
            <button type="button" aria-pressed={focus === i} aria-label={`${part.label}: ${part.value} (${share(part.value)}%)`}
              onPointerEnter={() => setFocus(i)} onPointerLeave={() => setFocus(-1)} onFocus={() => setFocus(i)} onBlur={() => setFocus(-1)} onClick={() => setFocus((f) => (f === i ? -1 : i))}
              className={`-ml-2 flex min-h-9 w-full items-center gap-[9px] rounded-[var(--cb-radius-sm)] px-2 py-1.5 transition-[background-color,opacity] hover:bg-[var(--cb-well)] ${focus >= 0 && focus !== i ? 'opacity-40' : ''}`}>
              <i className="h-2.5 w-2.5 flex-none rounded-[3px]" style={{ background: `var(--cb-c${i + 1})`, boxShadow: 'inset 0 0 0 1px var(--cb-line)' }} />
              <span className="cb-muted flex-1 text-left text-[12.5px]">{part.label}</span>
              <b className="text-[12.5px] font-semibold"><Count value={part.value} format={(n) => String(Math.round(n))} /></b>
            </button>
          </li>)}
        </ul>
      </div>
      <div className="relative aspect-square w-[168px] max-sm:row-start-1 max-sm:w-40 max-sm:justify-self-center">
        <svg viewBox="0 0 160 160" className="block h-full w-full overflow-visible" role="img" aria-label={`${title}: ${parts.map((x) => `${x.label} ${x.value}`).join(', ')}`}>
          <circle cx="80" cy="80" r="62" fill="none" stroke="var(--cb-well)" strokeWidth={20} />
          {segs.map((s, i) => s.len > 0 && <m.circle key={i} cx="80" cy="80" r="62" fill="none" strokeWidth={20} stroke={`var(--cb-c${i + 1})`} className="cursor-pointer"
            onPointerEnter={() => setFocus(i)} onPointerLeave={() => setFocus(-1)}
            initial={{ pathLength: 0, rotate: -90 }}
            animate={{ pathLength: Math.max(0.001, s.len - (segs.filter((x) => x.len > 0).length > 1 ? GAP : 0)) / 100, rotate: -90 + (s.start + GAP / 2) * 3.6, opacity: focus < 0 || focus === i ? 1 : 0.32, scale: focus === i ? 1.06 : 1 }}
            transition={{ pathLength: { duration: DUR.draw, ease: EXPO, delay: 0.1 + step(i, 0.05) }, rotate: { duration: DUR.draw, ease: EXPO, delay: 0.1 + step(i, 0.05) }, default: { duration: DUR.base, ease: EXPO } }}
            style={{ originX: '50%', originY: '50%' }} />)}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <b className="text-[30px] font-normal leading-[1.05] tracking-[-0.035em]"><Count value={p ? share(p.value) : 0} format={(n) => `${Math.round(n)}%`} /></b>
          <small className="cb-faint text-xs">{p?.label}</small>
        </div>
      </div>
    </div>
  </>;
}

export function Avatar({ name, size = 32, style }: { name: string; size?: number; style?: CSSProperties }) {
  return <span className="cb-av" style={{ width: size, height: size, fontSize: 12, ...style }} aria-hidden="true">{initialsOf(name)}</span>;
}
