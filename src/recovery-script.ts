/** The build this page was made from; matches /version.json until a newer deploy is live (next.config.ts). */
export const CURRENT_BUILD = process.env.NEXT_PUBLIC_BUILD_ID;
/** The last build this tab reloaded for, so a stale cache can never cause a reload loop. */
export const RELOADED_KEY = 'studio99.reloaded-for';
/** Set on `window` while the app is running (src/components/VersionCheck.tsx). */
export const RUNNING_FLAG = '__studio99Running';

/** How many times this tab has reloaded after repairing a file, so a file that can't be repaired never causes a loop. */
export const REPAIRED_KEY = 'studio99.repaired';
export const MAX_REPAIRS = 3;

/**
 * Plain JavaScript in <head> that does not depend on the app's own code. VersionCheck fetches new versions while the
 * app runs, but it is part of the app: if it never starts, a phone would hold on to the broken page. Two repairs:
 *
 * 1. A release that crashes on start: loads the fix (or the rolled-back version) once it is live.
 * 2. A script or stylesheet that failed to load. Just after a deploy, some servers have the new page but not yet its
 *    files, and answer 404. Files under /_next/static/ are cached for a year, and that includes the 404, so reopening
 *    the app shows the loading screen for ever. Asking again with `cache: 'reload'` replaces the saved answer; once
 *    every failed file is there, the page reloads.
 *
 * It never reloads a running app.
 */
export const recoveryScript = (build: string | undefined) => (!build || build === 'unknown' ? '' : `(function(){
var b=${JSON.stringify(build)},k=${JSON.stringify(RELOADED_KEY)},n=${JSON.stringify(REPAIRED_KEY)},failed={},busy=false;
function off(){return window[${JSON.stringify(RUNNING_FLAG)}]||document.visibilityState!=="visible"}
function c(){if(off())return;fetch("/version.json",{cache:"no-store"}).then(function(r){return r.ok?r.json():null}).then(function(v){if(!v||!v.build||v.build===b||off()||sessionStorage.getItem(k)===v.build)return;sessionStorage.setItem(k,v.build);location.reload()}).catch(function(){})}
function repair(){
var urls=Object.keys(failed);if(busy||!urls.length)return;busy=true;
Promise.all(urls.map(function(u){return fetch(u,{cache:"reload"}).then(function(r){if(r.ok)delete failed[u]}).catch(function(){})})).then(function(){
busy=false;if(Object.keys(failed).length){setTimeout(repair,3000);return}
if(off())return;var t=Number(sessionStorage.getItem(n))||0;if(t>=${MAX_REPAIRS})return;sessionStorage.setItem(n,String(t+1));location.reload()}).catch(function(){})}
window.addEventListener("error",function(e){var t=e.target,u=t&&(t.src||t.href);if(typeof u!=="string"||u.indexOf(location.origin+"/_next/static/")!==0)return;failed[u]=1;setTimeout(repair,500)},true);
setInterval(c,30000);document.addEventListener("visibilitychange",c);document.addEventListener("resume",c)})()`);
