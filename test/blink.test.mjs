import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blinkWatch } from '../src/blink.ts';

/** Feeds scores 33 ms apart and says on which frame the blink was accepted, or -1. */
const blinkAt = (eyes, scores, gap = 33) => scores.findIndex((score, i) => eyes.read(score, 1000 + i * gap));
const hold = (score, frames) => Array(frames).fill(score);

test('accepts eyes that close and open again, and nothing less', () => {
  assert.equal(blinkAt(blinkWatch(0.1, 1000), [0.1, 0.5, 0.7, 0.4, 0.15]), 4);
  assert.equal(blinkAt(blinkWatch(0.1, 1000), hold(0.1, 90)), -1);
  assert.equal(blinkAt(blinkWatch(0.1, 1000), [0.1, 0.3, 0.37, 0.3, 0.1]), -1);
  assert.equal(blinkAt(blinkWatch(0.1, 1000), [0.1, ...hold(0.7, 20)]), -1);
});

test('still sees the blink when the first frames caught the eyes unusually wide', () => {
  // Open eyes settle at 0.2, above the 0.14 that a 0.02 start asks for.
  assert.notEqual(blinkAt(blinkWatch(0.02, 1000), [0.2, 0.7, 0.75, 0.2, 0.2]), -1);
});

test('still sees the blink when the first frames caught the eyes half shut', () => {
  // From a 0.33 start a blink would have to pass 0.55; this person's reaches 0.5.
  assert.notEqual(blinkAt(blinkWatch(0.33, 1000), [...hold(0.1, 12), 0.45, 0.5, 0.15]), -1);
});

test('a steady face that drifts a little never counts', () => {
  const drift = Array.from({ length: 300 }, (_, i) => 0.25 + 0.1 * Math.sin(i / 7));
  assert.equal(blinkAt(blinkWatch(0.25, 1000), drift), -1);
});

test('the eyes must open soon after closing, in one unbroken look', () => {
  // Closed, then half shut for over a second, then open.
  assert.equal(blinkAt(blinkWatch(0.1, 1000), [0.6, ...hold(0.36, 40), 0.1]), -1);
  const eyes = blinkWatch(0.1, 1000);
  eyes.read(0.7, 0);
  assert.equal(eyes.closed, true);
  eyes.reset();
  assert.equal(eyes.read(0.1, 33), false);
});

test('reports the scores for the logs', () => {
  const eyes = blinkWatch(0.1);
  eyes.read(0.34, 0);
  assert.deepEqual(eyes.reading, { open: 0.1, highest: 0.34 });
});
