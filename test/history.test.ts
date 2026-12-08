import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { formatJournalTime } from '../src/format';
import { hashPassword } from '../worker/crypto';
import { app } from '../worker/index';
import { forgetPolicy } from '../worker/settings';
import { db, insertAttendance, insertSite, insertUser, resetDb } from './db';

const call = (path: string, init: RequestInit = {}, token?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  headers.set('CF-Connecting-IP', `10.1.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`);
  return app.request(path, { ...init, headers }, env);
};

async function addUser(email: string, password: string, role: 'admin' | 'staff' = 'staff') {
  const { hash, salt } = await hashPassword(password);
  return insertUser({ email, hash, salt, role, name: email.split('@')[0] });
}

async function login(email: string, password: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

interface Change { id: string; collection: string; docId: number; op: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; fields: string[]; actor: string; batch: string }
const changes = async (token: string, query = '') =>
  ((await (await call(`/api/admin/history?${query}`, {}, token)).json()) as { changes: Change[] }).changes;

let adminId: number;
let staffId: number;
let admin: string;

beforeEach(async () => {
  await resetDb();
  forgetPolicy();
  adminId = await addUser('admin@studio99.test', 'admin-pass-1', 'admin');
  staffId = await addUser('staff@studio99.test', 'staff-pass-1');
  await insertSite('Office', 12.97, 77.59, 150);
  admin = await login('admin@studio99.test', 'admin-pass-1');
});

describe('change journal', () => {
  it('displays attendance snapshots in the configured timezone without changing the stored timestamps', async () => {
    const before = Date.parse('2025-12-07T12:30:00Z');
    const after = Date.parse('2025-12-07T13:00:00Z');
    const id = await insertAttendance({ userId: staffId, date: '2025-12-07', checkedInAt: Date.parse('2025-12-07T04:30:00Z') / 1000 });
    await db().attendance.updateOne({ _id: id }, { $set: { checked_out_at: before / 1000 } });
    const response = await call(`/api/admin/attendance/${id}`, {
      method: 'PATCH', body: JSON.stringify({ checkedOutAt: after, reason: 'Checked the closing register' }),
    }, admin);
    expect(response.status).toBe(200);

    const journal = async () => (await call(`/api/admin/history?collection=attendance&docId=${id}`, {}, admin)).json<{ timezone: string; changes: Change[] }>();
    const india = await journal();
    expect(india.timezone).toBe('Asia/Kolkata');
    const latest = india.changes[0];
    expect(latest).toMatchObject({ before: { checked_out_at: before / 1000 }, after: { checked_out_at: after / 1000 } });
    expect(formatJournalTime(Number(latest.before?.checked_out_at) * 1000, india.timezone)).toMatch(/18:00:00.+GMT\+5:30/);
    expect(formatJournalTime(Number(latest.after?.checked_out_at) * 1000, india.timezone)).toMatch(/18:30:00.+GMT\+5:30/);

    expect((await call('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'America/New_York' }) }, admin)).status).toBe(200);
    const newYork = await journal();
    expect(newYork.timezone).toBe('America/New_York');
    expect(newYork.changes[0]).toEqual(latest);
    expect(formatJournalTime(Number(latest.after?.checked_out_at) * 1000, newYork.timezone)).toMatch(/08:00:00.+GMT-5/);
  });

  it('records who changed a record, with the full before and after, and never the password hash', async () => {
    const res = await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ password: 'new-pass-123' }) }, admin);
    expect(res.status).toBe(200);
    const [entry] = await changes(admin, `collection=users&docId=${staffId}`);
    expect(entry).toMatchObject({ collection: 'users', docId: staffId, op: 'update', actor: 'admin' });
    expect(entry.fields).toEqual(expect.arrayContaining(['password_hash', 'salt']));
    const raw = await db().users.findOne({ _id: staffId });
    expect(JSON.stringify(entry)).not.toContain(raw!.password_hash);
    expect(String(entry.after!.password_hash)).toMatch(/^secret:[0-9a-f]{8}$/);
    // The activity entry and the record change share a batch.
    const audit = await db().audit_log.findOne({ action: 'user.update', entity_id: staffId });
    expect(audit!.batch).toBe(entry.batch);
  });

  it('undoes a change and logs the undo, which can itself be undone', async () => {
    await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Renamed' }) }, admin);
    const [rename] = await changes(admin, `collection=users&docId=${staffId}`);
    const noReason = await call(`/api/admin/history/${rename.id}/undo`, { method: 'POST', body: '{}' }, admin);
    expect(noReason.status).toBe(400);
    const undo = await call(`/api/admin/history/${rename.id}/undo`, { method: 'POST', body: JSON.stringify({ reason: 'Typo' }) }, admin);
    expect(undo.status).toBe(200);
    expect((await db().users.findOne({ _id: staffId }))!.name).toBe('staff');
    // The old password still works: secrets are kept from the live record.
    await login('staff@studio99.test', 'staff-pass-1');
    const [redo] = await changes(admin, `collection=users&docId=${staffId}`);
    expect(redo.after!.name).toBe('staff');
    expect((await db().audit_log.findOne({ action: 'history.undo' }))!.reason).toBe('Typo');
  });

  it('refuses to undo over a newer change unless forced', async () => {
    await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ name: 'First' }) }, admin);
    await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Second' }) }, admin);
    const [, first] = await changes(admin, `collection=users&docId=${staffId}`);
    const blocked = await call(`/api/admin/history/${first.id}/undo`, { method: 'POST', body: JSON.stringify({ reason: 'Back' }) }, admin);
    expect(blocked.status).toBe(409);
    const forced = await call(`/api/admin/history/${first.id}/undo`, { method: 'POST', body: JSON.stringify({ reason: 'Back', force: true }) }, admin);
    expect(forced.status).toBe(200);
    expect((await db().users.findOne({ _id: staffId }))!.name).toBe('staff');
  });

  it('undoes a whole action: removing a branch brings back the branch and the people it touched', async () => {
    const siteId = (await db().sites.findOne({ name: 'Office' }))!._id;
    await db().users.updateOne({ _id: staffId }, { $set: { site_id: siteId } });
    const del = await call(`/api/admin/sites/${siteId}`, { method: 'DELETE' }, admin);
    expect(del.status).toBe(200);
    const activity = await db().audit_log.findOne({ action: 'site.delete' });
    const undo = await call(`/api/admin/history/batch/${activity!.batch}/undo`, { method: 'POST', body: JSON.stringify({ reason: 'Removed by mistake' }) }, admin);
    expect(undo.status).toBe(200);
    expect(await db().sites.findOne({ _id: siteId })).not.toBeNull();
    expect((await db().users.findOne({ _id: staffId }))!.site_id).toBe(siteId);
  });

  it('keeps staff and managers out', async () => {
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    expect((await call('/api/admin/history', {}, staff)).status).toBe(403);
    expect((await call('/api/admin/freezes', { method: 'POST', body: JSON.stringify({ userId: staffId, reason: 'nope' }) }, staff)).status).toBe(403);
  });
});

describe('freezes', () => {
  it('stops every change to a frozen person, admins included, until unfrozen', async () => {
    const res = await call('/api/admin/freezes', { method: 'POST', body: JSON.stringify({ userId: staffId, reason: 'Payroll dispute' }) }, admin);
    expect(res.status).toBe(201);
    const { freeze } = (await res.json()) as { freeze: { id: number; label: string } };
    expect(freeze.label).toContain('staff');

    const edit = await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Changed' }) }, admin);
    expect(edit.status).toBe(423);
    expect(((await edit.json()) as { error: string }).error).toContain('Payroll dispute');
    expect((await db().users.findOne({ _id: staffId }))!.name).toBe('staff');

    const lift = await call(`/api/admin/freezes/${freeze.id}`, { method: 'DELETE', body: JSON.stringify({ reason: 'Resolved' }) }, admin);
    expect(lift.status).toBe(200);
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Changed' }) }, admin)).status).toBe(200);
  });

  it('freezes one month of attendance without touching other months', async () => {
    const march = await insertAttendance({ userId: staffId, date: '2026-03-10', checkedInAt: 1773120000 });
    const april = await insertAttendance({ userId: staffId, date: '2026-04-10', checkedInAt: 1775800000 });
    await call('/api/admin/freezes', { method: 'POST', body: JSON.stringify({ collection: 'attendance', month: '2026-03', reason: 'March payroll closed' }) }, admin);
    const correct = (id: number, inAt: number) => call(`/api/admin/attendance/${id}`, {
      method: 'PATCH', body: JSON.stringify({ checkedInAt: inAt * 1000, checkedOutAt: (inAt + 3600) * 1000, reason: 'Fixing times' }),
    }, admin);
    expect((await correct(march, 1773120000)).status).toBe(423);
    expect((await correct(april, 1775800000)).status).toBe(200);
  });

  it('cannot freeze your own account', async () => {
    const res = await call('/api/admin/freezes', { method: 'POST', body: JSON.stringify({ userId: adminId, reason: 'Testing' }) }, admin);
    expect(res.status).toBe(400);
  });
});

describe('sign-in log', () => {
  it('logs sign-ins, failed attempts and sign-outs, never the typed password', async () => {
    await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'staff@studio99.test', password: 'typed-secret' }) });
    await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'ghost@studio99.test', password: 'whatever' }) });
    const staff = await login('staff@studio99.test', 'staff-pass-1');
    await call('/api/auth/logout', { method: 'POST' }, staff);
    const res = await call('/api/admin/audit?action=auth.', {}, admin);
    const { entries } = (await res.json()) as { entries: { action: string; summary: string; actor: string }[] };
    const actions = entries.map((e) => e.action);
    expect(actions.filter((a) => a === 'auth.failed')).toHaveLength(2);
    expect(actions).toContain('auth.login');
    expect(actions).toContain('auth.logout');
    expect(entries.find((e) => e.summary.includes('ghost'))!.summary).toContain('no account');
    expect(JSON.stringify(entries)).not.toContain('typed-secret');
  });
});
