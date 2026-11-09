'use client';

import { useEffect, useState } from 'react';
import { THEME_KEY as KEY } from './theme-script';

export type ThemePref = 'system' | 'light' | 'dark';

const EVENT = 'studio99-theme';
const BAR = { light: '#ffffff', dark: '#060c20' } as const;

export function readTheme(): ThemePref {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

/** Keeps the browser/status bar colour in step with an explicit choice; "system" restores the media-based tags. */
function syncThemeColor(pref: ThemePref) {
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    if (!meta.dataset.original) meta.dataset.original = meta.content;
    meta.content = pref === 'system' ? meta.dataset.original : BAR[pref];
  });
}

export function setTheme(pref: ThemePref) {
  const root = document.documentElement;
  if (pref === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', pref);
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch { /* storage unavailable: the choice lasts for this page only */ }
  syncThemeColor(pref);
  window.dispatchEvent(new Event(EVENT));
}

/** The saved preference and what it resolves to right now. */
export function useTheme() {
  const [pref, setPref] = useState<ThemePref>('system');
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMedia = () => setSystemDark(media.matches);
    const onPref = () => setPref(readTheme());
    onMedia();
    onPref();
    syncThemeColor(readTheme());
    media.addEventListener('change', onMedia);
    window.addEventListener(EVENT, onPref);
    return () => { media.removeEventListener('change', onMedia); window.removeEventListener(EVENT, onPref); };
  }, []);
  const resolved: 'light' | 'dark' = pref === 'system' ? (systemDark ? 'dark' : 'light') : pref;
  return { pref, resolved, setTheme };
}
