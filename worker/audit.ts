// Audit history engine. Each entry is a prepared statement meant to run in the same db.batch()
// as the change it describes, so a change and its history are written together or not at all.
import type { SessionUser } from './types';

export type AuditEntity = 'user' | 'site' | 'settings' | 'request' | 'task' | 'attendance' | 'export' | 'compensation';

export interface AuditEntry {
  action: string; // e.g. "user.create", "attendance.correct"
  entity: AuditEntity;
  entityId?: number | null;
  summary: string; // one human sentence, shown in the activity log
  before?: unknown;
  after?: unknown;
  reason?: string | null;
}

// Never store secrets in history, whatever object a caller hands over.
const SECRET_KEYS = new Set(['password', 'password_hash', 'salt', 'token', 'token_hash', 'photo_key']);
function clean(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value, (key, v) => (SECRET_KEYS.has(key) ? undefined : v));
}

export function audit(db: D1Database, actor: SessionUser | null, e: AuditEntry): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_log (actor_id, actor_name, action, entity, entity_id, summary, before_json, after_json, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(actor?.id ?? null, actor?.name ?? 'System', e.action, e.entity, e.entityId ?? null, e.summary.slice(0, 300), clean(e.before), clean(e.after), e.reason?.slice(0, 500) ?? null);
}

export interface AuditRow {
  id: number; at: number; actor_id: number | null; actor_name: string | null; action: string; entity: string;
  entity_id: number | null; summary: string; before_json: string | null; after_json: string | null; reason: string | null;
}

export const presentAudit = (r: AuditRow) => ({
  id: r.id, at: r.at * 1000, actor: r.actor_name ?? 'System', actorId: r.actor_id, action: r.action, entity: r.entity,
  entityId: r.entity_id, summary: r.summary, reason: r.reason,
  before: r.before_json ? JSON.parse(r.before_json) : null, after: r.after_json ? JSON.parse(r.after_json) : null,
});
