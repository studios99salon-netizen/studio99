import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyboardViewport } from '../src/adaptive/keyboard-viewport.ts';

test('restores the dock when Android Back dismisses the keyboard without blurring', () => {
  const full = { width: 412, height: 839, screenHeight: 914 };
  const reduced = { ...full, height: 527 };
  const focused = keyboardViewport(full, full, true);
  assert.equal(focused.open, false);
  const opened = keyboardViewport(focused.resting, reduced, true);
  assert.equal(opened.open, true);
  const dismissed = keyboardViewport(opened.resting, full, true);
  assert.equal(dismissed.open, false);
  assert.equal(keyboardViewport(dismissed.resting, reduced, true).open, true);
});

test('does not hide the dock on small viewport changes, blur, or rotation without the keyboard', () => {
  const full = { width: 412, height: 839, screenHeight: 914 };
  assert.equal(keyboardViewport(full, { ...full, height: 800 }, true).open, false);
  assert.equal(keyboardViewport(full, { ...full, height: 527 }, false).open, false);
  assert.equal(keyboardViewport(full, { width: 839, height: 390, screenHeight: 412 }, true).open, false);
});

test('keeps the dock hidden across rotation when the first resized viewport already excludes the keyboard', () => {
  const portrait = { width: 360, height: 613, screenHeight: 675 };
  const opened = keyboardViewport(portrait, { ...portrait, height: 338 }, true);
  const landscape = { width: 637, height: 98, screenHeight: 360 };
  const rotated = keyboardViewport(opened.resting, landscape, true);
  assert.equal(rotated.open, true);
  assert.equal(keyboardViewport(rotated.resting, landscape, true).open, true);
  assert.equal(keyboardViewport(rotated.resting, { ...landscape, height: 308 }, true).open, false);
});
