'use client';

import { animate, useMotionValue } from 'motion/react';
import { useEffect, useRef } from 'react';
import { useSWRConfig } from 'swr';
import { lift } from '../motion/lift';
import { VelocityTracker, clamp, rubberBand, rubberBandInverse, springFromResponse } from '../motion/physics';
import { useMotionPreference } from '../motion/use-motion-preference';

const LOCK = 10;
/** Pull past this to refresh. */
const THRESHOLD = 56;
/** While loading, the column rests a little short of the threshold so the loader stays in view. */
const LOADING_REST = 48;
/** Nothing shows for the first few px of a pull. */
const QUIET = 8;
const SETTLE = springFromResponse(0.4, 1);
const RING = 2 * Math.PI * 9;

/**
 * Pull down at the top of a screen to reload its data. The column rubber bands down, the ring fills with the pull, and
 * a release past the threshold revalidates every SWR key on screen.
 *
 * It uses touch events: the column scrolls natively, and only a non-passive `touchmove` can stop the browser's own
 * overscroll once the pull is ours. (Measured: that listener delays the start of a scroll by about one main-thread
 * task when the page is busy. A passive listener needs `overscroll-behavior-y: none` on the root instead, which made
 * scrolling far slower in testing, so it stays.) It moves the column with `transform`, so it composes with swipe
 * back's `translate`, on its own GPU layer while it moves (see lift.ts).
 */
export default function PullToRefresh() {
  const { mutate } = useSWRConfig();
  const { spring } = useMotionPreference();
  const y = useMotionValue(0);
  const loader = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  const loading = useRef(false);
  const latest = useRef({ mutate, spring });
  latest.current = { mutate, spring };

  useEffect(() => {
    const main = document.getElementById('main-content');
    const badge = loader.current;
    const arc = ring.current;
    if (!main || !badge || !arc) return;

    const g = { id: -1 as number, startX: 0, startY: 0, lockY: 0, locked: false, height: 1 };
    // Per-frame writes go straight to the DOM; nothing here touches React state.
    const stopDrawing = y.on('change', (value) => {
      main.style.transform = value > 0.5 ? `translate3d(0, ${value}px, 0)` : '';
      if (value <= 0.5 && !g.locked && !loading.current) lift(main, 'pull', false);
      const progress = clamp((value - QUIET) / (THRESHOLD - QUIET), 0, 1);
      badge.style.opacity = String(loading.current ? 1 : progress);
      badge.style.transform = `translate3d(-50%, ${Math.min(value, THRESHOLD) - 44}px, 0) rotate(${progress * 270}deg)`;
      // The ring erases back to 0 as the column returns, rather than vanishing.
      arc.style.strokeDashoffset = String(RING * (1 - (loading.current ? 0.75 : progress * 0.9)));
    });

    const tracker = new VelocityTracker();
    const reset = () => { g.id = -1; g.locked = false; };

    const refresh = async () => {
      loading.current = true;
      badge.dataset.loading = '';
      animate(y, LOADING_REST, latest.current.spring(SETTLE));
      const started = performance.now();
      try { await latest.current.mutate(() => true); } catch { /* each screen shows its own error state */ }
      // Long enough to read as a refresh even when the answer is instant.
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 450 - (performance.now() - started))));
      loading.current = false;
      delete badge.dataset.loading;
      // Finished mid-pull: leave it, the release sends it home.
      if (!g.locked) animate(y, 0, latest.current.spring(SETTLE));
    };

    const start = (event: TouchEvent) => {
      if (event.touches.length !== 1) { reset(); return; }
      const touch = event.touches[0];
      if (window.scrollY > 0 || document.querySelector('dialog[open]') || (event.target as Element).closest('.tabbar')) return;
      g.id = touch.identifier;
      g.startX = touch.clientX;
      g.startY = touch.clientY;
      g.locked = false;
      g.height = window.innerHeight;
      tracker.reset();
      tracker.add(touch.clientX, touch.clientY);
    };

    const move = (event: TouchEvent) => {
      const touch = [...event.changedTouches].find((t) => t.identifier === g.id);
      if (!touch) return;
      tracker.add(touch.clientX, touch.clientY);
      if (!g.locked) {
        const dx = touch.clientX - g.startX;
        const dy = touch.clientY - g.startY;
        if (Math.hypot(dx, dy) < LOCK) return;
        // Only a downward pull at the very top is ours; anything else is ordinary scrolling.
        if (dy <= 0 || Math.abs(dx) >= dy || window.scrollY > 0) { reset(); return; }
        g.locked = true;
        lift(main, 'pull', true);
        y.stop();
        // Continue from where the column is (it may be resting at the loading inset) without a jump.
        const shown = y.get();
        g.lockY = touch.clientY - (shown > 0 ? rubberBandInverse(shown, g.height) : 0);
      }
      event.preventDefault();
      const pull = Math.max(0, touch.clientY - g.lockY);
      y.set(rubberBand(pull, g.height));
    };

    const end = (event: TouchEvent) => {
      if (![...event.changedTouches].some((t) => t.identifier === g.id)) return;
      const wasLocked = g.locked;
      reset();
      if (!wasLocked) return;
      const velocity = event.type === 'touchend' ? tracker.get().y : 0;
      if (!loading.current && y.get() >= THRESHOLD) void refresh();
      else if (!loading.current && y.get() <= 0.5) { y.set(0); lift(main, 'pull', false); }
      else animate(y, loading.current ? LOADING_REST : 0, { ...latest.current.spring(SETTLE), velocity: loading.current ? 0 : velocity });
    };

    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', end);
    return () => {
      stopDrawing();
      y.stop();
      main.style.transform = '';
      lift(main, 'pull', false);
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', end);
      document.removeEventListener('touchcancel', end);
    };
  }, [y]);

  return <div ref={loader} className="pull-loader" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="24" height="24"><circle ref={ring} cx="12" cy="12" r="9" strokeDasharray={RING} strokeDashoffset={RING} /></svg>
  </div>;
}
