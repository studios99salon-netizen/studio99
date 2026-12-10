import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Inbox, SentMessage } from '../src/messages';
import { hashPassword } from '../worker/crypto';
import { app } from '../worker/index';
import { forgetPolicy } from '../worker/settings';
import { addManager, db, insertSite, insertUser, resetDb } from './db';

const call = (path: string, init: RequestInit = {}, token?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  headers.set('CF-Connecting-IP', `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`);
  return app.request(path, { ...init, headers }, env);
};
const post = (path: string, body: unknown, token: string) => call(path, { method: 'POST', body: JSON.stringify(body) }, token);
const inbox = async (token: string) => (await (await call('/api/messages', {}, token)).json()) as Inbox;
const send = (body: string, to: 'all' | number[], token: string) => post('/api/admin/messages', { body, to }, token);

const ids: Record<string, number> = {};
const tokens: Record<string, string> = {};

beforeEach(async () => {
  await resetDb();
  forgetPolicy();
  const { hash, salt } = await hashPassword('password-1');
  const salon = await insertSite('Indiranagar', 12.97, 77.64);
  const other = await insertSite('Jayanagar', 12.93, 77.58);
  for (const [name, role, site] of [['owner', 'admin', null], ['manager', 'staff', salon], ['asha', 'staff', salon], ['ravi', 'staff', other]] as const) {
    ids[name] = await insertUser({ email: `${name}@studio99.test`, hash, salt, role, siteId: site, name: name[0].toUpperCase() + name.slice(1) });
  }
  await addManager(ids.manager, salon);
  for (const name of Object.keys(ids)) {
    const res = await post('/api/auth/login', { email: `${name}@studio99.test`, password: 'password-1' }, '');
    tokens[name] = ((await res.json()) as { token: string }).token;
  }
});

describe('messages', () => {
  it('delivers a message to the people it names, and only to them', async () => {
    expect((await send('Asha, please prep station 2 for the 4 pm bridal trial.', [ids.asha], tokens.owner)).status).toBe(201);
    const asha = await inbox(tokens.asha);
    expect(asha.unread).toBe(1);
    expect(asha.messages[0]).toMatchObject({ body: 'Asha, please prep station 2 for the 4 pm bridal trial.', from: 'Owner', toEveryone: false, read: false });
    expect((await inbox(tokens.ravi)).messages).toEqual([]);
    expect((await inbox(tokens.owner)).messages).toEqual([]);
  });

  it('sends to everyone but the sender, and tracks who has read it', async () => {
    expect((await send('Happy Diwali, everyone!', 'all', tokens.owner)).status).toBe(201);
    for (const name of ['manager', 'asha', 'ravi']) expect((await inbox(tokens[name])).unread).toBe(1);
    expect((await inbox(tokens.owner)).unread).toBe(0);

    expect((await post('/api/messages/read', {}, tokens.asha)).status).toBe(200);
    expect(await inbox(tokens.asha)).toMatchObject({ unread: 0, messages: [{ read: true, toEveryone: true }] });
    expect((await inbox(tokens.ravi)).unread).toBe(1);
    const { messages } = (await (await call('/api/admin/messages', {}, tokens.owner)).json()) as { messages: SentMessage[] };
    expect(messages).toMatchObject([{ body: 'Happy Diwali, everyone!', toEveryone: true, recipients: 3, readBy: 1 }]);
  });

  it('excludes later hires and deactivated readers from broadcast receipts', async () => {
    const sent = await send('Change of schedule', 'all', tokens.owner);
    expect(sent.status).toBe(201);
    const { id } = (await sent.json()) as { id: number };
    expect((await post('/api/messages/read', { ids: [id] }, tokens.asha)).status).toBe(200);

    const message = (await db().messages.findOne({ _id: id }))!;
    const { hash, salt } = await hashPassword('password-1');
    const newcomer = await insertUser({ email: 'newcomer@studio99.test', hash, salt });
    await db().users.updateOne({ _id: newcomer }, { $set: { created_at: message.created_at + 1 } });
    await db().users.updateOne({ _id: ids.asha }, { $set: { active: false } });

    const { messages } = (await (await call('/api/admin/messages', {}, tokens.owner)).json()) as { messages: SentMessage[] };
    expect(messages).toMatchObject([{ id, recipients: 2, readBy: 0 }]);
  });

  it('marks only the listed messages as read', async () => {
    await send('First', [ids.asha], tokens.owner);
    await send('Second', [ids.asha], tokens.owner);
    const before = await inbox(tokens.asha);
    expect(before.messages.map((m) => m.body)).toEqual(['Second', 'First']);
    await post('/api/messages/read', { ids: [before.messages[1].id] }, tokens.asha);
    expect((await inbox(tokens.asha)).messages.map((m) => m.read)).toEqual([false, true]);
    // Someone else cannot mark Asha's message as read for her.
    await post('/api/messages/read', { ids: [before.messages[0].id] }, tokens.ravi);
    expect((await inbox(tokens.asha)).unread).toBe(1);
  });

  it('lets a branch manager message their own branch only', async () => {
    expect((await send('Team huddle at 9:45.', 'all', tokens.manager)).status).toBe(201);
    expect((await inbox(tokens.asha)).unread).toBe(1);
    expect((await inbox(tokens.ravi)).unread).toBe(0);
    expect((await send('Hello Ravi', [ids.ravi], tokens.manager)).status).toBe(400);
    // A manager sees the messages they sent; the owner sees all of them.
    const mine = (await (await call('/api/admin/messages', {}, tokens.manager)).json()) as { messages: SentMessage[] };
    expect(mine.messages).toMatchObject([{ body: 'Team huddle at 9:45.', to: ['Asha'], recipients: 1 }]);
  });

  it('rejects empty, oversized and unaddressed messages, and staff cannot send', async () => {
    expect((await send('  ', [ids.asha], tokens.owner)).status).toBe(400);
    expect((await send('x'.repeat(501), [ids.asha], tokens.owner)).status).toBe(400);
    expect((await send('Hello', [], tokens.owner)).status).toBe(400);
    expect((await send('Hello', [ids.owner], tokens.owner)).status).toBe(400);
    expect((await send('Hello', [99999], tokens.owner)).status).toBe(400);
    expect((await send('Hello', 'all', tokens.asha)).status).toBe(403);
    expect((await call('/api/admin/messages', {}, tokens.asha)).status).toBe(403);
    expect((await call('/api/messages')).status).toBe(401);
    expect(await db().messages.count({})).toBe(0);
  });

  it('removes a message from every inbox when the sender takes it back', async () => {
    const { id } = (await (await send('Wrong day, ignore this.', 'all', tokens.owner)).json()) as { id: number };
    expect((await call(`/api/admin/messages/${id}`, { method: 'DELETE' }, tokens.manager)).status).toBe(404);
    expect((await call(`/api/admin/messages/${id}`, { method: 'DELETE' }, tokens.owner)).status).toBe(200);
    expect((await inbox(tokens.asha)).messages).toEqual([]);
    expect(await db().audit_log.count({ action: 'message.remove' })).toBe(1);
  });
});
