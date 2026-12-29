import { addDays } from './calendar';
import { scheduleShift, enqueueShift, shiftEvent } from './shift-archive';
import { usualHours as parseHours } from './usual-hours';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireAuth } from './auth';
import { dateInTimezone, distanceMeters } from './geo';
import { sensitiveRateLimit } from './protect';
import { evaluateDay, shiftDate } from './rules';
import { getPolicy, rulesFor, type Policy } from './settings';
import { audit } from './audit';
import { basicFaceCheck } from './face-verifier';
import { log } from './observe';
import { requireConsent } from './consent';
import { faceTrace } from './face-trace';
import { activeFaceModel, readScan, requireMatch } from './face-scan';
import { consumeLiveness, startLiveness, submitLivenessStep } from './liveness';
import { byId, database, type Database } from './db';
import { DEMO_DATABASE } from './demo';
import { BatchAborted, isDuplicate } from './mongo';
import { isTest } from './test-code';
import type { AppEnv } from './types';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const MAX_GPS_ACCURACY_M = 100;

export interface AttendanceRow {
  id: number;
  user_id: number;
  date: string;
  checked_in_at: number;
  photo_key: string;
  lat: number;
  lng: number;
  accuracy_m: number;
  site_id: number | null;
  distance_m: number;
  face_score: number;
  checked_out_at: number | null;
  checkout_photo_key: string | null;
  corrected_at: number | null;
  /** 'manual' when an admin or manager recorded it by hand: no selfie, no GPS fix. */
  source: 'selfie' | 'manual';
}

/** Public shape of a record with the rules engine's verdict (never exposes the storage key). */
export function presentRecord(r: AttendanceRow & { site_name?: string | null }, policy: Policy, now = Math.floor(Date.now() / 1000)) {
  const day = evaluateDay({ date: r.date, checkedIn: r.checked_in_at, checkedOut: r.checked_out_at }, rulesFor(policy, r.date), policy.timezone, now);
  return {
    id: r.id,
    date: r.date,
    checkedInAt: r.checked_in_at * 1000,
    siteId: r.site_id,
    siteName: r.site_name ?? null,
    distanceM: Math.round(r.distance_m),
    accuracyM: Math.round(r.accuracy_m),
    faceScore: r.face_score,
    checkedOutAt: r.checked_out_at ? r.checked_out_at * 1000 : null,
    hasCheckoutPhoto: !!(r.checked_out_at && r.checkout_photo_key),
    workMinutes: day.workMinutes,
    corrected: !!r.corrected_at,
    manual: r.source === 'manual',
    status: {
      late: day.late, lateMinutes: day.lateMinutes, earlyLeaveMinutes: day.earlyLeaveMinutes,
      overtimeMinutes: day.overtimeMinutes, dayType: day.dayType, missedCheckout: day.missedCheckout,
    },
  };
}

export function isJpeg(bytes: Uint8Array) {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Route ids are positive integers; anything else is simply not found. */
export function idParam(raw: string | undefined): number {
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HTTPException(404, { message: 'Not found' });
  return id;
}

interface SiteRow { id: number; name: string; lat: number; lng: number; radius_m: number }

/** Every branch. With the test code the branch is wherever the phone is, so the app can be tried from anywhere. */
async function loadSites(env: Env, db: Database, { lat, lng }: { lat: number; lng: number }): Promise<SiteRow[]> {
  const sites = await db.sites.find({});
  return isTest(env) ? sites.map((s) => ({ ...s, lat, lng })) : sites;
}

/** Adds `site_name` to attendance records (what the old LEFT JOIN sites did). */
export async function withSiteNames<T extends AttendanceRow>(db: Database, rows: T[]): Promise<(T & { site_name: string | null })[]> {
  const sites = await byId(db.sites, rows.map((r) => r.site_id));
  return rows.map((r) => ({ ...r, site_name: r.site_id === null ? null : sites.get(r.site_id)?.name ?? null }));
}

/**
 * The closest site whose radius contains the point. Sites can differ in radius, so a farther,
 * larger site may accept someone the nearest one does not.
 */
function matchSite(sites: SiteRow[], lat: number, lng: number, action: string) {
  if (sites.length === 0) throw new HTTPException(422, { message: 'No check-in location has been set up yet. Ask your admin.' });
  const ranked = sites.map((s) => ({ ...s, distance: distanceMeters(lat, lng, s.lat, s.lng) })).sort((a, b) => a.distance - b.distance);
  const inside = ranked.find((s) => s.distance <= s.radius_m);
  if (inside) return inside;
  const nearest = ranked[0];
  throw new HTTPException(422, {
    message: `You are ${Math.round(nearest.distance)} m from ${nearest.name}. You must be within ${nearest.radius_m} m to ${action}.`,
  });
}

const weakGps = (accuracy: number) => new HTTPException(422, {
  message: `Your GPS signal is too weak (±${Math.round(accuracy)} m). Move near a window or outside and try again.`,
});

export async function photoResponse(env: Env, key: string) {
  if (env.MONGODB_DB === DEMO_DATABASE) throw new HTTPException(404, { message: 'Photo not found' });
  const obj = await env.PHOTOS.get(key);
  if (!obj) throw new HTTPException(404, { message: 'Photo not found' });
  return new Response(obj.body, {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' },
  });
}

export const attendance = new Hono<AppEnv>();
attendance.use('*', requireAuth);
// Someone who said no to face check or location is not face-checked or located; their manager adds attendance by hand.
// (Each route below carries its own requireConsent.)

/** The shift that is still open for this person, if it began within the allowed window (overnight shifts included). */
async function openShift(db: Database, userId: number, policy: Policy, now: number) {
  const [row] = await db.attendance.find(
    { user_id: userId, checked_out_at: null, checked_in_at: { $gt: now - policy.rules.maxOpenHours * 3600 } },
    { sort: { checked_in_at: -1 }, limit: 1 },
  );
  return row ? (await withSiteNames(db, [row]))[0] : null;
}

// Personal schedule for the attendance screen. Only salon rules determine pay and lateness.
attendance.post('/hours', async (c) => {
  const body = await c.req.json<{ start?: unknown; end?: unknown }>().catch(() => null);
  const usualHours = parseHours(body?.start, body?.end);
  await database(c.env).users.updateOne({ _id: c.get('user').id }, { $set: { usual_hours: usualHours } });
  return c.json({ usualHours });
});

attendance.get('/today', async (c) => {
  const user = c.get('user');
  const policy = await getPolicy(c.env);
  const now = Math.floor(Date.now() / 1000);
  const date = dateInTimezone(new Date(now * 1000), policy.timezone);
  // The attendance day can still be yesterday while an overnight shift is running.
  const day = shiftDate(new Date(now * 1000), policy.rules, policy.timezone);
  // Today's record, or last night's shift that is still running past midnight; today's wins.
  const db = database(c.env);
  const [candidates, face] = await db.batch([
    db.attendance.find({
      user_id: user.id,
      $or: [{ date: day }, { checked_out_at: null, checked_in_at: { $gt: now - policy.rules.maxOpenHours * 3600 } }],
    }, { sort: { checked_in_at: -1 } }),
    db.attendance_faces.findOne({ _id: user.id, model: activeFaceModel(c.env) }),
  ]);
  const pick = candidates.find((r) => r.date === day) ?? candidates[0];
  const row = pick ? (await withSiteNames(db, [pick]))[0] : null;
  return c.json({
    date, timezone: policy.timezone, record: row ? presentRecord(row, policy, now) : null, rules: policy.rules,
    usualHours: user.usualHours ?? null,
    faceCheck: basicFaceCheck(c.env) ? 'basic' : 'verified', faceEnrolled: !!face,
    ...(isTest(c.env) && { test: true }),
  });
});

attendance.get('/me', async (c) => {
  const user = c.get('user');
  const policy = await getPolicy(c.env);
  const today = dateInTimezone(new Date(), policy.timezone);
  const from = addDays(today, -6);
  // Old app versions can still request a month, but cannot widen the window.
  const month = c.req.query('month');
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HTTPException(400, { message: 'month must be YYYY-MM' });
  c.header('Cache-Control', 'private, no-store');
  const db = database(c.env);
  const results = await withSiteNames(db, await db.attendance.find(
    { user_id: user.id, date: { $gte: from, $lte: today } }, { sort: { date: -1 } },
  ));
  const now = Math.floor(Date.now() / 1000);
  return c.json({ today, from, month, timezone: policy.timezone, records: results.filter(r => !month || r.date.startsWith(month)).map((r) => presentRecord(r, policy, now)) });
});

attendance.get('/photo/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const today = dateInTimezone(new Date(), (await getPolicy(c.env)).timezone);
  const row = await database(c.env).attendance.findOne({ _id: id, user_id: c.get('user').id, date: { $gte: addDays(today,-6), $lte: today } });
  return attendancePhoto(c, row);
});

export function attendancePhoto(c: Context<AppEnv>, row: Pick<AttendanceRow, 'photo_key' | 'checkout_photo_key' | 'checked_out_at'> | null) {
  const key = c.req.query('kind') === 'checkout' ? (row?.checked_out_at && row.checkout_photo_key) : row?.photo_key;
  if (!key) throw new HTTPException(404, { message: 'Photo not found' });
  return photoResponse(c.env, key);
}

async function captureUpload(c: Context<AppEnv>, action: 'check in' | 'clock out') {
  const form = await c.req.formData().catch(() => {
    throw new HTTPException(400, { message: `A selfie is required to ${action}` });
  });

  const photo = form.get('photo');
  const lat = num(form.get('lat'));
  const lng = num(form.get('lng'));
  const accuracy = num(form.get('accuracy'));

  if (!(photo instanceof File)) throw new HTTPException(400, { message: 'A selfie is required' });
  if (lat === null || lng === null || accuracy === null || accuracy < 0 || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new HTTPException(400, { message: `Your location is required to ${action}` });
  }
  if (photo.size > MAX_PHOTO_BYTES) throw new HTTPException(413, { message: 'Photo is too large' });
  const bytes = new Uint8Array(await photo.arrayBuffer());
  if (!isJpeg(bytes)) throw new HTTPException(400, { message: 'Photo must be a JPEG taken with the camera' });
  if (accuracy > MAX_GPS_ACCURACY_M) throw weakGps(accuracy);
  return { form, lat, lng, accuracy, bytes, shiftId: form.get('shiftId'), ticket: form.get('livenessTicket'), faceScore: num(form.get('faceScore')) };
}

const BASIC_MIN_FACE_SCORE = 0.6;

/**
 * Full mode redeems a server liveness ticket. Basic mode takes the phone's live check (a blink and
 * anti-spoofing) and matches its face embeddings against the employee's own one-time face scan.
 */
async function verifyCapture(c: Context<AppEnv>, capture: Awaited<ReturnType<typeof captureUpload>>, action: 'in' | 'out', shiftId: number | null) {
  if (!basicFaceCheck(c.env)) return { faceScore: await consumeLiveness(c, capture.ticket, action, shiftId, capture.bytes), learn: () => {} };
  const db = database(c.env);
  const userId = c.get('user').id;
  const face = await db.attendance_faces.findOne({ _id: userId, model: activeFaceModel(c.env) });
  if (!face) throw new HTTPException(409, { message: 'Scan your face once in Attendance before clocking in or out.' });
  const score = capture.faceScore;
  if (score === null || score < BASIC_MIN_FACE_SCORE || score > 1) {
    throw new HTTPException(422, { message: 'No face detected in the photo. Please retake it.' });
  }
  // Only the scores are logged, so the limits in src/face-scan.ts can be checked against real clock-ins.
  const { learned } = requireMatch(capture.form, face, (match, clarity) => log('info', 'face_match', {
    userId, action, match: Math.round(match * 100) / 100, clarity: Math.round(clarity * 10) / 10,
    real: num(capture.form.get('real')), live: num(capture.form.get('live')),
  }));
  /** Called once the punch is saved. Losing it costs nothing, so it never holds up or fails a clock-in. */
  const learn = () => {
    if (!learned) return;
    c.executionCtx.waitUntil(Promise.resolve(db.attendance_faces.updateOne({ _id: userId, version: face.version }, { $set: { recent: learned } })).catch(() => {}));
  };
  return { faceScore: score, learn };
}

attendance.post('/face-trace', faceTrace);

/**
 * The employee's one-time face scan (basic mode). It can be saved once; replacing it needs an admin to reset it, so
 * someone holding a signed-in phone cannot swap in their own face.
 */
attendance.post('/face', requireConsent('face'), sensitiveRateLimit('attendance'), async (c) => {
  if (!basicFaceCheck(c.env)) throw new HTTPException(409, { message: 'Ask your admin to set up face verification in People.' });
  const user = c.get('user');
  const db = database(c.env);
  const model = activeFaceModel(c.env);
  const existing = await db.attendance_faces.findOne({ _id: user.id });
  if (existing?.model === model) throw new HTTPException(409, { message: 'Your face scan is already saved. Ask your admin to reset it if it needs to change.' });
  const form = await c.req.formData().catch(() => null);
  const photo = form?.get('photo');
  if (!form || !(photo instanceof File)) throw new HTTPException(400, { message: 'The face scan did not finish. Please scan your face again.' });
  if (photo.size > MAX_PHOTO_BYTES) throw new HTTPException(413, { message: 'Photo is too large' });
  const bytes = new Uint8Array(await photo.arrayBuffer());
  if (!isJpeg(bytes)) throw new HTTPException(400, { message: 'Photo must be a JPEG taken with the camera' });
  const embedding = readScan(form);
  const key = `faces/${user.id}-${crypto.randomUUID()}.jpg`;
  await c.env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  try {
    // Saved only while no scan for this engine exists, so two quick taps cannot both save one: the filter skips a
    // same-engine scan, and the upsert then collides with it on _id.
    await db.batch([
      db.attendance_faces.updateOne({ _id: user.id, model: { $ne: model } }, {
        $set: { user_id: user.id, version: crypto.randomUUID(), embedding, model, photo_key: key, enrolled_at: Math.floor(Date.now() / 1000) },
      }, { upsert: true }),
      audit(db, user, { action: 'face.scan', entity: 'user', entityId: user.id, summary: `${user.name} saved their face scan` }),
    ]).catch((err) => {
      if (isDuplicate(err)) throw new HTTPException(409, { message: 'Your face scan is already saved. Ask your admin to reset it if it needs to change.' });
      throw err;
    });
  } catch (err) {
    await c.env.PHOTOS.delete(key);
    throw err;
  }
  if (existing?.photo_key) c.executionCtx.waitUntil(c.env.PHOTOS.delete(existing.photo_key).catch(() => {}));
  return c.json({ faceEnrolled: true }, 201);
});

attendance.post('/liveness', requireConsent('face'), sensitiveRateLimit('attendance'), async (c) => {
  const body = await c.req.json<{ action?: unknown; shiftId?: unknown }>().catch(() => null);
  if (body?.action === 'in') return startLiveness(c, 'in', null);
  if (body?.action !== 'out' || typeof body.shiftId !== 'number' || !Number.isSafeInteger(body.shiftId)) {
    throw new HTTPException(400, { message: 'Choose clock in or clock out to start face verification.' });
  }
  const policy = await getPolicy(c.env);
  const row = await openShift(database(c.env), c.get('user').id, policy, Math.floor(Date.now() / 1000));
  if (!row || body.shiftId !== row.id) throw new HTTPException(409, { message: 'Your shift changed. Refresh Attendance and try again.' });
  return startLiveness(c, 'out', row.id);
});

// Steps are not counted against the tight limit: starting a check and clocking in already are, and each
// step only works for the attempt it belongs to. Counting them left room for a single attempt per minute.
attendance.post('/liveness/:id', requireConsent('face'), submitLivenessStep);

attendance.post('/check-in', requireConsent('face', 'location'), sensitiveRateLimit('attendance'), async (c) => {
  const user = c.get('user');
  const db = database(c.env);
  const upload = await captureUpload(c, 'check in');
  const { lat, lng, accuracy, bytes } = upload;
  const nowDate = new Date();
  const now = Math.floor(nowDate.getTime() / 1000);
  const [{ policy, date, existing, open }, sites] = await Promise.all([
    getPolicy(c.env).then(async (policy) => {
      const date = shiftDate(nowDate, policy.rules, policy.timezone);
      const [existing, open] = await Promise.all([
        db.attendance.findOne({ user_id: user.id, date }),
        openShift(db, user.id, policy, now),
      ]);
      return { policy, date, existing, open };
    }),
    loadSites(c.env, db, upload),
  ]);
  const site = matchSite(sites, lat, lng, 'check in');
  // Checked before the upload so a repeat tap never writes an orphan photo.
  if (existing) throw new HTTPException(409, { message: 'You are already marked present today' });
  if (open) throw new HTTPException(409, { message: 'Clock out of your current shift before starting a new one' });

  const { faceScore, learn } = await verifyCapture(c, upload, 'in', null);
  const key = `selfies/${date}/${user.id}-${crypto.randomUUID()}.jpg`;
  await c.env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });

  try {
    const doc: AttendanceRow = {
      id: 0, user_id: user.id, date, checked_in_at: now, photo_key: key, lat, lng, accuracy_m: accuracy, site_id: site.id,
      distance_m: site.distance, face_score: faceScore, checked_out_at: null, checkout_photo_key: null, corrected_at: null, source: 'selfie',
    };
    const { id: _, ...fields } = doc;
    const insertedId = await db.nextId('attendance');
    const event = shiftEvent('in', user.id, { ...doc, id: insertedId });
    await db.batch([
      db.attendance.insertOne({ _id: insertedId, ...fields }),
      enqueueShift(db, event),
      audit(db, user, { action: 'attendance.in', entity: 'attendance', entityId: insertedId, summary: `${user.name} clocked in at ${site.name} (${date})` }),
    ]);
    scheduleShift(c, event);
    learn();
    return c.json({ record: presentRecord({ ...doc, id: insertedId as number, site_name: site.name }, policy, now) }, 201);
  } catch (err) {
    await c.env.PHOTOS.delete(key);
    if (isDuplicate(err)) throw new HTTPException(409, { message: 'You are already marked present today' });
    throw err;
  }
});

attendance.post('/check-out', requireConsent('face', 'location'), sensitiveRateLimit('attendance'), async (c) => {
  const user = c.get('user');
  const db = database(c.env);
  const upload = await captureUpload(c, 'clock out');
  const { lat, lng, bytes, shiftId } = upload;

  const now = Math.floor(Date.now() / 1000);
  const policy = await getPolicy(c.env);
  const [row, sites] = await Promise.all([openShift(db, user.id, policy, now), loadSites(c.env, db, upload)]);
  if (!row) {
    const today = await db.attendance.findOne({ user_id: user.id, date: shiftDate(new Date(now * 1000), policy.rules, policy.timezone) });
    if (today?.checked_out_at) throw new HTTPException(409, { message: 'You have already clocked out today' });
    if (today) throw new HTTPException(409, { message: `This shift was left open for over ${policy.rules.maxOpenHours} hours. Ask your manager to correct it.` });
    throw new HTTPException(409, { message: 'Clock in first, then clock out at the end of your day' });
  }
  if (shiftId !== null && shiftId !== String(row.id)) {
    throw new HTTPException(409, { message: 'Your shift changed. Open Attendance and try again.' });
  }
  matchSite(sites, lat, lng, 'clock out');

  const { learn } = await verifyCapture(c, upload, 'out', row.id);
  const key = `selfies/${row.date}/${user.id}-out-${crypto.randomUUID()}.jpg`;
  await c.env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  const event = shiftEvent('out', user.id, { ...row, checked_out_at: Math.max(row.checked_in_at, now) });
  let out: AttendanceRow | null;
  try {
    [out] = await db.batch([
      db.attendance.findOneAndUpdate(
        { _id: row.id, checked_in_at: row.checked_in_at, checked_out_at: null },
        { $set: { checked_out_at: Math.max(row.checked_in_at, now), checkout_photo_key: key } },
      ).require(),
      enqueueShift(db, event),
      audit(db, user, { action: 'attendance.out', entity: 'attendance', entityId: row.id, summary: `${user.name} clocked out (${row.date})` }),
    ]).catch((err) => {
      if (err instanceof BatchAborted) return [null] as const;
      throw err;
    });
    if (!out) throw new HTTPException(409, { message: 'Your shift changed. Refresh Attendance to see the latest record.' });
  } catch (err) {
    await c.env.PHOTOS.delete(key);
    throw err;
  }
  scheduleShift(c, event);
  learn();
  if (row.checkout_photo_key) c.executionCtx.waitUntil(c.env.PHOTOS.delete(row.checkout_photo_key).catch(() => {}));
  return c.json({ record: presentRecord({ ...out, site_name: row.site_name }, policy, now) });
});
