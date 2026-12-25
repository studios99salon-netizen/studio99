/** Slightly past its mark, then back: a card arriving, not stopping dead. */
const SETTLE = 'cubic-bezier(.3, 1.18, .4, 1)';
/** Give up on the next screen after this long and just fade. */
const WAIT = 700;

const cut = (box: DOMRect, radius: number) =>
  `inset(${box.top}px ${window.innerWidth - box.right}px ${window.innerHeight - box.bottom}px ${box.left}px round ${radius}px)`;

/**
 * Tapping the shift card opens Attendance: the card itself travels down and becomes the slide control there, so one
 * object stays on screen through the change. It is a picture of the card on top of the page and never takes a touch.
 */
export function cardToControl(card: HTMLElement) {
  const root = document.documentElement;
  if (root.dataset.perf === 'lite' || window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof card.animate !== 'function') return;
  const from = cut(card.getBoundingClientRect(), 26);
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = `position:fixed;inset:0;z-index:25;background:#fff;pointer-events:none;clip-path:${from}`;
  document.body.append(layer);
  const started = performance.now();
  let arrived = 0;
  const remove = () => layer.remove();

  const look = () => {
    const target = document.querySelector<HTMLElement>('.slide');
    if (target) {
      target.style.visibility = 'hidden';
      const travel = layer.animate([{ clipPath: from }, { clipPath: cut(target.getBoundingClientRect(), 32) }], { duration: 440, easing: SETTLE, fill: 'forwards' });
      const done = () => { target.style.visibility = ''; remove(); };
      travel.onfinish = done;
      travel.oncancel = done;
      return;
    }
    // Attendance is up without the control (day finished, or still loading): nothing to become, so fade.
    arrived ||= document.querySelector('.attendance-page') ? performance.now() : 0;
    const waited = arrived ? performance.now() - arrived > 90 : performance.now() - started > WAIT;
    if (!waited) { requestAnimationFrame(look); return; }
    layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).onfinish = remove;
  };
  requestAnimationFrame(look);
}
