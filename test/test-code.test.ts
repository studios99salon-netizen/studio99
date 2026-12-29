import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { EMBEDDING_SIZE, SCAN_POSES } from '../src/face-scan';
import { TERMS_VERSION } from '../src/consent';
import { database } from '../worker/db';
import worker from '../worker/index';
import { mongo } from '../worker/mongo';
import { clearTests, TEST_DATABASE, testEnv } from '../worker/test-code';
import { db, insertSite, resetDb } from './db';

const CODE = '04821';
const bindings = { ...env, FACE_CHECK_MODE: 'basic', TEST_CODE: CODE } as unknown as Env;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 0xff, 0xd9]);
const face = Array.from({ length: EMBEDDING_SIZE }, (_, i) => Math.sin(i * 12.9898));
let network = 0;

async function call(path: string, init: RequestInit = {}, token?: string, on: Env = bindings) {
  const headers = new Headers({ 'CF-Connecting-IP': `198.51.100.${network}` });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://example.test${path}`, { ...init, headers }) as Parameters<typeof worker.fetch>[0], on, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
const post = (path: string, body: object | FormData, token?: string, on?: Env) =>
  call(path, { method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body) }, token, on);
const join = (name: string) => post('/api/signup/register', { code: CODE, name, age: 24, gender: 'male', start: '09:00', end: '18:00' });
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.append('photo', new File([JPEG], 'face.jpg', { type: 'image/jpeg' }));
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};

// Uses the studio99_code_test schema on Neon's dev branch, or the run's own one (vitest.config.ts). Testers' own data is on the main branch.
describe('the test code', () => {
  beforeEach(async () => {
    network++;
    await resetDb();
    await clearTests(bindings);
    await insertSite('Office', 12.9716, 77.5946);
  });

  it('works again and again, and records nothing in the real database', async () => {
    const enter = () => post('/api/signup/code', { code: CODE });
    expect(await (await enter()).json()).toEqual({ setup: true, name: '', branch: 'Test salon' });
    const joined = await join('Tester');
    expect(joined.status).toBe(201);
    const { token, user } = await joined.json() as { token: string; user: { id: number; role: string } };
    expect(token).toMatch(/^test\./);
    expect(user.role).toBe('staff');
    // A second phone.
    expect((await enter()).status).toBe(200);
    const other = await (await join('Tester two')).json() as { user: { id: number } };
    expect(other.user.id).not.toBe(user.id);
    expect((await call('/api/auth/me', {}, token)).status).toBe(200);

    expect((await call('/api/consent', { method: 'PUT', body: JSON.stringify({ terms: TERMS_VERSION, face: true, location: true }) }, token)).status).toBe(200);
    const scan = await post('/api/attendance/face', form({ embeddings: JSON.stringify(SCAN_POSES.map(() => face)), real: '0.99', live: '0.99' }), token);
    expect(await scan.json()).toEqual({ faceEnrolled: true });
    // Delhi: far from every branch.
    const punch = () => form({ lat: '28.6139', lng: '77.209', accuracy: '15', faceScore: '0.95', embeddings: JSON.stringify([face]), real: '0.99', live: '0.99' });
    const checkedIn = await post('/api/attendance/check-in', punch(), token);
    const { record } = await checkedIn.json() as { record: { id: number; siteName: string; distanceM: number } };
    expect(record).toMatchObject({ siteName: 'Test salon', distanceM: 0 });
    expect(await (await call('/api/attendance/today', {}, token)).json()).toMatchObject({ test: true, faceCheck: 'basic', faceEnrolled: true, record: { id: record.id } });
    expect((await call(`/api/attendance/photo/${record.id}`, {}, token)).status).toBe(200);
    expect((await post('/api/attendance/check-out', punch(), token)).status).toBe(200);
    expect((await call('/api/admin/attendance', {}, token)).status).toBe(403);

    for (const name of ['users', 'sessions', 'attendance', 'attendance_faces', 'audit_log', 'login_failures', 'employee_codes'] as const) {
      expect(await db()[name].count({}), name).toBe(0);
    }
    const photos = (await env.PHOTOS.list()).objects.map((o) => o.key).filter((key) => key.includes(`/${user.id}-`));
    expect(photos.length).toBe(3);
    expect(photos.every((key) => key.startsWith('code-test/'))).toBe(true);

    await clearTests(bindings);
    expect(await database(testEnv(bindings)).users.count({})).toBe(0);
    expect((await env.PHOTOS.list({ prefix: 'code-test/' })).objects).toEqual([]);
    expect((await call('/api/auth/me', {}, token)).status).toBe(401);
    expect(await db().sites.count({})).toBe(1);
  });

  it('never opens the live schema, however the database is named', async () => {
    const live = { ...bindings, DATABASE_SCHEMA: 'studio99', MONGODB_DB: 'studio99' } as unknown as Env;
    const schemaOf = async (on: Env) => JSON.parse((await mongo(on).dump()).json).database;
    expect(await schemaOf(testEnv(live))).toBe(TEST_DATABASE);
    // Even if only the older name is switched.
    expect(await schemaOf({ ...live, MONGODB_DB: TEST_DATABASE } as unknown as Env)).toBe(TEST_DATABASE);
  });

  it('needs the secret, and one that starts with 0', async () => {
    const without = { ...bindings, TEST_CODE: undefined } as unknown as Env;
    expect((await post('/api/signup/code', { code: CODE }, undefined, without)).status).toBe(401);
    // A secret that could be an employee's code is ignored.
    const clash = { ...bindings, TEST_CODE: '34821' } as unknown as Env;
    expect((await post('/api/signup/code', { code: '34821' }, undefined, clash)).status).toBe(401);
    expect((await post('/api/signup/code', { code: '04822' })).status).toBe(401);
    expect((await call('/api/auth/me', {}, 'test.made-up')).status).toBe(401);
  });
});
