// Invoices for the salon's customers, shared by the dashboard and the Worker (worker/invoices.ts).
// Money is in paise. The server works the totals out again from the lines, so what is saved never depends on the
// browser's arithmetic.
import { DEFAULT_SERVICES } from './salon-services';

export const MAX_LINES = 40;
export const MAX_SERVICES = 400;
export const MAX_LINE_PAISE = 10_000_000; // ₹1,00,000 for one line
export const PAYMENT_METHODS = ['cash', 'upi', 'card', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_LABEL: Record<PaymentMethod, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', other: 'Other' };

/** One entry of the price list. */
export interface Service { category: string; name: string; pricePaise: number; minutes: number }

/**
 * What a line of the bill is. `product` is a product used on the customer (often not charged); it keeps that name
 * because the first invoices were saved with it.
 */
export const LINE_KINDS = ['service', 'retail', 'product', 'package', 'other'] as const;
export type LineKind = (typeof LINE_KINDS)[number];
export const KIND: Record<LineKind, { label: string; plural: string; who: string; placeholder: string }> = {
  service: { label: 'Service', plural: 'Services', who: 'Done by', placeholder: 'Service' },
  retail: { label: 'Product sold', plural: 'Products sold', who: 'Sold by', placeholder: 'Product, such as a shampoo' },
  product: { label: 'Product used', plural: 'Products used', who: 'Used by', placeholder: 'Product, such as a hair colour' },
  package: { label: 'Package or membership', plural: 'Packages and memberships', who: 'Sold by', placeholder: 'Package, such as 5 haircuts' },
  other: { label: 'Other charge', plural: 'Other charges', who: 'Added by', placeholder: 'Charge, such as home visit' },
};
/** Whether a line counts as a product (sold or used) in the sales totals. */
export const isProduct = (kind: LineKind) => kind === 'retail' || kind === 'product';
export interface InvoiceLine {
  kind: LineKind; name: string; category: string; employeeId: number | null; employeeName: string | null;
  quantity: number; pricePaise: number; amountPaise: number;
}
/** A line as the form sends it; the server fills in names and amounts. */
export interface LineInput { kind: LineKind; name: string; category?: string; employeeId: number | null; quantity: number; pricePaise: number }

export interface Totals { subtotalPaise: number; discountPaise: number; taxPaise: number; totalPaise: number }

export interface Invoice extends Totals {
  id: number; number: string; date: string; branch: string | null; siteId: number | null;
  customerName: string; customerPhone: string; lines: InvoiceLine[]; taxPercent: number;
  payment: PaymentMethod; notes: string; createdBy: string; createdAt: number;
  voided: { at: number; by: string; reason: string } | null;
}
/** One row of the invoice list. */
export interface InvoiceSummary {
  id: number; number: string; date: string; customerName: string; customerPhone: string; totalPaise: number;
  /** The names of what was charged (products used are left out). */
  payment: PaymentMethod; services: string[]; staff: string[]; voided: boolean;
}
/** What one employee brought in: services they did, and products, packages and other lines sold by them. */
export interface StaffSales { id: number | null; name: string; services: number; amountPaise: number }
export interface InvoiceList {
  invoices: InvoiceSummary[]; from: string; to: string; today: string;
  totals: { count: number; totalPaise: number; servicesPaise: number; productsPaise: number; otherPaise: number; cancelled: number };
  byStaff: StaffSales[];
}

/** What the salon prints at the top and bottom of every invoice. */
export interface InvoiceProfile { name: string; address: string; phone: string; gstin: string; taxPercent: number; footer: string }
export const DEFAULT_PROFILE: InvoiceProfile = {
  name: 'Studio99 Unisex Salon', address: 'Chikkajala, North Bengaluru', phone: '', gstin: '', taxPercent: 0,
  footer: 'Thank you for visiting Studio99.',
};

/** A price list as the server takes it: [category, name, price in paise, minutes] per service. */
export const serviceRows = (services: Service[]) => services.map((s) => [s.category, s.name, s.pricePaise, s.minutes] as const);

export const defaultServices = (): Service[] =>
  DEFAULT_SERVICES.map(([category, name, rupees, minutes]) => ({ category, name, pricePaise: rupees * 100, minutes }));

/** The bill from its lines: discount comes off before GST, and nothing goes below zero. */
export function totalsOf(lines: Pick<LineInput, 'quantity' | 'pricePaise'>[], discountPaise: number, taxPercent: number): Totals {
  const subtotalPaise = lines.reduce((sum, l) => sum + Math.round(l.quantity * l.pricePaise), 0);
  const discount = Math.min(Math.max(0, Math.round(discountPaise)), subtotalPaise);
  const taxPaise = Math.round(((subtotalPaise - discount) * taxPercent) / 100);
  return { subtotalPaise, discountPaise: discount, taxPaise, totalPaise: subtotalPaise - discount + taxPaise };
}

/** India's financial year (April to March) a day falls in, as invoice numbers show it: "26-27". */
export function financialYear(ymd: string): string {
  const year = Number(ymd.slice(0, 4));
  const start = Number(ymd.slice(5, 7)) >= 4 ? year : year - 1;
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** "S99/26-27/0007": numbered one after another within each financial year. */
export const invoiceNumber = (ymd: string, seq: number) => `S99/${financialYear(ymd)}/${String(seq).padStart(4, '0')}`;

/** A 10-digit Indian mobile number from what was typed ("+91 98450 12345" → "9845012345"), or null. */
export function mobileNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** Rupees as typed ("1,499", "₹ 499.50") → paise, or null. */
export function paiseFrom(raw: string): number | null {
  const s = raw.replace(/rs\.?|inr|₹|,|\s|\/-/gi, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/**
 * Reads a price list from the owner's spreadsheet: the same columns as their service sheet, "Category Name",
 * "Service Name", "Service Price" and "Service Time". Only Service Name and Service Price are needed.
 */
export function readPriceList(sheets: { name: string; rows: string[][] }[]): { services: Service[]; skipped: number } {
  for (const sheet of sheets) {
    const at = sheet.rows.findIndex((r) => r.some((c) => /service\s*name|^service$|^name$/i.test(c.trim())));
    if (at < 0) continue;
    const head = sheet.rows[at].map((c) => c.trim());
    const col = (re: RegExp) => head.findIndex((c) => re.test(c));
    const name = col(/service\s*name|^service$|^name$/i);
    const price = col(/price|rate|amount|mrp|charge/i);
    const category = col(/category|group|section/i);
    const time = col(/time|minutes|duration|mins/i);
    if (price < 0) continue;
    const services: Service[] = [];
    let skipped = 0;
    for (const row of sheet.rows.slice(at + 1)) {
      const n = (row[name] ?? '').replace(/\s+/g, ' ').trim().replace(/-+$/, '').trim();
      const p = paiseFrom(row[price] ?? '');
      if (!n && !(row[price] ?? '').trim()) continue;
      if (!n || p === null || p > MAX_LINE_PAISE || n.length > 120) { skipped++; continue; }
      const minutes = Math.round(Number((row[time] ?? '').replace(/[^\d.]/g, '')) || 0);
      services.push({ category: (category >= 0 ? row[category] ?? '' : '').replace(/\s+/g, ' ').trim().slice(0, 80), name: n, pricePaise: p, minutes: Math.min(minutes, 1440) });
    }
    if (services.length) return { services: services.slice(0, MAX_SERVICES), skipped: skipped + Math.max(0, services.length - MAX_SERVICES) };
  }
  throw new Error('No price list found. The sheet needs a "Service Name" column and a "Service Price" column.');
}

/** An exact amount, as an invoice must show it: "₹1,499" or, with paise, "₹411.82". */
export const money = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const plainRupees = money;

/** The invoice as a short text message, for sending to the customer on WhatsApp. */
export function invoiceText(inv: Invoice, profile: InvoiceProfile): string {
  const lines = inv.lines.filter((l) => l.amountPaise > 0 || l.kind === 'service')
    .map((l) => `• ${l.name}${l.quantity !== 1 ? ` × ${l.quantity}` : ''}: ${plainRupees(l.amountPaise)}`);
  return [
    `${profile.name}`, `Invoice ${inv.number} · ${new Date(`${inv.date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    `Hi ${inv.customerName},`, ...lines,
    ...(inv.discountPaise ? [`Discount: −${plainRupees(inv.discountPaise)}`] : []),
    ...(inv.taxPaise ? [`GST ${inv.taxPercent}%: ${plainRupees(inv.taxPaise)}`] : []),
    `Total: ${plainRupees(inv.totalPaise)} (${PAYMENT_LABEL[inv.payment]})`,
    ...(profile.footer ? [profile.footer] : []),
  ].join('\n');
}
