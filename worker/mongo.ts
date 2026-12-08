// MongoDB data layer.
//
// The Worker runs in AWS Mumbai next to the Atlas cluster (wrangler.jsonc placement) and talks to it directly.
// Workers cannot reuse a socket across requests, so each request opens one connection on its first query (~90 ms)
// and closes it when the request ends. Ordinary API requests connect directly. The client demo runs in MongoDO.
//
// Queries are built as `Op`s. Awaiting an op runs it on its own; `db.batch([...])` runs several in one MongoDB
// transaction, so a change and its audit entry are saved together or not at all (what D1's batch() gave us).
// An op marked `.require()` aborts its batch when it matches nothing, like the old `WHERE changes() > 0` guards.
// Any batch that writes to a journaled collection runs as a transaction and records each changed record's before and
// after copy in `change_log` (see worker/journal.ts); a write that touches a frozen record aborts its batch.
//
// Documents keep the old column names. Collections with numeric ids store them as `_id` (handed out by the
// `counters` collection) and every document read back carries the same number as `id` too.
import { AsyncLocalStorage } from 'node:async_hooks';
import { BSON, MongoClient, type ClientSession, type Db, type Document, type MongoClientOptions } from 'mongodb';
import {
  changedFields, freezeCovers, Frozen, frozenMessage, JOURNALED, journalId, ownerOf, redact, type Freeze, type WriteContext,
} from './journal';

export type Doc = Record<string, unknown>;
export type Filter = Record<string, unknown>;

/** Put in place of `_id` on insert to get the collection's next numeric id. */
export const AUTO = '$auto';

type OpName =
  | 'findOne' | 'find' | 'countDocuments' | 'aggregate' | 'distinct'
  | 'insertOne' | 'insertMany' | 'updateOne' | 'updateMany' | 'replaceOne' | 'deleteOne' | 'deleteMany'
  | 'findOneAndUpdate' | 'findOneAndDelete';

const READS: ReadonlySet<OpName> = new Set(['findOne', 'find', 'countDocuments', 'aggregate', 'distinct']);

export interface OpSpec {
  c: string; op: OpName; args: unknown[]; require?: boolean;
  /** Saved even where a freeze covers the record (still journaled). Only for a person's own consent; see despiteFreeze(). */
  despiteFreeze?: boolean;
}

export interface FindOptions {
  sort?: Record<string, 1 | -1>;
  limit?: number;
  skip?: number;
  projection?: Record<string, 0 | 1>;
  /** Case-insensitive sorting and matching, like SQLite's COLLATE NOCASE. */
  nocase?: boolean;
}

/** What a write reports. `changes` counts the documents it matched, inserted or deleted (D1's meta.changes). */
export interface WriteResult { changes: number; insertedId?: unknown; insertedIds?: unknown[]; upsertedId?: unknown }

type ExecResult = { results: unknown[] } | { aborted: number } | { duplicate: string } | { frozen: string };

/** Thrown by `batch()` when an op marked `.require()` matched nothing; nothing in the batch was saved. */
export class BatchAborted extends Error {
  constructor(readonly index: number) { super(`Batch aborted at operation ${index}`); }
}

/** A unique index refused a write (an email already in use, a request key already claimed...). */
class DuplicateKey extends Error {
  constructor(message: string) { super(message.startsWith('E11000') ? message : `E11000 ${message}`); }
}

export const isDuplicate = (err: unknown) => err instanceof DuplicateKey || /E11000/.test(String(err));
const isDriverDuplicate = (err: unknown) => (err as { code?: number } | null)?.code === 11000;

// ---------------------------------------------------------------------------------------------------------------
// Indexes. Created (idempotently) on the first connection in each Worker instance.

const INDEXES: Record<string, { key: Record<string, 1 | -1>; unique?: boolean }[]> = {
  users: [{ key: { email: 1 }, unique: true }, { key: { site_id: 1 } }, { key: { managed_site_ids: 1 } }],
  sessions: [{ key: { user_id: 1 } }, { key: { expires_at: 1 } }],
  login_failures: [{ key: { email: 1, at: 1 } }, { key: { at: 1 } }],
  attendance: [
    { key: { user_id: 1, date: 1 }, unique: true },
    { key: { date: 1 } },
    { key: { user_id: 1, checked_out_at: 1, checked_in_at: -1 } },
  ],
  requests: [{ key: { user_id: 1, created_at: -1 } }, { key: { status: 1, created_at: -1 } }],
  tasks: [{ key: { assignee_id: 1, status: 1 } }, { key: { created_by: 1 } }],
  audit_log: [{ key: { at: -1 } }, { key: { entity: 1, entity_id: 1 } }],
  idempotency_keys: [{ key: { created_at: 1 } }],
  employee_invites: [{ key: { code_hash: 1 }, unique: true }, { key: { expires_at: 1 } }],
  employee_pay: [{ key: { user_id: 1, month: 1 }, unique: true }],
  employee_goals: [{ key: { user_id: 1, done_at: 1, created_at: 1 } }],
  attendance_liveness: [{ key: { expires_at: 1 } }],
  messages: [{ key: { recipient_ids: 1, created_at: -1 } }, { key: { audience: 1, created_at: -1 } }, { key: { sender_id: 1, created_at: -1 } }],
  // The change journal (worker/journal.ts). Ids sort by time, so the newest come first on `_id: -1`.
  change_log: [{ key: { c: 1, doc_id: 1, _id: -1 } }, { key: { user_id: 1, _id: -1 } }, { key: { actor_id: 1, _id: -1 } }, { key: { batch: 1 } }],
};

const COLLECTIONS = [
  'counters', 'users', 'sessions', 'login_failures', 'sites', 'settings', 'attendance', 'requests', 'tasks',
  'attendance_faces', 'attendance_liveness', 'audit_log', 'idempotency_keys', 'employee_invites', 'employee_pay',
  'employee_goals', 'change_log', 'freezes', 'messages',
] as const;

async function ensureIndexes(db: Db) {
  await Promise.all(Object.entries(INDEXES).map(([name, specs]) =>
    db.collection(name).createIndexes(specs.map((s) => (s.unique ? { key: s.key, unique: true } : { key: s.key })))));
}

// ---------------------------------------------------------------------------------------------------------------
// The connection and the code that runs ops on it.

const NOCASE = { locale: 'en', strength: 2 } as const;

async function nextId(db: Db, name: string, session?: ClientSession): Promise<number> {
  const r = await db.collection<{ _id: string; seq: number }>('counters')
    .findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session });
  return r!.seq;
}

/** Numeric `_id` is also returned as `id`; other ids (ObjectIds) are dropped so results stay plain data. */
function out(doc: Document | null): Doc | null {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  if (typeof _id === 'number') return 'id' in rest ? { _id, ...rest } : { _id, id: _id, ...rest };
  if (typeof _id === 'string') return { _id, ...rest };
  return rest;
}

const write = (matched: number, upserted = 0, upsertedId?: unknown): WriteResult =>
  (upserted ? { changes: matched + upserted, upsertedId: plainId(upsertedId) } : { changes: matched });
/** The driver fills in an ObjectId when no _id is given; those stay inside the Durable Object. */
const plainId = (id: unknown) => (typeof id === 'number' || typeof id === 'string' ? id : undefined);

/** Runs one op. Writes to journaled collections go through `tracked`, which records them. */
function run(db: Db, o: OpSpec, session?: ClientSession, journal?: Journal): Promise<unknown> {
  if (journal && !READS.has(o.op) && JOURNALED.has(o.c)) return tracked(db, o, session!, journal);
  return raw(db, o, session);
}

async function raw(db: Db, o: OpSpec, session?: ClientSession): Promise<unknown> {
  const col = db.collection(o.c);
  const a = o.args as [Filter, Doc?, Doc?];
  switch (o.op) {
    case 'findOne': return out(await col.findOne(a[0], { session }));
    case 'find': {
      const opts = (a[1] ?? {}) as FindOptions;
      const cursor = col.find(a[0], { session });
      if (opts.projection) cursor.project(opts.projection);
      if (opts.nocase) cursor.collation(NOCASE);
      if (opts.sort) cursor.sort(opts.sort);
      if (opts.skip) cursor.skip(opts.skip);
      if (opts.limit) cursor.limit(opts.limit);
      return (await cursor.toArray()).map(out);
    }
    case 'countDocuments': return col.countDocuments(a[0], { session });
    case 'aggregate': {
      const opts = (a[1] ?? {}) as { nocase?: boolean };
      return (await col.aggregate(a[0] as unknown as Document[], opts.nocase ? { session, collation: NOCASE } : { session }).toArray()).map(out);
    }
    case 'distinct': return col.distinct(a[1] as unknown as string, a[0], { session });
    case 'insertOne': {
      const doc = { ...a[0] };
      if (doc._id === AUTO) doc._id = await nextId(db, o.c, session);
      await col.insertOne(doc, { session });
      return { changes: 1, insertedId: plainId(doc._id) } satisfies WriteResult;
    }
    case 'insertMany': {
      const docs = (a[0] as unknown as Doc[]).map((d) => ({ ...d }));
      for (const d of docs) if (d._id === AUTO) d._id = await nextId(db, o.c, session);
      if (docs.length) await col.insertMany(docs, { session });
      return { changes: docs.length, insertedIds: docs.map((d) => plainId(d._id)) } satisfies WriteResult;
    }
    case 'updateOne': { const r = await col.updateOne(a[0], a[1]!, { ...a[2], session }); return write(r.matchedCount, r.upsertedCount, r.upsertedId); }
    case 'updateMany': { const r = await col.updateMany(a[0], a[1]!, { ...a[2], session }); return write(r.matchedCount, r.upsertedCount); }
    case 'replaceOne': { const r = await col.replaceOne(a[0], a[1]!, { ...a[2], session }); return write(r.matchedCount, r.upsertedCount, r.upsertedId); }
    case 'deleteOne': return write((await col.deleteOne(a[0], { session })).deletedCount);
    case 'deleteMany': return write((await col.deleteMany(a[0], { session })).deletedCount);
    case 'findOneAndUpdate':
      return out(await col.findOneAndUpdate(a[0], a[1]!, { returnDocument: 'after', ...a[2], session }));
    case 'findOneAndDelete': return out(await col.findOneAndDelete(a[0], { session }));
  }
}

/**
 * The journal for one transaction attempt: checks freezes and keeps a before/after copy of every record written,
 * saved with the change itself. A retried transaction starts a fresh one.
 */
class Journal {
  readonly entries: Doc[] = [];
  #freezes: Freeze[] | undefined;
  constructor(private readonly db: Db, private readonly session: ClientSession, private readonly ctx: WriteContext | undefined, readonly batch: string) {}

  async #check(c: string, doc: Doc | null) {
    if (!doc || c === 'freezes') return;
    this.#freezes ??= (await this.db.collection('freezes').find({}, { session: this.session }).toArray()) as unknown as Freeze[];
    const hit = this.#freezes.find((f) => freezeCovers(f, c, doc));
    if (hit) throw new Frozen(frozenMessage(hit));
  }

  async record(c: string, before: Doc | null, after: Doc | null, despiteFreeze = false) {
    if (!despiteFreeze) {
      await this.#check(c, before);
      await this.#check(c, after);
    }
    const [b, a] = await Promise.all([redact(c, before), redact(c, after)]);
    const fields = changedFields(b, a);
    if (before && after && !fields.length) return; // saved without changing anything
    const now = Date.now();
    this.entries.push({
      _id: journalId(now), at: now, c, doc_id: (after ?? before)!._id, op: !before ? 'insert' : !after ? 'delete' : 'update',
      before: b, after: a, fields, user_id: ownerOf(c, after ?? before), batch: this.batch,
      actor_id: this.ctx?.actorId ?? null, actor_name: this.ctx?.actorName ?? 'System', request_id: this.ctx?.requestId ?? null,
      method: this.ctx?.method ?? null, path: this.ctx?.path ?? null,
    });
  }

  async flush() {
    if (this.entries.length) await this.db.collection('change_log').insertMany(this.entries as Document[], { session: this.session });
  }
}

/**
 * A write to a journaled collection: read the records it will touch, pin the write to exactly those (so what is
 * recorded is what changed), then read them back. Runs inside the batch's transaction, so the copy and the change
 * are saved together, and a frozen record aborts the whole batch.
 */
async function tracked(db: Db, o: OpSpec, session: ClientSession, j: Journal): Promise<unknown> {
  const col = db.collection(o.c);
  const [filter, ...rest] = o.args as [Filter, ...unknown[]];
  const pinned = (f: Filter): OpSpec => ({ ...o, args: [f, ...rest] });
  switch (o.op) {
    case 'insertOne':
    case 'insertMany': {
      const r = (await raw(db, o, session)) as WriteResult;
      const ids = o.op === 'insertOne' ? [r.insertedId] : (r.insertedIds ?? []);
      for (const d of await col.find({ _id: { $in: ids as never[] } }, { session }).toArray()) await j.record(o.c, null, d, o.despiteFreeze);
      return r;
    }
    case 'updateMany':
    case 'deleteMany': {
      const before = await col.find(filter, { session }).toArray();
      const ids = before.map((d) => d._id);
      const r = await raw(db, pinned({ $and: [filter, { _id: { $in: ids } }] }), session);
      const after = o.op === 'deleteMany' ? [] : await col.find({ _id: { $in: ids } }, { session }).toArray();
      const now = new Map(after.map((d) => [d._id as unknown, d]));
      for (const b of before) await j.record(o.c, b, now.get(b._id) ?? null, o.despiteFreeze);
      return r;
    }
    default: {
      // updateOne, replaceOne, deleteOne, findOneAndUpdate, findOneAndDelete
      const before = await col.findOne(filter, { session });
      const r = await raw(db, before ? pinned({ $and: [filter, { _id: before._id }] }) : o, session);
      const removed = o.op === 'deleteOne' || o.op === 'findOneAndDelete';
      const id = before ? before._id : ((r as WriteResult | null)?.upsertedId ?? (r as Doc | null)?._id);
      const after = removed || id === undefined ? null : await col.findOne({ _id: id as never }, { session });
      if (before || after) await j.record(o.c, before, after, o.despiteFreeze);
      return r;
    }
  }
}

const affected = (r: unknown) => r !== null && (typeof r !== 'object' || !('changes' in r) || (r as WriteResult).changes > 0);

class Abort extends Error { constructor(readonly index: number) { super('abort'); } }

const indexedDatabases = new Set<string>();

/** One connection to Atlas, opened on first use. */
class Engine {
  #client: MongoClient | undefined;
  #ready: Promise<Db> | undefined;
  constructor(private readonly env: Env) {}

  #db(): Promise<Db> {
    this.#ready ??= (async () => {
      // One request rarely runs queries in parallel; a small pool keeps the handshake count down.
      // (Cast: the Workers TLS typings make every socket option look required.)
      const options = {
        serverSelectionTimeoutMS: 10_000, maxPoolSize: 3, minPoolSize: 0, serverMonitoringMode: 'poll', appName: 'studio99-worker',
      } as MongoClientOptions;
      const client = new MongoClient(this.env.MONGODB_URI, options);
      this.#client = client;
      await client.connect();
      const db = client.db(this.env.MONGODB_DB);
      if (!indexedDatabases.has(db.databaseName)) {
        await ensureIndexes(db);
        indexedDatabases.add(db.databaseName);
      }
      return db;
    })().catch((err) => {
      this.#ready = undefined;
      this.#client?.close().catch(() => {});
      this.#client = undefined;
      throw err;
    });
    return this.#ready;
  }

  async exec(ops: OpSpec[]): Promise<ExecResult> {
    try {
      return await this.#exec(ops);
    } catch (err) {
      if (isDriverDuplicate(err)) return { duplicate: String((err as Error).message).slice(0, 300) };
      if (err instanceof Frozen) return { frozen: err.message };
      throw err;
    }
  }

  async #exec(input: OpSpec[]): Promise<ExecResult> {
    const db = await this.#db();
    // One id for everything this batch saves, so an activity entry leads to the record changes it made.
    const batch = crypto.randomUUID();
    const ops = input.map((o) => (o.c === 'audit_log' && o.op === 'insertOne' ? { ...o, args: [{ ...(o.args[0] as Doc), batch }] } : o));
    const writes = ops.filter((o) => !READS.has(o.op)).length;
    const journaled = ops.some((o) => !READS.has(o.op) && JOURNALED.has(o.c));
    const ctx = scope.getStore()?.ctx;
    if (!journaled && writes <= 1 && !(writes === 1 && ops.length > 1 && ops.some((o) => o.require))) {
      // Reads, or a single write: no transaction needed. Run in order so a read after the write sees it.
      const results: unknown[] = [];
      for (const [i, o] of ops.entries()) {
        const r = await run(db, o);
        if (o.require && !affected(r)) return { aborted: i };
        results.push(r);
      }
      return { results };
    }
    const session = this.#client!.startSession();
    try {
      let results: unknown[] = [];
      await session.withTransaction(async () => {
        results = [];
        const journal = journaled ? new Journal(db, session, ctx, batch) : undefined;
        for (const [i, o] of ops.entries()) {
          const r = await run(db, o, session, journal);
          if (o.require && !affected(r)) throw new Abort(i);
          results.push(r);
        }
        await journal?.flush();
      });
      return { results };
    } catch (err) {
      if (err instanceof Abort) return { aborted: err.index };
      throw err;
    } finally {
      await session.endSession();
    }
  }

  async nextId(name: string): Promise<number> {
    return nextId(await this.#db(), name);
  }

  async ping(): Promise<boolean> {
    await (await this.#db()).command({ ping: 1 });
    return true;
  }

  /**
   * The whole database as Extended JSON, in the same shape as scripts/backup-db.mjs writes, so
   * `npm run db:restore-check` can load it. The text is handed to `write` a document at a time and never held whole:
   * the change journal keeps a full copy of every change, so the database outgrows a Worker's memory in time.
   * Returns the document count of each collection.
   */
  async exportTo(write: (text: string) => Promise<void>, exportedAt: string): Promise<Record<string, number>> {
    const db = await this.#db();
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
    const counts: Record<string, number> = {};
    // Byte for byte what EJSON.stringify({ database, exportedAt, collections }, { relaxed: false }) gives.
    await write(`{"database":${JSON.stringify(db.databaseName)},"exportedAt":${JSON.stringify(exportedAt)},"collections":{`);
    for (const [i, name] of names.entries()) {
      await write(`${i ? ',' : ''}${JSON.stringify(name)}:[`);
      let n = 0;
      for await (const doc of db.collection(name).find({}, { batchSize: 500 })) {
        await write((n ? ',' : '') + BSON.EJSON.stringify(doc, { relaxed: false }));
        n++;
      }
      await write(']');
      counts[name] = n;
    }
    await write('}}');
    return counts;
  }

  /** Empties every collection except the id counters. Only allowed on a database whose name ends in "_test". */
  async reset(): Promise<void> {
    if (!this.env.MONGODB_DB.endsWith('_test')) throw new Error('reset() is only for test databases');
    const db = await this.#db();
    // Id counters keep counting, as in a real database: per-person limits must not carry over to a reused id.
    await Promise.all(COLLECTIONS.filter((name) => name !== 'counters').map((name) => db.collection(name).deleteMany({})));
  }

  async close(): Promise<void> {
    const client = this.#client;
    this.#client = undefined;
    this.#ready = undefined;
    await client?.close().catch(() => {});
  }
}

type Executor = Pick<Engine, 'exec' | 'nextId' | 'ping' | 'reset' | 'exportTo'>;

/** Outside a request scope (scripts, tests): a fresh connection for each call, closed straight after. */
class OneShot implements Executor {
  constructor(private readonly env: Env) {}
  async #with<R>(fn: (e: Engine) => Promise<R>): Promise<R> {
    const engine = new Engine(this.env);
    try { return await fn(engine); } finally { await engine.close(); }
  }
  exec(ops: OpSpec[]) { return this.#with((e) => e.exec(ops)); }
  nextId(name: string) { return this.#with((e) => e.nextId(name)); }
  ping() { return this.#with((e) => e.ping()); }
  reset() { return this.#with((e) => e.reset()); }
  exportTo(write: (text: string) => Promise<void>, exportedAt: string) { return this.#with((e) => e.exportTo(write, exportedAt)); }
}

const scope = new AsyncLocalStorage<{ engine?: Engine; env: Env; ctx?: WriteContext }>();

/** Tells the journal who is making changes in this request (and which request it is). */
export function setWriteContext(patch: Partial<WriteContext>) {
  const store = scope.getStore();
  if (!store) return;
  store.ctx = { actorId: null, actorName: 'System', requestId: null, method: null, path: null, ...store.ctx, ...patch };
}

/** Runs `fn` with one shared database connection, closed when it finishes. Wrap each request and cron run in it. */
export async function withDatabase<R>(env: Env, fn: () => Promise<R>): Promise<R> {
  const store: { engine?: Engine; env: Env; ctx?: WriteContext } = { env };
  try {
    return await scope.run(store, fn);
  } finally {
    await store.engine?.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Worker-side client.

/** A query that runs when awaited, or as part of `db.batch()`. */
export class Op<T> implements PromiseLike<T> {
  constructor(private readonly db: Mongo, readonly spec: OpSpec) {}
  /** Abort the batch (and throw BatchAborted) if this op matches nothing. */
  require(): this {
    this.spec.require = true;
    return this;
  }
  /**
   * Save this write even if a freeze covers the record. It is still journaled like any other change. Only for what a
   * person may always do with their own data: withdrawing consent, and the deletion that follows, cannot wait for an
   * admin to lift a freeze (Digital Personal Data Protection Act, 2023, section 6(4)).
   */
  despiteFreeze(): this {
    this.spec.despiteFreeze = true;
    return this;
  }
  then<A = T, B = never>(ok?: ((v: T) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    return this.db.batch([this]).then(([r]) => r as T).then(ok, fail);
  }
}

export class Collection<T extends Doc = Doc> {
  constructor(private readonly db: Mongo, readonly name: string) {}
  #op<R>(op: OpName, ...args: unknown[]) { return new Op<R>(this.db, { c: this.name, op, args }); }
  findOne(filter: Filter) { return this.#op<T | null>('findOne', filter); }
  find(filter: Filter, options?: FindOptions) { return this.#op<T[]>('find', filter, options); }
  count(filter: Filter = {}) { return this.#op<number>('countDocuments', filter); }
  aggregate<R = T>(pipeline: Doc[], options?: { nocase?: boolean }) { return this.#op<R[]>('aggregate', pipeline, options); }
  distinct<R = unknown>(field: string, filter: Filter = {}) { return this.#op<R[]>('distinct', filter, field); }
  insertOne(doc: Doc) { return this.#op<WriteResult>('insertOne', doc); }
  insertMany(docs: Doc[]) { return this.#op<WriteResult>('insertMany', docs); }
  updateOne(filter: Filter, update: Doc, options?: { upsert?: boolean }) { return this.#op<WriteResult>('updateOne', filter, update, options); }
  updateMany(filter: Filter, update: Doc) { return this.#op<WriteResult>('updateMany', filter, update); }
  replaceOne(filter: Filter, doc: Doc, options?: { upsert?: boolean }) { return this.#op<WriteResult>('replaceOne', filter, doc, options); }
  deleteOne(filter: Filter) { return this.#op<WriteResult>('deleteOne', filter); }
  deleteMany(filter: Filter) { return this.#op<WriteResult>('deleteMany', filter); }
  /** Returns the document after the update (or null when nothing matched). */
  findOneAndUpdate(filter: Filter, update: Doc, options?: { upsert?: boolean }) { return this.#op<T | null>('findOneAndUpdate', filter, update, options); }
  findOneAndDelete(filter: Filter) { return this.#op<T | null>('findOneAndDelete', filter); }
}

type Results<T extends readonly Op<unknown>[]> = { -readonly [K in keyof T]: T[K] extends Op<infer R> ? R : never };

export class Mongo {
  constructor(private readonly stub: Executor) {}

  collection<T extends Doc = Doc>(name: string) { return new Collection<T>(this, name); }

  /** Runs the ops in order; when more than one writes, inside one transaction. */
  async batch<const T extends readonly Op<unknown>[]>(ops: T): Promise<Results<T>> {
    if (!ops.length) return [] as unknown as Results<T>;
    const res = await this.stub.exec(ops.map((o) => o.spec));
    if ('aborted' in res) throw new BatchAborted(res.aborted);
    if ('duplicate' in res) throw new DuplicateKey(res.duplicate);
    if ('frozen' in res) throw new Frozen(res.frozen);
    return res.results as Results<T>;
  }

  nextId(name: string): Promise<number> { return this.stub.nextId(name); }
  ping(): Promise<boolean> { return this.stub.ping(); }
  reset(): Promise<void> { return this.stub.reset(); }
  /** Streams the whole database as Extended JSON to `write` (see Engine.exportTo). */
  exportTo(write: (text: string) => Promise<void>, exportedAt: string): Promise<Record<string, number>> { return this.stub.exportTo(write, exportedAt); }
}

/** The app's database: the current request's connection, or a one-off one outside a request. */
export function mongo(env: Env): Mongo {
  const store = scope.getStore();
  if (store) return new Mongo(store.engine ??= new Engine(store.env));
  return new Mongo(new OneShot(env));
}
