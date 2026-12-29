import { perfScript } from './adaptive/device-profile';
import { DEVELOPER_KEY } from './developer-access';

/** Where the old light/dark choice was saved. The app is light only now; the script clears it. */
const THEME_KEY = 'studio99.theme';

/**
 * Runs in <head> before first paint. Shared by server and client code. The app is light only.
 * Records the phone performance tier, and whether this is the Android app, before the first paint.
 * `data-developer` keeps the "new features" page from flashing where the developer PIN was accepted.
 * On iPhone and iPad, `data-ios` says whether the page is the Home Screen app or a browser (phone-app.ts). The Home
 * Screen app counts as the app. In a browser, the sign-in page and the iPhone address show how to install, so they
 * start white.
 * The iPhone address opens only on an iPhone; anything else is marked `data-wrong-device`. An iPhone asking for desktop
 * sites calls itself a Mac, so its small screen tells it apart from an iPad. Names ending in .localhost are for testing.
 * Also measures how much the phone's text-size setting enlarges type (`--text-zoom`). Android enlarges every font size,
 * even one taken from the screen's width, but nothing else; type drawn to fit the screen divides it out.
 */
export const themeScript = `(function(){var d=document.documentElement;d.setAttribute("data-theme","light");try{localStorage.removeItem(${JSON.stringify(THEME_KEY)})}catch(e){}if(window.androidBridge)d.setAttribute("data-native","");try{if(Number(localStorage.getItem(${JSON.stringify(DEVELOPER_KEY)}))>Date.now())d.setAttribute("data-developer","")}catch(e){}var n=navigator,h=location.hostname,s=window.screen||{},m=n.platform==="MacIntel"&&n.maxTouchPoints>1,x=/^iphone\\./.test(h)&&!/\\.localhost$/.test(h)&&!(/iPhone|iPod/.test(n.userAgent)||m&&Math.min(s.width,s.height)<500);if(/iPhone|iPad|iPod/.test(n.userAgent)||m){var a=n.standalone===true;d.setAttribute("data-ios",a?"app":"browser");if(a&&!x)d.setAttribute("data-native","");}if(x){d.setAttribute("data-wrong-device","");d.setAttribute("data-install","")}else if(!d.hasAttribute("data-native")&&(/^iphone\\./.test(location.hostname)||d.hasAttribute("data-ios")&&/^\\/login\\/?$/.test(location.pathname)))d.setAttribute("data-install","");try{var p=document.createElement("div");p.textContent="0";p.style.cssText="position:absolute;visibility:hidden;font:100px/1 sans-serif";d.appendChild(p);var z=p.getBoundingClientRect().height/100;d.removeChild(p);if(z>.5&&z<4)d.style.setProperty("--text-zoom",z)}catch(e){}${perfScript}})();`;
