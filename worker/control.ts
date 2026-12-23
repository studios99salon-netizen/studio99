// Owner switch for the whole app: open, closed for maintenance, or access turned off, plus an optional banner.
// Admins always keep full access so they can switch it back. Everyone else is held at a full-screen message.
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { requireCap } from './access';
import { audit } from './audit';
import { authenticate, requireAuth } from './auth';
import { database } from './db';
import { closedMessage, CONTROL_KEY as KEY, getControl, MODES, RELEASES, rememberControl, type AppControl, type AppMode } from './app-state';
import { jsonBody } from './protect';
import type { AppEnv } from './types';

// Paths that must keep working while the app is closed: the status itself, health checks and signing in or out.
const ALWAYS = [/^\/api\/app\//, /^\/api\/health$/, /^\/api\/auth\/(login|logout|me)$/];

export const appGate = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.method === 'OPTIONS' || ALWAYS.some((re) => re.test(c.req.path))) return next();
  // Checked before the switch is read, so requests without a sign-in (bots probing paths included) never open a
  // database connection here; the route itself answers "please sign in" or "not found".
  if (!c.req.header('Authorization')) return next();
  const control = await getControl(c.env);
  if (control.mode === 'open') return next();
  const user = await authenticate(c);
  if (user.role === 'admin') return next();
  throw new HTTPException(503, { message: closedMessage(control) });
});

const present = (c: AppControl, full = false) => ({
  mode: c.mode, message: closedMessage(c), banner: c.banner,
  ...(full ? { customMessage: c.message, updatedAt: c.updatedAt ? c.updatedAt * 1000 : null, updatedBy: c.updatedBy } : {}),
});

/** Public: the app asks this on start and every so often. No sign-in needed. */
export const appStatus = new Hono<AppEnv>();
appStatus.get('/status', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json(present(await getControl(c.env)));
});

/** Public: the newest Android release. The installed app compares its build with this on every open. */
appStatus.get('/android', async (c) => {
  c.header('Cache-Control', 'no-store');
  const manifest = await c.env.PHOTOS.get(`${RELEASES}android.json`);
  if (!manifest) return c.json({ build: 0 });
  return c.body(await manifest.text(), 200, { 'Content-Type': 'application/json; charset=utf-8' });
});

appStatus.get('/android/:file{studio99-[0-9A-Za-z._-]+\\.apk}', async (c) => {
  const apk = await c.env.PHOTOS.get(`${RELEASES}${c.req.param('file')}`);
  if (!apk) return c.json({ error: 'Not found' }, 404);
  return new Response(apk.body, {
    headers: {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': String(apk.size),
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
});

export const controlAdmin = new Hono<AppEnv>();
controlAdmin.use('*', requireAuth);

controlAdmin.get('/app-control', requireCap('settings.manage'), async (c) => c.json(present(await getControl(c.env), true)));

/**
 * Ends every sign-in on every device except the one asking, e.g. after a leaked password or a stolen phone. Passwords
 * stay as they are, so people can sign in again; reset a password or remove access to keep one person out.
 */
controlAdmin.post('/sign-out-everyone', requireCap('users.manage'), async (c) => {
  const user = c.get('user');
  const db = database(c.env);
  const [removed] = await db.batch([
    db.sessions.deleteMany({ _id: { $ne: c.get('tokenHash') } }),
    audit(db, user, { action: 'user.signout', entity: 'settings', summary: `${user.name} signed everyone out on every other device` }),
  ]);
  return c.json({ ok: true, signedOut: removed.changes });
});

controlAdmin.put('/app-control', requireCap('settings.manage'), async (c) => {
  const user = c.get('user');
  if (user.role !== 'admin') throw new HTTPException(403, { message: 'Admins only' });
  const body = await jsonBody<{ mode: unknown; message: unknown; banner: unknown }>(c);
  if (!MODES.includes(body.mode as AppMode)) throw new HTTPException(400, { message: 'Choose open, maintenance or access off' });
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const banner = typeof body.banner === 'string' ? body.banner.trim() : '';
  if (message.length > 300) throw new HTTPException(400, { message: 'Keep the screen message under 300 characters' });
  if (banner.length > 160) throw new HTTPException(400, { message: 'Keep the banner under 160 characters' });

  const db = database(c.env);
  const before = await getControl(c.env);
  const next: AppControl = { mode: body.mode as AppMode, message, banner, updatedAt: Math.floor(Date.now() / 1000), updatedBy: user.name };
  const label = { open: 'opened the app', maintenance: 'put the app under maintenance', blocked: 'turned off app access' }[next.mode];
  await db.batch([
    db.settings.replaceOne({ _id: KEY }, { value: JSON.stringify(next) }, { upsert: true }),
    audit(db, user, {
      action: 'app.control', entity: 'settings', summary: `${user.name} ${label}${banner ? ' and set a banner' : ''}`,
      before: { mode: before.mode, message: before.message, banner: before.banner }, after: { mode: next.mode, message, banner },
    }),
  ]);
  rememberControl(next);
  return c.json(present(next, true));
});
