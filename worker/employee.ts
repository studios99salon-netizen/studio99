import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireCap } from './access';
import { audit } from './audit';
import { requireAuth } from './auth';
import { hashPassword, sha256Hex } from './crypto';
import { sensitiveRateLimit, text } from './protect';
import type { AppEnv } from './types';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVITE_SECONDS = 7 * 86_400;
const nowSeconds = () => Math.floor(Date.now() / 1000);

function employeeEmail(value: unknown) {
  const email = text(value, 'Email', { max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HTTPException(400, { message: 'Enter a valid email' });
  return email;
}

function inviteCode(value: unknown) {
  const code = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{32}$/.test(code)) throw new HTTPException(400, { message: 'Enter your 32-character invite code' });
  return code;
}

export const employee = new Hono<AppEnv>();

employee.post('/register', sensitiveRateLimit('login'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const email = employeeEmail(body?.email);
  const name = text(body?.name, 'Name', { max: 100 });
  const codeHash = await sha256Hex(inviteCode(body?.code));
  const password = body?.password;
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new HTTPException(400, { message: 'Password must be 8 to 128 characters' });
  }
  const db = c.env.DB;
  const invite = await db.prepare('SELECT 1 FROM employee_invites WHERE email = ? AND code_hash = ? AND expires_at > ?')
    .bind(email, codeHash, nowSeconds()).first();
  if (!invite) throw new HTTPException(422, { message: 'This invitation is invalid, expired, or already used. Check your email and code.' });

  const { hash, salt } = await hashPassword(password);
  const now = nowSeconds();
  try {
    const [created] = await db.batch([
      db.prepare(`INSERT INTO users (email, name, password_hash, salt, role, site_id)
        SELECT email, ?, ?, ?, 'staff', site_id FROM employee_invites WHERE email = ? AND code_hash = ? AND expires_at > ?`)
        .bind(name, hash, salt, email, codeHash, now),
      db.prepare('DELETE FROM employee_invites WHERE email = ? AND code_hash = ? AND expires_at > ?').bind(email, codeHash, now),
    ]);
    if (!created.meta.changes) throw new HTTPException(422, { message: 'This invitation is invalid, expired, or already used.' });
  } catch (err) {
    if (String(err).includes('UNIQUE')) throw new HTTPException(409, { message: 'This email already has an account. Sign in to continue.' });
    throw err;
  }
  return c.json({ ok: true }, 201);
});

employee.get('/profile', requireAuth, async (c) => {
  const user = c.get('user');
  const profile = await c.env.DB.prepare(`SELECT u.phone, s.name AS branch FROM users u
    LEFT JOIN sites s ON s.id = u.site_id WHERE u.id = ?`).bind(user.id).first<{ phone: string; branch: string | null }>();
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
  await c.env.DB.prepare('UPDATE users SET name = ?, phone = ? WHERE id = ?').bind(name, phone, user.id).run();
  c.header('Cache-Control', 'no-store');
  return c.json({ user: { ...user, name }, phone });
});

export const inviteAdmin = new Hono<AppEnv>();

inviteAdmin.put('/employee-invites', requireAuth, requireCap('users.manage'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const email = employeeEmail(body?.email);
  const codeHash = await sha256Hex(inviteCode(body?.code));
  const siteId = body?.siteId ?? null;
  const db = c.env.DB;
  if (siteId !== null && (!Number.isSafeInteger(siteId) || !await db.prepare('SELECT id FROM sites WHERE id = ?').bind(siteId).first())) {
    throw new HTTPException(400, { message: 'Choose a valid branch' });
  }

  const expiresAt = nowSeconds() + INVITE_SECONDS;
  const [saved] = await db.batch([
    db.prepare(`INSERT INTO employee_invites (email, code_hash, site_id, expires_at)
      SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = ?)
      ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, site_id = excluded.site_id, expires_at = excluded.expires_at`)
      .bind(email, codeHash, siteId, expiresAt, email),
    db.prepare(`INSERT INTO audit_log (actor_id, actor_name, action, entity, summary)
      SELECT ?, ?, 'user.invite', 'user', ? WHERE changes() = 1`)
      .bind(c.get('user').id, c.get('user').name, `Issued an employee invite for ${email}`.slice(0, 300)),
  ]);
  if (!saved.meta.changes) throw new HTTPException(409, { message: 'A user with this email already exists' });
  return c.json({ expiresAt: expiresAt * 1000 });
});

inviteAdmin.delete('/employee-invites', requireAuth, requireCap('users.manage'), async (c) => {
  const email = employeeEmail(c.req.query('email'));
  const db = c.env.DB;
  await db.batch([
    db.prepare('DELETE FROM employee_invites WHERE email = ?').bind(email),
    audit(db, c.get('user'), { action: 'user.invite.revoke', entity: 'user', summary: `Revoked the employee invite for ${email}` }),
  ]);
  return c.json({ ok: true });
});
