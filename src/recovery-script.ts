/** The build this page was made from; matches /version.json until a newer deploy is live (next.config.ts). */
export const CURRENT_BUILD = process.env.NEXT_PUBLIC_BUILD_ID;
/** The last build this tab reloaded for, so a stale cache can never cause a reload loop. */
export const RELOADED_KEY = 'studio99.reloaded-for';
/** Set on `window` while the app is running (src/components/VersionCheck.tsx). */
export const RUNNING_FLAG = '__studio99Running';

/**
 * Plain JavaScript in <head> that does not depend on the app's own code. VersionCheck fetches new versions while the
 * app runs, but it is part of the app: if a release crashes on start, it never runs, and a phone that keeps the app
 * open would hold on to the broken version. This loads the fix (or the rolled-back version) once it is live, and does
 * nothing while the app is running.
 */
export const recoveryScript = (build: string | undefined) => (!build || build === 'unknown' ? '' : `(function(){var b=${JSON.stringify(build)},k=${JSON.stringify(RELOADED_KEY)};function c(){if(window[${JSON.stringify(RUNNING_FLAG)}]||document.visibilityState!=="visible")return;fetch("/version.json",{cache:"no-store"}).then(function(r){return r.ok?r.json():null}).then(function(v){if(!v||!v.build||v.build===b||window[${JSON.stringify(RUNNING_FLAG)}]||sessionStorage.getItem(k)===v.build)return;sessionStorage.setItem(k,v.build);location.reload()}).catch(function(){})}setInterval(c,30000);document.addEventListener("visibilitychange",c);document.addEventListener("resume",c)})()`);
