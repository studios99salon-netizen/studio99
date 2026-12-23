import { BOOT_CLASS, EASE } from './tokens';

/**
 * The motion engine: reveals run on the browser's own Web Animations, so there is no animation library to download
 * and nothing waits on one.
 *
 * Every reveal follows one pattern: the element starts from a hidden state and eases back to its natural style as soon
 * as it mounts. Animate a block as one piece rather than its rows: each target is another layer to move while the
 * screen is still rendering. Everything is cancelled on unmount, and nothing runs when the person prefers reduced motion.
 */
export interface Reveal {
  /** The hidden start state besides opacity, such as a transform. */
  from?: Keyframe;
  /** Seconds. */
  duration: number;
}

export const reducedMotion = () => typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Lifts the pre-paint hiding the head script applies (see `theme-script.ts`). */
const release = () => document.documentElement.classList.remove(BOOT_CLASS);

/**
 * Fades `target` in from its start state. Returns the cleanup.
 * Call it before paint (a layout effect or a ref callback) so the target never shows in its final state first.
 */
export function reveal(target: Element, { from, duration }: Reveal): () => void {
  release();
  if (reducedMotion() || typeof target.animate !== 'function') return () => {};
  // Only the start is given: the target eases to whatever its own style is.
  const animation = target.animate([{ opacity: 0, ...from, offset: 0 }], { duration: duration * 1000, easing: EASE });
  return () => animation.cancel();
}
