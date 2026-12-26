'use client';

import { useEffect } from 'react';

export default function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    // Retire the web shell's offline fallback on upgrade. Android serves the complete export locally.
    if (process.env.NEXT_PUBLIC_BUNDLED === '1') {
      void navigator.serviceWorker.getRegistration('/').then(reg => reg?.unregister()).catch(() => {});
      return;
    }
    let cancelled = false;
    let cancelPending = () => {};
    const register = () => {
      if (!cancelled) navigator.serviceWorker.register('/sw.js').catch(() => {});
    };
    const schedule = () => {
      if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(register, { timeout: 2000 });
        cancelPending = () => window.cancelIdleCallback?.(id);
      } else {
        // Safari/WebView fallback: don't compete with the first render.
        const id = window.setTimeout(register, 200);
        cancelPending = () => window.clearTimeout(id);
      }
    };
    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });
    return () => { cancelled = true; window.removeEventListener('load', schedule); cancelPending(); };
  }, []);
  return null;
}
