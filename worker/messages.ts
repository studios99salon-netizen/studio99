// Messages: a note from the owner or a branch manager to one person, a few people or everyone. Each recipient sees
// it in the app (Home and the Messages screen) until they have read it. In-app only: nothing is sent by email or SMS.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { MAX_MESSAGE, MAX_RECIPIENTS, type Message, type SentMessage } from '../src/messages';
import { requireCap, teamFilter } from './access';
import { idParam } from './attendance';
import { audit } from './audit';
import { requireAuth } from './auth';
import { jsonBody, positiveId, text } from './protect';
import { byId, database, nowSeconds, type MessageDoc } from './db';
import { broadcastReceipts } from './message-receipts';
import { AUTO, type Filter } from './mongo';
import type { AppEnv, SessionUser } from './types';

/** How far back the app lists messages. */
const KEEP_DAYS = 90;
const LIST_LIMIT = 100;

/** Messages meant for this person: sent to everyone since they joined, or to them by name. Never their own. */
function inbox(me: SessionUser, joinedAt: number): Filter {
  const since = Math.max(joinedAt, nowSeconds() - KEEP_DAYS * 86_400);
  return { sender_id: { $ne: me.id }, created_at: { $gte: since }, $or: [{ audience: 'all' }, { recipient_ids: me.id }] };
}

const present = (m: MessageDoc, meId: number): Message => ({
  id: m.id, body: m.body, from: m.sender_name, sentAt: m.created_at * 1000, toEveryone: m.audience === 'all', read: (m.read_by ?? []).includes(meId),
});

export const messages = new Hono<AppEnv>();
messages.use('*', requireAuth);

messages.get('/', async (c) => {
  const me = c.get('user');
  const db = database(c.env);
  const person = await db.users.findOne({ _id: me.id });
  const rows = await db.messages.find(inbox(me, person?.created_at ?? 0), { sort: { created_at: -1, _id: -1 }, limit: LIST_LIMIT });
  const list = rows.map((m) => present(m, me.id));
  c.header('Cache-Control', 'no-store');
  return c.json({ messages: list, unread: list.filter((m) => !m.read).length });
});

/** Marks messages as read: the ones listed, or every unread one when no list is given. */
messages.post('/read', async (c) => {
  const me = c.get('user');
  const b = await jsonBody<{ ids: unknown }>(c);
  const ids = Array.isArray(b.ids) ? b.ids.map(positiveId).filter((n): n is number => n !== null).slice(0, LIST_LIMIT) : null;
  const db = database(c.env);
  const person = await db.users.findOne({ _id: me.id });
  await db.messages.updateMany({ ...inbox(me, person?.created_at ?? 0), ...(ids ? { _id: { $in: ids } } : {}), read_by: { $ne: me.id } }, { $addToSet: { read_by: me.id } });
  return c.json({ ok: true });
});

// ---- Sending: admins to anyone, branch managers to the people in their branches ----
export const messagesAdmin = new Hono<AppEnv>();
messagesAdmin.use('/messages', requireAuth);
messagesAdmin.use('/messages/*', requireAuth);

messagesAdmin.get('/messages', requireCap('tasks.manage'), async (c) => {
  const me = c.get('user');
  const db = database(c.env);
  const rows = await db.messages.find(me.access === 'admin' ? {} : { sender_id: me.id }, { sort: { created_at: -1, _id: -1 }, limit: LIST_LIMIT });
  const latestBroadcast = rows.find((m) => m.audience === 'all');
  const [people, activePeople] = await Promise.all([
    byId(db.users, rows.flatMap((m) => m.recipient_ids.slice(0, 5))),
    latestBroadcast ? db.users.find({ active: true, created_at: { $lte: latestBroadcast.created_at } }, { projection: { created_at: 1 } }) : [],
  ]);
  const sent: SentMessage[] = rows.map((m) => ({
    id: m.id, body: m.body, from: m.sender_name, sentAt: m.created_at * 1000, toEveryone: m.audience === 'all',
    to: m.recipient_ids.slice(0, 5).map((id) => people.get(id)?.name ?? 'Former employee'),
    ...(m.audience === 'all' ? broadcastReceipts(m, activePeople) : { recipients: m.recipient_ids.length, readBy: (m.read_by ?? []).length }),
  }));
  c.header('Cache-Control', 'no-store');
  return c.json({ messages: sent });
});

messagesAdmin.post('/messages', requireCap('tasks.manage'), async (c) => {
  const me = c.get('user');
  const b = await jsonBody<{ body: unknown; to: unknown }>(c);
  const body = text(b.body, 'Message', { max: MAX_MESSAGE });
  const db = database(c.env);

  let audience: 'all' | 'people' = 'people';
  let recipients: number[] = [];
  if (b.to === 'all' && me.access === 'admin') audience = 'all';
  else if (b.to === 'all') {
    // A branch manager's "everyone" is everyone in their branches.
    recipients = (await db.users.distinct<number>('_id', { ...teamFilter(me), active: true })).filter((id) => id !== me.id);
  } else {
    if (!Array.isArray(b.to)) throw new HTTPException(400, { message: 'Choose who to send it to' });
    const ids = [...new Set(b.to.map(positiveId))];
    if (ids.some((n) => n === null)) throw new HTTPException(400, { message: 'Choose people from the list' });
    if (ids.length > MAX_RECIPIENTS) throw new HTTPException(400, { message: `Choose up to ${MAX_RECIPIENTS} people, or send it to everyone` });
    recipients = (ids as number[]).filter((id) => id !== me.id);
    const found = recipients.length ? await db.users.count({ ...teamFilter(me), _id: { $in: recipients }, active: true }) : 0;
    if (found !== recipients.length) throw new HTTPException(400, { message: 'One of those people is not in your team or no longer has access' });
  }
  if (audience === 'people' && !recipients.length) throw new HTTPException(400, { message: 'Choose who to send it to' });

  const names = audience === 'all' ? [] : [...(await byId(db.users, recipients.slice(0, 3))).values()].map((u) => u.name);
  const whom = audience === 'all' ? 'everyone' : recipients.length <= 3 ? names.join(', ') : `${recipients.length} people`;
  const [{ insertedId }] = await db.batch([
    db.messages.insertOne({ _id: AUTO, sender_id: me.id, sender_name: me.name, body, audience, recipient_ids: recipients, read_by: [], created_at: nowSeconds() }),
    audit(db, me, { action: 'message.send', entity: 'message', summary: `${me.name} sent a message to ${whom}`, after: { to: audience === 'all' ? 'all' : recipients, body } }),
  ]);
  return c.json({ id: insertedId, recipients: audience === 'all' ? null : recipients.length }, 201);
});

/** Takes a message back: it disappears from every recipient's app. */
messagesAdmin.delete('/messages/:id', requireCap('tasks.manage'), async (c) => {
  const me = c.get('user');
  const id = idParam(c.req.param('id'));
  const db = database(c.env);
  const row = await db.messages.findOne({ _id: id, ...(me.access === 'admin' ? {} : { sender_id: me.id }) });
  if (!row) throw new HTTPException(404, { message: 'Message not found' });
  await db.batch([
    db.messages.deleteOne({ _id: id }),
    audit(db, me, { action: 'message.remove', entity: 'message', entityId: id, summary: `${me.name} removed a message`, before: { body: row.body } }),
  ]);
  return c.json({ ok: true });
});
