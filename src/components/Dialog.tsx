'use client';

import { animate, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import * as m from 'motion/react-m';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { FADE, VelocityTracker, clamp, noBounce, project, rubberBand, springFromResponse } from '../motion/physics';

/** Phone dialogs are bottom sheets; keep in step with the `max-width: 599px` sheet rules in styles.css. */
const SHEET_QUERY = '(max-width: 599px)';
/** The sheet extends this far below the screen (`--sheet-overhang`), so pulling it up never shows a gap underneath. */
const OVERHANG = 64;
/** Movement before a press on the handle counts as a drag, so taps on its buttons still go through. */
const LOCK = 10;
const SHEET = springFromResponse(0.4, 0.9);

type Gesture = { id: number | null; startX: number; startY: number; origin: number; locked: boolean };
const idle: Gesture = { id: null, startX: 0, startY: 0, origin: 0, locked: false };

/**
 * Native top-layer dialog: focus containment, inert background, Escape and scroll lock.
 * On phones it is a bottom sheet that springs in, drags down to dismiss from its handle or first heading, carries a
 * flick's speed, and can be caught mid-flight.
 */
export default function Dialog({ children, label, onClose, className = '', dismissible = true }: {
  children: ReactNode;
  label: string;
  onClose: () => void;
  className?: string;
  dismissible?: boolean;
}) {
  const element = useRef<HTMLDialogElement>(null);
  const [sheet] = useState(() => typeof window !== 'undefined' && !className.split(' ').includes('camera-dialog') && window.matchMedia(SHEET_QUERY).matches);
  const reduceMotion = useReducedMotion() ?? false;
  const spring = reduceMotion ? noBounce(SHEET) : SHEET;

  // Distance the visible part of the sheet has moved down from rest; it starts off-screen.
  const y = useMotionValue(sheet && !reduceMotion ? (typeof window === 'undefined' ? 0 : window.innerHeight) : 0);
  const opacity = useMotionValue(sheet && reduceMotion ? 0 : 1);
  const visible = useRef(typeof window === 'undefined' ? 1 : window.innerHeight);
  // The backdrop follows the sheet, so it lightens as the sheet is dragged away.
  const dim = useTransform(() => Math.min(opacity.get(), 1 - clamp(y.get() / visible.current, 0, 1)));

  // Decisions read where the sheet is heading, never the animated value: it looks settled long before it is.
  const heading = useRef<'open' | 'closed'>('open');
  const closed = useRef(false);
  const stopWatching = useRef<(() => void) | null>(null);
  const gesture = useRef<Gesture>(idle);
  const tracker = useRef(new VelocityTracker());
  const justDragged = useRef(false);
  const latest = useRef({ onClose, dismissible });
  latest.current = { onClose, dismissible };

  const measure = () => {
    const dialog = element.current;
    if (dialog) visible.current = Math.max(1, dialog.offsetHeight - OVERHANG);
  };

  const finish = () => {
    stopWatching.current?.();
    stopWatching.current = null;
    if (closed.current || heading.current !== 'closed') return;
    closed.current = true;
    latest.current.onClose();
  };

  const settle = (to: 'open' | 'closed', velocity = 0) => {
    heading.current = to;
    stopWatching.current?.();
    stopWatching.current = null;
    if (to === 'open') {
      animate(y, 0, { ...spring, velocity });
      if (opacity.get() < 1) animate(opacity, 1, FADE);
      return;
    }
    if (reduceMotion) {
      // Fade out from wherever the drag left it.
      animate(opacity, 0, { ...FADE, onComplete: finish });
      return;
    }
    // Hand back to the page as soon as the sheet is off-screen, not when the spring's tail finally rests.
    stopWatching.current = y.on('change', (value) => { if (value >= visible.current - 1) finish(); });
    animate(y, visible.current + OVERHANG, { ...spring, velocity, onComplete: finish });
  };

  const dismiss = () => {
    if (!latest.current.dismissible) return;
    if (sheet) settle('closed');
    else latest.current.onClose();
  };

  useEffect(() => {
    const dialog = element.current!;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    if (sheet) {
      measure();
      if (reduceMotion) animate(opacity, 1, FADE);
      else { y.jump(visible.current); animate(y, 0, spring); }
    }
    return () => {
      stopWatching.current?.();
      y.stop();
      opacity.stop();
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
    // Opening runs once per mount; later prop changes are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const endGesture = (event: ReactPointerEvent<HTMLDialogElement>, released: boolean) => {
    const current = gesture.current;
    if (event.pointerId !== current.id) return;
    gesture.current = idle;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!current.locked) return;
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 0);
    // Only a real release throws the sheet; a cancelled touch settles in place.
    const velocity = released ? tracker.current.get().y : 0;
    const landing = y.get() + project(velocity);
    settle(latest.current.dismissible && landing > visible.current / 2 ? 'closed' : 'open', velocity);
  };

  const drag = sheet ? {
    onPointerDown: (event: ReactPointerEvent<HTMLDialogElement>) => {
      if (event.button !== 0 || event.ctrlKey) return;
      // A recorded pointer that never captured ended without telling us; replace it rather than refusing every drag.
      if (gesture.current.id !== null && gesture.current.locked) return;
      // The handle and first heading are the grab areas: they're the parts styled `touch-action: none`.
      const handle = (event.target as Element).closest('.sheet-grip, .section-heading');
      if (!handle || getComputedStyle(handle).touchAction !== 'none') return;
      gesture.current = { ...idle, id: event.pointerId, startX: event.clientX, startY: event.clientY };
      tracker.current.reset();
      tracker.current.add(event.clientX, event.clientY);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDialogElement>) => {
      const current = gesture.current;
      if (event.pointerId !== current.id) return;
      tracker.current.add(event.clientX, event.clientY);
      if (!current.locked) {
        const dx = event.clientX - current.startX;
        const dy = event.clientY - current.startY;
        if (Math.hypot(dx, dy) < LOCK) return;
        // Sideways belongs to whatever is underneath, such as a row of chips.
        if (Math.abs(dy) < Math.abs(dx)) { gesture.current = idle; return; }
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { gesture.current = idle; return; }
        // Catch it mid-flight: stop exactly where it is and continue from there.
        y.stop();
        opacity.stop();
        stopWatching.current?.();
        stopWatching.current = null;
        heading.current = 'open';
        if (opacity.get() < 1) animate(opacity, 1, FADE);
        measure();
        gesture.current = { ...current, locked: true, startY: event.clientY, origin: y.get() };
      }
      const pull = gesture.current.origin + event.clientY - gesture.current.startY;
      // Up leads nowhere and down is blocked while busy: both resist instead of freezing.
      if (pull < 0) y.set(-rubberBand(-pull, OVERHANG));
      else y.set(latest.current.dismissible ? pull : rubberBand(pull, visible.current));
    },
    onPointerUp: (event: ReactPointerEvent<HTMLDialogElement>) => endGesture(event, true),
    onPointerCancel: (event: ReactPointerEvent<HTMLDialogElement>) => endGesture(event, false),
    onLostPointerCapture: (event: ReactPointerEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) endGesture(event, false); },
  } : {};

  return <m.dialog ref={element} className={`dialog ${className}`} aria-label={label} data-sheet={sheet ? '' : undefined}
    style={sheet ? { y, opacity, '--sheet-dim': dim } as never : undefined}
    {...drag}
    onCancel={(event) => { event.preventDefault(); dismiss(); }}
    onClickCapture={(event) => { if (justDragged.current) { event.preventDefault(); event.stopPropagation(); } }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss();
    }}>
    {sheet && <div className="sheet-grip" aria-hidden="true" />}
    {children}
  </m.dialog>;
}
