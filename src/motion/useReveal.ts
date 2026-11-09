'use client';

import { useCallback } from 'react';
import { attachMotion, type Trigger } from './engine';
import { PRESETS, STAGGER, type Preset } from './tokens';

export interface RevealOptions {
  preset?: Preset;
  trigger?: Trigger;
  /** Animate the element's direct children one after another instead of the element itself. */
  items?: boolean;
  stagger?: number;
  delay?: number;
  duration?: number;
}

const CLEAR = 'opacity,visibility,transform,filter';

/**
 * Fades an element (or its children) in from a preset start state. Spread the result onto the element:
 * `<section {...useReveal({ preset: 'grow' })}>`. It works for elements that mount later, such as a list that
 * replaces its skeleton once data arrives.
 */
export function useReveal<T extends HTMLElement = HTMLElement>({ preset = 'fade', trigger = 'mount', items = false, stagger = STAGGER.items, delay = 0, duration }: RevealOptions = {}) {
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    return attachMotion(el, (tl, node, gsap) => {
      const targets = items ? Array.from(node.children) : [node];
      if (!targets.length) return;
      const { duration: presetDuration, ...from } = PRESETS[preset];
      gsap.set(targets, { autoAlpha: 0, ...from });
      tl.to(targets, { autoAlpha: 1, x: 0, y: 0, scale: 1, filter: 'blur(0px)', duration: duration ?? presetDuration, stagger, clearProps: CLEAR });
    }, trigger, delay);
  }, [preset, trigger, items, stagger, delay, duration]);
  return { ref, 'data-motion': '' } as const;
}
