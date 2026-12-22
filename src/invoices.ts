// Invoices for the salon's customers, shared by the dashboard and the Worker (worker/invoices.ts).
// Money is in paise. The server works the totals out again from the lines, so what is saved never depends on the
// browser's arithmetic.
import { DEFAULT_SERVICES } from './salon-services';

/**
 * Whether bills can be saved from New invoice. Off until the salon can send customers their OTP: the owner can still
 * find customers, add services and see the total, and is told billing isn't live on saving. Set to true to go live.
 */
export const BILLING_LIVE: boolean = false;

export const MAX_LINES = 40;
export const MAX_SERVICES = 400;
export const MAX_LINE_PAISE = 10_000_000; // ₹1,00,000 for one line
/** How a customer can pay, in the order the bill offers them (as in Dingg: Cash, Card, UPI, Online). */
export const PAYMENT_METHODS = ['cash', 'card', 'upi', 'online', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_LABEL: Record<PaymentMethod, string> = { cash: 'Cash', card: 'Card', upi: 'UPI', online: 'Online', other: 'Other' };
/** The most separate payments one bill takes (a split between cash and UPI, then a due paid later…). */
export const MAX_PAYMENTS = 8;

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
  quantity: number; pricePaise: number;
  /** This line's own discount; a percentage when it was given as one. */
  discountPaise: number; discountPercent: number;
  /** Quantity × rate, less the line's own discount (before any discount on the whole bill). */
  amountPaise: number;
}
/** A line as the form sends it; the server fills in names and amounts. */
export interface LineInput {
  kind: LineKind; name: string; category?: string; employeeId: number | null; quantity: number; pricePaise: number;
  /** A discount on this line: an amount, or a percentage (the percentage wins when both are given). */
  discountPaise?: number; discountPercent?: number;
}

/**
 * How GST applies to one kind of line: the rate, and whether prices on the list already include it. Dingg's setup for
 * the salon is 5% added on top of services and 18% already included in product prices.
 */
export interface TaxRule { percent: number; included: boolean }
/** Products sold or used follow the product rule; services, packages and other charges follow the service rule. */
export const taxGroupOf = (kind: LineKind): 'services' | 'products' => (isProduct(kind) ? 'products' : 'services');
/** The GST on a bill at one rate: the value it is charged on, and the tax. */
export interface TaxLine { percent: number; included: boolean; taxablePaise: number; taxPaise: number }

export interface Totals {
  /** Every line's quantity × rate. */
  subtotalPaise: number;
  /** Line discounts and the discount on the whole bill together. */
  discountPaise: number;
  taxPaise: number; totalPaise: number;
}
/** The whole bill worked out from its lines (see `billOf`). */
export interface Bill extends Totals {
  lines: { grossPaise: number; discountPaise: number; amountPaise: number; billDiscountPaise: number; netPaise: number }[];
  lineDiscountPaise: number; billDiscountPaise: number;
  /** What is charged before GST is added on top (GST already in a price stays inside it). */
  netPaise: number;
  taxes: TaxLine[];
  /** GST added on top of the prices; GST included in prices is part of `netPaise`. */
  addedTaxPaise: number;
}

/** One payment toward a bill. */
export interface Payment {
  method: PaymentMethod; amountPaise: number; at: number; by: string;
  /** What an "other" payment was, on bills brought over from Dingg (Prepaid/voucher, Package…). */
  note?: string;
}
/** Paid in full, partly paid, nothing paid yet, or cancelled. */
export type InvoiceStatus = 'paid' | 'part' | 'due' | 'cancelled';
export const STATUS_LABEL: Record<InvoiceStatus, string> = { paid: 'Paid', part: 'Part paid', due: 'Due', cancelled: 'Cancelled' };

export interface Invoice extends Totals {
  id: number; number: string; date: string; branch: string | null; siteId: number | null;
  customerName: string; customerPhone: string; lines: InvoiceLine[];
  /** The service GST rate the bill was made with (older bills had one rate for everything). */
  taxPercent: number; taxes: TaxLine[];
  lineDiscountPaise: number; billDiscountPaise: number; billDiscountPercent: number; netPaise: number;
  payments: Payment[]; paidPaise: number; duePaise: number; status: InvoiceStatus;
  notes: string; createdBy: string; createdAt: number;
  voided: { at: number; by: string; reason: string } | null;
}
/** One row of the invoice list. */
export interface InvoiceSummary {
  id: number; number: string; date: string; customerName: string; customerPhone: string; totalPaise: number;
  /** How it was paid, each method once, in the order paid. */
  payments: PaymentMethod[]; paidPaise: number; duePaise: number; status: InvoiceStatus;
  /** The names of what was charged (products used are left out). */
  services: string[]; staff: string[]; voided: boolean;
}
/** What one employee brought in: services they did, and products, packages and other lines sold by them. */
export interface StaffSales { id: number | null; name: string; services: number; amountPaise: number }
export interface InvoiceList {
  invoices: InvoiceSummary[]; from: string; to: string; today: string;
  totals: {
    count: number; totalPaise: number; servicesPaise: number; productsPaise: number; otherPaise: number; cancelled: number;
    /** Paid so far toward these invoices, and still owed on them. */
    collectedPaise: number; duePaise: number; dueCount: number;
    /** What was paid by each method, largest first. */
    byMethod: { method: PaymentMethod; amountPaise: number }[];
  };
  byStaff: StaffSales[];
}

/** What the salon prints at the top and bottom of every invoice, and how GST is charged. */
export interface InvoiceProfile {
  name: string; address: string; phone: string; gstin: string;
  /** GST on services, packages and other charges. */
  taxPercent: number; serviceTaxIncluded: boolean;
  /** GST on products sold. */
  productTaxPercent: number; productTaxIncluded: boolean;
  footer: string;
}
export const DEFAULT_PROFILE: InvoiceProfile = {
  name: 'Studio99 Unisex Salon', address: 'Chikkajala, North Bengaluru', phone: '', gstin: '',
  taxPercent: 0, serviceTaxIncluded: false, productTaxPercent: 0, productTaxIncluded: true,
  footer: 'Thank you for visiting Studio99.',
};
/** The two GST rules from the salon's invoice details. */
export const taxRules = (p: InvoiceProfile): Record<'services' | 'products', TaxRule> => ({
  services: { percent: p.taxPercent, included: p.serviceTaxIncluded },
  products: { percent: p.productTaxPercent, included: p.productTaxIncluded },
});
/** A short fingerprint of the GST rules, so a bill made with old rules is refused once they change. */
export const taxKey = (p: InvoiceProfile) => `${p.taxPercent}${p.serviceTaxIncluded ? 'i' : 'a'}/${p.productTaxPercent}${p.productTaxIncluded ? 'i' : 'a'}`;
/** CGST and SGST, the two halves of GST within one state. They always add up to the tax (Dingg's don't). */
export const gstHalves = (taxPaise: number): [number, number] => [Math.floor(taxPaise / 2), taxPaise - Math.floor(taxPaise / 2)];
/** "2.5", "9": half a GST rate as an invoice prints it. */
export const halfRate = (percent: number) => String(Math.round((percent / 2) * 100) / 100);

/** A price list as the server takes it: [category, name, price in paise, minutes] per service. */
export const serviceRows = (services: Service[]) => services.map((s) => [s.category, s.name, s.pricePaise, s.minutes] as const);

export const defaultServices = (): Service[] =>
  DEFAULT_SERVICES.map(([category, name, rupees, minutes]) => ({ category, name, pricePaise: rupees * 100, minutes }));

const clampPercent = (p: number | undefined) => (Number.isFinite(p) ? Math.min(100, Math.max(0, p as number)) : 0);
/** An amount off `base`: the percentage when there is one, otherwise the flat amount; never more than `base`. */
const discountOff = (base: number, paise: number | undefined, percent: number | undefined) => {
  const pct = clampPercent(percent);
  const off = pct > 0 ? Math.round((base * pct) / 100) : Math.round(Number.isFinite(paise) ? Math.max(0, paise as number) : 0);
  return Math.min(off, base);
};

/** Shares `amount` across `weights` in proportion, in whole paise that add up to exactly `amount`. */
function share(amount: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (!amount || !total) return weights.map(() => 0);
  const exact = weights.map((w) => (amount * w) / total);
  const parts = exact.map(Math.floor);
  let left = amount - parts.reduce((a, b) => a + b, 0);
  // The paise left over go to the lines with the largest remainders.
  for (const i of exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, i]) => i)) {
    if (left <= 0) break;
    parts[i]++; left--;
  }
  return parts;
}

/**
 * The bill from its lines, the way Dingg works it out:
 * 1. each line is quantity × rate, less its own discount (₹ or %);
 * 2. a discount on the whole bill (₹ or %) is shared across the lines in proportion to what is left of each;
 * 3. GST is worked out per rate on what each group of lines comes to: added on top when the prices exclude it,
 *    taken out of the price when they include it (as for products).
 * Every figure is whole paise and the parts always add up. Nothing goes below zero.
 */
export function billOf(
  lines: Pick<LineInput, 'kind' | 'quantity' | 'pricePaise' | 'discountPaise' | 'discountPercent'>[],
  bill: { discountPaise?: number; discountPercent?: number },
  rules: Record<'services' | 'products', TaxRule>,
): Bill {
  const worked = lines.map((l) => {
    const grossPaise = Math.round(l.quantity * l.pricePaise);
    const discountPaise = discountOff(grossPaise, l.discountPaise, l.discountPercent);
    return { grossPaise, discountPaise, amountPaise: grossPaise - discountPaise };
  });
  const amounts = worked.map((l) => l.amountPaise);
  const afterLines = amounts.reduce((a, b) => a + b, 0);
  const billDiscountPaise = discountOff(afterLines, bill.discountPaise, bill.discountPercent);
  const shares = share(billDiscountPaise, amounts);
  const out = worked.map((l, i) => ({ ...l, billDiscountPaise: shares[i], netPaise: l.amountPaise - shares[i] }));

  // One tax line per rate, worked out on the group's total so rounding happens once per rate.
  const groups = new Map<string, { rule: TaxRule; sum: number }>();
  lines.forEach((l, i) => {
    const rule = rules[taxGroupOf(l.kind)];
    if (!(rule.percent > 0)) return;
    const key = `${rule.percent}|${rule.included}`;
    const g = groups.get(key) ?? { rule, sum: 0 };
    g.sum += out[i].netPaise;
    groups.set(key, g);
  });
  const taxes: TaxLine[] = [...groups.values()].filter((g) => g.sum > 0).map(({ rule, sum }) => {
    if (rule.included) {
      const taxablePaise = Math.round((sum * 100) / (100 + rule.percent));
      return { percent: rule.percent, included: true, taxablePaise, taxPaise: sum - taxablePaise };
    }
    return { percent: rule.percent, included: false, taxablePaise: sum, taxPaise: Math.round((sum * rule.percent) / 100) };
  }).sort((a, b) => a.percent - b.percent || Number(a.included) - Number(b.included));

  const subtotalPaise = worked.reduce((n, l) => n + l.grossPaise, 0);
  const lineDiscountPaise = worked.reduce((n, l) => n + l.discountPaise, 0);
  const netPaise = afterLines - billDiscountPaise;
  const addedTaxPaise = taxes.filter((t) => !t.included).reduce((n, t) => n + t.taxPaise, 0);
  return {
    lines: out, subtotalPaise, lineDiscountPaise, billDiscountPaise, discountPaise: lineDiscountPaise + billDiscountPaise,
    netPaise, taxes, taxPaise: taxes.reduce((n, t) => n + t.taxPaise, 0), addedTaxPaise, totalPaise: netPaise + addedTaxPaise,
  };
}

/** The bill with one GST rate added on top of everything, as the first invoices were made. */
export function totalsOf(lines: Pick<LineInput, 'quantity' | 'pricePaise'>[], discountPaise: number, taxPercent: number): Totals {
  const rule = { percent: taxPercent, included: false };
  const b = billOf(lines.map((l) => ({ ...l, kind: 'service' as const })), { discountPaise }, { services: rule, products: rule });
  return { subtotalPaise: b.subtotalPaise, discountPaise: b.discountPaise, taxPaise: b.taxPaise, totalPaise: b.totalPaise };
}

/** A discount as typed: "100" or "₹100" is rupees, "10%" is a percentage. Empty is no discount; null if unreadable. */
export function discountFrom(raw: string): { paise: number; percent: number } | null {
  const s = raw.trim();
  if (!s) return { paise: 0, percent: 0 };
  if (s.endsWith('%')) {
    const n = Number(s.slice(0, -1).trim());
    return Number.isFinite(n) && n >= 0 && n <= 100 ? { paise: 0, percent: Math.round(n * 100) / 100 } : null;
  }
  const paise = paiseFrom(s);
  return paise === null ? null : { paise, percent: 0 };
}

/** Paid in full, partly, or not yet; cancelled bills say so whatever was paid. */
export function statusOf(totalPaise: number, paidPaise: number, voided: boolean): InvoiceStatus {
  if (voided) return 'cancelled';
  if (paidPaise >= totalPaise) return 'paid';
  return paidPaise > 0 ? 'part' : 'due';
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
    ...inv.taxes.map((t) => `GST ${t.percent}%${t.included ? ' (included)' : ''}: ${plainRupees(t.taxPaise)}`),
    `Total: ${plainRupees(inv.totalPaise)}`,
    ...(inv.payments.length ? [`Paid: ${inv.payments.map((p) => `${PAYMENT_LABEL[p.method]} ${plainRupees(p.amountPaise)}`).join(', ')}`] : []),
    ...(inv.duePaise > 0 && !inv.voided ? [`Balance due: ${plainRupees(inv.duePaise)}`] : []),
    ...(profile.footer ? [profile.footer] : []),
  ].join('\n');
}
