// Transaction and retry engine. A client sends the same Idempotency-Key when it retries an action
// (a double tap, a dropped connection). The first request runs; every repeat gets the stored answer
// instead of running again, so nothing is created, approved or clocked twice.
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { authenticate } from './auth';
import { database } from './db';
import { isDuplicate } from './mongo';
import type { AppEnv } from './types';

const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;
const MAX_STORED_BODY = 64 * 1024;
export const IDEMPOTENCY_TTL_S = 24 * 3600;

export const idempotency = createMiddleware<AppEnv>(async (c, next) => {
  // Never keep an employee's sign-in code in a replay body.
  if (c.req.path.startsWith('/api/admin/codes')) return next();
  const key = c.req.header('Idempotency-Key');
  const method = c.req.method;
  if (!key || method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || !c.req.header('Authorization')) return next();
  if (!KEY_RE.test(key)) throw new HTTPException(400, { message: 'Invalid Idempotency-Key' });

  const user = await authenticate(c);
  const db = database(c.env);
  const path = c.req.path;
  const _id = `${user.id}:${key}`;
  let claimed = true;
  try {
    await db.idempotency_keys.insertOne({ _id, user_id: user.id, key, method, path, status: null, body: null, created_at: Math.floor(Date.now() / 1000) });
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    claimed = false;
  }

  if (!claimed) {
    const prior = await db.idempotency_keys.findOne({ _id });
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
    await db.idempotency_keys.deleteOne({ _id });
    return;
  }
  const body = await res.clone().text();
  if (body.length > MAX_STORED_BODY) {
    await db.idempotency_keys.deleteOne({ _id });
    return;
  }
  await db.idempotency_keys.updateOne({ _id }, { $set: { status: res.status, body } });
});
