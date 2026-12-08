// Attendance rules engine. Pure functions: given a day's record, the work rules and the timezone,
// decide lateness, early leave, overtime, the kind of day worked and missed check-outs.
// Every screen, export and report reads these results, so the numbers always agree.

import { dateInTimezone } from './geo';

export interface Rules {
  /** Local shift start, "HH:MM". */
  shiftStart: string;
  /** Local shift end, "HH:MM". Earlier than the start means the shift runs past midnight. */
  shiftEnd: string;
  /** Arriving within this many minutes of the start is still on time. */
  graceMinutes: number;
  /** Worked at least this long counts as a half day. */
  halfDayMinutes: number;
  /** Worked at least this long counts as a full day. */
  fullDayMinutes: number;
  /** A shift left open longer than this is a missed check-out, and can no longer be clocked out. */
  maxOpenHours: number;
}

export const DEFAULT_RULES: Rules = {
  shiftStart: '10:00',
  shiftEnd: '19:00',
  graceMinutes: 10,
  halfDayMinutes: 240,
  fullDayMinutes: 480,
  maxOpenHours: 16,
};

export type DayType = 'full' | 'half' | 'short';

export interface DayResult {
  late: boolean;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  workMinutes: number | null;
  dayType: DayType | null;
  open: boolean;
  missedCheckout: boolean;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Length of the configured shift in minutes (overnight shifts wrap past midnight). */
function shiftMinutes(rules: Rules): number {
  const length = minutesOf(rules.shiftEnd) - minutesOf(rules.shiftStart);
  return length > 0 ? length : length + 1440;
}

/** Checks untrusted input and returns complete rules, or throws a message suitable for the user. */
export function validateRules(input: Partial<Record<keyof Rules, unknown>>, base: Rules = DEFAULT_RULES): Rules {
  const out: Rules = { ...base };
  for (const key of ['shiftStart', 'shiftEnd'] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'string' || !TIME_RE.test(input[key] as string)) throw new Error('Shift times must look like 09:30');
    out[key] = input[key] as string;
  }
  const ints: [keyof Rules, number, number, string][] = [
    ['graceMinutes', 0, 120, 'Grace period must be 0–120 minutes'],
    ['halfDayMinutes', 30, 1440, 'Half day must be 30–1440 minutes'],
    ['fullDayMinutes', 60, 1440, 'Full day must be 60–1440 minutes'],
    ['maxOpenHours', 4, 24, 'Open shift limit must be 4–24 hours'],
  ];
  for (const [key, min, max, message] of ints) {
    if (input[key] === undefined) continue;
    const n = Number(input[key]);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(message);
    (out[key] as number) = n;
  }
  if (out.shiftStart === out.shiftEnd) throw new Error('The shift must start and end at different times');
  if (out.halfDayMinutes >= out.fullDayMinutes) throw new Error('A half day must be shorter than a full day');
  return out;
}

// Building an Intl.DateTimeFormat costs far more than using one, and every attendance record needs several, so one
// is kept per timezone for the life of the isolate. A list of a year's records used to take seconds of CPU.
const wallClocks = new Map<string, Intl.DateTimeFormat>();
function wallClock(timeZone: string): Intl.DateTimeFormat {
  let f = wallClocks.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    wallClocks.set(timeZone, f);
  }
  return f;
}

/** Offset of `timeZone` from UTC at instant `ms`, in milliseconds. */
function tzOffset(ms: number, timeZone: string): number {
  const parts = wallClock(timeZone).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return wall - Math.floor(ms / 1000) * 1000;
}

/** Epoch seconds of a local wall-clock time ("YYYY-MM-DD", "HH:MM") in `timeZone`, correct across DST changes. */
export function zonedEpoch(ymd: string, hhmm: string, timeZone: string, addDays = 0): number {
  const [y, m, d] = ymd.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d + addDays, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));
  const first = guess - tzOffset(guess, timeZone);
  return Math.round((guess - tzOffset(first, timeZone)) / 1000);
}

export function correctedAttendanceTimes(
  record: { date: string; checkedInAt: number; checkedOutAt: number | null },
  edit: { checkIn?: string; checkOut?: string },
  timezone: string,
  rules: Pick<Rules, 'shiftStart' | 'shiftEnd'>,
) {
  let checkedInAt = record.checkedInAt;
  if (edit.checkIn !== undefined) {
    const sameDay = zonedEpoch(record.date, edit.checkIn, timezone) * 1000;
    const nextDay = zonedEpoch(record.date, edit.checkIn, timezone, 1) * 1000;
    const overnight = minutesOf(rules.shiftEnd) <= minutesOf(rules.shiftStart);
    const storedDay = dateInTimezone(new Date(record.checkedInAt), timezone);
    const canUseNextDay = overnight || storedDay === dateInTimezone(new Date(nextDay), timezone);
    const isCloser = Math.abs(nextDay - record.checkedInAt) < Math.abs(sameDay - record.checkedInAt);
    checkedInAt = canUseNextDay && isCloser ? nextDay : sameDay;
  }
  let checkedOutAt = record.checkedOutAt;
  if (edit.checkOut !== undefined) {
    if (!edit.checkOut) {
      checkedOutAt = null;
    } else {
      const inDate = new Date(checkedInAt);
      const parts = wallClock(timezone).formatToParts(inDate);
      const hour = Number(parts.find((p) => p.type === 'hour')?.value);
      const minute = Number(parts.find((p) => p.type === 'minute')?.value);
      const inTime = hour * 60 + minute;
      const outTime = minutesOf(edit.checkOut);
      checkedOutAt = outTime === inTime ? checkedInAt
        : zonedEpoch(dateInTimezone(inDate, timezone), edit.checkOut, timezone, outTime < inTime ? 1 : 0) * 1000;
    }
  }
  return { checkedInAt, checkedOutAt };
}

/**
 * The attendance day (YYYY-MM-DD) that instant `at` belongs to. With a shift that runs past midnight, the hours
 * before it ends still belong to the day it started, so a late arrival at 00:30 is not dated to tomorrow's shift.
 */
export function shiftDate(at: Date, rules: Rules, timeZone: string): string {
  const date = dateInTimezone(at, timeZone);
  if (minutesOf(rules.shiftEnd) > minutesOf(rules.shiftStart)) return date;
  const sinceMidnight = Math.floor(at.getTime() / 1000) - zonedEpoch(date, '00:00', timeZone);
  if (sinceMidnight >= minutesOf(rules.shiftEnd) * 60) return date;
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** Evaluates one attendance day. Times are epoch seconds; `date` is the local day the shift started. */
export function evaluateDay(
  r: { date: string; checkedIn: number; checkedOut: number | null },
  rules: Rules,
  timeZone: string,
  now: number,
): DayResult {
  const overnight = minutesOf(rules.shiftEnd) <= minutesOf(rules.shiftStart);
  const start = zonedEpoch(r.date, rules.shiftStart, timeZone);
  const end = zonedEpoch(r.date, rules.shiftEnd, timeZone, overnight ? 1 : 0);
  const lateBy = r.checkedIn - start;
  const late = lateBy > rules.graceMinutes * 60;
  const open = r.checkedOut === null;
  const missedCheckout = open && now - r.checkedIn > rules.maxOpenHours * 3600;
  if (open) {
    return { late, lateMinutes: late ? Math.round(lateBy / 60) : 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, workMinutes: null, dayType: null, open, missedCheckout };
  }
  const out = r.checkedOut as number;
  const workMinutes = Math.max(0, Math.round((out - r.checkedIn) / 60));
  return {
    late,
    lateMinutes: late ? Math.round(lateBy / 60) : 0,
    earlyLeaveMinutes: out < end ? Math.round((end - out) / 60) : 0,
    overtimeMinutes: Math.max(0, workMinutes - shiftMinutes(rules)),
    workMinutes,
    dayType: workMinutes >= rules.fullDayMinutes ? 'full' : workMinutes >= rules.halfDayMinutes ? 'half' : 'short',
    open,
    missedCheckout,
  };
}
