'use client';

import { useLayoutEffect, useRef } from 'react';
import { loadEngine, readyEngine, type Timeline } from './engine';
import { STAGGER } from './tokens';

/**
 * A label whose letters roll up and back one after another when a mouse moves over its link or button.
 * Touch and keyboard users see the plain label.
 */
export default function HoverStagger({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.closest<HTMLElement>('a,button') ?? el;
    if (!el || !host) return;
    let tl: Timeline | undefined;
    const roll = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || tl?.isActive()) return;
      const gsap = readyEngine();
      if (!gsap) return;
      tl?.kill();
      tl = gsap.timeline();
      el.querySelectorAll('.hs-char > span').forEach((char, i) => {
        tl!.to(char, { yPercent: -100, duration: 0.15, ease: 'power1.in' }, i * STAGGER.chars)
          .set(char, { yPercent: 100 })
          .to(char, { yPercent: 0, duration: 0.15, ease: 'power1.out' });
      });
    };
    void loadEngine();
    host.addEventListener('pointerenter', roll);
    return () => {
      host.removeEventListener('pointerenter', roll);
      tl?.kill();
    };
  }, [text]);

  return <>
    <span className="sr-only">{text}</span>
    <span className="hover-stagger" aria-hidden="true" ref={ref}>{[...text].map((c, i) => <span className="hs-char" key={i}><span>{c === ' ' ? ' ' : c}</span></span>)}</span>
  </>;
}
