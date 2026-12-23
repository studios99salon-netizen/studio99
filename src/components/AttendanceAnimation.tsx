'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Icon from './Icon';

const Player = dynamic(() => import('./AttendanceAnimationPlayer'), { ssr: false });

type Kind = 'approved' | 'loader' | 'clock';

/** Decorative motion is loaded only when visible and allowed by the user's motion preference. */
export default function AttendanceAnimation({ kind, onReady, onFirstFrame, staticOnly = false }: {
  kind: Kind;
  onReady?: () => void;
  onFirstFrame?: () => void;
  staticOnly?: boolean;
}) {
  const container = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState(false);
  const [ready, setReady] = useState(false);

  const handleReady = useCallback(() => {
    if (!onFirstFrame) setReady(true);
    onReady?.();
  }, [onFirstFrame, onReady]);
  const handleFirstFrame = useCallback(() => {
    setReady(true);
    onFirstFrame?.();
  }, [onFirstFrame]);

  useEffect(() => {
    const node = container.current;
    if (!node || staticOnly) return;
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
  }, [staticOnly]);

  const showPlayer = active && !staticOnly;

  return <span ref={container} className={`attendance-animation attendance-animation--${kind}`} aria-hidden="true">
    <span className="attendance-animation-fallback" style={{ visibility: showPlayer && ready ? 'hidden' : 'visible' }}>
      {kind === 'clock' ? null : kind === 'approved' ? <Icon name="check" size={20} /> : <span className="attendance-animation-placeholder"><i /><i /><i /></span>}
    </span>
    {showPlayer && <Player kind={kind} onReady={handleReady} onFirstFrame={onFirstFrame ? handleFirstFrame : undefined} />}
  </span>;
}
