import { perfScript } from './adaptive/device-profile';
import { SANDBOX_OPEN } from './phone-app';

/** Where the old light/dark choice was saved. The app is light only now; the script clears it. */
const THEME_KEY = 'studio99.theme';

/**
 * Runs in <head> before first paint. Shared by server and client code. The app is light only.
 * Records the phone performance tier, and whether this is the Android app, before the first paint.
 * On iPhone and iPad, `data-ios` says whether the page is the Home Screen app or a browser (phone-app.ts). The Home
 * Screen app counts as the app. In a browser, the sign-in page and the iPhone address show how to install, so they
 * start blue.
 * Also measures how much the phone's text-size setting enlarges type (`--text-zoom`). Android enlarges every font size,
 * even one taken from the screen's width, but nothing else; type drawn to fit the screen divides it out.
 */
export const themeScript = `(function(){var d=document.documentElement;d.setAttribute("data-theme","light");try{localStorage.removeItem(${JSON.stringify(THEME_KEY)})}catch(e){}if(window.androidBridge)d.setAttribute("data-native","");var n=navigator;if(/iPhone|iPad|iPod/.test(n.userAgent)||n.platform==="MacIntel"&&n.maxTouchPoints>1){var a=n.standalone===true;d.setAttribute("data-ios",a?"app":"browser");if(a)d.setAttribute("data-native","");}if(/^iphone\\./.test(location.hostname)&&/^\\/preview(\\/|$)/.test(location.pathname)&&${SANDBOX_OPEN})d.setAttribute("data-sandbox","");else if(!d.hasAttribute("data-native")&&(/^iphone\\./.test(location.hostname)||d.hasAttribute("data-ios")&&/^\\/login\\/?$/.test(location.pathname))){d.setAttribute("data-install","");d.setAttribute("data-blue","")}try{var p=document.createElement("div");p.textContent="0";p.style.cssText="position:absolute;visibility:hidden;font:100px/1 sans-serif";d.appendChild(p);var z=p.getBoundingClientRect().height/100;d.removeChild(p);if(z>.5&&z<4)d.style.setProperty("--text-zoom",z)}catch(e){}${perfScript}})();`;
