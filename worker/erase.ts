// Erasing for good. Undoing an import takes its clients off the list, but the journal keeps a copy of every record (so
// the undo can itself be undone) and the nightly backups hold the whole database. When a branch's clients should never
// have been here, the owner erases those copies too, in two steps that can each be repeated safely:
//
// 1. the journal entries about the imported clients, only for imports where none of them exist any more;
// 2. the backups saved while they were stored, after a fresh backup without them is safely in place.
//
// The activity log is left alone: it says an import happened, was undone and was erased, and names no client.
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ERASE_WORD, type EraseBackupsResult, type EraseHistoryResult, type EraseWaiting } from '../src/erase';
import { requireCap } from './access';
import { audit } from './audit';
import { requireAuth } from './auth';
import { BACKUP_PREFIX, nightlyBackup } from './backup';
import { database, type Database } from './db';
import { jsonBody } from './protect';
import type { AppEnv } from './types';

export const erase = new Hono<AppEnv>();
erase.use('/erase', requireAuth, requireCap('history.manage'));
erase.use('/erase/*', requireAuth, requireCap('history.manage'));

interface UndoneImport { at: number; by: string; summary: string; ids: number[] }

/** Client imports whose records are all gone again but still have copies in the journal. */
async function undoneImports(db: Database): Promise<UndoneImport[]> {
  const imports = await db.audit_log.find({ action: 'customer.import' }, { sort: { _id: 1 }, limit: 200 });
  const found: UndoneImport[] = [];
  for (const i of imports) {
    if (!i.batch) continue;
    const ids = await db.change_log.distinct<number>('doc_id', { batch: i.batch, c: 'customers', op: 'insert' });
    if (!ids.length || await db.customers.count({ _id: { $in: ids } })) continue;
    found.push({ at: i.at * 1000, by: i.actor_name ?? 'System', summary: i.summary, ids });
  }
  return found;
}

const entriesAbout = (imports: UndoneImport[]) => ({ c: 'customers', doc_id: { $in: imports.flatMap((i) => i.ids) } });

/** Backups saved between an erased import and its erasure, so they hold records that are meant to be gone. */
async function staleBackups(env: Env, db: Database) {
  const spans = (await db.audit_log.find({ action: 'history.erase' })).map((e) => JSON.parse(e.after_json ?? '{}') as { since: number; until: number });
  const stale: { key: string; savedAt: number }[] = [];
  let cursor: string | undefined;
  if (spans.length) do {
    const page = await env.PHOTOS.list({ prefix: `${BACKUP_PREFIX}${env.MONGODB_DB}-`, cursor });
    for (const o of page.objects) {
      const savedAt = o.uploaded.getTime();
      if (spans.some((s) => savedAt >= s.since && savedAt <= s.until)) stale.push({ key: o.key, savedAt });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return stale;
}

async function confirmed(c: Context<AppEnv>): Promise<string> {
  if (c.get('user').role !== 'admin') throw new HTTPException(403, { message: 'Admins only' });
  const body = await jsonBody<{ confirm?: unknown; reason?: unknown }>(c);
  if (body.confirm !== ERASE_WORD) throw new HTTPException(400, { message: `Type ${ERASE_WORD} to confirm. This cannot be undone.` });
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 500) throw new HTTPException(400, { message: 'Give a reason (3 to 500 characters). It is kept in the activity log.' });
  return reason;
}

const nameOf = (key: string) => key.slice(BACKUP_PREFIX.length);

/** What is waiting to be erased, so the owner sees exactly what will go. */
erase.get('/erase', async (c) => {
  const db = database(c.env);
  const imports = await undoneImports(db);
  const waiting: EraseWaiting = {
    imports: imports.map(({ ids, ...i }) => ({ ...i, records: ids.length })),
    entries: imports.length ? await db.change_log.count(entriesAbout(imports)) : 0,
    backups: (await staleBackups(c.env, db)).map((b) => ({ name: nameOf(b.key), savedAt: b.savedAt })),
  };
  c.header('Cache-Control', 'no-store');
  return c.json(waiting);
});

/** Step 1: the journal's copies. */
erase.post('/erase/history', async (c) => {
  const reason = await confirmed(c);
  const db = database(c.env);
  const imports = await undoneImports(db);
  if (!imports.length) throw new HTTPException(404, { message: 'No undone import is left in history' });
  const records = imports.reduce((n, i) => n + i.ids.length, 0);
  const [{ changes }] = await db.batch([
    db.change_log.deleteMany(entriesAbout(imports)),
    audit(db, c.get('user'), {
      action: 'history.erase', entity: 'history', reason,
      summary: `${c.get('user').name} erased ${records} imported customers from history for good`,
      after: { imports: imports.length, records, since: imports[0].at, until: Date.now() },
    }),
  ]);
  return c.json({ erased: changes } satisfies EraseHistoryResult);
});

/** Step 2: the backups. Nothing is removed until a new backup, without the erased records, is stored. */
erase.post('/erase/backups', async (c) => {
  const reason = await confirmed(c);
  const db = database(c.env);
  const stale = await staleBackups(c.env, db);
  if (!stale.length) throw new HTTPException(404, { message: 'No backup holds erased records' });
  const fresh = await nightlyBackup(c.env);
  const stored = fresh && await c.env.PHOTOS.head(fresh.key);
  if (!stored || stored.size !== fresh.bytes) throw new HTTPException(503, { message: 'The new backup could not be saved, so no older backup was removed. Try again.' });
  // A backup saved earlier today has the fresh one's name and was replaced by it.
  const removed = stale.map((b) => b.key).filter((key) => key !== fresh.key);
  if (removed.length) await c.env.PHOTOS.delete(removed);
  await audit(db, c.get('user'), {
    action: 'backup.erase', entity: 'history', reason,
    summary: `${c.get('user').name} made a new backup and removed ${removed.length} that held erased customers`,
    after: { fresh: nameOf(fresh.key), removed: removed.map(nameOf) },
  });
  return c.json({ fresh: nameOf(fresh.key), removed: removed.map(nameOf) } satisfies EraseBackupsResult);
});
