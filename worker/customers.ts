// The salon's clients: everyone brought over from Dingg, and everyone billed here with a mobile number. The list shows
// what Dingg's Clients screen does (name, mobile, last visit, amount spent), worked out from their invoices.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ClientList, ClientRecord, ClientShow } from '../src/clients';
import { CLIENT_PAGE_SIZES, CLIENT_SHOWS } from '../src/clients';
import { requireCap } from './access';
import { idParam } from './attendance';
import { requireAuth } from './auth';
import { database, type CustomerDoc } from './db';
import { paidOf, presentInvoice } from './invoices';
import type { AppEnv } from './types';

export const customers = new Hono<AppEnv>();
for (const path of ['/customers', '/customers/*']) customers.use(path, requireAuth, requireCap('invoices.manage'));

/** The most bills one client's record lists; its totals still cover all of them. */
const VISIT_LIMIT = 200;
/** A client's bills: those under their mobile number or, without a usable one, under their Dingg code. */
const billsOf = (c: CustomerDoc): Record<string, unknown> | null =>
  (c.phone ? { customer_phone: c.phone } : c.dingg_code ? { customer_phone: '', customer_code: c.dingg_code } : null);

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SHOW: Record<ClientShow, Record<string, unknown>> = { all: {}, female: { gender: 'female' }, male: { gender: 'male' }, member: { member: true } };

customers.get('/customers', async (c) => {
  const show = (c.req.query('show') || 'all') as ClientShow;
  if (!CLIENT_SHOWS.includes(show)) throw new HTTPException(400, { message: 'Choose which clients to show' });
  const size = Number(c.req.query('size') || CLIENT_PAGE_SIZES[0]);
  if (!(CLIENT_PAGE_SIZES as readonly number[]).includes(size)) throw new HTTPException(400, { message: 'Choose how many clients to show' });
  const page = Number(c.req.query('page') || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10_000) throw new HTTPException(400, { message: 'Choose a page' });

  const q = (c.req.query('q') ?? '').trim().slice(0, 60);
  const digits = q.replace(/\D/g, '');
  const re = { $regex: escapeRegex(q), $options: 'i' };
  const filter = {
    ...SHOW[show],
    ...(q ? { $or: [{ name: re }, { dingg_code: re }, ...(digits.length >= 3 ? [{ phone: { $regex: digits.length > 10 ? digits.slice(-10) : digits } }] : [])] } : {}),
  };
  const db = database(c.env);
  const [rows, matching, all, female, male, member] = await Promise.all([
    db.customers.find(filter, { sort: { _id: -1 }, skip: (page - 1) * size, limit: size }),
    db.customers.count(filter), db.customers.count({}), db.customers.count(SHOW.female), db.customers.count(SHOW.male), db.customers.count(SHOW.member),
  ]);
  // Spending is added up only for the clients on this page.
  const bills = rows.map(billsOf).filter((b) => b !== null);
  const spent = bills.length ? await db.invoices.find({ $or: bills, voided_at: null }, { projection: { customer_phone: 1, customer_code: 1, date: 1, total_paise: 1 } }) : [];
  const byClient = new Map<string, { visits: number; amount: number; last: string }>();
  for (const i of spent) {
    const key = i.customer_phone || `code:${String(i.customer_code)}`;
    const s = byClient.get(key) ?? { visits: 0, amount: 0, last: '' };
    s.visits++; s.amount += i.total_paise;
    if (i.date > s.last) s.last = i.date;
    byClient.set(key, s);
  }
  const list: ClientList = {
    clients: rows.map((r) => {
      const s = byClient.get(r.phone || `code:${r.dingg_code}`);
      return { id: r._id, name: r.name, phone: r.phone, code: r.dingg_code, gender: r.gender, member: r.member, lastVisit: s?.last || null, visits: s?.visits ?? 0, amountPaise: s?.amount ?? 0 };
    }),
    matching, page, size, counts: { all, female, male, member },
  };
  c.header('Cache-Control', 'no-store');
  return c.json(list);
});

/** One client's whole record: every visit, what was done and by whom, what they paid and what they still owe. */
customers.get('/customers/:id', async (c) => {
  const db = database(c.env);
  const r = await db.customers.findOne({ _id: idParam(c.req.param('id')) });
  if (!r) throw new HTTPException(404, { message: 'Client not found' });
  const bills = billsOf(r);
  const rows = bills ? await db.invoices.find(bills, { sort: { date: -1, _id: -1 } }) : [];
  const live = rows.filter((i) => !i.voided_at);
  const record: ClientRecord = {
    client: {
      id: r._id, name: r.name, phone: r.phone, code: r.dingg_code, gender: r.gender, member: r.member,
      firstVisit: [r.first_visit, live.at(-1)?.date].filter((d) => !!d).sort()[0] ?? null, lastVisit: live[0]?.date ?? null, visits: live.length,
      amountPaise: live.reduce((n, i) => n + i.total_paise, 0),
      paidPaise: live.reduce((n, i) => n + Math.min(paidOf(i), i.total_paise), 0),
      duePaise: live.reduce((n, i) => n + Math.max(0, i.total_paise - paidOf(i)), 0),
    },
    visits: rows.slice(0, VISIT_LIMIT).map((d) => {
      const i = presentInvoice(d);
      return {
        id: i.id, number: i.number, date: i.date, status: i.status, voided: i.voided !== null,
        lines: i.lines.map((l) => ({ kind: l.kind, name: l.name, quantity: l.quantity, staff: l.employeeName, amountPaise: l.amountPaise })),
        totalPaise: i.totalPaise, paidPaise: i.paidPaise, duePaise: i.voided ? 0 : i.duePaise,
        payments: i.payments.map((p) => ({ method: p.method, amountPaise: p.amountPaise, ...(p.note ? { note: p.note } : {}) })),
      };
    }),
    bills: rows.length,
  };
  c.header('Cache-Control', 'no-store');
  return c.json(record);
});
