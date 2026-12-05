/**
 * One motion vocabulary for the whole app: the dashboard's expo-out curve, short timings, and fade combined with a small
 * offset or slight scale. No blur: animating a filter repaints every frame, which budget phones feel. Longer moments
 * come from staggering, never from slow tweens.
 */
export const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

export const DUR = { base: 0.3, slow: 0.45 } as const;
export const STAGGER = { chars: 0.02, items: 0.05 } as const;

/** Hidden start states. Each reveal eases back to the element's natural style. */
export const PRESETS = {
  /** Default: content and list rows. */
  fade: { duration: DUR.base },
  /** Header controls: rise and grow into place. */
  rise: { transform: 'translateY(8px) scale(0.97)', duration: 0.35 },
  /** Feature panels: grow from slightly smaller. */
  grow: { transform: 'scale(0.97)', duration: DUR.slow },
  /** Rows of tiles: slide in from the side. */
  slide: { transform: 'translateX(16px)', duration: DUR.base },
} as const;
export type Preset = keyof typeof PRESETS;

/** One-time reveals start when the element's top reaches 90% of the viewport height. */
export const ENTER_MARGIN = '0px 0px -10% 0px';

/** Set on <html> before first paint; hides `[data-motion]` until their reveal has set their start state. */
export const BOOT_CLASS = 'motion-boot';
/** Backstop: if the page has not started by then, show everything unanimated. */
export const BOOT_TIMEOUT_MS = 1200;
