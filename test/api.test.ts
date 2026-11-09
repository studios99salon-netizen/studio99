import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FRAME_COUNT, type LivenessResult, type LivenessStep } from '../src/liveness';
import { hashPassword } from '../worker/crypto';
import { forgetPolicy } from '../worker/settings';
import { app } from '../worker/index';
import { EMBEDDING, withFaceTicket } from './face-fixture';

const OFFICE = { lat: 12.9716, lng: 77.5946 };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 0xff, 0xd9]);

async function addUser(email: string, password: string, role: 'admin' | 'staff' = 'staff') {
  const { hash, salt } = await hashPassword(password);
  await env.DB.prepare('INSERT INTO users (email, name, password_hash, salt, role) VALUES (?, ?, ?, ?, ?)')
    .bind(email, email.split('@')[0], hash, salt, role).run();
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

beforeEach(async () => {
  await env.DB.batch(['employee_invites', 'audit_log', 'idempotency_keys', 'site_managers', 'requests', 'tasks', 'attendance', 'sessions', 'login_failures', 'sites', 'settings', 'users'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  forgetPolicy();
  await addUser('admin@studio99.test', 'admin-pass-1', 'admin');
  await addUser('staff@studio99.test', 'staff-pass-1');
  await env.DB.prepare('INSERT INTO sites (name, lat, lng, radius_m) VALUES (?, ?, ?, ?)').bind('Office', OFFICE.lat, OFFICE.lng, 150).run();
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

describe('check-in', () => {
  it('issues each movement after verification and binds attendance to the verified selfie', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    const user = (await env.DB.prepare("SELECT id FROM users WHERE role = 'staff'").first<{ id: number }>())!;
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
      await env.DB.prepare("INSERT INTO attendance_faces (user_id, version, embedding) VALUES (?, 'test-face', ?)")
        .bind(user.id, EMBEDDING).run();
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
        await env.DB.prepare('UPDATE attendance_liveness SET issued_at = ? WHERE id = ?').bind(Date.now() - 5000, step.id).run();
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
      expect(await env.DB.prepare('SELECT id FROM attendance_liveness WHERE id = ?').bind(ticket).first()).toBeNull();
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

    const row = await env.DB.prepare('SELECT photo_key FROM attendance WHERE id = ?').bind(record.id).first<{ photo_key: string }>();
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
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM attendance').first<{ n: number }>())!.n).toBe(0);
  });

  it('basic mode accepts an on-device face score and still checks location', async () => {
    const token = await login('staff@studio99.test', 'staff-pass-1');
    const basic = { ...env, FACE_CHECK_MODE: 'basic' };
    const post = (path: string, body: FormData) => app.request(path, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body }, basic);
    const today = await app.request('/api/attendance/today', { headers: { Authorization: `Bearer ${token}` } }, basic);
    expect(await today.json()).toMatchObject({ faceCheck: 'basic' });
    expect((await post('/api/attendance/check-in', checkInForm())).status).toBe(422);
    expect((await post('/api/attendance/check-in', checkInForm({ faceScore: '0.3' }))).status).toBe(422);
    expect((await post('/api/attendance/check-in', checkInForm({ faceScore: '0.9', lat: '13.0827', lng: '80.2707' }))).status).toBe(422);
    const arrival = await post('/api/attendance/check-in', checkInForm({ faceScore: '0.9' }));
    expect(arrival.status).toBe(201);
    const { record } = await arrival.json() as { record: { id: number; faceScore: number } };
    expect(record.faceScore).toBe(0.9);
    const leave = await post('/api/attendance/check-out', checkInForm({ faceScore: '0.88', shiftId: String(record.id) }));
    expect(leave.status).toBe(200);
    expect(await leave.json()).toMatchObject({ record: { hasCheckoutPhoto: true } });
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
    expect(day.absent.map((p) => p.email)).toEqual(['admin@studio99.test']);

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
    const stored = await env.DB.prepare('SELECT photo_key, checkout_photo_key FROM attendance WHERE id = ?').bind(shift.id)
      .first<{ photo_key: string; checkout_photo_key: string }>();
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
  });
});

describe('fixes', () => {
  it('accepts a check-in inside a larger site even when a smaller one is nearer', async () => {
    // 1 km campus centred 600 m north; the 150 m office is ~500 m away.
    await env.DB.prepare('INSERT INTO sites (name, lat, lng, radius_m) VALUES (?, ?, ?, ?)').bind('Campus', OFFICE.lat + 0.0054, OFFICE.lng, 1000).run();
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
    const shift = await env.DB.prepare('SELECT id FROM attendance').first<{ id: number }>();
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
