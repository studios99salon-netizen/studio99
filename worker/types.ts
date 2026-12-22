import type { Consent } from '../src/consent';

export type Role = 'admin' | 'staff';
/** Effective access: owners/admins see everything, managers see their branches, staff see themselves. */
export type AccessLevel = 'admin' | 'manager' | 'staff';

export interface SessionUser {
  usualHours?: { start: string; end: string };
  id: number;
  email: string;
  /** Their sign-in name; null for someone who signs in with their email. */
  username: string | null;
  name: string;
  role: Role;
  /** Home branch, used to decide which managers oversee this person. */
  siteId: number | null;
  /** Branches this person manages (empty unless they are a manager). */
  managedSiteIds: number[];
  access: AccessLevel;
  /** What they agreed to in onboarding; the app shows onboarding until it is complete. */
  consent: Consent;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: SessionUser; tokenHash: string; requestId: string };
};
