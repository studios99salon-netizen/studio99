import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { whenVisible } from '../src/when-visible.ts';

const original = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver');
let observer;
function installObserver() {
  class FakeObserver {
    constructor(callback) { this.callback = callback; this.disconnected = false; observer = this; }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
    intersect(visible) { this.callback([{ target: this.target, isIntersecting: visible }]); }
  }
  Object.defineProperty(globalThis, 'IntersectionObserver', { configurable: true, writable: true, value: FakeObserver });
}
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'IntersectionObserver', original);
  else delete globalThis.IntersectionObserver;
});

test('off-screen photos are not requested before entering the preload area', () => {
  installObserver();
  let requests = 0;
  whenVisible({}, () => requests++);
  observer.intersect(false);
  assert.equal(requests, 0);
  observer.intersect(true);
  assert.equal(requests, 1);
});

test('scrolling back over a thumbnail does not request its photo twice', () => {
  installObserver();
  let requests = 0;
  whenVisible({}, () => requests++);
  observer.intersect(true);
  observer.intersect(false);
  observer.intersect(true);
  assert.equal(requests, 1);
  assert.equal(observer.disconnected, true);
});

test('leaving the page prevents even a queued visibility callback from starting a request', () => {
  installObserver();
  let requests = 0;
  const cancel = whenVisible({}, () => requests++);
  cancel();
  observer.intersect(true);
  assert.equal(requests, 0);
  assert.equal(observer.disconnected, true);
});

test('browsers without IntersectionObserver still load their photos', () => {
  delete globalThis.IntersectionObserver;
  let requests = 0;
  const cancel = whenVisible({}, () => requests++);
  assert.equal(requests, 1);
  assert.doesNotThrow(cancel);
});
