// Transaction and retry engine. A client sends the same Idempotency-Key when it retries an action
// (a double tap, a dropped connection). The first request runs; every repeat gets the stored answer
// instead of running again, so nothing is created, approved or clocked twice.
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { authenticate } from './auth';
import type { AppEnv } from './types';

const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;
const MAX_STORED_BODY = 64 * 1024;
export const IDEMPOTENCY_TTL_S = 24 * 3600;

export const idempotency = createMiddleware<AppEnv>(async (c, next) => {
  const key = c.req.header('Idempotency-Key');
  const method = c.req.method;
  if (!key || method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || !c.req.header('Authorization')) return next();
  if (!KEY_RE.test(key)) throw new HTTPException(400, { message: 'Invalid Idempotency-Key' });

  const user = await authenticate(c);
  const db = c.env.DB;
  const path = c.req.path;
  const claimed = await db
    .prepare('INSERT INTO idempotency_keys (user_id, key, method, path) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, key) DO NOTHING')
    .bind(user.id, key, method, path)
    .run();

  if (!claimed.meta.changes) {
    const prior = await db.prepare('SELECT method, path, status, body FROM idempotency_keys WHERE user_id = ? AND key = ?')
      .bind(user.id, key).first<{ method: string; path: string; status: number | null; body: string | null }>();
    if (prior && (prior.method !== method || prior.path !== path)) {
      throw new HTTPException(422, { message: 'This request key was already used for a different action' });
    }
    if (!prior || prior.status === null) {
      c.header('Retry-After', '2');
      throw new HTTPException(409, { message: 'This action is still being processed. Please wait a moment.' });
    }
    return new Response(prior.body, { status: prior.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Idempotent-Replayed': 'true' } });
  }

  await next();

  // Server errors are released so the client can retry for real; everything else is remembered.
  const res = c.res;
  const isJson = res.headers.get('Content-Type')?.includes('application/json');
  if (c.error || res.status >= 500 || !isJson) {
    await db.prepare('DELETE FROM idempotency_keys WHERE user_id = ? AND key = ?').bind(user.id, key).run();
    return;
  }
  const body = await res.clone().text();
  if (body.length > MAX_STORED_BODY) {
    await db.prepare('DELETE FROM idempotency_keys WHERE user_id = ? AND key = ?').bind(user.id, key).run();
    return;
  }
  await db.prepare('UPDATE idempotency_keys SET status = ?, body = ? WHERE user_id = ? AND key = ?').bind(res.status, body, user.id, key).run();
});
