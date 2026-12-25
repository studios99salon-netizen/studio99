'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Icon from './Icon';

const Player = dynamic(() => import('./AttendanceAnimationPlayer'), { ssr: false });

/** The saving and saved marks. They move only while visible and allowed by the user's motion preference. */
export default function AttendanceAnimation({ kind }: { kind: 'approved' | 'loader' }) {
  const container = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState(false);
  const [ready, setReady] = useState(false);
  const handleFirstFrame = useCallback(() => setReady(true), []);

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    const update = () => {
      const shouldPlay = visible && !motion.matches && !document.hidden;
      if (!shouldPlay) setReady(false);
      setActive(shouldPlay);
    };
    const observer = typeof IntersectionObserver === 'undefined' ? null
      : new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); });
    observer?.observe(node);
    if (!observer) { visible = true; update(); }
    motion.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => { observer?.disconnect(); motion.removeEventListener('change', update); document.removeEventListener('visibilitychange', update); };
  }, []);

  return <span ref={container} className={`attendance-animation attendance-animation--${kind}`} aria-hidden="true">
    <span className="attendance-animation-fallback" style={{ visibility: active && ready ? 'hidden' : 'visible' }}>
      {kind === 'approved' ? <Icon name="check" size={20} /> : <span className="attendance-animation-placeholder"><i /><i /><i /></span>}
    </span>
    {active && <Player kind={kind} onFirstFrame={handleFirstFrame} />}
  </span>;
}
