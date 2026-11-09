import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { admin } from './admin';
import { attendance } from './attendance';
import { auth } from './auth';
import { compensation, compensationAdmin } from './compensation';
import { employee, inviteAdmin } from './employee';
import { idempotency } from './idempotency';
import { healthReport, log, observe, runMaintenance } from './observe';
import { apiRateLimit, bodySizeLimit } from './protect';
import { work, workAdmin } from './work';
import type { AppEnv } from './types';

export const app = new Hono<AppEnv>().basePath('/api');

// Order matters: tag and time the request, answer CORS, then protect, then de-duplicate retries.
app.use('*', observe);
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
app.use('*', idempotency);

app.route('/auth', auth);
app.route('/attendance', attendance);
app.route('/employee', employee);
app.route('/compensation', compensation);
app.route('/admin', inviteAdmin);
app.route('/admin', compensationAdmin);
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
  if (err instanceof HTTPException) {
    if (err.status === 429) c.header('Retry-After', '60');
    return c.json({ error: err.message, requestId }, err.status);
  }
  log('error', 'unhandled', { requestId, route: c.req.routePath, message: String(err), stack: (err as Error)?.stack?.slice(0, 2000) });
  return c.json({ error: 'Something went wrong. Please try again.', requestId }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runMaintenance(env).catch((e) => log('error', 'maintenance.failed', { message: String(e) })));
  },
} satisfies ExportedHandler<Env>;
