// Backend hardening: malformed input, password changes, attendance added by hand, approved leave, rejection logs.
import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '../worker/crypto';
import { dateInTimezone } from '../worker/geo';
import { zonedEpoch } from '../worker/rules';
import { forgetPolicy } from '../worker/settings';
import { app } from '../worker/index';
import { addManager, db, insertAttendance, insertSite, insertUser, resetDb } from './db';
import { AUTO } from '../worker/mongo';

const TZ = 'Asia/Kolkata';

async function addUser(email: string, role: 'admin' | 'staff' = 'staff', siteId: number | null = null, password = 'pass-12345') {
  const { hash, salt } = await hashPassword(password);
  return insertUser({ email, hash, salt, role, siteId });
}

const call = (path: string, init: RequestInit = {}, token?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`);
  return app.request(path, { ...init, headers }, env);
};
const json = async <T>(res: Response | Promise<Response>) => (await res).json() as Promise<T>;

async function login(email: string, password = 'pass-12345'): Promise<string> {
  const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  expect(res.status).toBe(200);
  return (await json<{ token: string }>(res)).token;
}

/** Yesterday in the salon's timezone, so hand-added times are always in the past. */
function yesterday() {
  const today = dateInTimezone(new Date(), TZ);
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}
const at = (date: string, hhmm: string) => zonedEpoch(date, hhmm, TZ) * 1000;

let siteId = 0;
let admin = '';
let staffId = 0;

beforeEach(async () => {
  await resetDb();
  forgetPolicy();
  siteId = await insertSite('Office', 12.9716, 77.5946, 150);
  await addUser('owner@s.test', 'admin');
  staffId = await addUser('staff@s.test', 'staff', siteId);
  admin = await login('owner@s.test');
});

describe('malformed requests', () => {
  it('answers 400, never 500, when a JSON body is null, a list or a number', async () => {
    const routes: [string, string][] = [
      ['POST', '/api/auth/login'], ['POST', '/api/requests'], ['PATCH', '/api/tasks/1'],
      ['POST', '/api/admin/tasks'], ['PATCH', '/api/admin/requests/1'], ['POST', '/api/admin/sites'],
      ['PUT', '/api/admin/settings'], ['POST', '/api/admin/users'], ['PATCH', `/api/admin/users/${staffId}`],
      ['POST', '/api/admin/attendance'], ['POST', '/api/auth/password'],
    ];
    for (const [method, path] of routes) {
      await Promise.all(['null', '[]', '7', '{not json'].map(async (body) => {
        const res = await call(path, { method, body }, path === '/api/auth/login' ? undefined : admin);
        expect(res.status, `${method} ${path} ${body}`).toBeLessThan(500);
      }));
    }
  }, 180_000);

  it('does not turn `true` or a fraction into a person id', async () => {
    for (const assigneeId of [true, 1.5, '1e3', 'abc', -1]) {
      const res = await call('/api/admin/tasks', { method: 'POST', body: JSON.stringify({ title: 'Restock', assigneeId }) }, admin);
      expect(res.status, String(assigneeId)).toBe(400);
    }
    const ok = await call('/api/admin/tasks', { method: 'POST', body: JSON.stringify({ title: 'Restock', assigneeId: String(staffId) }) }, admin);
    expect(ok.status).toBe(201);
    expect(await json<{ task: { assignee: { id: number } } }>(ok)).toMatchObject({ task: { assignee: { id: staffId } } });
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ managedSiteIds: [true] }) }, admin)).status).toBe(400);
  });

  it('answers 404 when resetting the face scan of someone who does not exist', async () => {
    expect((await call('/api/admin/users/99999/face', { method: 'DELETE' }, admin)).status).toBe(404);
    expect(await db().audit_log.findOne({ action: 'face.remove' })).toBeNull();
  });
});

describe('changing your own password', () => {
  it('needs the current password, keeps this device signed in and signs out the others', async () => {
    const phone = await login('staff@s.test');
    const tablet = await login('staff@s.test');
    const change = (body: object) => call('/api/auth/password', { method: 'POST', body: JSON.stringify(body) }, phone);

    const wrong = await change({ currentPassword: 'not-it', newPassword: 'brand-new-pass' });
    expect(wrong.status).toBe(403); // not 401, which would sign the app out
    expect((await call('/api/auth/me', {}, phone)).status).toBe(200);
    expect((await change({ currentPassword: 'pass-12345', newPassword: 'short' })).status).toBe(400);
    expect((await change({ currentPassword: 'pass-12345', newPassword: 'pass-12345' })).status).toBe(400);

    expect((await change({ currentPassword: 'pass-12345', newPassword: 'brand-new-pass' })).status).toBe(200);
    expect((await call('/api/auth/me', {}, phone)).status).toBe(200);
    expect((await call('/api/auth/me', {}, tablet)).status).toBe(401);
    expect((await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'staff@s.test', password: 'pass-12345' }) })).status).toBe(401);
    await login('staff@s.test', 'brand-new-pass');
    const entry = await db().audit_log.findOne({ action: 'user.password' });
    expect(entry?.summary).toBe('staff changed their password');
    expect(entry?.after_json).toBeNull();
  });

  it('counts wrong current passwords toward the sign-in lockout', async () => {
    const token = await login('staff@s.test');
    for (let i = 0; i < 8; i++) {
      await call('/api/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword: `guess-${i}`, newPassword: 'brand-new-pass' }) }, token);
    }
    const locked = await call('/api/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword: 'pass-12345', newPassword: 'brand-new-pass' }) }, token);
    expect(locked.status).toBe(429);
  });
});

describe('attendance added by hand', () => {
  const add = (body: object, token = admin) => call('/api/admin/attendance', { method: 'POST', body: JSON.stringify(body) }, token);

  it('records a missed day with a reason, marks it everywhere and has no photo', async () => {
    const date = yesterday();
    const res = await add({ userId: staffId, date, checkedInAt: at(date, '10:05'), checkedOutAt: at(date, '18:35'), reason: 'Phone battery died; confirmed by manager' });
    expect(res.status).toBe(201);
    const { record } = await json<{ record: { id: number; manual: boolean; corrected: boolean; workMinutes: number; siteName: string } }>(res);
    expect(record).toMatchObject({ manual: true, workMinutes: 510, siteName: 'Office' });

    const entry = await db().audit_log.findOne({ action: 'attendance.add' });
    const audit = entry && { entity_id: entry.entity_id, reason: entry.reason };
    expect(audit).toEqual({ entity_id: record.id, reason: 'Phone battery died; confirmed by manager' });
    expect((await call(`/api/admin/photo/${record.id}`, {}, admin)).status).toBe(404);

    const staff = await login('staff@s.test');
    const history = await json<{ records: { id: number; manual: boolean }[] }>(call(`/api/attendance/me?month=${date.slice(0, 7)}`, {}, staff));
    expect(history.records.find((r) => r.id === record.id)?.manual).toBe(true);

    const csv = await (await call(`/api/admin/export.csv?from=${date}&to=${date}`, {}, admin)).text();
    const [header, row] = csv.trim().split('\r\n');
    expect(header.endsWith('Face score,Added by hand')).toBe(true);
    expect(row.endsWith(',,,,yes')).toBe(true);

    const again = await add({ userId: staffId, date, checkedInAt: at(date, '11:00'), reason: 'Second try at this' });
    expect(again.status).toBe(409);
  });

  it('rejects future days, times off the chosen date, bad ranges and missing reasons', async () => {
    const date = yesterday();
    const today = dateInTimezone(new Date(), TZ);
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect((await add({ userId: staffId, date: tomorrow, checkedInAt: at(tomorrow, '10:00'), reason: 'Planned ahead' })).status).toBe(400);
    expect((await add({ userId: staffId, date, checkedInAt: at(today, '00:05'), reason: 'Wrong day here' })).status).toBe(400);
    expect((await add({ userId: staffId, date, checkedInAt: at(date, '18:00'), checkedOutAt: at(date, '09:00'), reason: 'Backwards times' })).status).toBe(400);
    expect((await add({ userId: staffId, date, checkedInAt: at(date, '10:00') })).status).toBe(400);
    expect((await add({ userId: 99999, date, checkedInAt: at(date, '10:00'), reason: 'Nobody at all' })).status).toBe(404);
    expect(await db().attendance.count()).toBe(0);
  });

  it('keeps branch managers to their own team, and never their own day', async () => {
    const otherSite = await insertSite('Other', 13, 77.6, 150);
    const managerId = await addUser('manager@s.test', 'staff', siteId);
    const outsider = await addUser('outsider@s.test', 'staff', otherSite);
    await addManager(managerId, siteId);
    const manager = await login('manager@s.test');
    const date = yesterday();
    const day = { date, checkedInAt: at(date, '10:00'), reason: 'Forgot to clock in' };
    expect((await add({ ...day, userId: outsider }, manager)).status).toBe(404);
    expect((await add({ ...day, userId: managerId }, manager)).status).toBe(403);
    expect((await add({ ...day, userId: staffId }, manager)).status).toBe(201);
    const staff = await login('staff@s.test');
    expect((await add({ ...day, userId: staffId }, staff)).status).toBe(403);
  });
});

describe('approved leave on the attendance dashboard', () => {
  it('lists people on approved leave or working from home apart from the absent', async () => {
    const remoteId = await addUser('remote@s.test', 'staff', siteId);
    const pendingId = await addUser('pending@s.test', 'staff', siteId);
    const date = dateInTimezone(new Date(), TZ);
    const request = (userId: number, type: string, reason: string, status = 'pending') => ({
      _id: AUTO, user_id: userId, type, start_date: date, end_date: date, reason, status, review_note: null, reviewed_by: null, reviewed_at: null, created_at: 0,
    });
    await db().requests.insertMany([
      request(staffId, 'leave', 'Wedding', 'approved'), request(remoteId, 'remote', 'Plumber', 'approved'), request(pendingId, 'leave', 'Not yet reviewed'),
    ]);
    const day = await json<{ absent: { id: number }[]; onLeave: { id: number; type: string }[]; summary: { absent: number; onLeave: number } }>(
      call(`/api/admin/attendance?date=${date}`, {}, admin));
    expect(day.onLeave.map((p) => [p.id, p.type]).sort()).toEqual([[staffId, 'leave'], [remoteId, 'remote']].sort());
    expect(day.absent.map((p) => p.id)).toContain(pendingId);
    expect(day.absent.map((p) => p.id)).not.toContain(staffId);
    expect(day.summary.onLeave).toBe(2);
    expect(day.summary.absent).toBe(day.absent.length);
  });
});

describe('work locations', () => {
  it('renames a branch to a short name', async () => {
    const res = await call('/api/admin/sites', { method: 'POST', body: JSON.stringify({ name: 'Sai Bliss Complex, Vidya Nagar Cross Rd', lat: 13.16, lng: 77.63, radiusM: 150 }) }, admin);
    const { site } = (await res.json()) as { site: { id: number } };
    const renamed = await call(`/api/admin/sites/${site.id}`, { method: 'PATCH', body: JSON.stringify({ name: ' Chikkajala ' }) }, admin);
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { site: { name: string } }).site.name).toBe('Chikkajala');
    expect((await call(`/api/admin/sites/${site.id}`, { method: 'PATCH', body: JSON.stringify({ name: '' }) }, admin)).status).toBe(400);
    expect((await call('/api/admin/sites/99999', { method: 'PATCH', body: JSON.stringify({ name: 'X' }) }, admin)).status).toBe(404);
  });
});

describe('rejection logs', () => {
  it('logs why a request was turned down, without the request body', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await call('/api/admin/sites', { method: 'POST', body: JSON.stringify({ name: 'Annex', lat: 12, lng: 77, radiusM: 9 }) }, admin);
      expect(res.status).toBe(400);
      const lines = warn.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      const rejected = lines.find((l) => l.event === 'rejected');
      expect(rejected).toMatchObject({ status: 400, path: '/api/admin/sites', reason: 'Radius must be between 20 and 5000 metres' });
      expect(JSON.stringify(rejected)).not.toContain('Annex');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('employee overview', () => {
  it('lists everyone with age, salary, targets given and completed, bonus and days present (admins only)', async () => {
    const month = '2026-11';
    // Date of birth: validated, saved, and turned into an age.
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ dateOfBirth: '2999-01-01' }) }, admin)).status).toBe(400);
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ dateOfBirth: '1990-02-30' }) }, admin)).status).toBe(400);
    const saved = await json<{ user: { dateOfBirth: string } }>(call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ dateOfBirth: '1995-06-15' }) }, admin));
    expect(saved.user.dateOfBirth).toBe('1995-06-15');

    const pay = await call(`/api/admin/users/${staffId}/compensation?month=${month}`, { method: 'PUT', body: JSON.stringify({
      salaryPaise: 2_500_000,
      targets: [
        { label: 'Haircuts', targetQuantity: 40, completedQuantity: 42, bonusPaise: 200_000 },
        { label: 'Product sales', targetQuantity: 10, completedQuantity: 6, bonusPaise: 100_000 },
      ],
    }) }, admin);
    expect(pay.status).toBe(200);
    await insertAttendance({ userId: staffId, date: `${month}-03`, checkedInAt: 1_700_000_000 });
    await insertAttendance({ userId: staffId, date: `${month}-04`, checkedInAt: 1_700_090_000 });

    const res = await call(`/api/admin/employees?month=${month}`, {}, admin);
    expect(res.status).toBe(200);
    const body = await json<{ employees: Record<string, unknown>[]; totals: Record<string, number>; today: string }>(res);
    const staff = body.employees.find((e) => e.id === staffId)!;
    const [y, m, d] = body.today.split('-').map(Number);
    expect(staff).toMatchObject({
      name: 'staff', branch: 'Office', dateOfBirth: '1995-06-15', age: y - 1995 - (m < 6 || (m === 6 && d < 15) ? 1 : 0),
      targetQuantity: 50, completedQuantity: 48, daysPresent: 2,
      compensation: { salaryPaise: 2_500_000, earnedBonusPaise: 200_000, grossPaise: 2_700_000, targetsMet: 1 },
    });
    const owner = body.employees.find((e) => e.id !== staffId)!;
    expect(owner).toMatchObject({ compensation: null, age: null, daysPresent: 0 });
    // The owner has no pay, so they are not counted among the employees.
    expect(body.totals).toMatchObject({ people: 1, payrollPaise: 2_700_000, bonusPaise: 200_000, targetQuantity: 50, completedQuantity: 48, withoutPay: 0 });

    // Pay is private: staff and branch managers cannot read it.
    expect((await call('/api/admin/employees', {}, await login('staff@s.test'))).status).toBe(403);
    const managerId = await addUser('manager@s.test', 'staff', siteId);
    await addManager(managerId, siteId);
    expect((await call('/api/admin/employees', {}, await login('manager@s.test'))).status).toBe(403);
    expect((await call('/api/admin/employees?month=2026-13', {}, admin)).status).toBe(400);
  });
});

it('limits history and photo lookup to this employee and seven salon dates', async () => {
  const staff = await login('staff@s.test');
  const other = await addUser('other@s.test', 'staff');
  const { addDays } = await import('../worker/calendar');
  const today = dateInTimezone(new Date(), TZ);
  const create = (userId: number, date: string) => insertAttendance({ userId, date, checkedInAt: at(date, '09:00') / 1000 });
  const expired = await create(staffId, addDays(today, -7));
  const first = await create(staffId, addDays(today, -6));
  const yesterdayId = await create(staffId, addDays(today, -1));
  await create(other, today);
  await create(staffId, addDays(today, 1));
  const history = await call('/api/attendance/me?userId=' + other, {}, staff);
  expect(history.headers.get('cache-control')).toContain('no-store');
  const week = await json<{ today: string; from: string; records: { id: number }[] }>(history);
  expect(week.today).toBe(today);
  expect(week.from).toBe(addDays(today, -6));
  expect(week.records.map(r => r.id)).toEqual([yesterdayId, first]);
  expect((await call('/api/attendance/photo/' + expired, {}, staff)).status).toBe(404);
  expect((await call('/api/attendance/me', {})).status).toBe(401);
});
