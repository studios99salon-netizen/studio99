import { registerPlugin } from '@capacitor/core';

/** The Android side of the blue (Opening.java): the opening sheet, and the phone's bars around a blue screen. */
export const opening = registerPlugin<{
  finish(card: { x?: number; y?: number; width?: number; height?: number; radius?: number }): Promise<void>;
  bars(options: { blue: boolean }): Promise<void>;
}>('Opening');
