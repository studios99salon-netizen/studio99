import { DurableObject } from 'cloudflare:workers';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { admin } from './admin';
import { attendance } from './attendance';
import { codesAdmin, signOutSharers, signup } from './codes';
import { auth, loginIdentifier } from './auth';
import { compensation, compensationAdmin } from './compensation';
import { consent, consentAdmin } from './consent';
import { appGate, appStatus, controlAdmin } from './control';
import { employee } from './employee';
import { employeeProfile } from './employee-profile';
import { DEMO_DATABASE, DEMO_EMAIL, isDemoToken } from './demo';
import { goals, goalsAdmin } from './goals';
import { erase } from './erase';
import { FACE_REFUSED } from './face-scan';
import { history } from './history';
import { Frozen } from './journal';
import { idempotency } from './idempotency';
import { refusedDevice } from './iphone-only';
import { customers } from './customers';
import { developer } from './developer';
import { dingg } from './dingg';
import { invoices } from './invoices';
import { messages, messagesAdmin } from './messages';
import { healthReport, log, observe, runMaintenance } from './observe';
import { apiRateLimit, bodySizeLimit, MAX_JSON_BYTES } from './protect';
import { clearTests, isTest, isTestCode, isTestToken, testEnv } from './test-code';
import { work, workAdmin } from './work';
import type { AppEnv } from './types';

import { setWriteContext, withDatabase } from './mongo';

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
app.use('*', async (c, next) => {
  if (c.env.MONGODB_DB !== DEMO_DATABASE) return next();
  const { method, path } = c.req;
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
    || (method === 'POST' && ['/api/auth/login', '/api/auth/logout', '/api/auth/device'].includes(path))) return next();
  throw new HTTPException(403, { message: 'The client demo is read-only.' });
});
app.use('*', appGate);
// The first request after a deploy (its own health check) signs out anyone still sharing a code.
let sharersChecked = false;
app.use('*', async (c, next) => {
  if (!sharersChecked && c.env.MONGODB_DB !== DEMO_DATABASE && !isTest(c.env)) {
    sharersChecked = true;
    try {
      const devices = await signOutSharers(c.env);
      if (devices) log('warn', 'codes.sharers_signed_out', { devices });
    } catch (err) {
      sharersChecked = false;
      log('error', 'codes.sharers_failed', { message: String(err).slice(0, 300) });
    }
  }
  return next();
});
app.use('*', (c, next) => c.env.MONGODB_DB === DEMO_DATABASE ? next() : idempotency(c, next));

app.route('/auth', auth);
app.route('/signup', signup);
app.route('/attendance', attendance);
app.route('/employee', employee);
app.route('/consent', consent);
app.route('/compensation', compensation);
app.route('/goals', goals);
app.route('/messages', messages);
app.route('/app', appStatus);
app.route('/app', developer);
app.route('/admin', controlAdmin);
app.route('/admin', codesAdmin);
app.route('/admin', consentAdmin);
app.route('/admin', compensationAdmin);
app.route('/admin', goalsAdmin);
app.route('/admin', messagesAdmin);
app.route('/admin', invoices);
app.route('/admin', dingg);
app.route('/admin', customers);
app.route('/admin', employeeProfile);
app.route('/admin', erase);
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
    return c.json({ error: err.message, requestId, ...(err.cause === FACE_REFUSED && { retry: 'face' }) }, err.status);
  }
  log('error', 'unhandled', { requestId, route: c.req.routePath, message: String(err), stack: (err as Error)?.stack?.slice(0, 2000) });
  return c.json({ error: 'Something went wrong. Please try again.', requestId }, 500);
});

// The shared demo's MongoDB and chart work runs on its own Durable Object.
// The Worker handles ordinary API requests directly.
export class MongoDO extends DurableObject<Env> {
  async serveDemo(request: Request): Promise<Response> {
    return app.fetch(request, { ...this.env, MONGODB_DB: DEMO_DATABASE });
  }
}

const apiGateway = new Hono<AppEnv>();
apiGateway.post('/api/auth/login',
  bodyLimit({ maxSize: MAX_JSON_BYTES, onError: (c) => c.json({ error: 'That request is too large' }, 413) }),
  async (c) => {
    const body = await c.req.raw.clone().json<{ login?: unknown; email?: unknown }>().catch(() => null);
    if (loginIdentifier(body) === DEMO_EMAIL) {
      return c.env.MONGO.getByName(DEMO_DATABASE).serveDemo(c.req.raw);
    }
    return app.fetch(c.req.raw, c.env, c.executionCtx);
  },
);
// The owner's test code opens the app on its own database (test-code.ts).
apiGateway.on('POST', ['/api/signup/code', '/api/signup/register'],
  bodyLimit({ maxSize: MAX_JSON_BYTES, onError: (c) => c.json({ error: 'That request is too large' }, 413) }),
  async (c) => {
    const body = await c.req.raw.clone().json<{ code?: unknown } | null>().catch(() => null);
    return app.fetch(c.req.raw, isTestCode(c.env, body?.code) ? testEnv(c.env) : c.env, c.executionCtx);
  },
);
function fetchApi(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
  if (isDemoToken(request.headers.get('Authorization') ?? undefined)) {
    return env.MONGO.getByName(DEMO_DATABASE).serveDemo(request);
  }
  if (isTestToken(request.headers.get('Authorization') ?? undefined)) return app.fetch(request, testEnv(env), ctx);
  if (request.method === 'POST' && ['/api/auth/login', '/api/signup/code', '/api/signup/register'].includes(new URL(request.url).pathname)) {
    return apiGateway.fetch(request, env, ctx);
  }
  return app.fetch(request, env, ctx);
}

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    // The home page depends on the address: the public landing page on salon99.studio, the staff app elsewhere.
    if (url.pathname === '/') return env.ASSETS.fetch(env.LANDING_HOSTS.split(',').includes(url.hostname) ? new Request(new URL('/welcome/', url), request) : request);
    return refusedDevice(request) ?? fetchApi(request, env, ctx);
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (new Date(controller.scheduledTime).getUTCDate() === 1) ctx.waitUntil(clearTests(env).catch((e) => log('error', 'test_code.clear_failed', { message: String(e) })));
    ctx.waitUntil(withDatabase(env, () => runMaintenance(env)).catch((e) => log('error', 'maintenance.failed', { message: String(e) })));
  },
} satisfies ExportedHandler<Env>;
