import { whenVisible } from '../when-visible';
import { BOOT_CLASS, DUR, EASE, ENTER_MARGIN } from './tokens';

export type Trigger = 'mount' | 'visible';

/** Headings fade as a unit. Leave the text visible until it reaches the viewport. */
export function reveal(el: Element, trigger: Trigger, delay: number) {
  document.documentElement.classList.remove(BOOT_CLASS);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof el.animate !== 'function') return;
  let animation: Animation | undefined;
  const play = () => {
    animation = el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: DUR.base * 1000, delay: delay * 1000, easing: EASE, fill: 'backwards',
    });
  };
  const stop = trigger === 'visible' ? whenVisible(el, play, ENTER_MARGIN) : undefined;
  if (trigger === 'mount') play();
  return () => {
    stop?.();
    animation?.cancel();
  };
}
