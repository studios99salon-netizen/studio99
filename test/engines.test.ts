import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../worker/crypto';
import { app } from '../worker/index';
import { runMaintenance } from '../worker/observe';
import { DEFAULT_RULES, evaluateDay, shiftDate, validateRules, zonedEpoch } from '../worker/rules';
import { forgetPolicy } from '../worker/settings';
import { withFaceTicket } from './face-fixture';

const OFFICE = { lat: 12.9716, lng: 77.5946 };
const FAR = { lat: 13.0827, lng: 80.2707 };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 0xff, 0xd9]);
const now = () => Math.floor(Date.now() / 1000);

let ip = 0;
const call = (path: string, init: RequestInit = {}, token?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', `10.9.${(ip >> 8) & 255}.${ip++ & 255}`);
  return app.request(path, { ...init, headers }, env);
};
const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;

async function addUser(email: string, role: 'admin' | 'staff' = 'staff', siteId: number | null = null) {
  const { hash, salt } = await hashPassword('pass-12345');
  const row = await env.DB.prepare('INSERT INTO users (email, name, password_hash, salt, role, site_id) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(email, email.split('@')[0], hash, salt, role, siteId).first<{ id: number }>();
  return row!.id;
}
async function login(email: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'pass-12345' }) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}
async function addSite(name: string, at = OFFICE) {
  return (await env.DB.prepare('INSERT INTO sites (name, lat, lng, radius_m) VALUES (?, ?, ?, 150) RETURNING id').bind(name, at.lat, at.lng).first<{ id: number }>())!.id;
}
const form = () => {
  const f = new FormData();
  f.append('photo', new File([JPEG], 'selfie.jpg', { type: 'image/jpeg' }));
  for (const [k, v] of Object.entries({ lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 15 })) f.append(k, String(v));
  return f;
};

beforeEach(async () => {
  await env.DB.batch(['employee_invites', 'audit_log', 'idempotency_keys', 'site_managers', 'requests', 'tasks', 'attendance', 'sessions', 'login_failures', 'settings', 'users', 'sites']
    .map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  forgetPolicy();
});

describe('rules engine', () => {
  const tz = 'Asia/Kolkata';
  const at = (hhmm: string, day = '2026-11-06', add = 0) => zonedEpoch(day, hhmm, tz, add);

  it('applies the grace period, then counts lateness from the shift start', () => {
    expect(evaluateDay({ date: '2026-11-06', checkedIn: at('10:09'), checkedOut: null }, DEFAULT_RULES, tz, at('11:00')).late).toBe(false);
    const late = evaluateDay({ date: '2026-11-06', checkedIn: at('10:25'), checkedOut: null }, DEFAULT_RULES, tz, at('11:00'));
    expect(late).toMatchObject({ late: true, lateMinutes: 25, open: true, missedCheckout: false });
  });

  it('classifies the day and computes early leave and overtime', () => {
    const half = evaluateDay({ date: '2026-11-06', checkedIn: at('10:00'), checkedOut: at('15:00') }, DEFAULT_RULES, tz, at('20:00'));
    expect(half).toMatchObject({ dayType: 'half', earlyLeaveMinutes: 240, overtimeMinutes: 0, workMinutes: 300 });
    const long = evaluateDay({ date: '2026-11-06', checkedIn: at('09:30'), checkedOut: at('20:00') }, DEFAULT_RULES, tz, at('21:00'));
    expect(long).toMatchObject({ dayType: 'full', late: false, earlyLeaveMinutes: 0, overtimeMinutes: 90 });
  });

  it('handles shifts that run past midnight', () => {
    const night = { ...DEFAULT_RULES, shiftStart: '22:00', shiftEnd: '06:00' };
    const r = evaluateDay({ date: '2026-11-06', checkedIn: at('22:05'), checkedOut: at('06:30', '2026-11-06', 1) }, night, tz, at('07:00', '2026-11-06', 1));
    expect(r).toMatchObject({ late: false, workMinutes: 505, overtimeMinutes: 25, earlyLeaveMinutes: 0, dayType: 'full' });
  });

  it('dates the hours after midnight to the overnight shift that started the day before', () => {
    const night = validateRules({ shiftStart: '22:00', shiftEnd: '06:00' });
    const on = (hhmm: string, day = '2026-11-07') => new Date(at(hhmm, day) * 1000);
    expect(shiftDate(on('23:30', '2026-11-06'), night, tz)).toBe('2026-11-06');
    expect(shiftDate(on('00:30'), night, tz)).toBe('2026-11-06');
    expect(shiftDate(on('06:00'), night, tz)).toBe('2026-11-07');
    expect(shiftDate(on('00:30', '2026-11-01'), night, tz)).toBe('2026-10-31');
    // A day shift never reaches back, however early someone arrives.
    expect(shiftDate(on('00:30'), DEFAULT_RULES, tz)).toBe('2026-11-07');
    const late = evaluateDay({ date: shiftDate(on('00:30'), night, tz), checkedIn: at('00:30', '2026-11-07'), checkedOut: at('06:00', '2026-11-07') }, night, tz, at('07:00', '2026-11-07'));
    expect(late).toMatchObject({ late: true, lateMinutes: 150, earlyLeaveMinutes: 0 });
  });

  it('flags a shift left open past the limit', () => {
    expect(evaluateDay({ date: '2026-11-06', checkedIn: at('10:00'), checkedOut: null }, DEFAULT_RULES, tz, at('10:00') + 17 * 3600).missedCheckout).toBe(true);
  });

  it('converts local times correctly across a daylight-saving change', () => {
    // New York moved from EDT (UTC-4) to EST (UTC-5) on 2026-11-01.
    expect(new Date(zonedEpoch('2026-10-31', '10:00', 'America/New_York') * 1000).toISOString()).toBe('2026-10-31T14:00:00.000Z');
    expect(new Date(zonedEpoch('2026-11-02', '10:00', 'America/New_York') * 1000).toISOString()).toBe('2026-11-02T15:00:00.000Z');
  });

  it('rejects inconsistent rules', () => {
    expect(() => validateRules({ shiftStart: '9:00' })).toThrow(/09:30/);
    expect(() => validateRules({ halfDayMinutes: 500, fullDayMinutes: 480 })).toThrow(/half day/i);
    expect(() => validateRules({ graceMinutes: -1 })).toThrow(/Grace/);
  });
});

describe('permission engine', () => {
  async function branchSetup() {
    const a = await addSite('Indiranagar');
    const b = await addSite('Koramangala', { lat: 12.9352, lng: 77.6245 });
    const owner = await addUser('owner@s.test', 'admin');
    const manager = await addUser('manager@s.test', 'staff', a);
    const staffA = await addUser('anita@s.test', 'staff', a);
    const staffB = await addUser('bala@s.test', 'staff', b);
    await env.DB.prepare('INSERT INTO site_managers (user_id, site_id) VALUES (?, ?)').bind(manager, a).run();
    return { a, b, owner, manager, staffA, staffB };
  }

  it('gives managers their branch only, and reports access on /me', async () => {
    const ids = await branchSetup();
    const m = await login('manager@s.test');
    const me = await json<{ user: { access: string; managedSiteIds: number[] } }>(call('/api/auth/me', {}, m));
    expect(me.user).toMatchObject({ access: 'manager', managedSiteIds: [ids.a] });

    const day = await json<{ absent: { id: number }[] }>(call('/api/admin/attendance', {}, m));
    expect(day.absent.map((p) => p.id).sort()).toEqual([ids.manager, ids.staffA].sort());
    const people = await json<{ users: { id: number }[] }>(call('/api/admin/users', {}, m));
    expect(people.users.map((u) => u.id)).not.toContain(ids.staffB);

    expect((await call('/api/admin/users', { method: 'POST', body: JSON.stringify({ email: 'x@s.test', name: 'X', password: 'pass-12345' }) }, m)).status).toBe(403);
    expect((await call('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'UTC' }) }, m)).status).toBe(403);
    expect((await call('/api/admin/audit', {}, m)).status).toBe(403);
    const staff = await login('anita@s.test');
    expect((await call('/api/admin/attendance', {}, staff)).status).toBe(403);
  });

  it('scopes request review and blocks reviewing your own request', async () => {
    await branchSetup();
    const m = await login('manager@s.test');
    const req = (who: string) => login(who).then((t) => json<{ request: { id: number } }>(call('/api/requests', { method: 'POST', body: JSON.stringify({ type: 'leave', startDate: '2026-12-01', endDate: '2026-12-01', reason: 'Family' }) }, t)));
    const fromA = await req('anita@s.test');
    const fromB = await req('bala@s.test');
    const own = await req('manager@s.test');
    const review = (id: number) => call(`/api/admin/requests/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) }, m);
    expect((await review(fromA.request.id)).status).toBe(200);
    expect((await review(fromB.request.id)).status).toBe(404);
    expect((await review(own.request.id)).status).toBe(403);
    const list = await json<{ requests: { id: number }[]; counts: { pending: number; approved: number } }>(call('/api/admin/requests', {}, m));
    expect(list.requests.map((r) => r.id)).not.toContain(fromB.request.id);
    expect(list.counts).toMatchObject({ approved: 1, pending: 1 });
  });

  it('only lets managers assign tasks within their team', async () => {
    const ids = await branchSetup();
    const m = await login('manager@s.test');
    const make = (assigneeId: number) => call('/api/admin/tasks', { method: 'POST', body: JSON.stringify({ title: 'Clean station', assigneeId }) }, m);
    expect((await make(ids.staffA)).status).toBe(201);
    expect((await make(ids.staffB)).status).toBe(400);
    const owner = await login('owner@s.test');
    const other = await json<{ task: { id: number } }>(call('/api/admin/tasks', { method: 'POST', body: JSON.stringify({ title: 'Branch B job', assigneeId: ids.staffB }) }, owner));
    expect((await call(`/api/admin/tasks/${other.task.id}`, { method: 'DELETE' }, m)).status).toBe(404);
    expect((await json<{ tasks: unknown[] }>(call('/api/admin/tasks', {}, m))).tasks).toHaveLength(1);
  });

  it('lets an owner make someone a branch manager', async () => {
    const ids = await branchSetup();
    const owner = await login('owner@s.test');
    const res = await call(`/api/admin/users/${ids.staffB}`, { method: 'PATCH', body: JSON.stringify({ managedSiteIds: [ids.b] }) }, owner);
    expect((await json<{ user: { managedSiteIds: number[] } }>(res)).user.managedSiteIds).toEqual([ids.b]);
    expect((await json<{ user: { access: string } }>(call('/api/auth/me', {}, await login('bala@s.test')))).user.access).toBe('manager');
    expect((await call(`/api/admin/users/${ids.staffB}`, { method: 'PATCH', body: JSON.stringify({ managedSiteIds: [999] }) }, owner)).status).toBe(400);
  });
});

describe('audit history engine', () => {
  it('records who changed what, with before/after values, and never stores secrets', async () => {
    await addSite('Office');
    await addUser('owner@s.test', 'admin');
    const staffId = await addUser('staff@s.test');
    const owner = await login('owner@s.test');
    await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ password: 'new-pass-123', name: 'Staff Person' }) }, owner);
    await call('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ rules: { graceMinutes: 5 } }) }, owner);
    const { entries } = await json<{ entries: { action: string; actor: string; summary: string; before: Record<string, unknown>; after: Record<string, unknown> }[] }>(call('/api/admin/audit', {}, owner));
    expect(entries.map((e) => e.action)).toEqual(['settings.update', 'user.update']);
    expect(entries[0].after).toMatchObject({ rules: { graceMinutes: 5 } });
    expect(entries[0].before).toMatchObject({ rules: { graceMinutes: 10 } });
    expect(entries[1]).toMatchObject({ actor: 'owner', summary: expect.stringContaining('password reset') });
    const raw = await env.DB.prepare('SELECT before_json || after_json AS j FROM audit_log').all<{ j: string }>();
    expect(raw.results.map((r) => r.j).join('')).not.toMatch(/new-pass-123|password_hash|salt/);
  });

  it('requires a reason to correct attendance, and keeps it', async () => {
    await addSite('Office');
    await addUser('owner@s.test', 'admin');
    await addUser('staff@s.test');
    const staff = await login('staff@s.test');
    const { record } = await json<{ record: { id: number; checkedInAt: number } }>(call('/api/attendance/check-in', { method: 'POST', body: await withFaceTicket(form(), staff) }, staff));
    const owner = await login('owner@s.test');
    const out = record.checkedInAt + 60_000;
    const fix = (reason?: string) => call(`/api/admin/attendance/${record.id}`, { method: 'PATCH', body: JSON.stringify({ checkedOutAt: out, reason }) }, owner);
    expect((await fix()).status).toBe(400);
    const fixed = await json<{ record: { checkedOutAt: number; corrected: boolean } }>(fix('Forgot to clock out, confirmed on CCTV'));
    expect(fixed.record).toMatchObject({ checkedOutAt: Math.floor(out / 1000) * 1000, corrected: true });
    const { entries } = await json<{ entries: { action: string; reason: string }[] }>(call('/api/admin/audit?entity=attendance', {}, owner));
    expect(entries[0]).toMatchObject({ action: 'attendance.correct', reason: 'Forgot to clock out, confirmed on CCTV' });
  });
});

describe('retry engine', () => {
  it('runs a request once and replays the answer for the same key', async () => {
    await addUser('staff@s.test');
    const t = await login('staff@s.test');
    const send = (key: string, path = '/api/requests') => call(path, {
      method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ type: 'late', startDate: '2026-12-01', endDate: '2026-12-01', reason: 'Bus delay' }),
    }, t);
    const first = await send('retry-key-0001');
    const second = await send('retry-key-0001');
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get('Idempotent-Replayed')).toBe('true');
    expect((await json<{ request: { id: number } }>(second)).request.id).toBe((await json<{ request: { id: number } }>(first)).request.id);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM requests').first<{ n: number }>())!.n).toBe(1);
    expect((await send('retry-key-0001', '/api/admin/tasks')).status).toBe(422);
    expect((await send('bad key!')).status).toBe(400);
  });

  it('replays a check-in instead of reporting a duplicate', async () => {
    await addSite('Office');
    await addUser('staff@s.test');
    const t = await login('staff@s.test');
    const body = await withFaceTicket(form(), t);
    const send = () => call('/api/attendance/check-in', { method: 'POST', headers: { 'Idempotency-Key': 'checkin-abc-123' }, body }, t);
    const a = await send();
    const b = await send();
    expect([a.status, b.status]).toEqual([201, 201]);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM attendance').first<{ n: number }>())!.n).toBe(1);
  });
});

describe('API protection engine', () => {
  it('limits sign-in attempts per IP', async () => {
    await addUser('staff@s.test');
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await call('/api/auth/login', { method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.7' }, body: JSON.stringify({ email: `n${i}@s.test`, password: 'whatever-1' }) });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it('rejects oversized bodies and control characters', async () => {
    await addUser('owner@s.test', 'admin');
    const owner = await login('owner@s.test');
    const big = JSON.stringify({ name: 'x'.repeat(40_000) });
    expect((await call('/api/admin/sites', { method: 'POST', body: big, headers: { 'Content-Length': String(big.length) } }, owner)).status).toBe(413);
    const res = await call('/api/admin/sites', { method: 'POST', body: JSON.stringify({ name: 'Bad\u0007name', ...OFFICE, radiusM: 100 }) }, owner);
    expect(res.status).toBe(400);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Request-Id')).toBeTruthy();
  });
});

describe('overnight shifts and missed check-outs', () => {
  it('clocks out after midnight against last night’s shift', async () => {
    await addSite('Office');
    const id = await addUser('night@s.test');
    const t = await login('night@s.test');
    await env.DB.prepare("INSERT INTO attendance (user_id, date, checked_in_at, photo_key, lat, lng, accuracy_m, site_id, distance_m, face_score) VALUES (?, '2000-01-01', ?, 'k', 0, 0, 5, NULL, 0, 0.9)")
      .bind(id, now() - 8 * 3600).run();
    const today = await json<{ record: { date: string; checkedOutAt: number | null } }>(call('/api/attendance/today', {}, t));
    expect(today.record).toMatchObject({ date: '2000-01-01', checkedOutAt: null });
    expect((await call('/api/attendance/check-in', { method: 'POST', body: form() }, t)).status).toBe(409);
    const shift = await env.DB.prepare('SELECT id FROM attendance WHERE user_id = ?').bind(id).first<{ id: number }>();
    const out = await call('/api/attendance/check-out', { method: 'POST', body: await withFaceTicket(form(), t, 'out', shift!.id) }, t);
    expect(out.status).toBe(200);
    expect((await json<{ record: { workMinutes: number } }>(out)).record.workMinutes).toBeGreaterThanOrEqual(479);
  });

  it('refuses to close a shift left open too long, and the nightly job reports it', async () => {
    await addSite('Office');
    const id = await addUser('staff@s.test');
    const t = await login('staff@s.test');
    const today = (await json<{ date: string }>(call('/api/attendance/today', {}, t))).date;
    await env.DB.prepare('INSERT INTO attendance (user_id, date, checked_in_at, photo_key, lat, lng, accuracy_m, site_id, distance_m, face_score) VALUES (?, ?, ?, ?, 0, 0, 5, NULL, 0, 0.9)')
      .bind(id, today, now() - 20 * 3600, 'k').run();
    const res = await call('/api/attendance/check-out', { method: 'POST', body: form() }, t);
    expect(res.status).toBe(409);
    expect((await json<{ error: string }>(res)).error).toMatch(/left open/);
    await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind('old', id, now() - 10).run();
    const summary = await runMaintenance(env);
    expect(summary).toMatchObject({ missedCheckouts: 1, expiredSessions: 1 });
  });
});

describe('monitoring engine', () => {
  it('reports dependency health', async () => {
    const res = await call('/api/health?deep');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, database: { ok: true }, storage: { ok: true } });
  });

  it('returns a request id with errors so problems can be traced', async () => {
    const res = await call('/api/admin/users');
    expect(res.status).toBe(401);
    const body = await json<{ requestId: string }>(res);
    expect(body.requestId).toBe(res.headers.get('X-Request-Id'));
  });

  it('keeps the far-away check-in rule intact', async () => {
    await addSite('Office');
    await addUser('staff@s.test');
    const t = await login('staff@s.test');
    const f = form();
    f.set('lat', String(FAR.lat)); f.set('lng', String(FAR.lng));
    expect((await call('/api/attendance/check-in', { method: 'POST', body: f }, t)).status).toBe(422);
  });
});

describe('employee profiles', () => {
  const email = 'employee@s.test';
  const code = 'a123456789b123456789c123456789d1';
  const register = (over = {}) => call('/api/employee/register', {
    method: 'POST', body: JSON.stringify({ email, code, name: 'New Employee', password: 'pass-12345', ...over }),
  });

  it('lets employees claim a branch invite once and edit only their own profile', async () => {
    const siteId = await addSite('Indiranagar');
    const ownerId = await addUser('owner@s.test', 'admin');
    await addUser('other@s.test');
    const owner = await login('owner@s.test');
    const other = await login('other@s.test');
    const issue = { method: 'PUT', body: JSON.stringify({ email, code, siteId }) };
    expect((await call('/api/admin/employee-invites', issue, other)).status).toBe(403);
    expect((await register()).status).toBe(422);
    expect((await call('/api/admin/employee-invites', issue, owner)).status).toBe(200);
    expect((await register({ email: 'wrong@s.test' })).status).toBe(422);
    const claims = await Promise.all([register({ role: 'admin', siteId: null }), register()]);
    expect(claims.map((r) => r.status).sort()).toEqual([201, 422]);

    const token = await login(email);
    const { user } = await json<{ user: { id: number } }>(call('/api/auth/me', {}, token));
    expect(user).toMatchObject({ name: 'New Employee', role: 'staff', siteId });
    expect(await json(call('/api/employee/profile', {}, token))).toEqual({ profile: { phone: '', branch: 'Indiranagar' } });
    expect((await call('/api/employee/profile', { method: 'PATCH', body: JSON.stringify({ name: 'A Name', phone: 'invalid' }) }, token)).status).toBe(400);
    expect((await call('/api/employee/profile', {
      method: 'PATCH', body: JSON.stringify({ name: 'A Name', phone: '+91 99001 23456', id: ownerId, email: 'owner@s.test', role: 'admin', siteId: null }),
    }, token)).status).toBe(200);
    expect(await json(call('/api/auth/me', {}, token))).toMatchObject({ user: { id: user.id, name: 'A Name', email, role: 'staff', siteId } });
    expect(await json(call('/api/employee/profile', {}, token))).toEqual({ profile: { phone: '+91 99001 23456', branch: 'Indiranagar' } });
    expect(await json(call('/api/auth/me', {}, owner))).toMatchObject({ user: { id: ownerId, name: 'owner', role: 'admin' } });
    expect(await json(call('/api/employee/profile', {}, other))).toEqual({ profile: { phone: '', branch: null } });
  });

  it('rejects replaced, expired and revoked invitations', async () => {
    await addUser('owner@s.test', 'admin');
    const owner = await login('owner@s.test');
    const replacement = 'b123456789b123456789c123456789d1';
    const issue = (value: string) => call('/api/admin/employee-invites', { method: 'PUT', body: JSON.stringify({ email, code: value }) }, owner);
    expect((await issue(code)).status).toBe(200);
    expect((await issue(replacement)).status).toBe(200);
    expect((await register()).status).toBe(422);
    await env.DB.prepare('UPDATE employee_invites SET expires_at = 0').run();
    expect((await register({ code: replacement })).status).toBe(422);
    expect((await issue(code)).status).toBe(200);
    expect((await call(`/api/admin/employee-invites?email=${email}`, { method: 'DELETE' }, owner)).status).toBe(200);
    expect((await register()).status).toBe(422);
  });
});

describe('monthly compensation', () => {
  it('restricts pay to the employee and admins, with a bonus at the target threshold', async () => {
    const siteId = await addSite('Office');
    await addUser('owner@s.test', 'admin');
    const employeeId = await addUser('employee@s.test', 'staff', siteId);
    const managerId = await addUser('manager@s.test', 'staff', siteId);
    await env.DB.prepare('INSERT INTO site_managers (user_id, site_id) VALUES (?, ?)').bind(managerId, siteId).run();
    const [owner, employee, manager] = await Promise.all([login('owner@s.test'), login('employee@s.test'), login('manager@s.test')]);
    const self = '/api/compensation?month=2026-11';
    const admin = `/api/admin/users/${employeeId}/compensation?month=2026-11`;
    const salaryPaise = 2_800_010;
    const bonusPaise = 300_015;
    const settings = { salaryPaise, bonusPaise, targetLabel: 'Client appointments', targetQuantity: 40 };
    const save = (completedQuantity: number, token: string, over = {}) => call(admin, {
      method: 'PUT', body: JSON.stringify({ ...settings, completedQuantity, ...over }),
    }, token);

    expect((await call(self)).status).toBe(401);
    expect((await call(admin, {}, manager)).status).toBe(403);
    expect((await save(40, manager)).status).toBe(403);
    expect((await save(40, employee)).status).toBe(403);
    expect(await json(call(self, {}, employee))).toEqual({ month: '2026-11', compensation: null });
    expect((await call('/api/compensation?month=2026-13', {}, employee)).status).toBe(400);
    expect((await save(39, owner, { salaryPaise: 4.99 })).status).toBe(400);
    expect((await save(39, owner, { targetQuantity: 0 })).status).toBe(400);
    expect((await save(39, owner)).status).toBe(200);
    expect(await json(call(admin, {}, owner))).toMatchObject({ compensation: { ...settings, completedQuantity: 39 } });
    expect(await json(call(self, {}, employee))).toMatchObject({
      compensation: { ...settings, completedQuantity: 39, targetMet: false, earnedBonusPaise: 0, grossPaise: salaryPaise },
    });
    expect((await save(40, owner)).status).toBe(200);
    const response = await call(self, {}, employee);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await json(response)).toMatchObject({
      compensation: { completedQuantity: 40, targetMet: true, earnedBonusPaise: bonusPaise, grossPaise: salaryPaise + bonusPaise },
    });
    expect((await save(44, owner)).status).toBe(200);
    expect(await json(call(self, {}, employee))).toMatchObject({ compensation: { completedQuantity: 44, earnedBonusPaise: bonusPaise } });
    expect(await json(call('/api/compensation?month=2026-10', {}, employee))).toEqual({ month: '2026-10', compensation: null });
    expect(await json(call(`${self}&userId=${employeeId}`, {}, manager))).toEqual({ month: '2026-11', compensation: null });
    expect(await json(call('/api/admin/audit?entity=compensation', {}, owner))).toMatchObject({
      entries: [{ after: { month: '2026-11' } }, { after: { month: '2026-11' } }, { after: { month: '2026-11' } }],
    });
  });
});
