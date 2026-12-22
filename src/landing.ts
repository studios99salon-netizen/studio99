import { Capacitor } from '@capacitor/core';
import { accessOf, type User } from './api';

export const DASHBOARD_HOME = '/dashboard/';

// Both sign-in and returning sessions open the attendance app on Android, including for owners.
export function landingFor(user: Pick<User, 'role' | 'access'>): string {
  return !Capacitor.isNativePlatform() && accessOf(user) === 'admin' ? DASHBOARD_HOME : '/';
}
