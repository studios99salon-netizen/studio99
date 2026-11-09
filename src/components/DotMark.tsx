'use client';

import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { attachMotion, readyEngine } from '../motion/engine';

/** 5×7 glyphs on a 17×7 field (one blank column between letters). */
const S = ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'];
const NINE = ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'];
const HEART = ['.##...##.', '####.####', '#########', '.#######.', '..#####..', '...###...', '....#....'];

const COLS = 19;
const ROWS = 9;
const CELL = 10;

function field(shape: 'mark' | 'heart'): Set<string> {
  const on = new Set<string>();
  const stamp = (glyph: string[], x0: number) => glyph.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') on.add(`${x0 + x},${y + 1}`); }));
  if (shape === 'heart') stamp(HEART, 5);
  else { stamp(S, 1); stamp(NINE, 7); stamp(NINE, 13); }
  return on;
}

/**
 * The Studio99 pixel mark: a grid of grey dots with the letters lit in blue. It flickers on like a pixel display,
 * dots swell and flare bright blue under the pointer, and a tap swaps the mark for a heart. Decorative only.
 */
export default function DotMark({ className = '' }: { className?: string }) {
  const [shape, setShape] = useState<'mark' | 'heart'>('mark');
  const on = useMemo(() => field(shape), [shape]);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const svg = useRef<SVGSVGElement>(null);
  const scaleTo = useRef<((value: number) => void)[]>([]);

  // Flicker on: every dot starts at a random brightness and snaps (steps, not fades) to full.
  useLayoutEffect(() => {
    const el = svg.current;
    if (!el) return;
    return attachMotion(el, (tl, node, gsap) => {
      const circles = Array.from(node.querySelectorAll('circle'));
      gsap.set(circles, { opacity: () => gsap.utils.random(0, 0.5), transformOrigin: '50% 50%' });
      tl.to(circles, { opacity: 1, duration: 0.6, ease: 'steps(2)', stagger: { each: 0.004, from: 'random' }, clearProps: 'opacity' });
      scaleTo.current = circles.map((circle) => gsap.quickTo(circle, 'scale', { duration: 0.2, ease: 'power2.out' }));
    }, 'visible');
  }, []);

  const light = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const cx = ((event.clientX - box.left) / box.width) * COLS - .5;
    const cy = ((event.clientY - box.top) / box.height) * ROWS - .5;
    // Ripple: dots near the pointer swell by distance.
    if (readyEngine()) scaleTo.current.forEach((to, i) => to(1 + .5 * Math.max(0, 1 - Math.hypot((i % COLS) - cx, Math.floor(i / COLS) - cy) / 2.5)));
    for (let y = Math.floor(cy - 1); y <= Math.ceil(cy + 1); y++) {
      for (let x = Math.floor(cx - 1); x <= Math.ceil(cx + 1); x++) {
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS || Math.hypot(x - cx, y - cy) > 1.25) continue;
        const dot = dots.current[y * COLS + x];
        if (!dot || dot.classList.contains('lit')) continue;
        dot.classList.add('lit');
        window.setTimeout(() => dot.classList.remove('lit'), 140);
      }
    }
  };

  const settle = () => { if (readyEngine()) scaleTo.current.forEach((to) => to(1)); };

  return <svg ref={svg} className={`dot-mark ${className}`} viewBox={`0 0 ${COLS * CELL} ${ROWS * CELL}`} role="img" aria-label="Studio99" data-motion=""
    onPointerMove={light} onPointerLeave={settle} onClick={() => setShape((s) => (s === 'mark' ? 'heart' : 'mark'))}>
    {Array.from({ length: ROWS * COLS }, (_, i) => {
      const x = i % COLS;
      const y = Math.floor(i / COLS);
      return <circle key={i} ref={(el) => { dots.current[i] = el; }} cx={x * CELL + CELL / 2} cy={y * CELL + CELL / 2} r={3.3} className={on.has(`${x},${y}`) ? 'on' : undefined} />;
    })}
  </svg>;
}
