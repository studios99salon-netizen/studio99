import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { MAX_DEDUCTIONS, MAX_TARGETS, PAY_METHODS, type Compensation, type Deduction, type TargetInput } from '../src/compensation';
import { requireCap } from './access';
import { idParam } from './attendance';
import { audit } from './audit';
import { requireAuth } from './auth';
import { dateInTimezone } from './geo';
import { csvCell, jsonBody, text } from './protect';
import { getPolicy, getTimezone } from './settings';
import { monthDays } from './calendar';
import { awayDays, firstDay } from './calendar-data';
import { DEMO_DATABASE } from './demo';
import { database, nowSeconds, type Database, type PayDoc, type TargetDoc, type UserDoc } from './db';
import { ageOf, type Gender } from '../src/employee-details';
import type { AppEnv } from './types';

const payId = (userId: number, month: string) => `${userId}:${month}`;
export { toInput as targetInput };

const toInput = (t: TargetDoc): TargetInput => ({
  label: t.label, targetQuantity: t.target_quantity, completedQuantity: t.completed_quantity, bonusPaise: t.bonus_paise,
});

export function calculate(month: string, salaryPaise: number, rows: TargetInput[], extra: { deductions?: Deduction[]; paidAt?: number | null; paidMethod?: string | null } = {}): Compensation {
  const targets = rows.map((row) => {
    const targetMet = row.completedQuantity >= row.targetQuantity;
    return { ...row, targetMet, earnedBonusPaise: targetMet ? row.bonusPaise : 0 };
  });
  const earnedBonusPaise = targets.reduce((sum, t) => sum + t.earnedBonusPaise, 0);
  const grossPaise = salaryPaise + earnedBonusPaise;
  const deductions = extra.deductions ?? [];
  const deductionsPaise = deductions.reduce((sum, d) => sum + d.amountPaise, 0);
  return {
    month, salaryPaise, targets, targetsMet: targets.filter((t) => t.targetMet).length, earnedBonusPaise, grossPaise,
    deductions, deductionsPaise, netPaise: Math.max(0, grossPaise - deductionsPaise),
    paidAt: extra.paidAt ?? null, paidMethod: extra.paidMethod ?? null,
  };
}

/** A stored month of pay as the app reads it. */
export function fromDoc(pay: PayDoc): Compensation {
  return calculate(pay.month, pay.salary_paise, (pay.targets ?? []).map(toInput), {
    deductions: (pay.deductions ?? []).map((d) => ({ label: d.label, amountPaise: d.amount_paise })),
    paidAt: pay.paid_at ? pay.paid_at * 1000 : null, paidMethod: pay.paid_method ?? null,
  });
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
  const pay = await db.employee_pay.findOne({ _id: payId(id, month) });
  const last = !pay && withPrevious ? await previousPay(db, id, month) : null;
  c.header('Cache-Control', 'no-store');
  return c.json({ month, compensation: pay ? fromDoc(pay) : null, ...(withPrevious ? { previous: last ? fromDoc(last) : null } : {}) });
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
  const net = fromDoc(pay).netPaise;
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
  return c.json({ compensation: fromDoc((await db.employee_pay.findOne({ _id: payId(id, month) }))!) });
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
    start: firstDay(u, policy.timezone), present: presentBy.get(u.id) ?? new Set(), away: away.get(u.id) ?? new Map(),
  });
  const payBy = new Map(pay.map((p) => [p.user_id, fromDoc(p)]));
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const money = (paise: number | undefined) => (paise === undefined ? '' : (paise / 100).toFixed(2));
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const lines = [
    ['Month', 'Name', 'Email', 'Job title', 'Branch', 'Working days', 'Days present', 'Absent days', 'Leave days', 'Work from home days', 'Base salary', 'Bonus earned', 'Gross', 'Deductions', 'Net pay', 'Targets met', 'Targets', 'Deduction details', 'Paid', 'Paid on', 'Payment method'].join(','),
    ...people.map((u) => {
      const comp = payBy.get(u.id);
      const d = daysOf(u);
      return [
        month, u.name, u.email, u.job_title ?? '', u.site_id === null ? '' : siteName.get(u.site_id) ?? '',
        d.workingDays, d.presentDays, d.absentDays, d.leaveDays, d.remoteDays,
        money(comp?.salaryPaise), money(comp?.earnedBonusPaise), money(comp?.grossPaise), money(comp?.deductionsPaise), money(comp?.netPaise),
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
  const timezone = await getTimezone(c.env);
  const today = dateInTimezone(new Date(), timezone);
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
  const payBy = new Map(pay.map((p) => [p.user_id, p]));
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const daysBy = new Map(days.map((d) => [d._id, d.n]));

  const employees = people.map((u) => {
    const p = payBy.get(u.id);
    const comp = p ? fromDoc(p) : null;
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
  const active = employees.filter((e) => e.active);
  c.header('Cache-Control', 'no-store');
  return c.json({
    month, today, employees,
    totals: {
      people: active.length,
      payrollPaise: active.reduce((n, e) => n + (e.compensation?.grossPaise ?? 0), 0),
      bonusPaise: active.reduce((n, e) => n + (e.compensation?.earnedBonusPaise ?? 0), 0),
      targetQuantity: active.reduce((n, e) => n + e.targetQuantity, 0),
      completedQuantity: active.reduce((n, e) => n + e.completedQuantity, 0),
      withoutPay: active.filter((e) => !e.compensation).length,
      deductionsPaise: active.reduce((n, e) => n + (e.compensation?.deductionsPaise ?? 0), 0),
      netPaise: active.reduce((n, e) => n + (e.compensation?.netPaise ?? 0), 0),
      paid: active.filter((e) => e.compensation?.paidAt).length,
      withPay: active.filter((e) => e.compensation).length,
    },
  });
});
