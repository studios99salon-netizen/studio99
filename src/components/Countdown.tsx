'use client';

import { useEffect, useState } from 'react';

const SECOND = 1000;
const UNITS = [['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]] as const;

/**
 * One figure. When it changes, the old one drops away and the new one settles in from above, as on an iPhone timer.
 * `plain` just shows the new one: rolling the seconds redraws the scene all the time (80% of a phone's CPU core, 19% without).
 */
function Digit({ value, plain }: { value: string; plain?: boolean }) {
  const [roll, setRoll] = useState({ now: value, was: '', turn: 0 });
  if (roll.now !== value) setRoll({ now: value, was: roll.now, turn: roll.turn + 1 });
  if (plain) return <span className="ct-digit"><span>{value}</span></span>;
  return <span className="ct-digit">
    <span key={`in${roll.turn}`} className={roll.turn ? 'ct-in' : undefined}>{roll.now}</span>
    {roll.turn > 0 && <span key={`out${roll.turn}`} className="ct-out">{roll.was}</span>}
  </span>;
}

/** Days, hours, minutes and seconds left until `until`, which must fall on a whole second. */
export default function Countdown({ until, label }: { until: number; label: string }) {
  // The page is built ahead of time, so the time left is only known in the browser. Until then the space is held.
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      const now = Date.now();
      const seconds = Math.max(0, Math.round((until - now) / SECOND));
      setLeft(seconds);
      // Wake just after the clock's next second, so the figures never drift or skip.
      if (seconds > 0) timer = window.setTimeout(tick, SECOND - (now % SECOND) + 5);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [until]);

  let rest = left ?? 0;
  const parts = UNITS.map(([name, size]) => {
    const n = Math.floor(rest / size);
    rest -= n * size;
    return { name, n, text: name === 'day' ? String(n) : String(n).padStart(2, '0'), unit: n === 1 ? name : `${name}s` };
  });
  const spoken = parts.slice(0, 3).map((p) => `${p.n} ${p.unit}`).join(', ');

  return <div className="ct" role="timer" aria-label={left === null ? label : `${label}: ${spoken} left`} data-ready={left !== null || undefined}>
    {parts.map((p) => <span key={p.name} className="ct-part" aria-hidden="true">
      {/* Keyed from the right, so a figure keeps its place when the number of days gets shorter. */}
      <span className="ct-figure">{[...p.text].map((ch, i) => <Digit key={p.text.length - i} plain={p.name === 'second'} value={ch} />)}</span>
      <span className="ct-unit">{p.unit}</span>
    </span>)}
  </div>;
}
