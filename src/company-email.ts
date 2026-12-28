// Company email addresses (name@the studio's domain), shared by the dashboard and the Worker.

/** Most logins one request may create. */
export const MAX_BULK_LOGINS = 25;
export const MAX_LOCAL_PART = 40;
/** The part before the @: lowercase letters and digits, with single dots, dashes or underscores inside. */
export const LOCAL_PART_RE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
/** Addresses that belong to the studio or to mail systems, never to one employee. */
export const RESERVED_LOCAL_PARTS: ReadonlySet<string> = new Set([
  'owner', 'admin', 'administrator', 'postmaster', 'abuse', 'hostmaster', 'webmaster', 'root', 'support', 'info', 'contact',
  'noreply', 'no-reply', 'mailer-daemon', 'demo', 'privacy', 'security',
]);

/** "Asha Verma" → "asha.verma". Empty when the name has no Latin letters or digits. */
export function localPartFor(name: string): string {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, MAX_LOCAL_PART).replace(/\.+$/, '');
}

/** The first of "asha.verma", "asha.verma2", "asha.verma3"… that is neither reserved nor in `taken`. */
export function freeLocalPart(base: string, taken: ReadonlySet<string>): string {
  const stem = base || 'staff';
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : String(n);
    const candidate = `${stem.slice(0, MAX_LOCAL_PART - suffix.length)}${suffix}`;
    if (!taken.has(candidate) && !RESERVED_LOCAL_PARTS.has(candidate)) return candidate;
  }
}

/** What GET /api/admin/mail answers: the domain employees' addresses use, and whether the app can add forwarding. */
export interface MailInfo {
  domain: string | null;
  forwardTo: string | null;
  /** True when the Worker holds a Cloudflare token, so new addresses get a forwarding rule. */
  forwarding: boolean;
}

/** Whether mail to a person's address is forwarded. `null` when their login is not a company address. */
export type MailboxState = 'forwarding' | 'none' | null;

export interface BulkLoginInput {
  /** Left out (or '') for someone who gets no password yet: they can't sign in until the owner sets one. */
  name: string; local: string; password?: string | null;
  /** From the spreadsheet import: their details, their own home branch (instead of the batch's) and this month's salary. */
  jobTitle?: string; phone?: string; gender?: string; birthYear?: number | null; dateOfBirth?: string | null; joinedOn?: string | null; siteId?: number | null; salaryPaise?: number | null;
}
export interface BulkLoginResult { id: number; name: string; email: string; username: string | null; mailbox: MailboxState; mailError: string | null }
