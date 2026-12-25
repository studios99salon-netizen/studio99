import { deliverShifts } from './shift-archive';
// Monitoring and recovery engine: request ids, structured logs (read by Workers Logs), deep health
// checks and the nightly maintenance job.
import { createMiddleware } from 'hono/factory';
import { retryRegistrations } from './onboarding-record';
import { nightlyBackup } from './backup';
import { signOutSharers } from './codes';
import { database } from './db';
import { getPolicy } from './settings';
import { IDEMPOTENCY_TTL_S } from './idempotency';
import type { AppEnv } from './types';

const SLOW_MS = 1500;

export function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ level, event, ...fields });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/** Tags every request with an id (returned to the client) and logs writes, failures and slow calls. */
export const observe = createMiddleware<AppEnv>(async (c, next) => {
  const requestId = c.req.header('X-Request-Id')?.slice(0, 64) || crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  c.set('requestId', requestId);
  const started = Date.now();
  await next();
  c.res.headers.set('X-Request-Id', requestId);
  const ms = Date.now() - started;
  const status = c.res.status;
  const write = c.req.method !== 'GET' && c.req.method !== 'OPTIONS';
  if (status >= 500 || ms > SLOW_MS || write || status === 429) {
    log(status >= 500 ? 'error' : ms > SLOW_MS || status === 429 ? 'warn' : 'info', 'request', {
      requestId, method: c.req.method, route: c.req.routePath, status, ms, userId: c.get('user')?.id ?? null,
    });
  }
});

/** Checks each dependency and how long it took. */
export async function healthReport(env: Env) {
  const timed = async (fn: () => Promise<unknown>) => {
    const t = Date.now();
    try { await fn(); return { ok: true, ms: Date.now() - t }; } catch (e) { return { ok: false, ms: Date.now() - t, error: String(e).slice(0, 200) }; }
  };
  const [db, storage] = await Promise.all([
    timed(() => database(env).ping()),
    timed(() => env.PHOTOS.head('health-check')),
  ]);
  return { ok: db.ok && storage.ok, database: db, storage };
}

/** Drops expired sessions and retry keys, and counts shifts that were never clocked out. */
async function cleanUp(env: Env) {
  const now = Math.floor(Date.now() / 1000);
  const { rules } = await getPolicy(env);
  const db = database(env);
  const sharedCodeSessions = await signOutSharers(env);
  const [sessions, failures, keys, , , missed] = await db.batch([
    db.sessions.deleteMany({ expires_at: { $lt: now } }),
    db.login_failures.deleteMany({ at: { $lt: now - 86_400 } }),
    db.idempotency_keys.deleteMany({ created_at: { $lt: now - IDEMPOTENCY_TTL_S } }),
    db.employee_invites.deleteMany({ expires_at: { $lte: now } }),
    db.attendance_liveness.deleteMany({ expires_at: { $lte: Date.now() } }),
    db.attendance.count({ checked_out_at: null, checked_in_at: { $lt: now - rules.maxOpenHours * 3600 } }),
  ]);
  return { expiredSessions: sessions.changes, oldLoginFailures: failures.changes, oldRetryKeys: keys.changes, missedCheckouts: missed, sharedCodeSessions };
}

/**
 * Nightly: the cleanup above and a backup of the whole database to R2 (worker/backup.ts). Each runs even if the other
 * fails; a failed backup is logged as an error, and a failed cleanup is logged and then thrown.
 */
export async function runMaintenance(env: Env) {
  await deliverShifts(env);
  const [cleanup, onboarding] = await Promise.allSettled([cleanUp(env), retryRegistrations(env)]);
  if (onboarding.status === 'rejected') log('error', 'onboarding.retry_failed');
  // After the cleanup, so the copy holds no expired sessions or retry keys.
  const [backup] = await Promise.allSettled([nightlyBackup(env)]);
  if (backup.status === 'rejected') log('error', 'maintenance.backup_failed', { message: String(backup.reason).slice(0, 300) });
  const saved = backup.status === 'fulfilled' ? backup.value : null;
  const summary = {
    ...(cleanup.status === 'fulfilled' ? cleanup.value : { cleanupError: String(cleanup.reason).slice(0, 300) }),
    backupKey: saved?.key ?? null, backupBytes: saved?.bytes ?? null, oldBackupsRemoved: saved?.pruned ?? 0,
  };
  const healthy = cleanup.status === 'fulfilled' && backup.status === 'fulfilled';
  log(!healthy ? 'error' : cleanup.value.missedCheckouts ? 'warn' : 'info', 'maintenance', summary);
  if (cleanup.status === 'rejected') throw cleanup.reason;
  return summary;
}
