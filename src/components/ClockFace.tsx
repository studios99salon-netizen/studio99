'use client';

import { useEffect, useState } from 'react';

const DIGITS = '0123456789';
const two = (n: number) => String(n).padStart(2, '0');

/** One numeral on a drum: changing the digit rolls it into place. */
function Drum({ digit }: { digit: string }) {
  return <span className="drum"><span style={{ transform: `translate3d(0, ${-10 * Number(digit)}%, 0)` }}>{[...DIGITS].map((d) => <i key={d}>{d}</i>)}</span></span>;
}

function readClock(timeZone?: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', day: 'numeric', month: 'short',
  }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  return { hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second), weekday: parts.weekday, day: `${parts.day} ${parts.month}` };
}

/** The time as the screen's main picture: hours over minutes, with the date beside one and the seconds beside the other. */
export default function ClockFace({ timeZone, hour12, date }: { timeZone?: string; hour12: boolean; date?: { weekday: string; day: string } }) {
  const [now, setNow] = useState<ReturnType<typeof readClock> | null>(null);
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      setNow(readClock(timeZone));
      timer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 15);
    };
    tick();
    // A phone waking up shows the right time at once.
    const wake = () => { if (!document.hidden) { window.clearTimeout(timer); tick(); } };
    document.addEventListener('visibilitychange', wake);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
  }, [timeZone]);

  const hour = two(now ? (hour12 ? now.hour % 12 || 12 : now.hour) : 0);
  const minute = two(now?.minute ?? 0);
  const second = now?.second ?? 0;
  const half = now && hour12 ? (now.hour < 12 ? 'am' : 'pm') : '';
  const day = date ?? now;
  return <time className="clock-face" data-ready={now ? '' : undefined} dateTime={now ? `${two(now.hour)}:${minute}` : undefined} aria-label={now ? `${hour}:${minute}${half && ` ${half}`}, ${day?.weekday} ${day?.day}` : 'Current time'}>
    <span className="clock-row" aria-hidden="true">
      <span className="clock-digits"><Drum digit={hour[0]} /><Drum digit={hour[1]} /></span>
      <span className="clock-side">{day && <>{day.weekday},<br />{day.day}</>}{half && <><br /><b>{half}</b></>}</span>
    </span>
    <span className="clock-row" aria-hidden="true">
      <span className="clock-digits"><Drum digit={minute[0]} /><Drum digit={minute[1]} /></span>
      <span className="clock-seconds"><span key={second}>{[second + 59, second, second + 1].map((s, i) => <i key={i}>{two(s % 60)}</i>)}</span></span>
    </span>
  </time>;
}
