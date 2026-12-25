import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { launchScript, takeEarly } from '../src/launch.ts';

/** Runs the head script against a small stand-in for the browser and returns what it asked for. */
function launch({ user, token = 'session', path = '/', opened = false }) {
  const asked = [], attributes = [];
  const local = new Map(Object.entries({ ...(token && { 'studio99.token': token }), ...(user && { 'studio99.user': JSON.stringify(user) }) }));
  const window = {};
  new Function('window', 'document', 'sessionStorage', 'localStorage', 'location', 'fetch', launchScript)(
    window, { documentElement: { setAttribute: (name) => attributes.push(name) } },
    { getItem: () => (opened ? '1' : null) }, { getItem: (key) => local.get(key) ?? null }, { pathname: path },
    (url, init) => { asked.push(url); assert.equal(init.headers.Authorization, `Bearer ${token}`); return Promise.resolve(url); });
  globalThis.window = window;
  return { asked, attributes };
}
afterEach(() => { delete globalThis.window; });

test('asks for the first screen of the person who is signed in', () => {
  const owner = launch({ user: { role: 'admin' } }).asked;
  assert.ok(owner.includes('/api/admin/attendance') && !owner.includes('/api/tasks'));
  const staff = launch({ user: { role: 'staff', access: 'staff' } }).asked;
  assert.ok(staff.includes('/api/tasks') && !staff.some((path) => path.startsWith('/api/admin')));
  assert.ok(!launch({ user: { role: 'staff', access: 'manager' } }).asked.some((path) => path.startsWith('/api/admin')));
});

test('asks for nothing when signed out or on another screen', () => {
  assert.deepEqual(launch({ user: null, token: '' }).asked, []);
  assert.deepEqual(launch({ user: { role: 'admin' }, path: '/login/' }).asked, []);
});

test('holds the entrances only on the first load', () => {
  assert.deepEqual(launch({ user: null }).attributes, ['data-opening']);
  assert.deepEqual(launch({ user: null, opened: true }).attributes, []);
});

test('hands an answer out once, and only to the same session', async () => {
  launch({ user: { role: 'admin' } });
  assert.equal(takeEarly('/api/auth/me', 'someone else'), undefined);
  assert.equal(await takeEarly('/api/auth/me', 'session'), '/api/auth/me');
  assert.equal(takeEarly('/api/auth/me', 'session'), undefined);
});

test('drops an answer that has gone stale', () => {
  launch({ user: { role: 'admin' } });
  globalThis.window.__early.at -= 9000;
  assert.equal(takeEarly('/api/auth/me', 'session'), undefined);
});
