import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_SERVICES, defaultServices, financialYear, invoiceNumber, mobileNumber, readPriceList, serviceRows, totalsOf, type Invoice, type InvoiceList, type Service } from '../src/invoices';
import { hashPassword } from '../worker/crypto';
import { app } from '../worker/index';
import { forgetPolicy } from '../worker/settings';
import { addManager, db, insertSite, insertUser, resetDb } from './db';

const call = (path: string, init: RequestInit = {}, token?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  headers.set('CF-Connecting-IP', `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`);
  return app.request(path, { ...init, headers }, env);
};
const send = (method: string, path: string, body: unknown, token: string) => call(path, { method, body: JSON.stringify(body) }, token);

const ids: Record<string, number> = {};
const tokens: Record<string, string> = {};
let salon = 0;

const visit = (over: Record<string, unknown> = {}) => ({
  date: '2026-12-10', customerName: 'Meera Rao', customerPhone: '+91 98450 12345', payment: 'upi', discountPaise: 10_000,
  lines: [
    { kind: 'service', name: 'Hair Cut-Female', category: 'Classic Hair Cut', employeeId: ids.asha, quantity: 1, pricePaise: 49_900 },
    { kind: 'service', name: 'Streaks (Per Streak)-Female', category: 'Colour & Texture', employeeId: ids.ravi, quantity: 3, pricePaise: 39_900 },
    { kind: 'product', name: 'L’Oreal Majirel 6.0', employeeId: null, quantity: 1, pricePaise: 0 },
  ],
  ...over,
});

beforeEach(async () => {
  await resetDb();
  forgetPolicy();
  const { hash, salt } = await hashPassword('password-1');
  salon = await insertSite('Chikkajala', 13.17, 77.63);
  for (const [name, role] of [['owner', 'admin'], ['manager', 'staff'], ['asha', 'staff'], ['ravi', 'staff']] as const) {
    ids[name] = await insertUser({ email: `${name}@studio99.test`, hash, salt, role, siteId: salon, name: name[0].toUpperCase() + name.slice(1) });
  }
  await addManager(ids.manager, salon);
  for (const name of Object.keys(ids)) {
    const res = await send('POST', '/api/auth/login', { email: `${name}@studio99.test`, password: 'password-1' }, '');
    tokens[name] = ((await res.json()) as { token: string }).token;
  }
});

describe('invoice arithmetic', () => {
  it('takes the discount off before GST and numbers invoices by financial year', () => {
    expect(totalsOf([{ quantity: 1, pricePaise: 100_000 }, { quantity: 2, pricePaise: 25_000 }], 50_000, 18)).toEqual({ subtotalPaise: 150_000, discountPaise: 50_000, taxPaise: 18_000, totalPaise: 118_000 });
    expect(totalsOf([{ quantity: 1, pricePaise: 10_000 }], 99_999, 0).totalPaise).toBe(0);
    expect(financialYear('2026-12-10')).toBe('26-27');
    expect(financialYear('2027-03-31')).toBe('26-27');
    expect(financialYear('2027-04-01')).toBe('27-28');
    expect(invoiceNumber('2026-12-10', 7)).toBe('S99/26-27/0007');
    expect(mobileNumber('+91 98450-12345')).toBe('9845012345');
    expect(mobileNumber('12345')).toBeNull();
  });

  it('reads the owner’s service sheet', () => {
    const { services, skipped } = readPriceList([{ name: 'Sheet1', rows: [
      ['Category Name', 'Service Name', 'Service Price', 'Service Time'],
      ['Classic Hair Cut', 'Hair Cut', '299', '30'],
      ['Texture', 'Rebonding-', '1,999', '180'],
      ['Texture', 'Broken row', 'ask', ''],
      ['', '', '', ''],
    ] }]);
    expect(services).toEqual([
      { category: 'Classic Hair Cut', name: 'Hair Cut', pricePaise: 29_900, minutes: 30 },
      { category: 'Texture', name: 'Rebonding', pricePaise: 199_900, minutes: 180 },
    ]);
    expect(skipped).toBe(1);
  });
});

describe('invoices', () => {
  it('makes an invoice with who did each service, and works the bill out on the server', async () => {
    const res = await send('POST', '/api/admin/invoices', { ...visit(), lines: visit().lines.map((l) => ({ ...l, amountPaise: 1 })) }, tokens.owner);
    expect(res.status).toBe(201);
    const { id, number } = (await res.json()) as { id: number; number: string };
    expect(number).toMatch(/^S99\/26-27\/\d{4}$/);

    const { invoice, profile } = (await (await call(`/api/admin/invoices/${id}`, {}, tokens.owner)).json()) as { invoice: Invoice; profile: { name: string } };
    expect(profile.name).toBe('Studio99 Unisex Salon');
    expect(invoice).toMatchObject({
      number, date: '2026-12-10', branch: 'Chikkajala', customerName: 'Meera Rao', customerPhone: '9845012345', payment: 'upi',
      subtotalPaise: 169_600, discountPaise: 10_000, taxPaise: 0, totalPaise: 159_600, createdBy: 'Owner', voided: null,
    });
    expect(invoice.lines.map((l) => [l.name, l.employeeName, l.amountPaise])).toEqual([
      ['Hair Cut-Female', 'Asha', 49_900], ['Streaks (Per Streak)-Female', 'Ravi', 119_700], ['L’Oreal Majirel 6.0', null, 0],
    ]);
  });

  it('numbers invoices one after another', async () => {
    const a = (await (await send('POST', '/api/admin/invoices', visit(), tokens.owner)).json()) as { number: string };
    const b = (await (await send('POST', '/api/admin/invoices', visit(), tokens.owner)).json()) as { number: string };
    expect(Number(b.number.slice(-4))).toBe(Number(a.number.slice(-4)) + 1);
  });

  it('refuses an invoice that is incomplete or wrong', async () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ customerName: '' }, /Customer name is required/],
      [{ customerPhone: '12345' }, /10-digit mobile/],
      [{ lines: [{ kind: 'product', name: 'Majirel 6.0', employeeId: null, quantity: 1, pricePaise: 0 }] }, /at least one service, product sold or other item/],
      [{ lines: [{ kind: 'gift', name: 'Voucher', employeeId: null, quantity: 1, pricePaise: 50_000 }] }, /Each line is a service/],
      [{ lines: [{ kind: 'service', name: 'Hair Cut', employeeId: null, quantity: 1, pricePaise: 29_900 }] }, /Choose who did Hair Cut/],
      [{ lines: [{ kind: 'service', name: 'Hair Cut', employeeId: 999_999, quantity: 1, pricePaise: 29_900 }] }, /from the list/],
      [{ discountPaise: 10_000_000 }, /more than the bill/],
      [{ date: '2999-01-01' }, /future/],
      [{ payment: 'bitcoin' }, /how the customer paid/],
    ];
    for (const [over, error] of cases) {
      const res = await send('POST', '/api/admin/invoices', visit(over), tokens.owner);
      expect(res.status, JSON.stringify(over)).toBe(400);
      expect(((await res.json()) as { error: string }).error).toMatch(error);
    }
  });

  it('is for the owner only', async () => {
    expect((await send('POST', '/api/admin/invoices', visit(), tokens.manager)).status).toBe(403);
    expect((await send('POST', '/api/admin/invoices', visit(), tokens.asha)).status).toBe(403);
    expect((await call('/api/admin/invoices', {}, tokens.manager)).status).toBe(403);
    expect((await call('/api/admin/invoices')).status).toBe(401);
  });

  it('lists the range with sales per employee, and leaves cancelled invoices out of the totals', async () => {
    await send('POST', '/api/admin/invoices', visit(), tokens.owner);
    const second = (await (await send('POST', '/api/admin/invoices', visit({ customerName: 'Kiran', customerPhone: '', discountPaise: 0, lines: [
      { kind: 'service', name: 'Beard Trim / Design', employeeId: ids.ravi, quantity: 1, pricePaise: 24_900 },
      { kind: 'retail', name: 'Beard oil', employeeId: ids.ravi, quantity: 1, pricePaise: 35_000 },
      { kind: 'package', name: 'Grooming pack, 5 visits', employeeId: ids.asha, quantity: 1, pricePaise: 150_000 },
      { kind: 'other', name: 'Home visit', employeeId: null, quantity: 1, pricePaise: 20_000 },
    ] }), tokens.owner)).json()) as { id: number };
    const third = (await (await send('POST', '/api/admin/invoices', visit({ customerName: 'Wrong bill' }), tokens.owner)).json()) as { id: number };
    expect((await send('POST', `/api/admin/invoices/${third.id}/void`, { reason: 'Entered twice' }, tokens.owner)).status).toBe(200);
    expect((await send('POST', `/api/admin/invoices/${third.id}/void`, { reason: 'Entered twice' }, tokens.owner)).status).toBe(400);

    const list = (await (await call('/api/admin/invoices?from=2026-12-01&to=2026-12-31', {}, tokens.owner)).json()) as InvoiceList;
    expect(list.invoices).toHaveLength(3);
    expect(list.totals).toEqual({ count: 2, totalPaise: 159_600 + 229_900, servicesPaise: 169_600 + 24_900, productsPaise: 35_000, otherPaise: 170_000, cancelled: 1 });
    // Services done and things sold count for the employee; products used on the customer don't.
    expect(list.byStaff).toEqual([
      { id: ids.asha, name: 'Asha', services: 1, amountPaise: 49_900 + 150_000 },
      { id: ids.ravi, name: 'Ravi', services: 4, amountPaise: 119_700 + 24_900 + 35_000 },
    ]);
    expect(list.invoices.find((i) => i.id === second.id)?.services).toEqual(['Beard Trim / Design', 'Beard oil', 'Grooming pack, 5 visits', 'Home visit']);
    expect(list.invoices.find((i) => i.id === third.id)?.voided).toBe(true);

    const found = (await (await call('/api/admin/invoices?from=2026-12-01&to=2026-12-31&q=45012', {}, tokens.owner)).json()) as InvoiceList;
    expect(found.invoices.map((i) => i.customerName).sort()).toEqual(['Meera Rao', 'Wrong bill']);
    expect(((await (await call('/api/admin/invoices?from=2026-12-01&to=2026-12-31&q=kir', {}, tokens.owner)).json()) as InvoiceList).invoices.map((i) => i.id)).toEqual([second.id]);

    const csv = await (await call('/api/admin/invoices.csv?from=2026-12-01&to=2026-12-31', {}, tokens.owner)).text();
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(1 + 3 + 4 + 3);
    expect(csv).toContain('Product sold,Beard oil');
    expect(csv).toContain('Package or membership,"Grooming pack, 5 visits"');
    expect(csv).toContain('Product used,L’Oreal Majirel 6.0');
    expect(csv).toContain('yes: Entered twice');
  });

  it('keeps every invoice in the change journal and lets a month be frozen', async () => {
    const { id } = (await (await send('POST', '/api/admin/invoices', visit(), tokens.owner)).json()) as { id: number };
    expect(await db().change_log.count({ c: 'invoices', doc_id: id })).toBe(1);
    expect((await send('POST', '/api/admin/freezes', { collection: 'invoices', month: '2026-12', reason: 'Books closed' }, tokens.owner)).status).toBe(201);
    const res = await send('POST', `/api/admin/invoices/${id}/void`, { reason: 'Too late' }, tokens.owner);
    expect(res.status).toBe(423);
  });
});

describe('price list and invoice details', () => {
  it('starts from the salon’s built-in list and can be replaced from a spreadsheet', async () => {
    const start = (await (await call('/api/admin/services', {}, tokens.owner)).json()) as { services: Service[]; custom: boolean };
    expect(start.custom).toBe(false);
    expect(start.services.length).toBe(216);
    expect(start.services[0]).toEqual({ category: 'Classic Hair Cut', name: 'Hair Cut', pricePaise: 29_900, minutes: 30 });

    const mine = [{ category: 'Hair', name: 'Hair Cut', pricePaise: 34_900, minutes: 30 }, { category: 'Hair', name: 'Head Massage', pricePaise: 39_900, minutes: 20 }];
    const saved = (await (await send('PUT', '/api/admin/services', { services: serviceRows(mine) }, tokens.owner)).json()) as { services: Service[]; custom: boolean };
    expect(saved).toEqual({ services: mine, custom: true });
    expect((await send('PUT', '/api/admin/services', { services: serviceRows([mine[0], mine[0]]) }, tokens.owner)).status).toBe(400);
    expect((await send('PUT', '/api/admin/services', { services: [mine[0]] }, tokens.owner)).status).toBe(400);
    expect((await send('PUT', '/api/admin/services', { services: serviceRows(mine) }, tokens.manager)).status).toBe(403);

    // A list as long as allowed, with long names, still fits in one request.
    const big = Array.from({ length: MAX_SERVICES }, (_, i) => ({ category: 'Hair Spa & Treatments', name: `Advanced Hair Spa Treatment number ${i}`, pricePaise: 249_900, minutes: 90 }));
    const full = await send('PUT', '/api/admin/services', { services: serviceRows(big) }, tokens.owner);
    expect(full.status).toBe(200);
    expect(((await full.json()) as { services: Service[] }).services).toHaveLength(MAX_SERVICES);

    // The owner's whole sheet, as the dashboard sends it.
    expect((await send('PUT', '/api/admin/services', { services: serviceRows(defaultServices()) }, tokens.owner)).status).toBe(200);

    const reset = (await (await send('PUT', '/api/admin/services', { reset: true }, tokens.owner)).json()) as { custom: boolean };
    expect(reset.custom).toBe(false);
  });

  it('adds GST from the invoice details to new invoices', async () => {
    const bad = await send('PUT', '/api/admin/invoice-profile', { name: 'Studio99', gstin: 'nope' }, tokens.owner);
    expect(bad.status).toBe(400);
    const ok = await send('PUT', '/api/admin/invoice-profile', { name: 'Studio99 Unisex Salon', address: 'Chikkajala', phone: '080 1234 5678', gstin: '29abcde1234f1z5', taxPercent: 18, footer: 'See you soon' }, tokens.owner);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { profile: { gstin: string } }).profile.gstin).toBe('29ABCDE1234F1Z5');

    const stale = await send('POST', '/api/admin/invoices', visit({ expectedTaxPercent: 0 }), tokens.owner);
    expect(stale.status).toBe(409);
    expect(await db().invoices.count({})).toBe(0);

    const bill = visit({ expectedTaxPercent: 18, discountPaise: 0, lines: [visit().lines[0]] });
    const { id } = await (await send('POST', '/api/admin/invoices', bill, tokens.owner)).json() as { id: number };
    const changed = await send('PUT', '/api/admin/invoice-profile', { name: 'New salon', taxPercent: 5 }, tokens.owner);
    expect(changed.status).toBe(200);
    const reprint = await call(`/api/admin/invoices/${id}`, {}, tokens.owner);
    expect(await reprint.json()).toMatchObject({
      profile: { name: 'Studio99 Unisex Salon', address: 'Chikkajala', gstin: '29ABCDE1234F1Z5', taxPercent: 18 },
      invoice: { subtotalPaise: 49_900, taxPercent: 18, taxPaise: 8_982, totalPaise: 58_882 },
    });
  });
});
