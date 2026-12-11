// Permission engine: one place that decides who may do what, and over whose records.
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type { Database } from './db';
import type { Filter } from './mongo';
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
  | 'audit.view' // read the audit history
  | 'history.manage' // undo changes from the journal, freeze and unfreeze records
  | 'invoices.manage'; // make, cancel and export customer invoices, and keep the price list

const MANAGER_CAPS: ReadonlySet<Capability> = new Set(['team.view', 'requests.review', 'tasks.manage', 'attendance.correct', 'attendance.export']);

export function accessLevel(role: Role, managedSiteIds: number[]): AccessLevel {
  if (role === 'admin') return 'admin';
  return managedSiteIds.length ? 'manager' : 'staff';
}

function can(user: SessionUser, cap: Capability): boolean {
  if (user.access === 'admin') return true;
  return user.access === 'manager' && MANAGER_CAPS.has(cap);
}

export const requireCap = (cap: Capability) => createMiddleware<AppEnv>(async (c, next) => {
  if (!can(c.get('user'), cap)) {
    throw new HTTPException(403, { message: c.get('user').access === 'staff' ? 'Managers and admins only' : 'Admins only' });
  }
  await next();
});

/** Mongo filter on `users` for the people this user oversees. Admins: everyone; people without a branch are admin-only. */
export function teamFilter(user: SessionUser): Filter {
  if (user.access === 'admin') return {};
  return { site_id: { $in: user.managedSiteIds } };
}

/** Ids of the people this user oversees, or null for "everyone" (admins). */
export async function teamUserIds(db: Database, user: SessionUser): Promise<number[] | null> {
  if (user.access === 'admin') return null;
  if (!user.managedSiteIds.length) return [];
  return db.users.distinct<number>('_id', teamFilter(user));
}

/** Limits a query on records with a `user_id` to the given people (null = no limit). */
export const forUsers = (ids: number[] | null, field = 'user_id'): Filter => (ids === null ? {} : { [field]: { $in: ids } });

/** Whether this user oversees someone whose home branch is `siteId`. */
export function oversees(user: SessionUser, siteId: number | null): boolean {
  if (user.access === 'admin') return true;
  return siteId !== null && user.managedSiteIds.includes(siteId);
}

/** Throws 404 (not 403) for people outside the caller's scope, so existence is not revealed. */
export async function assertOversees(db: Database, user: SessionUser, personId: number): Promise<{ id: number; name: string; site_id: number | null }> {
  const person = await db.users.findOne({ _id: personId });
  if (!person || !oversees(user, person.site_id)) throw new HTTPException(404, { message: 'Not found' });
  return { id: person.id, name: person.name, site_id: person.site_id };
}
