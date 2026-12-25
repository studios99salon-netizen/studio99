import { perfScript } from './adaptive/device-profile';

/** Where the old light/dark choice was saved. The app is light only now; the script clears it. */
const THEME_KEY = 'studio99.theme';

/**
 * Runs in <head> before first paint. Shared by server and client code. The app is light only.
 * Records the phone performance tier, and whether this is the Android app, before the first paint.
 * Also measures how much the phone's text-size setting enlarges type (`--text-zoom`). Android enlarges every font size,
 * even one taken from the screen's width, but nothing else; type drawn to fit the screen divides it out.
 */
export const themeScript = `(function(){var d=document.documentElement;d.setAttribute("data-theme","light");try{localStorage.removeItem(${JSON.stringify(THEME_KEY)})}catch(e){}if(window.androidBridge)d.setAttribute("data-native","");try{var p=document.createElement("div");p.textContent="0";p.style.cssText="position:absolute;visibility:hidden;font:100px/1 sans-serif";d.appendChild(p);var z=p.getBoundingClientRect().height/100;d.removeChild(p);if(z>.5&&z<4)d.style.setProperty("--text-zoom",z)}catch(e){}${perfScript}})();`;
