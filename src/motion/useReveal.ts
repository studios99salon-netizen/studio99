'use client';

import { useCallback } from 'react';
import { reveal } from './engine';
import { PRESETS, type Preset } from './tokens';

/**
 * Fades an element in from a preset start state. Spread the result onto the element:
 * `<section {...useReveal()}>`. It works for elements that mount later, such as a list that replaces its skeleton once
 * data arrives.
 */
export function useReveal<T extends HTMLElement = HTMLElement>({ preset = 'fade', duration }: { preset?: Preset; duration?: number } = {}) {
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    const { duration: presetDuration, transform } = PRESETS[preset] as { duration: number; transform?: string };
    return reveal(el, { from: transform ? { transform } : undefined, duration: duration ?? presetDuration });
  }, [preset, duration]);
  return { ref, 'data-motion': '' } as const;
}
