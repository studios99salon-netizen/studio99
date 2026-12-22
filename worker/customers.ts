// The salon's clients: everyone brought over from Dingg, and everyone billed here with a mobile number. The list shows
// what Dingg's Clients screen does (name, mobile, last visit, amount spent), worked out from their invoices.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ClientList, ClientShow } from '../src/clients';
import { CLIENT_PAGE_SIZES, CLIENT_SHOWS } from '../src/clients';
import { requireCap } from './access';
import { requireAuth } from './auth';
import { database } from './db';
import type { AppEnv } from './types';

export const customers = new Hono<AppEnv>();
customers.use('/customers', requireAuth, requireCap('invoices.manage'));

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
  const phones = rows.map((r) => r.phone).filter(Boolean);
  const spent = phones.length ? await db.invoices.find({ customer_phone: { $in: phones }, voided_at: null }, { projection: { customer_phone: 1, date: 1, total_paise: 1 } }) : [];
  const byPhone = new Map<string, { visits: number; amount: number; last: string }>();
  for (const i of spent) {
    const s = byPhone.get(i.customer_phone) ?? { visits: 0, amount: 0, last: '' };
    s.visits++; s.amount += i.total_paise;
    if (i.date > s.last) s.last = i.date;
    byPhone.set(i.customer_phone, s);
  }
  const list: ClientList = {
    clients: rows.map((r) => {
      const s = r.phone ? byPhone.get(r.phone) : undefined;
      return { id: r._id, name: r.name, phone: r.phone, code: r.dingg_code, gender: r.gender, member: r.member, lastVisit: s?.last || null, visits: s?.visits ?? 0, amountPaise: s?.amount ?? 0 };
    }),
    matching, page, size, counts: { all, female, male, member },
  };
  c.header('Cache-Control', 'no-store');
  return c.json(list);
});
