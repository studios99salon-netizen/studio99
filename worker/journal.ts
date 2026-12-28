// Change journal: the rules for which collections keep a full history, what is hidden in it, and what a freeze covers.
//
// worker/mongo.ts applies these to every write. For each record a write touches it saves the whole record as it was
// before and as it is after, with who did it and from which request, in the same transaction as the write itself. So
// every change is on record and can be undone, whichever route made it, and nothing has to remember to log.
// worker/history.ts serves the journal, undo and freezes to admins.

/** Collections with a full history. Sign-in sessions, retry keys, counters and the logs themselves are left out. */
export const JOURNALED: ReadonlySet<string> = new Set([
  'users', 'sites', 'settings', 'attendance', 'requests', 'tasks', 'attendance_faces', 'employee_invites',
  'employee_pay', 'employee_goals', 'freezes', 'invoices', 'customers',
]);

/**
 * Fields the journal never copies. Passwords are stored only as salted hashes, and even those stay out of history;
 * the journal keeps a short fingerprint instead, enough to show that a password or face reference changed.
 */
export const SECRET_FIELDS: Readonly<Record<string, readonly string[]>> = {
  users: ['password_hash', 'salt'],
  attendance_faces: ['embedding', 'recent'],
  employee_invites: ['code_hash'],
};

/** Whose record this is, so an admin can see, or freeze, everything about one person. */
export function ownerOf(c: string, doc: Record<string, unknown> | null): number | null {
  if (!doc) return null;
  const v = c === 'users' ? doc._id : c === 'tasks' ? doc.assignee_id : doc.user_id;
  return typeof v === 'number' ? v : null;
}

/** The month (YYYY-MM) a record belongs to, for month freezes on attendance, pay, requests and invoices. */
function monthOf(c: string, doc: Record<string, unknown> | null): string | null {
  if (!doc) return null;
  const v = c === 'attendance' || c === 'invoices' ? doc.date : c === 'employee_pay' ? doc.month : c === 'requests' ? doc.start_date : null;
  return typeof v === 'string' && /^\d{4}-\d{2}/.test(v) ? v.slice(0, 7) : null;
}

/** One freeze. Every field that is set must match; a freeze with only `c` covers the whole collection. */
export interface Freeze {
  _id: number;
  c: string | null;
  doc_id: number | string | null;
  user_id: number | null;
  month: string | null;
  label: string;
  reason: string;
  by_id: number | null;
  by_name: string;
  at: number; // epoch seconds
}

export function freezeCovers(f: Freeze, c: string, doc: Record<string, unknown>): boolean {
  if (f.c !== null && f.c !== c) return false;
  if (f.doc_id !== null && f.doc_id !== doc._id) return false;
  if (f.user_id !== null && ownerOf(c, doc) !== f.user_id) return false;
  if (f.month !== null && monthOf(c, doc) !== f.month) return false;
  return true;
}

export const frozenMessage = (f: Freeze) =>
  `This is frozen: ${f.label}. ${f.by_name} froze it${f.reason ? ` (“${f.reason}”)` : ''}. An admin must unfreeze it before it can change.`;

/** Thrown when a write would change a frozen record. Nothing in its batch is saved; the API answers 423. */
export class Frozen extends Error {
  readonly status = 423;
}

const SECRET_PREFIX = 'secret:';
export const isSecretMark = (v: unknown) => typeof v === 'string' && v.startsWith(SECRET_PREFIX);

async function fingerprint(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return SECRET_PREFIX + Array.from(digest.slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A copy of the record that is safe to keep: secret fields become fingerprints. */
export async function redact(c: string, doc: Record<string, unknown> | null): Promise<Record<string, unknown> | null> {
  if (!doc) return null;
  const copy: Record<string, unknown> = { ...doc };
  for (const key of SECRET_FIELDS[c] ?? []) {
    if (copy[key] !== undefined && copy[key] !== null) copy[key] = await fingerprint(copy[key]);
  }
  return copy;
}

/** The top-level fields that differ, for the list view ("checked_out_at, corrected_at"). */
export function changedFields(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  keys.delete('_id');
  return [...keys].filter((k) => JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after?.[k] ?? null)).sort();
}

/** Sortable, unique ids for journal entries without a shared counter (so writes never queue on one document). */
let seq = 0;
export function journalId(nowMs: number): string {
  seq = (seq + 1) % 10_000;
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${String(nowMs).padStart(13, '0')}-${String(seq).padStart(4, '0')}-${rand}`;
}

/** Who is making changes in the current request. Set by worker/auth.ts once the session is known. */
export interface WriteContext {
  actorId: number | null;
  actorName: string;
  requestId: string | null;
  method: string | null;
  path: string | null;
}
