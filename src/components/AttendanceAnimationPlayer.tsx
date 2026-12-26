'use client';

import { useCallback } from 'react';
import { DotLottieReact, setWasmUrl, type DotLottie } from '@lottiefiles/dotlottie-react';

// Keep the runtime local so the web and installed Android app work without a CDN.
setWasmUrl('/animations/dotlottie-player.wasm');

export default function AttendanceAnimationPlayer({ kind, onFirstFrame }: { kind: 'approved' | 'loader'; onFirstFrame: () => void }) {
  const ref = useCallback((player: DotLottie | null) => {
    if (!player) return;
    const firstFrame = () => {
      player.removeEventListener('render', firstFrame);
      onFirstFrame();
    };
    player.addEventListener('render', firstFrame);
  }, [onFirstFrame]);
  return <DotLottieReact className="attendance-animation-canvas" src={`/animations/${kind === 'loader' ? 'attendance-loader' : kind}.lottie`} autoplay
    loop={kind === 'loader'} dotLottieRefCallback={ref} renderConfig={{ devicePixelRatio: 1.5 }} />;
}
