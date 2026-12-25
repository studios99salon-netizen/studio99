'use client';

import { useMotionValue, useSpring, useTransform } from 'motion/react';
import * as m from 'motion/react-m';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { clamp } from '../../motion/physics';
import { useMotionPreference } from '../../motion/use-motion-preference';
import Icon, { type IconName } from '../Icon';

// Adapted from OpenSourceUI's Slide to Confirm button (https://opensourceui.in): the liquid knob and its spring values.
const PAD = 5;
const KNOB = 54;
const CONFIRM_AT = 0.86;
const NUDGE = 4;
const LEAD = { stiffness: 680, damping: 42, mass: 0.45 };
const TRAIL = { stiffness: 260, damping: 25, mass: 0.88 };
const TRAIL_FAR = { stiffness: 175, damping: 22, mass: 1.05 };

/**
 * Slide the knob across to run an action. A tap, Enter or a screen reader's activate runs it too: the knob crosses by
 * itself. It stays at the far end while `engaged` is true and slides home when that ends, however it ended.
 */
export default function SlideToConfirm({ label, icon, engaged, onConfirm }: {
  label: string;
  icon: IconName;
  engaged: boolean;
  onConfirm: () => void;
}) {
  const goo = `goo-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const { reduceMotion } = useMotionPreference();
  const track = useRef<HTMLDivElement>(null);
  const max = useRef(1);
  const drag = useRef({ id: -1, startX: 0, origin: 0, moved: false });
  const [holding, setHolding] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const raw = useMotionValue(0);
  const spring = useSpring(raw, LEAD);
  const lead = reduceMotion ? raw : spring;
  const near = useSpring(raw, TRAIL);
  const far = useSpring(raw, TRAIL_FAR);
  const wash = useTransform(lead, (x) => `inset(0 calc(100% - ${x + PAD * 2 + KNOB}px) 0 0 round 99px)`);
  const labelOpacity = useTransform(lead, (x) => clamp(1 - (x / max.current) * 1.5, 0, 1));

  useLayoutEffect(() => {
    const node = track.current!;
    const measure = () => { max.current = Math.max(1, node.clientWidth - KNOB - PAD * 2); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // The action ended (saved, cancelled or refused before it began): send the knob home.
  useEffect(() => {
    if (!confirmed || engaged) return;
    const timer = window.setTimeout(() => { setConfirmed(false); raw.set(0); }, 420);
    return () => window.clearTimeout(timer);
  }, [confirmed, engaged, raw]);

  const pending = useRef(0);
  useEffect(() => () => window.clearTimeout(pending.current), []);
  const commit = useCallback(() => {
    setConfirmed(true);
    // Let the knob be seen arriving before the camera covers it.
    const distance = max.current - raw.get();
    raw.set(max.current);
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(onConfirm, reduceMotion ? 0 : 120 + (distance / max.current) * 160);
  }, [onConfirm, raw, reduceMotion]);

  const release = (event: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    if (event.pointerId !== drag.current.id) return;
    drag.current.id = -1;
    setHolding(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    // A tap goes on to `click`, which commits; a drag decides here.
    if (!cancelled && drag.current.moved && raw.get() >= max.current * CONFIRM_AT) { commit(); return; }
    raw.set(0);
    if (cancelled) drag.current.moved = false;
  };

  return <div ref={track} className="slide" data-holding={holding || undefined} data-confirmed={confirmed || undefined}>
    <m.span className="slide-label" aria-hidden="true" style={{ opacity: labelOpacity }}><span>{label}</span></m.span>
    {/* The same words in white, cut to the blue, so each letter changes colour as the blue reaches it. */}
    <m.span className="slide-wash" aria-hidden="true" style={{ clipPath: wash }}><m.span className="slide-label" style={{ opacity: labelOpacity }}><span>{label}</span></m.span></m.span>
    {!reduceMotion && <span className="slide-goo" aria-hidden="true" style={{ filter: holding || confirmed ? `url(#${goo})` : undefined }}>
      <m.i style={{ x: far, width: 32, height: 32, top: PAD + 11, left: PAD + 11 }} />
      <m.i style={{ x: near, width: 42, height: 42, top: PAD + 6, left: PAD + 6 }} />
      <m.i style={{ x: lead, width: KNOB, height: KNOB, top: PAD, left: PAD }} />
    </span>}
    <m.button type="button" className="slide-knob" aria-label={label} aria-disabled={confirmed || undefined} style={{ x: lead, width: KNOB, height: KNOB, top: PAD, left: PAD }}
      onPointerDown={(event) => {
        if (event.button !== 0 || confirmed) return;
        drag.current = { id: event.pointerId, startX: event.clientX, origin: raw.get(), moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
        setHolding(true);
        if (!reduceMotion) raw.set(NUDGE);
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        if (event.pointerId !== d.id) return;
        const delta = event.clientX - d.startX;
        if (Math.abs(delta) > 6) d.moved = true;
        if (d.moved) raw.set(clamp(d.origin + delta, 0, max.current));
      }}
      onPointerUp={(event) => release(event, false)}
      onPointerCancel={(event) => release(event, true)}
      onClick={() => { if (!drag.current.moved && !confirmed) commit(); drag.current.moved = false; }}>
      <Icon name={confirmed ? 'check' : icon} size={22} />
    </m.button>
    <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}><filter id={goo} x="-10%" y="-30%" width="120%" height="160%" colorInterpolationFilters="sRGB">
      <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
      <feColorMatrix in="blur" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10" />
    </filter></svg>
  </div>;
}
