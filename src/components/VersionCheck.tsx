'use client';

import { useEffect } from 'react';
import { hasUpdater, updater } from '../device';
import { OPENED_KEY } from '../launch';
import { CURRENT_BUILD as CURRENT, RELOADED_KEY, RUNNING_FLAG } from '../recovery-script';

const CHECK_EVERY_MS = 5 * 60_000;
const MIN_GAP_MS = 15_000;
/** New Android screens that run this long without crashing are kept; until then the app can undo them. */
const PROVEN_MS = 4000;

/** Reloading now would lose something: the camera is on, a dialog or the tour is open, or someone is typing. */
function busy() {
  if (document.documentElement.hasAttribute('data-signup')) return true;
  if (document.querySelector('video, dialog[open], [role="dialog"], [aria-modal="true"]')) return true;
  const el = document.activeElement;
  return !!el && (el.matches('input, textarea, select') || (el as HTMLElement).isContentEditable);
}

/**
 * Loads the new version after a deploy. A page that stays open never fetches new code by itself: the Android app
 * resumed from the background keeps the screens it loaded days ago. So whenever the app comes back to the
 * foreground, and every few minutes while it is open, it compares its build with /version.json and reloads when
 * they differ, waiting until nothing is in progress.
 */
export default function VersionCheck() {
  // Tells the script in <head> that the app is running. A crash unmounts this, and that script takes over.
  useEffect(() => {
    const flags = window as unknown as Record<string, unknown>;
    flags[RUNNING_FLAG] = true;
    return () => { delete flags[RUNNING_FLAG]; };
  }, []);
  // The Android app downloads new screens in the background. Coming back to it after a while moves to them; Android
  // decides whether it has been long enough. Opening it afresh does so without asking.
  useEffect(() => {
    if (!hasUpdater()) return;
    const proven = window.setTimeout(() => void updater.screensReady().catch(() => {}), PROVEN_MS);
    const onVisible = async () => {
      if (document.visibilityState !== 'visible' || busy()) return;
      try {
        // The page loads again behind the opening sheet, so it opens like the first time.
        const opened = sessionStorage.getItem(OPENED_KEY);
        sessionStorage.removeItem(OPENED_KEY);
        const { applied } = await updater.applyScreens().catch(() => ({ applied: false }));
        if (!applied && opened) sessionStorage.setItem(OPENED_KEY, opened);
      } catch { /* storage unavailable: the next fresh start moves to them */ }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearTimeout(proven); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !CURRENT || CURRENT === 'unknown') return;
    let last = 0;
    let pending = false;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      if (!pending && Date.now() - last < MIN_GAP_MS) return;
      last = Date.now();
      try {
        if (!pending) {
          const res = await fetch('/version.json', { cache: 'no-store' });
          if (!res.ok) return;
          const { build } = (await res.json()) as { build?: string };
          if (!build || build === CURRENT) return;
          // Reload at most once per new build, so a stale cache somewhere can never cause a reload loop.
          if (sessionStorage.getItem(RELOADED_KEY) === build) return;
          sessionStorage.setItem(RELOADED_KEY, build);
          pending = true;
        }
        if (busy()) return;
        window.location.reload();
      } catch { /* offline or storage unavailable: try again next time */ }
    };
    void check();
    const onVisible = () => void check();
    const onFocusOut = () => { if (pending) window.setTimeout(onVisible, 300); };
    const timer = window.setInterval(onVisible, CHECK_EVERY_MS);
    // Capacitor fires 'resume' on the document when the Android app returns to the foreground.
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('resume', onVisible);
    // A pending reload goes ahead as soon as the person leaves a field or closes the camera.
    document.addEventListener('focusout', onFocusOut);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('resume', onVisible);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);
  return null;
}
