// Personal goals: employees set and track their own; admins and branch managers can read them.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Goal } from '../src/compensation';
import { assertOversees, requireCap } from './access';
import { idParam } from './attendance';
import { requireAuth } from './auth';
import { wholeNumber } from './compensation';
import { isValidDate } from './geo';
import { text } from './protect';
import { database, nowSeconds, type Database } from './db';
import { AUTO } from './mongo';
import type { AppEnv } from './types';

const MAX_OPEN_GOALS = 50;
const MAX_QUANTITY = 999_999_999;

interface GoalRow {
  id: number; title: string; target_quantity: number | null; progress: number; due_date: string | null;
  done_at: number | null; created_at: number;
}
const present = (r: GoalRow): Goal => ({
  id: r.id, title: r.title, targetQuantity: r.target_quantity, progress: r.progress, dueDate: r.due_date,
  done: r.done_at !== null, doneAt: r.done_at === null ? null : r.done_at * 1000, createdAt: r.created_at * 1000,
});

// Open goals first, soonest due date first; then the 50 most recently finished.
export async function listGoals(db: Database, userId: number) {
  const [open, done] = await db.batch([
    db.employee_goals.find({ user_id: userId, done_at: null }, { sort: { created_at: 1, _id: 1 } }),
    db.employee_goals.find({ user_id: userId, done_at: { $ne: null } }, { sort: { done_at: -1, _id: -1 }, limit: 50 }),
  ]);
  // Dated goals first, soonest first (a stable sort keeps creation order within a day and for undated goals).
  open.sort((a, b) => (a.due_date === null ? 1 : 0) - (b.due_date === null ? 1 : 0) || (a.due_date ?? '').localeCompare(b.due_date ?? ''));
  return { goals: [...open, ...done].map(present) };
}

function targetQuantity(value: unknown) {
  return value === null || value === undefined ? null : wholeNumber(value, 1, MAX_QUANTITY, 'Goal target');
}
function dueDate(value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !isValidDate(value)) throw new HTTPException(400, { message: 'Choose a valid due date' });
  return value;
}

export const goals = new Hono<AppEnv>();
goals.use('*', requireAuth);

goals.get('/', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json(await listGoals(database(c.env), c.get('user').id));
});

goals.post('/', async (c) => {
  const user = c.get('user');
  const b = await c.req.json().catch(() => null);
  const title = text(b?.title, 'Goal', { max: 100 });
  const target = targetQuantity(b?.targetQuantity);
  const due = dueDate(b?.dueDate);
  const db = database(c.env);
  const open = await db.employee_goals.count({ user_id: user.id, done_at: null });
  if (open >= MAX_OPEN_GOALS) throw new HTTPException(400, { message: `You can have up to ${MAX_OPEN_GOALS} open goals. Finish or remove one first.` });
  const row: GoalRow = { id: 0, title, target_quantity: target, progress: 0, due_date: due, done_at: null, created_at: nowSeconds() };
  const { id: _, ...fields } = row;
  const { insertedId } = await db.employee_goals.insertOne({ _id: AUTO, user_id: user.id, ...fields });
  return c.json({ goal: present({ ...row, id: insertedId as number }) }, 201);
});

goals.patch('/:id', async (c) => {
  const user = c.get('user');
  const id = idParam(c.req.param('id'));
  const db = database(c.env);
  const row = await db.employee_goals.findOne({ _id: id, user_id: user.id });
  if (!row) throw new HTTPException(404, { message: 'Goal not found' });
  const b = await c.req.json().catch(() => null);
  if (!b || typeof b !== 'object') throw new HTTPException(400, { message: 'Nothing to change' });

  const title = 'title' in b ? text(b.title, 'Goal', { max: 100 }) : row.title;
  const target = 'targetQuantity' in b ? targetQuantity(b.targetQuantity) : row.target_quantity;
  const due = 'dueDate' in b ? dueDate(b.dueDate) : row.due_date;
  const progress = target === null ? 0 : 'progress' in b ? wholeNumber(b.progress, 0, MAX_QUANTITY, 'Progress') : row.progress;
  if ('done' in b && typeof b.done !== 'boolean') throw new HTTPException(400, { message: 'Choose done or not done' });
  // A counted goal is done once progress reaches the target; any other goal is done when its owner says so.
  const done = target !== null ? progress >= target : 'done' in b ? b.done : row.done_at !== null;
  const doneAt = done ? row.done_at ?? Math.floor(Date.now() / 1000) : null;

  const updated = await db.employee_goals.findOneAndUpdate({ _id: id, user_id: user.id },
    { $set: { title, target_quantity: target, progress, due_date: due, done_at: doneAt } });
  if (!updated) throw new HTTPException(404, { message: 'Goal not found' });
  return c.json({ goal: present(updated) });
});

goals.delete('/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const { changes } = await database(c.env).employee_goals.deleteOne({ _id: id, user_id: c.get('user').id });
  if (!changes) throw new HTTPException(404, { message: 'Goal not found' });
  return c.json({ ok: true });
});

export const goalsAdmin = new Hono<AppEnv>();
goalsAdmin.get('/users/:id/goals', requireAuth, requireCap('team.view'), async (c) => {
  const db = database(c.env);
  const person = await assertOversees(db, c.get('user'), idParam(c.req.param('id')));
  c.header('Cache-Control', 'no-store');
  return c.json(await listGoals(db, person.id));
});
