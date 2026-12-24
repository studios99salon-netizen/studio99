'use client';

import type { Illustration } from './AttendanceAnimation';
import { useCallback } from 'react';
import { DotLottieReact, setWasmUrl, type DotLottie } from '@lottiefiles/dotlottie-react';

// Keep the runtime local so the web and installed Android app work without a CDN.
setWasmUrl('/animations/dotlottie-player.wasm');

export default function AttendanceAnimationPlayer({ asset, kind, fullScreen, onReady, onFirstFrame, onComplete }: { asset: string; fullScreen: boolean; kind: 'approved' | 'loader' | Illustration; onComplete?: () => void; onReady: () => void; onFirstFrame?: () => void }) {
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
  const extension = kind === 'approved' || kind === 'loader' ? 'lottie' : 'json';
  const file = kind === 'loader' ? 'attendance-loader' : asset;
  return <DotLottieReact className="attendance-animation-canvas" src={`/animations/${file}.${extension}`} autoplay
    layout={fullScreen ? { fit: 'contain', align: [0.5, 0] } : undefined}
    loop={kind === 'loader'} dotLottieRefCallback={ref} renderConfig={{ devicePixelRatio: fullScreen ? 1 : 1.5 }} />;
}
