// Nightly backup: the whole database written to R2 by the 02:00 IST job (worker/observe.ts), so a recent copy exists
// without anyone running `npm run db:backup` on a laptop. The file has the same shape as that script's, so
// `npm run db:restore-check -- <file>` checks a downloaded copy. Kept for KEEP_DAYS, then deleted.
//
// The bucket is private and no route serves this prefix: photo routes only read keys stored on records, and the
// app-release route only reads app-releases/.
import { DEMO_DATABASE } from './demo';
import { mongo } from './mongo';

export const BACKUP_PREFIX = 'db-backups/';
const KEEP_DAYS = 30;

export interface BackupResult { key: string; bytes: number; collections: Record<string, number>; pruned: number }

export async function nightlyBackup(env: Env, now = new Date()): Promise<BackupResult | null> {
  if (env.MONGODB_DB === DEMO_DATABASE) return null;
  const { json, counts } = await mongo(env).dump();
  const body = new TextEncoder().encode(json);
  // One file per day; running the job twice on one day replaces that day's file.
  const prefix = `${BACKUP_PREFIX}${env.MONGODB_DB}-`;
  const key = `${prefix}${now.toISOString().slice(0, 10)}.json`;
  await env.PHOTOS.put(key, body, {
    httpMetadata: { contentType: 'application/json' },
    customMetadata: { database: env.MONGODB_DB, exportedAt: now.toISOString() },
  });

  const cutoff = now.getTime() - KEEP_DAYS * 86_400_000;
  const old: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.PHOTOS.list({ prefix, cursor });
    for (const o of page.objects) if (o.key !== key && o.uploaded.getTime() < cutoff) old.push(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (old.length) await env.PHOTOS.delete(old);

  return { key, bytes: body.byteLength, collections: counts, pruned: old.length };
}
