'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { formatTime } from './format';

/** 12- or 24-hour times on the employee screens, chosen on Attendance and kept on this phone. */
const KEY = 'studio99.hour12';
const CHANGED = 'studio99:hour12';

const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener('storage', onChange);
  return () => { window.removeEventListener(CHANGED, onChange); window.removeEventListener('storage', onChange); };
};

const twelve = (h: number, m: string) => `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;

export function useClockFormat() {
  const hour12 = useSyncExternalStore(subscribe, read, () => false);
  const setHour12 = useCallback((on: boolean) => {
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode: lasts until the page closes */ }
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  /** "HH:MM", as stored for shifts and tasks. */
  const clock = useCallback((hhmm: string) => {
    const [h, m] = hhmm.split(':');
    return hour12 && m ? twelve(Number(h), m) : hhmm;
  }, [hour12]);
  const time = useCallback((ms: number, timeZone?: string) => clock(formatTime(ms, timeZone)), [clock]);
  return { hour12, setHour12, clock, time };
}
