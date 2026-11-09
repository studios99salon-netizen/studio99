'use client';

import useSWR from 'swr';
import type { AttendanceRecord, Rules } from './api';

/** `basic`: one selfie checked by on-device face detection. `verified`: server liveness and face match. */
export type FaceCheckMode = 'basic' | 'verified';
export interface TodayAttendance { date: string; record: AttendanceRecord | null; rules?: Rules; faceCheck?: FaceCheckMode }
export function useTodayAttendance(enabled = true) {
  return useSWR<TodayAttendance, Error>(enabled ? '/api/attendance/today' : null);
}
export function useAttendanceHistory(month: string, enabled = true) {
  return useSWR<{ records: AttendanceRecord[] }, Error>(enabled ? `/api/attendance/me?month=${month}` : null, { keepPreviousData: false });
}
