import { scheduleShift, enqueueShift, shiftEvent } from './shift-archive';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { forUsers, oversees, requireCap, teamFilter, teamUserIds } from './access';
import { attendancePhoto, idParam, isJpeg, MAX_PHOTO_BYTES, photoResponse, presentRecord, withSiteNames, type AttendanceRow } from './attendance';
import { audit, presentAudit } from './audit';
import { requireAuth } from './auth';
import { hashPassword } from './crypto';
import { DEMO_DATABASE } from './demo';
import { activeFaceModel } from './face-scan';
import { basicFaceCheck, isEmbedding, unavailable, verifyFace } from './face-verifier';
import { dateInTimezone, isValidDate, isValidTimezone } from './geo';
import { parseDetails } from './employee-details';
import { healthReport } from './observe';
import { createForward, isCompanyAddress, mailboxState, mailDomain, mailInfo } from './mail';
import { csvCell, jsonBody, positiveId, text } from './protect';
import { wholeNumber } from './compensation';
import { evaluateDay, shiftDate, validateRules, zonedEpoch } from './rules';
import { attendanceCounts, forgetPolicy, getPolicy, rulesFor } from './settings';
import { validatePayRules } from '../src/pay-rules';
import { addDays, closedReason, dayBounds, validateCalendar, withPeriod } from './calendar';
import { byId, database, newUser, nowSeconds, presentConsent, type Database, type FaceDoc, type UserDoc } from './db';
import { BatchAborted, isDuplicate, type Doc, type Op } from './mongo';
import type { AppEnv, Role } from './types';
import { JOB_TITLES, type EmployeeDetails } from '../src/employee-details';
import { LOCAL_PART_RE, MAX_BULK_LOGINS, MAX_LOCAL_PART, RESERVED_LOCAL_PARTS, freeLocalPart, localPartFor, type BulkLoginInput, type BulkLoginResult } from '../src/company-email';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A short sign-in name such as "owner": 3 to 32 lowercase letters, digits, dots, dashes or underscores. */
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;


/** People with their face-scan status (what the old LEFT JOIN attendance_faces did). */
async function withFaces(db: Database, users: UserDoc[]) {
  const faces = await byId(db.attendance_faces, users.map((u) => u.id));
  return users.map((u) => ({ user: u, face: faces.get(u.id) ?? null }));
}

/** A reference only counts when it was made by the engine this install checks faces with. */
const presentUser = (env: Env) => ({ user: u, face }: { user: UserDoc; face: FaceDoc | null }) => {
  const faceEnrolled = face?.model === activeFaceModel(env);
  return {
    id: u.id, email: u.email, username: u.username ?? null, name: u.name, role: u.role, active: !!u.active, createdAt: u.created_at * 1000,
    siteId: u.site_id, managedSiteIds: u.managed_site_ids ?? [], faceEnrolled,
    facePhoto: faceEnrolled && !!face?.photo_key, hasPassword: !!u.password_hash, phone: u.phone ?? '', dateOfBirth: u.date_of_birth ?? null, jobTitle: u.job_title ?? '',
    // So managers know who said no to face check or location and needs attendance added by hand.
    consent: presentConsent(u.consent),
    mailbox: mailboxState(env, u),
  };
};

async function loadUser(db: Database, id: number) {
  const user = await db.users.findOne({ _id: id });
  return user ? (await withFaces(db, [user]))[0] : null;
}

/** A username to save, or null to clear it ('' or null). */
function username(value: unknown): string | null {
  if (value === null || value === '') return null;
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (name === '') return null;
  if (!USERNAME_RE.test(name)) bad('A username is 3 to 32 letters, numbers, dots, dashes or underscores');
  return name;
}

function bad(message: string): never {
  throw new HTTPException(400, { message });
}


function password(value: unknown): string {
  const p = String(value ?? '');
  if (p.length < MIN_PASSWORD) bad(`Password must be at least ${MIN_PASSWORD} characters`);
  if (p.length > MAX_PASSWORD) bad(`Password must be ${MAX_PASSWORD} characters or fewer`);
  return p;
}

async function validSiteIds(db: Database, ids: unknown): Promise<number[]> {
  if (!Array.isArray(ids)) bad('Choose branches from the list');
  const parsed = ids.map(positiveId);
  if (parsed.some((n) => n === null)) bad('Choose branches from the list');
  const unique = [...new Set(parsed as number[])];
  if (unique.length > 50) bad('Choose branches from the list');
  if (!unique.length) return [];
  const found = await db.sites.count({ _id: { $in: unique } });
  if (found !== unique.length) bad('One of those branches no longer exists');
  return unique;
}

export const admin = new Hono<AppEnv>();
admin.use('*', requireAuth);

// ---- People ----
admin.get('/users', requireCap('team.view'), async (c) => {
  const db = database(c.env);
  const users = await db.users.find(teamFilter(c.get('user')), { sort: { active: -1, name: 1 }, nocase: true });
  // Sign-in activity: when each person last used the app, and on how many devices they are signed in.
  const sessions = users.length ? await db.sessions.find({ user_id: { $in: users.map((u) => u.id) }, expires_at: { $gt: nowSeconds() } }) : [];
  const activity = new Map<number, { devices: number; lastActiveAt: number | null }>();
  for (const s of sessions) {
    const a = activity.get(s.user_id) ?? { devices: 0, lastActiveAt: null };
    const seen = s.last_seen_at ?? s.created_at ?? null;
    a.devices += 1;
    if (seen !== null && (a.lastActiveAt === null || seen * 1000 > a.lastActiveAt)) a.lastActiveAt = seen * 1000;
    activity.set(s.user_id, a);
  }
  return c.json({ users: (await withFaces(db, users)).map(presentUser(c.env)).map((u) => ({ ...u, ...(activity.get(u.id) ?? { devices: 0, lastActiveAt: null }) })) });
});

/** Signs someone out on every device without changing their password, e.g. after a lost phone. */
admin.delete('/users/:id/sessions', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const db = database(c.env);
  const person = await db.users.findOne({ _id: id });
  if (!person) throw new HTTPException(404, { message: 'User not found' });
  await db.batch([
    db.sessions.deleteMany({ user_id: id }),
    audit(db, c.get('user'), { action: 'user.signout', entity: 'user', entityId: id, summary: `Signed ${person.name} out on every device` }),
  ]);
  return c.json({ ok: true });
});

admin.put('/users/:id/face', requireCap('users.manage'), async (c) => {
  if (basicFaceCheck(c.env)) throw new HTTPException(409, { message: 'Employees scan their own face in Attendance. You can reset a scan here.' });
  const id = idParam(c.req.param('id'));
  const db = database(c.env);
  const person = await db.users.findOne({ _id: id, active: true });
  if (!person) throw new HTTPException(404, { message: 'Active account not found' });
  if (person.consent?.face === false) throw new HTTPException(409, { message: `${person.name} has turned off face check in their Privacy settings. Add their attendance by hand instead.` });
  const form = await c.req.formData().catch(() => null);
  const photo = form?.get('photo');
  if (!(photo instanceof File)) bad('Choose a JPEG reference photo.');
  if (photo.size > MAX_PHOTO_BYTES) throw new HTTPException(413, { message: 'Choose a JPEG under 2 MB.' });
  if (!isJpeg(new Uint8Array(await photo.arrayBuffer()))) bad('Choose a JPEG reference photo.');
  const request = new FormData();
  request.set('photo', photo, 'reference.jpg');
  const result = await verifyFace(c.env, '/enroll', request) as { embedding?: unknown } | null;
  if (!isEmbedding(result?.embedding)) throw unavailable();
  await db.batch([
    db.attendance_faces.replaceOne({ _id: id }, {
      user_id: id, version: crypto.randomUUID(), embedding: JSON.stringify(result.embedding), model: 'sface', photo_key: null, enrolled_at: nowSeconds(),
    }, { upsert: true }),
    db.attendance_liveness.deleteOne({ _id: id }),
    audit(db, c.get('user'), { action: 'face.enroll', entity: 'user', entityId: id, summary: `Set face verification for ${person.name}` }),
  ]);
  return c.json({ faceEnrolled: true });
});

/** The front-facing photo from an employee's own face scan, so an admin can check who enrolled. */
admin.get('/users/:id/face/photo', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const row = await database(c.env).attendance_faces.findOne({ _id: id });
  if (!row?.photo_key) throw new HTTPException(404, { message: 'No face scan photo' });
  return photoResponse(c.env, row.photo_key);
});

admin.delete('/users/:id/face', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const db = database(c.env);
  const found = await loadUser(db, id);
  if (!found) throw new HTTPException(404, { message: 'User not found' });
  const person = { name: found.user.name, photo_key: found.face?.photo_key ?? null };
  await db.batch([
    db.attendance_faces.deleteOne({ _id: id }),
    db.attendance_liveness.deleteOne({ _id: id }),
    audit(db, c.get('user'), { action: 'face.remove', entity: 'user', entityId: id, summary: `Reset ${person.name}’s face scan` }),
  ]);
  if (person.photo_key) c.executionCtx.waitUntil(c.env.PHOTOS.delete(person.photo_key).catch(() => {}));
  return c.json({ faceEnrolled: false });
});

/**
 * Every account keeps an email (it is unique, and staff may sign in with it), but people are known by their username.
 * When the owner gives none, the account gets a company address made from the username (forwarded like any other,
 * see worker/mail.ts), or an address that can never receive mail when no company domain is set up.
 */
async function standInEmail(db: Database, env: Env, login: string): Promise<string> {
  const domain = mailDomain(env);
  if (!domain) return `${login}@no-email.invalid`;
  const taken = new Set<string>();
  for (;;) {
    const local = freeLocalPart(localPartFor(login), taken);
    if (!(await db.users.findOne({ email: `${local}@${domain}` }))) return `${local}@${domain}`;
    taken.add(local);
  }
}

admin.post('/users', requireCap('users.manage'), async (c) => {
  const b = await jsonBody<{ email?: string | null; username?: string | null; name: string; password: string; role: Role; siteId: number | null } & Partial<Record<keyof EmployeeDetails, unknown>>>(c);
  const login = b.username === undefined ? null : username(b.username);
  const typedEmail = typeof b.email === 'string' && b.email.trim() !== '';
  if (!typedEmail && !login) bad('Enter a username');
  const name = text(b.name, 'Name', { max: 100 });
  const pw = password(b.password);
  const role: Role = b.role === 'admin' ? 'admin' : 'staff';
  const db = database(c.env);
  let email: string;
  if (typedEmail) {
    email = text(b.email, 'Email', { max: 254 }).toLowerCase();
    if (!EMAIL_RE.test(email)) bad('Enter a valid email');
  } else {
    email = await standInEmail(db, c.env, login!);
  }
  const details = parseDetails(b);
  const siteId = b.siteId === undefined || b.siteId === null ? null : (await validSiteIds(db, [b.siteId]))[0];
  const { hash, salt } = await hashPassword(pw);
  const id = await db.nextId('users');
  try {
    await db.batch([
      db.users.insertOne({ ...newUser({ _id: id, email, name, password_hash: hash, salt, role, site_id: siteId, ...details.set }), username: login }),
      audit(db, c.get('user'), {
        action: 'user.create', entity: 'user', entityId: id,
        summary: `Created ${role === 'admin' ? 'admin' : 'staff'} account for ${name} (${login ?? email})`, after: { email, username: login, name, role, siteId, ...details.after },
      }),
    ]);
  } catch (err) {
    if (isDuplicate(err)) throw new HTTPException(409, { message: login ? 'That email or username is already in use' : 'A user with this email already exists' });
    throw err;
  }
  return c.json({ user: presentUser(c.env)((await loadUser(db, id))!) }, 201);
});

/** Roles the owner has typed that are not in the built-in list, so the role picker offers them for everyone. */
admin.get('/job-titles', requireCap('users.manage'), async (c) => {
  const used = await database(c.env).users.distinct<string>('job_title', { job_title: { $type: 'string', $ne: '' } });
  const known = new Set(JOB_TITLES.map((t) => t.toLowerCase()));
  const byKey = new Map(used.map((t) => t.trim()).filter((t) => t && !known.has(t.toLowerCase())).map((t) => [t.toLowerCase(), t]));
  const custom = [...byKey.values()]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return c.json({ custom });
});

// ---- Company email addresses: many logins at once, each on the studio's domain (worker/mail.ts) ----
admin.get('/mail', requireCap('users.manage'), (c) => c.json(mailInfo(c.env)));

/**
 * Creates up to MAX_BULK_LOGINS staff logins in one go, all or none. Each person signs in with their company address
 * and the starting password the dashboard generated; mail to the address is forwarded once the logins are saved.
 * Each person may also bring a role, their own home branch and a salary for `month`, or this month (the staff file import).
 * Passwords arrive in the request and are never sent back, so they are not kept anywhere in readable form. A person
 * sent without one gets no password: they can't sign in until the owner sets one in People & access.
 */
admin.post('/users/bulk', requireCap('users.manage'), async (c) => {
  const domain = mailDomain(c.env);
  if (!domain) throw new HTTPException(409, { message: 'No company email domain is set up for this app.' });
  const b = await jsonBody<{ people: unknown; siteId: number | null; month: string }>(c);
  if (b.month !== undefined && (typeof b.month !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(b.month))) bad('Choose a valid month');
  if (!Array.isArray(b.people) || !b.people.length) bad('Add at least one person');
  if (b.people.length > MAX_BULK_LOGINS) bad(`Add up to ${MAX_BULK_LOGINS} people at a time`);
  const seen = new Set<string>();
  const people = b.people.map((p: Partial<BulkLoginInput> | null, i) => {
    const name = text(p?.name, `Name ${i + 1}`, { max: 100 });
    const local = typeof p?.local === 'string' ? p.local.trim().toLowerCase() : '';
    if (local.length > MAX_LOCAL_PART || !LOCAL_PART_RE.test(local)) bad(`Choose an address for ${name} using letters, digits and dots.`);
    if (RESERVED_LOCAL_PARTS.has(local)) bad(`${local}@${domain} is reserved. Choose another address for ${name}.`);
    if (seen.has(local)) bad(`${local}@${domain} is listed twice. Give each person their own address.`);
    seen.add(local);
    const details = parseDetails({ jobTitle: p?.jobTitle, phone: p?.phone, gender: p?.gender, birthYear: p?.birthYear, dateOfBirth: p?.dateOfBirth, joinedOn: p?.joinedOn });
    const salaryPaise = p?.salaryPaise === undefined || p.salaryPaise === null ? null : wholeNumber(p.salaryPaise, 0, 999_999_999, `${name}’s salary`);
    // undefined: the batch's branch; null: no branch.
    const ownSite = p?.siteId === undefined ? undefined : p.siteId === null ? null : positiveId(p.siteId) ?? bad(`Choose a branch from the list for ${name}`);
    // The address name doubles as their username when it fits the username rule (3 to 32 characters).
    // No password: the person can't sign in until the owner sets one in People & access.
    const pw = p?.password === undefined || p.password === null || p.password === '' ? null : password(p.password);
    return { name, email: `${local}@${domain}`, username: USERNAME_RE.test(local) ? local : null, password: pw, details, salaryPaise, ownSite };
  });
  const db = database(c.env);
  const siteId = b.siteId === undefined || b.siteId === null ? null : (await validSiteIds(db, [b.siteId]))[0];
  await validSiteIds(db, people.flatMap((p) => (p.ownSite ? [p.ownSite] : [])));
  const month = b.month ?? dateInTimezone(new Date(), (await getPolicy(c.env)).timezone).slice(0, 7);
  const usernames = people.flatMap((p) => (p.username ? [p.username] : []));
  const inUse = await db.users.findOne({ $or: [{ email: { $in: people.map((p) => p.email) } }, { username: { $in: usernames } }] });
  if (inUse) {
    const clash = people.find((p) => p.email === inUse.email || (p.username && p.username === inUse.username))!;
    throw new HTTPException(409, { message: `${clash.username ?? clash.email} is already used by ${inUse.name}. Choose another address.` });
  }

  const rows: (typeof people[number] & { id: number; site: number | null; hash: string; salt: string })[] = [];
  for (const p of people) rows.push({ ...p, id: await db.nextId('users'), site: p.ownSite === undefined ? siteId : p.ownSite, ...(p.password ? await hashPassword(p.password) : { hash: '', salt: '' }) });
  try {
    await db.batch([
      ...rows.map((r) => db.users.insertOne({ ...newUser({ _id: r.id, email: r.email, name: r.name, password_hash: r.hash, salt: r.salt, role: 'staff', site_id: r.site, ...r.details.set }), username: r.username })),
      ...rows.flatMap((r) => (r.salaryPaise === null ? [] : [db.employee_pay.insertOne({
        _id: `${r.id}:${month}`, user_id: r.id, month, salary_paise: r.salaryPaise, targets: [], deductions: [], paid_at: null, paid_method: null, paid_by: null,
      })])),
      ...rows.map((r) => audit(db, c.get('user'), {
        action: 'user.create', entity: 'user', entityId: r.id,
        summary: `Created staff account for ${r.name} (${r.username ?? r.email})${r.salaryPaise === null ? '' : ` with a ${month} salary`}`,
        after: { email: r.email, username: r.username, name: r.name, role: 'staff', siteId: r.site, ...r.details.after, ...(r.salaryPaise === null ? {} : { month, salaryPaise: r.salaryPaise }) },
      })),
    ]);
  } catch (err) {
    if (isDuplicate(err)) throw new HTTPException(409, { message: 'One of those addresses was just taken. Check the list and try again.' });
    throw err;
  }

  // The logins exist from here on; forwarding is added afterwards and each failure is reported, not fatal.
  const forwards = await Promise.all(rows.map((r) => createForward(c.env, r.email, r.name)));
  const made = rows.flatMap((r, i) => { const f = forwards[i]; return 'ruleId' in f ? [db.users.updateOne({ _id: r.id }, { $set: { mail_rule_id: f.ruleId } })] : []; });
  if (made.length) await db.batch(made);
  const users: BulkLoginResult[] = rows.map((r, i) => {
    const f = forwards[i];
    return { id: r.id, name: r.name, email: r.email, username: r.username, mailbox: 'ruleId' in f ? 'forwarding' : 'none', mailError: 'error' in f ? f.error : null };
  });
  return c.json({ users }, 201);
});

/** Adds mail forwarding for a company address that has none yet, e.g. when Cloudflare was unreachable at creation. */
admin.post('/users/:id/mailbox', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const db = database(c.env);
  const person = await db.users.findOne({ _id: id });
  if (!person) throw new HTTPException(404, { message: 'User not found' });
  if (!isCompanyAddress(c.env, person.email)) bad(`${person.email} is not a company address, so there is nothing to forward.`);
  if (person.mail_rule_id) return c.json({ mailbox: 'forwarding' });
  if (!mailInfo(c.env).forwarding) throw new HTTPException(409, { message: 'Mail forwarding is not connected yet.' });
  const forward = await createForward(c.env, person.email, person.name);
  if ('error' in forward) throw new HTTPException(502, { message: forward.error });
  await db.batch([
    db.users.updateOne({ _id: id }, { $set: { mail_rule_id: forward.ruleId } }),
    audit(db, c.get('user'), { action: 'user.mailbox', entity: 'user', entityId: id, summary: `Turned on mail forwarding for ${person.email}` }),
  ]);
  return c.json({ mailbox: 'forwarding' });
});

admin.patch('/users/:id', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const b = await jsonBody<{ name: string; username: string | null; role: Role; active: boolean; password: string; siteId: number | null; managedSiteIds: number[]; reason: string } & Partial<Record<keyof EmployeeDetails, unknown>>>(c);
  const db = database(c.env);
  const before = await loadUser(db, id);
  if (!before) throw new HTTPException(404, { message: 'User not found' });

  if (id === me.id && (b.active === false || b.role === 'staff')) bad('You cannot deactivate or demote your own account');
  const set: Doc = {};
  const extra: Op<unknown>[] = [];
  const changes: string[] = [];
  const after: Record<string, unknown> = {};
  if (b.name !== undefined) {
    const name = text(b.name, 'Name', { max: 100 });
    set.name = name;
    changes.push(`renamed to ${name}`); after.name = name;
  }
  if (b.username !== undefined) {
    const login = username(b.username);
    set.username = login;
    changes.push(login ? `username set to ${login}` : 'username removed'); after.username = login;
  }
  if (b.role !== undefined) {
    if (b.role !== 'admin' && b.role !== 'staff') bad('Invalid role');
    if (b.role === 'admin' && !before.user.password_hash && b.password === undefined) bad('Set a password for them first. Admins sign in with a password, not a code.');
    set.role = b.role;
    changes.push(b.role === 'admin' ? 'made an admin' : 'made staff'); after.role = b.role;
  }
  if (b.active !== undefined) {
    set.active = !!b.active;
    // Remembered so past days still list them as on the team until the day they left.
    if (!b.active && before.user.active) set.deactivated_at = nowSeconds();
    if (b.active) set.deactivated_at = null;
    if (!b.active) extra.push(db.sessions.deleteMany({ user_id: id }));
    // Their sign-in code goes with their access, so an old code never lets anyone back in. Coming back needs a new one.
    if (!b.active || !before.user.active) extra.push(db.employee_codes.deleteMany({ user_id: id }));
    changes.push(b.active ? 'access restored' : 'access removed'); after.active = !!b.active;
  }
  if (b.password !== undefined) {
    const { hash, salt } = await hashPassword(password(b.password));
    set.password_hash = hash; set.salt = salt;
    extra.push(db.sessions.deleteMany({ user_id: id })); // sign out everywhere after a reset
    changes.push('password reset');
  }
  if (b.siteId !== undefined) {
    const siteId = b.siteId === null ? null : (await validSiteIds(db, [b.siteId]))[0];
    set.site_id = siteId;
    changes.push('home branch changed'); after.siteId = siteId;
  }
  if (b.managedSiteIds !== undefined) {
    const ids = await validSiteIds(db, b.managedSiteIds);
    set.managed_site_ids = ids;
    changes.push(ids.length ? `manages ${ids.length} branch${ids.length === 1 ? '' : 'es'}` : 'no longer a manager'); after.managedSiteIds = ids;
  }
  const details = parseDetails(b, before.user);
  if (details.changed.length) {
    Object.assign(set, details.set);
    Object.assign(after, details.after);
    changes.push(`updated ${details.changed.join(', ')}`);
  }
  if (changes.length) {
    try {
      await db.batch([
        db.users.updateOne({ _id: id }, { $set: set }),
        ...extra,
        audit(db, me, {
          action: 'user.update', entity: 'user', entityId: id, summary: `${before.user.name}: ${changes.join(', ')}`,
          before: presentUser(c.env)(before), after, reason: typeof b.reason === 'string' ? b.reason : null,
        }),
      ]);
    } catch (err) {
      if (isDuplicate(err) && set.username) throw new HTTPException(409, { message: 'That username is taken' });
      throw err;
    }
  }
  return c.json({ user: presentUser(c.env)((await loadUser(db, id))!) });
});

// ---- Sites (allowed check-in locations) ----
const presentSite = (s: { id: number; name: string; lat: number; lng: number; radius_m: number }) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng, radiusM: s.radius_m });
admin.get('/sites', requireCap('team.view'), async (c) => {
  const sites = await database(c.env).sites.find({}, { sort: { name: 1 } });
  return c.json({ sites: sites.map(presentSite) });
});

admin.post('/sites', requireCap('sites.manage'), async (c) => {
  const b = await jsonBody<{ name: string; lat: number; lng: number; radiusM: number }>(c);
  const name = text(b.name, 'Name', { max: 120 });
  const lat = Number(b.lat), lng = Number(b.lng), radius = Math.round(Number(b.radiusM ?? 150));
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) bad('Enter a valid latitude and longitude');
  if (!Number.isFinite(radius) || radius < 20 || radius > 5000) bad('Radius must be between 20 and 5000 metres');
  const db = database(c.env);
  const id = await db.nextId('sites');
  const site = presentSite({ id, name, lat, lng, radius_m: radius });
  await db.batch([
    db.sites.insertOne({ _id: id, name, lat, lng, radius_m: radius }),
    audit(db, c.get('user'), { action: 'site.create', entity: 'site', entityId: id, summary: `Added work location ${name} (${radius} m)`, after: site }),
  ]);
  return c.json({ site }, 201);
});

/** Renames a work location, so a branch can go by a short name (it appears beside every employee). */
admin.patch('/sites/:id', requireCap('sites.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const b = await jsonBody<{ name: string }>(c);
  const name = text(b.name, 'Name', { max: 120 });
  const db = database(c.env);
  const found = await db.sites.findOne({ _id: id });
  if (!found) throw new HTTPException(404, { message: 'Location not found' });
  await db.batch([
    db.sites.updateOne({ _id: id }, { $set: { name } }),
    audit(db, c.get('user'), { action: 'site.update', entity: 'site', entityId: id, summary: `Renamed work location ${found.name} to ${name}`, before: { name: found.name }, after: { name } }),
  ]);
  return c.json({ site: presentSite({ ...found, id, name }) });
});

admin.delete('/sites/:id', requireCap('sites.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const db = database(c.env);
  const found = await db.sites.findOne({ _id: id });
  if (!found) return c.json({ ok: true });
  const site = presentSite(found);
  // What the old foreign keys did: people, records and invites keep existing without the branch; managers lose it.
  await db.batch([
    db.sites.deleteOne({ _id: id }),
    db.users.updateMany({ site_id: id }, { $set: { site_id: null } }),
    db.users.updateMany({ managed_site_ids: id }, { $pull: { managed_site_ids: id } }),
    db.attendance.updateMany({ site_id: id }, { $set: { site_id: null } }),
    db.employee_invites.updateMany({ site_id: id }, { $set: { site_id: null } }),
    db.employee_codes.updateMany({ site_id: id }, { $set: { site_id: null } }),
    audit(db, c.get('user'), { action: 'site.delete', entity: 'site', entityId: id, summary: `Removed work location ${site.name}`, before: site }),
  ]);
  return c.json({ ok: true });
});

// ---- Settings: timezone and attendance rules ----
const presentSettings = (policy: Awaited<ReturnType<typeof getPolicy>>) => ({
  timezone: policy.timezone, rules: policy.rules, calendar: policy.calendar,
  attendanceStart: policy.attendanceStart, pay: policy.pay,
  // When each set of rules took effect, newest first, so the owner can see why an old day reads as it does.
  rulesHistory: [...policy.history].reverse(),
});
admin.get('/settings', requireCap('team.view'), async (c) => c.json(presentSettings(await getPolicy(c.env))));

admin.put('/settings', requireCap('settings.manage'), async (c) => {
  const b = await jsonBody<{ timezone: string; rules: Record<string, unknown>; effectiveFrom: string; calendar: unknown; attendanceStart: string | null; pay: unknown }>(c);
  const before = await getPolicy(c.env);
  const db = database(c.env);
  const stmts: Op<unknown>[] = [];
  const after: Record<string, unknown> = {};
  if (b.timezone !== undefined) {
    const tz = String(b.timezone).trim();
    if (!isValidTimezone(tz)) bad('Unknown timezone');
    stmts.push(db.settings.replaceOne({ _id: 'timezone' }, { value: tz }, { upsert: true }));
    after.timezone = tz;
  }
  if (b.rules !== undefined) {
    if (typeof b.rules !== 'object' || b.rules === null) bad('Invalid rules');
    let rules;
    try { rules = validateRules(b.rules, before.rules); } catch (e) { bad((e as Error).message); }
    // New rules apply from today (or an earlier day the owner names, to fix a mistake); days before keep the rules
    // they were worked under, so a past day's lateness and overtime never change behind anyone's back.
    const today = dateInTimezone(new Date(), before.timezone);
    const from = b.effectiveFrom === undefined || b.effectiveFrom === null || b.effectiveFrom === '' ? today : String(b.effectiveFrom);
    if (!isValidDate(from) || from > today) bad('Choose a start date for the new rules that is today or earlier');
    if (from < addDays(today, -400)) bad('New rules can go back at most about a year');
    stmts.push(db.settings.replaceOne({ _id: 'rules' }, { value: JSON.stringify(rules) }, { upsert: true }));
    stmts.push(db.settings.replaceOne({ _id: 'rules_history' }, { value: JSON.stringify(withPeriod(before.history, before.rules, from, rules)) }, { upsert: true }));
    after.rules = rules; after.effectiveFrom = from;
  }
  if (b.calendar !== undefined) {
    let calendar;
    try { calendar = validateCalendar(b.calendar); } catch (e) { bad((e as Error).message); }
    stmts.push(db.settings.replaceOne({ _id: 'calendar' }, { value: JSON.stringify(calendar) }, { upsert: true }));
    after.calendar = calendar;
  }
  if (b.attendanceStart !== undefined) {
    // null (or '') means attendance has not started: nobody is absent and pay ignores attendance until it does.
    const start = b.attendanceStart === null || b.attendanceStart === '' ? null : String(b.attendanceStart);
    const today = dateInTimezone(new Date(), before.timezone);
    if (start !== null && !isValidDate(start)) bad('Choose the day attendance starts');
    if (start !== null && (start < addDays(today, -400) || start > addDays(today, 365))) bad('Attendance can start at most a year before or after today');
    stmts.push(db.settings.replaceOne({ _id: 'attendance_start' }, { value: start ?? '' }, { upsert: true }));
    after.attendanceStart = start;
  }
  if (b.pay !== undefined) {
    let pay;
    try { pay = validatePayRules(b.pay, before.pay); } catch (e) { bad((e as Error).message); }
    stmts.push(db.settings.replaceOne({ _id: 'pay_rules' }, { value: JSON.stringify(pay) }, { upsert: true }));
    after.pay = pay;
  }
  if (!stmts.length) bad('Nothing to save');
  stmts.push(audit(db, c.get('user'), {
    action: 'settings.update', entity: 'settings',
    summary: [after.timezone && `Timezone set to ${after.timezone}`, after.rules && `Attendance rules updated from ${after.effectiveFrom}`, after.calendar && 'Days off and holidays updated',
      after.attendanceStart !== undefined && (after.attendanceStart ? `Attendance counts from ${after.attendanceStart}` : 'Attendance marked as not started'),
      after.pay && 'Pay and overtime rules updated'].filter(Boolean).join('; '),
    before: { timezone: before.timezone, rules: before.rules, calendar: before.calendar, attendanceStart: before.attendanceStart, pay: before.pay }, after,
  }));
  await db.batch(stmts);
  forgetPolicy();
  return c.json(presentSettings(await getPolicy(c.env)));
});

// ---- Attendance ----
/** Whether someone was on the team on `date`: their login existed by then, they had joined, and they had not left. */
function onTeam(u: UserDoc, date: string, dayEnd: number, timezone: string) {
  if (u.created_at >= dayEnd) return false;
  if (u.joined_on && u.joined_on > date) return false;
  if (!u.active) return !!u.deactivated_at && dateInTimezone(new Date(u.deactivated_at * 1000), timezone) > date;
  return true;
}

admin.get('/attendance', requireCap('team.view'), async (c) => {
  const policy = await getPolicy(c.env);
  const q = c.req.query('date');
  const date = isValidDate(q) ? q : dateInTimezone(new Date(), policy.timezone);
  const db = database(c.env);
  const team = await teamUserIds(db, c.get('user'));
  const [records, everyone, leave] = await db.batch([
    db.attendance.find({ date, ...forUsers(team) }, { sort: { checked_in_at: 1 } }),
    db.users.find({ ...forUsers(team, '_id') }, { sort: { name: 1 }, nocase: true }),
    // Approved leave or work-from-home covering this day, so those people are not counted as absent.
    db.requests.find({ status: 'approved', type: { $in: ['leave', 'remote'] }, start_date: { $lte: date }, end_date: { $gte: date }, ...forUsers(team) }),
  ]);
  // Who was on the team that day: their login existed and they had joined, and they had not yet left. Today this is
  // everyone active; on a past date it leaves out people who joined later and keeps people who have left since.
  const dayEnd = zonedEpoch(addDays(date, 1), '00:00', policy.timezone);
  const users = everyone.filter((u) => onTeam(u, date, dayEnd, policy.timezone));
  const people = await byId(db.users, records.map((r) => r.user_id));
  const rows = (await withSiteNames(db, records)).filter((r) => people.has(r.user_id))
    .map((r) => ({ ...r, user_name: people.get(r.user_id)!.name, user_email: people.get(r.user_id)!.email, user_username: people.get(r.user_id)!.username ?? null }));
  const now = Math.floor(Date.now() / 1000);
  const present = rows.map((r) => ({ user: { id: r.user_id, name: r.user_name, email: r.user_email, username: r.user_username }, record: presentRecord(r, policy, now) }));
  const presentIds = new Set(rows.map((r) => r.user_id));
  const away = new Map<number, 'leave' | 'remote'>();
  for (const r of leave) if (away.get(r.user_id) !== 'leave') away.set(r.user_id, r.type as 'leave' | 'remote'); // leave wins over remote
  const closed = closedReason(date, policy.calendar);
  // Before attendance starts nobody is absent or off: everyone not in has simply not started.
  const started = attendanceCounts(policy, date);
  // Owners have no scheduled punch. Keep any actual records in the attendance history.
  const notIn = users.filter((u) => u.role !== 'admin' && !presentIds.has(u.id)).map((u) => ({ id: u.id, name: u.name, email: u.email, username: u.username ?? null }));
  // On a weekly day off or a holiday nobody is absent: everyone not in is simply off.
  const absent = closed || !started ? [] : notIn.filter((u) => !away.has(u.id));
  const dayOff = closed && started ? notIn.filter((u) => !away.has(u.id)) : [];
  const notStarted = started ? [] : notIn.filter((u) => !away.has(u.id));
  const onLeave = notIn.filter((u) => away.has(u.id)).map((u) => ({ ...u, type: away.get(u.id)! }));
  return c.json({
    date, timezone: policy.timezone, rules: rulesFor(policy, date), closed, present, absent, onLeave, dayOff, notStarted, attendanceStart: policy.attendanceStart,
    summary: {
      present: present.length, absent: absent.length, onLeave: onLeave.length, dayOff: dayOff.length, notStarted: notStarted.length,
      late: present.filter((p) => p.record.status.late).length,
      missedCheckout: present.filter((p) => p.record.status.missedCheckout).length,
    },
  });
});

/**
 * The dashboard's charts: days worked per month for this year and last, the last two weeks day by day, and when
 * people arrived over the last four weeks (by weekday, against the shift start). Read-only and scoped to the team.
 */
admin.get('/trends', requireCap('team.view'), async (c) => {
  const policy = await getPolicy(c.env);
  const { rules, timezone } = policy;
  const today = dateInTimezone(new Date(), timezone);
  const year = Number(today.slice(0, 4));
  const db = database(c.env);
  const team = await teamUserIds(db, c.get('user'));
  const [records, users] = await db.batch([
    db.attendance.find({ date: { $gte: `${year - 1}-01-01`, $lte: today }, ...forUsers(team) },
      { projection: { date: 1, user_id: 1, checked_in_at: 1, checked_out_at: 1 } }),
    db.users.find({ active: true, ...forUsers(team, '_id') }, { projection: { _id: 1 } }),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const dayStart = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`) / 86_400_000;
  const todayN = dayStart(today);
  const months = new Map<string, { days: number; late: number; minutes: number; people: Set<number> }>();
  const daily = new Map<string, { present: number; late: number }>();
  // Four arrival bands × Mon..Sun: well early, on time, up to 30 minutes late, later than that.
  const heat = Array.from({ length: 4 }, () => Array<number>(7).fill(0));
  for (const r of records as AttendanceRow[]) {
    const dayRules = rulesFor(policy, r.date);
    const day = evaluateDay({ date: r.date, checkedIn: r.checked_in_at, checkedOut: r.checked_out_at }, dayRules, timezone, now);
    const m = months.get(r.date.slice(0, 7)) ?? { days: 0, late: 0, minutes: 0, people: new Set<number>() };
    m.days++; if (day.late) m.late++; m.minutes += day.workMinutes ?? 0; m.people.add(r.user_id);
    months.set(r.date.slice(0, 7), m);
    const ago = todayN - dayStart(r.date);
    if (ago < 14) {
      const d = daily.get(r.date) ?? { present: 0, late: 0 };
      d.present++; if (day.late) d.late++;
      daily.set(r.date, d);
    }
    if (ago < 28) {
      const early = zonedEpoch(r.date, dayRules.shiftStart, timezone) - r.checked_in_at >= 15 * 60;
      const band = !day.late ? (early ? 0 : 1) : day.lateMinutes <= 30 ? 2 : 3;
      heat[band][(new Date(`${r.date}T12:00:00Z`).getUTCDay() + 6) % 7]++;
    }
  }
  const monthList: { month: string; days: number; late: number; hours: number; people: number }[] = [];
  for (let y = year - 1; y <= year; y++) {
    for (let mo = 1; mo <= 12; mo++) {
      const key = `${y}-${String(mo).padStart(2, '0')}`;
      const m = months.get(key);
      monthList.push({ month: key, days: m?.days ?? 0, late: m?.late ?? 0, hours: Math.round((m?.minutes ?? 0) / 60), people: m?.people.size ?? 0 });
    }
  }
  const dailyList = Array.from({ length: 14 }, (_, i) => {
    const date = new Date((todayN - 13 + i) * 86_400_000).toISOString().slice(0, 10);
    return { date, ...(daily.get(date) ?? { present: 0, late: 0 }) };
  });
  return c.json({ today, timezone, rules, teamSize: users.length, months: monthList, daily: dailyList, heat });
});

/** Epoch seconds from a millisecond timestamp in a JSON body. */
function bodySeconds(value: unknown, label: string): number {
  const n = typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n) || n <= 0) bad(`${label} is not a valid time`);
  return Math.floor(n / 1000);
}

/**
 * Records a day for someone who could not clock in themselves (a dead phone, no GPS, a face check that would not
 * pass). A reason is required and kept in the audit history; the record is marked as added by hand everywhere.
 */
admin.post('/attendance', requireCap('attendance.correct'), async (c) => {
  const me = c.get('user');
  const b = await jsonBody<{ userId: unknown; date: unknown; checkedInAt: unknown; checkedOutAt: unknown; reason: unknown }>(c);
  const userId = positiveId(b.userId);
  if (userId === null) bad('Choose a member of your team');
  const date = typeof b.date === 'string' ? b.date : '';
  if (!isValidDate(date)) bad('Choose a valid date');
  const reason = text(b.reason, 'Reason', { min: 5, max: 300 });
  const inAt = bodySeconds(b.checkedInAt, 'Check-in');
  const outAt = b.checkedOutAt === undefined || b.checkedOutAt === null ? null : bodySeconds(b.checkedOutAt, 'Check-out');

  const db = database(c.env);
  const person = await db.users.findOne({ _id: userId, active: true });
  if (!person || !oversees(me, person.site_id)) throw new HTTPException(404, { message: 'Active team member not found' });
  if (person.id === me.id && me.access !== 'admin') throw new HTTPException(403, { message: 'Ask another manager or the owner to add your own attendance' });

  const policy = await getPolicy(c.env);
  const now = Math.floor(Date.now() / 1000);
  if (date > dateInTimezone(new Date(), policy.timezone)) bad('Attendance cannot be added for a future date');
  if (inAt > now + 60 || (outAt !== null && outAt > now + 60)) bad('Times cannot be in the future');
  if (outAt !== null && outAt <= inAt) bad('Check-out must be after check-in');
  if (outAt !== null && outAt - inAt > 24 * 3600) bad('A shift cannot be longer than 24 hours');
  const inDay = new Date(inAt * 1000);
  if (dateInTimezone(inDay, policy.timezone) !== date && shiftDate(inDay, policy.rules, policy.timezone) !== date) {
    bad('The check-in time must fall on the chosen date');
  }
  // A shift left open counts as running until the open-shift limit, so a hand-added day never overlaps a real one.
  const overlap = await db.attendance.findOne({
    user_id: person.id,
    $or: [
      { date },
      { checked_in_at: { $lt: outAt ?? inAt + 1 }, $expr: { $gt: [{ $ifNull: ['$checked_out_at', { $add: ['$checked_in_at', policy.rules.maxOpenHours * 3600] }] }, inAt] } },
    ],
  });
  if (overlap) {
    throw new HTTPException(409, { message: overlap.date === date ? `${person.name} already has attendance for this date. Use Correct to change it.` : `Those times overlap ${person.name}’s shift on ${overlap.date}.` });
  }

  const fmt = (s: number | null) => (s === null ? 'none' : new Intl.DateTimeFormat('en-US', { timeZone: policy.timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(s * 1000)));
  const record: AttendanceRow = {
    // No selfie or GPS fix: the photo key stays empty (photo routes answer 404) and location fields are zero.
    id: await db.nextId('attendance'), user_id: person.id, date, checked_in_at: inAt, checked_out_at: outAt, photo_key: '', lat: 0, lng: 0,
    accuracy_m: 0, site_id: person.site_id, distance_m: 0, face_score: 0, checkout_photo_key: null, corrected_at: now, source: 'manual',
  };
  const event = shiftEvent('manual', me.id, record);
  try {
    const { id, ...fields } = record;
    await db.batch([
      db.attendance.insertOne({ _id: id, ...fields }),
      enqueueShift(db, event),
      audit(db, me, {
        action: 'attendance.add', entity: 'attendance', entityId: id,
        summary: `Added ${person.name}’s ${date} by hand: in ${fmt(inAt)}, out ${fmt(outAt)}`,
        after: { userId: person.id, date, checkedInAt: inAt, checkedOutAt: outAt }, reason,
      }),
    ]);
  } catch (err) {
    if (isDuplicate(err)) throw new HTTPException(409, { message: `${person.name} already has attendance for this date. Use Correct to change it.` });
    throw err;
  }
  scheduleShift(c, event);
  const [row] = await withSiteNames(db, [record]);
  return c.json({ record: presentRecord(row, policy, now) }, 201);
});

/** Fixes a person's times (e.g. a forgotten clock-out). A reason is required and kept in the audit history. */
admin.patch('/attendance/:id', requireCap('attendance.correct'), async (c) => {
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const b = await jsonBody<{ checkedInAt: number; checkedOutAt: number | null; reason: string }>(c);
  const reason = text(b.reason, 'Reason', { min: 5, max: 300 });
  const db = database(c.env);
  const record = await db.attendance.findOne({ _id: id });
  const owner = record ? await db.users.findOne({ _id: record.user_id }) : null;
  const row = record && owner ? { ...record, user_name: owner.name, user_site: owner.site_id } : null;
  if (!row || (me.access !== 'admin' && !(row.user_site !== null && me.managedSiteIds.includes(row.user_site)))) throw new HTTPException(404, { message: 'Record not found' });
  if (row.user_id === me.id && me.access !== 'admin') throw new HTTPException(403, { message: 'Ask another manager or the owner to correct your own attendance' });

  const toSec = (v: unknown, label: string) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) bad(`${label} is not a valid time`);
    return Math.floor(n / 1000);
  };
  const inAt = b.checkedInAt === undefined ? row.checked_in_at : toSec(b.checkedInAt, 'Check-in');
  const outAt = b.checkedOutAt === undefined ? row.checked_out_at : b.checkedOutAt === null ? null : toSec(b.checkedOutAt, 'Check-out');
  const now = Math.floor(Date.now() / 1000);
  if (inAt > now + 60 || (outAt !== null && outAt > now + 60)) bad('Times cannot be in the future');
  if (outAt !== null && outAt <= inAt) bad('Check-out must be after check-in');
  if (outAt !== null && outAt - inAt > 24 * 3600) bad('A shift cannot be longer than 24 hours');
  if (Math.abs(inAt - row.checked_in_at) > 24 * 3600) bad('Check-in can only move within a day of the original');

  const policy = await getPolicy(c.env);
  const fmt = (s: number | null) => (s === null ? 'none' : new Intl.DateTimeFormat('en-US', { timeZone: policy.timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(s * 1000)));
  const event = shiftEvent('correction', me.id, { ...row, checked_in_at: inAt, checked_out_at: outAt }, row);
  const [updated] = await db.batch([
    db.attendance.findOneAndUpdate({ _id: id, checked_in_at: row.checked_in_at, checked_out_at: row.checked_out_at }, { $set: { checked_in_at: inAt, checked_out_at: outAt, corrected_at: now } }).require(),
    enqueueShift(db, event),
    audit(db, me, {
      action: 'attendance.correct', entity: 'attendance', entityId: id,
      summary: `Corrected ${row.user_name}’s ${row.date}: in ${fmt(row.checked_in_at)} → ${fmt(inAt)}, out ${fmt(row.checked_out_at)} → ${fmt(outAt)}`,
      before: { checkedInAt: row.checked_in_at, checkedOutAt: row.checked_out_at }, after: { checkedInAt: inAt, checkedOutAt: outAt }, reason,
    }),
  ]).catch(err => {
    if (err instanceof BatchAborted) throw new HTTPException(409, { message: 'The shift changed. Refresh and try again.' });
    throw err;
  });
  scheduleShift(c, event);
  const [withSite] = await withSiteNames(db, [updated!]);
  return c.json({ record: presentRecord(withSite, policy, now) });
});

admin.get('/photo/:id', requireCap('team.view'), async (c) => {
  const db = database(c.env);
  const record = await db.attendance.findOne({ _id: idParam(c.req.param('id')) });
  const owner = record ? await db.users.findOne({ _id: record.user_id }) : null;
  // Scoped by the person's home branch, not the branch they clocked in at.
  const row = record && owner ? { ...record, site_id: owner.site_id } : null;
  const me = c.get('user');
  if (!row || (me.access !== 'admin' && !(row.site_id !== null && me.managedSiteIds.includes(row.site_id)))) throw new HTTPException(404, { message: 'Photo not found' });
  return attendancePhoto(c, row);
});

admin.get('/export.csv', requireCap('attendance.export'), async (c) => {
  const from = c.req.query('from'), to = c.req.query('to');
  if (!isValidDate(from) || !isValidDate(to) || from > to) bad('Choose a valid date range');
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 366) bad('Export at most one year at a time');
  const policy = await getPolicy(c.env);
  const db = database(c.env);
  const me = c.get('user');
  const team = await teamUserIds(db, me);
  const records = await db.attendance.find({ date: { $gte: from, $lte: to }, ...forUsers(team) });
  const people = await byId(db.users, records.map((r) => r.user_id));
  const nocase = new Intl.Collator('en', { sensitivity: 'base' });
  const results = (await withSiteNames(db, records)).filter((r) => people.has(r.user_id))
    .map((r) => ({ ...r, user_name: people.get(r.user_id)!.name, user_email: people.get(r.user_id)!.email }))
    .sort((a, b) => a.date.localeCompare(b.date) || nocase.compare(a.user_name, b.user_name));
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: policy.timezone, hour: '2-digit', minute: '2-digit' });
  const now = Math.floor(Date.now() / 1000);
  const lines = [
    ['Date', 'Check-in time', 'Check-out time', 'Work hours', 'Day type', 'Late (min)', 'Left early (min)', 'Overtime (min)', 'Missed check-out', 'Corrected', 'Name', 'Email', 'Site', 'Distance (m)', 'GPS accuracy (m)', 'Face score', 'Added by hand'].join(','),
    ...results.map((r) => {
      const p = presentRecord(r, policy, now);
      return [
        r.date, time.format(new Date(r.checked_in_at * 1000)),
        r.checked_out_at ? time.format(new Date(r.checked_out_at * 1000)) : '',
        p.workMinutes === null ? '' : (p.workMinutes / 60).toFixed(2),
        p.status.dayType ?? '', p.status.lateMinutes || '', p.status.earlyLeaveMinutes || '', p.status.overtimeMinutes || '',
        p.status.missedCheckout ? 'yes' : '', p.corrected ? 'yes' : '',
        r.user_name, r.user_email, r.site_name,
        // A day added by hand has no GPS fix or face check, so those cells stay empty rather than reading 0.
        ...(p.manual ? ['', '', '', 'yes'] : [Math.round(r.distance_m), Math.round(r.accuracy_m), r.face_score.toFixed(2), '']),
      ].map(csvCell).join(',');
    }),
  ];
  if (c.env.MONGODB_DB !== DEMO_DATABASE) {
    await audit(db, me, { action: 'attendance.export', entity: 'export', summary: `Exported ${results.length} attendance records, ${from} to ${to}`, after: { from, to, rows: results.length } });
  }
  return new Response(lines.join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="attendance-${from}-to-${to}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
});

// ---- Audit history and system status ----
admin.get('/audit', requireCap('audit.view'), async (c) => {
  const entity = c.req.query('entity');
  const before = Number(c.req.query('before') ?? 0);
  const filter: Doc = {};
  if (entity) filter.entity = entity;
  const entityId = Number(c.req.query('entityId') ?? 0);
  if (entityId > 0) filter.entity_id = entityId;
  if (Number.isSafeInteger(before) && before > 0) filter._id = { $lt: before };
  const actorId = Number(c.req.query('actorId') ?? 0);
  if (Number.isSafeInteger(actorId) && actorId > 0) filter.actor_id = actorId;
  // "auth." lists sign-ins, sign-outs and failed attempts; "history." undo and freezes.
  const action = c.req.query('action');
  if (action && /^[a-z]+\.$/.test(action)) filter.action = { $regex: `^${action.replace('.', '\\.')}` };
  // Everything that happened on one local day, for checking a date after the fact.
  const day = c.req.query('day');
  if (isValidDate(day)) {
    const [from, to] = dayBounds(day, (await getPolicy(c.env)).timezone, zonedEpoch);
    filter.at = { $gte: from, $lt: to };
  }
  const results = await database(c.env).audit_log.find(filter, { sort: { _id: -1 }, limit: 51 });
  const page = results.slice(0, 50);
  return c.json({ entries: page.map(presentAudit), next: results.length > 50 ? page[page.length - 1].id : null });
});

admin.get('/system', requireCap('audit.view'), async (c) => {
  const db = database(c.env);
  const policy = await getPolicy(c.env);
  const now = Math.floor(Date.now() / 1000);
  const [health, [activeUsers, sessions, missedCheckouts, failedLogins24h, changes24h]] = await Promise.all([
    healthReport(c.env),
    db.batch([
      db.users.count({ active: true }),
      db.sessions.count({ expires_at: { $gt: now } }),
      db.attendance.count({ checked_out_at: null, checked_in_at: { $lt: now - policy.rules.maxOpenHours * 3600 } }),
      db.login_failures.count({ at: { $gt: now - 86_400 } }),
      db.audit_log.count({ at: { $gt: now - 86_400 } }),
    ]),
  ]);
  const counts = { activeUsers, sessions, missedCheckouts, failedLogins24h, changes24h };
  return c.json({ health, counts, checkedAt: now * 1000 });
});

