// The owner's test code: five digits that open the real app on a database of its own, so trying a clock-in never
// touches staff, attendance or reports. It works on any number of phones, as often as needed; each use starts as a new
// employee, so every tester scans their own face.
//
// The code is the secret TEST_CODE (this repository is public). It starts with 0, which no employee's code does
// (newCode in codes.ts), so the two can never meet. Without the secret there is no test code.
import { RELEASES } from './app-state';
import { database, type CodeDoc } from './db';
import { bearer } from './demo';

/** Ends in "_test" so that reset() may empty it. */
export const TEST_DATABASE = 'studio99_code_test';
/** Employees' tokens are base64url, which has no dot. */
export const TEST_TOKEN_PREFIX = 'test.';
const PHOTO_PREFIX = 'code-test/';
const SITE_ID = 1;

export const isTest = (env: Env) => env.MONGODB_DB === TEST_DATABASE;
export const isTestToken = (header: string | undefined) => bearer(header)?.startsWith(TEST_TOKEN_PREFIX) ?? false;

export function isTestCode(env: Env, typed: unknown): boolean {
  const code = (env as Env & { TEST_CODE?: string }).TEST_CODE;
  return !!code && /^0\d{4}$/.test(code) && typeof typed === 'string' && typed.replace(/\s/g, '') === code;
}

/** The same app with its own database, photo folder and request limits (people's ids repeat between databases). */
export function testEnv(env: Env): Env {
  const photo = (key: string) => (key.startsWith(RELEASES) ? key : PHOTO_PREFIX + key);
  const photos: Pick<R2Bucket, 'get' | 'head' | 'delete'> & { put: (key: string, body: ArrayBufferView, options?: R2PutOptions) => Promise<unknown> } = {
    get: (key: string) => env.PHOTOS.get(photo(key)),
    head: (key) => env.PHOTOS.head(photo(key)),
    put: (key, body, options) => env.PHOTOS.put(photo(key), body, options),
    delete: (keys) => env.PHOTOS.delete([keys].flat().map(photo)),
  };
  const limit = (limiter: RateLimit | undefined) => limiter && { limit: ({ key }: RateLimitOptions) => limiter.limit({ key: `test:${key}` }) };
  return { ...env, MONGODB_DB: TEST_DATABASE, DATABASE_SCHEMA: TEST_DATABASE, PHOTOS: photos, RL_API: limit(env.RL_API), RL_SENSITIVE: limit(env.RL_SENSITIVE) } as unknown as Env;
}

/** What the test code stands for: a new employee at a made-up branch. */
export async function testCodeRow(env: Env, code: string): Promise<CodeDoc> {
  await database(env).sites.updateOne({ _id: SITE_ID }, { $set: { name: 'Test salon', lat: 0, lng: 0, radius_m: 150 } }, { upsert: true });
  return { _id: 0, code, label: '', site_id: SITE_ID, user_id: null, created_at: 0, created_by: 0, first_used_at: null, last_used_at: null, sign_ins: 0, last_device: null };
}

/** Testers' faces, selfies and records are not kept: everything goes on the first of the month. */
export async function clearTests(env: Env) {
  await database(testEnv(env)).reset();
  let cursor: string | undefined;
  do {
    const page = await env.PHOTOS.list({ prefix: PHOTO_PREFIX, cursor });
    if (page.objects.length) await env.PHOTOS.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
