import { flushSync } from 'react-dom';

/**
 * How one first-use screen gives way to the next (the `data-move` rules in styles.css):
 * `forward` and `back` push the step sideways like turning a page, `rise` brings the blue screen up, `lower` puts it
 * back down, and `lift` takes it off the top to show the app, as the opening sheet does.
 */
export type Move = 'forward' | 'back' | 'rise' | 'lower' | 'lift';

let latest = 0;

/**
 * Makes a change with that movement. The browser slides two still pictures of the screen, so nothing is laid out or
 * drawn again while it runs. Where that isn't supported, or the phone asks for less motion, the change is immediate.
 */
export function move(kind: Move, change: () => void) {
  const root = document.documentElement;
  if (!document.startViewTransition || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    change();
    return;
  }
  const mine = ++latest;
  root.setAttribute('data-move', kind);
  const transition = document.startViewTransition(async () => {
    flushSync(change);
    // Let what follows the change settle too, such as the bars' colour or the step after a finished one.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  // A newer change, or the phone going to sleep, ends this one early; the screen itself has still changed.
  transition.ready.catch(() => {});
  void transition.finished.catch(() => {}).then(() => { if (mine === latest) root.removeAttribute('data-move'); });
}
