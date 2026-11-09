/**
 * One motion vocabulary for the whole app: the same easing, a 0.2–0.6 s timing range, and fade combined with a small
 * offset, slight scale and blur. Longer moments come from staggering, never from slow tweens.
 */
export const EASE = 'power2.out';
export const EASE_IN = 'power2.in';

export const DUR = { snap: 0.05, settle: 0.1, quick: 0.2, base: 0.4, slow: 0.6 } as const;
export const STAGGER = { chars: 0.02, items: 0.05, words: 0.1, hero: 0.2 } as const;

/** Hidden start states. Each reveal tweens back to the element's natural style. */
export const PRESETS = {
  /** Default: content and list rows. */
  fade: { y: 8, filter: 'blur(6px)', duration: DUR.base },
  /** Header controls: rise and grow into place. */
  rise: { y: 24, scale: 0.9, duration: 0.5 },
  /** Feature panels: grow from slightly smaller while sharpening. */
  grow: { scale: 0.94, filter: 'blur(8px)', duration: DUR.slow },
  /** Rows of tiles: slide in from the side. */
  slide: { x: 40, duration: DUR.base },
} as const;
export type Preset = keyof typeof PRESETS;

/** One-time reveals start when the element's top reaches 90% of the viewport height. */
export const ENTER_MARGIN = '0px 0px -10% 0px';

/** Set on <html> before first paint; hides `[data-motion]` until the engine has set their start state. */
export const BOOT_CLASS = 'motion-boot';
/** Backstop: if the engine has not loaded by then, show everything unanimated. */
export const BOOT_TIMEOUT_MS = 2500;
