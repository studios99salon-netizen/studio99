// Monitoring and recovery engine: request ids, structured logs (read by Workers Logs), deep health
// checks and the nightly maintenance job.
import { createMiddleware } from 'hono/factory';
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
  const [database, storage] = await Promise.all([
    timed(() => env.DB.prepare('SELECT 1').first()),
    timed(() => env.PHOTOS.head('health-check')),
  ]);
  return { ok: database.ok && storage.ok, database, storage };
}

/** Nightly: drop expired sessions and retry keys, and report shifts that were never clocked out. */
export async function runMaintenance(env: Env) {
  const now = Math.floor(Date.now() / 1000);
  const { rules } = await getPolicy(env);
  const [sessions, failures, keys] = await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('DELETE FROM login_failures WHERE at < ?').bind(now - 86_400),
    env.DB.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').bind(now - IDEMPOTENCY_TTL_S),
    env.DB.prepare('DELETE FROM employee_invites WHERE expires_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM attendance_liveness WHERE expires_at <= ?').bind(Date.now()),
  ]);
  const missed = await env.DB.prepare('SELECT COUNT(*) AS n FROM attendance WHERE checked_out_at IS NULL AND checked_in_at < ?')
    .bind(now - rules.maxOpenHours * 3600).first<{ n: number }>();
  const summary = {
    expiredSessions: sessions.meta.changes, oldLoginFailures: failures.meta.changes, oldRetryKeys: keys.meta.changes,
    missedCheckouts: missed?.n ?? 0,
  };
  log(summary.missedCheckouts ? 'warn' : 'info', 'maintenance', summary);
  return summary;
}
