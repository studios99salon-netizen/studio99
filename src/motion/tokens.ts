/**
 * One motion vocabulary for the whole app: the dashboard's expo-out curve, short timings, and fade combined with a small
 * offset or slight scale. No blur: animating a filter repaints every frame, which budget phones feel. Longer moments
 * come from staggering, never from slow tweens.
 */
export const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

export const DUR = { base: 0.3 } as const;

/** One-time reveals start when the element's top reaches 90% of the viewport height. */
export const ENTER_MARGIN = '0px 0px -10% 0px';

/** Set on <html> before first paint; hides `[data-motion]` until their reveal has set their start state. */
export const BOOT_CLASS = 'motion-boot';
/** Backstop: if the page has not started by then, show everything unanimated. */
export const BOOT_TIMEOUT_MS = 1200;
