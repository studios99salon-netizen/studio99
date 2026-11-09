'use client';

import { useEffect } from 'react';

export default function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_NATIVE_APP === 'true' || !('serviceWorker' in navigator)) return;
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
