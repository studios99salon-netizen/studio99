// History and control: every record change from the journal, undo, and freezes. Admins only.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireCap } from './access';
import { forgetControl } from './app-state';
import { audit } from './audit';
import { requireAuth } from './auth';
import { database, nowSeconds, type ChangeDoc, type Database, type FreezeDoc } from './db';
import { isSecretMark, JOURNALED, redact, SECRET_FIELDS } from './journal';
import { AUTO, type Doc, type Filter, type Op } from './mongo';
import { jsonBody } from './protect';
import { forgetPolicy, getTimezone } from './settings';
import { dayBounds } from './calendar';
import { isValidDate } from './geo';
import { zonedEpoch } from './rules';
import type { AppEnv } from './types';

export const history = new Hono<AppEnv>();
history.use('*', requireAuth);

/** What each journaled collection is called on screen. */
const COLLECTION_LABELS: Record<string, string> = {
  users: 'Person', sites: 'Branch', settings: 'Setting', attendance: 'Attendance', requests: 'Request', tasks: 'Task',
  attendance_faces: 'Face reference', employee_invites: 'Invite', employee_pay: 'Pay & targets', employee_goals: 'Goal',
  freezes: 'Freeze', invoices: 'Invoice', customers: 'Customer',
};

/** History keeps no copy of these, so a change to them cannot be put back from here. */
const NOT_RESTORABLE: Record<string, string> = {
  attendance_faces: 'Face references are not kept in history. Set up the face again in People instead.',
};

const PAGE = 50;

const presentChange = (e: ChangeDoc) => ({
  id: e._id, at: e.at, collection: e.c, label: COLLECTION_LABELS[e.c] ?? e.c, docId: e.doc_id, op: e.op,
  before: e.before, after: e.after, fields: e.fields, userId: e.user_id, batch: e.batch,
  actor: e.actor_name, actorId: e.actor_id, requestId: e.request_id, method: e.method, path: e.path,
});

const docIdFrom = (raw: string | undefined): number | string | null => {
  if (!raw) return null;
  return /^\d+$/.test(raw) ? Number(raw) : raw.slice(0, 200);
};

/** The journal, newest first. Filter by collection, one record, whose record it is, or who made the change. */
history.get('/history', requireCap('audit.view'), async (c) => {
  const q = c.req.query();
  const filter: Filter = {};
  if (q.collection && JOURNALED.has(q.collection)) filter.c = q.collection;
  const docId = docIdFrom(q.docId);
  if (docId !== null && filter.c) filter.doc_id = docId;
  const userId = Number(q.userId ?? 0);
  if (Number.isSafeInteger(userId) && userId > 0) filter.user_id = userId;
  const actorId = Number(q.actorId ?? 0);
  if (Number.isSafeInteger(actorId) && actorId > 0) filter.actor_id = actorId;
  if (q.batch && /^[0-9a-f-]{36}$/.test(q.batch)) filter.batch = q.batch;
  const timezone = await getTimezone(c.env);
  // Ids start with the time in milliseconds (13 digits), so a day is a range of ids.
  const id: Record<string, string> = {};
  if (q.before && /^\d{13}-\d{4}-[0-9a-f]{6}$/.test(q.before)) id.$lt = q.before;
  if (isValidDate(q.day)) {
    const [from, to] = dayBounds(q.day, timezone, zonedEpoch);
    id.$gte = String(from * 1000).padStart(13, '0');
    const end = String(to * 1000).padStart(13, '0');
    if (!id.$lt || end < id.$lt) id.$lt = end;
  }
  if (Object.keys(id).length) filter._id = id;
  const rows = await database(c.env).change_log.find(filter, { sort: { _id: -1 }, limit: PAGE + 1 });
  const page = rows.slice(0, PAGE);
  c.header('Cache-Control', 'no-store');
  return c.json({ changes: page.map(presentChange), timezone, next: rows.length > PAGE ? page[page.length - 1]._id : null });
});

// ---------------------------------------------------------------------------------------------------------------
// Undo

/** The record as the journal would see it now: secret fields as fingerprints, no derived `id`. */
async function snapshot(c: string, doc: Doc | null): Promise<string> {
  if (!doc) return 'null';
  const { id, ...rest } = doc;
  const plain = id !== undefined && id !== rest._id ? { ...rest, id } : rest;
  return JSON.stringify(await redact(c, plain));
}

interface Planned { entry: ChangeDoc; op: Op<unknown> | null }

/**
 * Plans the writes that put each entry's record back the way it was before that change, newest change first.
 * Refuses when a record changed again since (unless `force`), or when history holds no copy of what is needed.
 */
async function planUndo(db: Database, entries: ChangeDoc[], force: boolean): Promise<Planned[]> {
  const sorted = [...entries].sort((a, b) => (a._id < b._id ? 1 : -1));
  // What each record should look like at this point in the undo, starting from how it is now.
  const state = new Map<string, Doc | null>();
  const plans: Planned[] = [];
  for (const entry of sorted) {
    const blocked = NOT_RESTORABLE[entry.c];
    if (blocked) throw new HTTPException(409, { message: blocked });
    const key = `${entry.c}:${String(entry.doc_id)}`;
    if (!state.has(key)) state.set(key, await db.collection(entry.c).findOne({ _id: entry.doc_id }));
    const current = state.get(key) ?? null;
    if (!force && (await snapshot(entry.c, current)) !== JSON.stringify(entry.after)) {
      throw new HTTPException(409, {
        message: `This ${(COLLECTION_LABELS[entry.c] ?? 'record').toLowerCase()} has changed again since. Undo the newer change first, or undo anyway to overwrite it.`,
      });
    }
    const target = entry.before ? { ...entry.before } : null;
    if (target) {
      // Secret fields were never copied into history; keep whatever the record holds now.
      for (const field of SECRET_FIELDS[entry.c] ?? []) {
        if (!isSecretMark(target[field])) continue;
        if (!current || current[field] === undefined) {
          throw new HTTPException(409, { message: 'This record held a password or other secret that history does not keep, so it cannot be brought back. Create it again instead.' });
        }
        target[field] = current[field];
      }
    }
    const col = db.collection(entry.c);
    const op = target ? col.replaceOne({ _id: entry.doc_id }, target, { upsert: true }) : current ? col.deleteOne({ _id: entry.doc_id }) : null;
    plans.push({ entry, op });
    state.set(key, target);
  }
  return plans;
}

function reasonFrom(body: { reason?: unknown }): string {
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3) throw new HTTPException(400, { message: 'Say why you are undoing this. It is kept in the activity log.' });
  if (reason.length > 500) throw new HTTPException(400, { message: 'Keep the reason under 500 characters' });
  return reason;
}

async function undo(c: import('hono').Context<AppEnv>, entries: ChangeDoc[], what: string) {
  const user = c.get('user');
  if (user.role !== 'admin') throw new HTTPException(403, { message: 'Admins only' });
  const body = await jsonBody<{ reason?: unknown; force?: unknown }>(c);
  const reason = reasonFrom(body);
  if (!entries.length) throw new HTTPException(404, { message: 'Nothing in history to undo' });
  const db = database(c.env);
  const plans = await planUndo(db, entries, body.force === true);
  const ops = plans.flatMap((p) => (p.op ? [p.op] : []));
  await db.batch([
    ...ops,
    audit(db, user, {
      action: 'history.undo', entity: 'history', summary: `${user.name} undid ${what}`, reason,
      after: { changes: entries.map((e) => e._id), forced: body.force === true },
    }),
  ]);
  if (entries.some((e) => e.c === 'settings')) { forgetPolicy(); forgetControl(); }
  return c.json({ ok: true, restored: plans.length });
}

/** Put one record back the way it was before one change. */
history.post('/history/:id/undo', requireCap('history.manage'), async (c) => {
  const id = c.req.param('id');
  const entry = /^\d{13}-\d{4}-[0-9a-f]{6}$/.test(id) ? await database(c.env).change_log.findOne({ _id: id }) : null;
  if (!entry) throw new HTTPException(404, { message: 'That change is not in history' });
  const label = (COLLECTION_LABELS[entry.c] ?? entry.c).toLowerCase();
  const what = entry.op === 'insert' ? `the creation of ${label} #${entry.doc_id}` : entry.op === 'delete' ? `the deletion of ${label} #${entry.doc_id}` : `a change to ${label} #${entry.doc_id}`;
  return undo(c, [entry], what);
});

/** Undo everything one action saved (an activity log entry), e.g. a branch removal and the people it touched. */
history.post('/history/batch/:batch/undo', requireCap('history.manage'), async (c) => {
  const batch = c.req.param('batch');
  if (!/^[0-9a-f-]{36}$/.test(batch)) throw new HTTPException(404, { message: 'Nothing in history to undo' });
  const db = database(c.env);
  const [entries, activity] = await db.batch([db.change_log.find({ batch }, { limit: 500 }), db.audit_log.findOne({ batch })]);
  return undo(c, entries, activity ? `“${activity.summary}”` : `${entries.length} record changes`);
});

// ---------------------------------------------------------------------------------------------------------------
// Freezes

const presentFreeze = (f: FreezeDoc) => ({
  id: f._id, collection: f.c, docId: f.doc_id, userId: f.user_id, month: f.month, label: f.label, reason: f.reason,
  by: f.by_name, at: f.at * 1000,
});

history.get('/freezes', requireCap('audit.view'), async (c) => {
  const rows = await database(c.env).freezes.find({}, { sort: { _id: -1 }, limit: 200 });
  c.header('Cache-Control', 'no-store');
  return c.json({ freezes: rows.map(presentFreeze) });
});

/**
 * Freeze a record, everything about one person, a month of attendance, pay or requests, or a whole collection.
 * While frozen, nobody can change it, admins included: clock-ins, corrections, edits and undo are all refused.
 */
history.post('/freezes', requireCap('history.manage'), async (c) => {
  const user = c.get('user');
  if (user.role !== 'admin') throw new HTTPException(403, { message: 'Admins only' });
  const body = await jsonBody<{ collection?: unknown; docId?: unknown; userId?: unknown; month?: unknown; reason?: unknown }>(c);
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 300) throw new HTTPException(400, { message: 'Give a reason (3 to 300 characters). It is shown to anyone who is stopped by the freeze.' });

  const db = database(c.env);
  const collection = typeof body.collection === 'string' && body.collection ? body.collection : null;
  if (collection !== null && (!JOURNALED.has(collection) || collection === 'freezes')) throw new HTTPException(400, { message: 'That kind of record cannot be frozen' });
  const docId = typeof body.docId === 'number' || (typeof body.docId === 'string' && body.docId) ? body.docId as number | string : null;
  if (docId !== null && collection === null) throw new HTTPException(400, { message: 'Say which kind of record to freeze' });
  const userId = typeof body.userId === 'number' && Number.isSafeInteger(body.userId) ? body.userId : null;
  const month = typeof body.month === 'string' && body.month ? body.month : null;
  if (month !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HTTPException(400, { message: 'Choose a month' });
  if (month !== null && collection !== null && !['attendance', 'employee_pay', 'requests', 'invoices'].includes(collection)) {
    throw new HTTPException(400, { message: 'Months can be frozen for attendance, pay, requests or invoices' });
  }
  if (collection === null && docId === null && userId === null && month === null) throw new HTTPException(400, { message: 'Say what to freeze' });

  let person: string | null = null;
  if (userId !== null) {
    const p = await db.users.findOne({ _id: userId });
    if (!p) throw new HTTPException(404, { message: 'That person does not exist' });
    if (p._id === user.id && collection === null) throw new HTTPException(400, { message: 'You cannot freeze your own account' });
    person = p.name;
  }
  if (docId !== null && !(await db.collection(collection!).findOne({ _id: docId }))) throw new HTTPException(404, { message: 'That record does not exist' });

  const kind = collection ? (COLLECTION_LABELS[collection] ?? collection).toLowerCase() : 'all records';
  const monthText = month ? new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : null;
  const label = docId !== null ? `${kind} #${docId}` : [collection ? `${kind} records` : 'all records', person && `of ${person}`, monthText && `for ${monthText}`].filter(Boolean).join(' ');

  const doc = { _id: AUTO, c: collection, doc_id: docId, user_id: userId, month, label, reason, by_id: user.id, by_name: user.name, at: nowSeconds() };
  const [{ insertedId }] = await db.batch([
    db.freezes.insertOne(doc),
    audit(db, user, { action: 'freeze.add', entity: 'history', summary: `${user.name} froze ${label}`, reason, after: { collection, docId, userId, month } }),
  ]);
  return c.json({ freeze: presentFreeze({ ...doc, _id: insertedId as number } as FreezeDoc) }, 201);
});

history.delete('/freezes/:id', requireCap('history.manage'), async (c) => {
  const user = c.get('user');
  if (user.role !== 'admin') throw new HTTPException(403, { message: 'Admins only' });
  const id = Number(c.req.param('id'));
  const db = database(c.env);
  const f = Number.isSafeInteger(id) ? await db.freezes.findOne({ _id: id }) : null;
  if (!f) throw new HTTPException(404, { message: 'That freeze was already lifted' });
  const body = await jsonBody<{ reason?: unknown }>(c);
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) || null : null;
  await db.batch([
    db.freezes.deleteOne({ _id: id }).require(),
    audit(db, user, { action: 'freeze.remove', entity: 'history', summary: `${user.name} unfroze ${f.label}`, reason, before: { label: f.label, reason: f.reason } }),
  ]);
  return c.json({ ok: true });
});
