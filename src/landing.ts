import { Capacitor } from '@capacitor/core';
import { accessOf, type User } from './api';

/**
 * Studio99 has one address and one sign-in page (/login/). Where people land after signing in, and on the home page:
 * owners go to the dashboard everywhere; managers go to it in a browser but to the staff app inside the Android app,
 * because they clock in there (the home page sends anyone whose landing isn't "/" away from it); staff go to the staff app.
 */
export const DASHBOARD_HOME = '/dashboard/';

export function landingFor(user: Pick<User, 'role' | 'access'>): string {
  const access = accessOf(user);
  if (access === 'admin') return DASHBOARD_HOME;
  return access === 'manager' && !Capacitor.isNativePlatform() ? DASHBOARD_HOME : '/';
}
