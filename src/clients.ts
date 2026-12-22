import type { InvoiceStatus, LineKind, Payment } from './invoices';

/** GET /api/admin/customers: the salon's clients, a page at a time. */
export const CLIENT_SHOWS = ['all', 'female', 'male', 'member'] as const;
export type ClientShow = (typeof CLIENT_SHOWS)[number];
export const CLIENT_PAGE_SIZES = [10, 25, 50] as const;

export interface Client {
  id: number; name: string; phone: string; code: string | null; gender: 'female' | 'male' | 'other' | null; member: boolean;
  /** From the invoices under their mobile number. */
  lastVisit: string | null; visits: number; amountPaise: number;
}
export interface ClientList {
  clients: Client[]; matching: number; page: number; size: number; counts: Record<ClientShow, number>;
}

/** One past bill in a client's record: what was done, by whom, and how it was paid. */
export interface ClientVisit {
  id: number; number: string; date: string; status: InvoiceStatus; voided: boolean;
  lines: { kind: LineKind; name: string; quantity: number; staff: string | null; amountPaise: number }[];
  totalPaise: number; paidPaise: number; duePaise: number; payments: Pick<Payment, 'method' | 'amountPaise' | 'note'>[];
}
/** GET /api/admin/customers/:id: everything on record about one client, newest bill first. */
export interface ClientRecord {
  /** Totals leave cancelled bills out and cover every bill, also when only the latest are listed. */
  client: Client & { firstVisit: string | null; paidPaise: number; duePaise: number };
  visits: ClientVisit[]; bills: number;
}
