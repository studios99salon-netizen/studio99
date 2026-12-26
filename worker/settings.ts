import { EMPTY_CALENDAR, rulesOn, validateCalendar, type RulesPeriod, type WorkCalendar } from './calendar';
import { database } from './db';
import { DEMO_DATABASE } from './demo';
import { isTest } from './test-code';
import { isValidDate, isValidTimezone } from './geo';
import { DEFAULT_RULES, validateRules, type Rules } from './rules';
import { DEFAULT_PAY_RULES, validatePayRules, type PayRules } from '../src/pay-rules';


export interface Policy {
  timezone: string;
  /** The rules in force now, for clocking in and out. */
  rules: Rules;
  /** Earlier rules with the day each took effect, oldest first; empty until the rules are first changed. */
  history: RulesPeriod[];
  calendar: WorkCalendar;
  /**
   * The first day attendance counts, YYYY-MM-DD; null until the owner starts it. Before it nobody is absent, and no
   * overtime or absent day touches pay: those days read as "not started".
   */
  attendanceStart: string | null;
  /** How a day's pay, overtime and absent days are worked out from a monthly salary. */
  pay: PayRules;
}

// Timezone and work rules change rarely but are read on nearly every attendance request,
// so each Worker isolate keeps them briefly. Other isolates pick up an admin change within the TTL.
const TTL_MS = 30_000;
let cached: { policy: Policy; at: number } | null = null;

function parse<T>(raw: string | undefined, check: (v: unknown) => T, fallback: T): T {
  try { return raw === undefined ? fallback : check(JSON.parse(raw)); } catch { return fallback; }
}

export async function getPolicy(env: Env): Promise<Policy> {
  if (env.MONGODB_DB === DEMO_DATABASE || isTest(env)) return { timezone: 'Asia/Kolkata', rules: DEFAULT_RULES, history: [], calendar: EMPTY_CALENDAR, attendanceStart: '2000-01-01', pay: DEFAULT_PAY_RULES };
  if (cached && Date.now() - cached.at < TTL_MS) return cached.policy;
  const results = await database(env).settings.find({ _id: { $in: ['timezone', 'rules', 'rules_history', 'calendar', 'attendance_start', 'pay_rules'] } });
  const map = new Map(results.map((r) => [r._id, r.value]));
  const tz = map.get('timezone') ?? env.DEFAULT_TIMEZONE;
  const rules = parse(map.get('rules'), (v) => validateRules(v as Record<string, unknown>), DEFAULT_RULES);
  const history = parse(map.get('rules_history'), (v) => (v as RulesPeriod[]).map((p) => ({ from: String(p.from), rules: validateRules(p.rules as never) })), []);
  const calendar = parse(map.get('calendar'), validateCalendar, EMPTY_CALENDAR);
  const start = map.get('attendance_start');
  const pay = parse(map.get('pay_rules'), (v) => validatePayRules(v), DEFAULT_PAY_RULES);
  const policy = { timezone: isValidTimezone(tz) ? tz : 'UTC', rules, history, calendar, attendanceStart: start && isValidDate(start) ? start : null, pay };
  cached = { policy, at: Date.now() };
  return policy;
}

/** The work rules that applied on attendance day `ymd`, so changing the shift never rewrites past days. */
export function rulesFor(policy: Policy, ymd: string): Rules {
  return rulesOn(ymd, policy.rules, policy.history);
}

/** Whether attendance counts on day `ymd`: the owner has started it, on or before that day. */
export function attendanceCounts(policy: Pick<Policy, 'attendanceStart'>, ymd: string): boolean {
  return policy.attendanceStart !== null && ymd >= policy.attendanceStart;
}

export async function getTimezone(env: Env): Promise<string> {
  return (await getPolicy(env)).timezone;
}

/** Called after an admin saves settings so this isolate serves the new values at once. */
export function forgetPolicy() {
  cached = null;
}
