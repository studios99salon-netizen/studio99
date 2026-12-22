import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { AGE_RANGE, GENDERS } from '../src/employee-details';
import { requireCap } from './access';
import { closedMessage, getControl } from './app-state';
import { audit } from './audit';
import { createSession, requireAuth, sessionUser } from './auth';
import { hashPassword, sha256Hex } from './crypto';
import { database, newUser, nowSeconds } from './db';
import { BatchAborted, isDuplicate } from './mongo';
import { jsonBody, positiveId, sensitiveRateLimit, text } from './protect';
import type { AppEnv } from './types';
import { usualHours } from './usual-hours';

export const signup = new Hono<AppEnv>();

signup.post('/invite', requireAuth, requireCap('users.manage'), async (c) => {
  const db = database(c.env);
  const siteId = positiveId((await jsonBody(c)).siteId);
  const site = siteId && await db.sites.findOne({ _id: siteId });
  if (!site) throw new HTTPException(400, { message: 'Choose an existing branch.' });
  const code = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32]).join('');
  const id = 'branch:' + crypto.randomUUID();
  await db.batch([
    db.employee_invites.insertOne({ _id: id, email: '', code_hash: await sha256Hex(code), site_id: siteId, expires_at: nowSeconds() + 86400 }),
    audit(db, c.get('user'), { action: 'invite.create', entity: 'site', entityId: siteId, summary: 'Created a one-use invite for ' + site.name }),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({ code }, 201);
});

const invalidInvite = () => new HTTPException(400, { message: 'This code is invalid, expired or already used. Ask for a new branch code.' });

signup.post('/register', sensitiveRateLimit('login'), async (c) => {
  if (c.req.header('Authorization')) throw new HTTPException(400, { message: 'Sign out before creating an account.' });
  const control = await getControl(c.env);
  if (control.mode !== 'open') throw new HTTPException(503, { message: closedMessage(control) });
  const body = await jsonBody(c);
  const code = text(body.code, 'Branch code', { max: 32 }).replace(/[\s-]/g, '').toUpperCase();
  const username = text(body.username, 'Username', { max: 32 }).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) throw new HTTPException(400, { message: 'Choose 3–32 characters starting with a letter or number. Dots, dashes and underscores are allowed.' });
  const password = body.password;
  if (typeof password !== 'string' || password.trim().length < 8 || password.length > 128) throw new HTTPException(400, { message: 'Choose a password of 8 to 128 characters.' });
  const name = text(body.name, 'Name', { max: 100 });
  const age = body.age;
  const gender = GENDERS.find((g) => g.value === body.gender)?.value;
  if (!gender || typeof age !== 'number' || !Number.isInteger(age) || age < AGE_RANGE.min || age > AGE_RANGE.max) {
    throw new HTTPException(400, { message: 'Enter your age and choose a gender.' });
  }
  const hours = usualHours(body.start, body.end);
  const db = database(c.env);
  const code_hash = await sha256Hex(code);
  const invite = await db.employee_invites.findOne({ code_hash, expires_at: { $gt: nowSeconds() } });
  if (!invite?.site_id || !invite._id.startsWith('branch:') || !(await db.sites.findOne({ _id: invite.site_id }))) throw invalidInvite();
  const { hash, salt } = await hashPassword(password);
  const id = await db.nextId('users');
  const user = newUser({
    _id: id, username, email: username + '@no-email.invalid', role: 'staff', site_id: invite.site_id,
    password_hash: hash, salt, name, birth_year: new Date().getUTCFullYear() - age, gender, usual_hours: hours,
  });
  const { session, token } = await createSession(c, id);
  try {
    await db.batch([
      db.employee_invites.deleteOne({ _id: invite._id, code_hash, site_id: invite.site_id, expires_at: { $gt: nowSeconds() } }).require(),
      db.users.insertOne(user),
      session,
      audit(db, null, { actorName: name, action: 'user.create', entity: 'user', entityId: id,
        summary: name + ' joined using a branch invite', after: { username, siteId: invite.site_id } }),
    ]);
  } catch (err) {
    if (err instanceof BatchAborted) throw invalidInvite();
    if (isDuplicate(err)) throw new HTTPException(409, { message: 'That username is taken. Choose another or sign in.' });
    throw err;
  }
  c.header('Cache-Control', 'no-store');
  return c.json({ token, user: sessionUser({ ...user, _id: id, id, username, usual_hours: hours }) }, 201);
});
