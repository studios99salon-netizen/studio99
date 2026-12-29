'use client';

import { useEffect } from 'react';
import { hasUpdater, updater } from '../device';

export default function ErrorPage({ reset }: { reset: () => void }) {
  // Android: new screens that crash on opening are undone.
  useEffect(() => { if (hasUpdater()) void updater.screensFailed().catch(() => {}); }, []);
  return <div className="mx-auto mt-12 max-w-sm p-6"><div className="card"><h1 className="text-xl">Something didn’t load</h1><p className="muted">Please try opening this screen again.</p><button className="btn primary" onClick={reset}>Try again</button></div></div>;
}
