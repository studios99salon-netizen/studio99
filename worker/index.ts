import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { admin } from './admin';
import { attendance } from './attendance';
import { auth } from './auth';
import { compensation, compensationAdmin } from './compensation';
import { consent, consentAdmin } from './consent';
import { appGate, appStatus, controlAdmin } from './control';
import { employee } from './employee';
import { goals, goalsAdmin } from './goals';
import { history } from './history';
import { Frozen } from './journal';
import { idempotency } from './idempotency';
import { healthReport, log, observe, runMaintenance } from './observe';
import { apiRateLimit, bodySizeLimit } from './protect';
import { work, workAdmin } from './work';
import type { AppEnv } from './types';

import { setWriteContext, withDatabase } from './mongo';

export { MongoDO } from './mongo';

export const app = new Hono<AppEnv>().basePath('/api');

// Order matters: tag and time the request, answer CORS, then protect, then de-duplicate retries.
app.use('*', observe);
// One database connection per request, opened on the first query and closed at the end.
app.use('*', (c, next) => withDatabase(c.env, () => {
  // Every record change this request makes is filed under its request id (the actor is added on sign-in).
  setWriteContext({ requestId: c.get('requestId'), method: c.req.method, path: c.req.path.slice(0, 200) });
  return next();
}));
// The web app is same-origin; the Android app (Capacitor) calls from https://localhost.
app.use('*', (c, next) =>
  cors({
    origin: (origin) => (c.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).includes(origin) ? origin : null),
    allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    exposeHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Retry-After'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 86400,
  })(c, next),
);
app.use('*', secureHeaders({ crossOriginResourcePolicy: false, crossOriginOpenerPolicy: false }));
app.use('*', bodySizeLimit);
app.use('*', apiRateLimit);
app.use('*', appGate);
app.use('*', idempotency);

app.route('/auth', auth);
app.route('/attendance', attendance);
app.route('/employee', employee);
app.route('/consent', consent);
app.route('/compensation', compensation);
app.route('/goals', goals);
app.route('/app', appStatus);
app.route('/admin', controlAdmin);
app.route('/admin', consentAdmin);
app.route('/admin', compensationAdmin);
app.route('/admin', goalsAdmin);
app.route('/admin', history);
app.route('/admin', workAdmin);
app.route('/admin', admin);
app.route('/', work);
app.get('/health', async (c) => {
  if (c.req.query('deep') === undefined) return c.json({ ok: true });
  const report = await healthReport(c.env);
  return c.json(report, report.ok ? 200 : 503);
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((err, c) => {
  const requestId = c.get('requestId');
  if (err instanceof Frozen) {
    log('warn', 'frozen', { requestId, method: c.req.method, path: c.req.path, userId: c.get('user')?.id ?? null });
    return c.json({ error: err.message, frozen: true, requestId }, 423);
  }
  if (err instanceof HTTPException) {
    if (err.status === 429) c.header('Retry-After', '60');
    // Keep the reason a request was turned down (e.g. "You are 420 m from Studio99") so a failed clock-in can be
    // explained from Workers Logs. The message is the one shown to the person; request bodies are never logged.
    if (err.status !== 401 && err.status !== 404) {
      log('warn', 'rejected', { requestId, method: c.req.method, path: c.req.path, status: err.status, reason: err.message.slice(0, 300), userId: c.get('user')?.id ?? null });
    }
    return c.json({ error: err.message, requestId }, err.status);
  }
  log('error', 'unhandled', { requestId, route: c.req.routePath, message: String(err), stack: (err as Error)?.stack?.slice(0, 2000) });
  return c.json({ error: 'Something went wrong. Please try again.', requestId }, 500);
});

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    // The home page depends on the address: the public landing page on salon99.studio, the staff app elsewhere.
    if (url.pathname === '/') return env.ASSETS.fetch(env.LANDING_HOSTS.split(',').includes(url.hostname) ? new Request(new URL('/welcome/', url), request) : request);
    return app.fetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(withDatabase(env, () => runMaintenance(env)).catch((e) => log('error', 'maintenance.failed', { message: String(e) })));
  },
} satisfies ExportedHandler<Env>;
