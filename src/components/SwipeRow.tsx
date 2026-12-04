'use client';

import { animate, useMotionValue, useTransform, type MotionValue } from 'motion/react';
import * as m from 'motion/react-m';
import { useEffect, useRef, useState, type MutableRefObject, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { VelocityTracker, applyRubberBand, project, springFromResponse } from '../motion/physics';
import { useMotionPreference } from '../motion/use-motion-preference';

export type SwipeAction = { label: string; tone: 'primary' | 'ok' | 'neutral'; onPress: () => void };

/** Visible width of each action at rest. */
const ACTION = 76;
/** Drawn far wider than the rubber band can reach, mostly hidden under the row, and slid out with `x`. */
const ACTION_DRAWN = 480;
const LOCK = 10;
const OPEN = springFromResponse(0.4, 0.9);
const CLOSE = springFromResponse(0.4, 1);

/**
 * A list row that swipes left to reveal up to two actions. Horizontal drags swipe the row; vertical ones stay the page's
 * scroll (direction lock, `touch-action: pan-y`, capture only after the lock). Past its open width the actions stretch
 * with the rubber band, but a long swipe never runs one by itself.
 *
 * `openRow` is shared by the rows of one list so opening a row, or touching another, closes the one already open.
 */
export default function SwipeRow({ actions, children, openRow }: {
  actions: SwipeAction[];
  children: ReactNode;
  openRow: MutableRefObject<(() => void) | null>;
}) {
  const { spring } = useMotionPreference();
  const x = useMotionValue(0);
  const open = -ACTION * actions.length;
  // Where the row was last sent. Decisions read this, never `x`, which sits a fraction of a pixel off 0 long after it looks shut.
  const restingAt = useRef(0);
  const gesture = useRef({ id: -1, startX: 0, startY: 0, lockX: 0, origin: 0, locked: false, width: 1 });
  const tracker = useRef(new VelocityTracker());
  const justDragged = useRef(false);
  const size = useTransform(x, (value) => Math.max(0, -value / Math.max(1, actions.length)));

  const latestSpring = useRef(spring);
  latestSpring.current = spring;
  // Stable across renders, so the list can tell which row's `close` it holds.
  const [{ close, settle }] = useState(() => {
    const settleRow = (target: number, velocity: number) => {
      restingAt.current = target;
      if (target === 0 && openRow.current === closeRow) openRow.current = null;
      if (target !== 0) {
        if (openRow.current && openRow.current !== closeRow) openRow.current();
        openRow.current = closeRow;
      }
      animate(x, target, { ...latestSpring.current(target === 0 ? CLOSE : OPEN), velocity });
    };
    const closeRow = () => settleRow(0, 0);
    return { close: closeRow, settle: settleRow };
  });

  useEffect(() => () => { x.stop(); if (openRow.current === close) openRow.current = null; }, [close, openRow, x]);

  const reset = () => { gesture.current.id = -1; gesture.current.locked = false; };

  const end = (event: ReactPointerEvent<HTMLLIElement>, released: boolean) => {
    const g = gesture.current;
    if (event.pointerId !== g.id) return;
    const wasLocked = g.locked;
    reset();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!wasLocked) return;
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 0);
    const velocity = released ? tracker.current.get().x : 0;
    const landing = x.get() + project(velocity);
    settle(landing < open / 2 ? open : 0, velocity);
  };

  if (actions.length === 0) return <li>{children}</li>;

  return <li className="swipe-row"
    onPointerDown={(event) => {
      if (event.button !== 0 || event.ctrlKey) return;
      if (gesture.current.locked && event.currentTarget.hasPointerCapture(gesture.current.id)) return;
      // Touching another row closes the open one, like any list.
      if (openRow.current && openRow.current !== close) openRow.current();
      Object.assign(gesture.current, { id: event.pointerId, startX: event.clientX, startY: event.clientY, locked: false, width: event.currentTarget.offsetWidth });
      tracker.current.reset();
      tracker.current.add(event.clientX, event.clientY);
    }}
    onPointerMove={(event) => {
      const g = gesture.current;
      if (event.pointerId !== g.id) return;
      tracker.current.add(event.clientX, event.clientY);
      if (!g.locked) {
        const dx = event.clientX - g.startX;
        const dy = event.clientY - g.startY;
        if (Math.hypot(dx, dy) < LOCK) return;
        // Two outcomes, so a plain comparison: vertical belongs to the page.
        if (Math.abs(dx) <= Math.abs(dy)) { reset(); return; }
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { reset(); return; }
        x.stop();
        g.locked = true;
        g.lockX = event.clientX;
        g.origin = x.get();
      }
      // Right of closed leads nowhere and an open row can only close: both rubber band at 0.
      x.set(applyRubberBand(g.origin + event.clientX - g.lockX, open, 0, g.width));
    }}
    onPointerUp={(event) => end(event, true)}
    onPointerCancel={(event) => end(event, false)}
    onLostPointerCapture={(event) => { if (event.target === event.currentTarget) end(event, false); }}
    onClickCapture={(event) => {
      if ((event.target as Element).closest('.swipe-action')) return;
      // A drag isn't a tap, and a tap on an open row only closes it.
      if (justDragged.current || restingAt.current !== 0) { event.preventDefault(); event.stopPropagation(); if (!justDragged.current) close(); }
    }}>
    {actions.map((action, slot) => <ActionButton key={action.label} action={action} slot={slot} count={actions.length} size={size}
      onPress={() => { close(); action.onPress(); }} />)}
    <m.div className="swipe-row-face" style={{ x }}>{children}</m.div>
  </li>;
}

function ActionButton({ action, slot, count, size, onPress }: { action: SwipeAction; slot: number; count: number; size: MotionValue<number>; onPress: () => void }) {
  // Each action shows an equal share of the gap; the one nearest the edge stacks on top so the other tucks behind it.
  const x = useTransform(size, (s) => -(slot + 1) * s);
  // These repeat actions available in the row's details, so they stay out of the tab order and the accessibility tree.
  return <m.button type="button" className={`swipe-action ${action.tone}`} tabIndex={-1} aria-hidden="true"
    style={{ x, width: ACTION_DRAWN, zIndex: count - slot }}
    onPointerDown={(event) => event.stopPropagation()} onClick={onPress}>
    <span>{action.label}</span>
  </m.button>;
}
