import type { AccessLevel } from './api';

export function attendanceForDate<T extends { date: string }>(response: T | undefined, date: string): T | undefined {
  return response?.date === date ? response : undefined;
}

export function canEditAttendance(access: AccessLevel, viewerId: number | undefined, personId: number) {
  return access === 'admin' || (access === 'manager' && viewerId !== personId);
}
