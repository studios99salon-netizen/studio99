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
    // The address name is also their username.
    expect(users.map((u) => u.username)).toEqual(['ravi.kumar', 'meena']);
    expect((await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: 'meena', password: 'meena-start-1' }) })).status).toBe(200);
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

  it('brings each imported person’s role, branch, details and this month’s salary', async () => {
    const other = await insertSite('Devanahalli', 13.24, 77.71);
    const year = new Date().getUTCFullYear();
    const res = await bulk([
      { name: 'Priya', local: 'priya', password: 'priya-start-1', jobTitle: 'Salon manager', salaryPaise: 3_500_000, gender: 'female', birthYear: year - 30, phone: '98450 11111' },
      { name: 'Payal', local: 'payal', password: 'payal-start-1', salaryPaise: 3_700_000, siteId: other },
      { name: 'Neha', local: 'neha', password: 'neha-start-1', siteId: null },
    ], admin, perAddress, siteId);
    expect(res.status).toBe(201);
    const { users } = (await res.json()) as { users: BulkLoginResult[] };
    const [priya, payal, neha] = await Promise.all(users.map((u) => db().users.findOne({ _id: u.id })));
    expect(priya).toMatchObject({ site_id: siteId, job_title: 'Salon manager', gender: 'female', birth_year: year - 30, phone: '98450 11111', username: 'priya' });
    expect(payal?.site_id).toBe(other);
    expect(neha?.site_id).toBeNull();
    const pay = await db().employee_pay.find({ user_id: { $in: users.map((u) => u.id) } });
    expect(pay.map((p) => p.salary_paise).sort()).toEqual([3_500_000, 3_700_000]);

    // A bad detail or branch stops the whole batch.
    expect((await bulk([{ name: 'X', local: 'xavier', password: 'x-start-123', gender: 'robot' }], admin)).status).toBe(400);
    expect((await bulk([{ name: 'X', local: 'xavier', password: 'x-start-123', siteId: 99_999 }], admin)).status).toBe(400);
    expect((await bulk([{ name: 'X', local: 'xavier', password: 'x-start-123', salaryPaise: -5 }], admin)).status).toBe(400);
    expect(await db().users.count({ username: 'xavier' })).toBe(0);
  });

  it('adds people without a password, who cannot sign in until the owner sets one', async () => {
    const res = await bulk([{ name: 'Sunita', local: 'sunita', jobTitle: 'Beautician', salaryPaise: 2_500_000 }, { name: 'Riya', local: 'riya', password: '' }], admin);
    expect(res.status).toBe(201);
    const { users } = (await res.json()) as { users: BulkLoginResult[] };
    const tryLogin = (password: string) => call('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: 'sunita', password }) });
    expect((await tryLogin('anything-at-all')).status).toBe(401);
    expect((await tryLogin('')).status).toBe(400);
    const list = (await (await call('/api/admin/users', {}, admin)).json()) as { users: { id: number; hasPassword: boolean }[] };
    expect(list.users.find((u) => u.id === users[0].id)?.hasPassword).toBe(false);

    // Setting a password lets them in.
    expect((await call(`/api/admin/users/${users[0].id}`, { method: 'PATCH', body: JSON.stringify({ password: 'sunita-start-1' }) }, admin)).status).toBe(200);
    expect((await tryLogin('sunita-start-1')).status).toBe(200);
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

describe('employee details', () => {
  it('keeps job title, phone, joining date, address, emergency contact and notes', async () => {
    const res = await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({
      jobTitle: 'Senior stylist', phone: '+91 98765 43210', joinedOn: '2024-03-15', dateOfBirth: '1996-08-02',
      address: '12 MG Road\nBengaluru', emergencyName: 'Ravi (brother)', emergencyPhone: '98450 00000', notes: 'Balayage, keratin',
    }) }, admin);
    expect(res.status).toBe(200);
    const p = (await (await call(`/api/admin/employees/${staffId}`, {}, admin)).json()) as EmployeeProfile;
    expect(p.employee.details).toEqual({
      jobTitle: 'Senior stylist', phone: '+91 98765 43210', joinedOn: '2024-03-15', dateOfBirth: '1996-08-02', birthYear: null, gender: '',
      address: '12 MG Road\nBengaluru', emergencyName: 'Ravi (brother)', emergencyPhone: '98450 00000', notes: 'Balayage, keratin',
    });
    const list = (await (await call('/api/admin/employees', {}, admin)).json()) as { employees: { id: number; jobTitle: string; joinedOn: string | null }[] };
    expect(list.employees.find((e) => e.id === staffId)).toMatchObject({ jobTitle: 'Senior stylist', joinedOn: '2024-03-15' });

    // Clearing one field leaves the others, and the change is in the activity log.
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ notes: '' }) }, admin)).status).toBe(200);
    const after = (await (await call(`/api/admin/employees/${staffId}`, {}, admin)).json()) as EmployeeProfile;
    expect(after.employee.details).toMatchObject({ notes: '', jobTitle: 'Senior stylist' });
    expect(await db().audit_log.count({ action: 'user.update' })).toBe(2);
  });

  it('keeps name, gender and an age when the birthday is not known', async () => {
    const year = new Date().getUTCFullYear();
    const patch = (body: object) => call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify(body) }, admin);
    expect((await patch({ name: 'Asha V. Verma', gender: 'female', birthYear: year - 28 })).status).toBe(200);
    type Row = { id: number; name: string; age: number | null; gender: string };
    const list = (await (await call('/api/admin/employees', {}, admin)).json()) as { employees: Row[] };
    expect(list.employees.find((e) => e.id === staffId)).toMatchObject({ name: 'Asha V. Verma', age: 28, gender: 'female' });

    // A full date of birth replaces the typed age.
    expect((await patch({ dateOfBirth: '1996-08-02' })).status).toBe(200);
    const p = (await (await call(`/api/admin/employees/${staffId}`, {}, admin)).json()) as EmployeeProfile;
    expect(p.employee.details).toMatchObject({ dateOfBirth: '1996-08-02', birthYear: null, gender: 'female' });

    expect((await patch({ gender: 'robot' })).status).toBe(400);
    expect((await patch({ birthYear: year - 5 })).status).toBe(400);
    expect((await patch({ birthYear: '1990' })).status).toBe(400);
    expect((await patch({ gender: '' })).status).toBe(200);
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ gender: 'male' }) }, staff)).status).toBe(403);
  });

  it('adds a person by username alone, with a company address behind the scenes', async () => {
    const add = (body: object, bindings: Env = env) => call('/api/admin/users', { method: 'POST', body: JSON.stringify({ name: 'Kiran Rao', password: 'kiran-start-1', ...body }) }, admin, bindings);
    const made = await add({ username: 'Kiran', email: '' });
    expect(made.status).toBe(201);
    const { user } = (await made.json()) as { user: { username: string; email: string } };
    expect(user).toMatchObject({ username: 'kiran', email: 'kiran@salon99.studio' });
    expect((await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: 'kiran', password: 'kiran-start-1' }) })).status).toBe(200);

    expect((await add({ username: 'kiran' })).status).toBe(409); // username taken
    expect((await add({})).status).toBe(400); // neither a username nor an email
    // An address already in use is stepped past, and so is a reserved one.
    await insertUser({ email: 'meera@salon99.studio', hash: 'x', salt: 'x' });
    const email = async (username: string, bindings?: Env) => ((await (await add({ username }, bindings)).json()) as { user: { email: string } }).user.email;
    expect(await email('meera')).toBe('meera2@salon99.studio');
    expect(await email('owner')).toBe('owner2@salon99.studio');
    // Without a company domain the stand-in is an address that can never receive mail.
    expect(await email('kiran.r', { ...env, EMAIL_DOMAIN: '' } as unknown as Env)).toBe('kiran.r@no-email.invalid');
  });

  it('offers the roles the owner typed before, alongside the built-in ones', async () => {
    const patch = (id: number, jobTitle: string) => call(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify({ jobTitle }) }, admin);
    expect((await patch(staffId, 'Thai therapist')).status).toBe(200);
    const other = await insertUser({ email: 'ravi@studio99.test', hash: 'x', salt: 'x', name: 'Ravi', siteId });
    expect((await patch(other, 'Hair stylist')).status).toBe(200);
    const roles = (await (await call('/api/admin/job-titles', {}, admin)).json()) as { custom: string[] };
    expect(roles.custom).toEqual(['Thai therapist']);
    expect((await call('/api/admin/job-titles', {}, staff)).status).toBe(403);
  });

  it('takes details when the login is made, and rejects bad ones', async () => {
    const made = await call('/api/admin/users', { method: 'POST', body: JSON.stringify({
      name: 'Meera Nair', email: 'meera@studio99.test', password: 'meera-start-1', role: 'staff', siteId, jobTitle: 'Receptionist', phone: '080 1234 5678', joinedOn: '2026-01-05',
      gender: 'female', birthYear: new Date().getUTCFullYear() - 24,
    }) }, admin);
    expect(made.status).toBe(201);
    const { user } = (await made.json()) as { user: { id: number; jobTitle: string; phone: string } };
    expect(user).toMatchObject({ jobTitle: 'Receptionist', phone: '080 1234 5678' });
    const patch = (body: object) => call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify(body) }, admin);
    expect((await patch({ phone: 'call me' })).status).toBe(400);
    expect((await patch({ joinedOn: '2026-02-30' })).status).toBe(400);
    expect((await patch({ jobTitle: 'x'.repeat(81) })).status).toBe(400);
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ jobTitle: 'Owner' }) }, staff)).status).toBe(403);
  });
});

describe('payroll', () => {
  const month = '2026-11';
  const next = '2026-12';
  const pay = (body: object, m = month, token = admin) => call(`/api/admin/users/${staffId}/compensation?month=${m}`, { method: 'PUT', body: JSON.stringify(body) }, token);
  const read = async (m: string) => (await (await call(`/api/admin/users/${staffId}/compensation?month=${m}`, {}, admin)).json()) as {
    compensation: Record<string, unknown> | null; previous?: Record<string, unknown> | null;
  };
  const markPaid = (body: object, m = month) => call(`/api/admin/users/${staffId}/compensation/paid?month=${m}`, { method: 'POST', body: JSON.stringify(body) }, admin);
  const base = { salaryPaise: 2_000_000, targets: [{ label: 'Haircuts', targetQuantity: 50, completedQuantity: 55, bonusPaise: 300_000 }] };

  it('takes deductions off the gross, and marks a month paid', async () => {
    expect((await markPaid({ paid: true, method: 'UPI' })).status).toBe(409); // no pay saved yet
    expect((await pay({ ...base, deductions: [{ label: 'Salary advance', amountPaise: 500_000 }, { label: 'Unpaid leave', amountPaise: 66_667 }] })).status).toBe(200);
    expect((await read(month)).compensation).toMatchObject({ grossPaise: 2_300_000, deductionsPaise: 566_667, netPaise: 1_733_333, paidAt: null });
    expect((await pay({ ...base, deductions: [{ label: '', amountPaise: 100 }] })).status).toBe(400);
    expect((await pay({ ...base, deductions: [{ label: 'Fine', amountPaise: 0 }] })).status).toBe(400);

    expect((await markPaid({ paid: true, method: 'Gold coins' })).status).toBe(400);
    expect((await markPaid({ paid: true, method: 'UPI' })).status).toBe(200);
    expect((await read(month)).compensation).toMatchObject({ paidMethod: 'UPI', paidAt: expect.any(Number) });
    // Editing the month keeps the paid mark; the employee sees it too.
    expect((await pay({ ...base, deductions: [] })).status).toBe(200);
    const own = (await (await call(`/api/compensation?month=${month}`, {}, staff)).json()) as { compensation: Record<string, unknown>; previous?: unknown };
    expect(own.compensation).toMatchObject({ netPaise: 2_300_000, paidMethod: 'UPI' });
    expect(own).not.toHaveProperty('previous');
    expect((await markPaid({ paid: false })).status).toBe(200);
    expect((await read(month)).compensation).toMatchObject({ paidAt: null, paidMethod: null });
    expect(await db().audit_log.count({ action: 'compensation.paid' })).toBe(1);
  });

  it('carries last month’s salary and targets forward with progress at zero', async () => {
    expect((await pay({ ...base, deductions: [{ label: 'Salary advance', amountPaise: 500_000 }] })).status).toBe(200);
    const empty = await read(next);
    expect(empty.compensation).toBeNull();
    expect(empty.previous).toMatchObject({ month, salaryPaise: 2_000_000 });

    const res = await call(`/api/admin/compensation/carry-forward?month=${next}`, { method: 'POST' }, admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ month: next, copied: 1, skipped: 1 }); // the owner never had pay set, so is skipped
    const carried = (await read(next)).compensation as { salaryPaise: number; targets: { label: string; completedQuantity: number }[]; deductions: unknown[]; paidAt: null };
    expect(carried).toMatchObject({ salaryPaise: 2_000_000, deductions: [], paidAt: null });
    expect(carried.targets).toEqual([expect.objectContaining({ label: 'Haircuts', completedQuantity: 0 })]);
    // Running it again copies nothing more.
    expect(await (await call(`/api/admin/compensation/carry-forward?month=${next}`, { method: 'POST' }, admin)).json()).toMatchObject({ copied: 0 });
    expect((await call(`/api/admin/compensation/carry-forward?month=${next}`, { method: 'POST' }, staff)).status).toBe(403);
  });

  const importFile = (people: unknown, m = month, token = admin) => call(`/api/admin/employees/import?month=${m}`, { method: 'POST', body: JSON.stringify({ people }) }, token);

  it('updates people from a staff file, keeping targets, deductions and the paid mark', async () => {
    const other = await insertSite('Devanahalli', 13.24, 77.71);
    expect((await pay({ ...base, deductions: [{ label: 'Salary advance', amountPaise: 500_000 }] })).status).toBe(200);
    expect((await markPaid({ paid: true, method: 'UPI' })).status).toBe(200);
    const res = await importFile([{ id: staffId, salaryPaise: 2_500_000, jobTitle: 'Beautician', phone: '98450 11111', joinedOn: '2024-03-05', siteId: other }]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ month, updated: 1 });
    expect((await read(month)).compensation).toMatchObject({ salaryPaise: 2_500_000, deductionsPaise: 500_000, paidMethod: 'UPI', targets: [{ label: 'Haircuts', completedQuantity: 55 }] });
    expect(await db().users.findOne({ _id: staffId })).toMatchObject({ name: 'Asha Verma', job_title: 'Beautician', phone: '98450 11111', joined_on: '2024-03-05', site_id: other });

    // A month with no pay yet starts from the earlier month's targets, not its deductions or paid mark.
    expect((await importFile([{ id: staffId, salaryPaise: 3_000_000 }], next)).status).toBe(200);
    expect((await read(next)).compensation).toMatchObject({ salaryPaise: 3_000_000, deductions: [], paidAt: null, targets: [{ label: 'Haircuts', completedQuantity: 0 }] });

    // The same file again changes nothing and logs nothing.
    const logged = await db().audit_log.count({});
    expect(await (await importFile([{ id: staffId, salaryPaise: 3_000_000, jobTitle: 'Beautician' }], next)).json()).toMatchObject({ updated: 0 });
    expect(await db().audit_log.count({})).toBe(logged);
    expect(await db().audit_log.count({ action: 'compensation.import' })).toBe(2);
    expect(await db().audit_log.count({ action: 'user.import' })).toBe(1);
  });

  it('saves nothing from a staff file when one change is wrong', async () => {
    const good = { id: staffId, salaryPaise: 2_500_000 };
    const boss = (await db().users.findOne({ email: 'boss@studio99.test' }))!.id;
    for (const bad of [{ id: boss, phone: 'call me' }, { id: boss, salaryPaise: -1 }, { id: boss, siteId: 99_999 }, { id: 'x' }, good]) expect((await importFile([good, bad])).status).toBe(400);
    expect((await importFile([good, { id: 99_999, jobTitle: 'Helper' }])).status).toBe(404);
    expect((await importFile([])).status).toBe(400);
    expect((await importFile([good], '2026-13')).status).toBe(400);
    expect((await importFile([good], month, staff)).status).toBe(403);
    expect((await read(month)).compensation).toBeNull();
  });

  it('exports the month’s payroll as a spreadsheet', async () => {
    await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ jobTitle: 'Stylist' }) }, admin);
    expect((await pay({ ...base, deductions: [{ label: 'Salary advance', amountPaise: 500_000 }] })).status).toBe(200);
    expect((await markPaid({ paid: true, method: 'Cash' })).status).toBe(200);
    const res = await call(`/api/admin/payroll.csv?month=${month}`, {}, admin);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toContain(`payroll-${month}.csv`);
    const rows = (await res.text()).trim().split('\r\n');
    expect(rows[0]).toContain('Net pay');
    const asha = rows.find((r) => r.includes('Asha Verma'))!;
    // November is before Asha's login was made, so she had no working days then.
    expect(asha).toContain(',Stylist,Koramangala,0,0,0,0,0,20000.00,666.67,3000.00,0.00,0.00,23000.00,5000.00,0.00,18000.00,1 of 1,');
    expect(asha).toContain('Salary advance: 5000.00');
    expect(asha).toMatch(/,yes,\d{4}-\d{2}-\d{2},Cash$/);
    expect((await call(`/api/admin/payroll.csv?month=${month}`, {}, staff)).status).toBe(403);
  });
});
