'use client';

import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect } from 'react';
import { OPENED_KEY } from '../launch';

interface OpeningPlugin { finish(card: { x?: number; y?: number; width?: number; height?: number; radius?: number }): Promise<void> }
const native = registerPlugin<OpeningPlugin>('Opening');

/** Long enough for a normal connection to answer, short enough that a bad one still opens. Counted from page load. */
const LONGEST_MS = 2800;
const WAITING = '.skeleton, .ghost, [data-loading], [aria-label="Opening Studio 99"]';

/** Where a card rests in the window, ignoring the entrance it is paused in. */
function restingPlace(card: HTMLElement) {
  let x = 0, y = -window.scrollY;
  for (let node: HTMLElement | null = card; node; node = node.offsetParent as HTMLElement | null) { x += node.offsetLeft; y += node.offsetTop; }
  return { x, y, width: card.offsetWidth, height: card.offsetHeight, radius: parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0 };
}

/**
 * Android: holds the blue opening sheet (OpeningScreen.java) until the first screen has its data and fonts, then has it
 * shrink into the main card. Nothing is seen loading or changing size.
 */
export default function Opening() {
  useEffect(() => {
    const root = document.documentElement;
    // Already opened, such as after a reload: lift the sheet if there is one, and do nothing else.
    if (!root.hasAttribute('data-opening')) { if (Capacitor.isNativePlatform()) void native.finish({}).catch(() => {}); return; }
    let fonts = false, steady = 0;
    void Promise.all([400, 500, 600].map((weight) => document.fonts.load(`${weight} 16px "Bricolage Grotesque"`, 'A₹')))
      .catch(() => {}).then(() => { fonts = true; });
    // A timer, not animation frames: those can stop while the sheet covers the page.
    const timer = window.setInterval(() => {
      const screen = document.querySelector('.content > *, .sign-in, .login-screen, .onboard, .workspace-tour');
      steady = screen && fonts && !document.querySelector(WAITING) ? steady + 1 : 0;
      if (steady < 3 && performance.now() < LONGEST_MS) return;
      window.clearInterval(timer);
      try { sessionStorage.setItem(OPENED_KEY, '1'); } catch { /* storage unavailable */ }
      const card = document.querySelector<HTMLElement>('.content .tile.is-main');
      const place = card && restingPlace(card);
      const inView = place && place.y >= 0 && place.y + place.height < window.innerHeight;
      void native.finish(inView ? place : {}).catch(() => { /* a browser: there is no sheet */ });
      root.removeAttribute('data-opening');
    }, 24);
    return () => window.clearInterval(timer);
  }, []);
  return null;
}
