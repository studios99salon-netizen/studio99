// Neon Serverless Postgres data layer.
//
// Each collection is stored as a table in the active Postgres schema (`DATABASE_SCHEMA`, defaulting to `MONGODB_DB` or
// "studio99") with native primary keys, unique constraints and JSONB expression indexes.
//
// Transport:
// - Read queries, single writes and non-journaled read batches run over Neon's stateless HTTPS `fetch` endpoint
//   (`neon()`), completing in a single HTTP round-trip with zero TCP/TLS/SCRAM connection handshake.
// - Multi-write batches and writes to journaled collections run inside a real Postgres transaction (`BEGIN ... COMMIT`)
//   over Neon's WebSocket `Client`, recording before/after snapshots in `change_log` and enforcing `freezes` atomically.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Client, neon, neonConfig } from '@neondatabase/serverless';
import {
  changedFields, freezeCovers, Frozen, frozenMessage, JOURNALED, journalId, ownerOf, redact, type Freeze, type WriteContext,
} from './journal';
import { DEMO_DATABASE } from './demo';

// Bind the real runtime fetch at load time so tests that spy on globalThis.fetch for external APIs do not intercept DB queries.
const nativeFetch: typeof fetch = globalThis.fetch.bind(globalThis);
neonConfig.fetchFunction = nativeFetch;

export type Doc = Record<string, unknown>;
export type Filter = Record<string, unknown>;

/** Put in place of `_id` on insert to get the collection's next numeric id. */
export const AUTO = '$auto';

type OpName =
  | 'findOne' | 'find' | 'countDocuments' | 'aggregate' | 'distinct'
  | 'insertOne' | 'insertMany' | 'updateOne' | 'updateMany' | 'replaceOne' | 'deleteOne' | 'deleteMany'
  | 'findOneAndUpdate' | 'findOneAndDelete';

const READS: ReadonlySet<OpName> = new Set(['findOne', 'find', 'countDocuments', 'aggregate', 'distinct']);

export interface OpSpec { c: string; op: OpName; args: unknown[]; require?: boolean }

export interface FindOptions {
  sort?: Record<string, 1 | -1>;
  limit?: number;
  skip?: number;
  projection?: Record<string, 0 | 1>;
  /** Case-insensitive sorting and matching, like SQLite's COLLATE NOCASE. */
  nocase?: boolean;
}

/** What a write reports. `changes` counts the documents it matched, inserted or deleted. */
export interface WriteResult { changes: number; insertedId?: unknown; insertedIds?: unknown[]; upsertedId?: unknown }

type ExecResult = { results: unknown[] } | { aborted: number } | { duplicate: string } | { frozen: string };

/** Thrown by `batch()` when an op marked `.require()` matched nothing; nothing in the batch was saved. */
export class BatchAborted extends Error {
  readonly index: number;
  constructor(index: number) { super(`Batch aborted at operation ${index}`); this.index = index; }
}

/** A unique index refused a write (an email already in use, a request key already claimed...). */
class DuplicateKey extends Error {
  constructor(message: string) { super(message.startsWith('E11000') ? message : `E11000 ${message}`); }
}

export const isDuplicate = (err: unknown) => err instanceof DuplicateKey || /E11000/.test(String(err));
/** A deadlock or serialization failure: Postgres undid this transaction and it is safe to run again. */
const isPgConflict = (err: unknown) => ['40P01', '40001'].includes((err as { code?: string } | null)?.code ?? '');
const isPgDuplicate = (err: unknown) => (err as { code?: string } | null)?.code === '23505';

// ---------------------------------------------------------------------------------------------------------------
// Schema & table layout.

export const COLLECTIONS = [
  'shift_delivery', 'counters', 'users', 'sessions', 'login_failures', 'sites', 'settings', 'attendance', 'requests', 'tasks',
  'attendance_faces', 'attendance_liveness', 'audit_log', 'idempotency_keys', 'employee_invites', 'employee_codes', 'employee_pay',
  'employee_goals', 'change_log', 'freezes', 'messages', 'invoices', 'services', 'customers',
] as const;

const VALID_TABLES: ReadonlySet<string> = new Set(COLLECTIONS);

const NUMERIC_ID_TABLES: ReadonlySet<string> = new Set([
  'users', 'sites', 'attendance', 'requests', 'tasks', 'attendance_faces', 'attendance_liveness',
  'audit_log', 'employee_goals', 'freezes', 'messages', 'invoices', 'employee_codes', 'customers',
]);

const STRING_ID_TABLES: ReadonlySet<string> = new Set([
  'counters', 'sessions', 'settings', 'idempotency_keys', 'employee_invites', 'employee_pay', 'change_log', 'shift_delivery',
]);

type IdKind = 'numeric' | 'string' | 'none';
const idKind = (table: string): IdKind =>
  NUMERIC_ID_TABLES.has(table) ? 'numeric' : STRING_ID_TABLES.has(table) ? 'string' : 'none';

function assertIdent(name: string, kind: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(name)) throw new Error(`Invalid SQL ${kind}: ${name}`);
  return `"${name}"`;
}

function assertTable(table: string): string {
  if (!VALID_TABLES.has(table)) throw new Error(`Unknown collection: ${table}`);
  return `"${table}"`;
}

const fq = (schema: string, table: string) => `${assertIdent(schema, 'schema')}.${assertTable(table)}`;

function activeSchema(env: Env): string {
  const envRec = env as unknown as Record<string, string | undefined>;
  // The client demo and the owner's test code (test-code.ts) switch database per request with MONGODB_DB. They must win
  // over the configured schema, or they would read, change and empty the live data.
  const name = envRec.MONGODB_DB;
  if (name && (name === DEMO_DATABASE || name.endsWith('_test'))) return name;
  return envRec.DATABASE_SCHEMA || envRec.MONGODB_DB || 'studio99';
}

function databaseUrl(env: Env): string {
  const url = (env as unknown as Record<string, string | undefined>).DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not configured');
  return url;
}

function schemaDdl(schema: string): string[] {
  const s = assertIdent(schema, 'schema');
  const stmts: string[] = [`CREATE SCHEMA IF NOT EXISTS ${s}`];
  for (const name of COLLECTIONS) {
    const kind = idKind(name);
    const pk = kind === 'numeric' ? '_id BIGINT PRIMARY KEY' : kind === 'string' ? '_id TEXT PRIMARY KEY' : '_pk BIGSERIAL PRIMARY KEY';
    stmts.push(`CREATE TABLE IF NOT EXISTS ${s}.${assertTable(name)} (${pk}, doc JSONB NOT NULL)`);
  }
  const idx = (name: string, table: string, expr: string, unique = false, where = '') =>
    `CREATE ${unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS "${name}" ON ${s}.${assertTable(table)} ${expr}${where ? ` WHERE ${where}` : ''}`;
  stmts.push(
    idx('users_email_uq', 'users', "((doc->>'email'))", true),
    idx('users_username_uq', 'users', "((doc->>'username'))", true, "jsonb_typeof(doc->'username') = 'string'"),
    idx('users_site_idx', 'users', "(((doc->>'site_id')::bigint))", false, "jsonb_typeof(doc->'site_id') = 'number'"),
    idx('sessions_user_idx', 'sessions', "(((doc->>'user_id')::bigint))"),
    idx('sessions_exp_idx', 'sessions', "(((doc->>'expires_at')::bigint))"),
    idx('login_failures_email_at_idx', 'login_failures', "((doc->>'email'), ((doc->>'at')::bigint))"),
    idx('attendance_user_date_uq', 'attendance', "(((doc->>'user_id')::bigint), (doc->>'date'))", true),
    idx('attendance_date_idx', 'attendance', "((doc->>'date'))"),
    idx('requests_user_idx', 'requests', "(((doc->>'user_id')::bigint), ((doc->>'created_at')::bigint) DESC)"),
    idx('requests_status_idx', 'requests', "((doc->>'status'), ((doc->>'created_at')::bigint) DESC)"),
    idx('tasks_assignee_idx', 'tasks', "(((doc->>'assignee_id')::bigint), (doc->>'status'))", false, "jsonb_typeof(doc->'assignee_id') = 'number'"),
    idx('audit_log_at_idx', 'audit_log', "(((doc->>'at')::bigint) DESC)"),
    idx('audit_log_entity_idx', 'audit_log', "((doc->>'entity'), ((doc->>'entity_id')::bigint))", false, "jsonb_typeof(doc->'entity_id') = 'number'"),
    idx('idempotency_created_idx', 'idempotency_keys', "(((doc->>'created_at')::bigint))"),
    idx('invites_code_uq', 'employee_invites', "((doc->>'code_hash'))", true),
    idx('employee_pay_user_month_uq', 'employee_pay', "(((doc->>'user_id')::bigint), (doc->>'month'))", true),
    idx('employee_goals_user_idx', 'employee_goals', "(((doc->>'user_id')::bigint))"),
    idx('invoices_number_uq', 'invoices', "((doc->>'number'))", true),
    idx('invoices_date_idx', 'invoices', "((doc->>'date') DESC, _id DESC)"),
    idx('invoices_phone_idx', 'invoices', "((doc->>'customer_phone'))"),
    idx('invoices_source_idx', 'invoices', "((doc->>'source'), (doc->>'date'))"),
    idx('employee_codes_code_uq', 'employee_codes', "((doc->>'code'))", true),
    idx('employee_codes_user_uq', 'employee_codes', "(((doc->>'user_id')::bigint))", true, "jsonb_typeof(doc->'user_id') = 'number'"),
    idx('customers_phone_idx', 'customers', "((doc->>'phone'))"),
    idx('customers_code_idx', 'customers', "((doc->>'dingg_code'))"),
    idx('services_pos_idx', 'services', "(((doc->>'position')::int))"),
    idx('messages_created_idx', 'messages', "(((doc->>'created_at')::bigint) DESC)"),
    idx('change_log_c_doc_idx', 'change_log', "((doc->>'c'), (doc->'doc_id'), _id DESC)"),
    idx('change_log_user_idx', 'change_log', "(((doc->>'user_id')::bigint), _id DESC)", false, "jsonb_typeof(doc->'user_id') = 'number'"),
    idx('change_log_actor_idx', 'change_log', "(((doc->>'actor_id')::bigint), _id DESC)", false, "jsonb_typeof(doc->'actor_id') = 'number'"),
    idx('change_log_batch_idx', 'change_log', "((doc->>'batch'))"),
  );
  return stmts;
}

const initializedSchemas = new Set<string>();

// ---------------------------------------------------------------------------------------------------------------
// Filter, sort, projection & update SQL compiler.

class Params {
  readonly values: unknown[] = [];
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
  json(v: unknown): string {
    return `${this.add(JSON.stringify(v))}::jsonb`;
  }
}

function validPath(field: string): string[] {
  const parts = field.split('.');
  for (const p of parts) {
    if (!/^[a-zA-Z0-9_]{1,64}$/.test(p)) throw new Error(`Invalid field path: ${field}`);
  }
  return parts;
}

function jsonExpr(parts: string[], col = 'doc'): string {
  return parts.reduce((acc, p) => `${acc}->'${p}'`, col);
}

function textExpr(parts: string[], col = 'doc'): string {
  if (parts.length === 1) return `${col}->>'${parts[0]}'`;
  return `${col}#>>'{${parts.join(',')}}'`;
}

function hasKeyExpr(parts: string[], col = 'doc'): string {
  if (parts.length === 1) return `(${col} ? '${parts[0]}')`;
  const parent = jsonExpr(parts.slice(0, -1), col);
  const last = parts[parts.length - 1];
  return `(jsonb_typeof(${parent}) = 'object' AND (${parent} ? '${last}'))`;
}

function isOpObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  return keys.length > 0 && keys.every((k) => k.startsWith('$'));
}

function compileExpr(expr: unknown, p: Params): string {
  if (typeof expr === 'number') return `${p.add(expr)}::double precision`;
  if (typeof expr === 'string') {
    if (expr.startsWith('$')) {
      const parts = validPath(expr.slice(1));
      const j = jsonExpr(parts);
      return `(CASE WHEN jsonb_typeof(${j}) = 'number' THEN (${j})::double precision ELSE NULL END)`;
    }
    return p.add(expr);
  }
  if (expr && typeof expr === 'object' && !Array.isArray(expr)) {
    const [op, arg] = Object.entries(expr)[0] ?? [];
    const list = Array.isArray(arg) ? arg : [];
    switch (op) {
      case '$ifNull': return `COALESCE(${compileExpr(list[0], p)}, ${compileExpr(list[1], p)})`;
      case '$add': return `(${list.map((x) => compileExpr(x, p)).join(' + ')})`;
      case '$subtract': return `(${compileExpr(list[0], p)} - ${compileExpr(list[1], p)})`;
      case '$gt': return `(${compileExpr(list[0], p)} > ${compileExpr(list[1], p)})`;
      case '$gte': return `(${compileExpr(list[0], p)} >= ${compileExpr(list[1], p)})`;
      case '$lt': return `(${compileExpr(list[0], p)} < ${compileExpr(list[1], p)})`;
      case '$lte': return `(${compileExpr(list[0], p)} <= ${compileExpr(list[1], p)})`;
      case '$eq': return `(${compileExpr(list[0], p)} = ${compileExpr(list[1], p)})`;
      case '$ne': return `(${compileExpr(list[0], p)} <> ${compileExpr(list[1], p)})`;
    }
  }
  throw new Error(`Unsupported $expr: ${JSON.stringify(expr)}`);
}

const SCALAR_INDEXED_TEXT: Readonly<Record<string, ReadonlySet<string>>> = {
  users: new Set(['email', 'username']),
  login_failures: new Set(['email']),
  attendance: new Set(['date']),
  requests: new Set(['status', 'start_date', 'end_date']),
  tasks: new Set(['status']),
  audit_log: new Set(['entity', 'action']),
  employee_invites: new Set(['code_hash']),
  employee_pay: new Set(['month']),
  employee_codes: new Set(['code']),
  invoices: new Set(['number', 'date', 'customer_phone', 'source']),
  customers: new Set(['phone', 'dingg_code']),
  change_log: new Set(['c', 'batch']),
};

const SCALAR_INDEXED_BIGINT: Readonly<Record<string, ReadonlySet<string>>> = {
  users: new Set(['site_id']),
  sessions: new Set(['user_id', 'expires_at']),
  attendance: new Set(['user_id']),
  requests: new Set(['user_id']),
  tasks: new Set(['assignee_id']),
  audit_log: new Set(['entity_id', 'at']),
  employee_pay: new Set(['user_id']),
  employee_goals: new Set(['user_id']),
  employee_codes: new Set(['user_id']),
  change_log: new Set(['user_id', 'actor_id']),
};

function compileFieldMatch(table: string, field: string, cond: unknown, p: Params): string {
  const kind = idKind(table);
  if (field === '_id' && kind !== 'none') {
    if (!isOpObject(cond)) {
      if (kind === 'numeric') {
        return typeof cond === 'number' && Number.isSafeInteger(cond) ? `_id = ${p.add(cond)}::bigint` : 'FALSE';
      }
      return typeof cond === 'string' ? `_id = ${p.add(cond)}::text` : 'FALSE';
    }
    const clauses: string[] = [];
    for (const [op, v] of Object.entries(cond)) {
      if (op === '$in' || op === '$nin') {
        const arr = Array.isArray(v) ? v : [];
        if (kind === 'numeric') {
          const nums = arr.filter((x): x is number => typeof x === 'number' && Number.isSafeInteger(x));
          if (!nums.length) clauses.push(op === '$in' ? 'FALSE' : 'TRUE');
          else clauses.push(op === '$in' ? `_id = ANY(${p.add(nums)}::bigint[])` : `NOT (_id = ANY(${p.add(nums)}::bigint[]))`);
        } else {
          const strs = arr.filter((x): x is string => typeof x === 'string');
          if (!strs.length) clauses.push(op === '$in' ? 'FALSE' : 'TRUE');
          else clauses.push(op === '$in' ? `_id = ANY(${p.add(strs)}::text[])` : `NOT (_id = ANY(${p.add(strs)}::text[]))`);
        }
      } else if (op === '$ne') {
        if (kind === 'numeric') clauses.push(typeof v === 'number' && Number.isSafeInteger(v) ? `_id <> ${p.add(v)}::bigint` : 'TRUE');
        else clauses.push(typeof v === 'string' ? `_id <> ${p.add(v)}::text` : 'TRUE');
      } else if (op === '$gt' || op === '$gte' || op === '$lt' || op === '$lte') {
        const sqlOp = op === '$gt' ? '>' : op === '$gte' ? '>=' : op === '$lt' ? '<' : '<=';
        if (kind === 'numeric' && typeof v === 'number') clauses.push(`_id ${sqlOp} ${p.add(v)}::bigint`);
        else if (kind === 'string' && typeof v === 'string') clauses.push(`_id ${sqlOp} ${p.add(v)}::text`);
        else clauses.push('FALSE');
      } else if (op === '$eq') {
        clauses.push(compileFieldMatch(table, field, v, p));
      } else {
        throw new Error(`Unsupported _id operator ${op}`);
      }
    }
    return clauses.length ? `(${clauses.join(' AND ')})` : 'TRUE';
  }

  const parts = validPath(field);
  const j = jsonExpr(parts);
  const t = textExpr(parts);
  const has = hasKeyExpr(parts);

  if (!isOpObject(cond)) {
    if (cond === undefined) return 'TRUE';
    if (cond === null) return `(NOT ${has} OR ${j} = 'null'::jsonb)`;
    if (parts.length === 1 && typeof cond === 'string' && SCALAR_INDEXED_TEXT[table]?.has(field)) {
      return `(${t} = ${p.add(cond)}::text)`;
    }
    if (parts.length === 1 && typeof cond === 'number' && Number.isSafeInteger(cond) && SCALAR_INDEXED_BIGINT[table]?.has(field)) {
      return `(jsonb_typeof(${j}) = 'number' AND (${t})::bigint = ${p.add(cond)}::bigint)`;
    }
    const vj = p.json(cond);
    const aj = p.json([cond]);
    return `(${j} = ${vj} OR (jsonb_typeof(${j}) = 'array' AND ${j} @> ${aj}))`;
  }

  const clauses: string[] = [];
  const regexOpts = typeof cond.$options === 'string' ? cond.$options : '';
  for (const [op, v] of Object.entries(cond)) {
    if (op === '$options') continue;
    switch (op) {
      case '$eq':
        clauses.push(compileFieldMatch(table, field, v, p));
        break;
      case '$ne':
        if (v === null) clauses.push(`(${has} AND ${j} <> 'null'::jsonb)`);
        else {
          const vj = p.json(v);
          const aj = p.json([v]);
          clauses.push(`(NOT ${has} OR (${j} <> ${vj} AND NOT (jsonb_typeof(${j}) = 'array' AND ${j} @> ${aj})))`);
        }
        break;
      case '$gt':
      case '$gte':
      case '$lt':
      case '$lte': {
        const sqlOp = op === '$gt' ? '>' : op === '$gte' ? '>=' : op === '$lt' ? '<' : '<=';
        if (typeof v === 'number') {
          if (parts.length === 1 && Number.isSafeInteger(v) && SCALAR_INDEXED_BIGINT[table]?.has(field)) {
            clauses.push(`(jsonb_typeof(${j}) = 'number' AND (${t})::bigint ${sqlOp} ${p.add(v)}::bigint)`);
          } else {
            clauses.push(`(jsonb_typeof(${j}) = 'number' AND (${j})::double precision ${sqlOp} ${p.add(v)}::double precision)`);
          }
        } else if (typeof v === 'string') {
          if (parts.length === 1 && SCALAR_INDEXED_TEXT[table]?.has(field)) {
            clauses.push(`(${t} ${sqlOp} ${p.add(v)}::text)`);
          } else {
            clauses.push(`(jsonb_typeof(${j}) = 'string' AND ${t} ${sqlOp} ${p.add(v)}::text)`);
          }
        } else {
          clauses.push('FALSE');
        }
        break;
      }
      case '$in':
      case '$nin': {
        const arr = Array.isArray(v) ? v : [];
        if (!arr.length) { clauses.push(op === '$in' ? 'FALSE' : 'TRUE'); break; }
        const nonNull = arr.filter((x) => x !== null);
        const hasNull = nonNull.length !== arr.length;
        const sub: string[] = [];
        if (hasNull) sub.push(`(NOT ${has} OR ${j} = 'null'::jsonb)`);
        if (nonNull.length) {
          const aj = p.json(nonNull);
          sub.push(`EXISTS (SELECT 1 FROM jsonb_array_elements(${aj}) AS _e WHERE ${j} = _e OR (jsonb_typeof(${j}) = 'array' AND ${j} @> jsonb_build_array(_e)))`);
        }
        const expr = sub.length === 1 ? sub[0] : `(${sub.join(' OR ')})`;
        clauses.push(op === '$in' ? expr : `NOT (${expr})`);
        break;
      }
      case '$regex': {
        const pat = String(v);
        const reOp = regexOpts.includes('i') ? '~*' : '~';
        clauses.push(`(jsonb_typeof(${j}) = 'string' AND ${t} ${reOp} ${p.add(pat)})`);
        break;
      }
      case '$type':
        clauses.push(`(jsonb_typeof(${j}) = ${p.add(String(v))})`);
        break;
      default:
        throw new Error(`Unsupported operator ${op} on ${field}`);
    }
  }
  return clauses.length ? `(${clauses.join(' AND ')})` : 'TRUE';
}

function compileFilter(table: string, filter: Filter | undefined, p: Params): string {
  if (!filter) return 'TRUE';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(filter)) {
    if (v === undefined) continue;
    if (k === '$and') {
      const list = (v as Filter[]).map((f) => compileFilter(table, f, p));
      parts.push(list.length ? `(${list.join(' AND ')})` : 'TRUE');
    } else if (k === '$or') {
      const list = (v as Filter[]).map((f) => compileFilter(table, f, p));
      parts.push(list.length ? `(${list.join(' OR ')})` : 'FALSE');
    } else if (k === '$expr') {
      parts.push(compileExpr(v, p));
    } else {
      parts.push(compileFieldMatch(table, k, v, p));
    }
  }
  return parts.length ? parts.join(' AND ') : 'TRUE';
}

function compileSort(table: string, sort: Record<string, 1 | -1> | undefined, nocase: boolean | undefined): string {
  if (!sort || !Object.keys(sort).length) return '';
  const kind = idKind(table);
  const terms = Object.entries(sort).map(([field, dir]) => {
    const d = dir === -1 ? 'DESC' : 'ASC';
    if (field === '_id' && kind !== 'none') return `_id ${d}`;
    const parts = validPath(field);
    const j = jsonExpr(parts);
    const t = textExpr(parts);
    if (nocase) {
      return `(CASE WHEN jsonb_typeof(${j}) = 'string' THEN to_jsonb(LOWER(${t})) ELSE COALESCE(${j}, 'null'::jsonb) END) ${d}`;
    }
    return `COALESCE(${j}, 'null'::jsonb) ${d}`;
  });
  return ` ORDER BY ${terms.join(', ')}`;
}

function compileSelectDoc(projection: Record<string, 0 | 1> | undefined): string {
  if (!projection || !Object.keys(projection).length) return 'doc';
  const entries = Object.entries(projection);
  const include = entries.some(([k, v]) => k !== '_id' && v === 1) || (entries.length === 1 && entries[0][0] === '_id' && entries[0][1] === 1);
  if (!include) {
    const drop = entries.filter(([, v]) => v === 0).map(([k]) => `'${validPath(k)[0]}'`);
    return drop.length ? `(${drop.reduce((acc, k) => `${acc} - ${k}`, 'doc')})` : 'doc';
  }
  const keys = new Set(entries.filter(([, v]) => v === 1).map(([k]) => validPath(k)[0]));
  if (projection._id !== 0) keys.add('_id');
  const pieces = [...keys].map((k) => `(CASE WHEN doc ? '${k}' THEN jsonb_build_object('${k}', doc->'${k}') ELSE '{}'::jsonb END)`);
  return pieces.length ? `(${pieces.join(' || ')})` : "'{}'::jsonb";
}

function ensureNestedObjectsSql(base: string, parts: string[]): string {
  let expr = base;
  for (let i = 1; i < parts.length; i++) {
    const prefix = parts.slice(0, i);
    const j = jsonExpr(prefix, expr);
    if (i === 1) {
      expr = `(CASE WHEN jsonb_typeof(${expr}->'${prefix[0]}') = 'object' THEN ${expr} ELSE ${expr} || '{"${prefix[0]}":{}}'::jsonb END)`;
    } else {
      expr = `(CASE WHEN jsonb_typeof(${j}) = 'object' THEN ${expr} ELSE jsonb_set(${expr}, '{${prefix.join(',')}}', '{}'::jsonb, true) END)`;
    }
  }
  return expr;
}

const UPDATE_OPS: ReadonlySet<string> = new Set(['$set', '$setOnInsert', '$unset', '$inc', '$pull', '$addToSet']);
/** Anything not translated must fail loudly: ignoring it would report a write that never happened. */
function assertUpdate(update: Doc) {
  for (const op of Object.keys(update)) if (!UPDATE_OPS.has(op)) throw new Error(`Unsupported update operator ${op}`);
}

function compileUpdateExpr(update: Doc, p: Params, base = 'doc'): string {
  assertUpdate(update);
  let expr = base;
  if (update.$set && typeof update.$set === 'object') {
    const top: Doc = {};
    const nested: [string[], unknown][] = [];
    for (const [k, v] of Object.entries(update.$set as Doc)) {
      if (v === undefined) continue;
      const parts = validPath(k);
      if (parts.length === 1) top[parts[0]] = v;
      else nested.push([parts, v]);
    }
    if (Object.keys(top).length) expr = `(${expr} || ${p.json(top)})`;
    for (const [parts, v] of nested) {
      expr = ensureNestedObjectsSql(expr, parts);
      expr = `jsonb_set(${expr}, '{${parts.join(',')}}', ${p.json(v)}, true)`;
    }
  }
  if (update.$unset && typeof update.$unset === 'object') {
    for (const k of Object.keys(update.$unset as Doc)) {
      const parts = validPath(k);
      expr = parts.length === 1 ? `(${expr} - '${parts[0]}')` : `(${expr} #- '{${parts.join(',')}}')`;
    }
  }
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, v] of Object.entries(update.$inc as Doc)) {
      const parts = validPath(k);
      const cur = jsonExpr(parts, expr);
      expr = ensureNestedObjectsSql(expr, parts);
      expr = `jsonb_set(${expr}, '{${parts.join(',')}}', to_jsonb(COALESCE((${cur})::double precision, 0) + ${p.add(Number(v))}::double precision), true)`;
    }
  }
  if (update.$pull && typeof update.$pull === 'object') {
    for (const [k, v] of Object.entries(update.$pull as Doc)) {
      const parts = validPath(k);
      const cur = jsonExpr(parts, expr);
      const vj = p.json(v);
      expr = `jsonb_set(${expr}, '{${parts.join(',')}}', COALESCE((SELECT jsonb_agg(_el) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${cur}) = 'array' THEN ${cur} ELSE '[]'::jsonb END) AS _el WHERE _el <> ${vj}), '[]'::jsonb), true)`;
    }
  }
  if (update.$addToSet && typeof update.$addToSet === 'object') {
    for (const [k, v] of Object.entries(update.$addToSet as Doc)) {
      const parts = validPath(k);
      const cur = jsonExpr(parts, expr);
      const vj = p.json(v);
      expr = ensureNestedObjectsSql(expr, parts);
      expr = `(CASE WHEN jsonb_typeof(${cur}) = 'array' THEN (CASE WHEN (${cur}) @> jsonb_build_array(${vj}) THEN ${expr} ELSE jsonb_set(${expr}, '{${parts.join(',')}}', (${cur}) || jsonb_build_array(${vj}), true) END) ELSE jsonb_set(${expr}, '{${parts.join(',')}}', jsonb_build_array(${vj}), true) END)`;
    }
  }
  return expr;
}

function buildUpsertBase(filter: Filter, update: Doc): Doc {
  const base: Doc = {};
  for (const [k, v] of Object.entries(filter)) {
    if (!k.startsWith('$') && !isOpObject(v) && v !== undefined) {
      const parts = validPath(k);
      if (parts.length === 1) base[parts[0]] = v;
    }
  }
  // Apply update operators in JS to construct the inserted document. $setOnInsert counts only here: an update of an
  // existing record leaves it out (compileUpdateExpr).
  for (const values of [update.$setOnInsert, update.$set]) {
    for (const [k, v] of Object.entries((values ?? {}) as Doc)) {
      if (v === undefined) continue;
      const parts = validPath(k);
      if (parts.length === 1) base[parts[0]] = v;
      else {
        let cur: Doc = base;
        for (let i = 0; i < parts.length - 1; i++) {
          if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
          cur = cur[parts[i]] as Doc;
        }
        cur[parts[parts.length - 1]] = v;
      }
    }
  }
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, v] of Object.entries(update.$inc as Doc)) {
      const parts = validPath(k);
      if (parts.length > 1) throw new Error(`Unsupported nested $inc on a new record: ${k}`);
      base[parts[0]] = Number(base[parts[0]] ?? 0) + Number(v);
    }
  }
  if (update.$addToSet && typeof update.$addToSet === 'object') {
    for (const [k, v] of Object.entries(update.$addToSet as Doc)) {
      const parts = validPath(k);
      if (parts.length === 1) {
        const arr = Array.isArray(base[parts[0]]) ? [...(base[parts[0]] as unknown[])] : [];
        if (!arr.some((x) => JSON.stringify(x) === JSON.stringify(v))) arr.push(v);
        base[parts[0]] = arr;
      }
    }
  }
  return base;
}

// ---------------------------------------------------------------------------------------------------------------
// Document formatting & Aggregate pipeline evaluator.

function out(doc: Doc | null | undefined): Doc | null {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  if (typeof _id === 'number') return 'id' in rest ? { _id, ...rest } : { _id, id: _id, ...rest };
  if (typeof _id === 'string') return { _id, ...rest };
  return rest;
}

const plainId = (id: unknown) => (typeof id === 'number' || typeof id === 'string' ? id : undefined);
const write = (matched: number, upserted = 0, upsertedId?: unknown): WriteResult =>
  (upserted ? { changes: matched + upserted, upsertedId: plainId(upsertedId) } : { changes: matched });

function evalStageValue(expr: unknown, doc: Doc): unknown {
  if (typeof expr === 'string') {
    if (expr.startsWith('$')) {
      const parts = expr.slice(1).split('.');
      let cur: unknown = doc;
      for (const p of parts) {
        if (Array.isArray(cur)) return cur.map((item) => (item && typeof item === 'object' ? (item as Doc)[p] : undefined));
        cur = cur && typeof cur === 'object' ? (cur as Doc)[p] : undefined;
      }
      return cur;
    }
    return expr;
  }
  if (!expr || typeof expr !== 'object' || Array.isArray(expr)) return expr;
  const [op, arg] = Object.entries(expr)[0] ?? [];
  const list = Array.isArray(arg) ? arg : [];
  switch (op) {
    case '$eq': return evalStageValue(list[0], doc) === evalStageValue(list[1], doc);
    case '$ifNull': {
      const v = evalStageValue(list[0], doc);
      return v === null || v === undefined ? evalStageValue(list[1], doc) : v;
    }
    case '$cond': return evalStageValue(list[0], doc) ? evalStageValue(list[1], doc) : evalStageValue(list[2], doc);
    case '$first': {
      const arr = evalStageValue(arg, doc);
      return Array.isArray(arr) && arr.length ? arr[0] : null;
    }
    case '$switch': {
      const spec = arg as { branches: { case: unknown; then: unknown }[]; default?: unknown };
      for (const b of spec.branches) if (evalStageValue(b.case, doc)) return evalStageValue(b.then, doc);
      return spec.default !== undefined ? evalStageValue(spec.default, doc) : null;
    }
    default:
      throw new Error(`Unsupported expression ${op}`);
  }
}

const JS_OPS: ReadonlySet<string> = new Set(['$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in']);

function matchesDocJs(doc: Doc, filter: Filter): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (v === undefined) continue;
    if (k === '$and') { if (!(v as Filter[]).every((f) => matchesDocJs(doc, f))) return false; continue; }
    if (k === '$or') { if (!(v as Filter[]).some((f) => matchesDocJs(doc, f))) return false; continue; }
    const actual = k.split('.').reduce<unknown>((acc, p) => (acc && typeof acc === 'object' ? (acc as Doc)[p] : undefined), doc);
    if (!isOpObject(v)) {
      if (v === null) { if (actual !== null && actual !== undefined) return false; }
      else if (Array.isArray(actual)) { if (!actual.includes(v)) return false; }
      else if (actual !== v) return false;
    } else {
      for (const [op, ov] of Object.entries(v)) {
        if (!JS_OPS.has(op)) throw new Error(`Unsupported operator ${op} on ${k}`);
        if (op === '$eq' && actual !== ov) return false;
        if (op === '$ne' && actual === ov) return false;
        if (op === '$gt' && !(typeof actual === typeof ov && (actual as number) > (ov as number))) return false;
        if (op === '$gte' && !(typeof actual === typeof ov && (actual as number) >= (ov as number))) return false;
        if (op === '$lt' && !(typeof actual === typeof ov && (actual as number) < (ov as number))) return false;
        if (op === '$lte' && !(typeof actual === typeof ov && (actual as number) <= (ov as number))) return false;
        if (op === '$in' && !(ov as unknown[]).includes(actual)) return false;
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Query runner abstraction (shared by Neon HTTP and WebSocket Client transactions).

interface Runner {
  query(text: string, params?: unknown[]): Promise<{ rows: Doc[]; rowCount: number }>;
}

/** Hands out `count` ids in a row and returns the last. */
async function nextSequence(runner: Runner, schema: string, name: string, count = 1): Promise<number> {
  const table = fq(schema, 'counters');
  const r = await runner.query(
    `INSERT INTO ${table} (_id, doc) VALUES ($1::text, jsonb_build_object('_id', $1::text, 'seq', $2::bigint))
     ON CONFLICT (_id) DO UPDATE SET doc = jsonb_set(${table}.doc, '{seq}', to_jsonb(((${table}.doc->>'seq')::bigint + $2::bigint)))
     RETURNING (doc->>'seq')::bigint AS seq`,
    [name, count],
  );
  return Number(r.rows[0]!.seq);
}

async function rawOp(runner: Runner, schema: string, o: OpSpec): Promise<unknown> {
  const table = fq(schema, o.c);
  const kind = idKind(o.c);
  const a = o.args as [Filter, Doc?, Doc?];

  switch (o.op) {
    case 'findOne': {
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const order = o.c === 'change_log' ? ' ORDER BY _id DESC' : '';
      const r = await runner.query(`SELECT doc FROM ${table} WHERE ${where}${order} LIMIT 1`, p.values);
      return out(r.rows[0]?.doc as Doc | undefined);
    }
    case 'find': {
      const opts = (a[1] ?? {}) as FindOptions;
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const select = compileSelectDoc(opts.projection);
      const order = compileSort(o.c, opts.sort, opts.nocase);
      const limit = opts.limit ? ` LIMIT ${Math.max(0, Math.floor(opts.limit))}` : '';
      const skip = opts.skip ? ` OFFSET ${Math.max(0, Math.floor(opts.skip))}` : '';
      const r = await runner.query(`SELECT ${select} AS doc FROM ${table} WHERE ${where}${order}${limit}${skip}`, p.values);
      return r.rows.map((row) => out(row.doc as Doc));
    }
    case 'countDocuments': {
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const r = await runner.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE ${where}`, p.values);
      return Number(r.rows[0]?.n ?? 0);
    }
    case 'distinct': {
      const field = String(a[1]);
      const parts = validPath(field);
      const j = jsonExpr(parts);
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const r = await runner.query(`SELECT DISTINCT ${j} AS val FROM ${table} WHERE ${where} AND ${hasKeyExpr(parts)}`, p.values);
      return r.rows.map((row) => row.val);
    }
    case 'aggregate': {
      const pipeline = (a[0] ?? []) as unknown as Doc[];
      const opts = (a[1] ?? {}) as { nocase?: boolean };
      // Fast SQL path for [$match, $group: { _id: '$field', n: { $sum: 1 } }].
      if (
        pipeline.length === 2 &&
        pipeline[0].$match &&
        pipeline[1].$group &&
        typeof (pipeline[1].$group as Doc)._id === 'string' &&
        ((pipeline[1].$group as Doc)._id as string).startsWith('$') &&
        JSON.stringify((pipeline[1].$group as Doc).n) === '{"$sum":1}'
      ) {
        const gField = ((pipeline[1].$group as Doc)._id as string).slice(1);
        const parts = validPath(gField);
        const j = jsonExpr(parts);
        const p = new Params();
        const where = compileFilter(o.c, pipeline[0].$match as Filter, p);
        const r = await runner.query(`SELECT ${j} AS _id, COUNT(*)::int AS n FROM ${table} WHERE ${where} GROUP BY ${j}`, p.values);
        return r.rows.map((row) => ({ _id: row._id, n: Number(row.n) }));
      }

      let idx = 0;
      let docs: Doc[];
      if (pipeline[0]?.$match) {
        const p = new Params();
        const where = compileFilter(o.c, pipeline[0].$match as Filter, p);
        const r = await runner.query(`SELECT doc FROM ${table} WHERE ${where}`, p.values);
        docs = r.rows.map((row) => ({ ...(row.doc as Doc) }));
        idx = 1;
      } else {
        const r = await runner.query(`SELECT doc FROM ${table}`);
        docs = r.rows.map((row) => ({ ...(row.doc as Doc) }));
      }

      for (; idx < pipeline.length; idx++) {
        const stage = pipeline[idx];
        if (stage.$match) {
          docs = docs.filter((d) => matchesDocJs(d, stage.$match as Filter));
        } else if (stage.$addFields) {
          const spec = stage.$addFields as Doc;
          docs = docs.map((d) => {
            const next: Doc = { ...d };
            for (const [k, expr] of Object.entries(spec)) next[k] = evalStageValue(expr, next);
            return next;
          });
        } else if (stage.$sort) {
          const s = stage.$sort as Record<string, 1 | -1>;
          docs.sort((x, y) => {
            for (const [k, dir] of Object.entries(s)) {
              let xv = x[k] as string | number | boolean | null | undefined;
              let yv = y[k] as string | number | boolean | null | undefined;
              if (opts.nocase && typeof xv === 'string') xv = xv.toLowerCase();
              if (opts.nocase && typeof yv === 'string') yv = yv.toLowerCase();
              if (xv === yv) continue;
              if (xv === null || xv === undefined) return dir === 1 ? -1 : 1;
              if (yv === null || yv === undefined) return dir === 1 ? 1 : -1;
              return (xv < yv ? -1 : 1) * dir;
            }
            return 0;
          });
        } else if (stage.$limit) {
          docs = docs.slice(0, Number(stage.$limit));
        } else if (stage.$lookup) {
          const lk = stage.$lookup as { from: string; localField: string; foreignField: string; as: string };
          const localVals = [...new Set(docs.map((d) => d[lk.localField]).filter((v) => v !== null && v !== undefined))];
          let foreignMap = new Map<unknown, Doc[]>();
          if (localVals.length) {
            const p = new Params();
            const fWhere = compileFilter(lk.from, { [lk.foreignField]: { $in: localVals } }, p);
            const r = await runner.query(`SELECT doc FROM ${fq(schema, lk.from)} WHERE ${fWhere}`, p.values);
            for (const row of r.rows) {
              const fd = row.doc as Doc;
              const fv = fd[lk.foreignField];
              const list = foreignMap.get(fv) ?? [];
              list.push(fd);
              foreignMap.set(fv, list);
            }
          }
          docs = docs.map((d) => ({ ...d, [lk.as]: foreignMap.get(d[lk.localField]) ?? [] }));
        } else if (stage.$unwind) {
          const field = String(stage.$unwind).replace(/^\$/, '');
          docs = docs.flatMap((d) => {
            const arr = d[field];
            return Array.isArray(arr) ? arr.map((item) => ({ ...d, [field]: item })) : [];
          });
        } else if (stage.$project) {
          const proj = stage.$project as Record<string, 0 | 1>;
          const inc = Object.entries(proj).some(([k, v]) => k !== '_id' && v === 1);
          docs = docs.map((d) => {
            if (!inc) {
              const copy = { ...d };
              for (const [k, v] of Object.entries(proj)) if (v === 0) delete copy[k];
              return copy;
            }
            const copy: Doc = {};
            if (proj._id !== 0 && '_id' in d) copy._id = d._id;
            for (const [k, v] of Object.entries(proj)) if (v === 1 && k in d) copy[k] = d[k];
            return copy;
          });
        } else if (stage.$group) {
          const grp = stage.$group as { _id: string; n?: { $sum: number } };
          if (JSON.stringify(grp.n) !== '{"$sum":1}' || Object.keys(grp).length !== 2) throw new Error('Only $group with a count is supported');
          const counts = new Map<unknown, number>();
          for (const d of docs) {
            const key = evalStageValue(grp._id, d);
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          docs = [...counts.entries()].map(([_id, n]) => ({ _id, n }));
        } else {
          throw new Error(`Unsupported pipeline stage ${Object.keys(stage)[0]}`);
        }
      }
      return docs.map((d) => out(d));
    }
    case 'insertOne': {
      const doc: Doc = { ...a[0] };
      if (doc._id === AUTO && kind === 'numeric') {
        const counters = fq(schema, 'counters');
        const { _id: _, ...rest } = doc;
        const r = await runner.query(
          `WITH _s AS (
             INSERT INTO ${counters} (_id, doc) VALUES ($1::text, jsonb_build_object('_id', $1::text, 'seq', 1))
             ON CONFLICT (_id) DO UPDATE SET doc = jsonb_set(${counters}.doc, '{seq}', to_jsonb(((${counters}.doc->>'seq')::bigint + 1)))
             RETURNING (doc->>'seq')::bigint AS id
           )
           INSERT INTO ${table} (_id, doc)
           SELECT id, ($2::jsonb || jsonb_build_object('_id', id)) FROM _s
           RETURNING _id`,
          [o.c, JSON.stringify(rest)],
        );
        return { changes: 1, insertedId: Number(r.rows[0]!._id) } satisfies WriteResult;
      }
      if (doc._id === AUTO) doc._id = await nextSequence(runner, schema, o.c);
      if (kind === 'numeric') {
        const id = Number(doc._id);
        doc._id = id;
        await runner.query(`INSERT INTO ${table} (_id, doc) VALUES ($1::bigint, $2::jsonb)`, [id, JSON.stringify(doc)]);
      } else if (kind === 'string') {
        const id = String(doc._id);
        doc._id = id;
        await runner.query(`INSERT INTO ${table} (_id, doc) VALUES ($1::text, $2::jsonb)`, [id, JSON.stringify(doc)]);
      } else {
        await runner.query(`INSERT INTO ${table} (doc) VALUES ($1::jsonb)`, [JSON.stringify(doc)]);
      }
      return { changes: 1, insertedId: plainId(doc._id) } satisfies WriteResult;
    }
    case 'insertMany': {
      const docs = (a[0] as unknown as Doc[]).map((d) => ({ ...d }));
      const unnumbered = docs.filter((d) => d._id === AUTO);
      if (unnumbered.length) {
        const last = await nextSequence(runner, schema, o.c, unnumbered.length);
        unnumbered.forEach((d, i) => { d._id = last - unnumbered.length + 1 + i; });
      }
      if (docs.length) {
        if (kind === 'numeric') {
          const p = new Params();
          const vals = docs.map((d) => { d._id = Number(d._id); return `(${p.add(d._id)}::bigint, ${p.json(d)})`; });
          await runner.query(`INSERT INTO ${table} (_id, doc) VALUES ${vals.join(', ')}`, p.values);
        } else if (kind === 'string') {
          const p = new Params();
          const vals = docs.map((d) => { d._id = String(d._id); return `(${p.add(d._id)}::text, ${p.json(d)})`; });
          await runner.query(`INSERT INTO ${table} (_id, doc) VALUES ${vals.join(', ')}`, p.values);
        } else {
          const p = new Params();
          const vals = docs.map((d) => `(${p.json(d)})`);
          await runner.query(`INSERT INTO ${table} (doc) VALUES ${vals.join(', ')}`, p.values);
        }
      }
      return { changes: docs.length, insertedIds: docs.map((d) => plainId(d._id)) } satisfies WriteResult;
    }
    case 'updateOne': {
      const opts = (a[2] ?? {}) as { upsert?: boolean };
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const nextDoc = compileUpdateExpr(a[1]!, p, 't.doc');
      const pkCol = kind === 'none' ? '_pk' : '_id';
      const r = await runner.query(
        `UPDATE ${table} AS t SET doc = ${nextDoc} WHERE t.${pkCol} = (SELECT ${pkCol} FROM ${table} WHERE ${where} LIMIT 1 FOR UPDATE)`,
        p.values,
      );
      if (r.rowCount > 0) return write(1);
      if (!opts.upsert) return write(0);
      const created = buildUpsertBase(a[0], a[1]!);
      if (created._id === undefined && kind === 'numeric') created._id = await nextSequence(runner, schema, o.c);
      await rawOp(runner, schema, { c: o.c, op: 'insertOne', args: [created] });
      return write(0, 1, created._id);
    }
    case 'updateMany': {
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const nextDoc = compileUpdateExpr(a[1]!, p, 'doc');
      const r = await runner.query(`UPDATE ${table} SET doc = ${nextDoc} WHERE ${where}`, p.values);
      return write(r.rowCount);
    }
    case 'replaceOne': {
      const opts = (a[2] ?? {}) as { upsert?: boolean };
      const filter = a[0];
      const replacement: Doc = { ...(filter._id !== undefined && !isOpObject(filter._id) ? { _id: filter._id } : {}), ...a[1]! };
      const p = new Params();
      const where = compileFilter(o.c, filter, p);
      const pkCol = kind === 'none' ? '_pk' : '_id';
      const existing = await runner.query(`SELECT ${pkCol} AS pk, doc FROM ${table} WHERE ${where} LIMIT 1 FOR UPDATE`, p.values);
      if (existing.rows.length) {
        const oldDoc = existing.rows[0]!.doc as Doc;
        if (replacement._id === undefined && oldDoc._id !== undefined) replacement._id = oldDoc._id;
        await runner.query(`UPDATE ${table} SET doc = $1::jsonb WHERE ${pkCol} = $2`, [JSON.stringify(replacement), existing.rows[0]!.pk]);
        return write(1);
      }
      if (!opts.upsert) return write(0);
      if (replacement._id === undefined && kind === 'numeric') replacement._id = await nextSequence(runner, schema, o.c);
      await rawOp(runner, schema, { c: o.c, op: 'insertOne', args: [replacement] });
      return write(0, 1, replacement._id);
    }
    case 'deleteOne': {
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const pkCol = kind === 'none' ? '_pk' : '_id';
      const r = await runner.query(`DELETE FROM ${table} WHERE ${pkCol} = (SELECT ${pkCol} FROM ${table} WHERE ${where} LIMIT 1 FOR UPDATE)`, p.values);
      return write(r.rowCount);
    }
    case 'deleteMany': {
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const r = await runner.query(`DELETE FROM ${table} WHERE ${where}`, p.values);
      return write(r.rowCount);
    }
    case 'findOneAndUpdate': {
      const opts = (a[2] ?? {}) as { upsert?: boolean };
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const nextDoc = compileUpdateExpr(a[1]!, p, 't.doc');
      const pkCol = kind === 'none' ? '_pk' : '_id';
      const r = await runner.query(
        `UPDATE ${table} AS t SET doc = ${nextDoc} WHERE t.${pkCol} = (SELECT ${pkCol} FROM ${table} WHERE ${where} LIMIT 1 FOR UPDATE) RETURNING t.doc AS doc`,
        p.values,
      );
      if (r.rows.length) return out(r.rows[0]!.doc as Doc);
      if (!opts.upsert) return null;
      const created = buildUpsertBase(a[0], a[1]!);
      if (created._id === undefined && kind === 'numeric') created._id = await nextSequence(runner, schema, o.c);
      await rawOp(runner, schema, { c: o.c, op: 'insertOne', args: [created] });
      return out(created);
    }
    case 'findOneAndDelete': {
      const p = new Params();
      const where = compileFilter(o.c, a[0], p);
      const pkCol = kind === 'none' ? '_pk' : '_id';
      const r = await runner.query(
        `DELETE FROM ${table} WHERE ${pkCol} = (SELECT ${pkCol} FROM ${table} WHERE ${where} LIMIT 1 FOR UPDATE) RETURNING doc`,
        p.values,
      );
      return out(r.rows[0]?.doc as Doc | undefined);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Change journal & freeze checks inside a transaction.

class Journal {
  readonly entries: Doc[] = [];
  readonly batch: string;
  #runner: Runner;
  #schema: string;
  #ctx: WriteContext | undefined;
  #freezes: Freeze[] | undefined;
  constructor(runner: Runner, schema: string, ctx: WriteContext | undefined, batch: string) {
    this.#runner = runner;
    this.#schema = schema;
    this.#ctx = ctx;
    this.batch = batch;
  }

  async #check(c: string, doc: Doc | null) {
    if (!doc || c === 'freezes') return;
    if (!this.#freezes) {
      const r = await this.#runner.query(`SELECT doc FROM ${fq(this.#schema, 'freezes')}`);
      this.#freezes = r.rows.map((row) => row.doc as Freeze);
    }
    const hit = this.#freezes.find((f) => freezeCovers(f, c, doc));
    if (hit) throw new Frozen(frozenMessage(hit));
  }

  async record(c: string, before: Doc | null, after: Doc | null) {
    await this.#check(c, before);
    await this.#check(c, after);
    const [b, a] = await Promise.all([redact(c, before), redact(c, after)]);
    const fields = changedFields(b, a);
    if (before && after && !fields.length) return;
    const now = Date.now();
    this.entries.push({
      _id: journalId(now), at: now, c, doc_id: (after ?? before)!._id, op: !before ? 'insert' : !after ? 'delete' : 'update',
      before: b, after: a, fields, user_id: ownerOf(c, after ?? before), batch: this.batch,
      actor_id: this.#ctx?.actorId ?? null, actor_name: this.#ctx?.actorName ?? 'System', request_id: this.#ctx?.requestId ?? null,
      method: this.#ctx?.method ?? null, path: this.#ctx?.path ?? null,
    });
  }

  async flush() {
    if (this.entries.length) {
      await rawOp(this.#runner, this.#schema, { c: 'change_log', op: 'insertMany', args: [this.entries] });
    }
  }
}

/** The records themselves. `lock` holds them until the transaction ends, so what is recorded is what changes. */
async function rawDocs(runner: Runner, schema: string, c: string, filter: Filter, limit?: number, lock = false): Promise<Doc[]> {
  const p = new Params();
  const where = compileFilter(c, filter, p);
  const lim = limit ? ` LIMIT ${limit}` : '';
  const r = await runner.query(`SELECT doc FROM ${fq(schema, c)} WHERE ${where}${lim}${lock ? ' FOR UPDATE' : ''}`, p.values);
  return r.rows.map((row) => row.doc as Doc);
}

async function trackedOp(runner: Runner, schema: string, o: OpSpec, j: Journal): Promise<unknown> {
  const [filter, ...rest] = o.args as [Filter, ...unknown[]];
  const pinned = (f: Filter): OpSpec => ({ ...o, args: [f, ...rest] });
  switch (o.op) {
    case 'insertOne':
    case 'insertMany': {
      const r = (await rawOp(runner, schema, o)) as WriteResult;
      const ids = o.op === 'insertOne' ? [r.insertedId] : (r.insertedIds ?? []);
      for (const d of await rawDocs(runner, schema, o.c, { _id: { $in: ids } })) await j.record(o.c, null, d);
      return r;
    }
    case 'updateMany':
    case 'deleteMany': {
      const before = await rawDocs(runner, schema, o.c, filter, undefined, true);
      const ids = before.map((d) => d._id);
      const r = await rawOp(runner, schema, pinned({ $and: [filter, { _id: { $in: ids } }] }));
      const after = o.op === 'deleteMany' ? [] : await rawDocs(runner, schema, o.c, { _id: { $in: ids } });
      const now = new Map(after.map((d) => [d._id as unknown, d]));
      for (const b of before) await j.record(o.c, b, now.get(b._id) ?? null);
      return r;
    }
    default: {
      const [before = null] = await rawDocs(runner, schema, o.c, filter, 1, true);
      const r = await rawOp(runner, schema, before ? pinned({ $and: [filter, { _id: before._id }] }) : o);
      const removed = o.op === 'deleteOne' || o.op === 'findOneAndDelete';
      const id = before ? before._id : ((r as WriteResult | null)?.upsertedId ?? (r as Doc | null)?._id);
      const [after = null] = removed || id === undefined ? [] : await rawDocs(runner, schema, o.c, { _id: id }, 1);
      if (before || after) await j.record(o.c, before, after);
      return r;
    }
  }
}

const affected = (r: unknown) => r !== null && (typeof r !== 'object' || !('changes' in r) || (r as WriteResult).changes > 0);
class Abort extends Error {
  readonly index: number;
  constructor(index: number) { super('abort'); this.index = index; }
}

/** Can this op be compiled into a single static SQL statement for HTTP `sql.transaction()`? */
function compileStaticOp(schema: string, o: OpSpec): { sql: string; params: unknown[]; map: (rows: Doc[], rowCount: number) => unknown } | null {
  const table = fq(schema, o.c);
  const kind = idKind(o.c);
  const a = o.args as [Filter, Doc?, Doc?];
  if (o.op === 'findOne') {
    const p = new Params();
    const order = o.c === 'change_log' ? ' ORDER BY _id DESC' : '';
    return {
      sql: `SELECT doc FROM ${table} WHERE ${compileFilter(o.c, a[0], p)}${order} LIMIT 1`,
      params: p.values,
      map: (rows) => out(rows[0]?.doc as Doc | undefined),
    };
  }
  if (o.op === 'find') {
    const opts = (a[1] ?? {}) as FindOptions;
    const p = new Params();
    const select = compileSelectDoc(opts.projection);
    const order = compileSort(o.c, opts.sort, opts.nocase);
    const limit = opts.limit ? ` LIMIT ${Math.max(0, Math.floor(opts.limit))}` : '';
    const skip = opts.skip ? ` OFFSET ${Math.max(0, Math.floor(opts.skip))}` : '';
    return {
      sql: `SELECT ${select} AS doc FROM ${table} WHERE ${compileFilter(o.c, a[0], p)}${order}${limit}${skip}`,
      params: p.values,
      map: (rows) => rows.map((r) => out(r.doc as Doc)),
    };
  }
  if (o.op === 'countDocuments') {
    const p = new Params();
    return {
      sql: `SELECT COUNT(*)::int AS n FROM ${table} WHERE ${compileFilter(o.c, a[0], p)}`,
      params: p.values,
      map: (rows) => Number(rows[0]?.n ?? 0),
    };
  }
  if (o.op === 'aggregate') {
    const pipeline = (a[0] ?? []) as unknown as Doc[];
    if (
      pipeline.length === 2 &&
      pipeline[0].$match &&
      pipeline[1].$group &&
      typeof (pipeline[1].$group as Doc)._id === 'string' &&
      ((pipeline[1].$group as Doc)._id as string).startsWith('$') &&
      JSON.stringify((pipeline[1].$group as Doc).n) === '{"$sum":1}'
    ) {
      const parts = validPath(((pipeline[1].$group as Doc)._id as string).slice(1));
      const j = jsonExpr(parts);
      const p = new Params();
      return {
        sql: `SELECT ${j} AS _id, COUNT(*)::int AS n FROM ${table} WHERE ${compileFilter(o.c, pipeline[0].$match as Filter, p)} GROUP BY ${j}`,
        params: p.values,
        map: (rows) => rows.map((r) => ({ _id: r._id, n: Number(r.n) })),
      };
    }
    return null;
  }
  if (o.op === 'insertOne') {
    const doc: Doc = { ...a[0] };
    if (doc._id === AUTO && kind === 'numeric') {
      const counters = fq(schema, 'counters');
      const { _id: _, ...rest } = doc;
      return {
        sql: `WITH _s AS (
                INSERT INTO ${counters} (_id, doc) VALUES ($1::text, jsonb_build_object('_id', $1::text, 'seq', 1))
                ON CONFLICT (_id) DO UPDATE SET doc = jsonb_set(${counters}.doc, '{seq}', to_jsonb(((${counters}.doc->>'seq')::bigint + 1)))
                RETURNING (doc->>'seq')::bigint AS id
              )
              INSERT INTO ${table} (_id, doc) SELECT id, ($2::jsonb || jsonb_build_object('_id', id)) FROM _s RETURNING _id`,
        params: [o.c, JSON.stringify(rest)],
        map: (rows) => ({ changes: 1, insertedId: Number(rows[0]!._id) } satisfies WriteResult),
      };
    }
    if (doc._id === AUTO) return null;
    if (kind === 'numeric') {
      const id = Number(doc._id);
      doc._id = id;
      return {
        sql: `INSERT INTO ${table} (_id, doc) VALUES ($1::bigint, $2::jsonb)`,
        params: [id, JSON.stringify(doc)],
        map: () => ({ changes: 1, insertedId: id } satisfies WriteResult),
      };
    }
    if (kind === 'string') {
      const id = String(doc._id);
      doc._id = id;
      return {
        sql: `INSERT INTO ${table} (_id, doc) VALUES ($1::text, $2::jsonb)`,
        params: [id, JSON.stringify(doc)],
        map: () => ({ changes: 1, insertedId: id } satisfies WriteResult),
      };
    }
    return {
      sql: `INSERT INTO ${table} (doc) VALUES ($1::jsonb)`,
      params: [JSON.stringify(doc)],
      map: () => ({ changes: 1, insertedId: undefined } satisfies WriteResult),
    };
  }
  if (o.op === 'deleteMany') {
    const p = new Params();
    return {
      sql: `DELETE FROM ${table} WHERE ${compileFilter(o.c, a[0], p)}`,
      params: p.values,
      map: (_rows, rowCount) => write(rowCount),
    };
  }
  if (o.op === 'deleteOne') {
    const p = new Params();
    const pkCol = kind === 'none' ? '_pk' : '_id';
    return {
      sql: `DELETE FROM ${table} WHERE ${pkCol} = (SELECT ${pkCol} FROM ${table} WHERE ${compileFilter(o.c, a[0], p)} LIMIT 1 FOR UPDATE)`,
      params: p.values,
      map: (_rows, rowCount) => write(rowCount),
    };
  }
  if (o.op === 'updateOne' && !(a[2] as { upsert?: boolean } | undefined)?.upsert) {
    const p = new Params();
    const where = compileFilter(o.c, a[0], p);
    const nextDoc = compileUpdateExpr(a[1]!, p, 't.doc');
    const pkCol = kind === 'none' ? '_pk' : '_id';
    return {
      sql: `UPDATE ${table} AS t SET doc = ${nextDoc} WHERE t.${pkCol} = (SELECT ${pkCol} FROM ${table} WHERE ${where} LIMIT 1 FOR UPDATE)`,
      params: p.values,
      map: (_rows, rowCount) => write(rowCount),
    };
  }
  if (o.op === 'updateMany') {
    const p = new Params();
    const where = compileFilter(o.c, a[0], p);
    const nextDoc = compileUpdateExpr(a[1]!, p, 'doc');
    return {
      sql: `UPDATE ${table} SET doc = ${nextDoc} WHERE ${where}`,
      params: p.values,
      map: (_rows, rowCount) => write(rowCount),
    };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Engine: Neon HTTP for fast stateless queries/batches, WebSocket Client for interactive ACID transactions.

class Engine {
  readonly #url: string;
  readonly #schema: string;
  readonly #untracked: boolean;
  readonly #http: ReturnType<typeof neon<false, true>>;
  readonly #httpRunner: Runner;

  constructor(env: Env, untracked = false) {
    this.#url = databaseUrl(env);
    this.#schema = activeSchema(env);
    this.#untracked = untracked;
    this.#http = neon(this.#url, { fullResults: true });
    this.#httpRunner = {
      query: async (text, params = []) => {
        const res = await this.#http.query(text, params);
        return { rows: res.rows as Doc[], rowCount: res.rowCount ?? res.rows.length };
      },
    };
  }

  async #ensureReady(): Promise<void> {
    const key = `${this.#url.split('@').pop() ?? ''}:${this.#schema}`;
    if (initializedSchemas.has(key)) return;
    const stmts = schemaDdl(this.#schema);
    await this.#http.transaction((tx) => stmts.map((s) => tx.query(s)));
    initializedSchemas.add(key);
  }

  async exec(ops: OpSpec[], attempt = 0): Promise<ExecResult> {
    try {
      return await this.#exec(ops);
    } catch (err) {
      // Two requests created the same record together, or waited on each other. Nothing was saved, so run it again:
      // this time the record is there to update. A real duplicate fails the same way again and is reported.
      const upsert = ops.some((o) => (o.args[2] as { upsert?: boolean } | undefined)?.upsert);
      if (attempt < 3 && ((upsert && isPgDuplicate(err)) || isPgConflict(err))) return this.exec(ops, attempt + 1);
      if (isPgDuplicate(err)) {
        const detail = (err as { detail?: string; message?: string }).detail || (err as Error).message;
        return { duplicate: String(detail).slice(0, 300) };
      }
      if (err instanceof Frozen) return { frozen: err.message };
      throw err;
    }
  }

  async #exec(input: OpSpec[]): Promise<ExecResult> {
    await this.#ensureReady();
    const batch = crypto.randomUUID();
    const ops = this.#untracked
      ? input
      : input.map((o) => (o.c === 'audit_log' && o.op === 'insertOne' ? { ...o, args: [{ ...(o.args[0] as Doc), batch }] } : o));
    const writes = ops.filter((o) => !READS.has(o.op)).length;
    const journaled = !this.#untracked && ops.some((o) => !READS.has(o.op) && JOURNALED.has(o.c));

    // Fast HTTP batch path: non-journaled ops without `.require()` run atomically in one HTTP transaction!
    if (!journaled && ops.length > 1 && ops.every((o) => !o.require)) {
      const compiled = ops.map((o) => compileStaticOp(this.#schema, o));
      if (compiled.every((c): c is NonNullable<typeof c> => c !== null)) {
        const rawResults = await this.#http.transaction((tx) => compiled.map((c) => tx.query(c.sql, c.params)));
        return { results: compiled.map((c, i) => c.map(rawResults[i]!.rows as Doc[], rawResults[i]!.rowCount ?? rawResults[i]!.rows.length)) };
      }
    }

    // Fast HTTP path: reads, or a single non-journaled write without cross-op rollback requirements.
    if (!journaled && writes <= 1 && !(writes === 1 && ops.length > 1 && ops.some((o) => o.require))) {
      const results: unknown[] = [];
      for (const [i, o] of ops.entries()) {
        const r = await rawOp(this.#httpRunner, this.#schema, o);
        if (o.require && !affected(r)) return { aborted: i };
        results.push(r);
      }
      return { results };
    }

    // Interactive ACID transaction path via Neon WebSocket Client.
    const ctx = scope.getStore()?.ctx;
    const client = new Client(this.#url);
    client.on('error', () => {});
    await client.connect();
    const txRunner: Runner = {
      query: async (text, params = []) => {
        const res = await client.query(text, params);
        return { rows: res.rows as Doc[], rowCount: res.rowCount ?? res.rows.length };
      },
    };
    try {
      await client.query('BEGIN');
      const results: unknown[] = [];
      const journal = journaled ? new Journal(txRunner, this.#schema, ctx, batch) : undefined;
      for (const [i, o] of ops.entries()) {
        const r = journal && !READS.has(o.op) && JOURNALED.has(o.c)
          ? await trackedOp(txRunner, this.#schema, o, journal)
          : await rawOp(txRunner, this.#schema, o);
        if (o.require && !affected(r)) throw new Abort(i);
        results.push(r);
      }
      await journal?.flush();
      await client.query('COMMIT');
      return { results };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err instanceof Abort) return { aborted: err.index };
      throw err;
    } finally {
      await client.end().catch(() => {});
    }
  }

  async nextId(name: string): Promise<number> {
    await this.#ensureReady();
    return nextSequence(this.#httpRunner, this.#schema, name);
  }

  async ping(): Promise<boolean> {
    await this.#http.query('SELECT 1');
    return true;
  }

  async dump(): Promise<Dump> {
    await this.#ensureReady();
    const res = await this.#http.transaction((tx) =>
      COLLECTIONS.map((name) => tx.query(`SELECT doc FROM ${fq(this.#schema, name)}`)),
    );
    const collections: Record<string, Doc[]> = {};
    COLLECTIONS.forEach((name, i) => {
      collections[name] = (res[i]?.rows ?? []).map((r) => (r as Doc).doc as Doc);
    });
    const json = JSON.stringify({ database: this.#schema, engine: 'neon-postgres', exportedAt: new Date().toISOString(), collections });
    return { json, counts: Object.fromEntries(COLLECTIONS.map((n) => [n, collections[n].length])) };
  }

  async reset(): Promise<void> {
    if (!this.#schema.endsWith('_test')) throw new Error('reset() is only for test databases');
    await this.#ensureReady();
    const tables = COLLECTIONS.filter((name) => name !== 'counters').map((name) => fq(this.#schema, name)).join(', ');
    await this.#http.query(`TRUNCATE ${tables} RESTART IDENTITY`);
  }

  async close(): Promise<void> {
    // Stateless HTTP queries hold no open socket; interactive transactions close their own Client in finally.
  }
}

export interface Dump { json: string; counts: Record<string, number> }

type Executor = Pick<Engine, 'exec' | 'nextId' | 'ping' | 'reset' | 'dump'>;

const scope = new AsyncLocalStorage<{ engine?: Engine; env: Env; ctx?: WriteContext }>();

export function setWriteContext(patch: Partial<WriteContext>) {
  const store = scope.getStore();
  if (!store) return;
  store.ctx = { actorId: null, actorName: 'System', requestId: null, method: null, path: null, ...store.ctx, ...patch };
}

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

export class Op<T> implements PromiseLike<T> {
  #db: Mongo;
  readonly spec: OpSpec;
  constructor(db: Mongo, spec: OpSpec) {
    this.#db = db;
    this.spec = spec;
  }
  require(): this {
    this.spec.require = true;
    return this;
  }
  then<A = T, B = never>(ok?: ((v: T) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    return this.#db.batch([this]).then(([r]) => r as T).then(ok, fail);
  }
}

export class Collection<T extends Doc = Doc> {
  #db: Mongo;
  readonly name: string;
  constructor(db: Mongo, name: string) {
    this.#db = db;
    this.name = name;
  }
  #op<R>(op: OpName, ...args: unknown[]) { return new Op<R>(this.#db, { c: this.name, op, args }); }
  findOne(filter: Filter) { return this.#op<T | null>('findOne', filter); }
  find(filter: Filter, options?: FindOptions) { return this.#op<T[]>('find', filter, options); }
  count(filter: Filter = {}) { return this.#op<number>('countDocuments', filter); }
  aggregate<R = T>(pipeline: Doc[], options?: { nocase?: boolean }) { return this.#op<R[]>('aggregate', pipeline, options); }
  distinct<R = unknown>(field: string, filter: Filter = {}) { return this.#op<R[]>('distinct', filter, field); }
  insertOne(doc: Doc) { return this.#op<WriteResult>('insertOne', doc); }
  insertMany(docs: Doc[]) { return this.#op<WriteResult>('insertMany', docArr(docs)); }
  updateOne(filter: Filter, update: Doc, options?: { upsert?: boolean }) { return this.#op<WriteResult>('updateOne', filter, update, options); }
  updateMany(filter: Filter, update: Doc) { return this.#op<WriteResult>('updateMany', filter, update); }
  replaceOne(filter: Filter, doc: Doc, options?: { upsert?: boolean }) { return this.#op<WriteResult>('replaceOne', filter, doc, options); }
  deleteOne(filter: Filter) { return this.#op<WriteResult>('deleteOne', filter); }
  deleteMany(filter: Filter) { return this.#op<WriteResult>('deleteMany', filter); }
  findOneAndUpdate(filter: Filter, update: Doc, options?: { upsert?: boolean }) { return this.#op<T | null>('findOneAndUpdate', filter, update, options); }
  findOneAndDelete(filter: Filter, options?: unknown) { void options; return this.#op<T | null>('findOneAndDelete', filter); }
}

const docArr = (docs: Doc[]) => docs;

type Results<T extends readonly Op<unknown>[]> = { -readonly [K in keyof T]: T[K] extends Op<infer R> ? R : never };

export class Mongo {
  #stub: Executor;
  constructor(stub: Executor) { this.#stub = stub; }

  collection<T extends Doc = Doc>(name: string) { return new Collection<T>(this, name); }

  async batch<const T extends readonly Op<unknown>[]>(ops: T): Promise<Results<T>> {
    if (!ops.length) return [] as unknown as Results<T>;
    const res = await this.#stub.exec(ops.map((o) => o.spec));
    if ('aborted' in res) throw new BatchAborted(res.aborted);
    if ('duplicate' in res) throw new DuplicateKey(res.duplicate);
    if ('frozen' in res) throw new Frozen(res.frozen);
    return res.results as Results<T>;
  }

  nextId(name: string): Promise<number> { return this.#stub.nextId(name); }
  ping(): Promise<boolean> { return this.#stub.ping(); }
  reset(): Promise<void> { return this.#stub.reset(); }
  dump(): Promise<Dump> { return this.#stub.dump(); }
}

export function mongo(env: Env, options?: { untracked?: boolean }): Mongo {
  if (options?.untracked) return new Mongo(new Engine(env, true));
  const store = scope.getStore();
  if (store && activeSchema(store.env) === activeSchema(env)) return new Mongo(store.engine ??= new Engine(env));
  return new Mongo(new Engine(env));
}
