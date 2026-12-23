/**
 * What this phone can comfortably do, worked out once before first paint and written to <html> as data attributes
 * so CSS can read the answer:
 *
 *  - `data-perf="lite"` on low-end hardware or Data Saver: motion keeps its timing and direction but drops the
 *    expensive parts (backdrop blur). Every feature stays available.
 *  - `data-perf="full"` everywhere else.
 *
 * Frame rate needs no setting: CSS transitions, Web Animations and motion springs all follow the display's
 * refresh rate (60, 90 or 120 Hz).
 */

/**
 * The detection, as a self-contained script fragment for the <head> (see theme-script.ts). Chrome rounds
 * `deviceMemory` down to a power of two, so 2 means "under 4 GB". `hardwareConcurrency` of 4 or fewer cores is
 * the budget-phone class; Safari reports neither, and iPhones are treated as full.
 */
export const perfScript = `try{var n=navigator,c=n.connection,m=n.deviceMemory,h=n.hardwareConcurrency;d.setAttribute("data-perf",(c&&c.saveData)||(m&&m<=2)||(h&&h<=4)?"lite":"full")}catch(e){}`;
