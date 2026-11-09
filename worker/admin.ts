import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireCap, teamScope } from './access';
import { attendancePhoto, idParam, isJpeg, MAX_PHOTO_BYTES, presentRecord, type AttendanceRow } from './attendance';
import { audit, presentAudit, type AuditRow } from './audit';
import { requireAuth } from './auth';
import { hashPassword } from './crypto';
import { isEmbedding, unavailable, verifyFace } from './face-verifier';
import { dateInTimezone, isValidDate, isValidTimezone } from './geo';
import { healthReport } from './observe';
import { text } from './protect';
import { validateRules } from './rules';
import { forgetPolicy, getPolicy } from './settings';
import type { AppEnv, Role } from './types';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;

interface UserRow {
  id: number; email: string; name: string; role: Role; active: number; created_at: number; site_id: number | null; managed: string | null;
  face_enrolled: number;
}
const USER_SELECT = `SELECT u.id, u.email, u.name, u.role, u.active, u.created_at, u.site_id,
  EXISTS (SELECT 1 FROM attendance_faces f WHERE f.user_id = u.id) AS face_enrolled,
  (SELECT group_concat(m.site_id) FROM site_managers m WHERE m.user_id = u.id) AS managed FROM users u`;
const presentUser = (u: UserRow) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, active: !!u.active, createdAt: u.created_at * 1000,
  siteId: u.site_id, managedSiteIds: u.managed ? u.managed.split(',').map(Number) : [], faceEnrolled: !!u.face_enrolled,
});

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

async function body<T>(c: { req: { json: <J>() => Promise<J> } }): Promise<Partial<T>> {
  return c.req.json<Partial<T>>().catch(() => ({}));
}

function password(value: unknown): string {
  const p = String(value ?? '');
  if (p.length < MIN_PASSWORD) bad(`Password must be at least ${MIN_PASSWORD} characters`);
  if (p.length > MAX_PASSWORD) bad(`Password must be ${MAX_PASSWORD} characters or fewer`);
  return p;
}

async function validSiteIds(db: D1Database, ids: unknown): Promise<number[]> {
  if (!Array.isArray(ids)) bad('Choose branches from the list');
  const unique = [...new Set(ids.map(Number))];
  if (unique.some((n) => !Number.isSafeInteger(n) || n <= 0) || unique.length > 50) bad('Choose branches from the list');
  if (!unique.length) return [];
  const { results } = await db.prepare(`SELECT id FROM sites WHERE id IN (${unique.map(() => '?').join(', ')})`).bind(...unique).all<{ id: number }>();
  if (results.length !== unique.length) bad('One of those branches no longer exists');
  return unique;
}

export const admin = new Hono<AppEnv>();
admin.use('*', requireAuth);

// ---- People ----
admin.get('/users', requireCap('team.view'), async (c) => {
  const scope = teamScope(c.get('user'), 'u.site_id');
  const { results } = await c.env.DB.prepare(`${USER_SELECT} WHERE ${scope.sql} ORDER BY u.active DESC, u.name COLLATE NOCASE`)
    .bind(...scope.binds).all<UserRow>();
  return c.json({ users: results.map(presentUser) });
});

admin.put('/users/:id/face', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const db = c.env.DB;
  const person = await db.prepare('SELECT name FROM users WHERE id = ? AND active = 1').bind(id).first<{ name: string }>();
  if (!person) throw new HTTPException(404, { message: 'Active account not found' });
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
    db.prepare(`INSERT INTO attendance_faces (user_id, version, embedding) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET version = excluded.version, embedding = excluded.embedding`)
      .bind(id, crypto.randomUUID(), JSON.stringify(result.embedding)),
    db.prepare('DELETE FROM attendance_liveness WHERE user_id = ?').bind(id),
    audit(db, c.get('user'), { action: 'face.enroll', entity: 'user', entityId: id, summary: `Set face verification for ${person.name}` }),
  ]);
  return c.json({ faceEnrolled: true });
});

admin.delete('/users/:id/face', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const db = c.env.DB;
  await db.batch([
    db.prepare('DELETE FROM attendance_faces WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM attendance_liveness WHERE user_id = ?').bind(id),
    audit(db, c.get('user'), { action: 'face.remove', entity: 'user', entityId: id, summary: 'Removed attendance face reference' }),
  ]);
  return c.json({ faceEnrolled: false });
});

admin.post('/users', requireCap('users.manage'), async (c) => {
  const b = await body<{ email: string; name: string; password: string; role: Role; siteId: number | null }>(c);
  const email = text(b.email, 'Email', { max: 254 }).toLowerCase();
  const name = text(b.name, 'Name', { max: 100 });
  const pw = password(b.password);
  const role: Role = b.role === 'admin' ? 'admin' : 'staff';
  if (!EMAIL_RE.test(email)) bad('Enter a valid email');
  const db = c.env.DB;
  const siteId = b.siteId === undefined || b.siteId === null ? null : (await validSiteIds(db, [b.siteId]))[0];
  const { hash, salt } = await hashPassword(pw);
  try {
    const [inserted] = await db.batch<UserRow>([
      db.prepare('INSERT INTO users (email, name, password_hash, salt, role, site_id) VALUES (?, ?, ?, ?, ?, ?) RETURNING id, email, name, role, active, created_at, site_id, NULL AS managed')
        .bind(email, name, hash, salt, role, siteId),
      // Same transaction as the insert; the new id is looked up by the (unique) email.
      db.prepare(
        `INSERT INTO audit_log (actor_id, actor_name, action, entity, entity_id, summary, after_json)
         VALUES (?, ?, 'user.create', 'user', (SELECT id FROM users WHERE email = ?), ?, ?)`,
      ).bind(c.get('user').id, c.get('user').name, email, `Created ${role === 'admin' ? 'admin' : 'staff'} account for ${name} (${email})`, JSON.stringify({ email, name, role, siteId })),
    ]);
    return c.json({ user: presentUser(inserted.results[0]) }, 201);
  } catch (err) {
    if (String(err).includes('UNIQUE')) throw new HTTPException(409, { message: 'A user with this email already exists' });
    throw err;
  }
});

admin.patch('/users/:id', requireCap('users.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const b = await body<{ name: string; role: Role; active: boolean; password: string; siteId: number | null; managedSiteIds: number[]; reason: string }>(c);
  const db = c.env.DB;
  const before = await db.prepare(`${USER_SELECT} WHERE u.id = ?`).bind(id).first<UserRow>();
  if (!before) throw new HTTPException(404, { message: 'User not found' });

  if (id === me.id && (b.active === false || b.role === 'staff')) bad('You cannot deactivate or demote your own account');
  const stmts: D1PreparedStatement[] = [];
  const changes: string[] = [];
  const after: Record<string, unknown> = {};
  if (b.name !== undefined) {
    const name = text(b.name, 'Name', { max: 100 });
    stmts.push(db.prepare('UPDATE users SET name = ? WHERE id = ?').bind(name, id));
    changes.push(`renamed to ${name}`); after.name = name;
  }
  if (b.role !== undefined) {
    if (b.role !== 'admin' && b.role !== 'staff') bad('Invalid role');
    stmts.push(db.prepare('UPDATE users SET role = ? WHERE id = ?').bind(b.role, id));
    changes.push(b.role === 'admin' ? 'made an admin' : 'made staff'); after.role = b.role;
  }
  if (b.active !== undefined) {
    stmts.push(db.prepare('UPDATE users SET active = ? WHERE id = ?').bind(b.active ? 1 : 0, id));
    if (!b.active) stmts.push(db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id));
    changes.push(b.active ? 'reactivated' : 'deactivated'); after.active = !!b.active;
  }
  if (b.password !== undefined) {
    const { hash, salt } = await hashPassword(password(b.password));
    stmts.push(db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').bind(hash, salt, id));
    stmts.push(db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id)); // sign out everywhere after a reset
    changes.push('password reset');
  }
  if (b.siteId !== undefined) {
    const siteId = b.siteId === null ? null : (await validSiteIds(db, [b.siteId]))[0];
    stmts.push(db.prepare('UPDATE users SET site_id = ? WHERE id = ?').bind(siteId, id));
    changes.push('home branch changed'); after.siteId = siteId;
  }
  if (b.managedSiteIds !== undefined) {
    const ids = await validSiteIds(db, b.managedSiteIds);
    stmts.push(db.prepare('DELETE FROM site_managers WHERE user_id = ?').bind(id));
    for (const siteId of ids) stmts.push(db.prepare('INSERT INTO site_managers (user_id, site_id) VALUES (?, ?)').bind(id, siteId));
    changes.push(ids.length ? `manages ${ids.length} branch${ids.length === 1 ? '' : 'es'}` : 'no longer a manager'); after.managedSiteIds = ids;
  }
  if (stmts.length) {
    stmts.push(audit(db, me, {
      action: 'user.update', entity: 'user', entityId: id, summary: `${before.name}: ${changes.join(', ')}`,
      before: presentUser(before), after, reason: typeof b.reason === 'string' ? b.reason : null,
    }));
    await db.batch(stmts);
  }
  const row = await db.prepare(`${USER_SELECT} WHERE u.id = ?`).bind(id).first<UserRow>();
  return c.json({ user: presentUser(row!) });
});

// ---- Sites (allowed check-in locations) ----
admin.get('/sites', requireCap('team.view'), async (c) => {
  const { results } = await c.env.DB.prepare('SELECT id, name, lat, lng, radius_m AS radiusM FROM sites ORDER BY name').all();
  return c.json({ sites: results });
});

admin.post('/sites', requireCap('sites.manage'), async (c) => {
  const b = await body<{ name: string; lat: number; lng: number; radiusM: number }>(c);
  const name = text(b.name, 'Name', { max: 120 });
  const lat = Number(b.lat), lng = Number(b.lng), radius = Math.round(Number(b.radiusM ?? 150));
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) bad('Enter a valid latitude and longitude');
  if (!Number.isFinite(radius) || radius < 20 || radius > 5000) bad('Radius must be between 20 and 5000 metres');
  const db = c.env.DB;
  const site = await db.prepare('INSERT INTO sites (name, lat, lng, radius_m) VALUES (?, ?, ?, ?) RETURNING id, name, lat, lng, radius_m AS radiusM')
    .bind(name, lat, lng, radius).first<{ id: number }>();
  await audit(db, c.get('user'), { action: 'site.create', entity: 'site', entityId: site!.id, summary: `Added work location ${name} (${radius} m)`, after: site }).run();
  return c.json({ site }, 201);
});

admin.delete('/sites/:id', requireCap('sites.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const db = c.env.DB;
  const site = await db.prepare('SELECT id, name, lat, lng, radius_m AS radiusM FROM sites WHERE id = ?').bind(id).first<{ name: string }>();
  if (!site) return c.json({ ok: true });
  await db.batch([
    db.prepare('DELETE FROM sites WHERE id = ?').bind(id),
    audit(db, c.get('user'), { action: 'site.delete', entity: 'site', entityId: id, summary: `Removed work location ${site.name}`, before: site }),
  ]);
  return c.json({ ok: true });
});

// ---- Settings: timezone and attendance rules ----
admin.get('/settings', requireCap('team.view'), async (c) => {
  const policy = await getPolicy(c.env);
  return c.json({ timezone: policy.timezone, rules: policy.rules });
});

admin.put('/settings', requireCap('settings.manage'), async (c) => {
  const b = await body<{ timezone: string; rules: Record<string, unknown> }>(c);
  const before = await getPolicy(c.env);
  const db = c.env.DB;
  const stmts: D1PreparedStatement[] = [];
  const after: Record<string, unknown> = {};
  if (b.timezone !== undefined) {
    const tz = String(b.timezone).trim();
    if (!isValidTimezone(tz)) bad('Unknown timezone');
    stmts.push(db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(tz));
    after.timezone = tz;
  }
  if (b.rules !== undefined) {
    if (typeof b.rules !== 'object' || b.rules === null) bad('Invalid rules');
    let rules;
    try { rules = validateRules(b.rules, before.rules); } catch (e) { bad((e as Error).message); }
    stmts.push(db.prepare("INSERT INTO settings (key, value) VALUES ('rules', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(rules)));
    after.rules = rules;
  }
  if (!stmts.length) bad('Nothing to save');
  stmts.push(audit(db, c.get('user'), {
    action: 'settings.update', entity: 'settings',
    summary: [after.timezone && `Timezone set to ${after.timezone}`, after.rules && 'Attendance rules updated'].filter(Boolean).join('; '),
    before: { timezone: before.timezone, rules: before.rules }, after,
  }));
  await db.batch(stmts);
  forgetPolicy();
  const policy = await getPolicy(c.env);
  return c.json({ timezone: policy.timezone, rules: policy.rules });
});

// ---- Attendance ----
admin.get('/attendance', requireCap('team.view'), async (c) => {
  const policy = await getPolicy(c.env);
  const q = c.req.query('date');
  const date = isValidDate(q) ? q : dateInTimezone(new Date(), policy.timezone);
  const db = c.env.DB;
  const scope = teamScope(c.get('user'), 'u.site_id');
  const [{ results: rows }, { results: users }] = await Promise.all([
    db.prepare(
      `SELECT a.*, s.name AS site_name, u.name AS user_name, u.email AS user_email
       FROM attendance a JOIN users u ON u.id = a.user_id LEFT JOIN sites s ON s.id = a.site_id
       WHERE a.date = ? AND ${scope.sql} ORDER BY a.checked_in_at`,
    ).bind(date, ...scope.binds).all<AttendanceRow & { site_name: string | null; user_name: string; user_email: string }>(),
    db.prepare(`SELECT u.id, u.name, u.email FROM users u WHERE u.active = 1 AND ${scope.sql} ORDER BY u.name COLLATE NOCASE`)
      .bind(...scope.binds).all<{ id: number; name: string; email: string }>(),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const present = rows.map((r) => ({ user: { id: r.user_id, name: r.user_name, email: r.user_email }, record: presentRecord(r, policy, now) }));
  const presentIds = new Set(rows.map((r) => r.user_id));
  const absent = users.filter((u) => !presentIds.has(u.id));
  return c.json({
    date, timezone: policy.timezone, rules: policy.rules, present, absent,
    summary: {
      present: present.length, absent: absent.length,
      late: present.filter((p) => p.record.status.late).length,
      missedCheckout: present.filter((p) => p.record.status.missedCheckout).length,
    },
  });
});

/** Fixes a person's times (e.g. a forgotten clock-out). A reason is required and kept in the audit history. */
admin.patch('/attendance/:id', requireCap('attendance.correct'), async (c) => {
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const b = await body<{ checkedInAt: number; checkedOutAt: number | null; reason: string }>(c);
  const reason = text(b.reason, 'Reason', { min: 5, max: 300 });
  const db = c.env.DB;
  const row = await db.prepare('SELECT a.*, u.name AS user_name, u.site_id AS user_site FROM attendance a JOIN users u ON u.id = a.user_id WHERE a.id = ?')
    .bind(id).first<AttendanceRow & { user_name: string; user_site: number | null }>();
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
  const [updated] = await db.batch<AttendanceRow>([
    db.prepare('UPDATE attendance SET checked_in_at = ?, checked_out_at = ?, corrected_at = ? WHERE id = ? RETURNING *').bind(inAt, outAt, now, id),
    audit(db, me, {
      action: 'attendance.correct', entity: 'attendance', entityId: id,
      summary: `Corrected ${row.user_name}’s ${row.date}: in ${fmt(row.checked_in_at)} → ${fmt(inAt)}, out ${fmt(row.checked_out_at)} → ${fmt(outAt)}`,
      before: { checkedInAt: row.checked_in_at, checkedOutAt: row.checked_out_at }, after: { checkedInAt: inAt, checkedOutAt: outAt }, reason,
    }),
  ]);
  const site = row.site_id ? await db.prepare('SELECT name FROM sites WHERE id = ?').bind(row.site_id).first<{ name: string }>() : null;
  return c.json({ record: presentRecord({ ...updated.results[0], site_name: site?.name ?? null }, policy, now) });
});

admin.get('/photo/:id', requireCap('team.view'), async (c) => {
  const row = await c.env.DB.prepare(`SELECT a.photo_key, a.checkout_photo_key, a.checked_out_at, u.site_id
    FROM attendance a JOIN users u ON u.id = a.user_id WHERE a.id = ?`)
    .bind(idParam(c.req.param('id'))).first<Pick<AttendanceRow, 'photo_key' | 'checkout_photo_key' | 'checked_out_at' | 'site_id'>>();
  const me = c.get('user');
  if (!row || (me.access !== 'admin' && !(row.site_id !== null && me.managedSiteIds.includes(row.site_id)))) throw new HTTPException(404, { message: 'Photo not found' });
  return attendancePhoto(c, row);
});

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

admin.get('/export.csv', requireCap('attendance.export'), async (c) => {
  const from = c.req.query('from'), to = c.req.query('to');
  if (!isValidDate(from) || !isValidDate(to) || from > to) bad('Choose a valid date range');
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 366) bad('Export at most one year at a time');
  const policy = await getPolicy(c.env);
  const db = c.env.DB;
  const me = c.get('user');
  const scope = teamScope(me, 'u.site_id');
  const { results } = await db.prepare(
    `SELECT a.*, u.name AS user_name, u.email AS user_email, s.name AS site_name
     FROM attendance a JOIN users u ON u.id = a.user_id LEFT JOIN sites s ON s.id = a.site_id
     WHERE a.date BETWEEN ? AND ? AND ${scope.sql} ORDER BY a.date, u.name COLLATE NOCASE`,
  ).bind(from, to, ...scope.binds).all<AttendanceRow & { user_name: string; user_email: string; site_name: string | null }>();
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: policy.timezone, hour: '2-digit', minute: '2-digit' });
  const now = Math.floor(Date.now() / 1000);
  const lines = [
    ['Date', 'Check-in time', 'Check-out time', 'Work hours', 'Day type', 'Late (min)', 'Left early (min)', 'Overtime (min)', 'Missed check-out', 'Corrected', 'Name', 'Email', 'Site', 'Distance (m)', 'GPS accuracy (m)', 'Face score'].join(','),
    ...results.map((r) => {
      const p = presentRecord(r, policy, now);
      return [
        r.date, time.format(new Date(r.checked_in_at * 1000)),
        r.checked_out_at ? time.format(new Date(r.checked_out_at * 1000)) : '',
        p.workMinutes === null ? '' : (p.workMinutes / 60).toFixed(2),
        p.status.dayType ?? '', p.status.lateMinutes || '', p.status.earlyLeaveMinutes || '', p.status.overtimeMinutes || '',
        p.status.missedCheckout ? 'yes' : '', p.corrected ? 'yes' : '',
        r.user_name, r.user_email, r.site_name, Math.round(r.distance_m), Math.round(r.accuracy_m), r.face_score.toFixed(2),
      ].map(csvCell).join(',');
    }),
  ];
  await audit(db, me, { action: 'attendance.export', entity: 'export', summary: `Exported ${results.length} attendance records, ${from} to ${to}`, after: { from, to, rows: results.length } }).run();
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
  const where: string[] = [];
  const binds: (string | number)[] = [];
  if (entity) { where.push('entity = ?'); binds.push(entity); }
  const entityId = Number(c.req.query('entityId') ?? 0);
  if (entityId > 0) { where.push('entity_id = ?'); binds.push(entityId); }
  if (Number.isSafeInteger(before) && before > 0) { where.push('id < ?'); binds.push(before); }
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 51`,
  ).bind(...binds).all<AuditRow>();
  const page = results.slice(0, 50);
  return c.json({ entries: page.map(presentAudit), next: results.length > 50 ? page[page.length - 1].id : null });
});

admin.get('/system', requireCap('audit.view'), async (c) => {
  const db = c.env.DB;
  const policy = await getPolicy(c.env);
  const now = Math.floor(Date.now() / 1000);
  const [health, counts] = await Promise.all([
    healthReport(c.env),
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM users WHERE active = 1) AS activeUsers,
              (SELECT COUNT(*) FROM sessions WHERE expires_at > ?) AS sessions,
              (SELECT COUNT(*) FROM attendance WHERE checked_out_at IS NULL AND checked_in_at < ?) AS missedCheckouts,
              (SELECT COUNT(*) FROM login_failures WHERE at > ?) AS failedLogins24h,
              (SELECT COUNT(*) FROM audit_log WHERE at > ?) AS changes24h`,
    ).bind(now, now - policy.rules.maxOpenHours * 3600, now - 86_400, now - 86_400).first(),
  ]);
  return c.json({ health, counts, checkedAt: now * 1000 });
});

