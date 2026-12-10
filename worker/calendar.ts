// Work calendar engine. Pure functions: which days the salon is open (weekly days off and holidays), which work rules
// applied on a given day, and how one person's month breaks down into present, leave, absent and days off.
// The day view, employee profiles and the payroll export all read these, so a past date always reads the same.

import type { Rules } from './rules';

export interface Holiday { date: string; name: string }
export interface WorkCalendar {
  /** Days the salon is closed every week: 0 = Sunday … 6 = Saturday. */
  weeklyOff: number[];
  holidays: Holiday[];
}
/** The rules that applied from `from` (YYYY-MM-DD) until the next entry's date. */
export interface RulesPeriod { from: string; rules: Rules }

export const EMPTY_CALENDAR: WorkCalendar = { weeklyOff: [], holidays: [] };
export const MAX_HOLIDAYS = 100;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const validDate = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** Checks untrusted input; throws a message suitable for the user. */
export function validateCalendar(input: unknown): WorkCalendar {
  const v = (input ?? {}) as Partial<Record<keyof WorkCalendar, unknown>>;
  const weeklyOff = v.weeklyOff ?? [];
  if (!Array.isArray(weeklyOff) || weeklyOff.some((d) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6)) throw new Error('Choose days off from the week');
  if (weeklyOff.length > 6) throw new Error('The salon must be open at least one day a week');
  const holidays = v.holidays ?? [];
  if (!Array.isArray(holidays)) throw new Error('Holidays must be a list');
  if (holidays.length > MAX_HOLIDAYS) throw new Error(`Add up to ${MAX_HOLIDAYS} holidays`);
  const seen = new Set<string>();
  const list = holidays.map((h: Partial<Holiday> | null) => {
    if (!validDate(h?.date)) throw new Error('Each holiday needs a valid date');
    const name = typeof h?.name === 'string' ? h.name.trim() : '';
    if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('Give each holiday a name of up to 60 characters');
    if (seen.has(h!.date!)) throw new Error(`${h!.date} is listed twice`);
    seen.add(h!.date!);
    return { date: h!.date!, name };
  });
  return { weeklyOff: [...new Set(weeklyOff as number[])].sort(), holidays: list.sort((a, b) => a.date.localeCompare(b.date)) };
}

export const weekday = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay();

/** Why the salon is closed on `ymd` ("Diwali", "Weekly day off (Tuesday)"), or null when it is open. */
export function closedReason(ymd: string, cal: WorkCalendar): string | null {
  const holiday = cal.holidays.find((h) => h.date === ymd);
  if (holiday) return holiday.name;
  const wd = weekday(ymd);
  return cal.weeklyOff.includes(wd) ? `Weekly day off (${WEEKDAYS[wd]})` : null;
}

/** The rules in force on `ymd`: the latest period starting on or before it, or the current rules with no history. */
export function rulesOn(ymd: string, current: Rules, history: RulesPeriod[]): Rules {
  let found: Rules | null = null;
  for (const p of history) if (p.from <= ymd) found = p.rules;
  return found ?? history[0]?.rules ?? current;
}

/**
 * The rules history after a change applied from `from`: the old rules stay on every earlier day, the new ones from
 * `from` on. Periods starting on or after `from` are replaced.
 */
export function withPeriod(history: RulesPeriod[], before: Rules, from: string, rules: Rules): RulesPeriod[] {
  const base = history.length ? history : [{ from: '0000-01-01', rules: before }];
  return [...base.filter((p) => p.from < from), { from, rules }];
}

export const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** `pending` is today with no clock-in yet: the day isn't over, so it is not an absence. */
export type DayKind = 'present' | 'absent' | 'leave' | 'remote' | 'off' | 'not-started' | 'upcoming' | 'pending';
export interface PersonDay { date: string; kind: DayKind; note: string | null }

/**
 * Every day of `month` for one person. `start` is the first day they could have worked (joining date or when their
 * login was made); days after `today` are upcoming and never count as absent.
 */
export function monthDays(month: string, today: string, cal: WorkCalendar, opts: {
  start: string; present: Set<string>; away: Map<string, 'leave' | 'remote'>;
}): { days: PersonDay[]; workingDays: number; presentDays: number; absentDays: number; leaveDays: number; remoteDays: number; offDays: number } {
  const days: PersonDay[] = [];
  const counts = { workingDays: 0, presentDays: 0, absentDays: 0, leaveDays: 0, remoteDays: 0, offDays: 0 };
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) {
    const closed = closedReason(d, cal);
    let kind: DayKind;
    if (opts.present.has(d)) kind = 'present'; // someone who came in on a closed day still worked it
    else if (d > today) kind = 'upcoming';
    else if (d < opts.start) kind = 'not-started';
    else if (closed) kind = 'off';
    else kind = opts.away.get(d) ?? (d === today ? 'pending' : 'absent');
    if (kind === 'present') counts.presentDays++;
    if (kind === 'absent') counts.absentDays++;
    if (kind === 'leave') counts.leaveDays++;
    if (kind === 'remote') counts.remoteDays++;
    if (kind === 'off') counts.offDays++;
    if (!closed && d <= today && d >= opts.start && kind !== 'pending') counts.workingDays++;
    days.push({ date: d, kind, note: closed });
  }
  return { days, ...counts };
}

/** Epoch seconds for the start and end of local day `ymd` in `timeZone`, for "what happened on this date". */
export function dayBounds(ymd: string, timeZone: string, zoned: (d: string, t: string, tz: string) => number): [number, number] {
  return [zoned(ymd, '00:00', timeZone), zoned(addDays(ymd, 1), '00:00', timeZone)];
}
