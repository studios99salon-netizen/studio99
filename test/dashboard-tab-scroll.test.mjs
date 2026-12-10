import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tabScrollTarget } from '../src/screens/dashboard/tab-scroll.ts';

test('reveals the active dashboard tab on initial load and when the viewport shrinks', () => {
  assert.equal(tabScrollTarget(468, 608, 0, 328), 280);
  assert.equal(tabScrollTarget(468, 608, 280, 270), 338);
});

test('scrolls back for earlier tabs and leaves visible tabs in place', () => {
  assert.equal(tabScrollTarget(110, 220, 280, 270), 110);
  assert.equal(tabScrollTarget(225, 330, 110, 270), 110);
});

test('keeps the start of a tab visible if the viewport is narrower than it is', () => {
  assert.equal(tabScrollTarget(468, 608, 300, 90), 468);
});
