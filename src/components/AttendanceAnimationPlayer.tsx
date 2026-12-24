'use client';

import type { Illustration } from './AttendanceAnimation';
import { useCallback } from 'react';
import { DotLottieReact, setWasmUrl, type DotLottie } from '@lottiefiles/dotlottie-react';

// Keep the runtime local so the web and installed Android app work without a CDN.
setWasmUrl('/animations/dotlottie-player.wasm');

export default function AttendanceAnimationPlayer({ kind, fullScreen, onReady, onFirstFrame, onComplete }: { fullScreen: boolean; kind: 'approved' | 'loader' | Illustration; onComplete?: () => void; onReady: () => void; onFirstFrame?: () => void }) {
  const ref = useCallback((player: DotLottie | null) => {
    if (!player) return;
    player.addEventListener('load', onReady);
    if (onComplete) player.addEventListener('complete', onComplete);
    if (onFirstFrame) {
      const firstFrame = () => {
        player.removeEventListener('render', firstFrame);
        onFirstFrame();
      };
      player.addEventListener('render', firstFrame);
    }
  }, [onReady, onFirstFrame, onComplete]);
  const src = { approved: 'approved.lottie', loader: 'attendance-loader.lottie', clock: 'shift-clock.json', tasks: 'tasks.json', calendar: 'calendar.json', profile: 'profile.json', scissors: 'scissors.json' }[kind];
  return <DotLottieReact className="attendance-animation-canvas" src={`/animations/${fullScreen || kind === 'clock' ? 'pip-' : ''}${src}`} autoplay
    layout={fullScreen ? { fit: 'contain', align: [0.5, 0] } : undefined}
    loop={kind === 'loader'} dotLottieRefCallback={ref} renderConfig={{ devicePixelRatio: fullScreen ? 1 : 1.5 }} />;
}
