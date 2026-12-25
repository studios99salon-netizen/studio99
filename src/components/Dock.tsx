'use client';

import { animate, useMotionValue, useMotionValueEvent } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { DECELERATION, VelocityTracker, applyRubberBand, clamp, nearest, project, springFromResponse } from '../motion/physics';
import { useMotionPreference } from '../motion/use-motion-preference';
import Icon, { type IconName } from './Icon';

export interface DockItem {
  label: string;
  icon: IconName;
  /** Where it goes. Without one it is a button that calls `onPress`. */
  href?: string;
  onPress?: () => void;
  /** Said instead of the label, for example with a count. */
  announce?: string;
  dot?: boolean;
}

const DISC = springFromResponse(0.36, 0.78);
const LOCK = 10;
/** The furthest the disc can be pulled past the first or last item. */
const OVERSCRUB = 14;

/**
 * Five touching white circles with one black disc that travels between them. Tap an item, or slide along the dock: the
 * disc follows the finger and letting go opens the item it lands on.
 */
export default function Dock({ items, active, current, onPick }: {
  items: DockItem[];
  /** The item under the disc, or -1. */
  active: number;
  /** The item whose page is open, for `aria-current`. */
  current: number;
  onPick: (index: number) => void;
}) {
  const router = useRouter();
  const { reduceMotion, spring } = useMotionPreference();
  const nav = useRef<HTMLElement>(null);
  const disc = useRef<HTMLSpanElement>(null);
  const slots = useRef<number[]>([]);
  const x = useMotionValue(0);

  // Written straight to the element: a motion-value style binding drops the first placement in the Android WebView,
  // which lands before the binding subscribes. Speed stretches the disc along its path like a drop of liquid.
  const paint = () => {
    if (!disc.current) return;
    const stretch = reduceMotion ? 0 : clamp(Math.abs(x.getVelocity()) / 5200, 0, 0.26);
    disc.current.style.transform = `translate3d(${x.get()}px, 0, 0) scale(${1 + stretch}, ${1 - stretch * 0.6})`;
  };
  useMotionValueEvent(x, 'change', paint);

  const measure = () => {
    slots.current = [...(nav.current?.querySelectorAll<HTMLElement>('.dock-item') ?? [])].map((item) => item.offsetLeft);
  };
  const heading = useRef(-2);
  const sendTo = (index: number, velocity = 0) => {
    heading.current = index;
    if (slots.current[index] === undefined) return;
    animate(x, slots.current[index], { ...spring(DISC), velocity, onComplete: paint });
  };
  const place = () => {
    measure();
    if (slots.current[heading.current] !== undefined) x.jump(slots.current[heading.current]);
    paint();
  };

  useLayoutEffect(() => {
    heading.current = active;
    place();
    // Placed once before paint; later changes animate below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (active >= 0 && heading.current !== active && scrub.current.phase !== 'scrubbing') sendTo(active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  useEffect(() => {
    const element = nav.current;
    const surface = element?.parentElement;
    if (!element || !surface || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      surface.style.setProperty('--dock-height', `${element.offsetHeight}px`);
      if (scrub.current.phase !== 'scrubbing') place();
    });
    observer.observe(element);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scrub = useRef({ phase: 'idle' as 'idle' | 'pending' | 'scrubbing', id: -1, startX: 0, startY: 0, lockX: 0, origin: 0 });
  const tracker = useRef(new VelocityTracker());
  const justScrubbed = useRef(false);
  // Written to the DOM, not state: this changes many times a second.
  const show = (index: number) => {
    nav.current?.querySelectorAll<HTMLElement>('.dock-item').forEach((item, i) => item.toggleAttribute('data-under', i === index));
  };

  const pick = (index: number) => {
    const item = items[index];
    onPick(index);
    if (item.href) { if (index !== current) router.push(item.href); } else item.onPress?.();
  };

  const end = (event: ReactPointerEvent<HTMLElement>, released: boolean) => {
    const s = scrub.current;
    if (event.pointerId !== s.id) return;
    const wasScrubbing = s.phase === 'scrubbing';
    s.phase = 'idle';
    s.id = -1;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!wasScrubbing) return;
    nav.current?.removeAttribute('data-scrub');
    show(-1);
    justScrubbed.current = true;
    window.setTimeout(() => { justScrubbed.current = false; }, 0);
    // A cancelled touch goes back to where it was; a release lands where the slide was heading.
    if (!released) { sendTo(active); return; }
    const velocity = tracker.current.get().x;
    const index = slots.current.indexOf(nearest(x.get() + project(velocity, DECELERATION.fast), slots.current));
    sendTo(index, velocity);
    if (index !== active) pick(index);
  };

  return <nav ref={nav} className="tabbar" aria-label="Main navigation" data-active={active}
    onPointerDown={(event) => {
      if (event.button !== 0 || event.ctrlKey || scrub.current.phase === 'scrubbing') return;
      Object.assign(scrub.current, { phase: 'pending', id: event.pointerId, startX: event.clientX, startY: event.clientY });
      tracker.current.reset();
      tracker.current.add(event.clientX, event.clientY);
    }}
    onPointerMove={(event) => {
      const s = scrub.current;
      if (event.pointerId !== s.id || s.phase === 'idle') return;
      tracker.current.add(event.clientX, event.clientY);
      if (s.phase === 'pending') {
        const dx = event.clientX - s.startX, dy = event.clientY - s.startY;
        if (Math.hypot(dx, dy) < LOCK) return;
        if (Math.abs(dx) <= Math.abs(dy)) { s.phase = 'idle'; s.id = -1; return; }
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { s.phase = 'idle'; s.id = -1; return; }
        measure();
        x.stop();
        Object.assign(s, { phase: 'scrubbing', lockX: event.clientX, origin: x.get() });
        nav.current?.setAttribute('data-scrub', '');
      }
      x.set(applyRubberBand(s.origin + event.clientX - s.lockX, slots.current[0], slots.current[slots.current.length - 1], OVERSCRUB));
      show(slots.current.indexOf(nearest(x.get(), slots.current)));
    }}
    onPointerUp={(event) => end(event, true)}
    onPointerCancel={(event) => end(event, false)}
    onLostPointerCapture={(event) => { if (event.target === event.currentTarget) end(event, false); }}
    onClickCapture={(event: ReactMouseEvent) => { if (justScrubbed.current) { event.preventDefault(); event.stopPropagation(); } }}>
    <span className="dock-plate" aria-hidden="true">{items.map((item) => <i key={item.label} />)}</span>
    <span ref={disc} className="dock-disc" aria-hidden="true" />
    {items.map((item, index) => {
      const inner = <><Icon name={item.icon} size={24} />{item.dot && <i className="dock-dot" aria-hidden="true" />}</>;
      const shared = { className: 'dock-item', 'aria-label': item.announce ?? item.label, title: item.label, 'data-on': index === active || undefined, draggable: false };
      return item.href
        ? <Link key={item.label} href={item.href} {...shared} aria-current={index === current ? 'page' : undefined} onClick={(event) => {
          if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onPick(index);
        }}>{inner}</Link>
        : <button key={item.label} type="button" {...shared} aria-haspopup="dialog" onClick={() => pick(index)}>{inner}</button>;
    })}
  </nav>;
}
