import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { recoveryScript, RELOADED_KEY, RUNNING_FLAG } from '../src/recovery-script.ts';

/** Runs the script in a bare page and returns what a check (the timer, or the app coming back) does. */
function page({ live, running = false, visible = true, reloadedFor }) {
  const store = new Map(reloadedFor ? [[RELOADED_KEY, reloadedFor]] : []);
  const state = { reloads: 0, fetches: 0 };
  let tick;
  const window = running ? { [RUNNING_FLAG]: true } : {};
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
