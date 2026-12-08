import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { audit } from './audit';
import { requireAuth } from './auth';
import { database } from './db';
import { BatchAborted } from './mongo';
import { text } from './protect';
import type { AppEnv } from './types';

// Accounts are created by the owner in the dashboard (People); there is no self sign-up.
export const employee = new Hono<AppEnv>();

employee.get('/profile', requireAuth, async (c) => {
  const user = c.get('user');
  const db = database(c.env);
  const row = await db.users.findOne({ _id: user.id });
  const site = row?.site_id ? await db.sites.findOne({ _id: row.site_id }) : null;
  const profile = row ? { phone: row.phone, branch: site?.name ?? null } : null;
  c.header('Cache-Control', 'no-store');
  return c.json({ profile });
});

employee.patch('/profile', requireAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const name = text(body?.name, 'Name', { max: 100 });
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : null;
  if (phone === null || (phone && !/^(?=.*\d)[+\d ().-]{3,32}$/.test(phone))) {
    throw new HTTPException(400, { message: 'Enter a valid phone number or leave it blank' });
  }
  const db = database(c.env);
  try {
    await db.batch([
      db.users.updateOne({ _id: user.id }, { $set: { name, phone } }).require(),
      audit(db, user, { action: 'user.profile', entity: 'user', entityId: user.id, summary: `${user.name} updated their profile`, after: { name, phone } }),
    ]);
  } catch (err) {
    if (err instanceof BatchAborted) throw new HTTPException(404, { message: 'Profile not found' });
    throw err;
  }
  c.header('Cache-Control', 'no-store');
  return c.json({ user: { ...user, name }, phone });
});
