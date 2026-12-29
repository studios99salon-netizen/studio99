// The developer's way past the "new features" page (src/screens/Curtain.tsx). The right PIN lets that browser see the
// site; it signs nobody in and gives no access to records, which still need the usual sign-in.
//
// The PIN is the secret DEVELOPER_PIN (this repository is public), 4 to 12 digits. Without it no PIN works.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { sha256Hex } from './crypto';
import { database, nowSeconds } from './db';
import { clientIp, jsonBody, sensitiveRateLimit } from './protect';
import type { AppEnv } from './types';

const WINDOW_S = 15 * 60;
const DAY_S = 86_400;
const MAX_PER_NETWORK = 5;
const MAX_EVERYONE_DAY = 100;
const EVERYONE = 'developer:all';

export const developer = new Hono<AppEnv>();

developer.post('/developer', sensitiveRateLimit('login'), async (c) => {
  const pin = (c.env as Env & { DEVELOPER_PIN?: string }).DEVELOPER_PIN;
  if (!pin || !/^\d{4,12}$/.test(pin)) throw new HTTPException(404, { message: 'Developer access isn’t set up yet.' });
  const typed = (await jsonBody(c)).pin;
  if (typeof typed !== 'string' || !typed) throw new HTTPException(400, { message: 'Enter the PIN.' });

  const db = database(c.env);
  const network = `developer:${(await sha256Hex(clientIp(c))).slice(0, 16)}`;
  const now = nowSeconds();
  const [mine, all] = await db.batch([
    db.login_failures.count({ email: network, at: { $gt: now - WINDOW_S } }),
    db.login_failures.count({ email: EVERYONE, at: { $gt: now - DAY_S } }),
  ]);
  if (mine >= MAX_PER_NETWORK) throw new HTTPException(429, { message: 'Too many wrong PINs. Try again in 15 minutes.' });
  if (all >= MAX_EVERYONE_DAY) throw new HTTPException(429, { message: 'Too many wrong PINs today. Try again tomorrow.' });

  // Compared as hashes, so the time taken says nothing about how much of the PIN was right.
  if (await sha256Hex(typed) !== await sha256Hex(pin)) {
    await db.batch([
      db.login_failures.insertOne({ email: network, at: now }),
      db.login_failures.insertOne({ email: EVERYONE, at: now }),
      db.login_failures.deleteMany({ at: { $lt: now - DAY_S } }),
    ]);
    throw new HTTPException(403, { message: 'That PIN isn’t right.' });
  }
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true });
});
