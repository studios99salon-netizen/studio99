/**
 * One motion vocabulary for the whole app: the dashboard's expo-out curve, short timings, and fade combined with a small
 * offset or slight scale. No blur: animating a filter repaints every frame, which budget phones feel. Longer moments
 * are avoided: on a phone the next tap often comes before a slow entrance has finished.
 */
export const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

export const DUR = { base: 0.2 } as const;

/** Hidden start states. Each reveal eases back to the element's natural style. */
export const PRESETS = {
  /** Default: content and list rows. */
  fade: { duration: DUR.base },
  /** Header controls: rise and grow into place. */
  rise: { transform: 'translateY(8px) scale(0.97)', duration: DUR.base },
} as const;
export type Preset = keyof typeof PRESETS;

/** Set on <html> before first paint; hides `[data-motion]` until their reveal has set their start state. */
export const BOOT_CLASS = 'motion-boot';
/** Backstop: if the page has not started by then, show everything unanimated. */
export const BOOT_TIMEOUT_MS = 1200;
