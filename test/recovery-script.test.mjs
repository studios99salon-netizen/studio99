import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { MAX_REPAIRS, recoveryScript, RELOADED_KEY, REPAIRED_KEY, RUNNING_FLAG } from '../src/recovery-script.ts';

/** Runs the script in a bare page and returns what a check (the timer, or the app coming back) does. */
function page({ live, running = false, visible = true, reloadedFor }) {
  const store = new Map(reloadedFor ? [[RELOADED_KEY, reloadedFor]] : []);
  const state = { reloads: 0, fetches: 0 };
  let tick;
  const window = { addEventListener() {}, ...(running ? { [RUNNING_FLAG]: true } : {}) };
  vm.runInNewContext(recoveryScript('old'), {
    window,
    document: { visibilityState: visible ? 'visible' : 'hidden', addEventListener() {} },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    location: { reload: () => { state.reloads++; } },
    setInterval: (fn) => { tick = fn; },
    fetch: async () => {
      state.fetches++;
      if (live === undefined) throw new Error('offline');
      return { ok: true, json: async () => ({ build: live }) };
    },
  });
  return { state, check: async () => { tick(); await new Promise((r) => setImmediate(r)); } };
}

test('a page whose app never started loads the fix once it is live, and only once', async () => {
  const p = page({ live: 'fixed' });
  await p.check();
  await p.check();
  assert.equal(p.state.reloads, 1);
});

test('it leaves a running app, a hidden page and the current version alone', async () => {
  for (const options of [{ live: 'fixed', running: true }, { live: 'fixed', visible: false }, { live: 'old' }, { live: 'fixed', reloadedFor: 'fixed' }]) {
    const p = page(options);
    await p.check();
    assert.equal(p.state.reloads, 0, JSON.stringify(options));
  }
});

test('being offline is not an error', async () => {
  const p = page({});
  await p.check();
  assert.deepEqual(p.state, { reloads: 0, fetches: 1 });
});

test('a build without an id gets no script', () => {
  assert.equal(recoveryScript('unknown'), '');
  assert.equal(recoveryScript(undefined), '');
});

const ORIGIN = 'https://studio.test';
const CHUNK = `${ORIGIN}/_next/static/chunks/a.js`;

/** Runs the script in a page where files fail to load. `answers` are the statuses the server gives, in order. */
function brokenPage({ answers = [], running = false, repairs = 0 } = {}) {
  const store = new Map(repairs ? [[REPAIRED_KEY, String(repairs)]] : []);
  const state = { reloads: 0, asked: [] };
  const timers = [];
  let onError;
  vm.runInNewContext(recoveryScript('old'), {
    window: { addEventListener: (type, fn, capture) => { if (type === 'error' && capture) onError = fn; }, ...(running ? { [RUNNING_FLAG]: true } : {}) },
    document: { visibilityState: 'visible', addEventListener() {} },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    location: { origin: ORIGIN, reload: () => { state.reloads++; } },
    setInterval() {},
    setTimeout: (fn) => { timers.push(fn); },
    fetch: async (url, init) => { state.asked.push([url, init.cache]); return { ok: (answers.shift() ?? 200) === 200 }; },
  });
  return {
    state,
    fail: (target) => onError({ target }),
    /** Runs the waiting timers, up to `rounds` times, letting each round's requests finish. */
    run: async (rounds = 1) => { for (let i = 0; i < rounds; i++) { timers.splice(0).forEach((fn) => fn()); await new Promise((r) => setImmediate(r)); } },
  };
}

test('a file saved as missing is fetched past the cache, then the page reloads once', async () => {
  const p = brokenPage();
  p.fail({ src: CHUNK });
  p.fail({ href: `${ORIGIN}/_next/static/chunks/a.css` });
  await p.run(3);
  assert.deepEqual(p.state.asked, [[CHUNK, 'reload'], [`${ORIGIN}/_next/static/chunks/a.css`, 'reload']]);
  assert.equal(p.state.reloads, 1);
});

test('it keeps asking, without reloading, until the file is there', async () => {
  const p = brokenPage({ answers: [404, 404, 200] });
  p.fail({ src: CHUNK });
  await p.run(2);
  assert.equal(p.state.reloads, 0);
  await p.run();
  assert.equal(p.state.reloads, 1);
});

test('a running app gets the file repaired but is not reloaded', async () => {
  const p = brokenPage({ running: true });
  p.fail({ src: CHUNK });
  await p.run();
  assert.equal(p.state.asked.length, 1);
  assert.equal(p.state.reloads, 0);
});

test('it gives up reloading after a few repairs, and ignores other errors', async () => {
  const p = brokenPage({ repairs: MAX_REPAIRS });
  p.fail({ src: CHUNK });
  await p.run();
  assert.equal(p.state.reloads, 0);
  const other = brokenPage();
  for (const target of [{ src: `${ORIGIN}/api/photo` }, { src: 'https://elsewhere.test/_next/static/a.js' }, {}, undefined]) other.fail(target);
  await other.run();
  assert.equal(other.state.asked.length, 0);
});
