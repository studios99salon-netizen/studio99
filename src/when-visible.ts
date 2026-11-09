/** Run once when an element is close to view; cancellation also blocks queued callbacks. */
export function whenVisible(target: Element, onVisible: () => void, rootMargin = '200px'): () => void {
  let active = true;
  let observer: IntersectionObserver | undefined;
  const reveal = () => {
    if (!active) return;
    active = false;
    observer?.disconnect();
    onVisible();
  };
  if (typeof IntersectionObserver === 'undefined') {
    reveal();
    return () => {};
  }
  observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) reveal();
  }, { rootMargin });
  observer.observe(target);
  return () => { active = false; observer?.disconnect(); };
}
