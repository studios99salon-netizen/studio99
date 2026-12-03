import { perfScript } from './adaptive/device-profile';
import { BOOT_CLASS, BOOT_TIMEOUT_MS } from './motion/tokens';

export const THEME_KEY = 'studio99.theme';

/**
 * Runs in <head> before first paint so a saved light/dark choice never flashes. Shared by server and client code.
 * It also hides `[data-motion]` elements until the motion engine sets their start state (with a timeout backstop),
 * unless the person prefers reduced motion, and records the phone's performance tier (src/adaptive/device-profile.ts).
 */
export const themeScript = `(function(){var d=document.documentElement;try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")d.setAttribute("data-theme",t)}catch(e){}${perfScript}try{if(!matchMedia("(prefers-reduced-motion: reduce)").matches){d.classList.add(${JSON.stringify(BOOT_CLASS)});setTimeout(function(){d.classList.remove(${JSON.stringify(BOOT_CLASS)})},${BOOT_TIMEOUT_MS})}}catch(e){}})()`;
