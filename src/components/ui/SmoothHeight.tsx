'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Follows its content's height with a glide instead of a jump, picking up from wherever it is when content changes again. */
export default function SmoothHeight({ children, className }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = outer.current!, content = inner.current!;
    if (typeof ResizeObserver === 'undefined' || typeof box.animate !== 'function') return;
    let height = content.offsetHeight, width = content.offsetWidth;
    let running: Animation | null = null;
    const observer = new ResizeObserver(() => {
      const next = content.offsetHeight, wide = content.offsetWidth;
      if (next === height && wide === width) return;
      const from = running ? box.getBoundingClientRect().height : height;
      const turned = wide !== width;
      height = next;
      width = wide;
      running?.cancel();
      running = null;
      box.style.overflow = '';
      if (turned || document.documentElement.dataset.perf === 'lite' || 'opening' in document.documentElement.dataset || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      box.style.overflow = 'clip';
      const glide = box.animate([{ height: `${from}px` }, { height: `${next}px` }], { duration: 420, easing: 'cubic-bezier(.22, 1, .36, 1)' });
      running = glide;
      glide.onfinish = () => { if (running === glide) { running = null; box.style.overflow = ''; } };
    });
    observer.observe(content);
    return () => { observer.disconnect(); running?.cancel(); };
  }, []);
  return <div ref={outer}><div ref={inner} className={className}>{children}</div></div>;
}
