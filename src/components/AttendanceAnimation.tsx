'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Icon from './Icon';
import { perfTier } from '../adaptive/device-profile';

const Player = dynamic(() => import('./AttendanceAnimationPlayer'), { ssr: false });

export type Illustration = `saved-${number}` | 'badge' | 'cake' | 'bloom' | 'sunrise' | 'camera' | 'welcome' | 'clock' | 'calendar' | 'tasks' | 'profile' | 'scissors';
type Kind = 'approved' | 'loader' | Illustration;

/** Decorative motion is loaded only when visible and allowed by the user's motion preference. */
export default function AttendanceAnimation({ kind, onReady, onFirstFrame, staticOnly = false, fullScreen = false }: {
  kind: Kind;
  onReady?: () => void;
  onFirstFrame?: () => void;
  staticOnly?: boolean;
  fullScreen?: boolean;
}) {
  const mascot = fullScreen || kind === 'clock' || kind === 'welcome';
  const asset = (mascot ? 'pip-' : '') + (kind === 'clock' ? 'shift-clock' : kind);
  const decorative = kind !== 'approved' && kind !== 'loader';
  const [finished, setFinished] = useState(false);
  const finish = useCallback(() => setFinished(true), []);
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
    // The tour mounts one small canvas at a time, even on lower-end devices.
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!node || staticOnly || finished || (decorative && (saveData || (!fullScreen && perfTier() === 'lite')))) return;
    let timer: number | undefined;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    const update = () => {
      const covered = decorative && !node.closest('.workspace-tour') && document.querySelector('.workspace-tour[open]');
      const shouldPlay = visible && !motion.matches && !document.hidden && !covered;
      if (!shouldPlay) setReady(false);
      window.clearTimeout(timer);
      if (shouldPlay && decorative) timer = window.setTimeout(() => setActive(true), 350);
      else setActive(shouldPlay);
    };
    const observer = typeof IntersectionObserver === 'undefined' ? null
      : new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); });
    observer?.observe(node);
    if (!observer) { visible = true; update(); }
    motion.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearTimeout(timer); observer?.disconnect(); motion.removeEventListener('change', update); document.removeEventListener('visibilitychange', update); };
  }, [staticOnly, finished, decorative, fullScreen]);

  const showPlayer = active && !staticOnly && !finished;

  return <span ref={container} className={`attendance-animation attendance-animation--${kind}`} aria-hidden="true">
    <span className="attendance-animation-fallback" style={{
      backgroundImage: decorative ? `url(/animations/${asset}.${mascot ? 'svg' : 'webp'})` : undefined,
      visibility: showPlayer && ready ? 'hidden' : 'visible' }}>
      {decorative ? null : kind === 'approved' ? <Icon name="check" size={20} /> : <span className="attendance-animation-placeholder"><i /><i /><i /></span>}
    </span>
    {showPlayer && <Player asset={asset} kind={kind} fullScreen={fullScreen} onComplete={decorative ? finish : undefined} onReady={handleReady} onFirstFrame={onFirstFrame ? handleFirstFrame : undefined} />}
  </span>;
}
