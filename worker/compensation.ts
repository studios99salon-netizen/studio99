import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { MAX_TARGETS, type Compensation, type TargetInput } from '../src/compensation';
import { requireCap } from './access';
import { idParam } from './attendance';
import { audit } from './audit';
import { requireAuth } from './auth';
import { dateInTimezone } from './geo';
import { text } from './protect';
import { getTimezone } from './settings';
import { database, type TargetDoc } from './db';
import type { AppEnv } from './types';

export const payId = (userId: number, month: string) => `${userId}:${month}`;
export { toInput as targetInput };

const toInput = (t: TargetDoc): TargetInput => ({
  label: t.label, targetQuantity: t.target_quantity, completedQuantity: t.completed_quantity, bonusPaise: t.bonus_paise,
});

export function calculate(month: string, salaryPaise: number, rows: TargetInput[]): Compensation {
  const targets = rows.map((row) => {
    const targetMet = row.completedQuantity >= row.targetQuantity;
    return { ...row, targetMet, earnedBonusPaise: targetMet ? row.bonusPaise : 0 };
  });
  const earnedBonusPaise = targets.reduce((sum, t) => sum + t.earnedBonusPaise, 0);
  return { month, salaryPaise, targets, targetsMet: targets.filter((t) => t.targetMet).length, earnedBonusPaise, grossPaise: salaryPaise + earnedBonusPaise };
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

async function readCompensation(c: Context<AppEnv>, id: number) {
  const month = await selectedMonth(c);
  const pay = await database(c.env).employee_pay.findOne({ _id: payId(id, month) });
  c.header('Cache-Control', 'no-store');
  return c.json({ month, compensation: pay ? calculate(month, pay.salary_paise, (pay.targets ?? []).map(toInput)) : null });
}

export const compensation = new Hono<AppEnv>();
compensation.get('/', requireAuth, (c) => readCompensation(c, c.get('user').id));

export const compensationAdmin = new Hono<AppEnv>();
compensationAdmin.get('/users/:id/compensation', requireAuth, requireCap('compensation.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  if (!await database(c.env).users.findOne({ _id: id })) {
    throw new HTTPException(404, { message: 'Employee not found' });
  }
  return readCompensation(c, id);
});

compensationAdmin.put('/users/:id/compensation', requireAuth, requireCap('compensation.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const month = await selectedMonth(c);
  const body = await c.req.json().catch(() => null);
  const salaryPaise = wholeNumber(body?.salaryPaise, 0, 999_999_999, 'Salary');
  const targets = parseTargets(body?.targets);
  const db = database(c.env);
  const person = await db.users.findOne({ _id: id });
  if (!person) throw new HTTPException(404, { message: 'Employee not found' });

  // The month's targets are replaced as a whole, in the same transaction as the salary and its audit entry.
  await db.batch([
    db.employee_pay.replaceOne({ _id: payId(id, month) }, {
      user_id: id, month, salary_paise: salaryPaise,
      targets: targets.map((t) => ({ label: t.label, target_quantity: t.targetQuantity, completed_quantity: t.completedQuantity, bonus_paise: t.bonusPaise })),
    }, { upsert: true }),
    audit(db, c.get('user'), {
      action: 'compensation.update', entity: 'compensation', entityId: id,
      summary: `Updated ${month} pay and ${targets.length === 1 ? '1 target' : `${targets.length} targets`} for ${person.name}`,
      after: { month, targets: targets.map((t) => t.label) },
    }),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true });
});

/** Whole years between a YYYY-MM-DD birth date and today's date (YYYY-MM-DD). */
export function ageOn(dateOfBirth: string | null, today: string): number | null {
  if (!dateOfBirth) return null;
  const [by, bm, bd] = dateOfBirth.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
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
    const comp = p ? calculate(month, p.salary_paise, (p.targets ?? []).map(toInput)) : null;
    return {
      id: u.id, name: u.name, email: u.email, phone: u.phone ?? '', role: u.role, active: !!u.active,
      branch: u.site_id === null ? null : siteName.get(u.site_id) ?? null,
      dateOfBirth: u.date_of_birth ?? null, age: ageOn(u.date_of_birth ?? null, today),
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
    },
  });
});
