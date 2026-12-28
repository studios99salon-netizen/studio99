import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { MAX_DEDUCTIONS, MAX_TARGETS, PAY_METHODS, type Compensation, type Deduction, type TargetInput } from '../src/compensation';
import { requireCap } from './access';
import { idParam } from './attendance';
import { audit } from './audit';
import { requireAuth } from './auth';
import { dateInTimezone } from './geo';
import { parseDetails } from './employee-details';
import { isDuplicate, type Op } from './mongo';
import { csvCell, jsonBody, positiveId, text } from './protect';
import { getPolicy, getTimezone } from './settings';
import { monthDays } from './calendar';
import { awayDays, countsFrom } from './calendar-data';
import { attendancePay, NO_ATTENDANCE_PAY, type AttendancePay } from './attendance-pay';
import { dayPay, DEFAULT_PAY_RULES } from '../src/pay-rules';
import type { Policy } from './settings';
import { DEMO_DATABASE } from './demo';
import { database, nowSeconds, type Database, type PayDoc, type TargetDoc, type UserDoc } from './db';
import { ageOf, type Gender } from '../src/employee-details';
import { MAX_STAFF_UPDATES, type StaffUpdate } from '../src/staff-import';
import type { AppEnv } from './types';

const payId = (userId: number, month: string) => `${userId}:${month}`;
export { toInput as targetInput };

const toInput = (t: TargetDoc): TargetInput => ({
  label: t.label, targetQuantity: t.target_quantity, completedQuantity: t.completed_quantity, bonusPaise: t.bonus_paise,
});

export function calculate(month: string, salaryPaise: number, rows: TargetInput[], extra: { deductions?: Deduction[]; paidAt?: number | null; paidMethod?: string | null; attendance?: AttendancePay } = {}): Compensation {
  const targets = rows.map((row) => {
    const targetMet = row.completedQuantity >= row.targetQuantity;
    return { ...row, targetMet, earnedBonusPaise: targetMet ? row.bonusPaise : 0 };
  });
  const earnedBonusPaise = targets.reduce((sum, t) => sum + t.earnedBonusPaise, 0);
  const att = extra.attendance ?? { perDayPaise: Math.round(dayPay(salaryPaise, month, DEFAULT_PAY_RULES)), ...NO_ATTENDANCE_PAY };
  const grossPaise = salaryPaise + earnedBonusPaise + att.overtimePaise;
  const deductions = extra.deductions ?? [];
  const deductionsPaise = deductions.reduce((sum, d) => sum + d.amountPaise, 0);
  return {
    month, salaryPaise, targets, targetsMet: targets.filter((t) => t.targetMet).length, earnedBonusPaise,
    perDayPaise: att.perDayPaise, overtimeMinutes: att.overtimeMinutes, overtimePaise: att.overtimePaise,
    absentDays: att.absentDays, absencePaise: att.absencePaise, grossPaise,
    deductions, deductionsPaise, netPaise: Math.max(0, grossPaise - deductionsPaise - att.absencePaise),
    paidAt: extra.paidAt ?? null, paidMethod: extra.paidMethod ?? null,
  };
}

/** A stored month of pay as the app reads it. */
export function fromDoc(pay: PayDoc, attendance?: AttendancePay): Compensation {
  return calculate(pay.month, pay.salary_paise, (pay.targets ?? []).map(toInput), {
    attendance,
    deductions: (pay.deductions ?? []).map((d) => ({ label: d.label, amountPaise: d.amount_paise })),
    paidAt: pay.paid_at ? pay.paid_at * 1000 : null, paidMethod: pay.paid_method ?? null,
  });
}

/** Stored months of pay with what attendance adds or takes off (overtime, absent days), keyed by person. */
export async function payWithAttendance(db: Database, policy: Policy, people: Pick<UserDoc, 'id' | 'created_at' | 'joined_on'>[], pays: PayDoc[], month: string) {
  const today = dateInTimezone(new Date(), policy.timezone);
  const att = await attendancePay(db, policy, people, month, today, new Map(pays.map((p) => [p.user_id, p.salary_paise])));
  return new Map(pays.map((p) => [p.user_id, fromDoc(p, att.get(p.user_id))]));
}

/** One person's stored month of pay with attendance included, or null when it has none. */
export async function onePay(db: Database, policy: Policy, user: Pick<UserDoc, 'id' | 'created_at' | 'joined_on'> | null, pay: PayDoc | null) {
  if (!pay || !user) return pay ? fromDoc(pay) : null;
  return (await payWithAttendance(db, policy, [user], [pay], pay.month)).get(user.id) ?? null;
}

/** The latest month before `month` that has pay saved for this person, to carry its salary and targets forward. */
async function previousPay(db: Database, userId: number, month: string) {
  const [last] = await db.employee_pay.find({ user_id: userId, month: { $lt: month } }, { sort: { month: -1 }, limit: 1 });
  return last ?? null;
}

/** Last month's salary and targets as a fresh month: progress back to zero, no deductions, not paid. */
function carried(from: PayDoc, month: string): Omit<PayDoc, '_id'> {
  return {
    user_id: from.user_id, month, salary_paise: from.salary_paise,
    targets: (from.targets ?? []).map((t) => ({ ...t, completed_quantity: 0 })), deductions: [],
  };
}

async function selectedMonth(c: Context<AppEnv>) {
  const month = c.req.query('month') ?? dateInTimezone(new Date(), await getTimezone(c.env)).slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.startsWith('0000')) {
    throw new HTTPException(400, { message: 'Choose a valid month' });
  }
  return month;
}

export function wholeNumber(value: unknown, min: number, max: number, label: string) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new HTTPException(400, { message: `${label} is outside the allowed range` });
  }
  return value;
}

function parseTargets(value: unknown): TargetInput[] {
  if (!Array.isArray(value)) throw new HTTPException(400, { message: 'Targets are required' });
  if (value.length > MAX_TARGETS) throw new HTTPException(400, { message: `A month can have at most ${MAX_TARGETS} targets` });
  const seen = new Set<string>();
  return value.map((t: Partial<TargetInput> | null, i) => {
    const n = value.length > 1 ? ` ${i + 1}` : '';
    const label = text(t?.label, `Target${n} name`, { max: 100 });
    const key = label.toLowerCase();
    if (seen.has(key)) throw new HTTPException(400, { message: `“${label}” is listed twice. Give each target its own name.` });
    seen.add(key);
    return {
      label,
      targetQuantity: wholeNumber(t?.targetQuantity, 1, 999_999_999, `Target${n} quantity`),
      completedQuantity: wholeNumber(t?.completedQuantity, 0, 999_999_999, `Target${n} progress`),
      bonusPaise: wholeNumber(t?.bonusPaise, 0, 999_999_999, `Target${n} bonus`),
    };
  });
}

function parseDeductions(value: unknown): Deduction[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new HTTPException(400, { message: 'Deductions must be a list' });
  if (value.length > MAX_DEDUCTIONS) throw new HTTPException(400, { message: `A month can have at most ${MAX_DEDUCTIONS} deductions` });
  return value.map((d: Partial<Deduction> | null, i) => {
    const n = value.length > 1 ? ` ${i + 1}` : '';
    return { label: text(d?.label, `Deduction${n} reason`, { max: 100 }), amountPaise: wholeNumber(d?.amountPaise, 1, 999_999_999, `Deduction${n} amount`) };
  });
}

async function readCompensation(c: Context<AppEnv>, id: number, withPrevious = false) {
  const month = await selectedMonth(c);
  const db = database(c.env);
  const [user, pay] = await db.batch([db.users.findOne({ _id: id }), db.employee_pay.findOne({ _id: payId(id, month) })]);
  const last = !pay && withPrevious ? await previousPay(db, id, month) : null;
  const compensation = await onePay(db, await getPolicy(c.env), user, pay);
  c.header('Cache-Control', 'no-store');
  return c.json({ month, compensation, ...(withPrevious ? { previous: last ? fromDoc(last) : null } : {}) });
}

export const compensation = new Hono<AppEnv>();
compensation.get('/', requireAuth, (c) => readCompensation(c, c.get('user').id));

export const compensationAdmin = new Hono<AppEnv>();
compensationAdmin.get('/users/:id/compensation', requireAuth, requireCap('compensation.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  if (!await database(c.env).users.findOne({ _id: id })) {
    throw new HTTPException(404, { message: 'Employee not found' });
  }
  return readCompensation(c, id, true);
});

compensationAdmin.put('/users/:id/compensation', requireAuth, requireCap('compensation.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const month = await selectedMonth(c);
  const body = await c.req.json().catch(() => null);
  const salaryPaise = wholeNumber(body?.salaryPaise, 0, 999_999_999, 'Salary');
  const targets = parseTargets(body?.targets);
  const deductions = parseDeductions(body?.deductions);
  const db = database(c.env);
  const [person, existing] = await db.batch([db.users.findOne({ _id: id }), db.employee_pay.findOne({ _id: payId(id, month) })]);
  if (!person) throw new HTTPException(404, { message: 'Employee not found' });

  // The month's targets and deductions are replaced as a whole, in the same transaction as the salary and its audit
  // entry. A month already marked paid stays marked: freeze the month in History & control to stop later edits.
  await db.batch([
    db.employee_pay.replaceOne({ _id: payId(id, month) }, {
      user_id: id, month, salary_paise: salaryPaise,
      targets: targets.map((t) => ({ label: t.label, target_quantity: t.targetQuantity, completed_quantity: t.completedQuantity, bonus_paise: t.bonusPaise })),
      deductions: deductions.map((d) => ({ label: d.label, amount_paise: d.amountPaise })),
      paid_at: existing?.paid_at ?? null, paid_method: existing?.paid_method ?? null, paid_by: existing?.paid_by ?? null,
    }, { upsert: true }),
    audit(db, c.get('user'), {
      action: 'compensation.update', entity: 'compensation', entityId: id,
      summary: `Updated ${month} pay and ${targets.length === 1 ? '1 target' : `${targets.length} targets`} for ${person.name}`,
      after: { month, salaryPaise, targets: targets.map((t) => t.label), deductions },
    }),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true });
});

/** Marks a month's pay as handed over (or not), with how it was paid. Needs the month's pay saved first. */
compensationAdmin.post('/users/:id/compensation/paid', requireAuth, requireCap('compensation.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const month = await selectedMonth(c);
  const body = await jsonBody<{ paid: boolean; method: string | null }>(c);
  if (typeof body.paid !== 'boolean') throw new HTTPException(400, { message: 'Say whether the month is paid' });
  const method = body.paid && body.method ? text(body.method, 'Payment method', { max: 40 }) : null;
  if (method && !(PAY_METHODS as readonly string[]).includes(method)) throw new HTTPException(400, { message: 'Choose how it was paid from the list' });
  const db = database(c.env);
  const [person, pay] = await db.batch([db.users.findOne({ _id: id }), db.employee_pay.findOne({ _id: payId(id, month) })]);
  if (!person) throw new HTTPException(404, { message: 'Employee not found' });
  if (!pay) throw new HTTPException(409, { message: `Set ${person.name}’s salary for this month before marking it paid.` });
  // The take-home recorded with the payment includes the month's overtime and any absent days taken off.
  const net = (await onePay(db, await getPolicy(c.env), person, pay))!.netPaise;
  const rupees = `₹${(net / 100).toLocaleString('en-IN')}`;
  await db.batch([
    db.employee_pay.updateOne({ _id: payId(id, month) }, { $set: body.paid
      ? { paid_at: nowSeconds(), paid_method: method, paid_by: c.get('user').id }
      : { paid_at: null, paid_method: null, paid_by: null } }).require(),
    audit(db, c.get('user'), {
      action: body.paid ? 'compensation.paid' : 'compensation.unpaid', entity: 'compensation', entityId: id,
      summary: body.paid ? `Marked ${month} pay for ${person.name} as paid (${rupees}${method ? `, ${method}` : ''})` : `Marked ${month} pay for ${person.name} as not paid`,
      after: { month, paid: body.paid, method, netPaise: net },
    }),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({ compensation: await onePay(db, await getPolicy(c.env), person, await db.employee_pay.findOne({ _id: payId(id, month) })) });
});

/**
 * Starts a month for everyone active who has no pay in it yet: each gets their latest earlier month's salary and
 * targets, with progress back at zero and no deductions. People who never had pay set are skipped and counted.
 */
compensationAdmin.post('/compensation/carry-forward', requireAuth, requireCap('compensation.manage'), async (c) => {
  const month = await selectedMonth(c);
  const db = database(c.env);
  const [people, pay] = await db.batch([db.users.find({ active: true }), db.employee_pay.find({ month })]);
  const has = new Set(pay.map((p) => p.user_id));
  const missing = people.filter((u) => !has.has(u.id));
  const sources = await Promise.all(missing.map((u) => previousPay(db, u.id, month)));
  const copies = missing.flatMap((u, i) => { const from = sources[i]; return from ? [{ user: u, from }] : []; });
  if (copies.length) {
    await db.batch([
      ...copies.map(({ user, from }) => db.employee_pay.insertOne({ _id: payId(user.id, month), ...carried(from, month) })),
      audit(db, c.get('user'), {
        action: 'compensation.carry', entity: 'compensation',
        summary: `Copied earlier pay and targets into ${month} for ${copies.length === 1 ? copies[0].user.name : `${copies.length} people`}`,
        after: { month, people: copies.map(({ user, from }) => ({ id: user.id, name: user.name, from: from.month })) },
      }),
    ]);
  }
  c.header('Cache-Control', 'no-store');
  return c.json({ month, copied: copies.length, skipped: missing.length - copies.length });
});

/**
 * Saves what an imported staff file changes for people already on the team: their details, home branch and the
 * month's salary, all or none. Only the fields sent are touched. A month that already has pay keeps its targets,
 * deductions and paid mark; a new month also brings the person's earlier targets, with progress back at zero.
 */
compensationAdmin.post('/employees/import', requireAuth, requireCap('compensation.manage'), requireCap('users.manage'), async (c) => {
  const month = await selectedMonth(c);
  const body = await jsonBody<{ people: unknown }>(c);
  if (!Array.isArray(body.people) || !body.people.length) throw new HTTPException(400, { message: 'Choose at least one change to save' });
  if (body.people.length > MAX_STAFF_UPDATES) throw new HTTPException(400, { message: `Update up to ${MAX_STAFF_UPDATES} people at a time` });
  const updates = body.people.map((p: Partial<Record<keyof StaffUpdate, unknown>> | null) => {
    const id = positiveId(p?.id);
    if (!p || id === null) throw new HTTPException(400, { message: 'Choose people from the team' });
    const siteId = p.siteId === undefined ? undefined : positiveId(p.siteId);
    if (siteId === null) throw new HTTPException(400, { message: 'Choose branches from the list' });
    return { id, siteId, sent: p, salaryPaise: p.salaryPaise === undefined ? undefined : wholeNumber(p.salaryPaise, 0, 999_999_999, 'Salary') };
  });
  const ids = updates.map((u) => u.id);
  if (new Set(ids).size !== ids.length) throw new HTTPException(400, { message: 'Someone is listed twice' });

  const db = database(c.env);
  const [people, pays, sites] = await db.batch([
    db.users.find({ _id: { $in: ids } }), db.employee_pay.find({ month, user_id: { $in: ids } }), db.sites.find({}),
  ]);
  const personBy = new Map(people.map((u) => [u.id, u]));
  const payBy = new Map(pays.map((p) => [p.user_id, p]));
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const earlier = new Map(await Promise.all(updates.filter((u) => u.salaryPaise !== undefined && !payBy.has(u.id)).map(async (u) => [u.id, await previousPay(db, u.id, month)] as const)));

  const ops: Op<unknown>[] = [];
  const changed = new Set<number>();
  for (const u of updates) {
    const person = personBy.get(u.id);
    if (!person) throw new HTTPException(404, { message: 'One of those people is no longer on the team. Import the file again.' });
    const { jobTitle, phone, gender, birthYear, dateOfBirth, joinedOn } = u.sent;
    const details = parseDetails({ jobTitle, phone, gender, birthYear, dateOfBirth, joinedOn }, person);
    const set: Partial<UserDoc> = { ...details.set };
    const after: Record<string, unknown> = { ...details.after };
    const words = [...details.changed];
    if (u.siteId !== undefined && u.siteId !== person.site_id) {
      if (!siteName.has(u.siteId)) throw new HTTPException(400, { message: 'One of those branches no longer exists' });
      set.site_id = u.siteId; after.siteId = u.siteId; words.push('home branch');
    }
    if (words.length) {
      const old = person as unknown as Record<string, unknown>;
      ops.push(db.users.updateOne({ _id: u.id }, { $set: set }).require(), audit(db, c.get('user'), {
        action: 'user.import', entity: 'user', entityId: u.id, summary: `${person.name}: updated ${words.join(', ')} from a file`,
        before: Object.fromEntries(Object.keys(set).map((k) => [k, old[k] ?? null])), after,
      }));
      changed.add(u.id);
    }
    const pay = payBy.get(u.id);
    if (u.salaryPaise !== undefined && u.salaryPaise !== pay?.salary_paise) {
      const last = earlier.get(u.id);
      ops.push(pay
        ? db.employee_pay.updateOne({ _id: payId(u.id, month) }, { $set: { salary_paise: u.salaryPaise } }).require()
        : db.employee_pay.insertOne({
          _id: payId(u.id, month), ...(last ? carried(last, month) : { user_id: u.id, month, targets: [], deductions: [] }),
          salary_paise: u.salaryPaise, paid_at: null, paid_method: null, paid_by: null,
        }), audit(db, c.get('user'), {
        action: 'compensation.import', entity: 'compensation', entityId: u.id, summary: `Set ${person.name}’s ${month} salary from a file`,
        before: { month, salaryPaise: pay?.salary_paise ?? null }, after: { month, salaryPaise: u.salaryPaise },
      }));
      changed.add(u.id);
    }
  }
  try {
    if (ops.length) await db.batch(ops);
  } catch (err) {
    if (isDuplicate(err)) throw new HTTPException(409, { message: 'Someone’s pay was just saved by someone else. Try again.' });
    throw err;
  }
  c.header('Cache-Control', 'no-store');
  return c.json({ month, updated: changed.size });
});

/** The month's payroll as a spreadsheet: one row per active employee, with salary, bonus, deductions and net pay. */
compensationAdmin.get('/payroll.csv', requireAuth, requireCap('compensation.manage'), async (c) => {
  const month = await selectedMonth(c);
  const policy = await getPolicy(c.env);
  const today = dateInTimezone(new Date(), policy.timezone);
  const db = database(c.env);
  const [people, pay, sites, records] = await db.batch([
    db.users.find({ active: true }, { sort: { name: 1 }, nocase: true }),
    db.employee_pay.find({ month }),
    db.sites.find({}),
    db.attendance.find({ date: { $gte: `${month}-01`, $lte: `${month}-31` } }, { projection: { user_id: 1, date: 1 } }),
  ]);
  const away = await awayDays(db, people.map((u) => u.id), `${month}-01`, `${month}-31`);
  const presentBy = new Map<number, Set<string>>();
  for (const r of records) presentBy.set(r.user_id, (presentBy.get(r.user_id) ?? new Set()).add(r.date));
  const daysOf = (u: (typeof people)[number]) => monthDays(month, today, policy.calendar, {
    start: countsFrom(u, policy), present: presentBy.get(u.id) ?? new Set(), away: away.get(u.id) ?? new Map(),
  });
  const payBy = await payWithAttendance(db, policy, people, pay, month);
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const money = (paise: number | undefined) => (paise === undefined ? '' : (paise / 100).toFixed(2));
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const lines = [
    ['Month', 'Name', 'Email', 'Job title', 'Branch', 'Working days', 'Days present', 'Absent days', 'Leave days', 'Work from home days', 'Base salary', 'Day’s pay', 'Bonus earned', 'Overtime (h)', 'Overtime pay', 'Gross', 'Deductions', 'Absent days off pay', 'Net pay', 'Targets met', 'Targets', 'Deduction details', 'Paid', 'Paid on', 'Payment method'].join(','),
    ...people.map((u) => {
      const comp = payBy.get(u.id);
      const d = daysOf(u);
      return [
        month, u.name, u.email, u.job_title ?? '', u.site_id === null ? '' : siteName.get(u.site_id) ?? '',
        d.workingDays, d.presentDays, d.absentDays, d.leaveDays, d.remoteDays,
        money(comp?.salaryPaise), money(comp?.perDayPaise), money(comp?.earnedBonusPaise), comp ? (comp.overtimeMinutes / 60).toFixed(2) : '', money(comp?.overtimePaise),
        money(comp?.grossPaise), money(comp?.deductionsPaise), money(comp?.absencePaise), money(comp?.netPaise),
        comp ? `${comp.targetsMet} of ${comp.targets.length}` : '',
        comp?.targets.map((t) => `${t.label}: ${t.completedQuantity}/${t.targetQuantity}`).join('; ') ?? '',
        comp?.deductions.map((d) => `${d.label}: ${money(d.amountPaise)}`).join('; ') ?? '',
        comp ? (comp.paidAt ? 'yes' : 'no') : 'no salary set', comp?.paidAt ? day(comp.paidAt) : '', comp?.paidMethod ?? '',
      ].map(csvCell).join(',');
    }),
  ];
  if (c.env.MONGODB_DB !== DEMO_DATABASE) {
    await audit(db, c.get('user'), { action: 'compensation.export', entity: 'export', summary: `Exported the ${month} payroll (${people.length} people)`, after: { month, rows: people.length } });
  }
  return new Response(lines.join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="payroll-${month}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
});

/** Whole years between a YYYY-MM-DD birth date and today's date (YYYY-MM-DD). */
/** A person's age on `today`, from their date of birth or, failing that, the age the owner typed. */
export function ageOn(u: Pick<UserDoc, 'date_of_birth' | 'birth_year'>, today: string): number | null {
  return ageOf(u.date_of_birth, u.birth_year, today);
}

/**
 * The owner's employee overview: everyone with their age, the month's salary and sales targets (given and completed),
 * bonus earned and days present. Admins only, since it shows pay.
 */
compensationAdmin.get('/employees', requireAuth, requireCap('compensation.manage'), async (c) => {
  const month = await selectedMonth(c);
  const policy = await getPolicy(c.env);
  const today = dateInTimezone(new Date(), policy.timezone);
  const db = database(c.env);
  const [people, pay, sites, days] = await db.batch([
    db.users.find({}, { sort: { active: -1, name: 1 }, nocase: true }),
    db.employee_pay.find({ month }),
    db.sites.find({}),
    db.attendance.aggregate<{ _id: number; n: number }>([
      { $match: { date: { $gte: `${month}-01`, $lte: `${month}-31` } } },
      { $group: { _id: '$user_id', n: { $sum: 1 } } },
    ]),
  ]);
  const payBy = await payWithAttendance(db, policy, people, pay, month);
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const daysBy = new Map(days.map((d) => [d._id, d.n]));

  const employees = people.map((u) => {
    const comp = payBy.get(u.id) ?? null;
    return {
      id: u.id, name: u.name, email: u.email, username: u.username ?? null, phone: u.phone ?? '', role: u.role, active: !!u.active,
      branch: u.site_id === null ? null : siteName.get(u.site_id) ?? null,
      dateOfBirth: u.date_of_birth ?? null, age: ageOn(u, today), gender: (u.gender ?? '') as Gender,
      jobTitle: u.job_title ?? '', joinedOn: u.joined_on ?? null,
      daysPresent: daysBy.get(u.id) ?? 0,
      compensation: comp,
      targetQuantity: comp ? comp.targets.reduce((n, t) => n + t.targetQuantity, 0) : 0,
      completedQuantity: comp ? comp.targets.reduce((n, t) => n + t.completedQuantity, 0) : 0,
    };
  });
  // The owner's own login counts as an employee only when it is on the payroll, so every count of employees agrees.
  const active = employees.filter((e) => e.active && (e.role !== 'admin' || e.compensation));
  c.header('Cache-Control', 'no-store');
  return c.json({
    month, today, employees, attendanceStart: policy.attendanceStart, pay: policy.pay, fullDayMinutes: policy.rules.fullDayMinutes,
    totals: {
      people: active.length,
      payrollPaise: active.reduce((n, e) => n + (e.compensation?.grossPaise ?? 0), 0),
      bonusPaise: active.reduce((n, e) => n + (e.compensation?.earnedBonusPaise ?? 0), 0),
      targetQuantity: active.reduce((n, e) => n + e.targetQuantity, 0),
      completedQuantity: active.reduce((n, e) => n + e.completedQuantity, 0),
      withoutPay: active.filter((e) => !e.compensation).length,
      deductionsPaise: active.reduce((n, e) => n + (e.compensation?.deductionsPaise ?? 0), 0),
      netPaise: active.reduce((n, e) => n + (e.compensation?.netPaise ?? 0), 0),
      overtimePaise: active.reduce((n, e) => n + (e.compensation?.overtimePaise ?? 0), 0),
      absencePaise: active.reduce((n, e) => n + (e.compensation?.absencePaise ?? 0), 0),
      paid: active.filter((e) => e.compensation?.paidAt).length,
      withPay: active.filter((e) => e.compensation).length,
    },
  });
});
