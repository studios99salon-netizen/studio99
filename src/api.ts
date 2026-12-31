import type { MailboxState } from './company-email';
import type { Consent } from './consent';
import { takeEarly } from './launch';

// API base: same origin on the web; the Android build points at the deployed Worker.
export const API_BASE = process.env.NEXT_PUBLIC_API_BASE?.replace(/\/$/, '') ?? '';

export const TOKEN_KEY = 'studio99.token';

export function getToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* storage unavailable */ }
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public requestId?: string, /** `face`: only the picture was turned down, so another one may pass. */ public retry?: 'face') { super(message); }
}

/** Fired when the server holds a request because the owner closed the app, so the screen can update at once. */
export const APP_STATUS_EVENT = 'studio99:app-status';
export interface AppStatus { mode: 'open' | 'maintenance' | 'blocked'; message: string; banner: string }
export interface AppControl extends AppStatus { customMessage: string; updatedAt: number | null; updatedBy: string | null }

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) { onUnauthorized = fn; }

const RETRY_DELAYS_MS = [600, 1800];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const newKey = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '');

/**
 * Every write carries an Idempotency-Key, so if the connection drops after the server acted, the
 * automatic retry gets the original answer instead of doing the action twice.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const method = (init.method ?? 'GET').toUpperCase();
  const write = method !== 'GET' && method !== 'HEAD';
  if (write && token && !headers.has('Idempotency-Key')) headers.set('Idempotency-Key', newKey());
  let res: Response | undefined;
  const early = write ? undefined : takeEarly(path, token);
  for (let attempt = 0; ; attempt++) {
    try {
      res = (attempt === 0 && await early) || await fetch(`${API_BASE}${path}`, { ...init, headers });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      // Only retry writes that are protected by a key; reads are retried by the data cache.
      if (write && headers.has('Idempotency-Key') && attempt < RETRY_DELAYS_MS.length) { await sleep(RETRY_DELAYS_MS[attempt]); continue; }
      throw new ApiError(0, 'Cannot reach the server. Check your internet connection.');
    }
    // "Still processing" means our first attempt is mid-flight on the server: wait, then collect its answer.
    if (res.status === 409 && write && headers.has('Idempotency-Key') && res.headers.get('Retry-After') && attempt < RETRY_DELAYS_MS.length) {
      await sleep(RETRY_DELAYS_MS[attempt]);
      continue;
    }
    break;
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null) as { error?: string; requestId?: string; retry?: 'face' } | null;
    if (res.status === 401 && token && getToken() === token) onUnauthorized?.();
    if (res.status === 503 && !path.startsWith('/api/health')) window.dispatchEvent(new Event(APP_STATUS_EVENT));
    const requestId = data?.requestId ?? res.headers.get('X-Request-Id') ?? undefined;
    const message = data?.error ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, res.status >= 500 && requestId ? `${message} (ref ${requestId.slice(0, 8)})` : message, requestId, data?.retry);
  }
  return res;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return (await apiFetch(path, init)).json() as Promise<T>;
}

/** Fetch an authenticated image and return an object URL for <img src>. */
export async function photoUrl(path: string, signal?: AbortSignal): Promise<string> {
  const blob = await (await apiFetch(path, { signal })).blob();
  return URL.createObjectURL(blob);
}

export type Role = 'admin' | 'staff';
/** Owners/admins see everything, managers see their branches, staff see themselves. */
export type AccessLevel = 'admin' | 'manager' | 'staff';
export interface User { id: number; email: string; username?: string | null; name: string; role: Role; siteId?: number | null; managedSiteIds?: number[]; access?: AccessLevel; consent?: Consent }
export interface AdminUser extends User { mailbox?: MailboxState; active: boolean; createdAt: number; siteId: number | null; managedSiteIds: number[]; faceEnrolled: boolean; facePhoto?: boolean; /** False until the owner sets a password; they can't sign in before then. */ hasPassword?: boolean; phone?: string; dateOfBirth?: string | null; jobTitle?: string; consent?: Consent }
/** What a person signs in with, as the dashboard shows them: their username, or their email if they have none. */
export const signInName = (u: { username?: string | null; email: string }) => u.username || shownEmail(u.email) || '';
/** An email worth showing, or null for the stand-in an account made without one gets (worker/admin.ts). */
export const shownEmail = (email: string) => (email.endsWith('.invalid') ? null : email);
export const accessOf = (u: Pick<User, 'role' | 'access'> | null | undefined): AccessLevel => u?.access ?? (u?.role === 'admin' ? 'admin' : 'staff');
export interface DayStatus {
  late: boolean; lateMinutes: number; earlyLeaveMinutes: number; overtimeMinutes: number;
  dayType: 'full' | 'half' | 'short' | null; missedCheckout: boolean;
}
export interface AttendanceRecord {
  id: number; date: string; checkedInAt: number; siteId: number | null; siteName: string | null;
  distanceM: number; accuracyM: number; faceScore: number;
  checkedOutAt: number | null; workMinutes: number | null; hasCheckoutPhoto?: boolean;
  corrected?: boolean; status?: DayStatus;
  /** Added by an admin or manager for a missed clock-in: no selfie, no location fix. */
  manual?: boolean;
}
export interface Rules { shiftStart: string; shiftEnd: string; graceMinutes: number; halfDayMinutes: number; fullDayMinutes: number; maxOpenHours: number }
export interface AuditEntry {
  id: number; at: number; actor: string; actorId: number | null; action: string; entity: string; entityId: number | null;
  summary: string; reason: string | null; before: unknown; after: unknown;
  /** Links to the record changes this action saved (GET /api/admin/history?batch=). */
  batch?: string | null;
}
export type RequestType = 'leave' | 'late' | 'remote' | 'other';
export type RequestStatus = 'pending' | 'approved' | 'declined';
export interface WorkRequest {
  id: number; userId: number; type: RequestType; startDate: string; endDate: string; reason: string;
  status: RequestStatus; reviewNote: string | null; reviewedAt: number | null; createdAt: number;
  user?: { id: number; name: string; email: string };
}
export interface RequestCounts { pending: number; approved: number; declined: number }
export type TaskStatus = 'backlog' | 'in_progress' | 'on_hold' | 'done';
export interface Task {
  id: number; title: string; description: string; status: TaskStatus; dueDate: string | null;
  startTime: string | null; endTime: string | null; assignee: { id: number; name: string } | null;
  createdAt: number; updatedAt: number;
}
export interface Site { id: number; name: string; lat: number; lng: number; radiusM: number }
