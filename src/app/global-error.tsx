'use client';

import { useEffect } from 'react';
import { hasUpdater, updater } from '../device';

/**
 * Shown when the app itself crashes, outside any one screen. It replaces the whole page, styles included, so it brings
 * its own. Reloading fetches the live version; the script in <head> (src/recovery-script.ts) also does so on its own
 * once a fix is out.
 */
export default function GlobalError() {
  // Android: new screens that crash on opening are undone.
  useEffect(() => { if (hasUpdater()) void updater.screensFailed().catch(() => {}); }, []);
  return <html lang="en"><body style={{ margin: 0, minHeight: '100dvh', display: 'grid', placeItems: 'center', background: '#ffffff', color: '#1c1b19', font: '400 1rem/1.5 system-ui, sans-serif' }}>
    <title>Studio99</title>
    <main style={{ maxWidth: '20rem', padding: '1.5rem' }}>
      <h1 style={{ margin: '0 0 .5rem', fontSize: '1.25rem', fontWeight: 400 }}>Something didn’t load</h1>
      <p style={{ margin: '0 0 1.5rem' }}>Reload to try again. If it keeps happening, tell your manager.</p>
      <button type="button" onClick={() => window.location.reload()} style={{ minHeight: '2.75rem', padding: '0 1.25rem', border: 0, borderRadius: '999px', background: '#1c1b19', color: '#fff', font: 'inherit' }}>Reload</button>
    </main>
  </body></html>;
}
