'use client';

import { useEffect, useState } from 'react';

const pad = (n: number) => String(n).padStart(2, '0');

/** Hours and minutes only, so it re-renders once a minute (on the minute), not every second. */
export default function LiveClock({ className = 'hero-time' }: { className?: string }) {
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
  return <time className={className} aria-label="Current time" dateTime={now ? `${pad(now.getHours())}:${pad(now.getMinutes())}` : undefined}>{now ? `${pad(now.getHours())}:${pad(now.getMinutes())}` : '--:--'}</time>;
}
