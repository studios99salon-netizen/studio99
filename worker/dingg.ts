// Brings the salon's history over from Dingg: its past invoices and its clients, read from Dingg's own exported
// reports (src/dingg.ts reads them in the browser). The owner runs it from Invoices → Import from Dingg.
//
// Importing twice is safe: a bill whose Dingg number is already here is skipped, and a client already here (by mobile
// number, else by Dingg's client code) only gains what was missing. Bills keep Dingg's numbers (V/2026-27/0022), so
// Studio99's own series (S99/…) is untouched. Each batch is one transaction with one audit entry, and the change
// journal records every bill, so History & control can show or undo an import like any other change.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { IMPORT_BATCH, type DinggCustomer, type DinggInvoice } from '../src/dingg';
import { LINE_KINDS, MAX_LINES, MAX_PAYMENTS, PAYMENT_METHODS, mobileNumber, type LineKind, type PaymentMethod } from '../src/invoices';
import { requireCap } from './access';
import { audit } from './audit';
import { requireAuth } from './auth';
import { database, nowSeconds, type CustomerDoc, type InvoiceDoc, type InvoiceLineDoc, type InvoicePaymentDoc } from './db';
import { isValidDate } from './geo';
import { getProfile } from './invoices';
import { AUTO } from './mongo';
import { jsonBody } from './protect';
import type { AppEnv } from './types';

export const dingg = new Hono<AppEnv>();
dingg.use('/import/dingg', requireAuth, requireCap('invoices.manage'));
dingg.use('/import/dingg/*', requireAuth, requireCap('invoices.manage'));

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, label: string, { min = -10_000_000_00, max = 10_000_000_00 } = {}) => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) bad(`Check ${label}`);
  return v;
};
const rate = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v * 100) / 100 : 0);

/** Noon in India on the bill's date, as Dingg's exports carry no time. */
const noonOf = (date: string) => Math.floor(Date.parse(`${date}T12:00:00+05:30`) / 1000);

/** How far back and how many have come over so far. */
dingg.get('/import/dingg', async (c) => {
  const db = database(c.env);
  const [invoices, customers, first, last] = await Promise.all([
    db.invoices.count({ source: 'dingg' }),
    db.customers.count({ source: 'dingg' }),
    db.invoices.find({ source: 'dingg' }, { sort: { date: 1 }, limit: 1, projection: { date: 1 } }),
    db.invoices.find({ source: 'dingg' }, { sort: { date: -1 }, limit: 1, projection: { date: 1 } }),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({ invoices, customers, from: first[0]?.date ?? null, to: last[0]?.date ?? null });
});

dingg.post('/import/dingg/invoices', async (c) => {
  const me = c.get('user');
  const body = await jsonBody<{ invoices: unknown }>(c);
  if (!Array.isArray(body.invoices) || body.invoices.length === 0 || body.invoices.length > IMPORT_BATCH.invoices) {
    bad(`Send between 1 and ${IMPORT_BATCH.invoices} invoices at a time`);
  }
  const db = database(c.env);
  const incoming = (body.invoices as Partial<DinggInvoice>[]).map((x) => ({ number: str(x?.number, 40), x }));
  for (const { number } of incoming) if (!/^[A-Za-z0-9][A-Za-z0-9/_-]{0,39}$/.test(number)) bad(`Unexpected invoice number “${number}”`);

  const numbers = incoming.map((i) => i.number);
  const [existing, staff, sites, profile] = await Promise.all([
    db.invoices.find({ number: { $in: numbers } }, { projection: { number: 1 } }),
    db.users.find({}, { projection: { name: 1 } }),
    db.sites.find({}, { projection: { name: 1 } }),
    getProfile(c.env),
  ]);
  const have = new Set(existing.map((e) => e.number));
  // Staff are matched by name, the only thing Dingg's reports carry; a name with no match is kept as text.
  const byName = new Map<string, { id: number; name: string }>();
  for (const u of staff) {
    const key = u.name.trim().toLowerCase();
    if (!byName.has(key)) byName.set(key, { id: u._id, name: u.name });
  }
  const siteFor = (location: string) => {
    if (sites.length === 1) return sites[0];
    const l = location.toLowerCase();
    return sites.find((s) => l.includes(s.name.toLowerCase()) || s.name.toLowerCase().includes(l)) ?? null;
  };

  const seen = new Set<string>();
  const docs: Omit<InvoiceDoc, '_id' | 'id'>[] = [];
  const today = new Date().toISOString().slice(0, 10);
  for (const { number, x } of incoming) {
    if (have.has(number) || seen.has(number)) continue;
    seen.add(number);
    const date = str(x.date, 10);
    if (!isValidDate(date) || date > today) bad(`${number}: check the date`);
    if (!Array.isArray(x.lines) || x.lines.length === 0 || x.lines.length > MAX_LINES) bad(`${number}: a bill needs 1 to ${MAX_LINES} lines`);

    const lines: InvoiceLineDoc[] = x.lines.map((l) => {
      const kind = (LINE_KINDS as readonly string[]).includes(l?.kind) ? (l.kind as LineKind) : 'other';
      const who = byName.get(str(l.employeeName, 80).toLowerCase());
      const named = str(l.employeeName, 80);
      return {
        kind, name: str(l.name, 120) || 'Item', category: str(l.category, 80),
        employee_id: who?.id ?? null, employee_name: who?.name ?? (named || null),
        quantity: int(l.quantity, `${number}: quantity`, { min: 1, max: 1000 }),
        price_paise: int(l.pricePaise, `${number}: price`), amount_paise: int(l.amountPaise, `${number}: amount`),
        discount_paise: int(l.discountPaise, `${number}: discount`), discount_percent: 0,
      };
    });
    const extra = (name: string, paise: unknown) => {
      const p = int(paise ?? 0, `${number}: ${name.toLowerCase()}`);
      if (p) lines.push({ kind: 'other', name, category: '', employee_id: null, employee_name: null, quantity: 1, price_paise: p, amount_paise: p, discount_paise: 0, discount_percent: 0 });
    };
    extra('Tip', x.tipPaise); extra('Fee', x.feePaise); extra('Round off', x.roundOffPaise);

    // GST per rate and whether it was in the price, as Dingg charged it.
    const taxes = new Map<string, { percent: number; included: boolean; taxable_paise: number; tax_paise: number }>();
    for (const l of x.lines) {
      const tax = int(l.taxPaise, `${number}: GST`, { min: 0 });
      if (!tax) continue;
      const percent = rate(l.taxPercent), included = l.taxIncluded === true;
      const key = `${percent}${included ? 'i' : 'a'}`;
      const t = taxes.get(key) ?? { percent, included, taxable_paise: 0, tax_paise: 0 };
      t.taxable_paise += int(l.taxablePaise, `${number}: taxable amount`, { min: 0 });
      t.tax_paise += tax;
      taxes.set(key, t);
    }

    const at = noonOf(date);
    const payments: InvoicePaymentDoc[] = (Array.isArray(x.payments) ? x.payments : []).slice(0, MAX_PAYMENTS).map((p) => ({
      method: (PAYMENT_METHODS as readonly string[]).includes(p?.method) ? (p.method as PaymentMethod) : 'other',
      amount_paise: int(p.amountPaise, `${number}: payment`, { min: 1 }), at, by_name: 'Dingg',
      ...(str(p.label, 30) && p.method === 'other' ? { note: str(p.label, 30) } : {}),
    }));
    const paid = payments.reduce((n, p) => n + p.amount_paise, 0);
    const main = payments.reduce<InvoicePaymentDoc | null>((b, p) => (!b || p.amount_paise > b.amount_paise ? p : b), null);
    const site = siteFor(str(x.location, 120));
    const total = int(x.totalPaise, `${number}: total`, { min: 0 });
    const taxPaise = [...taxes.values()].reduce((n, t) => n + t.tax_paise, 0);
    const cancelled = x.cancelled === true;
    docs.push({
      number, date, site_id: site?._id ?? null, site_name: site?.name ?? (str(x.location, 120) || null), profile,
      customer_name: str(x.customerName, 80) || 'Customer', customer_phone: mobileNumber(str(x.customerPhone, 20)) ?? '',
      lines, subtotal_paise: int(x.subtotalPaise, `${number}: subtotal`, { min: 0 }), discount_paise: int(x.discountPaise, `${number}: discount`, { min: 0 }),
      bill_discount_paise: 0, bill_discount_percent: 0,
      tax_percent: taxes.size === 1 ? [...taxes.values()][0].percent : 0, tax_paise: taxPaise, total_paise: total, taxes: [...taxes.values()],
      payment: main?.method ?? null, payments, paid_paise: paid, notes: str(x.notes, 300),
      created_by: me.id, created_by_name: 'Dingg', created_at: at,
      voided_at: cancelled ? at : null, voided_by_name: cancelled ? 'Dingg' : null, void_reason: cancelled ? 'Cancelled in Dingg' : null,
      source: 'dingg', dingg_status: str(x.status, 30), customer_code: str(x.customerCode, 40), imported_at: nowSeconds(), imported_by_name: me.name,
    });
  }

  if (docs.length) {
    const days = docs.map((d) => d.date).sort();
    await db.batch([
      db.invoices.insertMany(docs.map((d) => ({ _id: AUTO, ...d }))),
      audit(db, me, {
        action: 'invoice.import', entity: 'import',
        summary: `${me.name} imported ${docs.length} invoices from Dingg, ${days[0]} to ${days[days.length - 1]}`,
        after: { source: 'dingg', invoices: docs.length, from: days[0], to: days[days.length - 1], first: docs[0].number, last: docs[docs.length - 1].number },
      }),
    ]);
  }
  return c.json({ added: docs.length, skipped: incoming.length - docs.length });
});

dingg.post('/import/dingg/customers', async (c) => {
  const me = c.get('user');
  const body = await jsonBody<{ customers: unknown }>(c);
  if (!Array.isArray(body.customers) || body.customers.length === 0 || body.customers.length > IMPORT_BATCH.customers) {
    bad(`Send between 1 and ${IMPORT_BATCH.customers} customers at a time`);
  }
  const incoming = (body.customers as Partial<DinggCustomer>[]).map((x) => ({
    phone: mobileNumber(str(x?.phone, 20)) ?? '', name: str(x?.name, 80), code: str(x?.code, 40),
    gender: (['female', 'male', 'other'] as const).find((g) => g === x?.gender) ?? null,
    firstVisit: isValidDate(str(x?.firstVisit, 10)) ? str(x?.firstVisit, 10) : null, member: x?.member === true,
  })).filter((x) => x.name && (x.phone || x.code));

  const db = database(c.env);
  const phones = incoming.map((x) => x.phone).filter(Boolean);
  const codes = incoming.map((x) => x.code).filter(Boolean);
  const existing = await db.customers.find({ $or: [{ phone: { $in: phones } }, { dingg_code: { $in: codes } }] });
  const byPhone = new Map(existing.filter((e) => e.phone).map((e) => [e.phone, e]));
  const byCode = new Map(existing.filter((e) => e.dingg_code).map((e) => [e.dingg_code!, e]));

  const now = nowSeconds();
  const fresh: Omit<CustomerDoc, '_id' | 'id'>[] = [];
  const updates = [];
  const taken = new Set<string>();
  for (const x of incoming) {
    const key = x.phone ? `p:${x.phone}` : `c:${x.code}`;
    if (taken.has(key)) continue;
    taken.add(key);
    const known = (x.phone && byPhone.get(x.phone)) || (x.code && byCode.get(x.code)) || null;
    if (!known) {
      fresh.push({
        name: x.name, phone: x.phone, gender: x.gender, dingg_code: x.code || null, first_visit: x.firstVisit, member: x.member,
        source: 'dingg', created_at: now, updated_at: now,
      });
      continue;
    }
    // Only fill in what Studio99 doesn't know yet; a name or number changed here is left alone.
    const set: Partial<CustomerDoc> = {};
    if (!known.gender && x.gender) set.gender = x.gender;
    if (!known.dingg_code && x.code) set.dingg_code = x.code;
    if (x.firstVisit && (!known.first_visit || x.firstVisit < known.first_visit)) set.first_visit = x.firstVisit;
    if (x.member && !known.member) set.member = true;
    if (Object.keys(set).length) updates.push(db.customers.updateOne({ _id: known._id }, { $set: { ...set, updated_at: now } }));
  }

  if (fresh.length || updates.length) {
    await db.batch([
      ...(fresh.length ? [db.customers.insertMany(fresh.map((d) => ({ _id: AUTO, ...d })))] : []),
      ...updates,
      audit(db, me, {
        action: 'customer.import', entity: 'import',
        summary: `${me.name} imported ${fresh.length} customers from Dingg${updates.length ? ` and updated ${updates.length}` : ''}`,
        after: { source: 'dingg', added: fresh.length, updated: updates.length },
      }),
    ]);
  }
  return c.json({ added: fresh.length, updated: updates.length, skipped: incoming.length - fresh.length - updates.length });
});
