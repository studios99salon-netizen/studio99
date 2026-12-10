export type DockSlot = { center: number; width: number };

export function dockSlots(count: number, active: number, trackWidth: number, grow: number, minimum: number): DockSlot[] {
  const closed = Math.max(minimum, trackWidth / (active < 0 ? count : count - 1 + grow));
  const open = Math.max(minimum, trackWidth - (count - 1) * closed);
  let left = 0;
  return Array.from({ length: count }, (_, i) => {
    const width = i === active ? open : closed;
    const center = left + width / 2;
    left += width;
    return { center, width };
  });
}
