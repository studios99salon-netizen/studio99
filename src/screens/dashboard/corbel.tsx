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
import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform } from 'motion/react';
import { ArrowUp, Info } from 'lucide-react';

/* Motion vocabulary: things arrive fast and settle long, with no overshoot. */
export const EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
export const IN_OUT: [number, number, number, number] = [0.65, 0, 0.35, 1];
export const CALM: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const fillY = (v: number, max: number) => (max > 0 ? (1 - Math.min(1, v / max)) * 100 : 100);
export const initialsOf = (name: string) => name.replace(/&/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('') || '?';

/** A figure that counts up to its value, through a formatter, from wherever it is. */
export function Count({ value, format, duration = 1.2, delay = 0, className }: { value: number; format: (n: number) => string; duration?: number; delay?: number; className?: string }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => format(v));
  useEffect(() => {
    if (reduce) { mv.set(value); return; }
    const c = animate(mv, value, { duration, delay, ease: [0.33, 1, 0.68, 1] });
    return () => c.stop();
  }, [value, duration, delay, reduce, mv]);
  return <motion.span className={className}>{text}</motion.span>;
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

export function InfoDot({ text }: { text: string }) {
  return <span className="cb-faint inline-grid place-items-center rounded-full" tabIndex={0} role="note" aria-label={text} title={text}>
    <Info size={14} aria-hidden="true" />
  </span>;
}

/** Equal-column segmented control: the pill only ever moves on x. */
export function Segmented<T extends string>({ items, value, onChange, label, small = false }: {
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
  return <div role="group" aria-label={label} onKeyDown={onKey} className="cb-well relative inline-grid auto-cols-fr grid-flow-col rounded-full p-[3px]">
    <span className="pointer-events-none absolute inset-y-[3px] left-[3px]" style={{ width: `calc((100% - 6px) / ${items.length})` }} aria-hidden="true">
      <motion.span className="block h-full rounded-full bg-[var(--cb-glass-3)] shadow-[0_2px_8px_rgba(0,0,0,.1)]"
        initial={false} animate={{ x: `${i * 100}%` }} transition={{ duration: 0.5, ease: EXPO }} />
    </span>
    {items.map((it) => {
      const on = it.id === value;
      return <button key={it.id} type="button" aria-pressed={on} onClick={() => onChange(it.id)}
        className={`relative z-[1] inline-flex items-center justify-center whitespace-nowrap rounded-full font-semibold transition-colors ${small ? 'h-7 px-[11px] text-xs' : 'h-8 px-3.5 text-[12.5px]'} ${on ? '' : 'cb-muted hover:text-[var(--cb-text)]'}`}>
        {it.label}
      </button>;
    })}
  </div>;
}

/**
 * Navigation tabs with a pill whose two edges travel on their own: it stretches toward the new tab, never scales,
 * and the label turns light exactly at its edge (a clipped copy of the row sits on top).
 */
export interface PillItem { href: string; label: string; count?: number }
export function PillTabs({ items, value, label, variant = 'ink' }: { items: PillItem[]; value: string | null; label: string; variant?: 'ink' | 'glass' }) {
  const track = useRef<HTMLDivElement>(null);
  const l = useMotionValue(0), r = useMotionValue(0), t = useMotionValue(0), b = useMotionValue(0), op = useMotionValue(0);
  const clip = useTransform([l, r, t, b], ([a, c, d, e]) => `inset(${d}px ${c}px ${e}px ${a}px round 999px)`);
  const prev = useRef<[number, number] | null>(null);
  const reduce = useReducedMotion();
  const place = useCallback((animated: boolean) => {
    const box = track.current;
    if (!box) return;
    const el = value ? box.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`) : null;
    if (!el || !el.offsetWidth) { animate(op, 0, { duration: 0.2 }); prev.current = null; return; }
    const W = box.scrollWidth, H = box.offsetHeight;
    const L0 = el.offsetLeft, R0 = W - (el.offsetLeft + el.offsetWidth);
    t.set(el.offsetTop); b.set(H - (el.offsetTop + el.offsetHeight));
    const p = prev.current;
    prev.current = [L0, R0];
    if (!animated || reduce || !p) { l.set(L0); r.set(R0); animate(op, 1, { duration: p || !animated ? 0 : 0.25 }); return; }
    animate(op, 1, { duration: 0.2 });
    const right = L0 > p[0];
    animate(l, L0, { duration: right ? 0.55 : 0.36, ease: right ? IN_OUT : CALM });
    animate(r, R0, { duration: right ? 0.36 : 0.55, ease: right ? CALM : IN_OUT });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [value, reduce, l, r, t, b, op]);
  useLayoutEffect(() => { place(true); }, [place]);
  useEffect(() => {
    const box = track.current;
    if (!box) return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(box);
    return () => ro.disconnect();
  }, [place]);
  const ink = variant === 'ink';
  const cls = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2.5 text-[13.5px] font-semibold';
  const inner = (it: PillItem, copy: boolean) => <>
    {it.label}
    {it.count ? <span className={`min-w-5 rounded-full px-1.5 text-center text-[11px] font-bold leading-4 ${copy && ink ? 'bg-white/20' : 'cb-well'}`}>{it.count}</span> : null}
  </>;
  return <nav aria-label={label} className={`cb-noscroll min-w-0 max-w-full overflow-x-auto rounded-full bg-[var(--cb-glass)] ${ink ? 'shadow-[inset_0_0_0_1px_var(--cb-rim)]' : 'shadow-[inset_0_0_0_1px_var(--cb-rim),var(--cb-shadow)] backdrop-blur-md'}`}>
    <div ref={track} className="relative flex w-max gap-0.5 p-1">
      {items.map((it) => <Link key={it.href} href={it.href} data-tab={it.href} aria-current={it.href === value ? 'page' : undefined}
        className={`${cls} relative z-[1] transition-colors ${it.href === value ? '' : ink ? 'hover:bg-[var(--cb-well)]' : 'cb-muted hover:text-[var(--cb-text)]'}`}>{inner(it, false)}</Link>)}
      <motion.span aria-hidden="true" style={{ clipPath: clip, opacity: op }}
        className={`pointer-events-none absolute inset-0 z-[2] flex gap-0.5 p-1 ${ink ? 'bg-[var(--cb-pill)] text-[var(--cb-on-pill)]' : 'bg-[var(--cb-glass-3)]'}`}>
        {items.map((it) => <span key={it.href} className={cls}>{inner(it, true)}</span>)}
      </motion.span>
    </div>
  </nav>;
}

/** Letters ride up out of a per-word mask. */
export function RiseTitle({ text }: { text: string }) {
  const words = text.split(' ');
  let n = 0;
  return <h1 aria-label={text} className="text-[28px] font-semibold leading-[1.04] tracking-[-0.03em] lg:text-[clamp(28px,2.4vw,38px)]">
    {words.map((w, wi) => <span key={`${text}-${wi}`} aria-hidden="true">
      <span className="-mb-[.08em] inline-block overflow-hidden pb-[.08em] align-top">
        {[...w].map((c, ci) => {
          const d = n++ * 0.02;
          return <motion.span key={ci} className="inline-block" initial={{ y: '110%' }} animate={{ y: 0 }} transition={{ duration: 0.8, ease: EXPO, delay: d }}>{c}</motion.span>;
        })}
      </span>
      {wi < words.length - 1 ? ' ' : null}
    </span>)}
  </h1>;
}

/** An odometer: each digit is a rolling strip. */
export function Odometer({ value }: { value: number }) {
  const s = Math.round(value).toLocaleString('en-IN');
  return <span className="inline-flex h-[1.3em] overflow-hidden leading-[1.3]" aria-hidden="true">
    {[...s].map((ch, i) => /\d/.test(ch)
      ? <span key={s.length - i} className="inline-block h-[1.3em] w-[.6em] overflow-hidden text-center">
        <motion.span className="flex flex-col" initial={false} animate={{ y: `${-Number(ch) * 1.3}em` }} transition={{ duration: 0.9, ease: EXPO }}>
          {'0123456789'.split('').map((d) => <span key={d} className="h-[1.3em]">{d}</span>)}
        </motion.span>
      </span>
      : <span key={`s${s.length - i}`}>{ch}</span>)}
  </span>;
}

/** A card landing in reading order: up, a touch of scale, settle. */
export function Land({ i = 0, className = '', children, label, tour }: { i?: number; className?: string; children: ReactNode; label?: string; tour?: string }) {
  return <motion.section aria-label={label} className={className} data-tour={tour}
    initial={{ opacity: 0, y: 26, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.9, ease: EXPO, delay: 0.05 + i * 0.07 }}>
    {children}
  </motion.section>;
}

export function PaneHeader({ title, info, children }: { title: string; info?: string; children?: ReactNode }) {
  return <header className="mb-3.5 flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1">
    <h2 className="flex items-center gap-1.5 text-[15px] font-semibold tracking-[-0.01em]">{title} {info && <InfoDot text={info} />}</h2>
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

export type TileTone = 'sky' | 'mint' | 'lemon' | 'coral';

export function KpiTile({ i, tone, label, tip, value, format, foot, more, children }: {
  i: number; tone: TileTone; label: string; tip: string; value: number; format: (n: number) => string;
  foot: ReactNode; more?: { href: string; label: string }; children: ReactNode;
}) {
  return <motion.article className={`cb-tile cb-${tone} grid min-w-0 gap-3 px-5 pb-4 pt-[18px] max-sm:gap-2 max-sm:p-3.5`}
    initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.6, ease: CALM, delay: 0.27 + i * 0.08 }}
    whileHover={{ y: -3, transition: { duration: 0.45, ease: CALM } }}>
    <h2 className="cb-muted flex items-center gap-1.5 text-[12.5px] font-semibold">{label} <InfoDot text={tip} /></h2>
    <div className="flex items-end justify-between gap-3">
      <div className="grid min-w-0 gap-2">
        <p className="whitespace-nowrap text-[26px] font-semibold leading-[1.1] tracking-[-0.03em] max-sm:text-[22px]"><Count value={value} format={format} duration={1.3} delay={0.45} /></p>
        <div className="cb-faint flex flex-wrap items-center gap-1.5 text-[12.5px]">{foot}</div>
      </div>
      <div className="flex h-11 w-[84px] flex-none items-end justify-end max-sm:hidden" aria-hidden="true">{children}</div>
    </div>
    {more && <Link href={more.href} className="cb-muted inline-flex w-full items-center gap-1.5 border-t border-dashed border-[var(--cb-line-2)] pt-2.5 text-left text-[12.5px] font-semibold underline decoration-[var(--cb-line-2)] underline-offset-[3px] hover:decoration-current max-sm:text-xs">{more.label}</Link>}
  </motion.article>;
}

export function MiniBars({ values, delay }: { values: number[]; delay: number }) {
  const max = Math.max(1, ...values);
  return <span className="flex h-[42px] items-stretch gap-[4px]">
    {values.map((v, i) => <span key={i} className="cb-well relative w-[9px] overflow-hidden rounded-[4px]">
      <motion.span className="absolute inset-0 rounded-[4px]" style={{ background: i === values.length - 1 ? 'var(--cb-primary)' : 'var(--cb-c2)' }}
        initial={{ y: '100%' }} animate={{ y: `${fillY(v * 0.92, max)}%` }} transition={{ duration: 1, ease: EXPO, delay: delay + i * 0.06 }} />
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
    <motion.path d={`${line} L80 40 L4 40 Z`} fill={`url(#${id}g)`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, delay: delay + 0.6 }} />
    <motion.path d={line} fill="none" stroke="var(--cb-c1)" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.3, ease: IN_OUT, delay }} />
    <motion.circle cx={end[0]} cy={end[1]} r={3.2} fill="var(--cb-surface)" stroke="var(--cb-c1)" strokeWidth={2.2} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ duration: 0.5, ease: CALM, delay: delay + 1.15 }} />
  </svg>;
}

export function MiniRing({ share, delay }: { share: number; delay: number }) {
  return <span className="relative h-[46px] w-[46px]">
    <svg viewBox="0 0 44 44" className="h-full w-full -rotate-90">
      <circle cx="22" cy="22" r="17" fill="none" strokeWidth={5} stroke="var(--cb-well)" />
      <motion.circle cx="22" cy="22" r="17" fill="none" strokeWidth={5} stroke="var(--cb-c3)" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: Math.max(0.001, share) }} transition={{ duration: 1.4, ease: IN_OUT, delay }} />
    </svg>
    <b className="absolute inset-0 grid place-items-center text-[11px] font-semibold"><Count value={share * 100} format={(n) => `${Math.round(n)}%`} duration={1.4} delay={delay} /></b>
  </span>;
}

export function Equaliser({ values, delay }: { values: number[]; delay: number }) {
  return <span className="flex h-[42px] items-stretch gap-[3px]">
    {values.map((v, i) => <span key={i} className="cb-well relative w-[5px] overflow-hidden rounded-[3px]">
      <motion.span className="absolute inset-0 rounded-[3px]" style={{ background: i === values.length - 1 ? 'var(--cb-primary)' : 'var(--cb-c2)' }}
        initial={{ y: '100%' }} animate={{ y: `${fillY(v, 1)}%` }} transition={{ duration: 0.9, ease: EXPO, delay: delay + i * 0.04 }} />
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
  const id = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const v = useMotionValue(0);
  const first = useRef(true);
  useEffect(() => {
    if (reduce) { v.set(score); return; }
    const c = animate(v, score, { duration: 1.7, delay: first.current ? 0.45 : 0, ease: IN_OUT });
    first.current = false;
    return () => c.stop();
  }, [score, reduce, v]);
  const len = useTransform(v, (x) => Math.max(0.001, x / 100));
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
      <defs>
        <linearGradient id={`${id}g`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" style={{ stopColor: 'var(--cb-c2)' }} />
          <stop offset=".55" style={{ stopColor: 'var(--cb-c1)' }} />
          <stop offset="1" style={{ stopColor: 'var(--cb-c4)' }} />
        </linearGradient>
      </defs>
      <g>{TICK_LINES.map((t, i) => <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="var(--cb-primary)" strokeWidth={2} strokeLinecap="round" style={{ opacity: i <= lit ? 0.85 : 0.14, transition: 'opacity .25s' }} />)}</g>
      <path d={GAUGE_ARC} fill="none" stroke="var(--cb-well)" strokeWidth={16} strokeLinecap="round" />
      <motion.path d={GAUGE_ARC} fill="none" stroke={`url(#${id}g)`} strokeWidth={16} strokeLinecap="round" style={{ pathLength: len }} />
      <motion.circle r={10} cx={kx} cy={ky} fill="var(--cb-surface)" stroke="var(--cb-primary)" strokeWidth={3} />
      <motion.circle r={4} cx={kx} cy={ky} fill="var(--cb-primary)" />
    </svg>
    <div className="absolute inset-x-0 bottom-0 grid justify-items-center gap-0.5">
      <p className="flex items-center gap-1.5">
        <motion.b className="text-[34px] font-semibold leading-none tracking-[-0.035em]">{txt}</motion.b>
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
  const glide = entered ? { duration: 0.55, ease: EXPO } : { duration: 0.7, ease: EXPO, delay: 1.5 };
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
            <motion.i className="block origin-left border-t border-dashed border-[var(--cb-line-2)]" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 1.1, ease: EXPO, delay: 0.55 + i * 0.06 }} />
            <span className="cb-faint absolute -top-2 left-0 w-9 text-right text-[11px] max-sm:w-8"><Count value={max * (1 - i / 4)} format={axis} duration={0.9} /></span>
          </div>)}
        </div>
        {avg > 0 && <motion.div className="pointer-events-none absolute left-11 right-0 top-0 z-[2] h-0 border-t-[1.5px] border-dashed border-[var(--cb-c4)] max-sm:left-[38px]"
          initial={{ opacity: 0, y: H }} animate={{ opacity: 1, y: H * (1 - avg / max) }} transition={{ duration: 1, ease: EXPO, delay: entered ? 0.15 : 1.3 }} aria-hidden="true">
          <span className="absolute -top-[21px] right-0 rounded-md bg-[var(--cb-sea-soft)] px-[7px] py-px text-[11px] font-semibold text-[var(--cb-sea)]">avg {format(avg)}</span>
        </motion.div>}
        <div ref={colsRef} role="group" aria-label={`${title}, ${yr}. Use the arrow keys to read each month.`}
          className="absolute inset-y-0 left-11 right-0 grid max-sm:left-[38px]" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
          onPointerMove={(e) => { if (e.pointerType === 'mouse') { const i = nearest(e.clientX); if (i !== shown) setShown(i); } }}
          onPointerLeave={(e) => { if (e.pointerType === 'mouse') setShown(pinned); }}
          onClick={(e) => { const i = nearest(e.clientX); setPinned(i); setShown(i); setCapKey((k) => k + 1); }}>
          <motion.div className="pointer-events-none absolute inset-y-0 left-0 z-[1] flex justify-center" style={{ width: `calc(100% / ${n})` }}
            initial={{ x: '0%', opacity: 0 }} animate={{ x: `${shown * 100}%`, opacity: 1 }} transition={{ x: glide, opacity: { duration: 0.3, delay: entered ? 0 : 1.4 } }} aria-hidden="true">
            <span className="relative h-full w-[min(30px,66%)] overflow-hidden rounded-full">
              <motion.span className="cb-lens absolute inset-0 rounded-full" initial={{ y: '100%' }} animate={{ y: `${fillY(v, max)}%` }}
                transition={entered ? { duration: 0.6, ease: EXPO } : { duration: 0.8, ease: EXPO, delay: 1.5 }}>
                <motion.span key={capKey} className="absolute left-1/2 top-[7px] -ml-[5px] h-2.5 w-2.5 rounded-full bg-white shadow-[0_0_0_4px_rgba(255,255,255,.3)]" initial={{ scale: capKey ? 1.8 : 1 }} animate={{ scale: 1 }} transition={{ duration: 0.6, ease: CALM }} />
              </motion.span>
            </span>
          </motion.div>
          {labels.map((m, i) => <button key={m} ref={(el) => { btns.current[i] = el; }} type="button" tabIndex={i === pinned ? 0 : -1}
            aria-label={`${m} ${yr}: ${format(data[i] ?? 0)}${future(i) ? ', not yet' : ''}`}
            onFocus={() => setShown(i)} onBlur={() => setShown(pinned)} onKeyDown={onKey(i)}
            className="relative flex h-full justify-center rounded-[10px] focus-visible:outline-offset-[-2px]">
            <span className="relative h-full w-[min(30px,66%)] overflow-hidden rounded-full">
              <motion.span className={`absolute inset-0 rounded-full ${future(i) ? 'cb-hatch-now' : 'cb-hatch'}`} initial={{ y: '100%' }}
                animate={{ y: `${future(i) ? 96 : fillY(data[i] ?? 0, max)}%` }}
                transition={{ duration: entered ? 0.77 : 1.1, ease: EXPO, delay: (entered ? 0.05 : 0.55) + i * (entered ? 0.03 : 0.045) }} />
            </span>
            <motion.span className={`absolute -bottom-[25px] text-[11px] transition-colors ${i === shown ? 'font-semibold' : 'cb-faint'}`}
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.5 + i * 0.03 }}>{m}</motion.span>
          </button>)}
          <motion.div className="pointer-events-none absolute left-0 top-0 z-[3]" style={{ width: `calc(100% / ${n})` }}
            initial={{ x: '0%', y: tipY, opacity: 0, scale: 0.9 }} animate={{ x: `${shown * 100}%`, y: tipY, opacity: 1, scale: 1 }}
            transition={{ x: glide, y: glide, opacity: { duration: 0.4, delay: entered ? 0 : 1.95 }, scale: { duration: 0.5, ease: CALM, delay: entered ? 0 : 1.95 } }} aria-hidden="true">
            <motion.div className="cb-tip absolute left-1/2 top-0 min-w-[164px] rounded-xl px-3 py-2.5 text-xs" initial={false} animate={{ x: `-${10 + (shown / Math.max(1, n - 1)) * 80}%` }} transition={glide}>
              <p className="mb-[7px] flex items-center justify-between gap-2 font-semibold">
                <span>{labels[shown]} {yr}</span>
                {future(shown) && <em className="rounded-[5px] bg-white/20 px-1.5 py-px text-[11px] not-italic">Not yet</em>}
              </p>
              <dl className="m-0 grid gap-1">
                {rows.map((row) => <div key={row.label} className="flex justify-between gap-[18px]">
                  <dt className="opacity-70">{row.label}</dt><dd className={`m-0 font-semibold ${row.tone === 'up' ? 'is-up' : row.tone === 'down' ? 'is-down' : ''}`}>{row.value}</dd>
                </div>)}
              </dl>
            </motion.div>
          </motion.div>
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
      <div className="cb-faint ml-auto flex items-center gap-1 text-[11px]" aria-hidden="true">
        <span className="mx-[3px]">0</span>
        {[0, 1, 2, 3, 4].map((l) => <i key={l} className={`h-3.5 w-3.5 rounded ${l >= 3 ? 'max-sm:hidden' : ''}`} style={{ background: `var(--cb-heat-${l})` }} />)}
        <span className="mx-[3px]">{max}</span>
      </div>
    </PaneHeader>
    <div className="grid grid-cols-[112px_repeat(7,minmax(0,1fr))] items-center gap-[7px] max-md:grid-cols-[56px_repeat(7,minmax(0,1fr))] max-md:gap-[5px]" role="img"
      aria-label={busiest && busiest.v > 0 ? `Most common: ${rows[busiest.r]} on ${cols[busiest.c]}, ${busiest.v} times.` : empty ?? title} onPointerLeave={() => setHot(null)}>
      <span />
      {cols.map((d) => <span key={d} className="cb-faint text-center text-[11px]">{d}</span>)}
      {data.map((row, r) => <div key={r} className="contents">
        <span className="cb-faint whitespace-nowrap text-[11px]"><span className="max-md:hidden">{rows[r]}</span><span className="md:hidden">{rowsShort[r]}</span></span>
        {row.map((v, c) => <span key={c} className="h-8 max-md:h-[26px]" onPointerEnter={(e) => show(r, c, e.currentTarget)}>
          <motion.i className="block h-full rounded-[10px] max-md:rounded-[7px]"
            style={{ background: `var(--cb-heat-${level(v)})`, boxShadow: hot && hot.r === r && hot.c === c ? '0 0 0 2px var(--cb-surface), 0 0 0 3.5px var(--cb-primary)' : undefined, transition: 'background-color .35s, box-shadow .2s' }}
            initial={{ scale: 0.3, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.7, ease: CALM, delay: 0.6 + (r * 7 + c) * 0.027 }} />
        </span>)}
      </div>)}
    </div>
    {empty && max === 0 && <p className="cb-faint mt-3 text-[12.5px]">{empty}</p>}
    <AnimatePresence>
      {hot && <motion.div className="cb-tip pointer-events-none absolute left-0 top-0 z-[3] grid gap-px whitespace-nowrap rounded-[10px] px-[11px] py-[7px] text-xs"
        initial={{ opacity: 0, scale: 0.94, x: hot.x, y: hot.y - 52 }} animate={{ opacity: 1, scale: 1, x: hot.x, y: hot.y - 52 }} exit={{ opacity: 0, scale: 0.94 }}
        transition={{ x: { duration: 0.35, ease: CALM }, y: { duration: 0.35, ease: CALM }, default: { duration: 0.25, ease: CALM } }}
        style={{ translateX: '-50%' }} aria-hidden="true">
        {(() => { const [a, b] = cell(data[hot.r]?.[hot.c] ?? 0, hot.r, hot.c); return <><b className="font-semibold">{a}</b><span className="opacity-70">{b}</span></>; })()}
      </motion.div>}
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
        <p className="text-[26px] font-semibold leading-[1.1] tracking-[-0.03em]"><Count value={total} format={(n) => Math.round(n).toLocaleString('en-IN')} duration={1.3} delay={0.8} /></p>
        {totalFoot && <p className="cb-faint mt-1.5 flex items-center gap-1.5 text-[12.5px]">{totalFoot}</p>}
        <ul className="m-0 mt-3.5 grid list-none gap-0.5 p-0">
          {parts.map((part, i) => <li key={part.label}>
            <button type="button" aria-pressed={focus === i} aria-label={`${part.label}: ${part.value} (${share(part.value)}%)`}
              onPointerEnter={() => setFocus(i)} onPointerLeave={() => setFocus(-1)} onFocus={() => setFocus(i)} onBlur={() => setFocus(-1)} onClick={() => setFocus((f) => (f === i ? -1 : i))}
              className={`-ml-2 flex w-full items-center gap-[9px] rounded-[9px] px-2 py-1.5 transition-[background-color,opacity] duration-200 hover:bg-[var(--cb-well)] ${focus >= 0 && focus !== i ? 'opacity-40' : ''}`}>
              <i className="h-2.5 w-2.5 flex-none rounded-[3px]" style={{ background: `var(--cb-c${i + 1})`, boxShadow: 'inset 0 0 0 1px var(--cb-line)' }} />
              <span className="cb-muted flex-1 text-left text-[12.5px]">{part.label}</span>
              <b className="text-[12.5px] font-semibold"><Count value={part.value} format={(n) => String(Math.round(n))} duration={1.1} delay={0.8} /></b>
            </button>
          </li>)}
        </ul>
      </div>
      <div className="relative aspect-square w-[168px] max-sm:row-start-1 max-sm:w-40 max-sm:justify-self-center">
        <svg viewBox="0 0 160 160" className="block h-full w-full overflow-visible" role="img" aria-label={`${title}: ${parts.map((x) => `${x.label} ${x.value}`).join(', ')}`}>
          <circle cx="80" cy="80" r="62" fill="none" stroke="var(--cb-well)" strokeWidth={20} />
          {segs.map((s, i) => s.len > 0 && <motion.circle key={i} cx="80" cy="80" r="62" fill="none" strokeWidth={20} stroke={`var(--cb-c${i + 1})`} className="cursor-pointer"
            onPointerEnter={() => setFocus(i)} onPointerLeave={() => setFocus(-1)}
            initial={{ pathLength: 0, rotate: -90 }}
            animate={{ pathLength: Math.max(0.001, s.len - (segs.filter((x) => x.len > 0).length > 1 ? GAP : 0)) / 100, rotate: -90 + (s.start + GAP / 2) * 3.6, opacity: focus < 0 || focus === i ? 1 : 0.32, scale: focus === i ? 1.06 : 1 }}
            transition={{ pathLength: { duration: 1.1, ease: IN_OUT, delay: 0.7 + i * 0.18 }, rotate: { duration: 1.1, ease: IN_OUT, delay: 0.7 + i * 0.18 }, default: { duration: 0.45, ease: CALM } }}
            style={{ originX: '50%', originY: '50%' }} />)}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <b className="text-[26px] font-semibold leading-[1.1] tracking-[-0.03em]"><Count value={p ? share(p.value) : 0} format={(n) => `${Math.round(n)}%`} duration={0.6} /></b>
          <small className="cb-faint text-xs">{p?.label}</small>
        </div>
      </div>
    </div>
  </>;
}

export function Avatar({ name, size = 32, style }: { name: string; size?: number; style?: CSSProperties }) {
  return <span className="cb-av" style={{ width: size, height: size, fontSize: size <= 28 ? 11 : 12, ...style }} aria-hidden="true">{initialsOf(name)}</span>;
}
