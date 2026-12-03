import { perfScript } from './adaptive/device-profile';
import { BOOT_CLASS, BOOT_TIMEOUT_MS } from './motion/tokens';

/** Where the old light/dark choice was saved. The app is light only now; the script clears it. */
const THEME_KEY = 'studio99.theme';

/**
 * Runs in <head> before first paint. Shared by server and client code. The app is light only.
 * It hides `[data-motion]` elements until the motion engine sets their start state (with a timeout backstop),
 * unless the person prefers reduced motion, and records the phone's performance tier (src/adaptive/device-profile.ts).
 */
export const themeScript = `(function(){var d=document.documentElement;d.setAttribute("data-theme","light");try{localStorage.removeItem(${JSON.stringify(THEME_KEY)})}catch(e){}${perfScript}try{if(!matchMedia("(prefers-reduced-motion: reduce)").matches){d.classList.add(${JSON.stringify(BOOT_CLASS)});setTimeout(function(){d.classList.remove(${JSON.stringify(BOOT_CLASS)})},${BOOT_TIMEOUT_MS})}}catch(e){}})()`;
