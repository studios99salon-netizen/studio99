import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyboardViewport } from '../src/adaptive/keyboard-viewport.ts';

test('restores the dock when Android Back dismisses the keyboard without blurring', () => {
  const full = { width: 412, height: 839 };
  const reduced = { ...full, height: 527 };
  const focused = keyboardViewport(full, full, true);
  assert.equal(focused.open, false);
  const opened = keyboardViewport(focused.resting, reduced, true);
  assert.equal(opened.open, true);
  const dismissed = keyboardViewport(opened.resting, full, true);
  assert.equal(dismissed.open, false);
  assert.equal(keyboardViewport(dismissed.resting, reduced, true).open, true);
});

test('does not hide the dock on small viewport changes, blur, or rotation', () => {
  const full = { width: 412, height: 839 };
  assert.equal(keyboardViewport(full, { ...full, height: 800 }, true).open, false);
  assert.equal(keyboardViewport(full, { ...full, height: 527 }, false).open, false);
  assert.deepEqual(keyboardViewport(full, { width: 839, height: 412 }, true), {
    resting: { width: 839, height: 412 },
    open: false,
  });
});
