import { Capacitor } from '@capacitor/core';
import { accessOf, type User } from './api';

export const DASHBOARD_HOME = '/dashboard/';

// Both sign-in and returning sessions open the attendance app on Android, including for owners.
export function landingFor(user: Pick<User, 'role' | 'access'>): string {
  if (Capacitor.isNativePlatform()) return '/attendance/';
  return accessOf(user) === 'admin' ? DASHBOARD_HOME : '/';
}

/**
 * Go to an address, loading the page afresh when it crosses between the phone app and the dashboard. Each has its own
 * stylesheet, and an in-app move would leave the other one's styles on the page.
 */
export function goTo(path: string, replaceInApp: (path: string) => void) {
  const inDashboard = (p: string) => p.startsWith(DASHBOARD_HOME);
  if (inDashboard(path) === inDashboard(window.location.pathname)) replaceInApp(path);
  else window.location.replace(path);
}
