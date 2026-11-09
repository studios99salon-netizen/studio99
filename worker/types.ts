export type Role = 'admin' | 'staff';
/** Effective access: owners/admins see everything, managers see their branches, staff see themselves. */
export type AccessLevel = 'admin' | 'manager' | 'staff';

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  /** Home branch, used to decide which managers oversee this person. */
  siteId: number | null;
  /** Branches this person manages (empty unless they are a manager). */
  managedSiteIds: number[];
  access: AccessLevel;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: SessionUser; tokenHash: string; requestId: string };
};
