export function tabScrollTarget(start: number, end: number, scrollLeft: number, viewportWidth: number): number {
  if (start < scrollLeft) return start;
  if (end > scrollLeft + viewportWidth) return Math.min(start, end - viewportWidth);
  return scrollLeft;
}
