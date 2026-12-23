'use client';

import { useCallback } from 'react';
import { DotLottieReact, setWasmUrl, type DotLottie } from '@lottiefiles/dotlottie-react';

// Keep the runtime local so the web and installed Android app work without a CDN.
setWasmUrl('/animations/dotlottie-player.wasm');

export default function AttendanceAnimationPlayer({ kind, onReady, onFirstFrame }: { kind: 'approved' | 'loader' | 'clock'; onReady: () => void; onFirstFrame?: () => void }) {
  const ref = useCallback((player: DotLottie | null) => {
    if (!player) return;
    player.addEventListener('load', onReady);
    if (onFirstFrame) {
      const firstFrame = () => {
        player.removeEventListener('render', firstFrame);
        onFirstFrame();
      };
      player.addEventListener('render', firstFrame);
    }
  }, [onReady, onFirstFrame]);
  const src = { approved: 'approved.lottie', loader: 'attendance-loader.lottie', clock: 'shift-clock.json' }[kind];
  return <DotLottieReact className="attendance-animation-canvas" src={`/animations/${src}`} autoplay
    loop={kind !== 'approved'} dotLottieRefCallback={ref} renderConfig={{ devicePixelRatio: 1.5 }} />;
}
