// Permission engine: one place that decides who may do what, and over whose records.
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type { AccessLevel, AppEnv, Role, SessionUser } from './types';

export type Capability =
  | 'team.view' // see team attendance, people list (scoped)
  | 'requests.review' // approve or decline requests (scoped)
  | 'tasks.manage' // create, assign and delete tasks (scoped)
  | 'attendance.correct' // fix check-in/out times with a reason (scoped)
  | 'attendance.export' // download CSV exports (scoped)
  | 'users.manage' // create people, reset passwords, change roles and branches
  | 'compensation.manage' // set pay and targets and view individual compensation
  | 'sites.manage' // add or remove work locations
  | 'settings.manage' // timezone and attendance rules
  | 'audit.view'; // read the audit history

const MANAGER_CAPS: ReadonlySet<Capability> = new Set(['team.view', 'requests.review', 'tasks.manage', 'attendance.correct', 'attendance.export']);

export function accessLevel(role: Role, managedSiteIds: number[]): AccessLevel {
  if (role === 'admin') return 'admin';
  return managedSiteIds.length ? 'manager' : 'staff';
}

export function can(user: SessionUser, cap: Capability): boolean {
  if (user.access === 'admin') return true;
  return user.access === 'manager' && MANAGER_CAPS.has(cap);
}

export const requireCap = (cap: Capability) => createMiddleware<AppEnv>(async (c, next) => {
  if (!can(c.get('user'), cap)) {
    throw new HTTPException(403, { message: c.get('user').access === 'staff' ? 'Managers and admins only' : 'Admins only' });
  }
  await next();
});

/**
 * SQL that limits rows to the people this user oversees. `siteColumn` is the person's home-branch
 * column (e.g. "u.site_id"). Admins get no restriction; people without a branch are admin-only.
 */
export function teamScope(user: SessionUser, siteColumn: string): { sql: string; binds: number[] } {
  if (user.access === 'admin') return { sql: '1 = 1', binds: [] };
  if (!user.managedSiteIds.length) return { sql: '0 = 1', binds: [] };
  return { sql: `${siteColumn} IN (${user.managedSiteIds.map(() => '?').join(', ')})`, binds: user.managedSiteIds };
}

/** Whether this user oversees someone whose home branch is `siteId`. */
export function oversees(user: SessionUser, siteId: number | null): boolean {
  if (user.access === 'admin') return true;
  return siteId !== null && user.managedSiteIds.includes(siteId);
}

/** Throws 404 (not 403) for people outside the caller's scope, so existence is not revealed. */
export async function assertOversees(db: D1Database, user: SessionUser, personId: number): Promise<{ id: number; name: string; site_id: number | null }> {
  const person = await db.prepare('SELECT id, name, site_id FROM users WHERE id = ?').bind(personId).first<{ id: number; name: string; site_id: number | null }>();
  if (!person || !oversees(user, person.site_id)) throw new HTTPException(404, { message: 'Not found' });
  return person;
}

export function parseManaged(raw: string | null | undefined): number[] {
  return raw ? raw.split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : [];
}
