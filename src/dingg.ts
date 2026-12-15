// Reads the reports Dingg exports (Reports → Invoice → "Invoice" and "Invoice Item wise", Reports → Customer → "New
// Customers") into invoices and customers Studio99 can keep. The owner picks the files in the dashboard; they are read
// in the browser and sent to the server in small batches (worker/dingg.ts), so nothing is uploaded whole.
//
// Each report is recognised by its columns, not its file name. Money is in rupees with paise ("313.95"); Studio99 keeps
// paise. Dingg's mobile numbers carry the 91 prefix; dummy numbers (9999999999…) are dropped.
import { mobileNumber, type LineKind, type PaymentMethod } from './invoices';

/** One sheet of a file, as src/spreadsheet.ts reads it (kept here so the Worker needn't load browser code). */
export interface Sheet { name: string; rows: string[][] }

export type DinggReport = 'invoices' | 'items' | 'customers';
export const REPORT_LABEL: Record<DinggReport, string> = {
  invoices: 'Invoice report', items: 'Invoice item-wise report', customers: 'New customers report',
};

export interface DinggLine {
  kind: LineKind; name: string; category: string; employeeName: string;
  quantity: number; pricePaise: number; discountPaise: number;
  /** Quantity × rate less the discount, as Studio99 shows a line (GST added on top is not in it). */
  amountPaise: number;
  taxPercent: number; taxPaise: number; taxablePaise: number;
  /** The GST was already in the price (Dingg's products), rather than added on top (its services). */
  taxIncluded: boolean;
}
export interface DinggPayment { method: PaymentMethod; amountPaise: number; label: string }
export interface DinggInvoice {
  number: string; date: string; location: string;
  customerName: string; customerPhone: string; customerCode: string;
  lines: DinggLine[]; payments: DinggPayment[];
  subtotalPaise: number; discountPaise: number; taxPaise: number; totalPaise: number;
  /** Tips, fees and round-off as Dingg charged them; kept as lines so the total still matches. */
  tipPaise: number; feePaise: number; roundOffPaise: number;
  /** Dingg's own status: PAID, PARTIAL PAID, UNPAID, CANCELLED… */
  status: string; cancelled: boolean; notes: string;
  /** False when only the invoice report had this bill: its lines are one summary line. */
  detailed: boolean;
}
export interface DinggCustomer {
  phone: string; name: string; gender: 'female' | 'male' | 'other' | null; code: string;
  firstVisit: string | null; member: boolean;
}
export interface DinggFile { name: string; report: DinggReport | null; rows: number }
export interface DinggImport {
  files: DinggFile[]; invoices: DinggInvoice[]; customers: DinggCustomer[];
  from: string | null; to: string | null; totalPaise: number;
  /** Rows that couldn't be read, with the reason, for the owner to check. At most 50 are listed. */
  problems: string[];
}

/** The most invoices and customers one request carries to the server. */
export const IMPORT_BATCH = { invoices: 100, customers: 500 } as const;

// ---------------------------------------------------------------------------------------------------------------
// Cells

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();

/** Rupees as Dingg writes them ("313.95", "₹1,338.94", "-0.05") → paise. Empty is 0; anything else is null. */
export function rupees(raw: string | undefined): number | null {
  const s = (raw ?? '').replace(/[₹,\s]|rs\.?/gi, '');
  if (s === '' || s === '-') return 0;
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** "2026-04-01", "01-04-2026", "01/04/2026" or an Excel day number → YYYY-MM-DD, or null. */
export function dinggDate(raw: string | undefined): string | null {
  const s = (raw ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return valid(+m[3], +m[2], +m[1]);
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86_400_000);
    return d.toISOString().slice(0, 10);
  }
  return null;
}
function valid(y: number, mo: number, d: number): string | null {
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}

/** Dingg's mobile with or without 91 → the 10-digit number, or empty for none or a dummy (9999999999). */
export function dinggPhone(raw: string | undefined): string {
  const n = mobileNumber(raw ?? '');
  return n && !/^(\d)\1{9}$/.test(n) ? n : '';
}

function gender(raw: string | undefined): DinggCustomer['gender'] {
  const s = norm(raw ?? '');
  if (/^(f|female|woman|women)$/.test(s)) return 'female';
  if (/^(m|male|man|men)$/.test(s)) return 'male';
  return s ? 'other' : null;
}

/** GST as a percentage of the taxable amount, snapped to India's rates when Dingg's rounding leaves it a hair off. */
export function gstRate(taxPaise: number, taxablePaise: number): number {
  if (taxablePaise <= 0 || taxPaise <= 0) return 0;
  const raw = (taxPaise / taxablePaise) * 100;
  const near = [0, 0.25, 3, 5, 12, 18, 28, 40].find((r) => Math.abs(raw - r) <= 0.1);
  return near ?? Math.round(raw * 100) / 100;
}

function kindOf(type: string): LineKind {
  const s = norm(type);
  if (/service/.test(s)) return 'service';
  if (/consum|used/.test(s)) return 'product';
  if (/product|retail/.test(s)) return 'retail';
  if (/package/.test(s)) return 'package';
  return 'other';
}

// ---------------------------------------------------------------------------------------------------------------
// Reports

/** Finds the header row and returns the rows below it as objects keyed by normalised column name. */
function table(sheet: Sheet, needs: string[]): { head: string[]; rows: Record<string, string>[] } | null {
  for (let h = 0; h < Math.min(sheet.rows.length, 15); h++) {
    const head = sheet.rows[h].map(norm);
    if (!needs.every((n) => head.includes(n))) continue;
    const rows = sheet.rows.slice(h + 1).map((r) => Object.fromEntries(head.map((k, i) => [k, (r[i] ?? '').trim()])));
    return { head, rows };
  }
  return null;
}

const REPORTS: Record<DinggReport, string[]> = {
  items: ['invoice no', 'item name', 'item type'],
  invoices: ['invoice number', 'total sale'],
  customers: ['customer name', 'mobile number', 'first visit date'],
};

/** Payment columns of the invoice report and the item-wise report, and what Studio99 records them as. */
const PAYMENT_COLUMNS: [string, PaymentMethod, string][] = [
  ['cash', 'cash', 'Cash'], ['card', 'card', 'Card'], ['online', 'online', 'Online'], ['custom', 'other', 'Custom'],
  ['prepaid voucher redeemed', 'other', 'Prepaid/voucher'], ['prepaid card redemption', 'other', 'Prepaid'],
  ['voucher redemption', 'other', 'Voucher'], ['package redeemed', 'other', 'Package'], ['package redemption', 'other', 'Package'],
  ['points redeemed', 'other', 'Points'], ['gift card redeemed', 'other', 'Gift card'], ['gift card redemption', 'other', 'Gift card'],
  ['advance redeemed', 'other', 'Advance'], ['wallet redemption', 'other', 'Wallet'],
];

function paymentsOf(row: Record<string, string>): DinggPayment[] {
  const out: DinggPayment[] = [];
  for (const [col, method, label] of PAYMENT_COLUMNS) {
    const p = rupees(row[col]);
    if (p && p > 0) out.push({ method, amountPaise: p, label });
  }
  return out;
}
function addPayments(into: DinggPayment[], more: DinggPayment[]) {
  for (const p of more) {
    const same = into.find((q) => q.label === p.label);
    if (same) same.amountPaise += p.amountPaise; else into.push({ ...p });
  }
}

const isTotalRow = (r: Record<string, string>, numberKey: string) => !r[numberKey] || /^total$/i.test(Object.values(r)[0] ?? '');

/**
 * Reads Dingg's exported reports into one import. The item-wise report gives each bill's lines; the invoice report
 * gives its payments, tip, fee and round-off (and stands in for a bill the item-wise report lacks); the new-customers
 * report gives each client's gender, membership and first visit.
 */
export function readDingg(input: { name: string; sheets: Sheet[] }[]): DinggImport {
  const problems: string[] = [];
  const problem = (s: string) => { if (problems.length < 50) problems.push(s); };
  const files: DinggFile[] = [];
  const items = new Map<string, Record<string, string>[]>();
  const summaries = new Map<string, Record<string, string>>();
  const customerRows: Record<string, string>[] = [];

  for (const file of input) {
    let found: DinggFile = { name: file.name, report: null, rows: 0 };
    for (const sheet of file.sheets) {
      for (const report of ['items', 'invoices', 'customers'] as DinggReport[]) {
        const t = table(sheet, REPORTS[report]);
        if (!t) continue;
        const key = report === 'items' ? 'invoice no' : 'invoice number';
        const rows = report === 'customers' ? t.rows.filter((r) => r['customer name'] || r['mobile number']) : t.rows.filter((r) => !isTotalRow(r, key));
        found = { name: file.name, report, rows: found.rows + rows.length };
        for (const r of rows) {
          if (report === 'items') { const n = r['invoice no']; items.set(n, [...(items.get(n) ?? []), r]); }
          else if (report === 'invoices') summaries.set(r['invoice number'], r);
          else customerRows.push(r);
        }
        break;
      }
    }
    if (!found.report) problem(`${file.name}: not a Dingg report this import reads (Invoice, Invoice Item wise or New Customers).`);
    files.push(found);
  }

  const invoices: DinggInvoice[] = [];
  for (const number of new Set([...items.keys(), ...summaries.keys()])) {
    const lines = items.get(number) ?? [];
    const sum = summaries.get(number);
    const first = lines[0] ?? sum!;
    const date = dinggDate(lines[0]?.['invoice date'] ?? sum?.date);
    if (!date) { problem(`${number}: no readable date`); continue; }
    if (!/^[A-Za-z0-9][A-Za-z0-9/_-]{0,39}$/.test(number)) { problem(`${number}: unexpected invoice number`); continue; }

    const out: DinggLine[] = [];
    let bad = false;
    for (const r of lines) {
      const quantity = Math.max(1, Math.round(Number(r['quantity'] || '1')) || 1);
      const unit = rupees(r['unit price']);
      const itemPrice = rupees(r['item price']);
      const discount = rupees(r['discount']);
      const withoutTax = rupees(r['total w o tax']);
      const tax = rupees(r['total tax']);
      const withTax = rupees(r['total with tax']);
      if (unit === null || itemPrice === null || discount === null || withoutTax === null || tax === null || withTax === null) {
        problem(`${number}: unreadable amounts on ${r['item name'] || 'a line'}`); bad = true; break;
      }
      // Dingg's discount may be a flat amount or a percentage of the price ("Discount Type").
      const discountPaise = /%|percent/i.test(r['discount type'] ?? '') ? Math.round((itemPrice * discount) / 10_000) : discount;
      const amount = itemPrice - discountPaise;
      const included = tax > 0 && Math.abs(withTax - amount) <= 100 && Math.abs(withoutTax - amount) > 100;
      out.push({
        kind: kindOf(r['item type'] ?? ''), name: (r['item name'] || 'Item').slice(0, 120),
        category: [r['category'], r['sub category']].filter(Boolean).join(' · ').slice(0, 80),
        employeeName: (r['employee name'] ?? '').slice(0, 80), quantity, pricePaise: unit || Math.round(itemPrice / quantity),
        discountPaise, amountPaise: amount, taxPaise: tax, taxablePaise: withoutTax,
        taxPercent: gstRate(tax, withoutTax), taxIncluded: included,
      });
    }
    if (bad) continue;

    const tip = rupees(sum?.tip) ?? 0, fee = rupees(sum?.fee) ?? 0, roundOff = rupees(sum?.['round off']) ?? 0;
    if (!out.length && sum) {
      // Only the invoice report has this bill: one line for the whole of it.
      const net = rupees(sum.net) ?? 0, tax = rupees(sum.tax) ?? 0;
      out.push({
        kind: 'other', name: 'Bill from Dingg (no item details)', category: '', employeeName: '', quantity: 1,
        pricePaise: rupees(sum.price) ?? net, discountPaise: rupees(sum.discount) ?? 0, amountPaise: net,
        taxPaise: tax, taxablePaise: net, taxPercent: gstRate(tax, net), taxIncluded: false,
      });
    }

    let payments: DinggPayment[] = [];
    if (sum) payments = paymentsOf(sum);
    else {
      // The item-wise report may repeat the bill's payments on every line, or share them out; take whichever fits.
      const perLine = lines.map(paymentsOf);
      const same = perLine.every((p) => JSON.stringify(p) === JSON.stringify(perLine[0]));
      if (same) payments = perLine[0] ?? [];
      else for (const p of perLine) addPayments(payments, p);
    }
    // Dingg's "Online" is nearly always UPI (GPay, PhonePe…); its item-wise report names the mode, so use it.
    const modes = lines.map((l) => l['payment mode'] ?? '').join(' ');
    if (/upi|gpay|google ?pay|phone ?pe|paytm|bhim/i.test(modes)) {
      payments = payments.map((p) => (p.label === 'Online' ? { method: 'upi', amountPaise: p.amountPaise, label: 'UPI' } : p));
    }

    const subtotal = out.reduce((n, l) => n + l.quantity * l.pricePaise, 0);
    const discount = out.reduce((n, l) => n + l.discountPaise, 0);
    const tax = out.reduce((n, l) => n + l.taxPaise, 0);
    const added = out.reduce((n, l) => n + (l.taxIncluded ? 0 : l.taxPaise), 0);
    const computed = out.reduce((n, l) => n + l.amountPaise, 0) + added + tip + fee + roundOff;
    const reported = sum ? rupees(sum['total sale']) : null;
    const total = reported ?? computed;
    if (reported !== null && Math.abs(reported - computed) > 100 && items.has(number)) {
      problem(`${number}: lines add up to ₹${(computed / 100).toFixed(2)}, Dingg's total is ₹${(reported / 100).toFixed(2)}; Dingg's total is kept`);
    }
    const status = ((first['invoice status'] ?? sum?.['invoice status']) || 'PAID').toUpperCase();
    invoices.push({
      number, date, location: first['location'] ?? '',
      customerName: ((lines[0]?.['customer name'] ?? sum?.name) || 'Customer').slice(0, 80),
      customerPhone: dinggPhone(lines[0]?.['customer mobile'] ?? sum?.mobile), customerCode: (lines[0]?.['customer code'] ?? '').slice(0, 40),
      lines: out, payments, subtotalPaise: subtotal, discountPaise: discount, taxPaise: tax, totalPaise: total,
      tipPaise: tip, feePaise: fee, roundOffPaise: roundOff, status, cancelled: /cancel|void/i.test(status),
      notes: (lines.map((l) => l['comment']).find((c) => c && c !== '0') ?? '').slice(0, 300), detailed: items.has(number),
    });
  }
  invoices.sort((a, b) => (a.date === b.date ? a.number.localeCompare(b.number) : a.date < b.date ? -1 : 1));

  // Customers: the new-customers report, then anyone billed who isn't in it. One per phone number (or Dingg code).
  const customers = new Map<string, DinggCustomer>();
  const keyOf = (c: { phone: string; code: string }) => (c.phone ? `p:${c.phone}` : c.code ? `c:${c.code}` : null);
  for (const r of customerRows) {
    const c: DinggCustomer = {
      phone: dinggPhone(r['mobile number']), name: (r['customer name'] || '').slice(0, 80), gender: gender(r['gender']), code: '',
      firstVisit: dinggDate(r['first visit date']), member: /^(yes|y|true|1)$/i.test(r['is member'] ?? ''),
    };
    const key = keyOf(c);
    if (!key || !c.name) { problem(`A customer without a usable mobile number was left out (${c.name || 'no name'})`); continue; }
    customers.set(key, c);
  }
  for (const inv of invoices) {
    const lines = items.get(inv.number);
    const c: DinggCustomer = {
      phone: inv.customerPhone, name: inv.customerName, gender: gender(lines?.[0]?.['gender']), code: inv.customerCode,
      firstVisit: inv.date, member: /^(yes|y|true|1)$/i.test(lines?.[0]?.['member'] ?? ''),
    };
    const key = keyOf(c);
    if (!key) continue;
    const known = customers.get(key);
    if (!known) customers.set(key, c);
    else {
      known.code ||= c.code;
      known.gender ??= c.gender;
      if (!known.firstVisit || inv.date < known.firstVisit) known.firstVisit = inv.date;
    }
  }

  const dates = invoices.map((i) => i.date);
  return {
    files, invoices, customers: [...customers.values()], problems,
    from: dates[0] ?? null, to: dates[dates.length - 1] ?? null,
    totalPaise: invoices.filter((i) => !i.cancelled).reduce((n, i) => n + i.totalPaise, 0),
  };
}
