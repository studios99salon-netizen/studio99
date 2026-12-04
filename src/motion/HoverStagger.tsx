'use client';

import { useLayoutEffect, useRef } from 'react';
import { reducedMotion } from './engine';
import { STAGGER } from './tokens';

/** Each letter leaves upwards, then comes back in from below. */
const ROLL: Keyframe[] = [
  { transform: 'translateY(0)', easing: 'cubic-bezier(0.55, 0.085, 0.68, 0.53)' },
  { transform: 'translateY(-100%)', offset: 0.5 },
  { transform: 'translateY(100%)', offset: 0.5, easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)' },
  { transform: 'translateY(0)' },
];

/**
 * A label whose letters roll up and back one after another when a mouse moves over its link or button.
 * Touch and keyboard users see the plain label.
 */
export default function HoverStagger({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.closest<HTMLElement>('a,button') ?? el;
    if (!el || !host || typeof el.animate !== 'function') return;
    let rolling: Animation[] = [];
    const roll = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || reducedMotion() || rolling.some((animation) => animation.playState === 'running')) return;
      rolling = Array.from(el.querySelectorAll('.hs-char > span'), (char, i) => char.animate(ROLL, { duration: 300, delay: i * STAGGER.chars * 1000 }));
    };
    host.addEventListener('pointerenter', roll);
    return () => {
      host.removeEventListener('pointerenter', roll);
      for (const animation of rolling) animation.cancel();
    };
  }, [text]);

  return <>
    <span className="sr-only">{text}</span>
    <span className="hover-stagger" aria-hidden="true" ref={ref}>{[...text].map((c, i) => <span className="hs-char" key={i}><span>{c === ' ' ? ' ' : c}</span></span>)}</span>
  </>;
}
