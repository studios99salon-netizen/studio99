import { whenVisible } from '../when-visible';
import { BOOT_CLASS, EASE, ENTER_MARGIN } from './tokens';

/**
 * The motion engine: reveals run on the browser's own Web Animations, so there is no animation library to download
 * and nothing waits on one.
 *
 * Every reveal follows one pattern: the element starts from a hidden state and eases back to its natural style. It
 * plays on mount, or the first time the element's top reaches 90% of the viewport. Everything is cancelled on
 * unmount, and nothing runs when the person prefers reduced motion.
 */
export type Trigger = 'mount' | 'visible';

export interface Reveal {
  /** The hidden start state besides opacity, such as a transform or a blur. */
  from?: Keyframe;
  /** Seconds. */
  duration: number;
  delay?: number;
  /** Seconds between one target and the next. */
  stagger?: number;
}

export const reducedMotion = () => typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Lifts the pre-paint hiding the head script applies (see `theme-script.ts`). */
const release = () => document.documentElement.classList.remove(BOOT_CLASS);

/**
 * Fades `targets` in from their start state, on `trigger` (watching `host` when it is `visible`). Returns the cleanup.
 * Call it before paint (a layout effect or a ref callback) so the targets never show in their final state first.
 */
export function reveal(host: Element, targets: Element[], { from, duration, delay = 0, stagger = 0 }: Reveal, trigger: Trigger = 'mount'): () => void {
  release();
  if (reducedMotion() || typeof host.animate !== 'function') return () => {};
  // Only the start is given: each target eases to whatever its own style is, and holds the start while it waits.
  const animations = targets.map((target, i) => target.animate([{ opacity: 0, visibility: 'hidden', ...from, offset: 0 }], {
    duration: duration * 1000, delay: (delay + i * stagger) * 1000, easing: EASE, fill: 'backwards',
  }));
  let stopWatching = () => {};
  if (trigger === 'visible') {
    for (const animation of animations) animation.pause();
    stopWatching = whenVisible(host, () => { for (const animation of animations) animation.play(); }, ENTER_MARGIN);
  }
  return () => {
    stopWatching();
    for (const animation of animations) animation.cancel();
  };
}
