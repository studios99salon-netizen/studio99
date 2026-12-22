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
