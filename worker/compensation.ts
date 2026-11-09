import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Compensation, CompensationInput } from '../src/compensation';
import { requireCap } from './access';
import { idParam } from './attendance';
import { audit } from './audit';
import { requireAuth } from './auth';
import { dateInTimezone } from './geo';
import { text } from './protect';
import { getTimezone } from './settings';
import type { AppEnv } from './types';

const SELECT = `SELECT month, salary_paise AS salaryPaise, bonus_paise AS bonusPaise, target_label AS targetLabel,
  target_quantity AS targetQuantity, completed_quantity AS completedQuantity FROM employee_compensation WHERE user_id = ? AND month = ?`;
type Row = CompensationInput & { month: string };

function calculate(row: Row): Compensation {
  const targetMet = row.completedQuantity >= row.targetQuantity;
  const earnedBonusPaise = targetMet ? row.bonusPaise : 0;
  return { ...row, targetMet, earnedBonusPaise, grossPaise: row.salaryPaise + earnedBonusPaise };
}

async function selectedMonth(c: Context<AppEnv>) {
  const month = c.req.query('month') ?? dateInTimezone(new Date(), await getTimezone(c.env)).slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.startsWith('0000')) {
    throw new HTTPException(400, { message: 'Choose a valid month' });
  }
  return month;
}

function wholeNumber(value: unknown, min: number, max: number, label: string) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new HTTPException(400, { message: `${label} is outside the allowed range` });
  }
  return value;
}

async function readCompensation(c: Context<AppEnv>, id: number) {
  const month = await selectedMonth(c);
  const row = await c.env.DB.prepare(SELECT).bind(id, month).first<Row>();
  c.header('Cache-Control', 'no-store');
  return c.json({ month, compensation: row ? calculate(row) : null });
}

export const compensation = new Hono<AppEnv>();
compensation.get('/', requireAuth, (c) => readCompensation(c, c.get('user').id));

export const compensationAdmin = new Hono<AppEnv>();
compensationAdmin.get('/users/:id/compensation', requireAuth, requireCap('compensation.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  if (!await c.env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first()) {
    throw new HTTPException(404, { message: 'Employee not found' });
  }
  return readCompensation(c, id);
});

compensationAdmin.put('/users/:id/compensation', requireAuth, requireCap('compensation.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const month = await selectedMonth(c);
  const body = await c.req.json().catch(() => null);
  const row: Row = {
    month,
    salaryPaise: wholeNumber(body?.salaryPaise, 0, 999_999_999, 'Salary'),
    bonusPaise: wholeNumber(body?.bonusPaise, 0, 999_999_999, 'Bonus'),
    targetLabel: text(body?.targetLabel, 'Target name', { max: 100 }),
    targetQuantity: wholeNumber(body?.targetQuantity, 1, 999_999_999, 'Target'),
    completedQuantity: wholeNumber(body?.completedQuantity, 0, 999_999_999, 'Progress'),
  };
  const db = c.env.DB;
  const person = await db.prepare('SELECT name FROM users WHERE id = ?').bind(id).first<{ name: string }>();
  if (!person) throw new HTTPException(404, { message: 'Employee not found' });

  await db.batch([
    db.prepare(`INSERT INTO employee_compensation (user_id, month, salary_paise, bonus_paise, target_label, target_quantity, completed_quantity)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, month) DO UPDATE SET salary_paise = excluded.salary_paise, bonus_paise = excluded.bonus_paise,
      target_label = excluded.target_label, target_quantity = excluded.target_quantity, completed_quantity = excluded.completed_quantity`)
      .bind(id, month, row.salaryPaise, row.bonusPaise, row.targetLabel, row.targetQuantity, row.completedQuantity),
    audit(db, c.get('user'), {
      action: 'compensation.update', entity: 'compensation', entityId: id,
      summary: `Updated ${month} pay and target for ${person.name}`, after: { month },
    }),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true });
});
