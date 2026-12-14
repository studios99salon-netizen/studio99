// Invoices: the bill for a customer's visit, with who did each service and what was used. The owner makes them in
// the dashboard (Invoices), prints them or sends them on WhatsApp, and sees the day's or month's sales per employee.
// An invoice is never deleted: a mistake is cancelled with a reason, and the change journal keeps every version.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  DEFAULT_PROFILE, KIND, LINE_KINDS, MAX_LINE_PAISE, isProduct, MAX_LINES, MAX_SERVICES, PAYMENT_LABEL, PAYMENT_METHODS, defaultServices, financialYear, invoiceNumber,
  mobileNumber, totalsOf, type Invoice, type InvoiceList, type InvoiceProfile, type InvoiceSummary, type LineKind,
  type PaymentMethod, type Service, type StaffSales,
} from '../src/invoices';
import { requireCap } from './access';
import { idParam } from './attendance';
import { audit } from './audit';
import { requireAuth } from './auth';
import { byId, database, nowSeconds, type InvoiceDoc } from './db';
import { DEMO_DATABASE } from './demo';
import { dateInTimezone, isValidDate } from './geo';
import { AUTO } from './mongo';
import { csvCell, jsonBody, positiveId, text } from './protect';
import { getTimezone } from './settings';
import type { AppEnv } from './types';

const PROFILE_KEY = 'invoice_profile';
/** The most invoices one list shows; the totals still count every invoice in the range. */
const LIST_LIMIT = 300;
const MAX_RANGE_DAYS = 366;

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function presentInvoice(d: InvoiceDoc): Invoice {
  return {
    id: d.id, number: d.number, date: d.date, branch: d.site_name, siteId: d.site_id,
    customerName: d.customer_name, customerPhone: d.customer_phone,
    lines: d.lines.map((l) => ({
      kind: l.kind, name: l.name, category: l.category, employeeId: l.employee_id, employeeName: l.employee_name,
      quantity: l.quantity, pricePaise: l.price_paise, amountPaise: l.amount_paise,
    })),
    subtotalPaise: d.subtotal_paise, discountPaise: d.discount_paise, taxPercent: d.tax_percent, taxPaise: d.tax_paise,
    totalPaise: d.total_paise, payment: d.payment, notes: d.notes, createdBy: d.created_by_name, createdAt: d.created_at * 1000,
    voided: d.voided_at ? { at: d.voided_at * 1000, by: d.voided_by_name ?? '', reason: d.void_reason ?? '' } : null,
  };
}

function summary(d: InvoiceDoc): InvoiceSummary {
  // What was charged: everything but products used on the customer.
  const services = d.lines.filter((l) => l.kind !== 'product');
  return {
    id: d.id, number: d.number, date: d.date, customerName: d.customer_name, customerPhone: d.customer_phone,
    totalPaise: d.total_paise, payment: d.payment, voided: !!d.voided_at,
    services: services.map((l) => l.name),
    staff: [...new Set(d.lines.map((l) => l.employee_name).filter((n): n is string => !!n))],
  };
}

function validateProfile(b: Partial<Record<keyof InvoiceProfile, unknown>>): InvoiceProfile {
  const tax = Number(b.taxPercent ?? 0);
  if (!Number.isFinite(tax) || tax < 0 || tax > 28) bad('GST must be between 0 and 28%');
  const gstin = text(b.gstin ?? '', 'GSTIN', { min: 0, max: 15 }).toUpperCase();
  if (gstin && !/^\d{2}[A-Z0-9]{13}$/.test(gstin)) bad('A GSTIN has 15 letters and numbers, starting with the state code');
  return {
    name: text(b.name, 'Salon name', { max: 80 }),
    address: text(b.address ?? '', 'Address', { min: 0, max: 200 }),
    phone: text(b.phone ?? '', 'Phone', { min: 0, max: 40 }),
    gstin,
    taxPercent: Math.round(tax * 100) / 100,
    footer: text(b.footer ?? '', 'Note at the bottom', { min: 0, max: 200 }),
  };
}

async function getProfile(env: Env): Promise<InvoiceProfile> {
  const row = await database(env).settings.findOne({ _id: PROFILE_KEY });
  if (!row) return DEFAULT_PROFILE;
  try { return { ...DEFAULT_PROFILE, ...(JSON.parse(row.value) as Partial<InvoiceProfile>) }; } catch { return DEFAULT_PROFILE; }
}

async function getServices(env: Env): Promise<{ services: Service[]; custom: boolean }> {
  const rows = await database(env).services.find({}, { sort: { position: 1 } });
  if (!rows.length) return { services: defaultServices(), custom: false };
  return { services: rows.map((r) => ({ category: r.category, name: r.name, pricePaise: r.price_paise, minutes: r.minutes })), custom: true };
}

/** The date range asked for, or this month so far. */
function range(c: { req: { query: (k: string) => string | undefined } }, today: string) {
  const from = c.req.query('from') || `${today.slice(0, 8)}01`;
  const to = c.req.query('to') || today;
  if (!isValidDate(from) || !isValidDate(to) || from > to) bad('Choose a valid date range');
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_RANGE_DAYS) bad('Choose at most one year at a time');
  return { from, to };
}

function searchFilter(q: string | undefined) {
  const s = (q ?? '').trim().slice(0, 60);
  if (!s) return {};
  const digits = s.replace(/\D/g, '');
  const re = { $regex: escapeRegex(s), $options: 'i' };
  return { $or: [{ customer_name: re }, { number: re }, ...(digits.length >= 3 ? [{ customer_phone: { $regex: escapeRegex(digits) } }] : [])] };
}

export const invoices = new Hono<AppEnv>();
for (const path of ['/invoices', '/invoices/*', '/invoices.csv', '/services', '/invoice-profile']) invoices.use(path, requireAuth, requireCap('invoices.manage'));

// ---- The price list and the salon's details on the invoice ----

invoices.get('/services', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json(await getServices(c.env));
});

/**
 * Replaces the price list with the one given (from the owner's spreadsheet), or goes back to the built-in one. Rows
 * come as [category, name, price in paise, minutes], so a full list stays well inside the request size limit.
 */
invoices.put('/services', async (c) => {
  const me = c.get('user');
  const b = await jsonBody<{ services: unknown; reset: unknown }>(c);
  const db = database(c.env);
  if (b.reset === true) {
    await db.batch([
      db.services.deleteMany({}),
      audit(db, me, { action: 'services.reset', entity: 'invoice', summary: `${me.name} went back to the built-in price list` }),
    ]);
    return c.json(await getServices(c.env));
  }
  if (!Array.isArray(b.services) || !b.services.length) bad('The price list is empty');
  if (b.services.length > MAX_SERVICES) bad(`A price list can have up to ${MAX_SERVICES} services`);
  const seen = new Set<string>();
  const rows = (b.services as unknown[]).map((s, i) => {
    if (!Array.isArray(s)) bad('Each service is [category, name, price, minutes]');
    const [rawCategory, rawName, rawPrice, rawMinutes] = s as unknown[];
    const name = text(rawName, 'Service name', { max: 120 });
    const price = Number(rawPrice);
    if (!Number.isSafeInteger(price) || price < 0 || price > MAX_LINE_PAISE) bad(`Check the price of ${name}`);
    const minutes = Number(rawMinutes ?? 0);
    const category = text(rawCategory ?? '', 'Category', { min: 0, max: 80 });
    const key = `${category}\u0000${name}`.toLowerCase();
    if (seen.has(key)) bad(`${name} is in the list twice`);
    seen.add(key);
    // No numbered id: the list is replaced whole, so each row takes the database's own id in the same single write.
    return { position: i, category, name, price_paise: price, minutes: Number.isFinite(minutes) ? Math.min(Math.max(0, Math.round(minutes)), 1440) : 0 };
  });
  await db.batch([
    db.services.deleteMany({}),
    db.services.insertMany(rows),
    audit(db, me, { action: 'services.import', entity: 'invoice', summary: `${me.name} imported a price list of ${rows.length} services`, after: { services: rows.length } }),
  ]);
  return c.json(await getServices(c.env));
});

invoices.get('/invoice-profile', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ profile: await getProfile(c.env) });
});

invoices.put('/invoice-profile', async (c) => {
  const me = c.get('user');
  const profile = validateProfile(await jsonBody<Record<keyof InvoiceProfile, unknown>>(c));
  const db = database(c.env);
  await db.batch([
    db.settings.replaceOne({ _id: PROFILE_KEY }, { value: JSON.stringify(profile) }, { upsert: true }),
    audit(db, me, { action: 'invoice.profile', entity: 'settings', summary: `${me.name} changed the invoice details`, after: profile }),
  ]);
  return c.json({ profile });
});

// ---- Invoices ----

invoices.get('/invoices', async (c) => {
  const today = dateInTimezone(new Date(), await getTimezone(c.env));
  const { from, to } = range(c, today);
  const db = database(c.env);
  const rows = await db.invoices.find({ date: { $gte: from, $lte: to }, ...searchFilter(c.req.query('q')) }, { sort: { date: -1, _id: -1 } });
  const live = rows.filter((r) => !r.voided_at);
  const staff = new Map<string, StaffSales>();
  let servicesPaise = 0, productsPaise = 0, otherPaise = 0;
  for (const inv of live) {
    for (const l of inv.lines) {
      if (l.kind === 'service') servicesPaise += l.amount_paise;
      else if (isProduct(l.kind)) productsPaise += l.amount_paise;
      else otherPaise += l.amount_paise;
      // Products used are not a sale, so they don't count toward anyone's figures.
      if (l.kind === 'product' || (l.kind !== 'service' && l.employee_id === null)) continue;
      const key = l.employee_id === null ? 'none' : String(l.employee_id);
      const s = staff.get(key) ?? { id: l.employee_id, name: l.employee_name ?? 'Not given', services: 0, amountPaise: 0 };
      if (l.kind === 'service') s.services += l.quantity;
      s.amountPaise += l.amount_paise;
      staff.set(key, s);
    }
  }
  const list: InvoiceList = {
    invoices: rows.slice(0, LIST_LIMIT).map(summary), from, to, today,
    totals: { count: live.length, totalPaise: live.reduce((n, r) => n + r.total_paise, 0), servicesPaise, productsPaise, otherPaise, cancelled: rows.length - live.length },
    byStaff: [...staff.values()].sort((a, b) => b.amountPaise - a.amountPaise),
  };
  c.header('Cache-Control', 'no-store');
  return c.json(list);
});

/** One row per line, so a spreadsheet can total sales by employee, service or day. */
invoices.get('/invoices.csv', async (c) => {
  const me = c.get('user');
  const today = dateInTimezone(new Date(), await getTimezone(c.env));
  const { from, to } = range(c, today);
  const db = database(c.env);
  const rows = await db.invoices.find({ date: { $gte: from, $lte: to } }, { sort: { date: 1, _id: 1 } });
  const lines = [
    ['Invoice', 'Date', 'Branch', 'Customer', 'Phone', 'Type', 'Item', 'Category', 'Employee', 'Quantity', 'Rate (₹)', 'Amount (₹)', 'Invoice subtotal (₹)', 'Discount (₹)', 'GST (₹)', 'Invoice total (₹)', 'Payment', 'Cancelled'].join(','),
    ...rows.flatMap((r) => r.lines.map((l, i) => [
      r.number, r.date, r.site_name ?? '', r.customer_name, r.customer_phone, KIND[l.kind]?.label ?? l.kind, l.name, l.category,
      l.employee_name ?? '', l.quantity, (l.price_paise / 100).toFixed(2), (l.amount_paise / 100).toFixed(2),
      ...(i === 0 ? [(r.subtotal_paise / 100).toFixed(2), (r.discount_paise / 100).toFixed(2), (r.tax_paise / 100).toFixed(2), (r.total_paise / 100).toFixed(2)] : ['', '', '', '']),
      PAYMENT_LABEL[r.payment], r.voided_at ? `yes: ${r.void_reason ?? ''}` : '',
    ].map(csvCell).join(','))),
  ];
  if (c.env.MONGODB_DB !== DEMO_DATABASE) {
    await audit(db, me, { action: 'invoice.export', entity: 'export', summary: `Exported ${rows.length} invoices, ${from} to ${to}`, after: { from, to, invoices: rows.length } });
  }
  return new Response('﻿' + lines.join('\r\n') + '\r\n', {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="invoices-${from}-to-${to}.csv"`, 'Cache-Control': 'no-store' },
  });
});

invoices.get('/invoices/:id', async (c) => {
  const row = await database(c.env).invoices.findOne({ _id: idParam(c.req.param('id')) });
  if (!row) throw new HTTPException(404, { message: 'Invoice not found' });
  c.header('Cache-Control', 'no-store');
  return c.json({ invoice: presentInvoice(row), profile: row.profile ?? await getProfile(c.env) });
});

invoices.post('/invoices', async (c) => {
  const me = c.get('user');
  const b = await jsonBody<{
    date: unknown; siteId: unknown; customerName: unknown; customerPhone: unknown; lines: unknown; discountPaise: unknown; expectedTaxPercent?: unknown; payment: unknown; notes: unknown;
  }>(c);
  const db = database(c.env);
  const today = dateInTimezone(new Date(), await getTimezone(c.env));
  const date = b.date === undefined || b.date === '' ? today : String(b.date);
  if (!isValidDate(date)) bad('Choose the date of the visit');
  if (date > today) bad('An invoice can’t be dated in the future');

  const customerName = text(b.customerName, 'Customer name', { max: 80 });
  const rawPhone = text(b.customerPhone ?? '', 'Phone number', { min: 0, max: 20 });
  const customerPhone = rawPhone ? mobileNumber(rawPhone) : '';
  if (customerPhone === null) bad('Enter a 10-digit mobile number, or leave the phone empty');

  // Products used alone are not a sale: a bill needs a service, a product sold, a package or another charge.
  if (!Array.isArray(b.lines) || !b.lines.some((l) => { const k = (l as { kind?: unknown })?.kind; return typeof k === 'string' && k !== 'product'; })) bad('Add at least one service, product sold or other item');
  if (b.lines.length > MAX_LINES) bad(`An invoice can have up to ${MAX_LINES} lines`);
  const employeeIds = (b.lines as { employeeId?: unknown }[]).map((l) => (l?.employeeId === null || l?.employeeId === undefined || l?.employeeId === '' ? null : positiveId(l.employeeId)));
  const people = await byId(db.users, employeeIds);
  const lines = (b.lines as Record<string, unknown>[]).map((l, i) => {
    const kind = l?.kind as LineKind;
    if (!LINE_KINDS.includes(kind)) bad('Each line is a service, a product sold or used, a package or another charge');
    const name = text(l.name, KIND[kind].label, { max: 120 });
    const quantity = Number(l.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) bad(`Check the quantity of ${name}`);
    const price = Number(l.pricePaise);
    if (!Number.isSafeInteger(price) || price < 0 || price > MAX_LINE_PAISE) bad(`Check the price of ${name}`);
    const rawEmployee = l.employeeId;
    const employeeId = employeeIds[i];
    if (rawEmployee !== null && rawEmployee !== undefined && rawEmployee !== '' && (employeeId === null || !people.has(employeeId))) bad(`Choose who did ${name} from the list`);
    if (kind === 'service' && employeeId === null) bad(`Choose who did ${name}`);
    return {
      kind, name, category: text(l.category ?? '', 'Category', { min: 0, max: 80 }),
      employee_id: employeeId, employee_name: employeeId === null ? null : people.get(employeeId)!.name,
      quantity, price_paise: price, amount_paise: Math.round(quantity * price),
    };
  });

  const discount = Number(b.discountPaise ?? 0);
  if (!Number.isSafeInteger(discount) || discount < 0) bad('Enter the discount in rupees');
  const payment = String(b.payment ?? 'cash') as PaymentMethod;
  if (!PAYMENT_METHODS.includes(payment)) bad('Choose how the customer paid');
  const notes = text(b.notes ?? '', 'Note', { min: 0, max: 300 });
  const profile = await getProfile(c.env);
  if (b.expectedTaxPercent !== undefined && b.expectedTaxPercent !== profile.taxPercent) {
    throw new HTTPException(409, { message: 'The GST rate changed. Review the updated total before saving again.' });
  }
  const totals = totalsOf(lines.map((l) => ({ quantity: l.quantity, pricePaise: l.price_paise })), discount, profile.taxPercent);
  if (discount > totals.subtotalPaise) bad('The discount is more than the bill');

  let siteId: number | null = b.siteId === null || b.siteId === undefined || b.siteId === '' ? null : positiveId(b.siteId);
  if (b.siteId !== null && b.siteId !== undefined && b.siteId !== '' && siteId === null) bad('Choose a branch from the list');
  const sites = await db.sites.find({}, { projection: { name: 1 } });
  if (siteId === null && sites.length === 1) siteId = sites[0].id;
  const site = siteId === null ? null : sites.find((s) => s.id === siteId);
  if (siteId !== null && !site) bad('Choose a branch from the list');

  // Numbered one after another within each financial year (April to March), as GST invoices are.
  const number = invoiceNumber(date, await db.nextId(`invoice:${financialYear(date)}`));
  const doc = {
    _id: AUTO, number, date, site_id: siteId, site_name: site?.name ?? null, customer_name: customerName, customer_phone: customerPhone,
    profile, lines, subtotal_paise: totals.subtotalPaise, discount_paise: totals.discountPaise, tax_percent: profile.taxPercent,
    tax_paise: totals.taxPaise, total_paise: totals.totalPaise, payment, notes,
    created_by: me.id, created_by_name: me.name, created_at: nowSeconds(), voided_at: null, voided_by_name: null, void_reason: null,
  } satisfies Omit<InvoiceDoc, '_id' | 'id'> & { _id: typeof AUTO };
  const [{ insertedId }] = await db.batch([
    db.invoices.insertOne(doc),
    audit(db, me, { action: 'invoice.create', entity: 'invoice', summary: `${me.name} made invoice ${number} for ${customerName}, ₹${(totals.totalPaise / 100).toLocaleString('en-IN')}`, after: { number, customer: customerName, total: totals.totalPaise } }),
  ]);
  return c.json({ id: insertedId, number }, 201);
});

/** Cancels an invoice that was a mistake. It stays on record, marked cancelled, and leaves the totals. */
invoices.post('/invoices/:id/void', async (c) => {
  const me = c.get('user');
  const id = idParam(c.req.param('id'));
  const reason = text((await jsonBody<{ reason: unknown }>(c)).reason, 'Reason', { min: 3, max: 300 });
  const db = database(c.env);
  const row = await db.invoices.findOne({ _id: id });
  if (!row) throw new HTTPException(404, { message: 'Invoice not found' });
  if (row.voided_at) bad('This invoice is already cancelled');
  await db.batch([
    db.invoices.updateOne({ _id: id, voided_at: null }, { $set: { voided_at: nowSeconds(), voided_by_name: me.name, void_reason: reason } }).require(),
    audit(db, me, { action: 'invoice.void', entity: 'invoice', entityId: id, summary: `${me.name} cancelled invoice ${row.number}`, reason }),
  ]);
  return c.json({ ok: true });
});
