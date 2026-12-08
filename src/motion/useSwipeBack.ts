'use client';

import { animate, useMotionValue } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { lift } from './lift';
import { VelocityTracker, project, springFromResponse } from './physics';

/** Swipes start this close to the left edge, so rows and links elsewhere keep their taps. */
const EDGE = 24;
const LOCK = 10;
/** Navigation never overshoots. */
const NAV = springFromResponse(0.35, 1);

type Phase = 'idle' | 'pending' | 'dragging';

/**
 * Edge swipe to go back on screens with a back control. The main column follows the finger (pinned at the left edge),
 * carries the release speed, and goes back when the flick would land past half the screen.
 * It moves the column with the CSS `translate` property so it composes with pull to refresh's `transform`, on its own
 * GPU layer while it moves (see lift.ts) so the page is not repainted every frame.
 */
export function useSwipeBack(href: string | undefined) {
  const router = useRouter();
  const x = useMotionValue(0);
  const goingBack = useRef(false);
  const state = useRef({ phase: 'idle' as Phase, id: -1, startX: 0, startY: 0, lockX: 0, origin: 0, width: 1 });
  const tracker = useRef(new VelocityTracker());

  useLayoutEffect(() => {
    const main = document.getElementById('main-content');
    if (!main || !href) return;
    const stop = x.on('change', (value) => {
      main.style.translate = value > 0.5 ? `${value}px 0` : '';
      if (value <= 0.5 && state.current.phase !== 'dragging') lift(main, 'swipe-back', false);
    });
    // Runs as the next screen replaces this one, before paint, so the outgoing column never flashes back.
    return () => { stop(); x.stop(); main.style.translate = ''; lift(main, 'swipe-back', false); };
  }, [href, x]);

  useEffect(() => {
    const main = document.getElementById('main-content');
    if (!main || !href) return;
    const s = state.current;
    const reset = () => { s.phase = 'idle'; s.id = -1; };

    const goBack = (velocity: number) => {
      goingBack.current = true;
      const leave = () => {
        if (!goingBack.current) return; // a late callback after the person took over
        goingBack.current = false;
        router.push(href);
      };
      // Hand over as soon as the column has left the screen, not when the spring's tail rests.
      const stopWatching = x.on('change', (value) => { if (value >= s.width - 1) { stopWatching(); leave(); } });
      animate(x, s.width, { ...NAV, velocity, onComplete: () => { stopWatching(); leave(); } });
    };

    const settle = (velocity: number) => {
      if (x.get() + project(velocity) > s.width / 2) goBack(velocity);
      else { goingBack.current = false; animate(x, 0, { ...NAV, velocity, onComplete: () => { if (s.phase !== 'dragging') lift(main, 'swipe-back', false); } }); }
    };

    const startDrag = (event: PointerEvent) => {
      try { main.setPointerCapture(event.pointerId); } catch { reset(); settle(0); return false; }
      x.stop();
      goingBack.current = false;
      lift(main, 'swipe-back', true);
      s.phase = 'dragging';
      s.origin = x.get();
      s.lockX = event.clientX;
      router.prefetch(href);
      return true;
    };

    const down = (event: PointerEvent) => {
      if (event.button !== 0 || event.ctrlKey || document.querySelector('dialog[open]') || (event.target as Element).closest?.('.tabbar')) return;
      // A recorded gesture that lost its capture ended without telling us: start over rather than refuse.
      if (s.phase === 'dragging' && main.hasPointerCapture(s.id)) return;
      reset();
      s.width = window.innerWidth;
      s.id = event.pointerId;
      s.startX = event.clientX;
      s.startY = event.clientY;
      tracker.current.reset();
      tracker.current.add(event.clientX, event.clientY);
      const offset = x.get();
      // Catch the column mid-slide when the press lands on it; a press left of it is on the empty space underneath.
      if (offset > 0.5 && event.clientX >= offset) { if (startDrag(event)) s.lockX = event.clientX; return; }
      if (event.clientX <= EDGE) s.phase = 'pending';
      else reset();
    };

    const move = (event: PointerEvent) => {
      if (event.pointerId !== s.id || s.phase === 'idle') return;
      tracker.current.add(event.clientX, event.clientY);
      if (s.phase === 'pending') {
        const dx = event.clientX - s.startX;
        const dy = event.clientY - s.startY;
        if (Math.hypot(dx, dy) < LOCK) return;
        if (dx <= 0 || Math.abs(dx) <= Math.abs(dy)) { reset(); return; }
        if (!startDrag(event)) return;
      }
      // Pinned to the left edge: hard stop at 0 instead of rubber banding into a gap.
      x.set(Math.max(0, s.origin + event.clientX - s.lockX));
    };

    const end = (event: PointerEvent, released: boolean) => {
      if (event.pointerId !== s.id) return;
      const wasDragging = s.phase === 'dragging';
      reset();
      if (main.hasPointerCapture(event.pointerId)) main.releasePointerCapture(event.pointerId);
      if (wasDragging) settle(released ? tracker.current.get().x : 0);
    };
    const up = (event: PointerEvent) => end(event, true);
    const cancel = (event: PointerEvent) => end(event, false);
    const lost = (event: PointerEvent) => { if (event.target === main) end(event, false); };
    const swallowClick = (event: MouseEvent) => { if (x.get() > 0.5) { event.preventDefault(); event.stopPropagation(); } };

    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', cancel, true);
    main.addEventListener('lostpointercapture', lost);
    main.addEventListener('click', swallowClick, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', cancel, true);
      main.removeEventListener('lostpointercapture', lost);
      main.removeEventListener('click', swallowClick, true);
      reset();
    };
  }, [href, router, x]);
}
