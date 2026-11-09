import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { accessLevel, parseManaged } from './access';
import { newSessionToken, sha256Hex, verifyPassword } from './crypto';
import { sensitiveRateLimit } from './protect';
import type { AppEnv, Role, SessionUser } from './types';

const SESSION_DAYS = 30;
const MAX_FAILURES = 8;
const FAILURE_WINDOW_S = 15 * 60;
const MAX_PASSWORD = 128;

const now = () => Math.floor(Date.now() / 1000);

function bearer(header: string | undefined): string | null {
  const m = header?.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

interface UserRow { id: number; email: string; name: string; role: Role; site_id: number | null; managed: string | null }

/** Session lookup shared by every guard. Runs at most once per request. */
export async function authenticate(c: Context<AppEnv>): Promise<SessionUser> {
  const existing = c.get('user');
  if (existing) return existing;
  const token = bearer(c.req.header('Authorization'));
  if (!token) throw new HTTPException(401, { message: 'Please sign in' });
  const tokenHash = await sha256Hex(token);
  // Branch assignments come back in the same query, so permissions cost no extra round trip.
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.site_id,
            (SELECT group_concat(m.site_id) FROM site_managers m WHERE m.user_id = u.id) AS managed
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
  )
    .bind(tokenHash, now())
    .first<UserRow>();
  if (!row) throw new HTTPException(401, { message: 'Your session has expired, please sign in again' });
  const managedSiteIds = parseManaged(row.managed);
  const user: SessionUser = {
    id: row.id, email: row.email, name: row.name, role: row.role, siteId: row.site_id, managedSiteIds,
    access: accessLevel(row.role, managedSiteIds),
  };
  c.set('user', user);
  c.set('tokenHash', tokenHash);
  return user;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  await authenticate(c);
  await next();
});

export const auth = new Hono<AppEnv>();

auth.post('/login', sensitiveRateLimit('login'), async (c) => {
  const body = await c.req.json<{ email?: string; password?: string }>().catch(() => ({}) as { email?: string; password?: string });
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  if (!email || !password) throw new HTTPException(400, { message: 'Email and password are required' });
  if (email.length > 254 || password.length > MAX_PASSWORD) throw new HTTPException(401, { message: 'Wrong email or password' });

  const db = c.env.DB;
  const since = now() - FAILURE_WINDOW_S;
  const [failures, user] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE email = ? AND at > ?').bind(email, since).first<{ n: number }>(),
    db.prepare(
      `SELECT u.id, u.email, u.name, u.role, u.site_id, u.password_hash, u.salt, u.active,
              (SELECT group_concat(m.site_id) FROM site_managers m WHERE m.user_id = u.id) AS managed
       FROM users u WHERE u.email = ?`,
    )
      .bind(email)
      .first<UserRow & { password_hash: string; salt: string; active: number }>(),
  ]);
  if ((failures?.n ?? 0) >= MAX_FAILURES) {
    throw new HTTPException(429, { message: 'Too many failed attempts. Try again in 15 minutes.' });
  }

  const ok = user ? await verifyPassword(password, user.password_hash, user.salt) : false;
  if (!user || !ok || !user.active) {
    await db.batch([
      db.prepare('INSERT INTO login_failures (email, at) VALUES (?, ?)').bind(email, now()),
      db.prepare('DELETE FROM login_failures WHERE at < ?').bind(now() - 86_400),
    ]);
    throw new HTTPException(401, { message: user && ok ? 'This account has been deactivated' : 'Wrong email or password' });
  }

  const token = newSessionToken();
  await db.batch([
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256Hex(token), user.id, now() + SESSION_DAYS * 86_400),
    db.prepare('DELETE FROM login_failures WHERE email = ?').bind(email),
  ]);
  const managedSiteIds = parseManaged(user.managed);
  return c.json({
    token,
    user: { id: user.id, email: user.email, name: user.name, role: user.role, siteId: user.site_id, managedSiteIds, access: accessLevel(user.role, managedSiteIds) },
  });
});

auth.post('/logout', requireAuth, async (c) => {
  await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(c.get('tokenHash')).run();
  return c.json({ ok: true });
});

auth.get('/me', requireAuth, (c) => c.json({ user: c.get('user') }));
