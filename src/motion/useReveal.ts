'use client';

import { useCallback } from 'react';
import { perfTier } from '../adaptive/device-profile';
import { reveal, type Trigger } from './engine';
import { PRESETS, STAGGER, type Preset } from './tokens';

interface RevealOptions {
  preset?: Preset;
  trigger?: Trigger;
  /** Animate the element's direct children one after another instead of the element itself. */
  items?: boolean;
  stagger?: number;
  delay?: number;
  duration?: number;
}

/**
 * Fades an element (or its children) in from a preset start state. Spread the result onto the element:
 * `<section {...useReveal({ preset: 'grow' })}>`. It works for elements that mount later, such as a list that
 * replaces its skeleton once data arrives.
 */
export function useReveal<T extends HTMLElement = HTMLElement>({ preset = 'fade', trigger = 'mount', items = false, stagger = STAGGER.items, delay = 0, duration }: RevealOptions = {}) {
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    const { duration: presetDuration, filter, transform } = PRESETS[preset] as { duration: number; filter?: string; transform?: string };
    // Blur re-rasterises every frame; budget phones get the same move without it.
    const blur = filter && perfTier() === 'full' ? filter : null;
    return reveal(el, items ? Array.from(el.children) : [el], {
      from: { ...(transform ? { transform } : {}), ...(blur ? { filter: blur } : {}) },
      duration: duration ?? presetDuration, delay, stagger,
    }, trigger);
  }, [preset, trigger, items, stagger, delay, duration]);
  return { ref, 'data-motion': '' } as const;
}
