import { perfScript } from './adaptive/device-profile';

/** Where the old light/dark choice was saved. The app is light only now; the script clears it. */
const THEME_KEY = 'studio99.theme';

/**
 * Runs in <head> before first paint. Shared by server and client code. The app is light only.
 * Records the phone performance tier, and whether this is the Android app, before the first paint.
 */
export const themeScript = `(function(){var d=document.documentElement;d.setAttribute("data-theme","light");try{localStorage.removeItem(${JSON.stringify(THEME_KEY)})}catch(e){}if(window.androidBridge)d.setAttribute("data-native","");${perfScript}})();`;
