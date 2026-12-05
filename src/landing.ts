import { Capacitor } from '@capacitor/core';
import { accessOf, type User } from './api';

/**
 * Studio99 has one address and one sign-in page (/login/). Where people land after signing in, and on the home page:
 * owners and managers in a browser go to the dashboard; staff, and everyone inside the Android app, go to the staff app.
 */
export const DASHBOARD_HOME = '/dashboard/';

export function landingFor(user: Pick<User, 'role' | 'access'>): string {
  return !Capacitor.isNativePlatform() && accessOf(user) !== 'staff' ? DASHBOARD_HOME : '/';
}
