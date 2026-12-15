// Audit history engine. Each entry is an insert meant to run in the same db.batch() as the change it describes,
// so a change and its history are written together or not at all.
import { AUTO } from './mongo';
import type { Database } from './db';
import type { SessionUser } from './types';

export type AuditEntity =
  | 'user' | 'site' | 'settings' | 'request' | 'task' | 'attendance' | 'export' | 'compensation' | 'auth' | 'history' | 'message' | 'invoice' | 'import';

export interface AuditEntry {
  action: string; // e.g. "user.create", "attendance.correct"
  entity: AuditEntity;
  entityId?: number | null;
  summary: string; // one human sentence, shown in the activity log
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  /** Who to show when there is no signed-in actor, e.g. the email someone tried to sign in with. */
  actorName?: string;
}

// Never store secrets in history, whatever object a caller hands over.
const SECRET_KEYS = new Set(['password', 'password_hash', 'salt', 'token', 'token_hash', 'photo_key']);
function clean(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value, (key, v) => (SECRET_KEYS.has(key) ? undefined : v));
}

export function audit(db: Database, actor: SessionUser | null, e: AuditEntry) {
  return db.audit_log.insertOne({
    _id: AUTO, at: Math.floor(Date.now() / 1000), actor_id: actor?.id ?? null, actor_name: actor?.name ?? e.actorName?.slice(0, 254) ?? 'System',
    action: e.action, entity: e.entity, entity_id: e.entityId ?? null, summary: e.summary.slice(0, 300),
    before_json: clean(e.before), after_json: clean(e.after), reason: e.reason?.slice(0, 500) ?? null,
  });
}

export interface AuditRow {
  id: number; at: number; actor_id: number | null; actor_name: string | null; action: string; entity: string;
  entity_id: number | null; summary: string; before_json: string | null; after_json: string | null; reason: string | null;
  batch?: string;
}

export const presentAudit = (r: AuditRow) => ({
  id: r.id, at: r.at * 1000, actor: r.actor_name ?? 'System', actorId: r.actor_id, action: r.action, entity: r.entity,
  entityId: r.entity_id, summary: r.summary, reason: r.reason, batch: r.batch ?? null,
  before: r.before_json ? JSON.parse(r.before_json) : null, after: r.after_json ? JSON.parse(r.after_json) : null,
});
