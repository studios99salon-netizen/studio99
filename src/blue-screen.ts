'use client';

import { useLayoutEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { opening } from './opening';

let screens = 0;
let shown = false;

/** After the current render, so going from one blue screen to the next changes nothing. */
function sync() {
  queueMicrotask(() => {
    const blue = screens > 0;
    if (blue === shown) return;
    shown = blue;
    document.documentElement.toggleAttribute('data-blue', blue);
    if (Capacitor.isNativePlatform()) void opening.bars({ blue }).catch(() => { /* an app from before this existed */ });
  });
}

/** Fills the whole phone with the app's blue, its status and navigation bars too. Pair with the `blue-page` class. */
export function useBlueScreen(on = true) {
  useLayoutEffect(() => {
    if (!on) return;
    screens += 1;
    sync();
    return () => { screens -= 1; sync(); };
  }, [on]);
}
