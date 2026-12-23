'use client';

import { useEffect, useState } from 'react';

const KEY = 'studio99.installHintDismissed';

function shouldShow(): boolean {
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone;
  try { if (localStorage.getItem(KEY)) return false; } catch { /* ignore */ }
  return isIos && !standalone;
}

/** On iPhone Safari, explains how to install the web app on the home screen. */
export default function InstallHint() {
  const [show, setShow] = useState(false);
  // Like a cookie notice: wait 2 s, then fade in slowly. It mounts only then, so it never holds an empty gap open.
  useEffect(() => {
    const timer = window.setTimeout(() => setShow(shouldShow()), 2000);
    return () => window.clearTimeout(timer);
  }, []);
  if (!show) return null;
  const dismiss = () => {
    try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ }
    setShow(false);
  };
  return (
    <div className="install-hint">
      <span>Install this app: tap <b>Share</b> <span aria-hidden>⎋</span> then <b>Add to Home Screen</b>.</span>
      <button onClick={dismiss} aria-label="Dismiss">×</button>
    </div>
  );
}
