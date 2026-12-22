import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EraseBackupsResult, EraseWaiting } from '../src/erase';
import { BACKUP_PREFIX, nightlyBackup } from '../worker/backup';
import { hashPassword } from '../worker/crypto';
import { app } from '../worker/index';
import { db, insertUser, resetDb } from './db';

const tokens = { owner: '', staff: '' };
const call = (path: string, token: string, body?: unknown) => app.request(path, {
  method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': `10.7.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}` },
}, env);
const waiting = async () => (await call('/api/admin/erase', tokens.owner)).json<EraseWaiting>();
const importClients = (...names: string[]) => call('/api/admin/import/dingg/customers', tokens.owner, {
  customers: names.map((name, i) => ({ name, phone: `98000000${10 + i + names[0].length}`, code: `${name}-1`, gender: 'female', firstVisit: '2026-01-02', member: false })),
});
const undoLastImport = async () => {
  const [last] = await db().audit_log.find({ action: 'customer.import' }, { sort: { _id: -1 }, limit: 1 });
  return call(`/api/admin/history/batch/${last.batch}/undo`, tokens.owner, { reason: 'Wrong branch' });
};
const yes = { confirm: 'ERASE', reason: 'Clients of another branch' };

beforeEach(async () => {
  await resetDb();
  const { objects } = await env.PHOTOS.list({ prefix: BACKUP_PREFIX });
  if (objects.length) await env.PHOTOS.delete(objects.map((o) => o.key));
  for (const [who, role] of [['owner', 'admin'], ['staff', 'staff']] as const) {
    const { hash, salt } = await hashPassword('test-pass-1');
    await insertUser({ email: `${who}@s.test`, hash, salt, role });
    tokens[who] = (await (await call('/api/auth/login', '', { email: `${who}@s.test`, password: 'test-pass-1' })).json<{ token: string }>()).token;
  }
});

describe('erasing an undone import', () => {
  it('erases only the undone import’s copies, then the backups that held them', async () => {
    const day = 86_400_000;
    const before = (await nightlyBackup(env, new Date(Date.now() - 2 * day)))!; // saved before the import
    await new Promise((r) => setTimeout(r, 1100));
    expect((await importClients('Wrongone', 'Wrongtwo')).status).toBe(200);
    const during = (await nightlyBackup(env, new Date(Date.now() - day)))!; // holds the clients
    expect((await waiting()).imports).toEqual([]); // still on the list, so nothing to erase
    expect((await call('/api/admin/erase/history', tokens.owner, yes)).status).toBe(404);

    expect((await undoLastImport()).status).toBe(200);
    expect((await importClients('Right')).status).toBe(200);
    expect(await waiting()).toMatchObject({ imports: [{ records: 2 }], entries: 4, backups: [] });

    expect((await call('/api/admin/erase/history', tokens.staff, yes)).status).toBe(403);
    expect((await call('/api/admin/erase/history', tokens.owner, { ...yes, confirm: 'yes' })).status).toBe(400);
    const erased = await call('/api/admin/erase/history', tokens.owner, yes);
    expect(await erased.json()).toEqual({ erased: 4 });
    const left = await db().change_log.find({ c: 'customers' });
    expect(left.map((e) => (e.after as { name: string }).name)).toEqual(['Right']);
    expect(await db().customers.count({})).toBe(1);

    expect(await waiting()).toMatchObject({ imports: [], entries: 0, backups: [{ name: during.key.slice(BACKUP_PREFIX.length) }] });
    const res = await (await call('/api/admin/erase/backups', tokens.owner, yes)).json<EraseBackupsResult>();
    expect(res.removed).toEqual([during.key.slice(BACKUP_PREFIX.length)]);
    expect(await env.PHOTOS.head(during.key)).toBeNull();
    expect(await env.PHOTOS.head(before.key)).not.toBeNull();
    const text = await (await env.PHOTOS.get(BACKUP_PREFIX + res.fresh))!.text();
    expect(text).toContain('Right');
    expect(text).not.toMatch(/Wrongone|Wrongtwo/);
    expect((await waiting()).backups).toEqual([]);
    const log = JSON.stringify(await db().audit_log.find({}));
    expect(log).toContain('erased 2 imported customers');
    expect(log).not.toMatch(/Wrongone|Wrongtwo/);
  });
});
