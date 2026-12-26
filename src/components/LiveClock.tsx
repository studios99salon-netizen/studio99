'use client';

import { useEffect, useState } from 'react';
import { useClockFormat } from '../clock-format';
import Figure from './ui/Figure';

/** Hours and minutes only, so it re-renders once a minute (on the minute), not every second. */
export default function LiveClock({ timeZone }: { timeZone?: string }) {
  const [now, setNow] = useState<number | null>(null);
  const { time } = useClockFormat();
  useEffect(() => {
    let timer = 0;
    const tick = () => { setNow(Date.now()); timer = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50); };
    tick();
    return () => window.clearTimeout(timer);
  }, []);
  return <time aria-label="Current time">{now ? <Figure>{time(now, timeZone)}</Figure> : '--:--'}</time>;
}
