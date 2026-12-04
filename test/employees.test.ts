import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BulkLoginResult } from '../src/company-email';
import { freeLocalPart, localPartFor } from '../src/company-email';
import { hashPassword } from '../worker/crypto';
import { app } from '../worker/index';
import { forgetPolicy } from '../worker/settings';
import { db, insertAttendance, insertSite, insertUser, resetDb } from './db';

const call = (path: string, init: RequestInit = {}, token?: string, bindings: Env = env) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  headers.set('CF-Connecting-IP', `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`);
  return app.request(path, { ...init, headers }, bindings);
};

async function login(email: string, password: string): Promise<string> {
  const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

/** Most tests cover one rule per address; the deployed app relies on the zone's catch-all instead. */
const perAddress = { ...env, EMAIL_CATCH_ALL: 'false' } as unknown as Env;

const bulk = (people: unknown, token: string, bindings: Env = perAddress, siteId: number | null = null) =>
  call('/api/admin/users/bulk', { method: 'POST', body: JSON.stringify({ people, siteId }) }, token, bindings);

/** The parts of src/employee-profile.ts these tests read (that file's imports are browser-only). */
interface EmployeeProfile {
  employee: Record<string, unknown>; compensation: Record<string, unknown> | null;
  attendance: { daysPresent: number; records: { date: string }[] };
  goals: { title: string }[]; requests: { reason: string }[]; tasks: { title: string }[]; devices: unknown[];
}

let admin = '';
let staff = '';
let staffId = 0;
let siteId = 0;

beforeEach(async () => {
  await resetDb();
  forgetPolicy();
  const a = await hashPassword('admin-pass-1');
  await insertUser({ email: 'boss@studio99.test', hash: a.hash, salt: a.salt, role: 'admin' });
  const s = await hashPassword('staff-pass-1');
  siteId = await insertSite('Koramangala', 12.9716, 77.5946);
  staffId = await insertUser({ email: 'asha@studio99.test', hash: s.hash, salt: s.salt, name: 'Asha Verma', siteId });
  admin = await login('boss@studio99.test', 'admin-pass-1');
  staff = await login('asha@studio99.test', 'staff-pass-1');
});
afterEach(() => { vi.restoreAllMocks(); });

describe('company addresses', () => {
  it('turns names into addresses and steps past taken or reserved ones', () => {
    expect(localPartFor('  Asha  Verma ')).toBe('asha.verma');
    expect(localPartFor('José D’Souza')).toBe('jose.d.souza');
    expect(localPartFor('आशा')).toBe('');
    expect(freeLocalPart('asha.verma', new Set(['asha.verma', 'asha.verma2']))).toBe('asha.verma3');
    expect(freeLocalPart('owner', new Set())).toBe('owner2');
    expect(freeLocalPart('', new Set())).toBe('staff');
  });

  it('creates several logins at once that can sign in with their own password', async () => {
    const res = await bulk([
      { name: 'Ravi Kumar', local: 'ravi.kumar', password: 'ravi-start-1' },
      { name: 'Meena Iyer', local: 'Meena', password: 'meena-start-1' },
    ], admin, perAddress, siteId);
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toContain('ravi-start-1');
    const { users } = JSON.parse(text) as { users: BulkLoginResult[] };
    expect(users.map((u) => u.email)).toEqual(['ravi.kumar@salon99.studio', 'meena@salon99.studio']);
    // No Cloudflare token in tests: the logins are made, forwarding is reported as missing.
    expect(users.every((u) => u.mailbox === 'none' && u.mailError)).toBe(true);

    const ravi = await login('ravi.kumar@salon99.studio', 'ravi-start-1');
    const me = (await (await call('/api/auth/me', {}, ravi)).json()) as { user: { role: string; siteId: number; name: string } };
    expect(me.user).toMatchObject({ role: 'staff', siteId, name: 'Ravi Kumar' });
    expect(await db().audit_log.count({ action: 'user.create' })).toBe(2);
  });

  it('adds a forwarding rule for each address when Cloudflare is connected', async () => {
    const sent: { url: string; body: { matchers: { value: string }[]; actions: { type: string; value: string[] }[] }; auth: string | null }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      sent.push({ url: String(url), body, auth: new Headers(init?.headers).get('Authorization') });
      if (body.matchers[0].value.startsWith('fail')) return Response.json({ success: false, errors: [{ message: 'Rule limit reached' }] }, { status: 400 });
      return Response.json({ success: true, result: { id: `rule-${sent.length}` } });
    });
    const withToken = { ...perAddress, CLOUDFLARE_EMAIL_TOKEN: 'test-token' } as Env;
    const res = await bulk([
      { name: 'Ravi Kumar', local: 'ravi', password: 'ravi-start-1' },
      { name: 'Fail Case', local: 'fail', password: 'fail-start-1' },
    ], admin, withToken);
    const { users } = (await res.json()) as { users: BulkLoginResult[] };
    expect(sent).toHaveLength(2);
    expect(sent[0].url).toBe(`https://api.cloudflare.com/client/v4/zones/${env.EMAIL_ZONE_ID}/email/routing/rules`);
    expect(sent[0].auth).toBe('Bearer test-token');
    expect(sent[0].body.actions).toEqual([{ type: 'forward', value: [env.EMAIL_FORWARD_TO] }]);
    expect(users[0]).toMatchObject({ mailbox: 'forwarding', mailError: null });
    expect(users[1].mailbox).toBe('none');
    expect(users[1].mailError).toContain('Rule limit reached');
    expect((await db().users.findOne({ email: 'ravi@salon99.studio' }))?.mail_rule_id).toMatch(/^rule-/);

    // Without a token there is nothing to retry with.
    expect((await call(`/api/admin/users/${users[1].id}/mailbox`, { method: 'POST' }, admin, perAddress)).status).toBe(409);
    // The one that failed can be retried later.
    const retry = await call(`/api/admin/users/${users[1].id}/mailbox`, { method: 'POST' }, admin, withToken);
    expect(retry.status).toBe(502);
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ success: true, result: { id: 'rule-late' } }));
    expect((await call(`/api/admin/users/${users[1].id}/mailbox`, { method: 'POST' }, admin, withToken)).status).toBe(200);
    expect((await db().users.findOne({ _id: users[1].id }))?.mail_rule_id).toBe('rule-late');
  });

  it('treats every address as forwarded when the zone has a catch-all rule', async () => {
    const cloudflare = vi.spyOn(globalThis, 'fetch');
    const res = await bulk([{ name: 'Ravi Kumar', local: 'ravi', password: 'ravi-start-1' }], admin, env);
    const { users } = (await res.json()) as { users: BulkLoginResult[] };
    expect(users[0]).toMatchObject({ mailbox: 'forwarding', mailError: null });
    expect(cloudflare).not.toHaveBeenCalled();
    expect(await (await call('/api/admin/mail', {}, admin)).json()).toMatchObject({ forwarding: true });
    const profile = (await (await call(`/api/admin/employees/${users[0].id}`, {}, admin)).json()) as EmployeeProfile;
    expect(profile.employee.mailbox).toBe('forwarding');
  });

  it('creates nobody when one address is invalid, reserved, repeated or taken', async () => {
    const ok = { name: 'Ravi Kumar', local: 'ravi', password: 'ravi-start-1' };
    for (const people of [
      [ok, { name: 'Bad', local: 'bad address', password: 'bad-start-1' }],
      [ok, { name: 'Owner', local: 'owner', password: 'own-start-1' }],
      [ok, { ...ok, name: 'Ravi Two' }],
      [ok, { name: 'Short', local: 'short', password: 'short' }],
      [],
      Array.from({ length: 26 }, (_, i) => ({ name: `P ${i}`, local: `p${i}`, password: 'password-1' })),
    ]) expect((await bulk(people, admin)).status).toBe(400);
    expect((await bulk([ok], admin)).status).toBe(201);
    expect((await bulk([{ name: 'New', local: 'new', password: 'new-start-1' }, ok], admin)).status).toBe(409);
    expect(await db().users.count({})).toBe(3);
  });

  it('is for admins only', async () => {
    expect((await bulk([{ name: 'X', local: 'x', password: 'password-1' }], staff)).status).toBe(403);
    expect((await call('/api/admin/mail', {}, staff)).status).toBe(403);
    expect(await (await call('/api/admin/mail', {}, admin, perAddress)).json()).toEqual({ domain: 'salon99.studio', forwardTo: env.EMAIL_FORWARD_TO, forwarding: false });
  });
});

describe('employee profile for the owner', () => {
  it('shows one person’s details, pay, attendance, goals, requests, tasks and devices', async () => {
    const month = new Date().toISOString().slice(0, 7);
    await insertAttendance({ userId: staffId, date: `${month}-01`, checkedInAt: Math.floor(Date.parse(`${month}-01T05:00:00Z`) / 1000) });
    expect((await call(`/api/admin/users/${staffId}/compensation?month=${month}`, { method: 'PUT', body: JSON.stringify({
      salaryPaise: 2_500_000, targets: [{ label: 'Facials', targetQuantity: 10, completedQuantity: 10, bonusPaise: 100_000 }],
    }) }, admin)).status).toBe(200);
    expect((await call('/api/goals', { method: 'POST', body: JSON.stringify({ title: 'Learn balayage', targetQuantity: null, dueDate: null }) }, staff)).status).toBe(201);
    expect((await call('/api/requests', { method: 'POST', body: JSON.stringify({ type: 'leave', startDate: `${month}-20`, endDate: `${month}-21`, reason: 'Family function' }) }, staff)).status).toBe(201);
    expect((await call('/api/admin/tasks', { method: 'POST', body: JSON.stringify({ title: 'Restock colour', assigneeId: staffId }) }, admin)).status).toBe(201);

    const res = await call(`/api/admin/employees/${staffId}?month=${month}`, {}, admin);
    expect(res.status).toBe(200);
    const p = (await res.json()) as EmployeeProfile;
    expect(p.employee).toMatchObject({ name: 'Asha Verma', email: 'asha@studio99.test', branch: 'Koramangala', access: 'staff', active: true, mailbox: null });
    expect(p.compensation).toMatchObject({ salaryPaise: 2_500_000, earnedBonusPaise: 100_000, grossPaise: 2_600_000 });
    expect(p.attendance.daysPresent).toBe(1);
    expect(p.attendance.records[0].date).toBe(`${month}-01`);
    expect(p.goals.map((g) => g.title)).toEqual(['Learn balayage']);
    expect(p.requests.map((r) => r.reason)).toEqual(['Family function']);
    expect(p.tasks.map((t) => t.title)).toEqual(['Restock colour']);
    expect(p.devices).toHaveLength(1);
    expect(JSON.stringify(p)).not.toMatch(/password|salt|photo_key/);
  });

  it('is hidden from staff and answers 404 for nobody', async () => {
    expect((await call(`/api/admin/employees/${staffId}`, {}, staff)).status).toBe(403);
    expect((await call('/api/admin/employees/99999', {}, admin)).status).toBe(404);
    expect((await call(`/api/admin/employees/${staffId}?month=2026-13`, {}, admin)).status).toBe(400);
  });
});
