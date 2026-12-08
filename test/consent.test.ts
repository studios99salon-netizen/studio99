import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { TEAM_VERSION, TERMS_VERSION, type Consent } from '../src/consent';
import { hashPassword } from '../worker/crypto';
import { app } from '../worker/index';
import { db, insertUser, resetDb } from './db';

const call = (path: string, init: RequestInit = {}, token?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  headers.set('CF-Connecting-IP', `10.2.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`);
  return app.request(path, { ...init, headers }, env);
};

async function addUser(email: string, role: 'admin' | 'staff' = 'staff') {
  const { hash, salt } = await hashPassword('password-123');
  return insertUser({ email, hash, salt, role, name: email.split('@')[0] });
}

async function login(email: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'password-123' }) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

const put = (token: string, body: unknown) => call('/api/consent', { method: 'PUT', body: JSON.stringify(body) }, token);
const me = async (token: string) => ((await (await call('/api/auth/me', {}, token)).json()) as { user: { consent: Consent } }).user;

let staffId: number;
let staff: string;
let admin: string;

beforeEach(async () => {
  await resetDb();
  await addUser('owner@studio99.test', 'admin');
  staffId = await addUser('asha@studio99.test');
  admin = await login('owner@studio99.test');
  staff = await login('asha@studio99.test');
});

describe('onboarding consent', () => {
  it('starts with nothing agreed, and records the terms version that was read', async () => {
    expect((await me(staff)).consent).toEqual({ terms: null, termsAt: null, team: null, face: null, location: null });
    expect((await put(staff, { terms: '2020-01' })).status).toBe(409);
    const res = await put(staff, { terms: TERMS_VERSION, face: true, location: false });
    expect(res.status).toBe(200);
    const { user } = await res.json() as { user: { consent: Consent } };
    expect(user.consent).toMatchObject({ terms: TERMS_VERSION, face: true, location: false });
    expect((await me(staff)).consent.termsAt).toBeGreaterThan(0);
    // The change journal holds the before and after: the record of consent.
    const change = await db().change_log.findOne({ c: 'users', doc_id: staffId });
    expect(change?.fields).toEqual(expect.arrayContaining(['consent']));
    const entry = await db().audit_log.findOne({ action: 'consent.update', entity_id: staffId });
    expect(entry?.summary).toContain('declined location');
  });

  it('keeps team responsibilities for managers and admins', async () => {
    expect((await put(staff, { team: TEAM_VERSION })).status).toBe(400);
    expect((await put(admin, { terms: TERMS_VERSION, team: TEAM_VERSION })).status).toBe(200);
  });

  it('refuses face checks and clock-ins after face check is withdrawn, and deletes the face scan', async () => {
    await put(staff, { terms: TERMS_VERSION, face: true, location: true });
    await db().attendance_faces.insertOne({ _id: staffId, user_id: staffId, version: 'v', embedding: '[]', model: 'm', photo_key: null, enrolled_at: 1 });
    expect((await put(staff, { face: false })).status).toBe(200);
    expect(await db().attendance_faces.findOne({ _id: staffId })).toBeNull();
    const [latest] = await db().audit_log.find({ action: 'consent.update', entity_id: staffId }, { sort: { _id: -1 }, limit: 1 });
    expect(latest?.summary).toContain('withdrew face check');

    const checkIn = await call('/api/attendance/check-in', { method: 'POST', body: new FormData() }, staff);
    expect(checkIn.status).toBe(403);
    expect(((await checkIn.json()) as { error: string }).error).toContain('turned off face check');
    const liveness = await call('/api/attendance/liveness', { method: 'POST', body: JSON.stringify({ action: 'in' }) }, staff);
    expect(liveness.status).toBe(403);
    // Admins still see the choice, so they know to add attendance by hand.
    const users = (await (await call('/api/admin/users', {}, admin)).json()) as { users: { id: number; consent: Consent }[] };
    expect(users.users.find((u) => u.id === staffId)?.consent.face).toBe(false);
  });

  it('lets a frozen person withdraw consent and have their face scan deleted, and nothing else', async () => {
    await put(staff, { terms: TERMS_VERSION, face: true, location: true });
    await db().attendance_faces.insertOne({ _id: staffId, user_id: staffId, version: 'v', embedding: '[]', model: 'm', photo_key: null, enrolled_at: 1 });
    const freeze = await call('/api/admin/freezes', { method: 'POST', body: JSON.stringify({ userId: staffId, reason: 'Payroll dispute' }) }, admin);
    expect(freeze.status).toBe(201);

    expect((await put(staff, { face: false, location: false })).status).toBe(200);
    expect((await me(staff)).consent).toMatchObject({ face: false, location: false });
    expect(await db().attendance_faces.findOne({ _id: staffId })).toBeNull();
    // Still on record in the change journal, like any other change.
    const [change] = await db().change_log.find({ c: 'attendance_faces', doc_id: staffId }, { sort: { _id: -1 }, limit: 1 });
    expect(change?.op).toBe('delete');

    // The freeze still holds for everything else about them.
    const edit = await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Changed' }) }, admin);
    expect(edit.status).toBe(423);
    expect((await db().users.findOne({ _id: staffId }))!.name).toBe('asha');
  });

  it('lets only admins name the privacy contact, which everyone can read', async () => {
    const contact = { studio: 'Studio99 Salon Pvt Ltd', name: 'Priya', email: 'Privacy@Studio99.test', phone: '+91 98765 43210' };
    expect((await call('/api/admin/privacy-contact', { method: 'PUT', body: JSON.stringify(contact) }, staff)).status).toBe(403);
    expect((await call('/api/admin/privacy-contact', { method: 'PUT', body: JSON.stringify({ ...contact, email: 'nope' }) }, admin)).status).toBe(400);
    expect((await call('/api/admin/privacy-contact', { method: 'PUT', body: JSON.stringify(contact) }, admin)).status).toBe(200);
    const info = (await (await call('/api/consent', {}, staff)).json()) as { contact: typeof contact; versions: { terms: string } };
    expect(info.contact).toEqual({ ...contact, email: 'privacy@studio99.test' });
    expect(info.versions.terms).toBe(TERMS_VERSION);
  });
});
