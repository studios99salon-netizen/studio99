// Employee sign-in codes. The owner gives each employee a five-digit code, so staff never need a username or password.
// A code works once, for one person on one phone: its first use signs them in (and creates their profile if they are
// new), and after that it is refused for everyone. They stay signed in while they keep using the app (auth.ts); a new
// phone or a sign-out needs a new code from the owner. Admins keep a password: a code never opens an admin account.
//
// The owner's list (GET /api/admin/codes) shows who used each code, on which device and today's attendance.
//
// Five digits can be guessed, so wrong codes are limited per network and across the whole salon, every failure is
// logged, and replacing a code signs its old devices out. Clock-in still needs the person's own face and location.
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { CODE_LENGTH } from '../src/employee-codes';
import { AGE_RANGE, GENDERS } from '../src/employee-details';
import { requireCap } from './access';
import { closedMessage, getControl, latestAndroid } from './app-state';
import { idParam, presentRecord, withSiteNames, type AttendanceRow } from './attendance';
import { audit } from './audit';
import { createSession, presentSession, publicId, requireAuth, sessionUser, whereFrom } from './auth';
import { addDays } from './calendar';
import { sha256Hex } from './crypto';
import { byId, database, newUser, nowSeconds, type CodeDoc, type UserDoc } from './db';
import { BatchAborted, isDuplicate } from './mongo';
import { clientIp, jsonBody, positiveId, sensitiveRateLimit, text } from './protect';
import { shiftDate } from './rules';
import { getPolicy } from './settings';
import type { AppEnv } from './types';
import { deliverRegistration } from './onboarding-record';
import { isTest, testCodeRow } from './test-code';
import { usualHours } from './usual-hours';

// Kept low because there are only 90,000 codes: at 100 wrong tries a day, guessing one takes weeks and shows in Activity.
const WINDOW_S = 15 * 60;
const DAY_S = 86_400;
const MAX_PER_NETWORK = 5;
const MAX_PER_NETWORK_DAY = 20;
const MAX_ACROSS_SALON_DAY = 100;
const SALON_KEY = 'code:all';

const USED = 'This code has already been used. Each code works once, so ask the owner for a new one.';
const usedCode = () => new HTTPException(409, { message: USED });
const wrongCode = () => new HTTPException(401, { message: 'That code doesn’t work. Check it, or ask the owner for a new one.' });

/** Groups wrong tries by network without keeping the address. An IPv6 network is its first 64 bits. */
async function networkKey(c: Context<AppEnv>) {
  const ip = clientIp(c);
  return `code:${(await sha256Hex(ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip)).slice(0, 16)}`;
}

/** The code's record, or a refusal that counts towards the limits. */
async function checkCode(c: Context<AppEnv>, typed: unknown): Promise<CodeDoc> {
  if (c.req.header('Authorization')) throw new HTTPException(400, { message: 'Sign out before using a code.' });
  const code = typeof typed === 'string' ? typed.replace(/\s/g, '') : '';
  if (!/^\d+$/.test(code) || code.length !== CODE_LENGTH) throw new HTTPException(400, { message: `Enter your ${CODE_LENGTH}-digit code` });
  // Only the right test code gets this far on the test database (index.ts).
  if (isTest(c.env)) return testCodeRow(c.env, code);
  const control = await getControl(c.env);
  if (control.mode !== 'open') throw new HTTPException(503, { message: closedMessage(control) });
  const db = database(c.env);
  const network = await networkKey(c);
  const now = nowSeconds();
  const [mine, mineToday, all, found] = await db.batch([
    db.login_failures.count({ email: network, at: { $gt: now - WINDOW_S } }),
    db.login_failures.count({ email: network, at: { $gt: now - DAY_S } }),
    db.login_failures.count({ email: SALON_KEY, at: { $gt: now - DAY_S } }),
    db.employee_codes.findOne({ code }),
  ]);
  if (mine >= MAX_PER_NETWORK) throw new HTTPException(429, { message: 'Too many wrong codes. Try again in 15 minutes.' });
  if (mineToday >= MAX_PER_NETWORK_DAY || all >= MAX_ACROSS_SALON_DAY) {
    throw new HTTPException(429, { message: 'Code sign-in is paused for today after too many wrong codes. Tell the owner.' });
  }
  if (found) return found;
  await db.batch([
    db.login_failures.insertOne({ email: network, at: now }),
    db.login_failures.insertOne({ email: SALON_KEY, at: now }),
    db.login_failures.deleteMany({ at: { $lt: now - DAY_S } }),
    // What was typed is not kept: it may be one digit away from someone's real code.
    audit(db, null, { action: 'auth.failed', entity: 'auth', actorName: 'Unknown', summary: `Wrong employee code entered${whereFrom(c)}` }),
  ]);
  throw wrongCode();
}

export const signup = new Hono<AppEnv>();

/** Signs in with a code. A code nobody has used yet answers `setup`, and the app asks for their profile. */
signup.post('/code', sensitiveRateLimit('login'), async (c) => {
  const row = await checkCode(c, (await jsonBody(c)).code);
  const db = database(c.env);
  c.header('Cache-Control', 'no-store');
  if (row.user_id === null) {
    const site = row.site_id === null ? null : await db.sites.findOne({ _id: row.site_id });
    return c.json({ setup: true, name: row.label, branch: site?.name ?? null });
  }
  const user = await db.users.findOne({ _id: row.user_id });
  if (!user?.active || user.role === 'admin') throw wrongCode();
  if (row.sign_ins > 0) {
    await audit(db, null, { action: 'code.reused', entity: 'user', entityId: user.id, actorName: 'Unknown', summary: `${user.name}’s used code was typed again and refused${whereFrom(c)}` });
    throw usedCode();
  }
  const now = nowSeconds();
  const { session, token, tokenHash } = await createSession(c, user.id);
  await db.batch([
    // Still the same code and still unused: of two phones typing it at once, only one gets in.
    db.employee_codes.updateOne({ _id: row._id, code: row.code, sign_ins: 0 }, { $set: { first_used_at: now, last_used_at: now, sign_ins: 1 } }).require(),
    db.sessions.deleteMany({ user_id: user.id }),
    session,
    audit(db, sessionUser(user), {
      action: 'auth.login', entity: 'auth', entityId: user.id, summary: `${user.name} signed in with their code${whereFrom(c)}`, after: { session: publicId(tokenHash) },
    }),
  ]).catch((err) => { throw err instanceof BatchAborted ? usedCode() : err; });
  return c.json({ token, user: sessionUser(user) });
});

/** First use of a code: creates the employee's profile and signs them in. */
signup.post('/register', sensitiveRateLimit('login'), async (c) => {
  const body = await jsonBody(c);
  const row = await checkCode(c, body.code);
  if (row.user_id !== null) throw usedCode();
  const name = text(body.name, 'Name', { max: 100 });
  const { age } = body;
  const gender = GENDERS.find((g) => g.value === body.gender)?.value;
  if (!gender || typeof age !== 'number' || !Number.isInteger(age) || age < AGE_RANGE.min || age > AGE_RANGE.max) {
    throw new HTTPException(400, { message: 'Enter your age and choose a gender.' });
  }
  const hours = usualHours(body.start, body.end);
  const db = database(c.env);
  const id = await db.nextId('users');
  const now = nowSeconds();
  // No password: an empty hash never matches one. The address only keeps the unique email index satisfied.
  const user = newUser({
    _id: id, email: `code-${id}@no-email.invalid`, role: 'staff', site_id: row.site_id, password_hash: '', salt: '',
    name, created_at: now, birth_year: new Date(now * 1000).getUTCFullYear() - age, gender, usual_hours: hours,
    onboarding_pending: true,
  });
  const { session, token, tokenHash } = await createSession(c, id);
  await db.batch([
    // The test code is never used up.
    ...(isTest(c.env) ? [] : [db.employee_codes.updateOne({ _id: row._id, code: row.code, user_id: null }, { $set: { user_id: id, first_used_at: now, last_used_at: now, sign_ins: 1 } }).require()]),
    db.users.insertOne(user),
    session,
    audit(db, null, {
      actorName: name, action: 'user.create', entity: 'user', entityId: id, summary: `${name} set up their profile with an employee code${whereFrom(c)}`,
      after: { name, siteId: row.site_id, session: publicId(tokenHash) },
    }),
  ]).catch((err) => { throw err instanceof BatchAborted ? usedCode() : err; });
  const registered = { ...user, _id: id, id } as UserDoc;
  await deliverRegistration(c.env, registered);
  c.header('Cache-Control', 'no-store');
  return c.json({ token, user: sessionUser(registered) }, 201);
});

/**
 * Until 25 December 2026 a code signed in everyone who typed it. Signs out all but the first phone on each used code.
 * Runs when the Worker starts (index.ts) and every night (observe.ts); once nobody shares a code it finds nothing.
 */
export async function signOutSharers(env: Env): Promise<number> {
  const db = database(env);
  const used = (await db.employee_codes.find({ sign_ins: { $gt: 0 } })).map((x) => x.user_id).filter((x): x is number => x !== null);
  if (!used.length) return 0;
  const sessions = await db.sessions.find({ user_id: { $in: used }, expires_at: { $gt: nowSeconds() } });
  const extra = new Map<number, string[]>();
  const kept = new Set<number>();
  for (const s of sessions.sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0))) {
    if (kept.has(s.user_id)) extra.set(s.user_id, [...extra.get(s.user_id) ?? [], s._id]);
    else kept.add(s.user_id);
  }
  if (!extra.size) return 0;
  const people = await byId(db.users, [...extra.keys()]);
  const ids = [...extra.values()].flat();
  await db.batch([
    db.sessions.deleteMany({ _id: { $in: ids } }),
    ...[...extra].map(([id, list]) => audit(db, null, {
      action: 'code.shared', entity: 'user', entityId: id,
      summary: `Signed out ${list.length} other ${list.length === 1 ? 'device' : 'devices'} sharing ${people.get(id)?.name ?? 'an employee'}’s code`,
    })),
  ]);
  return ids.length;
}

// ---- The owner's side ----
export const codesAdmin = new Hono<AppEnv>();
codesAdmin.use('*', requireAuth);

const newCode = () => {
  const range = 9 * 10 ** (CODE_LENGTH - 1);
  const sample = new Uint32Array(1);
  // Redrawn past the last full multiple, so every code is equally likely.
  do { crypto.getRandomValues(sample); } while (sample[0] >= 2 ** 32 - (2 ** 32 % range));
  return String(10 ** (CODE_LENGTH - 1) + (sample[0] % range));
};

/** Tries fresh codes until one is not taken. */
async function withFreeCode<T>(save: (code: string) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await save(newCode()); } catch (err) { if (!isDuplicate(err) || i >= 9) throw err; }
  }
}

codesAdmin.get('/codes', requireCap('users.manage'), async (c) => {
  const db = database(c.env);
  const policy = await getPolicy(c.env);
  const now = nowSeconds();
  const today = shiftDate(new Date(), policy.rules, policy.timezone);
  const [allCodes, users, sites] = await db.batch([
    db.employee_codes.find({}, { sort: { created_at: -1 } }),
    db.users.find({}, { sort: { name: 1 }, nocase: true }),
    db.sites.find({}),
  ]);
  // People whose access was removed are in People, not here. Codes from before removal deleted them can still exist.
  const left = new Set(users.filter((u) => !u.active).map((u) => u.id));
  const codes = allCodes.filter((x) => x.user_id === null || !left.has(x.user_id));
  const ids = codes.map((x) => x.user_id).filter((x): x is number => x !== null);
  const [sessions, days, latest, events, wrongToday] = await Promise.all([
    ids.length ? db.sessions.find({ user_id: { $in: ids }, expires_at: { $gt: now } }) : [],
    ids.length ? db.attendance.find({ user_id: { $in: ids }, date: { $gte: addDays(today, -13) } }, { sort: { date: -1 } }) : [],
    latestAndroid(c.env),
    // Sign-ins by code, new profiles, changes to codes and wrong codes, newest first.
    db.audit_log.find({ $or: [
      { action: { $in: ['auth.login', 'auth.logout'] }, actor_id: { $in: ids } },
      { action: 'user.create', entity_id: { $in: ids } },
      { action: { $in: ['code.create', 'code.replace', 'code.delete', 'code.resume', 'code.reused', 'code.shared'] } },
      { action: 'auth.failed', actor_name: 'Unknown' },
    ] }, { sort: { at: -1, _id: -1 }, limit: 40 }),
    db.login_failures.count({ email: SALON_KEY, at: { $gt: now - DAY_S } }),
  ]);
  const deviceOf = new Map(sessions.map((s) => [publicId(s._id), s.device ?? null]));
  const sessionOf = (json: string | null) => (json ? (JSON.parse(json) as { session?: string }).session ?? '' : '');
  const records = await withSiteNames(db, days as AttendanceRow[]);
  const people = new Map(users.map((u) => [u.id, u]));
  const branches = new Map(sites.map((s) => [s.id, s.name]));
  c.header('Cache-Control', 'no-store');
  return c.json({
    today, timezone: policy.timezone, latest,
    wrongCodes: { today: wrongToday, limit: MAX_ACROSS_SALON_DAY },
    activity: events.map((e) => ({
      id: e.id, at: e.at * 1000, kind: e.action === 'auth.failed' || e.action === 'code.reused' ? 'wrong' : e.action === 'user.create' ? 'joined' : e.action.startsWith('code.') ? 'code' : 'sign-in',
      summary: e.summary, device: deviceOf.get(sessionOf(e.after_json)) ?? null,
    })),
    codes: codes.map((x) => {
      const person = x.user_id === null ? null : people.get(x.user_id) ?? null;
      const siteId = person ? person.site_id : x.site_id;
      return {
        id: x._id, code: x.code, label: x.label, branch: siteId === null ? null : branches.get(siteId) ?? null,
        createdAt: x.created_at * 1000, firstUsedAt: x.first_used_at ? x.first_used_at * 1000 : null,
        lastUsedAt: x.last_used_at ? x.last_used_at * 1000 : null, signIns: x.sign_ins,
        person: person && { id: person.id, name: person.name, phone: person.phone ?? '', active: !!person.active, admin: person.role === 'admin' },
        attendance: records.filter((r) => r.user_id === x.user_id).map((r) => presentRecord(r, policy, now)),
        devices: sessions.filter((s) => s.user_id === x.user_id).map((s) => presentSession(s, ''))
          .sort((a, b) => (b.lastSeenAt ?? b.signedInAt) - (a.lastSeenAt ?? a.signedInAt)),
        // Kept after they sign out, when the device itself is no longer listed.
        lastDevice: x.last_device ?? null,
      };
    }),
    withoutCode: users.filter((u) => u.active && u.role === 'staff' && !ids.includes(u.id)).map((u) => ({ id: u.id, name: u.name })),
  });
});

/** A code for someone new (`siteId`, and optionally their name) or for an employee who is already on the team (`userId`). */
codesAdmin.post('/codes', requireCap('users.manage'), async (c) => {
  const body = await jsonBody(c);
  const db = database(c.env);
  const me = c.get('user');
  let userId: number | null = null;
  let siteId: number | null;
  let label = '';
  if (body.userId !== undefined && body.userId !== null) {
    userId = positiveId(body.userId);
    const person = userId && await db.users.findOne({ _id: userId, active: true });
    if (!person) throw new HTTPException(400, { message: 'Choose someone from the list.' });
    if (person.role === 'admin') throw new HTTPException(400, { message: 'Admins sign in with their password.' });
    if (await db.employee_codes.findOne({ user_id: userId })) throw new HTTPException(409, { message: `${person.name} already has a code. Replace it instead.` });
    siteId = person.site_id;
    label = person.name;
  } else {
    siteId = positiveId(body.siteId);
    if (!siteId || !(await db.sites.findOne({ _id: siteId }))) throw new HTTPException(400, { message: 'Choose an existing branch.' });
    if (body.name) label = text(body.name, 'Name', { max: 100 });
  }
  const id = await db.nextId('employee_codes');
  const code = await withFreeCode(async (fresh) => {
    await db.batch([
      db.employee_codes.insertOne({
        _id: id, code: fresh, label, site_id: siteId, user_id: userId, created_at: nowSeconds(), created_by: me.id,
        first_used_at: null, last_used_at: null, sign_ins: 0, last_device: null,
      }),
      audit(db, me, { action: 'code.create', entity: userId ? 'user' : 'site', entityId: userId ?? siteId, summary: `Created an employee code${label ? ` for ${label}` : ''}` }),
    ]);
    return fresh;
  });
  c.header('Cache-Control', 'no-store');
  return c.json({ id, code }, 201);
});

/** Lets code sign-in work again after too many wrong codes, once the owner has looked at them. */
codesAdmin.post('/codes/resume', requireCap('users.manage'), async (c) => {
  const db = database(c.env);
  await db.batch([
    db.login_failures.deleteMany({ email: { $regex: '^code:' } }),
    audit(db, c.get('user'), { action: 'code.resume', entity: 'settings', summary: 'Cleared the wrong-code count and allowed code sign-in again' }),
  ]);
  return c.json({ ok: true });
});

/** A new code for the same person. The old one stops working and every device it signed in is signed out. */
codesAdmin.post('/codes/:id/replace', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const db = database(c.env);
  const row = await db.employee_codes.findOne({ _id: id });
  if (!row) throw new HTTPException(404, { message: 'That code was removed.' });
  const person = row.user_id === null ? null : (await byId(db.users, [row.user_id])).get(row.user_id);
  if (person && !person.active) throw new HTTPException(409, { message: `${person.name}’s access was removed. Restore it in People first.` });
  const code = await withFreeCode(async (fresh) => {
    await db.batch([
      db.employee_codes.updateOne({ _id: id }, { $set: { code: fresh, first_used_at: null, last_used_at: null, sign_ins: 0 } }).require(),
      ...(row.user_id === null ? [] : [db.sessions.deleteMany({ user_id: row.user_id })]),
      audit(db, c.get('user'), {
        action: 'code.replace', entity: 'user', entityId: row.user_id,
        summary: `Replaced ${person ? `${person.name}’s` : 'an unused'} employee code${person ? ' and signed them out everywhere' : ''}`,
      }),
    ]);
    return fresh;
  });
  c.header('Cache-Control', 'no-store');
  return c.json({ id, code });
});

/** Removes a code nobody has used. Someone who has joined keeps their record: replace their code or remove their access. */
codesAdmin.delete('/codes/:id', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const db = database(c.env);
  try {
    await db.batch([
      db.employee_codes.deleteOne({ _id: id, user_id: null }).require(),
      audit(db, c.get('user'), { action: 'code.delete', entity: 'settings', summary: 'Removed an unused employee code' }),
    ]);
  } catch (err) {
    if (err instanceof BatchAborted) throw new HTTPException(409, { message: 'Someone is using this code. Replace it, or remove their access.' });
    throw err;
  }
  return c.json({ ok: true });
});
