import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { oversees, requireCap, teamScope } from './access';
import { idParam } from './attendance';
import { audit } from './audit';
import { requireAuth } from './auth';
import { isValidDate } from './geo';
import { text } from './protect';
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
async function body<T>(c: { req: { json: <J>() => Promise<J> } }): Promise<Partial<T>> {
  return c.req.json<Partial<T>>().catch(() => ({}));
}
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

// ---- Requests ----
interface RequestRow {
  id: number; user_id: number; type: RequestType; start_date: string; end_date: string; reason: string;
  status: RequestStatus; review_note: string | null; reviewed_at: number | null; created_at: number;
  user_name?: string; user_email?: string;
}
const presentRequest = (r: RequestRow) => ({
  id: r.id, userId: r.user_id, type: r.type, startDate: r.start_date, endDate: r.end_date, reason: r.reason,
  status: r.status, reviewNote: r.review_note, reviewedAt: r.reviewed_at ? r.reviewed_at * 1000 : null,
  createdAt: r.created_at * 1000,
  ...(r.user_name !== undefined ? { user: { id: r.user_id, name: r.user_name, email: r.user_email ?? '' } } : {}),
});

async function requestCounts(db: D1Database, where: { sql: string; binds: unknown[] }) {
  const { results } = await db
    .prepare(`SELECT r.status, COUNT(*) AS n FROM requests r JOIN users u ON u.id = r.user_id WHERE ${where.sql} GROUP BY r.status`)
    .bind(...where.binds)
    .all<{ status: RequestStatus; n: number }>();
  const counts = { pending: 0, approved: 0, declined: 0 };
  for (const r of results) counts[r.status] = r.n;
  return counts;
}

export const work = new Hono<AppEnv>();
for (const path of ['/requests', '/requests/*', '/tasks', '/tasks/*']) work.use(path, requireAuth);

work.get('/requests', async (c) => {
  const user = c.get('user');
  const status = c.req.query('status');
  if (status && !oneOf(REQUEST_STATUSES, status)) bad('Unknown status');
  const [{ results }, counts] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM requests WHERE user_id = ? ${status ? 'AND status = ?' : ''} ORDER BY created_at DESC, id DESC LIMIT 200`)
      .bind(...(status ? [user.id, status] : [user.id]))
      .all<RequestRow>(),
    requestCounts(c.env.DB, { sql: 'r.user_id = ?', binds: [user.id] }),
  ]);
  return c.json({ requests: results.map(presentRequest), counts });
});

work.post('/requests', async (c) => {
  const user = c.get('user');
  const b = await body<{ type: string; startDate: string; endDate: string; reason: string }>(c);
  if (!oneOf(REQUEST_TYPES, b.type)) bad('Choose a request type');
  if (!isValidDate(b.startDate) || !isValidDate(b.endDate)) bad('Choose valid dates');
  if (b.endDate < b.startDate) bad('The end date must be on or after the start date');
  if ((Date.parse(b.endDate) - Date.parse(b.startDate)) / 86_400_000 > 90) bad('A single request can cover at most 90 days');
  const reason = text(b.reason, 'Reason', { min: 3, max: 500 });
  const db = c.env.DB;
  const open = await db.prepare("SELECT COUNT(*) AS n FROM requests WHERE user_id = ? AND status = 'pending'").bind(user.id).first<{ n: number }>();
  if ((open?.n ?? 0) >= 20) bad('You have too many open requests. Wait for a review first.');
  const [inserted] = await db.batch<RequestRow>([
    db.prepare('INSERT INTO requests (user_id, type, start_date, end_date, reason) VALUES (?, ?, ?, ?, ?) RETURNING *')
      .bind(user.id, b.type, b.startDate, b.endDate, reason),
    db.prepare(
      `INSERT INTO audit_log (actor_id, actor_name, action, entity, entity_id, summary, after_json)
       VALUES (?, ?, 'request.create', 'request', last_insert_rowid(), ?, ?)`,
    ).bind(user.id, user.name, `${user.name} requested ${b.type} ${b.startDate}${b.endDate !== b.startDate ? ` to ${b.endDate}` : ''}`, JSON.stringify({ type: b.type, startDate: b.startDate, endDate: b.endDate, reason })),
  ]);
  return c.json({ request: presentRequest(inserted.results[0]) }, 201);
});

work.delete('/requests/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const user = c.get('user');
  const db = c.env.DB;
  const row = await db.prepare("SELECT * FROM requests WHERE id = ? AND user_id = ? AND status = 'pending'").bind(id, user.id).first<RequestRow>();
  if (!row) throw new HTTPException(404, { message: 'Only your own open requests can be cancelled' });
  const [res] = await db.batch([
    db.prepare("DELETE FROM requests WHERE id = ? AND user_id = ? AND status = 'pending'").bind(id, user.id),
    audit(db, user, { action: 'request.cancel', entity: 'request', entityId: id, summary: `${user.name} cancelled a ${row.type} request for ${row.start_date}`, before: presentRequest(row) }),
  ]);
  if (!res.meta.changes) throw new HTTPException(404, { message: 'Only your own open requests can be cancelled' });
  return c.json({ ok: true });
});

// ---- Tasks ----
interface TaskRow {
  id: number; title: string; description: string; status: TaskStatus; due_date: string | null;
  start_time: string | null; end_time: string | null; assignee_id: number | null; assignee_name: string | null;
  created_at: number; updated_at: number;
}
const presentTask = (t: TaskRow) => ({
  id: t.id, title: t.title, description: t.description, status: t.status, dueDate: t.due_date,
  startTime: t.start_time, endTime: t.end_time,
  assignee: t.assignee_id ? { id: t.assignee_id, name: t.assignee_name ?? '' } : null,
  createdAt: t.created_at * 1000, updatedAt: t.updated_at * 1000,
});
const TASK_SELECT = `SELECT t.*, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id`;
const TASK_ORDER = `ORDER BY CASE t.status WHEN 'in_progress' THEN 0 WHEN 'backlog' THEN 1 WHEN 'on_hold' THEN 2 ELSE 3 END, t.due_date IS NULL, t.due_date, t.id DESC`;

work.get('/tasks', async (c) => {
  const { results } = await c.env.DB.prepare(`${TASK_SELECT} WHERE t.assignee_id = ? ${TASK_ORDER} LIMIT 200`)
    .bind(c.get('user').id)
    .all<TaskRow>();
  return c.json({ tasks: results.map(presentTask) });
});

work.patch('/tasks/:id', async (c) => {
  const b = await body<{ status: string }>(c);
  if (!oneOf(TASK_STATUSES, b.status)) bad('Unknown task status');
  const id = idParam(c.req.param('id'));
  const db = c.env.DB;
  const [res, sel] = await db.batch<TaskRow>([
    db.prepare('UPDATE tasks SET status = ?, updated_at = unixepoch() WHERE id = ? AND assignee_id = ?').bind(b.status, id, c.get('user').id),
    db.prepare(`${TASK_SELECT} WHERE t.id = ? AND t.assignee_id = ?`).bind(id, c.get('user').id),
  ]);
  if (!res.meta.changes || !sel.results[0]) throw new HTTPException(404, { message: 'Task not found' });
  return c.json({ task: presentTask(sel.results[0]) });
});

// ---- Team: review requests, manage tasks (admins everywhere, managers for their branches) ----
export const workAdmin = new Hono<AppEnv>();
workAdmin.use('*', requireAuth);

workAdmin.get('/requests', requireCap('requests.review'), async (c) => {
  const status = c.req.query('status');
  if (status && !oneOf(REQUEST_STATUSES, status)) bad('Unknown status');
  const scope = teamScope(c.get('user'), 'u.site_id');
  const [{ results }, counts] = await Promise.all([
    c.env.DB.prepare(
      `SELECT r.*, u.name AS user_name, u.email AS user_email FROM requests r JOIN users u ON u.id = r.user_id
       WHERE ${scope.sql} ${status ? 'AND r.status = ?' : ''} ORDER BY r.created_at DESC, r.id DESC LIMIT 200`,
    )
      .bind(...scope.binds, ...(status ? [status] : []))
      .all<RequestRow>(),
    requestCounts(c.env.DB, scope),
  ]);
  return c.json({ requests: results.map(presentRequest), counts });
});

workAdmin.patch('/requests/:id', requireCap('requests.review'), async (c) => {
  const b = await body<{ status: string; note: string }>(c);
  if (b.status !== 'approved' && b.status !== 'declined') bad('Choose approve or decline');
  const note = b.note === undefined || String(b.note).trim() === '' ? null : text(b.note, 'Note', { max: 300 });
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const db = c.env.DB;
  const current = await db.prepare('SELECT r.*, u.name AS user_name, u.email AS user_email, u.site_id AS user_site FROM requests r JOIN users u ON u.id = r.user_id WHERE r.id = ?')
    .bind(id).first<RequestRow & { user_site: number | null }>();
  if (!current || !oversees(me, current.user_site)) throw new HTTPException(404, { message: 'Request not found' });
  if (current.user_id === me.id && me.access !== 'admin') throw new HTTPException(403, { message: 'Ask another manager or the owner to review your own request' });
  // The status guard makes two reviewers racing each other safe: only the first one changes anything.
  const [res, sel] = await db.batch<RequestRow>([
    db.prepare("UPDATE requests SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = unixepoch() WHERE id = ? AND status = 'pending'")
      .bind(b.status, note, me.id, id),
    db.prepare('SELECT r.*, u.name AS user_name, u.email AS user_email FROM requests r JOIN users u ON u.id = r.user_id WHERE r.id = ?').bind(id),
    db.prepare(
      `INSERT INTO audit_log (actor_id, actor_name, action, entity, entity_id, summary, before_json, after_json, reason)
       SELECT ?, ?, 'request.review', 'request', ?, ?, ?, ?, ? WHERE changes() > 0`,
    ).bind(me.id, me.name, id, `${b.status === 'approved' ? 'Approved' : 'Declined'} ${current.user_name}’s ${current.type} request (${current.start_date})`,
      JSON.stringify({ status: current.status }), JSON.stringify({ status: b.status }), note),
  ]);
  if (!res.meta.changes) throw new HTTPException(409, { message: 'This request was already reviewed' });
  return c.json({ request: presentRequest(sel.results[0]) });
});

interface TaskInput { title: string; description: string; status: string; dueDate: string | null; startTime: string | null; endTime: string | null; assigneeId: number | null }

async function validTask(db: D1Database, me: SessionUser, b: Partial<TaskInput>, partial: boolean) {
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
    if (b.assigneeId !== null) {
      const assignee = await db.prepare('SELECT id, site_id FROM users WHERE id = ? AND active = 1').bind(Number(b.assigneeId)).first<{ id: number; site_id: number | null }>();
      if (!assignee || !(oversees(me, assignee.site_id) || assignee.id === me.id)) bad('Choose an active member of your team');
    }
    out.assignee_id = b.assigneeId === null ? null : Number(b.assigneeId);
  }
  return out;
}

/** Tasks a person may manage: everything for admins; for managers, their team's tasks and ones they created. */
function taskScope(me: SessionUser) {
  if (me.access === 'admin') return { sql: '1 = 1', binds: [] as number[] };
  const team = teamScope(me, 'au.site_id');
  return { sql: `(t.created_by = ? OR t.assignee_id IN (SELECT au.id FROM users au WHERE ${team.sql}))`, binds: [me.id, ...team.binds] };
}

async function loadTask(db: D1Database, me: SessionUser, id: number) {
  const scope = taskScope(me);
  const task = await db.prepare(`${TASK_SELECT} WHERE t.id = ? AND ${scope.sql}`).bind(id, ...scope.binds).first<TaskRow>();
  if (!task) throw new HTTPException(404, { message: 'Task not found' });
  return task;
}

workAdmin.get('/tasks', requireCap('tasks.manage'), async (c) => {
  const scope = taskScope(c.get('user'));
  const { results } = await c.env.DB.prepare(`${TASK_SELECT} WHERE ${scope.sql} ${TASK_ORDER} LIMIT 300`).bind(...scope.binds).all<TaskRow>();
  return c.json({ tasks: results.map(presentTask) });
});

workAdmin.post('/tasks', requireCap('tasks.manage'), async (c) => {
  const me = c.get('user');
  const db = c.env.DB;
  const fields = await validTask(db, me, await body<TaskInput>(c), false);
  fields.created_by = me.id;
  const cols = Object.keys(fields);
  const [inserted] = await db.batch<{ id: number }>([
    db.prepare(`INSERT INTO tasks (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) RETURNING id`).bind(...cols.map((k) => fields[k])),
    db.prepare(
      `INSERT INTO audit_log (actor_id, actor_name, action, entity, entity_id, summary, after_json)
       VALUES (?, ?, 'task.create', 'task', last_insert_rowid(), ?, ?)`,
    ).bind(me.id, me.name, `Created task “${fields.title}”`, JSON.stringify(fields)),
  ]);
  const task = await db.prepare(`${TASK_SELECT} WHERE t.id = ?`).bind(inserted.results[0].id).first<TaskRow>();
  return c.json({ task: presentTask(task!) }, 201);
});

workAdmin.patch('/tasks/:id', requireCap('tasks.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const db = c.env.DB;
  const before = await loadTask(db, me, id);
  const fields = await validTask(db, me, await body<TaskInput>(c), true);
  const cols = Object.keys(fields);
  if (cols.length) {
    await db.batch([
      db.prepare(`UPDATE tasks SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = unixepoch() WHERE id = ?`).bind(...cols.map((k) => fields[k]), id),
      audit(db, me, { action: 'task.update', entity: 'task', entityId: id, summary: `Updated task “${before.title}” (${cols.join(', ').replace(/_/g, ' ')})`, before: presentTask(before), after: fields }),
    ]);
  }
  const task = await db.prepare(`${TASK_SELECT} WHERE t.id = ?`).bind(id).first<TaskRow>();
  if (!task) throw new HTTPException(404, { message: 'Task not found' });
  return c.json({ task: presentTask(task) });
});

workAdmin.delete('/tasks/:id', requireCap('tasks.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const me = c.get('user');
  const db = c.env.DB;
  const before = await loadTask(db, me, id);
  await db.batch([
    db.prepare('DELETE FROM tasks WHERE id = ?').bind(id),
    audit(db, me, { action: 'task.delete', entity: 'task', entityId: id, summary: `Deleted task “${before.title}”`, before: presentTask(before) }),
  ]);
  return c.json({ ok: true });
});

