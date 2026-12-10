// Reads what the work calendar needs for one person and one month (worker/calendar.ts holds the pure rules).
import { addDays, monthDays } from './calendar';
import type { Database, UserDoc } from './db';
import { dateInTimezone } from './geo';
import type { Policy } from './settings';

/** Far enough ahead that every real day falls before it: attendance that has not started counts no day. */
const NEVER = '9999-12-31';

/** The first day someone could have worked here: the later of their joining date and when their login was made. */
export function firstDay(u: Pick<UserDoc, 'created_at' | 'joined_on'>, timezone: string): string {
  const made = dateInTimezone(new Date(u.created_at * 1000), timezone);
  return u.joined_on && u.joined_on > made ? u.joined_on : made;
}

/**
 * The first day attendance counts for someone: the later of their first day and the day the owner started
 * attendance. Days before it read as "not started", so nobody is absent before attendance begins.
 */
export function countsFrom(u: Pick<UserDoc, 'created_at' | 'joined_on'>, policy: Pick<Policy, 'timezone' | 'attendanceStart'>): string {
  const first = firstDay(u, policy.timezone);
  const start = policy.attendanceStart ?? NEVER;
  return start > first ? start : first;
}

/** The days a person was away on approved leave or working from home, within [from, to]. Leave wins over remote. */
export async function awayDays(db: Database, userIds: number[], from: string, to: string) {
  const rows = await db.requests.find({
    user_id: { $in: userIds }, status: 'approved', type: { $in: ['leave', 'remote'] }, start_date: { $lte: to }, end_date: { $gte: from },
  });
  const byUser = new Map<number, Map<string, 'leave' | 'remote'>>();
  for (const r of rows) {
    const map = byUser.get(r.user_id) ?? new Map<string, 'leave' | 'remote'>();
    for (let d = r.start_date > from ? r.start_date : from; d <= r.end_date && d <= to; d = addDays(d, 1)) {
      if (map.get(d) !== 'leave') map.set(d, r.type as 'leave' | 'remote');
    }
    byUser.set(r.user_id, map);
  }
  return byUser;
}

/** One person's month, day by day, with counts of working, present, absent, leave and days off. */
export async function personMonth(db: Database, u: UserDoc, month: string, today: string, policy: Policy) {
  const from = `${month}-01`, to = `${month}-31`;
  const [records, away] = await Promise.all([
    db.attendance.find({ user_id: u.id, date: { $gte: from, $lte: to } }, { projection: { date: 1 } }),
    awayDays(db, [u.id], from, to),
  ]);
  return monthDays(month, today, policy.calendar, {
    start: countsFrom(u, policy), present: new Set(records.map((r) => r.date)), away: away.get(u.id) ?? new Map(),
  });
}
