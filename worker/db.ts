// The app's collections and the shape of their documents. Field names match the old D1 columns, times are epoch
// seconds unless noted, and money is in paise.
import { mongo, type Collection, type Mongo } from './mongo';
import type { Freeze } from './journal';
import type { Role } from './types';
import { NO_CONSENT, type Consent } from '../src/consent';

export interface UserDoc {
  [k: string]: unknown;
  _id: number; id: number; email: string;
  /** A short sign-in name such as "owner" (lowercase, no @). Optional: everyone can also sign in with their email. */
  username?: string | null;
  name: string; password_hash: string; salt: string; role: Role;
  active: boolean; created_at: number; phone: string; site_id: number | null;
  /** Branches this person manages (was the site_managers table). */
  managed_site_ids: number[];
  /** YYYY-MM-DD, set by an admin; age is worked out from it. */
  date_of_birth: string | null;
  /** The HR record an admin keeps (worker/employee-details.ts). Missing on accounts made before it existed. */
  /** When access was last removed (seconds); cleared when it is restored. */
  deactivated_at?: number | null;
  job_title?: string; joined_on?: string | null; birth_year?: number | null; gender?: string; address?: string; emergency_name?: string; emergency_phone?: string; notes?: string;
  /** The Cloudflare Email Routing rule that forwards this person's company address (worker/mail.ts), once made. */
  mail_rule_id?: string | null;
  /** What this person agreed to in onboarding (worker/consent.ts). Missing until they first go through it. */
  usual_hours?: { start: string; end: string };
  consent?: ConsentDoc;
}
/** Each answer with when it was given. The change journal keeps every earlier version, which is the consent record. */
export interface ConsentDoc {
  terms_version?: string | null; terms_at?: number | null;
  team_version?: string | null; team_at?: number | null;
  face?: boolean | null; face_at?: number | null;
  location?: boolean | null; location_at?: number | null;
}
export type DevicePlatform = 'android' | 'web';
/**
 * One signed-in device. The device fields come from the app (POST /api/auth/device) and the place from Cloudflare's
 * reading of the connecting network; the IP address itself is never stored. Sessions from before these fields
 * existed have only the first three.
 */
export interface SessionDoc {
  [k: string]: unknown;
  _id: string /* token hash */; user_id: number; expires_at: number;
  created_at?: number; last_seen_at?: number;
  device?: string | null; platform?: DevicePlatform | null; app_version?: string | null; app_build?: number | null;
  city?: string | null; region?: string | null; country?: string | null;
}
export interface LoginFailureDoc { [k: string]: unknown; email: string; at: number }
export interface SiteDoc { [k: string]: unknown; _id: number; id: number; name: string; lat: number; lng: number; radius_m: number }
export interface SettingDoc { [k: string]: unknown; _id: string /* key */; value: string }
export interface RequestDoc {
  [k: string]: unknown;
  _id: number; id: number; user_id: number; type: 'leave' | 'late' | 'remote' | 'other'; start_date: string; end_date: string;
  reason: string; status: 'pending' | 'approved' | 'declined'; review_note: string | null; reviewed_by: number | null;
  reviewed_at: number | null; created_at: number;
}
export interface TaskDoc {
  [k: string]: unknown;
  _id: number; id: number; title: string; description: string; status: 'backlog' | 'in_progress' | 'on_hold' | 'done';
  due_date: string | null; start_time: string | null; end_time: string | null; assignee_id: number | null;
  created_by: number | null; created_at: number; updated_at: number;
}
export interface FaceDoc {
  [k: string]: unknown;
  _id: number /* user id */; user_id: number; version: string; embedding: string; model: string; photo_key: string | null;
  enrolled_at: number | null;
  /** Embeddings from recent confident clock-ins, extra references beside the one-time scan (basic mode). */
  recent?: string;
}
export interface LivenessDoc {
  [k: string]: unknown;
  _id: number /* user id */; user_id: number; id: string; token_hash: string; face_version: string; action: 'in' | 'out';
  shift_id: number | null; sequence: string; step: number; nonce: string; issued_at: number /* ms */; expires_at: number /* ms */;
  claimed: boolean; photo_digest: string | null; face_score: number | null;
}
export interface AuditDoc {
  [k: string]: unknown;
  _id: number; id: number; at: number; actor_id: number | null; actor_name: string | null; action: string; entity: string;
  entity_id: number | null; summary: string; before_json: string | null; after_json: string | null; reason: string | null;
  /** Shared with the change_log entries saved in the same batch. */
  batch?: string;
}
export interface IdempotencyDoc {
  [k: string]: unknown;
  _id: string /* `${user_id}:${key}` */; user_id: number; key: string; method: string; path: string; status: number | null;
  body: string | null; created_at: number;
}
export interface InviteDoc { [k: string]: unknown; _id: string /* email */; email: string; code_hash: string; site_id: number | null; expires_at: number }
/** An employee's five-digit sign-in code (worker/codes.ts). `user_id` is set once somebody uses it.
 *  `sign_ins` is 0 until the code is used, and a used code never works again (codes from before this rule can be above 1). */
export interface CodeDoc {
  [k: string]: unknown;
  _id: number; code: string; label: string; site_id: number | null; user_id: number | null; created_at: number; created_by: number;
  first_used_at: number | null; last_used_at: number | null; sign_ins: number; last_device: string | null;
}
export interface TargetDoc { label: string; target_quantity: number; completed_quantity: number; bonus_paise: number }
/** One person's pay for one month, with that month's sales targets (was employee_pay + employee_targets). */
export interface DeductionDoc { label: string; amount_paise: number }
export interface PayDoc {
  [k: string]: unknown; _id: string /* `${user_id}:${month}` */; user_id: number; month: string; salary_paise: number; targets: TargetDoc[];
  /** Advances, unpaid leave and the like, taken off the month's pay. Missing on months saved before deductions existed. */
  deductions?: DeductionDoc[];
  /** Set when an admin marks the month paid (seconds), with how it was paid. */
  paid_at?: number | null; paid_method?: string | null; paid_by?: number | null;
}
export interface GoalDoc {
  [k: string]: unknown;
  _id: number; id: number; user_id: number; title: string; target_quantity: number | null; progress: number;
  due_date: string | null; done_at: number | null; created_at: number;
}

/** One record change, written by worker/mongo.ts alongside the change itself (see worker/journal.ts). */
export interface ChangeDoc {
  [k: string]: unknown;
  _id: string; at: number /* ms */; c: string; doc_id: number | string; op: 'insert' | 'update' | 'delete';
  before: Record<string, unknown> | null; after: Record<string, unknown> | null; fields: string[]; user_id: number | null;
  batch: string; actor_id: number | null; actor_name: string; request_id: string | null; method: string | null; path: string | null;
}
/** A note from an admin or branch manager to staff (worker/messages.ts). `read_by` holds who has read it. */
export interface MessageDoc {
  [k: string]: unknown;
  _id: number; id: number; sender_id: number; sender_name: string; body: string; audience: 'all' | 'people';
  recipient_ids: number[]; read_by: number[]; created_at: number;
}
/** One line of an invoice: a service done (with who did it) or a product used or sold. Names are copied in, so an
 *  invoice reads the same after a price or a name changes. */
export interface InvoiceLineDoc {
  kind: import('../src/invoices').LineKind; name: string; category: string; employee_id: number | null; employee_name: string | null;
  quantity: number; price_paise: number;
  /** Quantity × price less the line's own discount (older lines have no discount, so it is quantity × price). */
  amount_paise: number; discount_paise?: number; discount_percent?: number;
}
/** One payment toward a bill; `at` is in seconds. */
export interface InvoicePaymentDoc {
  method: import('../src/invoices').PaymentMethod; amount_paise: number; at: number; by_name: string;
  /** What an "other" payment was, for bills brought over from Dingg (Prepaid/voucher, Package…). */
  note?: string;
}
/** A customer's bill (worker/invoices.ts). `date` is the visit, YYYY-MM-DD in the salon's timezone. */
export interface InvoiceDoc {
  [k: string]: unknown;
  _id: number; id: number; number: string; date: string; site_id: number | null; site_name: string | null;
  /** Seller details at issue time. Older bills predate this snapshot. */
  profile?: import('../src/invoices').InvoiceProfile;
  customer_name: string; customer_phone: string; lines: InvoiceLineDoc[];
  /** `discount_paise` is every discount together; bills since split payments also keep the bill's own discount. */
  subtotal_paise: number; discount_paise: number; tax_percent: number; tax_paise: number; total_paise: number;
  bill_discount_paise?: number; bill_discount_percent?: number;
  /** GST per rate. Older bills had one rate added to everything (`tax_percent`). */
  taxes?: { percent: number; included: boolean; taxable_paise: number; tax_paise: number }[];
  /**
   * Older bills were paid in full by one method (`payment`). Since split payments, `payments` lists each one and
   * `payment` is the main method, or null while nothing is paid.
   */
  payment: import('../src/invoices').PaymentMethod | null;
  payments?: InvoicePaymentDoc[]; paid_paise?: number;
  notes: string; created_by: number; created_by_name: string; created_at: number;
  /** Set when the invoice is cancelled; it stays on record. */
  voided_at: number | null; voided_by_name: string | null; void_reason: string | null;
}
/** A client of the salon. So far these come from Dingg (worker/dingg.ts); invoices still carry their own name and number. */
export interface CustomerDoc {
  [k: string]: unknown;
  _id: number; id?: number; name: string;
  /** Ten digits, or empty when Dingg had no usable number (then `dingg_code` identifies them). */
  phone: string; gender: 'female' | 'male' | 'other' | null; dingg_code: string | null;
  first_visit: string | null; member: boolean; source: 'dingg' | 'studio99'; created_at: number; updated_at: number;
}
/** One entry of the owner's own price list; while there are none, invoices use the built-in list (src/salon-services.ts). */
export interface ServiceDoc {
  [k: string]: unknown;
  position: number; category: string; name: string; price_paise: number; minutes: number;
}
export type FreezeDoc = Freeze & { [k: string]: unknown };

export interface Database extends Mongo {
  users: Collection<UserDoc>;
  sessions: Collection<SessionDoc>;
  login_failures: Collection<LoginFailureDoc>;
  sites: Collection<SiteDoc>;
  settings: Collection<SettingDoc>;
  attendance: Collection<import('./attendance').AttendanceRow & { [k: string]: unknown; _id: number }>;
  requests: Collection<RequestDoc>;
  tasks: Collection<TaskDoc>;
  attendance_faces: Collection<FaceDoc>;
  attendance_liveness: Collection<LivenessDoc>;
  audit_log: Collection<AuditDoc>;
  idempotency_keys: Collection<IdempotencyDoc>;
  employee_invites: Collection<InviteDoc>;
  employee_codes: Collection<CodeDoc>;
  employee_pay: Collection<PayDoc>;
  employee_goals: Collection<GoalDoc>;
  change_log: Collection<ChangeDoc>;
  freezes: Collection<FreezeDoc>;
  messages: Collection<MessageDoc>;
  invoices: Collection<InvoiceDoc>;
  services: Collection<ServiceDoc>;
  customers: Collection<CustomerDoc>;
}

const NAMES = [
  'users', 'sessions', 'login_failures', 'sites', 'settings', 'attendance', 'requests', 'tasks', 'attendance_faces',
  'attendance_liveness', 'audit_log', 'idempotency_keys', 'employee_invites', 'employee_codes', 'employee_pay', 'employee_goals',
  'change_log', 'freezes', 'messages', 'invoices', 'services', 'customers',
] as const;

export function database(env: Env): Database {
  const m = mongo(env) as Database;
  for (const name of NAMES) (m as unknown as Record<string, unknown>)[name] = m.collection(name);
  return m;
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);

/** id → document, for joining a list to the people (or sites) it refers to. */
export async function byId<T extends { _id: number }>(col: Collection<T>, ids: (number | null | undefined)[]): Promise<Map<number, T>> {
  const unique = [...new Set(ids.filter((n): n is number => typeof n === 'number'))];
  if (!unique.length) return new Map();
  const docs = await col.find({ _id: { $in: unique } });
  return new Map(docs.map((d) => [d._id, d]));
}

/** A new person's document with every field present (Mongo matches `null` and missing alike, but reads stay simple). */
export function newUser(f: Pick<UserDoc, 'email' | 'name' | 'password_hash' | 'salt' | 'role'> & Partial<Omit<UserDoc, '_id' | 'id'>> & { _id: number | string }) {
  return {
    active: true, created_at: nowSeconds(), phone: '', site_id: null, managed_site_ids: [], date_of_birth: null, ...f,
  };
}

/** A person's consent as the app sees it (kept here, not in consent.ts, so auth.ts can use it without an import cycle). */
export function presentConsent(doc: ConsentDoc | undefined | null): Consent {
  if (!doc) return NO_CONSENT;
  return {
    terms: doc.terms_version ?? null,
    termsAt: doc.terms_at ? doc.terms_at * 1000 : null,
    team: doc.team_version ?? null,
    face: typeof doc.face === 'boolean' ? doc.face : null,
    location: typeof doc.location === 'boolean' ? doc.location : null,
  };
}
