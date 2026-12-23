// API protection engine: request-rate limits, request-size limits and strict text validation.
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { authenticate } from './auth';
import { isDemoToken } from './demo';
import type { AppEnv } from './types';

export const MAX_JSON_BYTES = 32 * 1024;
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // a 2 MB selfie plus form fields
/** A batch of bills or clients brought over from Dingg (worker/dingg.ts). */
const MAX_IMPORT_BYTES = 1024 * 1024;

export function clientIp(c: Context<AppEnv>): string {
  return c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For')?.split(',')[0].trim() ?? 'local';
}

/**
 * Signed-in callers are limited per person (a salon shares one Wi-Fi IP); everyone else per IP.
 * The token is checked first, so a made-up one cannot be rotated to get a fresh allowance.
 */
async function callerKey(c: Context<AppEnv>): Promise<string> {
  if (isDemoToken(c.req.header('Authorization'))) return `ip:${clientIp(c)}`;
  if (c.req.header('Authorization')) {
    const user = await authenticate(c).catch(() => null);
    if (user) return `u:${user.id}`;
  }
  return `ip:${clientIp(c)}`;
}

async function check(limiter: RateLimit | undefined, key: string, message: string) {
  if (!limiter) return; // bindings are absent in some local tools; protection then falls back to D1 rules
  const { success } = await limiter.limit({ key });
  if (!success) throw new HTTPException(429, { message });
}

/** General ceiling for every API call. */
export const apiRateLimit = createMiddleware<AppEnv>(async (c, next) => {
  if (c.env.RL_API) await check(c.env.RL_API, await callerKey(c), 'Too many requests. Please wait a minute and try again.');
  await next();
});

/** Tighter ceiling for sign-in, keyed by IP, and for check-in/out, keyed by person. */
export const sensitiveRateLimit = (scope: 'login' | 'attendance') => createMiddleware<AppEnv>(async (c, next) => {
  const key = scope === 'login' ? `login:${clientIp(c)}` : `att:${c.get('user')?.id ?? clientIp(c)}`;
  await check(c.env.RL_SENSITIVE, key, scope === 'login' ? 'Too many sign-in attempts. Wait a minute and try again.' : 'Too many attempts. Wait a minute and try again.');
  await next();
});

const uploadLimit = bodyLimit({
  maxSize: MAX_UPLOAD_BYTES,
  onError: () => { throw new HTTPException(413, { message: 'That request is too large' }); },
});

const importLimit = bodyLimit({
  maxSize: MAX_IMPORT_BYTES,
  onError: () => { throw new HTTPException(413, { message: 'That batch is too large' }); },
});

/** Selfie and challenge uploads have a bounded multipart allowance; Dingg imports a larger JSON one. */
export const bodySizeLimit = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.method === 'GET' || c.req.method === 'HEAD' || c.req.method === 'OPTIONS') return next();
  if (/^\/api\/(attendance\/(check-(in|out)|face|liveness\/[^/]+)|admin\/users\/[^/]+\/face)$/.test(c.req.path)) return uploadLimit(c, next);
  if (/^\/api\/admin\/import\/dingg\/(invoices|customers)$/.test(c.req.path)) return importLimit(c, next);
  const declared = Number(c.req.header('Content-Length') ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) throw new HTTPException(413, { message: 'That request is too large' });
  await next();
});

/**
 * The request's JSON object. A missing or malformed body, or JSON that is not an object (`null`, a list, a number),
 * comes back as `{}`, so each field's own check answers with a 400 instead of the handler crashing.
 */
export async function jsonBody<T extends object = Record<string, unknown>>(c: Context): Promise<Partial<T>> {
  const value: unknown = await c.req.json().catch(() => null);
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Partial<T>) : {};
}

/** A record id from untrusted JSON: a positive whole number, or its digits as text. Anything else (true, 1.5, "abc") is null. */
export function positiveId(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,15}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Trimmed text with a required minimum and a hard maximum; throws a 400 with a friendly message. */
export function text(value: unknown, label: string, { min = 1, max }: { min?: number; max: number }): string {
  const s = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  if (s.length < min) throw new HTTPException(400, { message: min <= 1 ? `${label} is required` : `${label} must be at least ${min} characters` });
  if (s.length > max) throw new HTTPException(400, { message: `${label} must be ${max} characters or fewer` });
  // Control characters have no place in names, notes or titles and can break exports.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s)) throw new HTTPException(400, { message: `${label} contains characters that aren’t allowed` });
  return s;
}

/** One spreadsheet cell, quoted when needed and guarded against formula injection. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
