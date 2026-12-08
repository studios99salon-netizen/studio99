/**
 * Gives an element its own GPU layer while a gesture moves it, and takes it away again at rest.
 *
 * Swipe back and pull to refresh move the whole page column by writing `translate` or `transform` on every frame.
 * Without a layer of its own the browser repaints and re-rasterises the full column each frame (measured: 528 tile
 * rasters for one short swipe back), which budget Android GPUs cannot keep up with. With `will-change` the column is
 * rasterised once and the compositor only moves it. Kept off at rest: a page-sized layer costs GPU memory.
 *
 * Several gestures can hold the same element; the layer stays while any of them does.
 */
const holders = new WeakMap<HTMLElement, Set<string>>();

export function lift(el: HTMLElement, holder: string, on: boolean) {
  let set = holders.get(el);
  if (!set) { set = new Set(); holders.set(el, set); }
  const before = set.size;
  if (on) set.add(holder); else set.delete(holder);
  if ((before === 0) !== (set.size === 0)) el.style.willChange = set.size ? 'transform, translate' : '';
}
