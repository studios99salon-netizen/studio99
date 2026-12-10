// What a month's attendance adds to or takes off pay: overtime past the shift, and absent days when the owner
// takes them off pay. Every pay screen, the payroll export and "mark paid" read it, so the numbers always agree.

import { dayPay, overtimePay, paidOvertimeMinutes } from '../src/pay-rules';
import { monthDays } from './calendar';
import { awayDays, countsFrom } from './calendar-data';
import type { Database, UserDoc } from './db';
import { evaluateDay } from './rules';
import { attendanceCounts, rulesFor, type Policy } from './settings';

export interface AttendancePay {
  /** One day's pay, rounded to the paisa. */
  perDayPaise: number;
  /** Paid overtime minutes in the month (days below the minimum are left out). */
  overtimeMinutes: number;
  overtimePaise: number;
  /** Working days with no attendance, leave or day off, from when attendance counts. */
  absentDays: number;
  /** What the absent days take off pay: zero unless the owner takes absent days off pay. */
  absencePaise: number;
}

export const NO_ATTENDANCE_PAY: Omit<AttendancePay, 'perDayPaise'> = { overtimeMinutes: 0, overtimePaise: 0, absentDays: 0, absencePaise: 0 };

/**
 * Attendance pay for each of `people` in `month`, given their monthly salaries. People with no salary are left out.
 * Only finished shifts on days attendance counts earn overtime; an open shift has no length yet.
 */
export async function attendancePay(
  db: Database, policy: Policy, people: Pick<UserDoc, 'id' | 'created_at' | 'joined_on'>[], month: string, today: string,
  salaries: Map<number, number>,
): Promise<Map<number, AttendancePay>> {
  const out = new Map<number, AttendancePay>();
  const paid = people.filter((u) => salaries.has(u.id));
  if (!paid.length) return out;
  const ids = paid.map((u) => u.id);
  const from = `${month}-01`, to = `${month}-31`;
  const [records, away] = await Promise.all([
    db.attendance.find({ user_id: { $in: ids }, date: { $gte: from, $lte: to } }, { projection: { user_id: 1, date: 1, checked_in_at: 1, checked_out_at: 1 } }),
    awayDays(db, ids, from, to),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const byUser = new Map<number, typeof records>();
  for (const r of records) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r]);

  for (const u of paid) {
    const salary = salaries.get(u.id)!;
    const mine = byUser.get(u.id) ?? [];
    let minutes = 0, overtime = 0;
    for (const r of mine) {
      if (r.checked_out_at === null || !attendanceCounts(policy, r.date)) continue;
      const rules = rulesFor(policy, r.date);
      const day = evaluateDay({ date: r.date, checkedIn: r.checked_in_at, checkedOut: r.checked_out_at }, rules, policy.timezone, now);
      const m = paidOvertimeMinutes(day.overtimeMinutes, policy.pay);
      minutes += m;
      overtime += overtimePay(m, salary, month, rules.fullDayMinutes, policy.pay);
    }
    const { absentDays } = monthDays(month, today, policy.calendar, {
      start: countsFrom(u, policy), present: new Set(mine.map((r) => r.date)), away: away.get(u.id) ?? new Map(),
    });
    const perDay = dayPay(salary, month, policy.pay);
    out.set(u.id, {
      perDayPaise: Math.round(perDay),
      overtimeMinutes: minutes,
      overtimePaise: Math.round(overtime),
      absentDays,
      absencePaise: policy.pay.deductAbsentDays ? Math.round(perDay * absentDays) : 0,
    });
  }
  return out;
}
