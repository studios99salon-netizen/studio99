import { createExecutionContext, env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_FACE_MODEL, EMBEDDING_SIZE, faceClarity, faceSimilarity, LEARNED_ENOUGH, MIN_LEARN, SCAN_POSES } from '../src/face-scan';
import { AVERAGE_FACE } from '../src/face-average';
import { FRAME_COUNT, type LivenessResult, type LivenessStep } from '../src/liveness';
import { hashPassword } from '../worker/crypto';
import { forgetPolicy } from '../worker/settings';
import { signOutSharers } from '../worker/codes';
import { app } from '../worker/index';
import { EMBEDDING, withFaceTicket } from './face-fixture';
import { db, insertAttendance, insertSite, insertUser, resetDb } from './db';

const OFFICE = { lat: 12.9716, lng: 77.5946 };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 0xff, 0xd9]);

async function addUser(email: string, password: string, role: 'admin' | 'staff' = 'staff') {
  const { hash, salt } = await hashPassword(password);
  await insertUser({ email, hash, salt, role });
}

const call = (path: string, init: RequestInit = {}, token?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  // Each call looks like a different device unless a test pins the IP (the login limiter is per IP).
  if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`);
  return app.request(path, { ...init, headers }, env);
};

async function login(email: string, password: string): Promise<string> {
  const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

function checkInForm(over: Partial<Record<string, string>> = {}, photo: Uint8Array = JPEG) {
  const f = new FormData();
  f.append('photo', new File([photo], 'selfie.jpg', { type: 'image/jpeg' }));
  const fields = { lat: String(OFFICE.lat), lng: String(OFFICE.lng), accuracy: '15', ...over };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) f.append(k, v);
  return f;
}

/** A stand-in 1024-number face embedding: the part every face shares plus noise. Each seed is a different person. */
function faceVector(seed: number): number[] {
  let x = seed * 2654435761 % 4294967296;
  const own = Array.from({ length: EMBEDDING_SIZE }, () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return (x / 4294967296 - 0.5) * 2;
  });
  const shared = faceClarity(AVERAGE_FACE);
  const scale = Math.sqrt(1 - shared ** 2) / faceClarity(own);
  return own.map((v, i) => 11 * (AVERAGE_FACE[i] + v * scale));
}
/** The same person in another frame: tiny differences only. */
const nudge = (v: number[], seed: number) => v.map((n, i) => n + (((i * 31 + seed * 17) % 7) - 3) * 0.004);

function scanForm(poses: number[][], scores: Record<string, string>) {
  const f = new FormData();
  f.append('photo', new File([JPEG], 'face.jpg', { type: 'image/jpeg' }));
  f.append('embeddings', JSON.stringify(poses));
  for (const [k, v] of Object.entries(scores)) f.append(k, v);
  return f;
}

beforeEach(async () => {
  await resetDb();
  forgetPolicy();
  await addUser('admin@studio99.test', 'admin-pass-1', 'admin');
  await addUser('staff@studio99.test', 'staff-pass-1');
  await insertSite('Office', OFFICE.lat, OFFICE.lng, 150);
});

it('saves usual hours for this employee only and leaves salon rules intact', async () => {
  const staff = await login('staff@studio99.test', 'staff-pass-1');
  const admin = await login('admin@studio99.test', 'admin-pass-1');
  const save = (start: string, end: string) => call('/api/attendance/hours', {
    method: 'POST', body: JSON.stringify({ start, end, userId: 1 }),
  }, staff);
  const today = async (token: string) => (await call('/api/attendance/today', {}, token)).json() as Promise<{ rules: unknown }>;
  const { rules } = await today(staff);
  expect((await save('25:00', '06:00')).status).toBe(400);
  expect((await save('09:00', '09:00')).status).toBe(400);
  expect((await save('21:00', '06:00')).status).toBe(200);
  expect(await today(staff)).toMatchObject({ usualHours: { start: '21:00', end: '06:00' }, rules, record: null });
  expect(await today(admin)).toMatchObject({ usualHours: null });
});

describe('auth', () => {
  it('rejects a wrong password and accepts the right one', async () => {
    const bad = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'staff@studio99.test', password: 'nope' }) });
    expect(bad.status).toBe(401);
    const token = await login('STAFF@studio99.test', 'staff-pass-1');
    const me = await call('/api/auth/me', {}, token);
    expect(((await me.json()) as { user: { role: string } }).user.role).toBe('staff');
  });

  it('locks out after repeated failures', async () => {
    for (let i = 0; i < 8; i++) {
      await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'staff@studio99.test', password: 'wrong' }) });
    }
    const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'staff@studio99.test', password: 'staff-pass-1' }) });
    expect(res.status).toBe(429);
  });

  it('signs in with a username the admin sets, and still with the email', async () => {
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    const { users } = await (await call('/api/admin/users', {}, admin)).json() as { users: { id: number; email: string }[] };
    const adminId = users.find((u) => u.email === 'admin@studio99.test')!.id;
    const staffId = users.find((u) => u.email === 'staff@studio99.test')!.id;
    const patch = (id: number, body: unknown) => call(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }, admin);

    expect((await patch(adminId, { username: 'a b' })).status).toBe(400);
    const set = await patch(adminId, { username: ' Owner ' });
    expect(set.status).toBe(200);
    expect(((await set.json()) as { user: { username: string } }).user.username).toBe('owner');
    expect((await patch(staffId, { username: 'owner' })).status).toBe(409);

    const byName = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: 'OWNER', password: 'admin-pass-1' }) });
    expect(byName.status).toBe(200);
    const wrong = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: 'owner', password: 'nope' }) });
    expect(wrong.status).toBe(401);
    expect(((await wrong.json()) as { error: string }).error).toBe('Wrong username or password');
    expect((await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: 'admin@studio99.test', password: 'admin-pass-1' }) })).status).toBe(200);

    expect((await patch(adminId, { username: '' })).status).toBe(200);
    expect((await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: 'owner', password: 'admin-pass-1' }) })).status).toBe(401);
  });

  it('logout invalidates the session', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    await call('/api/auth/logout', { method: 'POST' }, token);
    expect((await call('/api/auth/me', {}, token)).status).toBe(401);
  });

  it('blocks staff from admin routes', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    expect((await call('/api/admin/users', {}, token)).status).toBe(403);
    expect((await call('/api/admin/users')).status).toBe(401);
  });
});

describe('devices', () => {
  type Session = { id: string; current: boolean; device: string | null; platform: string | null; appVersion: string | null; appBuild: number | null; signedInAt: number };
  const sessions = async (token: string) => ((await (await call('/api/auth/sessions', {}, token)).json()) as { sessions: Session[]; latest: { build: number } });
  const report = (token: string, device: Record<string, unknown>) => call('/api/auth/device', { method: 'POST', body: JSON.stringify(device) }, token);

  it('lists each signed-in device with what the app reported, this one first', async () => {
    const phone = await login('staff@studio99.test', 'staff-pass-1');
    const laptop = await login('staff@studio99.test', 'staff-pass-1');
    await login('admin@studio99.test', 'admin-pass-1'); // someone else's session never shows
    expect((await report(phone, { name: 'realme 11 Pro+', platform: 'android', version: '1.16', build: 16 })).status).toBe(200);
    expect((await report(laptop, { name: 'Chrome on Mac', platform: 'web', version: null, build: null })).status).toBe(200);

    const { sessions: list, latest } = await sessions(laptop);
    expect(latest.build).toBe(0);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ current: true, device: 'Chrome on Mac', platform: 'web', appVersion: null });
    expect(list[1]).toMatchObject({ current: false, device: 'realme 11 Pro+', platform: 'android', appVersion: '1.16', appBuild: 16 });
    expect(list[1].id).toMatch(/^[0-9a-f]{16}$/);
    expect(list[1].signedInAt).toBeGreaterThan(Date.now() - 60_000);
  });

  it('keeps the owner signed in while they use a phone app, but not a browser', async () => {
    const soon = Math.floor(Date.now() / 1000) + 60;
    for (const [name, platform, renewed] of [['iPhone app', 'web', true], ['realme 11 Pro+', 'android', true], ['Safari on iPhone', 'web', false]] as const) {
      const token = await login('admin@studio99.test', 'admin-pass-1');
      const [me] = (await sessions(token)).sessions;
      const session = async () => (await db().sessions.find({})).find((s) => s._id.startsWith(me.id))!;
      await db().sessions.updateOne({ _id: (await session())._id }, { $set: { expires_at: soon } });
      await report(token, { name, platform });
      expect((await session()).expires_at > soon + 29 * 86_400).toBe(renewed);
    }
  });

  it('ignores malformed reports instead of storing them', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    await report(token, { name: `  ${'x'.repeat(200)}\u0007 `, platform: 'ios', version: '1.0 <b>', build: -3 });
    const [me] = (await sessions(token)).sessions;
    expect(me).toMatchObject({ platform: null, appVersion: null, appBuild: null });
    expect(me.device).toHaveLength(80);
  });

  it('signs out another device, but not this one, and not someone else’s', async () => {
    const phone = await login('staff@studio99.test', 'staff-pass-1');
    const laptop = await login('staff@studio99.test', 'staff-pass-1');
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    const [self, other] = (await sessions(laptop)).sessions;

    expect((await call(`/api/auth/sessions/${self.id}`, { method: 'DELETE' }, laptop)).status).toBe(400);
    expect((await call(`/api/auth/sessions/${other.id}`, { method: 'DELETE' }, admin)).status).toBe(404);
    expect((await call('/api/auth/me', {}, phone)).status).toBe(200);

    expect((await call(`/api/auth/sessions/${other.id}`, { method: 'DELETE' }, laptop)).status).toBe(200);
    expect((await call('/api/auth/me', {}, phone)).status).toBe(401);
    expect((await call('/api/auth/me', {}, laptop)).status).toBe(200);
    expect((await call(`/api/auth/sessions/${other.id}`, { method: 'DELETE' }, laptop)).status).toBe(404);
  });

  it('signs out every other device at once', async () => {
    const tokens = [await login('staff@studio99.test', 'staff-pass-1'), await login('staff@studio99.test', 'staff-pass-1'), await login('staff@studio99.test', 'staff-pass-1')];
    const res = await call('/api/auth/sessions', { method: 'DELETE' }, tokens[0]);
    expect(((await res.json()) as { signedOut: number }).signedOut).toBe(2);
    expect((await sessions(tokens[0])).sessions).toHaveLength(1);
    expect((await call('/api/auth/me', {}, tokens[1])).status).toBe(401);
  });
});

describe('check-in', () => {
  it('issues each movement after verification and binds attendance to the verified selfie', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    const user = (await db().users.findOne({ role: 'staff' }))!;
    const bindings = { ...env, FACE_VERIFIER_URL: 'https://verifier.example', FACE_VERIFIER_SECRET: 'worker-test-secret' };
    const verifier = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      expect(String(url)).toBe('https://verifier.example/step');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer worker-test-secret');
      expect((init?.body as FormData).getAll('frame')).toHaveLength(FRAME_COUNT);
      return Response.json({ faceScore: 0.92 });
    });
    try {
      const start = () => app.request('/api/attendance/liveness', {
        method: 'POST', headers: { Authorization: `Bearer ${staff}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'in' }),
      }, bindings);
      expect((await start()).status).toBe(422);
      await db().attendance_faces.insertOne({ _id: user.id, user_id: user.id, version: 'test-face', embedding: EMBEDDING, model: 'sface', photo_key: null, enrolled_at: null });
      const started = await start();
      expect(started.status).toBe(201);
      let step = await started.json() as LivenessStep;
      expect(step.total).toBe(4);
      const groups = new Set();
      let ticket = '';
      for (let i = 0; i < 4; i++) {
        expect(step.step).toBe(i);
        groups.add(step.move.split('-')[0]);
        const form = new FormData();
        form.set('nonce', step.nonce);
        for (let frame = 0; frame < FRAME_COUNT; frame++) form.append('frame', new File([JPEG], 'frame.jpg', { type: 'image/jpeg' }));
        const submit = () => app.request(`/api/attendance/liveness/${step.id}`, {
          method: 'POST', headers: { Authorization: `Bearer ${staff}` }, body: form,
        }, bindings);
        if (i === 0) expect((await submit()).status).toBe(422);
        await db().attendance_liveness.updateOne({ id: step.id }, { $set: { issued_at: Date.now() - 5000 } });
        const answer = await submit();
        expect(answer.status).toBe(200);
        const result = await answer.json() as LivenessResult;
        if ('next' in result) step = result.next;
        else ticket = result.ticket;
      }
      expect(groups).toEqual(new Set(['blink', 'look', 'turn', 'tilt']));
      expect(verifier).toHaveBeenCalledTimes(4);
      const substituted = await call('/api/attendance/check-in', { method: 'POST', body: checkInForm({ livenessTicket: ticket }, new Uint8Array([...JPEG, 3])) }, staff);
      expect(substituted.status).toBe(422);
      const correct = await call('/api/attendance/check-in', { method: 'POST', body: checkInForm({ livenessTicket: ticket, faceScore: '1' }) }, staff);
      expect(correct.status).toBe(201);
      expect(await correct.json()).toMatchObject({ record: { faceScore: 0.92 } });
      expect(await db().attendance_liveness.findOne({ id: ticket })).toBeNull();
    } finally {
      verifier.mockRestore();
    }
  });

  it('marks present once per day and stores the photo', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    const res = await call('/api/attendance/check-in', { method: 'POST', body: await withFaceTicket(checkInForm(), token) }, token);
    expect(res.status).toBe(201);
    const { record } = (await res.json()) as { record: { id: number; siteName: string } };
    expect(record.siteName).toBe('Office');

    const row = await db().attendance.findOne({ _id: record.id });
    expect(await env.PHOTOS.get(row!.photo_key)).not.toBeNull();

    const again = await call('/api/attendance/check-in', { method: 'POST', body: checkInForm() }, token);
    expect(again.status).toBe(409);

    const today = (await (await call('/api/attendance/today', {}, token)).json()) as { record: unknown };
    expect(today.record).not.toBeNull();
  });

  it('rejects check-in far from any site', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    const res = await call('/api/attendance/check-in', { method: 'POST', body: checkInForm({ lat: '13.0827', lng: '80.2707' }) }, token);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toMatch(/You are \d+ m from Office/);
  });

  it('rejects weak GPS, forged face scores, and non-JPEG uploads', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    const post = (body: FormData) => call('/api/attendance/check-in', { method: 'POST', body }, token);
    expect((await post(checkInForm({ accuracy: '500' }))).status).toBe(422);
    expect((await post(checkInForm({ accuracy: '-1' }))).status).toBe(400);
    const spoof = await post(checkInForm({ faceScore: '0.99' }));
    expect(spoof.status).toBe(422);
    expect(await spoof.json()).toMatchObject({ error: expect.stringContaining('face check') });
    expect((await post(checkInForm({}, new TextEncoder().encode('not an image')))).status).toBe(400);
    expect(await db().attendance.count()).toBe(0);
  });

  // Each test signs in a fresh account: the attendance limiter allows 10 attempts a minute per person.
  const basicMode = async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    const basic = { ...env, FACE_CHECK_MODE: 'basic' };
    const auth = { Authorization: `Bearer ${token}` };
    return {
      post: (path: string, body: FormData) => app.request(path, { method: 'POST', headers: auth, body }, basic, createExecutionContext()),
      today: async () => (await (await app.request('/api/attendance/today', { headers: auth }, basic)).json()) as { faceCheck: string; faceEnrolled: boolean },
      admin: async () => {
        const headers = { Authorization: `Bearer ${await login('admin@studio99.test', 'admin-pass-1')}` };
        return (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers }, basic, createExecutionContext());
      },
    };
  };
  const me = faceVector(1);
  const someoneElse = faceVector(2);
  const live = { real: '0.93', live: '0.88' };
  const clockForm = (frames: number[][], over: Record<string, string> = {}) =>
    checkInForm({ faceScore: '0.9', embeddings: JSON.stringify(frames), ...live, ...over });

  it('writes a face check trace to the logs with only the listed fields', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((line: string) => { lines.push(line); });
    const res = await call('/api/attendance/face-trace', {
      method: 'POST',
      headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1' },
      body: JSON.stringify({
        id: 'abc123', purpose: 'enroll', state: 'slow', step: 'checking', ms: 15000.4, steps: { ready: 900, 'bad key!': 1 }, embeddings: [0.1], photo: 'data',
        tries: 2, eyes: { open: 0.1234, highest: 0.31, fps: 24.567, image: 'data' },
        engine: { ready: true, backend: 'webgl', restarts: 1, loadMs: 800, filesReady: 10, filesTotal: 10, problem: 'graphics connection lost' },
      }),
    }, token);
    spy.mockRestore();
    expect(res.status).toBe(200);
    const trace = lines.map((line) => JSON.parse(line)).find((line) => line.event === 'face_trace');
    expect(trace).toMatchObject({ ios: '27.2', purpose: 'enroll', state: 'slow', step: 'checking', ms: 15000, steps: { ready: 900 }, backend: 'webgl', restarts: 1, files: '10/10', problem: 'graphics connection lost' });
    expect(trace).toMatchObject({ android: null, tries: 2, eyesOpen: 0.12, eyesHighest: 0.31, fps: 24.57 });
    expect(JSON.stringify(trace)).not.toMatch(/embeddings|photo|bad key|image/);
    expect((await call('/api/attendance/face-trace', { method: 'POST', body: '{}' })).status).toBe(401);
  });

  it('basic mode: an employee scans their face once, and only an admin can reset it', async () => {
    const { post, today, admin } = await basicMode();
    expect(await today()).toMatchObject({ faceCheck: 'basic', faceEnrolled: false });
    // No scan yet: clock-in is refused before anything is stored.
    expect((await post('/api/attendance/check-in', clockForm([me, me]))).status).toBe(409);

    expect((await post('/api/attendance/face', scanForm(SCAN_POSES.map(() => me), { real: '0.2', live: '0.9' }))).status).toBe(422);
    const swapped = await post('/api/attendance/face', scanForm([me, someoneElse, me], live));
    expect(swapped.status).toBe(422);
    expect(await swapped.json()).toMatchObject({ error: expect.stringContaining('different face') });
    expect((await post('/api/attendance/face', scanForm([me, me], live))).status).toBe(400);
    expect((await post('/api/attendance/face', scanForm(SCAN_POSES.map((_, i) => nudge(me, i)), live))).status).toBe(201);
    expect((await post('/api/attendance/face', scanForm(SCAN_POSES.map(() => someoneElse), live))).status).toBe(409);
    expect(await today()).toMatchObject({ faceEnrolled: true });

    const adminCall = await admin();
    const { users } = await (await adminCall('/api/admin/users')).json() as { users: { id: number; email: string; faceEnrolled: boolean; facePhoto: boolean }[] };
    const staff = users.find((u) => u.email === 'staff@studio99.test')!;
    expect(staff).toMatchObject({ faceEnrolled: true, facePhoto: true });
    const photo = await adminCall(`/api/admin/users/${staff.id}/face/photo`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('Content-Type')).toBe('image/jpeg');
    expect((await adminCall(`/api/admin/users/${staff.id}/face`, { method: 'PUT', body: scanForm([me], live) })).status).toBe(409);
    expect((await adminCall(`/api/admin/users/${staff.id}/face`, { method: 'DELETE' })).status).toBe(200);
    expect((await adminCall(`/api/admin/users/${staff.id}/face/photo`)).status).toBe(404);
    expect(await today()).toMatchObject({ faceEnrolled: false });
    expect((await post('/api/attendance/face', scanForm(SCAN_POSES.map(() => someoneElse), live))).status).toBe(201);
  });

  it('basic mode: every clock-in must be live and match the saved scan', async () => {
    const { post } = await basicMode();
    expect((await post('/api/attendance/face', scanForm(SCAN_POSES.map((_, i) => nudge(me, i)), live))).status).toBe(201);

    const stranger = await post('/api/attendance/check-in', clockForm([someoneElse, someoneElse]));
    expect(stranger.status).toBe(422);
    expect(await stranger.json()).toMatchObject({ error: expect.stringContaining('does not match'), retry: 'face' });
    // A real person did the movements, then a photo of the employee was held up at the end.
    expect((await post('/api/attendance/check-in', clockForm([me, someoneElse, me]))).status).toBe(422);
    // Photo or screen held up to the camera: the phone's anti-spoofing score is low or missing.
    expect((await post('/api/attendance/check-in', clockForm([me, me], { real: '0.1' }))).status).toBe(422);
    expect((await post('/api/attendance/check-in', clockForm([me, me], { live: '' }))).status).toBe(422);
    // Being too far away is not something another picture fixes, so the phone closes the camera.
    const far = await post('/api/attendance/check-in', clockForm([me, me], { lat: '13.0827', lng: '80.2707' }));
    expect(far.status).toBe(422);
    expect(await far.json()).not.toHaveProperty('retry');
    expect(await db().attendance.count()).toBe(0);

    expect((await post('/api/attendance/check-in', clockForm([]))).status).toBe(400);
    // The app sends one front-facing frame per clock-in.
    const arrival = await post('/api/attendance/check-in', clockForm([nudge(me, 7)]));
    expect(arrival.status).toBe(201);
    const { record } = await arrival.json() as { record: { id: number; faceScore: number } };
    expect(record.faceScore).toBe(0.9);
    const leave = await post('/api/attendance/check-out', clockForm([me, me], { shiftId: String(record.id) }));
    expect(leave.status).toBe(200);
    expect(await leave.json()).toMatchObject({ record: { hasCheckoutPhoto: true } });
    const owner = await login('admin@studio99.test', 'admin-pass-1');
    const dashboard = await call('/api/admin/attendance', {}, owner);
    expect(await dashboard.json()).toMatchObject({
      present: [{ record: { id: record.id, checkedInAt: expect.any(Number), checkedOutAt: expect.any(Number) } }],
    });
  });

  it('basic mode: a blurry picture never matches, and a changed look is learned from confident clock-ins only', async () => {
    const { post } = await basicMode();
    const saved = async () => (await db().attendance_faces.findOne({}))!;
    /** The same person looking different: the higher the share, the bigger the change. */
    const changed = (share: number, seed = 9) => { const other = faceVector(seed); return me.map((n, i) => n * (1 - share) + other[i] * share); };
    const faint = (v: number[]) => v.map((n) => n * 0.2);
    expect((await post('/api/attendance/face', scanForm(SCAN_POSES.map(() => faint(me)), live))).status).toBe(422);
    expect((await post('/api/attendance/face', scanForm(SCAN_POSES.map(() => me), live))).status).toBe(201);

    const blurry = await post('/api/attendance/check-in', clockForm([faint(me)]));
    expect(blurry.status).toBe(422);
    expect(await blurry.json()).toMatchObject({ error: expect.stringContaining('too blurry') });

    const grown = changed(0.6);
    expect(faceSimilarity(me, grown)).toBeGreaterThan(MIN_LEARN);
    expect(faceSimilarity(me, grown)).toBeLessThan(LEARNED_ENOUGH);
    const arrival = await post('/api/attendance/check-in', clockForm([grown]));
    expect(arrival.status).toBe(201);
    await vi.waitFor(async () => expect(JSON.parse((await saved()).recent!)).toHaveLength(1), { timeout: 10_000, interval: 300 });
    expect(JSON.parse((await saved()).embedding)).toHaveLength(SCAN_POSES.length);

    // Close to the learned look but too far from the one-time scan: it still counts today, and teaches nothing new.
    const further = changed(0.66);
    expect(faceSimilarity(me, further)).toBeLessThan(MIN_LEARN);
    const { record } = await arrival.json() as { record: { id: number } };
    expect((await post('/api/attendance/check-out', clockForm([someoneElse], { shiftId: String(record.id) }))).status).toBe(422);
    expect((await post('/api/attendance/check-out', clockForm([further], { shiftId: String(record.id) }))).status).toBe(200);
    expect(JSON.parse((await saved()).recent!)).toHaveLength(1);
    const history = await db().change_log.find({ c: 'attendance_faces' });
    expect(history.length).toBeGreaterThan(0);
    expect(JSON.stringify(history)).not.toContain(JSON.stringify(grown.slice(0, 2).map((n) => Math.round(n * 1e4) / 1e4)).slice(1, -1));
  });

  it('a server face reference does not count as a phone face scan', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    const { id } = (await db().users.findOne({ email: 'staff@studio99.test' }))!;
    await db().attendance_faces.insertOne({ _id: id, user_id: id, version: 'v', embedding: EMBEDDING, model: 'sface', photo_key: null, enrolled_at: null });
    const basic = { ...env, FACE_CHECK_MODE: 'basic' };
    const today = await app.request('/api/attendance/today', { headers: { Authorization: `Bearer ${token}` } }, basic);
    expect(await today.json()).toMatchObject({ faceEnrolled: false });
    const scan = scanForm(SCAN_POSES.map(() => faceVector(3)), { real: '0.9', live: '0.9' });
    const saved = await app.request('/api/attendance/face', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: scan }, basic, createExecutionContext());
    expect(saved.status).toBe(201);
    expect(await db().attendance_faces.findOne({ _id: id })).toMatchObject({ model: DEVICE_FACE_MODEL });
  });

  it('verified mode reports itself to the app', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    expect(await (await call('/api/attendance/today', {}, token)).json()).toMatchObject({ faceCheck: 'verified' });
  });

  it('rejects a history query for a nonexistent month', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    expect((await call('/api/attendance/me?month=2026-13', {}, staff)).status).toBe(400);
  });

  it('requires sign in', async () => {
    expect((await call('/api/attendance/check-in', { method: 'POST', body: checkInForm() })).status).toBe(401);
  });
});

describe('admin', () => {
  it('lists present and absent people and exports CSV', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    await call('/api/attendance/check-in', { method: 'POST', body: await withFaceTicket(checkInForm(), staff) }, staff);

    const admin = await login('admin@studio99.test', 'admin-pass-1');
    const day = (await (await call('/api/admin/attendance', {}, admin)).json()) as {
      date: string; present: { user: { email: string }; record: { id: number } }[]; absent: { email: string }[];
    };
    expect(day.present.map((p) => p.user.email)).toEqual(['staff@studio99.test']);
    expect(day.absent).toEqual([]); // The owner does not clock in.

    const photo = await call(`/api/admin/photo/${day.present[0].record.id}`, {}, admin);
    expect(photo.headers.get('Content-Type')).toBe('image/jpeg');

    const csv = await (await call(`/api/admin/export.csv?from=${day.date}&to=${day.date}`, {}, admin)).text();
    expect(csv.split('\r\n')[1]).toContain('staff@studio99.test');
  });

  it('creates users and deactivating one signs them out', async () => {
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    const created = await call('/api/admin/users', {
      method: 'POST', body: JSON.stringify({ email: 'new@studio99.test', name: 'New Person', password: 'new-pass-1' }),
    }, admin);
    expect(created.status).toBe(201);
    const { user } = (await created.json()) as { user: { id: number } };

    const newToken = await login('new@studio99.test', 'new-pass-1');
    await call(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }, admin);
    expect((await call('/api/auth/me', {}, newToken)).status).toBe(401);

    const dup = await call('/api/admin/users', {
      method: 'POST', body: JSON.stringify({ email: 'new@studio99.test', name: 'X', password: 'another-pass' }),
    }, admin);
    expect(dup.status).toBe(409);
  });

  it('shows sign-in activity and signs someone out everywhere', async () => {
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    const staffToken = await login('staff@studio99.test', 'staff-pass-1');
    const list = async () => ((await (await call('/api/admin/users', {}, admin)).json()) as { users: { id: number; email: string; devices: number; lastActiveAt: number | null }[] }).users;
    const staff = (await list()).find((u) => u.email === 'staff@studio99.test')!;
    expect(staff.devices).toBe(1);
    expect(staff.lastActiveAt).toBeGreaterThan(0);

    expect((await call(`/api/admin/users/${staff.id}/sessions`, { method: 'DELETE' }, staffToken)).status).toBe(403);
    expect((await call(`/api/admin/users/${staff.id}/sessions`, { method: 'DELETE' }, admin)).status).toBe(200);
    expect((await call('/api/auth/me', {}, staffToken)).status).toBe(401);
    expect((await list()).find((u) => u.id === staff.id)!.devices).toBe(0);
  });

  it('stops admins demoting themselves', async () => {
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    const me = (await (await call('/api/auth/me', {}, admin)).json()) as { user: { id: number } };
    const res = await call(`/api/admin/users/${me.user.id}`, { method: 'PATCH', body: JSON.stringify({ role: 'staff' }) }, admin);
    expect(res.status).toBe(400);
  });
});

describe('clock-out', () => {
  const fix = (over: Record<string, string> = {}) => checkInForm({ accuracy: '12', ...over });

  it('requires a second selfie, records hours once and protects both photos', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    expect((await call('/api/attendance/check-out', { method: 'POST', body: fix() }, staff)).status).toBe(409);
    const arrival = await call('/api/attendance/check-in', { method: 'POST', body: await withFaceTicket(checkInForm(), staff) }, staff);
    expect(arrival.status).toBe(201);
    const { record: shift } = (await arrival.json()) as { record: { id: number } };
    const path = `/api/attendance/photo/${shift.id}?kind=checkout`;
    expect((await call(path, {}, staff)).status).toBe(404);
    expect((await call('/api/attendance/check-out', { method: 'POST', body: JSON.stringify({ ...OFFICE, accuracy: 10 }) }, staff)).status).toBe(400);
    expect((await call('/api/attendance/check-out', { method: 'POST', body: fix({ faceScore: '0.1' }) }, staff)).status).toBe(422);
    expect((await call('/api/attendance/check-out', { method: 'POST', body: fix({ shiftId: '999' }) }, staff)).status).toBe(409);

    const departure = new Uint8Array([...JPEG, 55]);
    const options = { method: 'POST', body: await withFaceTicket(checkInForm({ shiftId: String(shift.id) }, departure), staff, 'out', shift.id) };
    const other = { method: 'POST', body: checkInForm() };
    other.body.set('livenessTicket', options.body.get('livenessTicket')!);
    const responses = await Promise.all([call('/api/attendance/check-out', options, staff), call('/api/attendance/check-out', other, staff)]);
    expect(responses[0].status).toBe(200);
    expect([409, 422]).toContain(responses[1].status);
    const { record } = (await responses.find((res) => res.ok)!.json()) as { record: { checkedOutAt: number; workMinutes: number; hasCheckoutPhoto: boolean } };
    expect(record.checkedOutAt).toBeGreaterThan(0);
    expect(record.workMinutes).toBeGreaterThanOrEqual(0);
    expect(record.hasCheckoutPhoto).toBe(true);

    const checkout = await call(path, {}, staff);
    expect(checkout.status).toBe(200);
    expect(checkout.headers.get('Cache-Control')).toBe('no-store');
    const data = new Uint8Array(await checkout.arrayBuffer());
    expect([...data]).toEqual([...departure]);
    const stored = await db().attendance.findOne({ _id: shift.id });
    expect(stored!.checkout_photo_key).not.toBe(stored!.photo_key);
    expect((await call(path, {}, admin)).status).toBe(404);
    expect((await call(`/api/admin/photo/${shift.id}?kind=checkout`, {}, admin)).status).toBe(200);
    expect((await call('/api/attendance/check-out', other, staff)).status).toBe(409);
  });

  it('enforces the location rule when clocking out', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    await call('/api/attendance/check-in', { method: 'POST', body: await withFaceTicket(checkInForm(), staff) }, staff);
    expect((await call('/api/attendance/check-out', { method: 'POST', body: fix({ lat: '13.5' }) }, staff)).status).toBe(422);
    expect((await call('/api/attendance/check-out', { method: 'POST', body: fix({ accuracy: '400' }) }, staff)).status).toBe(422);
    expect((await call('/api/attendance/check-out', { method: 'POST', body: fix({ accuracy: '-1' }) }, staff)).status).toBe(400);
  });
});

describe('requests', () => {
  const make = (over: object = {}) => JSON.stringify({ type: 'leave', startDate: '2026-12-01', endDate: '2026-12-02', reason: 'Family event', ...over });

  it('lets staff file and cancel, and only admins review', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    expect((await call('/api/requests', { method: 'POST', body: make({ endDate: '2026-11-30' }) }, staff)).status).toBe(400);
    expect((await call('/api/requests', { method: 'POST', body: make({ startDate: '2026-02-30' }) }, staff)).status).toBe(400);
    const created = await call('/api/requests', { method: 'POST', body: make() }, staff);
    expect(created.status).toBe(201);
    const { request } = (await created.json()) as { request: { id: number; status: string } };
    expect(request.status).toBe('pending');

    expect((await call(`/api/admin/requests/${request.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) }, staff)).status).toBe(403);
    const reviewed = await call(`/api/admin/requests/${request.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'approved', note: 'Enjoy' }) }, admin);
    expect(reviewed.status).toBe(200);
    expect((await call(`/api/admin/requests/${request.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'declined' }) }, admin)).status).toBe(409);
    expect((await call(`/api/requests/${request.id}`, { method: 'DELETE' }, staff)).status).toBe(404);

    const list = (await (await call('/api/requests', {}, staff)).json()) as { counts: { approved: number; pending: number } };
    expect(list.counts).toMatchObject({ approved: 1, pending: 0 });
  });

  it('keeps one person’s requests private', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    await call('/api/requests', { method: 'POST', body: make() }, admin);
    const mine = (await (await call('/api/requests', {}, staff)).json()) as { requests: unknown[] };
    expect(mine.requests).toHaveLength(0);
    expect((await call('/api/requests')).status).toBe(401);
  });
});

describe('tasks', () => {
  it('assigns tasks and lets only the assignee move them', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    const me = (await (await call('/api/auth/me', {}, staff)).json()) as { user: { id: number } };
    const created = await call('/api/admin/tasks', {
      method: 'POST', body: JSON.stringify({ title: 'Prep client deck', dueDate: '2026-11-20', startTime: '10:00', endTime: '11:30', assigneeId: me.user.id }),
    }, admin);
    expect(created.status).toBe(201);
    const { task } = (await created.json()) as { task: { id: number; status: string } };
    expect(task.status).toBe('backlog');

    expect((await call('/api/admin/tasks', { method: 'POST', body: JSON.stringify({ title: '' }) }, admin)).status).toBe(400);
    expect((await call('/api/admin/tasks', { method: 'POST', body: JSON.stringify({ title: 'x', startTime: '25:00' }) }, admin)).status).toBe(400);
    expect((await call('/api/admin/tasks', { method: 'POST', body: JSON.stringify({ title: 'x' }) }, staff)).status).toBe(403);

    const mine = (await (await call('/api/tasks', {}, staff)).json()) as { tasks: { id: number }[] };
    expect(mine.tasks.map((t) => t.id)).toEqual([task.id]);
    const moved = await call(`/api/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'in_progress' }) }, staff);
    expect(((await moved.json()) as { task: { status: string } }).task.status).toBe('in_progress');
    expect((await call(`/api/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'done' }) }, admin)).status).toBe(404);

    const activity = await call(`/api/admin/audit?entity=task&entityId=${task.id}`, {}, admin);
    const { entries } = await activity.json<{ entries: { action: string; actorId: number; batch: string }[] }>();
    const updates = entries.filter((entry) => entry.action === 'task.update');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ actorId: me.user.id, after: { status: 'in_progress' } });
    const changes = await call(`/api/admin/history?batch=${updates[0].batch}`, {}, admin);
    expect(await changes.json()).toMatchObject({
      changes: [{ collection: 'tasks', docId: task.id, before: { status: 'backlog' }, after: { status: 'in_progress' } }],
    });
  }, 60_000);
});

describe('fixes', () => {
  it('accepts a check-in inside a larger site even when a smaller one is nearer', async () => {
    // 1 km campus centred 600 m north; the 150 m office is ~500 m away.
    await insertSite('Campus', OFFICE.lat + 0.0054, OFFICE.lng, 1000);
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    const res = await call('/api/attendance/check-in', { method: 'POST', body: await withFaceTicket(checkInForm({ lat: String(OFFICE.lat + 0.0045) }), staff) }, staff);
    expect(res.status).toBe(201);
    expect(((await res.json()) as { record: { siteName: string } }).record.siteName).toBe('Campus');
  });

  it('answers 404, not 500, for malformed ids', async () => {
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    expect((await call('/api/admin/photo/abc', {}, admin)).status).toBe(404);
    expect((await call('/api/attendance/photo/1.5', {}, admin)).status).toBe(404);
    expect((await call('/api/admin/requests/x', { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) }, admin)).status).toBe(404);
    expect((await call('/api/admin/requests/999', { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) }, admin)).status).toBe(404);
  });

  it('exports clock-out time and work hours', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    await call('/api/attendance/check-in', { method: 'POST', body: await withFaceTicket(checkInForm(), staff) }, staff);
    const shift = await db().attendance.findOne({});
    const out = await call('/api/attendance/check-out', { method: 'POST', body: await withFaceTicket(checkInForm(), staff, 'out', shift!.id) }, staff);
    expect(out.status).toBe(200);
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    const { date } = (await (await call('/api/admin/attendance', {}, admin)).json()) as { date: string };
    const [header, row] = (await (await call(`/api/admin/export.csv?from=${date}&to=${date}`, {}, admin)).text()).split('\r\n');
    expect(header).toContain('Check-out time,Work hours');
    expect(row.split(',')[2]).toMatch(/^\d\d:\d\d$/);
  });

  it('applies a new timezone immediately', async () => {
    const admin = await login('admin@studio99.test', 'admin-pass-1');
    await call('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'Pacific/Kiritimati' }) }, admin);
    expect(((await (await call('/api/admin/settings', {}, admin)).json()) as { timezone: string }).timezone).toBe('Pacific/Kiritimati');
    await call('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'Asia/Kolkata' }) }, admin);
  });
});

describe('employee codes', () => {
  // The edge limiter outlives resetDb. Keep one network per scenario, shared by every call in it.
  let scenario = 0;
  let network: string;
  beforeEach(() => { network = `203.0.113.${++scenario}`; });
  const issue = (token: string, body: object) => call('/api/admin/codes', { method: 'POST', body: JSON.stringify(body) }, token);
  const enter = (code: string, ip = network) => call('/api/signup/code', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: JSON.stringify({ code }) });
  const join = (code: string, name = 'Ravi') => call('/api/signup/register', { method: 'POST', headers: { 'CF-Connecting-IP': network }, body: JSON.stringify({
    code, name, age: 24, gender: 'male', start: '09:00', end: '18:00', role: 'admin', siteId: 98765, managedSiteIds: [98765],
  }) });
  type Row = { id: number; code: string; person: { name: string } | null; signIns: number; devices: { device: string }[]; attendance: { date: string }[]; lastDevice: string | null };
  const list = async (token: string) => await (await call('/api/admin/codes', {}, token)).json() as { codes: Row[]; withoutCode: { id: number; name: string }[]; activity: { kind: string; device: string | null }[]; wrongCodes: { today: number } };
  const setUp = async () => {
    const owner = await login('admin@studio99.test', 'admin-pass-1');
    const siteId = (await db().sites.findOne({ name: 'Office' }))!.id;
    const made = await (await issue(owner, { siteId, name: 'Ravi' })).json() as { id: number; code: string };
    return { owner, siteId, ...made };
  };

  it('signs an employee up once, signs them in after that, and shows the owner who, where and when', async () => {
    const { owner, siteId, code } = await setUp();
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    expect((await issue(staff, { siteId })).status).toBe(403);
    expect((await call('/api/admin/codes', {}, staff)).status).toBe(403);
    expect((await issue(owner, { siteId: 98765 })).status).toBe(400);
    expect(code).toMatch(/^[1-9]\d{4}$/);
    expect(await (await enter(code)).json()).toEqual({ setup: true, name: 'Ravi', branch: 'Office' });
    const joined = await join(code);
    expect(joined.status).toBe(201);
    const { token, user } = await joined.json() as { token: string; user: { id: number } };
    expect(user).toMatchObject({ name: 'Ravi', role: 'staff', siteId, managedSiteIds: [], consent: { face: null } });
    expect((await call('/api/admin/attendance', {}, token)).status).toBe(403);
    expect(await db().users.findOne({ _id: user.id })).toMatchObject({ gender: 'male', birth_year: new Date().getUTCFullYear() - 24, usual_hours: { start: '09:00', end: '18:00' }, password_hash: '' });
    expect((await join(code, 'Someone else')).status).toBe(409);

    // Used: nobody gets in with it again, not even Ravi, and the phone that used it stays signed in.
    const again = await enter(code);
    expect(again.status).toBe(409);
    expect(await again.json()).not.toHaveProperty('token');
    await db().sessions.updateMany({ user_id: user.id }, { $set: { expires_at: Math.floor(Date.now() / 1000) + 60 } });
    await call('/api/auth/device', { method: 'POST', body: JSON.stringify({ name: 'Galaxy A15', platform: 'android', version: '1.26', build: 27 }) }, token);
    // Using the app keeps an employee signed in, because their code can't sign them back in.
    expect((await db().sessions.findOne({ user_id: user.id }))!.expires_at).toBeGreaterThan(Math.floor(Date.now() / 1000) + 29 * 86_400);
    await insertAttendance({ userId: user.id, date: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), checkedInAt: Math.floor(Date.now() / 1000) - 86_400 });
    const [row] = (await list(owner)).codes;
    expect(row).toMatchObject({ code, person: { name: 'Ravi' }, signIns: 1, lastDevice: 'Galaxy A15' });
    expect(row.devices.map((d) => d.device)).toEqual(['Galaxy A15']);
    expect(row.attendance).toHaveLength(1);
    const feed = (await list(owner)).activity;
    expect(feed.map((e) => e.kind)).toEqual(['wrong', 'joined', 'code']);
    expect(feed[1].device).toBe('Galaxy A15');
  });

  it('replacing a code stops the old one and signs its devices out; only unused codes can be removed', async () => {
    const { owner, siteId, id, code } = await setUp();
    const { token } = await (await join(code)).json() as { token: string };
    const fresh = await (await call(`/api/admin/codes/${id}/replace`, { method: 'POST' }, owner)).json() as { code: string };
    expect(fresh.code).not.toBe(code);
    expect((await call('/api/auth/me', {}, token)).status).toBe(401);
    expect((await enter(code)).status).toBe(401);
    expect((await enter(fresh.code)).status).toBe(200);
    expect((await enter(fresh.code)).status).toBe(409);
    expect((await call(`/api/admin/codes/${id}`, { method: 'DELETE' }, owner)).status).toBe(409);
    const spare = await (await issue(owner, { siteId })).json() as { id: number; code: string };
    expect((await call(`/api/admin/codes/${spare.id}`, { method: 'DELETE' }, owner)).status).toBe(200);
    expect((await enter(spare.code)).status).toBe(401);
  });

  it('lets one phone in when several type the same code at once', async () => {
    const { owner, id, code } = await setUp();
    const joined = await Promise.all([join(code, 'Ravi'), join(code, 'Asha')]);
    expect(joined.map((r) => r.status).sort()).toEqual([201, 409]);
    const { user } = await joined.find((r) => r.status === 201)!.json() as { user: { id: number } };
    const fresh = await (await call(`/api/admin/codes/${id}/replace`, { method: 'POST' }, owner)).json() as { code: string };
    const entered = await Promise.all([enter(fresh.code), enter(fresh.code), enter(fresh.code)]);
    expect(entered.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await db().sessions.count({ user_id: user.id })).toBe(1);
  });

  it('signs out everyone sharing a code except the phone that used it first', async () => {
    const { owner, code } = await setUp();
    const { token, user } = await (await join(code)).json() as { token: string; user: { id: number } };
    const at = Math.floor(Date.now() / 1000);
    // What the old rule left behind: more phones on the same code.
    await db().sessions.insertMany([1, 2].map((n) => ({ _id: `shared-${n}`, user_id: user.id, created_at: at + n, expires_at: at + 9999 })));
    expect(await signOutSharers(env)).toBe(2);
    expect(await signOutSharers(env)).toBe(0);
    expect(await db().sessions.count({ user_id: user.id })).toBe(1);
    expect((await call('/api/auth/me', {}, token)).status).toBe(200);
    expect((await call('/api/auth/me', {}, owner)).status).toBe(200);
  });

  it('moves someone with a password over to a code, and never opens an admin or removed account', async () => {
    const { owner } = await setUp();
    const person = (await list(owner)).withoutCode.find((p) => p.id)!;
    const staff = (await db().users.findOne({ email: 'staff@studio99.test' }))!;
    expect((await list(owner)).withoutCode.map((p) => p.id)).toContain(staff.id);
    expect(person).toBeTruthy();
    const { code } = await (await issue(owner, { userId: staff.id })).json() as { code: string };
    expect((await issue(owner, { userId: staff.id })).status).toBe(409);
    const withPassword = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: 'staff@studio99.test', password: 'staff-pass-1' }) });
    expect(withPassword.status).toBe(403);
    expect(((await (await enter(code)).json()) as { user: { id: number } }).user.id).toBe(staff.id);
    const admin = (await db().users.findOne({ email: 'admin@studio99.test' }))!;
    expect((await issue(owner, { userId: admin.id })).status).toBe(400);
    await db().users.updateOne({ _id: staff.id }, { $set: { role: 'admin' } });
    expect((await enter(code)).status).toBe(401);
    await db().users.updateOne({ _id: staff.id }, { $set: { role: 'staff', active: false } });
    expect((await enter(code)).status).toBe(401);
  });

  it('removing access signs the person out, deletes their code and keeps their records; coming back needs a new code', async () => {
    const { owner, id, code } = await setUp();
    const { token, user } = await (await join(code)).json() as { token: string; user: { id: number } };
    await insertAttendance({ userId: user.id, date: '2026-12-01', checkedInAt: Math.floor(Date.now() / 1000) - 86_400 });
    const access = (active: boolean, who = owner) => call(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ active }) }, who);
    // A new code they have not typed yet must stop working too.
    const { code: unused } = await (await call(`/api/admin/codes/${id}/replace`, { method: 'POST' }, owner)).json() as { code: string };
    expect((await enter(unused)).status).toBe(200);
    const phone = (await db().sessions.findOne({ user_id: user.id }))!;
    expect(phone).toBeTruthy();
    expect((await access(false, await login('staff@studio99.test', 'staff-pass-1'))).status).toBe(403);

    expect((await access(false)).status).toBe(200);
    expect(await db().sessions.count({ user_id: user.id })).toBe(0);
    expect((await call('/api/auth/me', {}, token)).status).toBe(401);
    expect(await db().employee_codes.count({ user_id: user.id })).toBe(0);
    expect((await enter(unused)).status).toBe(401);
    expect((await issue(owner, { userId: user.id })).status).toBe(400);
    const gone = await list(owner);
    expect(gone.codes).toEqual([]);
    expect(gone.withoutCode.map((p) => p.id)).not.toContain(user.id);
    expect(await db().attendance.count({ user_id: user.id })).toBe(1);

    expect((await access(true)).status).toBe(200);
    expect((await enter(unused)).status).toBe(401);
    const back = await (await issue(owner, { userId: user.id })).json() as { code: string };
    expect(((await (await enter(back.code)).json()) as { user: { id: number } }).user.id).toBe(user.id);
  });

  it('hides a code left by someone removed earlier, and clears it when they come back', async () => {
    const { owner, id, code } = await setUp();
    const { user } = await (await join(code)).json() as { user: { id: number } };
    await db().users.updateOne({ _id: user.id }, { $set: { active: false } });
    expect((await list(owner)).codes).toEqual([]);
    expect((await call(`/api/admin/codes/${id}/replace`, { method: 'POST' }, owner)).status).toBe(409);
    expect((await call(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ active: true }) }, owner)).status).toBe(200);
    expect((await issue(owner, { userId: user.id })).status).toBe(201);
    // Saving someone who already has access leaves their code alone.
    await call(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ active: true }) }, owner);
    expect(await db().employee_codes.count({ user_id: user.id })).toBe(1);
  });

  it('will not make someone without a password an admin', async () => {
    const { owner, code } = await setUp();
    const { user } = await (await join(code)).json() as { user: { id: number } };
    expect((await call(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ role: 'admin' }) }, owner)).status).toBe(400);
  });

  it('stops guessing: per network, then for the whole salon', async () => {
    const { owner, code } = await setUp();
    // Its own network: the tests before this one count towards the shared address's 10 sign-ins a minute.
    const here = '203.0.113.77';
    const wrong = code === '10000' ? '10001' : '10000';
    for (let i = 0; i < 5; i++) expect((await enter(wrong, here)).status).toBe(401);
    expect((await enter(code, here)).status).toBe(429); // even the right code, so a guesser learns nothing
    expect((await enter(code, '198.51.100.7')).status).toBe(200);
    const at = Math.floor(Date.now() / 1000) - 3600;
    await db().login_failures.insertMany(Array.from({ length: 95 }, () => ({ email: 'code:all', at })));
    expect((await enter(code, '198.51.100.7')).status).toBe(429);
    expect((await list(owner)).wrongCodes.today).toBe(100);
    expect((await call('/api/admin/codes/resume', { method: 'POST' }, owner)).status).toBe(200);
    expect((await enter(code, here)).status).toBe(200);
    const log = JSON.stringify(await db().audit_log.find({ action: 'auth.failed' }));
    expect(log).not.toContain(wrong);
  });
});
