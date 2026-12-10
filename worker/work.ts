import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { forUsers, oversees, requireCap, teamUserIds } from './access';
import { idParam } from './attendance';
import { audit } from './audit';
import { requireAuth } from './auth';
import { isValidDate } from './geo';
import { jsonBody, positiveId, text } from './protect';
import { byId, database, nowSeconds, type Database, type RequestDoc, type TaskDoc } from './db';
import { BatchAborted, type Doc, type Filter } from './mongo';
import type { AppEnv, SessionUser } from './types';

const REQUEST_TYPES = ['leave', 'late', 'remote', 'other'] as const;
const REQUEST_STATUSES = ['pending', 'approved', 'declined'] as const;
const TASK_STATUSES = ['backlog', 'in_progress', 'on_hold', 'done'] as const;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

type RequestType = (typeof REQUEST_TYPES)[number];
type RequestStatus = (typeof REQUEST_STATUSES)[number];
type TaskStatus = (typeof TASK_STATUSES)[number];

function bad(message: string): never {
  throw new HTTPException(400, { message });
}
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

// ---- Requests ----
interface RequestRow {
  id: number; user_id: number; type: RequestType; start_date: string; end_date: string; reason: string;
  status: RequestStatus; review_note: string | null; reviewed_at: number | null; created_at: number;
  user_name?: string; user_email?: string;
}
export const presentRequest = (r: RequestRow) => ({
  id: r.id, userId: r.user_id, type: r.type, startDate: r.start_date, endDate: r.end_date, reason: r.reason,
  status: r.status, reviewNote: r.review_note, reviewedAt: r.reviewed_at ? r.reviewed_at * 1000 : null,
  createdAt: r.created_at * 1000,
  ...(r.user_name !== undefined ? { user: { id: r.user_id, name: r.user_name, email: r.user_email ?? '' } } : {}),
});

async function requestCounts(db: Database, filter: Filter) {
  const rows = await db.requests.aggregate<{ _id: RequestStatus; n: number }>([{ $match: filter }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  const counts = { pending: 0, approved: 0, declined: 0 };
  for (const r of rows) counts[r._id] = r.n;
  return counts;
}

/** Adds the person's name and email (the old JOIN users), dropping requests from people who no longer exist. */
async function withPeople(db: Database, rows: RequestDoc[]): Promise<RequestRow[]> {
  const people = await byId(db.users, rows.map((r) => r.user_id));
  return rows.filter((r) => people.has(r.user_id)).map((r) => ({ ...r, user_name: people.get(r.user_id)!.name, user_email: people.get(r.user_id)!.email }));
}

export const work = new Hono<AppEnv>();
for (const path of ['/requests', '/requests/*', '/tasks', '/tasks/*']) work.use(path, requireAuth);

work.get('/requests', async (c) => {
  const user = c.get('user');
  const status = c.req.query('status');
  if (status && !oneOf(REQUEST_STATUSES, status)) bad('Unknown status');
  const db = database(c.env);
  const [results, counts] = await Promise.all([
    db.requests.find({ user_id: user.id, ...(status ? { status } : {}) }, { sort: { created_at: -1, _id: -1 }, limit: 200 }),
    requestCounts(db, { user_id: user.id }),
  ]);
  return c.json({ requests: results.map(presentRequest), counts });
});

work.post('/requests', async (c) => {
  const user = c.get('user');
  const b = await jsonBody<{ type: string; startDate: string; endDate: string; reason: string }>(c);
  if (!oneOf(REQUEST_TYPES, b.type)) bad('Choose a request type');
  if (!isValidDate(b.startDate) || !isValidDate(b.endDate)) bad('Choose valid dates');
  if (b.endDate < b.startDate) bad('The end date must be on or after the start date');
  if ((Date.parse(b.endDate) - Date.parse(b.startDate)) / 86_400_000 > 90) bad('A single request can cover at most 90 days');
  const reason = text(b.reason, 'Reason', { min: 3, max: 500 });
  const db = database(c.env);
  const open = await db.requests.count({ user_id: user.id, status: 'pending' });
  if (open >= 20) bad('You have too many open requests. Wait for a review first.');
  const request: RequestDoc = {
    _id: await db.nextId('requests'), id: 0, user_id: user.id, type: b.type, start_date: b.startDate, end_date: b.endDate, reason,
    status: 'pending', review_note: null, reviewed_by: null, reviewed_at: null, created_at: nowSeconds(),
  };
  request.id = request._id;
  const { id: _, ...doc } = request;
  await db.batch([
    db.requests.insertOne(doc),
    audit(db, user, {
      action: 'request.create', entity: 'request', entityId: request.id,
      summary: `${user.name} requested ${b.type} ${b.startDate}${b.endDate !== b.startDate ? ` to ${b.endDate}` : ''}`,
      after: { type: b.type, startDate: b.startDate, endDate: b.endDate, reason },
    }),
  ]);
  return c.json({ request: presentRequest(request) }, 201);
});

work.delete('/requests/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const user = c.get('user');
  const db = database(c.env);
  const row = await db.requests.findOne({ _id: id, user_id: user.id, status: 'pending' });
  if (!row) throw new HTTPException(404, { message: 'Only your own open requests can be cancelled' });
  try {
    await db.batch([
      db.requests.deleteOne({ _id: id, user_id: user.id, status: 'pending' }).require(),
      audit(db, user, { action: 'request.cancel', entity: 'request', entityId: id, summary: `${user.name} cancelled a ${row.type} request for ${row.start_date}`, before: presentRequest(row) }),
    ]);
  } catch (err) {
    if (err instanceof BatchAborted) throw new HTTPException(404, { message: 'Only your own open requests can be cancelled' });
    throw err;
  }
  return c.json({ ok: true });
});

// ---- Tasks ----
interface TaskRow {
  id: number; title: string; description: string; status: TaskStatus; due_date: string | null;
  start_time: string | null; end_time: string | null; assignee_id: number | null; assignee_name: string | null;
  created_at: number; updated_at: number;
}
export const presentTask = (t: TaskRow) => ({
  id: t.id, title: t.title, description: t.description, status: t.status, dueDate: t.due_date,
  startTime: t.start_time, endTime: t.end_time,
  assignee: t.assignee_id ? { id: t.assignee_id, name: t.assignee_name ?? '' } : null,
  createdAt: t.created_at * 1000, updatedAt: t.updated_at * 1000,
});
/** Tasks in board order (in progress, backlog, on hold, done; then by due date, undated last; newest first), with the assignee's name. */
export async function listTasks(db: Database, filter: Filter, limit: number): Promise<TaskRow[]> {
  return db.tasks.aggregate<TaskRow>([
    { $match: filter },
    {
      $addFields: {
        _rank: { $switch: { branches: [{ case: { $eq: ['$status', 'in_progress'] }, then: 0 }, { case: { $eq: ['$status', 'backlog'] }, then: 1 }, { case: { $eq: ['$status', 'on_hold'] }, then: 2 }], default: 3 } },
        _undated: { $cond: [{ $eq: [{ $ifNull: ['$due_date', null] }, null] }, 1, 0] },
      },
    },
    { $sort: { _rank: 1, _undated: 1, due_date: 1, _id: -1 } },
    { $limit: limit },
    { $lookup: { from: 'users', localField: 'assignee_id', foreignField: '_id', as: '_assignee' } },
    { $addFields: { id: '$_id', assignee_name: { $ifNull: [{ $first: '$_assignee.name' }, null] } } },
    { $project: { _rank: 0, _undated: 0, _assignee: 0 } },
  ]);
}
const oneTask = async (db: Database, filter: Filter) => (await listTasks(db, filter, 1))[0] ?? null;

work.get('/tasks', async (c) => {
  const results = await listTasks(database(c.env), { assignee_id: c.get('user').id }, 200);
  return c.json({ tasks: results.map(presentTask) });
});

work.patch('/tasks/:id', async (c) => {
  const b = await jsonBody<{ status: string }>(c);
  if (!oneOf(TASK_STATUSES, b.status)) bad('Unknown task status');
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const db = database(c.env);
  const assigned = { _id: id, assignee_id: me.id };
  const before = await db.tasks.findOne(assigned);
  if (!before) throw new HTTPException(404, { message: 'Task not found' });
  try {
    await db.batch([
      db.tasks.updateOne(assigned, { $set: { status: b.status, updated_at: nowSeconds() } }).require(),
      audit(db, me, { action: 'task.update', entity: 'task', entityId: id, summary: `Updated status of task “${before.title}”`, after: { status: b.status } }),
    ]);
  } catch (err) {
    if (err instanceof BatchAborted) throw new HTTPException(404, { message: 'Task not found' });
    throw err;
  }
  const task = await oneTask(db, assigned);
  if (!task) throw new HTTPException(404, { message: 'Task not found' });
  return c.json({ task: presentTask(task) });
});

// ---- Team: review requests, manage tasks (admins everywhere, managers for their branches) ----
export const workAdmin = new Hono<AppEnv>();
workAdmin.use('*', requireAuth);

workAdmin.get('/requests', requireCap('requests.review'), async (c) => {
  const status = c.req.query('status');
  if (status && !oneOf(REQUEST_STATUSES, status)) bad('Unknown status');
  const db = database(c.env);
  const scope = forUsers(await teamUserIds(db, c.get('user')));
  const [rows, counts] = await Promise.all([
    db.requests.find({ ...scope, ...(status ? { status } : {}) }, { sort: { created_at: -1, _id: -1 }, limit: 200 }),
    requestCounts(db, scope),
  ]);
  return c.json({ requests: (await withPeople(db, rows)).map(presentRequest), counts });
});

workAdmin.patch('/requests/:id', requireCap('requests.review'), async (c) => {
  const b = await jsonBody<{ status: string; note: string }>(c);
  if (b.status !== 'approved' && b.status !== 'declined') bad('Choose approve or decline');
  const note = b.note === undefined || String(b.note).trim() === '' ? null : text(b.note, 'Note', { max: 300 });
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const db = database(c.env);
  const found = await db.requests.findOne({ _id: id });
  const owner = found ? await db.users.findOne({ _id: found.user_id }) : null;
  const current = found && owner ? { ...found, user_name: owner.name, user_email: owner.email, user_site: owner.site_id } : null;
  if (!current || !oversees(me, current.user_site)) throw new HTTPException(404, { message: 'Request not found' });
  if (current.user_id === me.id && me.access !== 'admin') throw new HTTPException(403, { message: 'Ask another manager or the owner to review your own request' });
  // The status guard makes two reviewers racing each other safe: only the first one changes anything.
  let updated: RequestDoc | null;
  try {
    [updated] = await db.batch([
      db.requests.findOneAndUpdate({ _id: id, status: 'pending' }, { $set: { status: b.status, review_note: note, reviewed_by: me.id, reviewed_at: nowSeconds() } }).require(),
      audit(db, me, {
        action: 'request.review', entity: 'request', entityId: id,
        summary: `${b.status === 'approved' ? 'Approved' : 'Declined'} ${current.user_name}’s ${current.type} request (${current.start_date})`,
        before: { status: current.status }, after: { status: b.status }, reason: note,
      }),
    ]);
  } catch (err) {
    if (err instanceof BatchAborted) throw new HTTPException(409, { message: 'This request was already reviewed' });
    throw err;
  }
  return c.json({ request: presentRequest({ ...updated!, user_name: current.user_name, user_email: current.user_email }) });
});

interface TaskInput { title: string; description: string; status: string; dueDate: string | null; startTime: string | null; endTime: string | null; assigneeId: number | null }

async function validTask(db: Database, me: SessionUser, b: Partial<TaskInput>, partial: boolean) {
  const out: Record<string, string | number | null> = {};
  if (!partial || b.title !== undefined) out.title = text(b.title, 'Title', { max: 120 });
  if (b.description !== undefined) out.description = b.description === null || String(b.description).trim() === '' ? '' : text(b.description, 'Details', { max: 1000 });
  if (b.status !== undefined) {
    if (!oneOf(TASK_STATUSES, b.status)) bad('Unknown task status');
    out.status = b.status;
  }
  if (b.dueDate !== undefined) {
    if (b.dueDate !== null && !isValidDate(b.dueDate)) bad('Choose a valid due date');
    out.due_date = b.dueDate;
  }
  for (const [key, col] of [['startTime', 'start_time'], ['endTime', 'end_time']] as const) {
    const v = b[key];
    if (v === undefined) continue;
    if (v !== null && !TIME_RE.test(v)) bad('Times must look like 09:30');
    out[col] = v;
  }
  if (b.assigneeId !== undefined) {
    if (b.assigneeId === null) {
      out.assignee_id = null;
    } else {
      // Strict: `true` or "1.0" must not quietly become person #1.
      const assigneeId = positiveId(b.assigneeId);
      const assignee = assigneeId === null ? null
        : await db.users.findOne({ _id: assigneeId, active: true });
      if (!assignee || !(oversees(me, assignee.site_id) || assignee.id === me.id)) bad('Choose an active member of your team');
      out.assignee_id = assignee.id;
    }
  }
  return out;
}

/** Tasks a person may manage: everything for admins; for managers, their team's tasks and ones they created. */
async function taskScope(db: Database, me: SessionUser): Promise<Filter> {
  const team = await teamUserIds(db, me);
  if (team === null) return {};
  return { $or: [{ created_by: me.id }, { assignee_id: { $in: team } }] };
}

async function loadTask(db: Database, me: SessionUser, id: number) {
  const task = await oneTask(db, { _id: id, ...await taskScope(db, me) });
  if (!task) throw new HTTPException(404, { message: 'Task not found' });
  return task;
}

workAdmin.get('/tasks', requireCap('tasks.manage'), async (c) => {
  const db = database(c.env);
  const results = await listTasks(db, await taskScope(db, c.get('user')), 300);
  return c.json({ tasks: results.map(presentTask) });
});

workAdmin.post('/tasks', requireCap('tasks.manage'), async (c) => {
  const me = c.get('user');
  const db = database(c.env);
  const fields = await validTask(db, me, await jsonBody<TaskInput>(c), false);
  fields.created_by = me.id;
  const id = await db.nextId('tasks');
  const now = nowSeconds();
  const doc: Omit<TaskDoc, 'id'> = {
    _id: id, title: '', description: '', status: 'backlog', due_date: null, start_time: null, end_time: null, assignee_id: null,
    created_by: me.id, created_at: now, updated_at: now, ...(fields as Doc),
  };
  await db.batch([
    db.tasks.insertOne(doc),
    audit(db, me, { action: 'task.create', entity: 'task', entityId: id, summary: `Created task “${fields.title}”`, after: fields }),
  ]);
  const task = await oneTask(db, { _id: id });
  return c.json({ task: presentTask(task!) }, 201);
});

workAdmin.patch('/tasks/:id', requireCap('tasks.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const db = database(c.env);
  const before = await loadTask(db, me, id);
  const fields = await validTask(db, me, await jsonBody<TaskInput>(c), true);
  const cols = Object.keys(fields);
  if (cols.length) {
    await db.batch([
      db.tasks.updateOne({ _id: id }, { $set: { ...fields, updated_at: nowSeconds() } }),
      audit(db, me, { action: 'task.update', entity: 'task', entityId: id, summary: `Updated task “${before.title}” (${cols.join(', ').replace(/_/g, ' ')})`, before: presentTask(before), after: fields }),
    ]);
  }
  const task = await oneTask(db, { _id: id });
  if (!task) throw new HTTPException(404, { message: 'Task not found' });
  return c.json({ task: presentTask(task) });
});

workAdmin.delete('/tasks/:id', requireCap('tasks.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const db = database(c.env);
  const before = await loadTask(db, me, id);
  await db.batch([
    db.tasks.deleteOne({ _id: id }),
    audit(db, me, { action: 'task.delete', entity: 'task', entityId: id, summary: `Deleted task “${before.title}”`, before: presentTask(before) }),
  ]);
  return c.json({ ok: true });
});

