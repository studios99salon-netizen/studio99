'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { loadEngine, readyEngine } from './engine';

const CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/**
 * Text that cycles through random characters before resolving, on mount (`intro`) and whenever `text` changes.
 * Screen readers get the plain text; the animated copy is hidden from them. React never re-renders the animated
 * node's text (it keeps its first value), so the plugin can own it.
 */
export default function ScrambleText({ text, className, intro = false, chars = CODE_CHARS, duration = 0.6 }: { text: string; className?: string; intro?: boolean; chars?: string; duration?: number }) {
  const [initial] = useState(text);
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<string | null>(intro ? null : initial);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || shown.current === text) return;
    const previous = shown.current;
    shown.current = text;
    let tween: { kill(): void } | undefined;
    let live = true;
    const play = () => {
      const gsap = readyEngine();
      if (!live) return;
      if (!gsap) { el.textContent = text; return; }
      // An intro types in from nothing; a change scrambles from the old text.
      if (previous === null) el.textContent = '';
      tween = gsap.to(el, { duration, ease: 'none', scrambleText: { text, chars, speed: 0.6, revealDelay: duration * 0.25 } });
    };
    if (readyEngine()) play();
    else void loadEngine().then(play);
    return () => {
      live = false;
      tween?.kill();
      el.textContent = text;
      // A remount (React's development double-run included) plays again.
      shown.current = previous;
    };
  }, [text, chars, duration]);

  return <span className={className}><span className="sr-only">{text}</span><span aria-hidden="true" ref={ref}>{initial}</span></span>;
}
