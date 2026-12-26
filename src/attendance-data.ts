'use client';

import useSWR from 'swr';
import type { AttendanceRecord, Rules } from './api';

/** `basic`: one selfie checked by on-device face detection. `verified`: server liveness and face match. */
export type FaceCheckMode = 'basic' | 'verified';
/** `timezone` is the salon's, so times read the same on every phone and on the admin screens. */
/** `faceEnrolled`: the person has a face reference for the active mode (their own face scan in basic mode). */
export interface TodayAttendance { usualHours?: { start: string; end: string } | null; date: string; timezone?: string; record: AttendanceRecord | null; rules?: Rules; faceCheck?: FaceCheckMode; faceEnrolled?: boolean; /** Signed in with the owner's test code. */ test?: boolean }
export function useTodayAttendance(enabled = true) {
  return useSWR<TodayAttendance, Error>(enabled ? '/api/attendance/today' : null);
}
export const HISTORY_KEY = '/api/attendance/me';
export type AttendanceWeek = { today: string; from: string; records: AttendanceRecord[]; timezone: string };
export function useAttendanceHistory(enabled = true) {
  return useSWR<AttendanceWeek, Error>(enabled ? HISTORY_KEY : null, {
    keepPreviousData: false, refreshInterval: 300_000, revalidateOnFocus: true,
  });
}
