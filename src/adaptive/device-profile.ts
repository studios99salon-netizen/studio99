/**
 * What this phone can comfortably do, worked out once before first paint and written to <html> as data attributes
 * so CSS and the motion engine read the same answer:
 *
 *  - `data-perf="lite"` on low-end hardware or Data Saver: motion keeps its timing and direction but drops the
 *    expensive parts (blur filters, backdrop blur, long staggers). Every feature stays available.
 *  - `data-perf="full"` everywhere else.
 *
 * Frame rate needs no setting: CSS transitions, Web Animations and motion springs all follow the display's
 * refresh rate (60, 90 or 120 Hz).
 */
export type PerfTier = 'lite' | 'full';

/**
 * The detection, as a self-contained script fragment for the <head> (see theme-script.ts). Chrome rounds
 * `deviceMemory` down to a power of two, so 2 means "under 4 GB". `hardwareConcurrency` of 4 or fewer cores is
 * the budget-phone class; Safari reports neither, and iPhones are treated as full.
 */
export const perfScript = `try{var n=navigator,c=n.connection,m=n.deviceMemory,h=n.hardwareConcurrency;if(c&&c.saveData)d.setAttribute("data-save-data","");d.setAttribute("data-perf",(c&&c.saveData)||(m&&m<=2)||(h&&h<=4)?"lite":"full")}catch(e){}`;

/** The tier the head script chose; `full` before it has run (server rendering). */
export function perfTier(): PerfTier {
  if (typeof document === 'undefined') return 'full';
  return document.documentElement.getAttribute('data-perf') === 'lite' ? 'lite' : 'full';
}
