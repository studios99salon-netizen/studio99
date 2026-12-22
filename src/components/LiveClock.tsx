'use client';

import { useEffect, useState } from 'react';

/** Hours and minutes only, so it re-renders once a minute (on the minute), not every second. */
export default function LiveClock({ className = 'hero-time', timeZone }: { className?: string; timeZone?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let interval = 0;
    setNow(new Date());
    const timeout = window.setTimeout(() => {
      setNow(new Date());
      interval = window.setInterval(() => setNow(new Date()), 60_000);
    }, 60_000 - (Date.now() % 60_000) + 50);
    return () => { window.clearTimeout(timeout); window.clearInterval(interval); };
  }, []);
  const clock = now?.toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' });
  return <time className={className} aria-label="Current time" dateTime={clock}>{clock ?? '--:--'}</time>;
}
