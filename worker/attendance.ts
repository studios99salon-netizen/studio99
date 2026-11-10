import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireAuth } from './auth';
import { dateInTimezone, distanceMeters } from './geo';
import { sensitiveRateLimit } from './protect';
import { evaluateDay, shiftDate } from './rules';
import { getPolicy, type Policy } from './settings';
import { basicFaceCheck } from './face-verifier';
import { consumeLiveness, startLiveness, submitLivenessStep } from './liveness';
import type { AppEnv } from './types';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const MAX_GPS_ACCURACY_M = 100;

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
}

/** Public shape of a record with the rules engine's verdict (never exposes the storage key). */
export function presentRecord(r: AttendanceRow & { site_name?: string | null }, policy: Policy, now = Math.floor(Date.now() / 1000)) {
  const day = evaluateDay({ date: r.date, checkedIn: r.checked_in_at, checkedOut: r.checked_out_at }, policy.rules, policy.timezone, now);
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

const loadSites = (db: D1Database) => db.prepare('SELECT id, name, lat, lng, radius_m FROM sites').all<SiteRow>().then((r) => r.results);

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
  const obj = await env.PHOTOS.get(key);
  if (!obj) throw new HTTPException(404, { message: 'Photo not found' });
  return new Response(obj.body, {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' },
  });
}

export const attendance = new Hono<AppEnv>();
attendance.use('*', requireAuth);

/** The shift that is still open for this person, if it began within the allowed window (overnight shifts included). */
function openShift(db: D1Database, userId: number, policy: Policy, now: number) {
  return db.prepare(
    `SELECT a.*, s.name AS site_name FROM attendance a LEFT JOIN sites s ON s.id = a.site_id
     WHERE a.user_id = ? AND a.checked_out_at IS NULL AND a.checked_in_at > ? ORDER BY a.checked_in_at DESC LIMIT 1`,
  ).bind(userId, now - policy.rules.maxOpenHours * 3600).first<AttendanceRow & { site_name: string | null }>();
}

attendance.get('/today', async (c) => {
  const user = c.get('user');
  const policy = await getPolicy(c.env);
  const now = Math.floor(Date.now() / 1000);
  const date = dateInTimezone(new Date(now * 1000), policy.timezone);
  // The attendance day can still be yesterday while an overnight shift is running.
  const day = shiftDate(new Date(now * 1000), policy.rules, policy.timezone);
  // Today's record, or last night's shift that is still running past midnight.
  const row = await c.env.DB.prepare(
    `SELECT a.*, s.name AS site_name FROM attendance a LEFT JOIN sites s ON s.id = a.site_id
     WHERE a.user_id = ? AND (a.date = ? OR (a.checked_out_at IS NULL AND a.checked_in_at > ?))
     ORDER BY a.date = ? DESC, a.checked_in_at DESC LIMIT 1`,
  )
    .bind(user.id, day, now - policy.rules.maxOpenHours * 3600, day)
    .first<AttendanceRow & { site_name: string | null }>();
  return c.json({ date, timezone: policy.timezone, record: row ? presentRecord(row, policy, now) : null, rules: policy.rules, faceCheck: basicFaceCheck(c.env) ? 'basic' : 'verified' });
});

attendance.get('/me', async (c) => {
  const user = c.get('user');
  const policy = await getPolicy(c.env);
  const month = c.req.query('month') ?? dateInTimezone(new Date(), policy.timezone).slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HTTPException(400, { message: 'month must be YYYY-MM' });
  const { results } = await c.env.DB.prepare(
    `SELECT a.*, s.name AS site_name FROM attendance a LEFT JOIN sites s ON s.id = a.site_id
     WHERE a.user_id = ? AND a.date LIKE ? ORDER BY a.date DESC`,
  )
    .bind(user.id, `${month}-%`)
    .all<AttendanceRow & { site_name: string | null }>();
  const now = Math.floor(Date.now() / 1000);
  return c.json({ month, timezone: policy.timezone, records: results.map((r) => presentRecord(r, policy, now)) });
});

attendance.get('/photo/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT photo_key, checkout_photo_key, checked_out_at FROM attendance WHERE id = ? AND user_id = ?')
    .bind(idParam(c.req.param('id')), c.get('user').id)
    .first<AttendanceRow>();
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
  return { lat, lng, accuracy, bytes, shiftId: form.get('shiftId'), ticket: form.get('livenessTicket'), faceScore: num(form.get('faceScore')) };
}

const BASIC_MIN_FACE_SCORE = 0.6;

/** Full mode redeems a server liveness ticket; basic mode trusts the device's face detection score. */
async function verifyCapture(c: Context<AppEnv>, capture: Awaited<ReturnType<typeof captureUpload>>, action: 'in' | 'out', shiftId: number | null) {
  if (!basicFaceCheck(c.env)) return consumeLiveness(c, capture.ticket, action, shiftId, capture.bytes);
  const score = capture.faceScore;
  if (score === null || score < BASIC_MIN_FACE_SCORE || score > 1) {
    throw new HTTPException(422, { message: 'No face detected in the photo. Please retake it.' });
  }
  return score;
}

attendance.post('/liveness', sensitiveRateLimit('attendance'), async (c) => {
  const body = await c.req.json<{ action?: unknown; shiftId?: unknown }>().catch(() => null);
  if (body?.action === 'in') return startLiveness(c, 'in', null);
  if (body?.action !== 'out' || typeof body.shiftId !== 'number' || !Number.isSafeInteger(body.shiftId)) {
    throw new HTTPException(400, { message: 'Choose clock in or clock out to start face verification.' });
  }
  const policy = await getPolicy(c.env);
  const row = await openShift(c.env.DB, c.get('user').id, policy, Math.floor(Date.now() / 1000));
  if (!row || body.shiftId !== row.id) throw new HTTPException(409, { message: 'Your shift changed. Refresh Attendance and try again.' });
  return startLiveness(c, 'out', row.id);
});

// Steps are not counted against the tight limit: starting a check and clocking in already are, and each
// step only works for the attempt it belongs to. Counting them left room for a single attempt per minute.
attendance.post('/liveness/:id', submitLivenessStep);

attendance.post('/check-in', sensitiveRateLimit('attendance'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const upload = await captureUpload(c, 'check in');
  const { lat, lng, accuracy, bytes } = upload;
  const nowDate = new Date();
  const now = Math.floor(nowDate.getTime() / 1000);
  const [{ policy, date, existing, open }, sites] = await Promise.all([
    getPolicy(c.env).then(async (policy) => {
      const date = shiftDate(nowDate, policy.rules, policy.timezone);
      const [existing, open] = await Promise.all([
        db.prepare('SELECT id FROM attendance WHERE user_id = ? AND date = ?').bind(user.id, date).first(),
        openShift(db, user.id, policy, now),
      ]);
      return { policy, date, existing, open };
    }),
    loadSites(db),
  ]);
  const site = matchSite(sites, lat, lng, 'check in');
  // Checked before the upload so a repeat tap never writes an orphan photo.
  if (existing) throw new HTTPException(409, { message: 'You are already marked present today' });
  if (open) throw new HTTPException(409, { message: 'Clock out of your current shift before starting a new one' });

  const faceScore = await verifyCapture(c, upload, 'in', null);
  const key = `selfies/${date}/${user.id}-${crypto.randomUUID()}.jpg`;
  await c.env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });

  try {
    const row = await db
      .prepare(
        `INSERT INTO attendance (user_id, date, checked_in_at, photo_key, lat, lng, accuracy_m, site_id, distance_m, face_score)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .bind(user.id, date, now, key, lat, lng, accuracy, site.id, site.distance, faceScore)
      .first<AttendanceRow>();
    return c.json({ record: presentRecord({ ...row!, site_name: site.name }, policy, now) }, 201);
  } catch (err) {
    await c.env.PHOTOS.delete(key);
    if (String(err).includes('UNIQUE')) throw new HTTPException(409, { message: 'You are already marked present today' });
    throw err;
  }
});

attendance.post('/check-out', sensitiveRateLimit('attendance'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const upload = await captureUpload(c, 'clock out');
  const { lat, lng, bytes, shiftId } = upload;

  const now = Math.floor(Date.now() / 1000);
  const policy = await getPolicy(c.env);
  const [row, sites] = await Promise.all([openShift(db, user.id, policy, now), loadSites(db)]);
  if (!row) {
    const today = await db.prepare('SELECT checked_out_at FROM attendance WHERE user_id = ? AND date = ?')
      .bind(user.id, shiftDate(new Date(now * 1000), policy.rules, policy.timezone)).first<{ checked_out_at: number | null }>();
    if (today?.checked_out_at) throw new HTTPException(409, { message: 'You have already clocked out today' });
    if (today) throw new HTTPException(409, { message: `This shift was left open for over ${policy.rules.maxOpenHours} hours. Ask your manager to correct it.` });
    throw new HTTPException(409, { message: 'Clock in first, then clock out at the end of your day' });
  }
  if (shiftId !== null && shiftId !== String(row.id)) {
    throw new HTTPException(409, { message: 'Your shift changed. Open Attendance and try again.' });
  }
  matchSite(sites, lat, lng, 'clock out');

  await verifyCapture(c, upload, 'out', row.id);
  const key = `selfies/${row.date}/${user.id}-out-${crypto.randomUUID()}.jpg`;
  await c.env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  let out: AttendanceRow | null;
  try {
    out = await db.prepare(`UPDATE attendance SET checked_out_at = ?, checkout_photo_key = ?
      WHERE id = ? AND checked_in_at = ? AND checked_out_at IS NULL RETURNING *`)
      .bind(Math.max(row.checked_in_at, now), key, row.id, row.checked_in_at).first<AttendanceRow>();
    if (!out) throw new HTTPException(409, { message: 'Your shift changed. Refresh Attendance to see the latest record.' });
  } catch (err) {
    await c.env.PHOTOS.delete(key);
    throw err;
  }
  if (row.checkout_photo_key) c.executionCtx.waitUntil(c.env.PHOTOS.delete(row.checkout_photo_key).catch(() => {}));
  return c.json({ record: presentRecord({ ...out, site_name: row.site_name }, policy, now) });
});
