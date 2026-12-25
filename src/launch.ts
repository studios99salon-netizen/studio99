/**
 * The Android app's start-up, run in <head> before any other script (see app/layout.tsx).
 *
 *  - Marks the page as opening, so entrances wait for the native sheet to lift (components/Opening.tsx). Once per launch.
 *  - Asks for the first screen's data straight away, while the scripts are still loading. api.ts picks the answers up.
 */
export const OPENED_KEY = 'studio99.opened';

const owner = ['/api/admin/attendance', '/api/admin/employees', '/api/admin/requests?status=pending'];
const team = ['/api/attendance/today', '/api/messages', '/api/requests', '/api/tasks'];

export const launchScript = `(function(){try{
if(!sessionStorage.getItem(${JSON.stringify(OPENED_KEY)}))document.documentElement.setAttribute("data-opening","");
var t=localStorage.getItem("studio99.token"),u=JSON.parse(localStorage.getItem("studio99.user")||"null"),p=location.pathname;
if(!t||!u||(p!=="/"&&p!=="/admin/overview/"))return;
var a=u.access||(u.role==="admin"?"admin":"staff"),e=window.__early={token:t,at:Date.now(),answers:{}};
["/api/auth/me","/api/app/status"].concat(a==="admin"?${JSON.stringify(owner)}:${JSON.stringify(team)}).forEach(function(k){
e.answers[k]=fetch(k,{headers:{Authorization:"Bearer "+t}}).catch(function(){return null})})
}catch(x){}})();`;

interface Early { token: string; at: number; answers: Record<string, Promise<Response | null> | undefined> }

/** The answer to a request the head script already sent: once, for the same session, and only while it is fresh. */
export function takeEarly(path: string, token: string | null): Promise<Response | null> | undefined {
  if (typeof window === 'undefined') return;
  const early = (window as { __early?: Early }).__early;
  if (!early || early.token !== token || Date.now() - early.at > 8000) return;
  const answer = early.answers[path];
  delete early.answers[path];
  return answer;
}
