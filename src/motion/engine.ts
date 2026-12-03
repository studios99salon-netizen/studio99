import type { gsap as GsapInstance } from 'gsap';
import { whenVisible } from '../when-visible';
import { BOOT_CLASS, DUR, EASE, ENTER_MARGIN } from './tokens';

/**
 * The motion engine: GSAP plus ScrambleText, loaded once after hydration so it never sits in startup JavaScript.
 *
 * Every behaviour follows one pattern. `build` puts the element into its hidden start state with `gsap.set` and adds
 * the reveal to a timeline. The timeline plays on mount, or the first time the element's top reaches 90% of the
 * viewport. Everything is reverted on unmount, and nothing runs when the person prefers reduced motion.
 */
export type Gsap = typeof GsapInstance;
export type Timeline = ReturnType<Gsap['timeline']>;
export type Trigger = 'mount' | 'visible';
export type Build<T extends Element> = (tl: Timeline, el: T, gsap: Gsap) => void;

let engine: Gsap | null = null;
let loading: Promise<Gsap | null> | null = null;

export const reducedMotion = () => typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Lifts the pre-paint hiding the head script applies (see `theme-script.ts`). */
const release = () => document.documentElement.classList.remove(BOOT_CLASS);

export function loadEngine(): Promise<Gsap | null> {
  if (reducedMotion()) {
    release();
    return Promise.resolve(null);
  }
  loading ??= Promise.all([import('gsap'), import('gsap/ScrambleTextPlugin')]).then(([{ gsap }, { ScrambleTextPlugin }]) => {
    gsap.registerPlugin(ScrambleTextPlugin);
    gsap.defaults({ ease: EASE, duration: DUR.base });
    engine = gsap;
    // Elements waiting on the engine set their own start state in this same microtask turn, before the next paint.
    release();
    return gsap;
  }).catch(() => {
    // Offline or a failed chunk: show everything as-is and try again next time.
    loading = null;
    release();
    return null;
  });
  return loading;
}

/** The engine when it has already loaded and motion is allowed, for synchronous use before paint. */
export const readyEngine = (): Gsap | null => (engine && !reducedMotion() ? engine : null);

/** Runs `build` against `el` once the engine is ready and plays it on `trigger`. Returns the cleanup. */
export function attachMotion<T extends Element>(el: T, build: Build<T>, trigger: Trigger = 'mount', delay = 0): () => void {
  let live = true;
  let stopWatching = () => {};
  let ctx: ReturnType<Gsap['context']> | undefined;
  // Mounted before the engine has loaded (after the head script's backstop lifted): keep the element hidden until
  // its start state is set, so it never shows, vanishes and then animates in.
  const waiting = el instanceof HTMLElement && !readyEngine() && !reducedMotion() ? el : null;
  if (waiting) waiting.style.visibility = 'hidden';
  const run = (gsap: Gsap | null) => {
    if (waiting) waiting.style.visibility = '';
    if (!live || !gsap || reducedMotion()) return;
    ctx = gsap.context(() => {
      const tl = gsap.timeline({ paused: true, delay });
      build(tl, el, gsap);
      if (trigger === 'mount') tl.play();
      else stopWatching = whenVisible(el, () => tl.play(), ENTER_MARGIN);
    }, el);
  };
  const ready = readyEngine();
  if (ready) run(ready);
  else void loadEngine().then(run);
  return () => {
    live = false;
    if (waiting) waiting.style.visibility = '';
    stopWatching();
    ctx?.revert();
  };
}

/** Reads a custom property from an element's computed style, falling back when it is not set. */
export const cssVar = (el: Element, name: string, fallback: string) => getComputedStyle(el).getPropertyValue(name).trim() || fallback;
