import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_SERVICES, billOf, defaultServices, discountFrom, financialYear, gstHalves, invoiceNumber, mobileNumber, readPriceList, serviceRows, statusOf, totalsOf,
  type Invoice, type InvoiceList, type Service,
} from '../src/invoices';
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

describe('the bill, worked out as Dingg does', () => {
  const dingg = { services: { percent: 5, included: false }, products: { percent: 18, included: true } };

  it('adds 5% GST to a service, in CGST and SGST halves that add up', () => {
    // Dingg: ₹299 haircut → ₹313.95, but it prints CGST ₹7.48 + SGST ₹7.48 = ₹14.96.
    const b = billOf([{ kind: 'service', quantity: 1, pricePaise: 29_900 }], {}, dingg);
    expect(b).toMatchObject({ subtotalPaise: 29_900, netPaise: 29_900, taxPaise: 1_495, addedTaxPaise: 1_495, totalPaise: 31_395 });
    expect(b.taxes).toEqual([{ percent: 5, included: false, taxablePaise: 29_900, taxPaise: 1_495 }]);
    expect(gstHalves(1_495)).toEqual([747, 748]);
    // A five-service visit from Dingg: ₹4,295 → ₹4,509.75.
    expect(billOf([49_900, 139_900, 99_900, 79_900, 59_900].map((p) => ({ kind: 'service' as const, quantity: 1, pricePaise: p })), {}, dingg).totalPaise).toBe(450_975);
  });

  it('takes 18% GST out of a product price instead of adding it', () => {
    const b = billOf([{ kind: 'service', quantity: 1, pricePaise: 29_900 }, { kind: 'retail', quantity: 1, pricePaise: 114_000 }], {}, dingg);
    expect(b.taxes).toEqual([
      { percent: 5, included: false, taxablePaise: 29_900, taxPaise: 1_495 },
      { percent: 18, included: true, taxablePaise: 96_610, taxPaise: 17_390 },
    ]);
    expect(b.totalPaise).toBe(29_900 + 1_495 + 114_000);
  });

  it('takes line discounts, then the bill discount, before GST', () => {
    const b = billOf([
      { kind: 'service', quantity: 2, pricePaise: 50_000, discountPercent: 10 },
      { kind: 'service', quantity: 1, pricePaise: 33_333, discountPaise: 3_333 },
      { kind: 'retail', quantity: 1, pricePaise: 11_800 },
    ], { discountPercent: 10 }, dingg);
    expect(b.lines.map((l) => [l.grossPaise, l.discountPaise, l.amountPaise])).toEqual([[100_000, 10_000, 90_000], [33_333, 3_333, 30_000], [11_800, 0, 11_800]]);
    expect(b.billDiscountPaise).toBe(13_180);
    expect(b.lines.reduce((n, l) => n + l.billDiscountPaise, 0)).toBe(13_180);
    expect(b.lines.map((l) => l.netPaise)).toEqual([81_000, 27_000, 10_620]);
    expect(b).toMatchObject({ subtotalPaise: 145_133, lineDiscountPaise: 13_333, discountPaise: 26_513, netPaise: 118_620 });
    expect(b.taxes).toEqual([
      { percent: 5, included: false, taxablePaise: 108_000, taxPaise: 5_400 },
      { percent: 18, included: true, taxablePaise: 9_000, taxPaise: 1_620 },
    ]);
    expect(b.totalPaise).toBe(118_620 + 5_400);
    // A flat bill discount is shared in whole paise and never more than the bill.
    const odd = billOf([1, 1, 1].map(() => ({ kind: 'service' as const, quantity: 1, pricePaise: 100 })), { discountPaise: 100 }, dingg);
    expect(odd.lines.map((l) => l.billDiscountPaise)).toEqual([34, 33, 33]);
    expect(billOf([{ kind: 'service', quantity: 1, pricePaise: 100 }], { discountPaise: 999 }, dingg).totalPaise).toBe(0);
  });

  it('reads discounts as typed and says how much is paid', () => {
    expect(discountFrom('')).toEqual({ paise: 0, percent: 0 });
    expect(discountFrom('₹50')).toEqual({ paise: 5_000, percent: 0 });
    expect(discountFrom('12.5 %')).toEqual({ paise: 0, percent: 12.5 });
    expect(discountFrom('120%')).toBeNull();
    expect(discountFrom('lots')).toBeNull();
    expect([statusOf(100, 100, false), statusOf(100, 40, false), statusOf(100, 0, false), statusOf(100, 100, true)]).toEqual(['paid', 'part', 'due', 'cancelled']);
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
      number, date: '2026-12-10', branch: 'Chikkajala', customerName: 'Meera Rao', customerPhone: '9845012345',
      subtotalPaise: 169_600, discountPaise: 10_000, taxPaise: 0, totalPaise: 159_600, createdBy: 'Owner', voided: null,
      payments: [{ method: 'upi', amountPaise: 159_600, by: 'Owner' }], paidPaise: 159_600, duePaise: 0, status: 'paid', taxes: [],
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
    expect(list.totals).toEqual({
      count: 2, totalPaise: 159_600 + 229_900, servicesPaise: 169_600 + 24_900, productsPaise: 35_000, otherPaise: 170_000, cancelled: 1,
      collectedPaise: 159_600 + 229_900, duePaise: 0, dueCount: 0, byMethod: [{ method: 'upi', amountPaise: 159_600 + 229_900 }],
    });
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

describe('payments and dues', () => {
  const bill = (over: Record<string, unknown> = {}) => visit({ discountPaise: 0, lines: [visit().lines[0]], ...over });

  it('splits a bill between methods, keeps the rest due, and takes it later', async () => {
    const made = await send('POST', '/api/admin/invoices', bill({ payments: [{ method: 'cash', amountPaise: 20_000 }, { method: 'upi', amountPaise: 9_900 }] }), tokens.owner);
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: number };
    const full = ((await (await call(`/api/admin/invoices/${id}`, {}, tokens.owner)).json()) as { invoice: Invoice }).invoice;
    expect(full).toMatchObject({ totalPaise: 49_900, paidPaise: 29_900, duePaise: 20_000, status: 'part' });
    expect(full.payments.map((p) => [p.method, p.amountPaise])).toEqual([['cash', 20_000], ['upi', 9_900]]);

    expect((await send('POST', `/api/admin/invoices/${id}/payments`, { method: 'card', amountPaise: 20_001 }, tokens.owner)).status).toBe(400);
    expect((await send('POST', `/api/admin/invoices/${id}/payments`, { method: 'card', amountPaise: 20_000 }, tokens.manager)).status).toBe(403);
    const paid = await send('POST', `/api/admin/invoices/${id}/payments`, { method: 'card', amountPaise: 20_000 }, tokens.owner);
    expect(paid.status).toBe(200);
    expect(((await paid.json()) as { invoice: Invoice }).invoice).toMatchObject({ paidPaise: 49_900, duePaise: 0, status: 'paid' });
    expect(((await (await send('POST', `/api/admin/invoices/${id}/payments`, { method: 'cash', amountPaise: 1 }, tokens.owner)).json()) as { error: string }).error).toMatch(/already paid/);
  });

  it('saves a bill with nothing paid as due, and lists what is owed', async () => {
    const { id } = (await (await send('POST', '/api/admin/invoices', bill({ payments: [] }), tokens.owner)).json()) as { id: number };
    await send('POST', '/api/admin/invoices', bill({ customerName: 'Paid up', payments: [{ method: 'online', amountPaise: 49_900 }] }), tokens.owner);
    const list = (await (await call('/api/admin/invoices?from=2026-12-01&to=2026-12-31', {}, tokens.owner)).json()) as InvoiceList;
    expect(list.totals).toMatchObject({ count: 2, totalPaise: 99_800, collectedPaise: 49_900, duePaise: 49_900, dueCount: 1, byMethod: [{ method: 'online', amountPaise: 49_900 }] });
    expect(list.invoices.find((i) => i.id === id)).toMatchObject({ status: 'due', payments: [], duePaise: 49_900 });
    const due = (await (await call('/api/admin/invoices?from=2026-12-01&to=2026-12-31&status=due', {}, tokens.owner)).json()) as InvoiceList;
    expect(due.invoices.map((i) => i.id)).toEqual([id]);
    const csv = await (await call('/api/admin/invoices.csv?from=2026-12-01&to=2026-12-31', {}, tokens.owner)).text();
    expect(csv).toContain(',0.00,499.00,,Due,');

    // A cancelled bill can't take a payment.
    await send('POST', `/api/admin/invoices/${id}/void`, { reason: 'Customer left' }, tokens.owner);
    expect((await send('POST', `/api/admin/invoices/${id}/payments`, { method: 'cash', amountPaise: 100 }, tokens.owner)).status).toBe(400);
  });

  it('refuses payments that are more than the bill or not a payment', async () => {
    const cases: [unknown, RegExp][] = [
      [[{ method: 'upi', amountPaise: 49_901 }], /more than the bill/],
      [[{ method: 'cheque', amountPaise: 100 }], /how the customer paid/],
      [[{ method: 'cash', amountPaise: 0 }], /needs an amount/],
      [[{ method: 'cash', amountPaise: -5 }], /in rupees/],
      [Array.from({ length: 9 }, () => ({ method: 'cash', amountPaise: 1 })), /up to 8 payments/],
    ];
    for (const [payments, error] of cases) {
      const res = await send('POST', '/api/admin/invoices', bill({ payments }), tokens.owner);
      expect(res.status, JSON.stringify(payments)).toBe(400);
      expect(((await res.json()) as { error: string }).error).toMatch(error);
    }
    expect(await db().invoices.count({})).toBe(0);
  });

  it('charges GST the way the salon set it up in Dingg, and keeps line discounts', async () => {
    expect((await send('PUT', '/api/admin/invoice-profile', { name: 'Studio99', gstin: '29AJVPK3567E1ZN', taxPercent: 5, productTaxPercent: 18, productTaxIncluded: true }, tokens.owner)).status).toBe(200);
    const stale = await send('POST', '/api/admin/invoices', bill({ expectedTax: '0a/0i' }), tokens.owner);
    expect(stale.status).toBe(409);
    const res = await send('POST', '/api/admin/invoices', bill({
      expectedTax: '5a/18i', discountPercent: 10, payments: [{ method: 'upi', amountPaise: 101_916 }],
      lines: [
        { kind: 'service', name: 'Hair Cut-Female', employeeId: ids.asha, quantity: 1, pricePaise: 49_900, discountPaise: 4_900 },
        { kind: 'retail', name: 'Shampoo', employeeId: ids.ravi, quantity: 1, pricePaise: 70_800 },
      ],
    }), tokens.owner);
    expect(res.status).toBe(201);
    const { invoice } = (await (await call(`/api/admin/invoices/${((await res.json()) as { id: number }).id}`, {}, tokens.owner)).json()) as { invoice: Invoice };
    expect(invoice).toMatchObject({
      subtotalPaise: 120_700, lineDiscountPaise: 4_900, billDiscountPaise: 11_580, billDiscountPercent: 10, discountPaise: 16_480, netPaise: 104_220,
      taxes: [{ percent: 5, included: false, taxablePaise: 40_500, taxPaise: 2_025 }, { percent: 18, included: true, taxablePaise: 54_000, taxPaise: 9_720 }],
      taxPaise: 11_745, totalPaise: 106_245, paidPaise: 101_916, duePaise: 4_329, status: 'part',
    });
    expect(invoice.lines.map((l) => [l.name, l.discountPaise, l.amountPaise])).toEqual([['Hair Cut-Female', 4_900, 45_000], ['Shampoo', 0, 70_800]]);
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
