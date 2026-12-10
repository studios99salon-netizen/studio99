// Pay rules engine, shared by the Worker and the dashboard. Pure functions: from a monthly salary and the owner's
// pay rules, work out a day's pay, an hour's pay and what overtime and absent days are worth.
//
// How it adds up, with the defaults (salary ÷ 30, overtime at twice the hourly rate, from 30 minutes):
//   day's pay   = monthly salary ÷ 30                     ₹30,000 → ₹1,000 a day
//   hour's pay  = day's pay ÷ a full day's hours (8 h)   ₹1,000 → ₹125 an hour
//   overtime    = minutes worked past the shift, on days with at least 30 of them, at 2 × ₹125 = ₹250 an hour
// Karnataka's Shops and Commercial Establishments Act sets overtime at twice the ordinary rate of wages.

/** What a month's salary is divided by to give one day's pay: 30, 26 (six-day weeks) or the days in that month. */
export type DayDivisor = 30 | 26 | 'month';
export const DAY_DIVISORS: { value: DayDivisor; label: string }[] = [
  { value: 30, label: 'Salary ÷ 30' },
  { value: 26, label: 'Salary ÷ 26 (six-day weeks)' },
  { value: 'month', label: 'Salary ÷ days in the month (28–31)' },
];

export interface PayRules {
  dayDivisor: DayDivisor;
  /** Overtime pays this many times the hourly rate: 1 is the same rate, 2 is double. */
  overtimeRate: number;
  /** A day's overtime counts only once it reaches this many minutes past the shift; shorter stays are not paid. */
  overtimeMinMinutes: number;
  /** Take each absent day's pay off the month (absent: a working day with no attendance, leave or day off). */
  deductAbsentDays: boolean;
}

export const DEFAULT_PAY_RULES: PayRules = { dayDivisor: 30, overtimeRate: 2, overtimeMinMinutes: 30, deductAbsentDays: false };
export const OVERTIME_RATES = [1, 1.25, 1.5, 2, 2.5, 3];

export function validatePayRules(input: unknown, base: PayRules = DEFAULT_PAY_RULES): PayRules {
  if (typeof input !== 'object' || input === null) throw new Error('Invalid pay rules');
  const v = input as Partial<Record<keyof PayRules, unknown>>;
  const out = { ...base };
  if (v.dayDivisor !== undefined) {
    const d = v.dayDivisor === 'month' ? 'month' : Number(v.dayDivisor);
    if (d !== 30 && d !== 26 && d !== 'month') throw new Error('Choose how a day’s pay is worked out');
    out.dayDivisor = d;
  }
  if (v.overtimeRate !== undefined) {
    const r = Number(v.overtimeRate);
    if (!OVERTIME_RATES.includes(r)) throw new Error('Choose an overtime rate from the list');
    out.overtimeRate = r;
  }
  if (v.overtimeMinMinutes !== undefined) {
    const m = Number(v.overtimeMinMinutes);
    if (!Number.isInteger(m) || m < 0 || m > 240) throw new Error('Overtime must start at 0–240 minutes');
    out.overtimeMinMinutes = m;
  }
  if (v.deductAbsentDays !== undefined) {
    if (typeof v.deductAbsentDays !== 'boolean') throw new Error('Say whether absent days come off pay');
    out.deductAbsentDays = v.deductAbsentDays;
  }
  return out;
}

/** Days in a YYYY-MM month. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** One day's pay in paise (unrounded), for a monthly salary in `month`. */
export function dayPay(salaryPaise: number, month: string, rules: PayRules): number {
  return salaryPaise / (rules.dayDivisor === 'month' ? daysInMonth(month) : rules.dayDivisor);
}

/** The overtime minutes a day earns: past the shift, and only once they reach the minimum. */
export function paidOvertimeMinutes(overtimeMinutes: number, rules: PayRules): number {
  return overtimeMinutes > 0 && overtimeMinutes >= rules.overtimeMinMinutes ? overtimeMinutes : 0;
}

/** What `minutes` of overtime are worth in paise (unrounded), given a full day's length in minutes. */
export function overtimePay(minutes: number, salaryPaise: number, month: string, fullDayMinutes: number, rules: PayRules): number {
  const hourly = dayPay(salaryPaise, month, rules) / (fullDayMinutes / 60);
  return (minutes / 60) * hourly * rules.overtimeRate;
}

/** A short line explaining how pay is worked out, for the screens that show the numbers. */
export function payRulesSummary(rules: PayRules, fullDayMinutes: number): string {
  const div = rules.dayDivisor === 'month' ? 'the days in the month' : String(rules.dayDivisor);
  const rate = rules.overtimeRate === 1 ? 'the same hourly rate' : `${rules.overtimeRate}× the hourly rate`;
  return `A day’s pay is the salary ÷ ${div}; an hour’s pay is that ÷ ${fullDayMinutes / 60} h. Overtime pays ${rate}${rules.overtimeMinMinutes ? `, from ${rules.overtimeMinMinutes} minutes past the shift` : ''}.`;
}
