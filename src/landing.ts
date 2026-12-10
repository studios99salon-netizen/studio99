import { accessOf, type User } from './api';

/**
 * Studio99 has one address and one sign-in page (/login/). Where people land after signing in, and on the home page:
 * the owner (admin accounts) goes to the dashboard everywhere; branch managers and staff go to the staff app, where
 * managers clock in and have their team screens. The dashboard is the owner's alone (the home page sends anyone whose
 * landing isn't "/" away from it).
 */
export const DASHBOARD_HOME = '/dashboard/';

export function landingFor(user: Pick<User, 'role' | 'access'>): string {
  return accessOf(user) === 'admin' ? DASHBOARD_HOME : '/';
}
