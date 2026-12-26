import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { accessLevel } from './access';
import { database, presentConsent, type DevicePlatform, type SessionDoc, type UserDoc } from './db';
import { bearer, DEMO_DATABASE, DEMO_EMAIL, DEMO_TOKEN_PREFIX, isDemoToken } from './demo';
import { hashPassword, newSessionToken, sha256Hex, verifyPassword } from './crypto';
import { audit } from './audit';
import { isTest, TEST_TOKEN_PREFIX } from './test-code';
import { closedMessage, getControl, latestAndroid } from './app-state';
import { setWriteContext } from './mongo';
import { jsonBody, sensitiveRateLimit } from './protect';
import type { AppEnv, SessionUser } from './types';

const SESSION_DAYS = 30;
const MAX_FAILURES = 8;
const FAILURE_WINDOW_S = 15 * 60;
const MAX_PASSWORD = 128;
const WRONG = 'Wrong username or password';

const now = () => Math.floor(Date.now() / 1000);

export const sessionUser = (u: UserDoc): SessionUser => {
  const managedSiteIds = u.managed_site_ids ?? [];
  return {
    id: u.id, email: u.email, username: u.username ?? null, name: u.name, role: u.role, siteId: u.site_id, managedSiteIds,
    usualHours: u.usual_hours,
    access: accessLevel(u.role, managedSiteIds), consent: presentConsent(u.consent),
  };
};

/** Session lookup shared by every guard. Runs at most once per request. */
export async function authenticate(c: Context<AppEnv>): Promise<SessionUser> {
  const existing = c.get('user');
  if (existing) return existing;
  const token = bearer(c.req.header('Authorization'));
  if (!token) throw new HTTPException(401, { message: 'Please sign in' });
  const tokenHash = await sha256Hex(token);
  // Session and person in one round trip; branch assignments live on the person, so permissions cost nothing extra.
  const [row] = await database(c.env).sessions.aggregate<{ user: UserDoc }>([
    { $match: { _id: tokenHash, expires_at: { $gt: now() } } },
    { $lookup: { from: 'users', localField: 'user_id', foreignField: '_id', as: 'user' } },
    { $unwind: '$user' },
    { $match: { 'user.active': true } },
    { $project: { user: 1 } },
  ]);
  if (!row) throw new HTTPException(401, { message: 'Your session has expired, please sign in again' });
  const user = sessionUser({ ...row.user, id: row.user._id });
  c.set('user', user);
  c.set('tokenHash', tokenHash);
  setWriteContext({ actorId: user.id, actorName: user.name });
  return user;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  await authenticate(c);
  await next();
});

export const auth = new Hono<AppEnv>();

export function loginIdentifier(body: { login?: unknown; email?: unknown } | null): string {
  const typed = typeof body?.login === 'string' ? body.login : body?.email;
  return typeof typed === 'string' ? typed.trim().toLowerCase() : '';
}

export async function createSession(c: Context<AppEnv>, userId: number, demo = false) {
  const token = (demo ? DEMO_TOKEN_PREFIX : isTest(c.env) ? TEST_TOKEN_PREFIX : '') + newSessionToken();
  const tokenHash = await sha256Hex(token);
  const session = database(c.env).sessions.insertOne({
    _id: tokenHash, user_id: userId, expires_at: now() + (demo ? 1 : SESSION_DAYS) * 86_400,
    created_at: now(), last_seen_at: now(), ...place(c),
  });
  return { token, tokenHash, session };
}

auth.post('/login', sensitiveRateLimit('login'), async (c) => {
  // `login` is a username (such as "owner") or an email. Older pages send it as `email`.
  const body = await jsonBody<{ login: unknown; email: unknown; password: unknown }>(c);
  const email = loginIdentifier(body);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) throw new HTTPException(400, { message: 'Username and password are required' });
  if (email.length > 254 || password.length > MAX_PASSWORD) throw new HTTPException(401, { message: WRONG });
  const byEmail = email.includes('@');
  const demo = c.env.MONGODB_DB === DEMO_DATABASE;
  if (demo !== (email === DEMO_EMAIL)) throw new HTTPException(401, { message: WRONG });
  if (!demo && isDemoToken(c.req.header('Authorization'))) throw new HTTPException(401, { message: 'Sign out of the demo first' });
  const db = database(c.env);
  const since = now() - FAILURE_WINDOW_S;
  // Failed attempts are counted against what was typed, username or email (the field keeps its old name).
  const who = byEmail ? { email } : { username: email };
  const [failures, user] = demo ? [0, await db.users.findOne({ email })] as const : await db.batch([
    db.login_failures.count({ email, at: { $gt: since } }),
    db.users.findOne(who),
  ]);
  if (failures >= MAX_FAILURES) {
    throw new HTTPException(429, { message: 'Too many failed attempts. Try again in 15 minutes.' });
  }

  const ok = user ? await verifyPassword(password, user.password_hash, user.salt) : false;
  if (!user || !ok || !user.active) {
    if (demo) throw new HTTPException(401, { message: WRONG });
    const why = !user ? `no account with this ${byEmail ? 'email' : 'username'}` : !ok ? 'wrong password' : 'access removed';
    await db.batch([
      db.login_failures.insertOne({ email, at: now() }),
      db.login_failures.deleteMany({ at: { $lt: now() - 86_400 } }),
      // The attempt is kept, never the password that was typed.
      audit(db, null, {
        action: 'auth.failed', entity: 'auth', entityId: user?.id ?? null, actorName: email,
        summary: `Failed sign-in as ${email}: ${why}${whereFrom(c)}`, after: { email, reason: why, ...place(c) },
      }),
    ]);
    throw new HTTPException(401, { message: user && ok ? 'This account has been deactivated' : WRONG });
  }

  if (user.role !== 'admin') {
    const control = await getControl(c.env);
    if (control.mode !== 'open') throw new HTTPException(503, { message: closedMessage(control) });
    // Passwords are for admins. Staff who had one keep it only until the owner gives them a code (worker/codes.ts).
    if (!demo && await db.employee_codes.findOne({ user_id: user.id })) {
      throw new HTTPException(403, { message: 'Sign in with your employee code instead.' });
    }
  }

  const { token, tokenHash, session } = await createSession(c, user.id, demo);
  const signedIn = sessionUser(user);
  await db.batch([
    session,
    ...(demo ? [db.sessions.deleteMany({ expires_at: { $lt: now() } })] : [db.login_failures.deleteMany({ email }), audit(db, signedIn, {
      action: 'auth.login', entity: 'auth', entityId: user.id, summary: `${user.name} signed in${whereFrom(c)}`,
      after: { session: publicId(tokenHash), ...place(c) },
    })]),
  ]);
  return c.json({ token, user: sessionUser(user) });
});

auth.post('/logout', requireAuth, async (c) => {
  const user = c.get('user');
  const db = database(c.env);
  if (c.env.MONGODB_DB === DEMO_DATABASE) {
    await db.sessions.deleteOne({ _id: c.get('tokenHash') });
    return c.json({ ok: true });
  }
  await db.batch([
    db.sessions.deleteOne({ _id: c.get('tokenHash') }),
    audit(db, user, { action: 'auth.logout', entity: 'auth', entityId: user.id, summary: `${user.name} signed out`, after: { session: publicId(c.get('tokenHash')) } }),
  ]);
  return c.json({ ok: true });
});

auth.get('/me', requireAuth, (c) => c.json({ user: c.get('user') }));

// ---------------------------------------------------------------------------------------------------------------
// Devices: where this account is signed in. Each session is one device.

/** The city, region and country Cloudflare places the connecting network in. Approximate, and the IP is not kept. */
function place(c: Context<AppEnv>): Pick<SessionDoc, 'city' | 'region' | 'country'> {
  if (c.env.MONGODB_DB === DEMO_DATABASE) return { city: null, region: null, country: null };
  const cf = (c.req.raw as Request & { cf?: IncomingRequestCfProperties }).cf;
  const field = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : null);
  return { city: field(cf?.city), region: field(cf?.region), country: field(cf?.country) };
}

/** " from Pune, Maharashtra" for log lines, or nothing when the place is unknown. */
export function whereFrom(c: Context<AppEnv>): string {
  const p = place(c);
  const text = [p.city, p.region ?? p.country].filter(Boolean).join(', ');
  return text ? ` from ${text}` : '';
}

const plain = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) || null : null;

/** The app reports its device name and version on open; anything malformed is simply left blank. */
function deviceReport(body: Partial<Record<'name' | 'platform' | 'version' | 'build', unknown>>) {
  const platform: DevicePlatform | null = body.platform === 'android' || body.platform === 'web' ? body.platform : null;
  const version = plain(body.version, 32);
  const build = typeof body.build === 'number' && Number.isInteger(body.build) && body.build > 0 && body.build < 1e9 ? body.build : null;
  return {
    device: plain(body.name, 80), platform,
    app_version: version && /^[0-9A-Za-z.+_-]+$/.test(version) ? version : null,
    app_build: build,
  };
}

/** Sessions are shown by the start of their token hash: enough to tell them apart, useless for signing in. */
export const publicId = (tokenHash: string) => tokenHash.slice(0, 16);

export const presentSession = (s: SessionDoc, current: string) => ({
  id: publicId(s._id),
  current: s._id === current,
  device: s.device ?? null,
  platform: s.platform ?? null,
  appVersion: s.app_version ?? null,
  appBuild: s.app_build ?? null,
  city: s.city ?? null,
  region: s.region ?? null,
  country: s.country ?? null,
  // Sessions are never extended, so older ones without created_at still know when they began.
  signedInAt: (s.created_at ?? s.expires_at - SESSION_DAYS * 86_400) * 1000,
  lastSeenAt: s.last_seen_at ? s.last_seen_at * 1000 : null,
});

const deviceLabel = (s: SessionDoc) => [s.device ?? 'an unknown device', s.city].filter(Boolean).join(', ');

auth.post('/device', requireAuth, async (c) => {
  if (c.env.MONGODB_DB === DEMO_DATABASE) return c.json({ ok: true });
  const body = await jsonBody<Record<'name' | 'platform' | 'version' | 'build', unknown>>(c);
  const where = place(c);
  // Keep the last known place when this request has none (local development has no Cloudflare location).
  const located = where.city || where.country ? where : {};
  const report = deviceReport(body);
  const db = database(c.env);
  await db.sessions.updateOne({ _id: c.get('tokenHash') }, { $set: {
    ...report, ...located, last_seen_at: now(),
    // An employee's code works only once, so using the app keeps them signed in; 30 days without it signs them out.
    // The same goes for the owner in a phone app, but not in a browser, which may be a shared computer.
    ...((c.get('user').role === 'staff' || report.platform === 'android' || /^(iPhone|iPad) app$/.test(report.device ?? '')) && { expires_at: now() + SESSION_DAYS * 86_400 }),
  } });
  // The owner's list of codes keeps the last device after it signs out.
  if (report.device) await db.employee_codes.updateOne({ user_id: c.get('user').id }, { $set: { last_device: report.device } });
  return c.json({ ok: true });
});

auth.get('/sessions', requireAuth, async (c) => {
  const user = c.get('user');
  const current = c.get('tokenHash');
  const [rows, latest] = await Promise.all([
    database(c.env).sessions.find({
      user_id: user.id, expires_at: { $gt: now() },
      ...(c.env.MONGODB_DB === DEMO_DATABASE ? { _id: current } : {}),
    }, { limit: 100 }),
    latestAndroid(c.env),
  ]);
  const sessions = rows.map((s) => presentSession(s, current))
    .sort((a, b) => Number(b.current) - Number(a.current) || (b.lastSeenAt ?? b.signedInAt) - (a.lastSeenAt ?? a.signedInAt));
  c.header('Cache-Control', 'no-store');
  return c.json({ sessions, latest });
});

/** Sign out one of your other devices. This device signs out with /logout. */
auth.delete('/sessions/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  if (!/^[0-9a-f]{16}$/.test(id)) throw new HTTPException(404, { message: 'That device is already signed out' });
  if (publicId(c.get('tokenHash')) === id) throw new HTTPException(400, { message: 'Use Sign out to sign out of this device' });
  const db = database(c.env);
  const target = (await db.sessions.find({ user_id: user.id })).find((s) => publicId(s._id) === id);
  if (!target) throw new HTTPException(404, { message: 'That device is already signed out' });
  await db.batch([
    db.sessions.deleteOne({ _id: target._id, user_id: user.id }),
    audit(db, user, { action: 'session.revoke', entity: 'user', entityId: user.id, summary: `${user.name} signed out ${deviceLabel(target)}` }),
  ]);
  return c.json({ ok: true });
});

/** Sign out every device but this one. */
auth.delete('/sessions', requireAuth, async (c) => {
  const user = c.get('user');
  const db = database(c.env);
  const [removed] = await db.batch([
    db.sessions.deleteMany({ user_id: user.id, _id: { $ne: c.get('tokenHash') } }),
    audit(db, user, { action: 'session.revoke', entity: 'user', entityId: user.id, summary: `${user.name} signed out all their other devices` }),
  ]);
  return c.json({ ok: true, signedOut: removed.changes });
});

const MIN_PASSWORD = 8;

/**
 * Anyone signed in can change their own password. The current one is required and wrong guesses count toward the
 * same lockout as sign-in, so a borrowed phone cannot be used to take over the account. Other devices are signed out.
 */
auth.post('/password', requireAuth, sensitiveRateLimit('login'), async (c) => {
  const user = c.get('user');
  const body = await jsonBody<{ currentPassword: unknown; newPassword: unknown }>(c);
  const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const next = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (!current) throw new HTTPException(400, { message: 'Enter your current password' });
  if (next.length < MIN_PASSWORD || next.length > MAX_PASSWORD) {
    throw new HTTPException(400, { message: `Your new password must be ${MIN_PASSWORD} to ${MAX_PASSWORD} characters` });
  }
  if (next === current) throw new HTTPException(400, { message: 'Choose a new password that is different from your current one' });

  const db = database(c.env);
  const [failures, row] = await db.batch([
    db.login_failures.count({ email: user.email, at: { $gt: now() - FAILURE_WINDOW_S } }),
    db.users.findOne({ _id: user.id }),
  ]);
  if (failures >= MAX_FAILURES) throw new HTTPException(429, { message: 'Too many failed attempts. Try again in 15 minutes.' });
  const ok = row && current.length <= MAX_PASSWORD ? await verifyPassword(current, row.password_hash, row.salt) : false;
  if (!ok) {
    await db.batch([
      db.login_failures.insertOne({ email: user.email, at: now() }),
      audit(db, user, { action: 'auth.failed', entity: 'auth', entityId: user.id, summary: `${user.name} entered a wrong current password while changing their password` }),
    ]);
    // 403, not 401: a wrong current password must not sign the person out of the app.
    throw new HTTPException(403, { message: 'Your current password is not correct' });
  }

  const { hash, salt } = await hashPassword(next);
  await db.batch([
    db.users.updateOne({ _id: user.id }, { $set: { password_hash: hash, salt } }),
    db.sessions.deleteMany({ user_id: user.id, _id: { $ne: c.get('tokenHash') } }),
    db.login_failures.deleteMany({ email: user.email }),
    audit(db, user, { action: 'user.password', entity: 'user', entityId: user.id, summary: `${user.name} changed their password` }),
  ]);
  return c.json({ ok: true });
});
