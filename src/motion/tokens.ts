/**
 * One motion vocabulary for the whole app: the same easing, a 0.2–0.6 s timing range, and fade combined with a small
 * offset, slight scale and blur. Longer moments come from staggering, never from slow tweens.
 */
export const EASE = 'cubic-bezier(0.215, 0.61, 0.355, 1)';

export const DUR = { base: 0.4, slow: 0.6 } as const;
export const STAGGER = { chars: 0.02, items: 0.05 } as const;

/** Hidden start states. Each reveal eases back to the element's natural style. */
export const PRESETS = {
  /** Default: content and list rows. */
  fade: { duration: DUR.base },
  /** Header controls: rise and grow into place. */
  rise: { transform: 'translateY(24px) scale(0.9)', duration: 0.5 },
  /** Feature panels: grow from slightly smaller while sharpening. */
  grow: { transform: 'scale(0.94)', filter: 'blur(8px)', duration: DUR.slow },
  /** Rows of tiles: slide in from the side. */
  slide: { transform: 'translateX(40px)', duration: DUR.base },
} as const;
export type Preset = keyof typeof PRESETS;

/** One-time reveals start when the element's top reaches 90% of the viewport height. */
export const ENTER_MARGIN = '0px 0px -10% 0px';

/** Set on <html> before first paint; hides `[data-motion]` until their reveal has set their start state. */
export const BOOT_CLASS = 'motion-boot';
/** Backstop: if the page has not started by then, show everything unanimated. */
export const BOOT_TIMEOUT_MS = 1200;
