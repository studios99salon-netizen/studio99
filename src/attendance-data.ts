'use client';

import useSWR from 'swr';
import type { AttendanceRecord, Rules } from './api';

/** `basic`: one selfie checked by on-device face detection. `verified`: server liveness and face match. */
export type FaceCheckMode = 'basic' | 'verified';
/** `timezone` is the salon's, so times read the same on every phone and on the admin screens. */
export interface TodayAttendance { date: string; timezone?: string; record: AttendanceRecord | null; rules?: Rules; faceCheck?: FaceCheckMode }
export function useTodayAttendance(enabled = true) {
  return useSWR<TodayAttendance, Error>(enabled ? '/api/attendance/today' : null);
}
export function useAttendanceHistory(month: string, enabled = true) {
  return useSWR<{ records: AttendanceRecord[]; timezone?: string }, Error>(enabled ? `/api/attendance/me?month=${month}` : null, { keepPreviousData: false });
}
