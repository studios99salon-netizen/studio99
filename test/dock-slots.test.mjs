import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dockSlots } from '../src/adaptive/dock-slots.ts';

test('aligns the selected capsule with minimum-width tabs on an inset phone', () => {
  const slots = dockSlots(5, 2, 264, 2.35, 44);
  assert.deepEqual(slots.map(({ width }) => width), [44, 44, 88, 44, 44]);
  assert.equal(slots[2].center, 132);
});

test('preserves the expansion ratio with room to spare and equal widths when nothing is active', () => {
  const slots = dockSlots(5, 4, 320, 2.35, 44);
  assert.ok(Math.abs(slots[4].width / slots[0].width - 2.35) < 1e-12);
  assert.deepEqual(dockSlots(5, -1, 320, 2.35, 44).map(({ width }) => width), [64, 64, 64, 64, 64]);
});
