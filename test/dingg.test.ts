// Bringing bills and clients over from Dingg's exported reports. Every name, number and amount here is made up; the
// columns are the ones Dingg's "Invoice", "Invoice Item wise" and "New Customers" reports have.
import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { dinggDate, dinggPhone, gstRate, readDingg, rupees, type Sheet } from '../src/dingg';
import type { Invoice, InvoiceList } from '../src/invoices';
import { hashPassword } from '../worker/crypto';
import { app } from '../worker/index';
import { db, insertSite, insertUser, resetDb } from './db';

const INVOICE_HEAD = [
  'Location', 'Date', 'Invoice Number', 'Name', 'Mobile', 'Price', 'Discount', 'Discount %', 'Net', 'Tax', 'Total Sale',
  'Invoice Status', 'Tip', 'Fee', 'Round Off', 'Cash', 'Card', 'Online', 'Custom', 'Prepaid/voucher Redeemed',
  'Package Redeemed', 'Points Redeemed', 'Gift Card Redeemed', 'Advance Redeemed', 'Gift Card Issued',
  'Voucher/prepaid Issued', 'Package Issued', 'Advance Issued', 'Points Issued',
];
const ITEM_HEAD = [
  'Location', 'City', 'Appointment No', 'Appointment Date', 'Invoice No', 'Invoice Date', 'Customer Name', 'Customer Mobile',
  'Customer Code', 'Gender', 'Member', 'Visit', 'Tax Number', 'Source', 'Employee Name', 'Category', 'Sub Category', 'Item Type',
  'Item Code', 'Item Name', 'Hsn/sac Code', 'Service Time', 'Quantity', 'Unit Price', 'Item Price', 'Discount', 'Discount Type',
  'Employee Share %', 'Total W/o Tax', 'Total Tax', 'Total With Tax', 'Cash', 'Card', 'Online', 'Custom',
  'Prepaid Card Redemption', 'Voucher Redemption', 'Package Redemption', 'Gift Card Redemption', 'Wallet Redemption',
  'Payment Mode', 'Invoice Status', 'Comment',
];
const CUSTOMER_HEAD = ['Customer Name', 'Mobile Number', 'Gender', 'Is Member', 'First Visit Date', 'First Bill Amount', 'Total Spend'];
const LOC = 'Test Salon, Testpur';

/** One row of a report from its column values by name. */
const row = (head: string[], v: Record<string, string>) => head.map((h) => v[h] ?? '0');
const sheet = (head: string[], rows: Record<string, string>[], extra: string[][] = []): Sheet => ({ name: 'Sheet1', rows: [head, ...rows.map((r) => row(head, r)), ...extra] });

const invoiceReport = sheet(INVOICE_HEAD, [
  // A haircut, paid online: 5% GST on top.
  { Location: LOC, Date: '2026-11-03', 'Invoice Number': 'V/2026-27/0101', Name: 'Test Kavya', Mobile: '919800000001', Price: '299', Net: '299', Tax: '14.95', 'Total Sale': '313.95', 'Invoice Status': 'PAID', Online: '313.95', Tip: '' },
  // A service and a shampoo, split between cash and a prepaid card.
  { Location: LOC, Date: '2026-11-04', 'Invoice Number': 'V/2026-27/0102', Name: 'Test Arjun', Mobile: '919800000002', Price: '1099', Discount: '100', Net: '999', Tax: '101.12', 'Total Sale': '1024', 'Invoice Status': 'PAID', Cash: '524', 'Prepaid/voucher Redeemed': '500', Tip: '' },
  // Only in the invoice report: no item details, part paid.
  { Location: LOC, Date: '2026-11-05', 'Invoice Number': 'V/2026-27/0103', Name: 'Test Nila', Mobile: '9199999999999', Price: '500', Net: '500', Tax: '25', 'Total Sale': '525', 'Invoice Status': 'PARTIAL PAID', Card: '200', Tip: '' },
], [['Total', '0', '0', '0']]);

const itemReport = sheet(ITEM_HEAD, [
  { Location: LOC, 'Invoice No': 'V/2026-27/0101', 'Invoice Date': '2026-11-03', 'Customer Name': 'Test Kavya', 'Customer Mobile': '919800000001', 'Customer Code': 'C-1', Gender: 'Female', Member: 'No', 'Employee Name': 'Asha', Category: 'Hair', 'Item Type': 'Service', 'Item Name': 'Hair Cut', Quantity: '1', 'Unit Price': '299', 'Item Price': '299', Discount: '0', 'Discount Type': '', 'Total W/o Tax': '299', 'Total Tax': '14.95', 'Total With Tax': '313.95', Online: '313.95', 'Payment Mode': 'GPay', 'Invoice Status': 'PAID', Comment: '' },
  { Location: LOC, 'Invoice No': 'V/2026-27/0102', 'Invoice Date': '2026-11-04', 'Customer Name': 'Test Arjun', 'Customer Mobile': '919800000002', 'Customer Code': 'C-2', Gender: 'Male', Member: 'Yes', 'Employee Name': 'Ravi', Category: 'Hair', 'Item Type': 'Service', 'Item Name': 'Beard Trim', Quantity: '1', 'Unit Price': '600', 'Item Price': '600', Discount: '100', 'Discount Type': 'Fixed', 'Total W/o Tax': '500', 'Total Tax': '25', 'Total With Tax': '525', 'Invoice Status': 'PAID', Comment: 'Regular' },
  // A product with 18% already in its price: ₹499 is ₹422.88 plus ₹76.12 GST.
  { Location: LOC, 'Invoice No': 'V/2026-27/0102', 'Invoice Date': '2026-11-04', 'Customer Name': 'Test Arjun', 'Customer Mobile': '919800000002', 'Customer Code': 'C-2', Gender: 'Male', Member: 'Yes', 'Employee Name': 'Someone Gone', Category: 'Retail', 'Item Type': 'Product', 'Item Name': 'Shampoo 200ml', Quantity: '1', 'Unit Price': '499', 'Item Price': '499', Discount: '0', 'Discount Type': '', 'Total W/o Tax': '422.88', 'Total Tax': '76.12', 'Total With Tax': '499', 'Invoice Status': 'PAID', Comment: '' },
]);

const customerReport = sheet(CUSTOMER_HEAD, [
  { 'Customer Name': 'Test Kavya', 'Mobile Number': '919800000001', Gender: 'Female', 'Is Member': 'No', 'First Visit Date': '2025-06-01', 'First Bill Amount': '313.95', 'Total Spend': '2000' },
  { 'Customer Name': 'Test Meghana', 'Mobile Number': '919800000009', Gender: 'Female', 'Is Member': 'Yes', 'First Visit Date': '01-02-2026', 'First Bill Amount': '100', 'Total Spend': '100' },
  { 'Customer Name': 'No Number', 'Mobile Number': '', Gender: '', 'Is Member': 'No', 'First Visit Date': '2026-01-01', 'First Bill Amount': '0', 'Total Spend': '0' },
]);

const files = [
  { name: 'Custom_By_invoice.xlsx', sheets: [invoiceReport] },
  { name: 'Item_wise.xlsx', sheets: [itemReport] },
  { name: 'New_Customers.xlsx', sheets: [customerReport] },
];

describe('reading Dingg’s reports', () => {
  it('reads amounts, dates and numbers the way Dingg writes them', () => {
    expect(rupees('313.95')).toBe(31_395);
    expect(rupees('₹1,045.21')).toBe(104_521);
    expect(rupees('-0.05')).toBe(-5);
    expect(rupees('')).toBe(0);
    expect(rupees('abc')).toBeNull();
    expect(dinggDate('2026-04-01')).toBe('2026-04-01');
    expect(dinggDate('15-12-2026')).toBe('2026-12-15');
    expect(dinggDate('31-02-2026')).toBeNull();
    expect(dinggDate('46000')).toBe('2025-12-09');
    expect(dinggPhone('918276800000')).toBe('8276800000');
    expect(dinggPhone('9199999999999')).toBe('');
    expect(dinggPhone('919999999999')).toBe('');
    expect(gstRate(1495, 29_900)).toBe(5);
    expect(gstRate(4483, 24_900)).toBe(18);
    expect(gstRate(0, 100)).toBe(0);
  });

  it('puts each bill together from the item-wise and invoice reports, and the clients from all three', () => {
    const r = readDingg(files);
    expect(r.files.map((f) => f.report)).toEqual(['invoices', 'items', 'customers']);
    expect(r.invoices.map((i) => i.number)).toEqual(['V/2026-27/0101', 'V/2026-27/0102', 'V/2026-27/0103']);
    expect(r.from).toBe('2026-11-03');
    expect(r.totalPaise).toBe(31_395 + 102_400 + 52_500);

    const [cut, mixed, bare] = r.invoices;
    expect(cut).toMatchObject({ detailed: true, customerPhone: '9800000001', totalPaise: 31_395, payments: [{ method: 'upi', amountPaise: 31_395, label: 'UPI' }] });
    expect(cut.lines[0]).toMatchObject({ kind: 'service', name: 'Hair Cut', employeeName: 'Asha', amountPaise: 29_900, taxPercent: 5, taxIncluded: false });

    expect(mixed.lines.map((l) => [l.kind, l.amountPaise, l.taxPercent, l.taxIncluded])).toEqual([['service', 50_000, 5, false], ['retail', 49_900, 18, true]]);
    expect(mixed.discountPaise).toBe(10_000);
    expect(mixed.payments).toEqual([{ method: 'cash', amountPaise: 52_400, label: 'Cash' }, { method: 'other', amountPaise: 50_000, label: 'Prepaid/voucher' }]);
    expect(mixed.notes).toBe('Regular');

    expect(bare).toMatchObject({ detailed: false, customerPhone: '', status: 'PARTIAL PAID', payments: [{ method: 'card', amountPaise: 20_000 }] });
    expect(bare.lines).toHaveLength(1);

    // Kavya keeps the earlier first visit from the customers report; Arjun comes from his bill; no number, no client.
    expect(r.customers.map((c) => [c.name, c.phone, c.firstVisit, c.member])).toEqual([
      ['Test Kavya', '9800000001', '2025-06-01', false], ['Test Meghana', '9800000009', '2026-02-01', true], ['Test Arjun', '9800000002', '2026-11-04', true],
    ]);
    expect(r.problems).toEqual(['A customer without a usable mobile number was left out (No Number)']);
  });

  it('says so when a file is not a Dingg report', () => {
    const r = readDingg([{ name: 'notes.csv', sheets: [{ name: 'notes', rows: [['Hello', 'World']] }] }]);
    expect(r.invoices).toEqual([]);
    expect(r.files[0].report).toBeNull();
    expect(r.problems[0]).toMatch(/notes\.csv: not a Dingg report/);
  });
});

// ---- The import on the server ----

const call = (path: string, init: RequestInit = {}, token?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  headers.set('CF-Connecting-IP', `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`);
  return app.request(path, { ...init, headers }, env);
};
const send = (path: string, body: unknown, token: string) => call(path, { method: 'POST', body: JSON.stringify(body) }, token);
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};

beforeEach(async () => {
  await resetDb();
  const { hash, salt } = await hashPassword('password-1');
  const site = await insertSite('Testpur', 13.17, 77.63);
  for (const [name, role] of [['owner', 'admin'], ['asha', 'staff']] as const) {
    ids[name] = await insertUser({ email: `${name}@studio99.test`, hash, salt, role, siteId: site, name: name[0].toUpperCase() + name.slice(1) });
    const res = await send('/api/auth/login', { email: `${name}@studio99.test`, password: 'password-1' }, '');
    tokens[name] = ((await res.json()) as { token: string }).token;
  }
});

describe('importing from Dingg', () => {
  it('adds the bills under their Dingg numbers, once, and leaves the salon’s own numbering alone', async () => {
    const r = readDingg(files);
    const first = await send('/api/admin/import/dingg/invoices', { invoices: r.invoices }, tokens.owner);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ added: 3, skipped: 0 });
    // The same files again add nothing.
    expect(await (await send('/api/admin/import/dingg/invoices', { invoices: r.invoices }, tokens.owner)).json()).toEqual({ added: 0, skipped: 3 });

    const list = await (await call('/api/admin/invoices?from=2026-11-01&to=2026-11-30', {}, tokens.owner)).json() as InvoiceList;
    expect(list.totals.count).toBe(3);
    expect(list.totals.totalPaise).toBe(31_395 + 102_400 + 52_500);
    expect(list.totals.duePaise).toBe(32_500);
    // Asha is on the team, so her haircut counts to her; a name from Dingg that isn't is kept as it was.
    expect(list.byStaff.map((s) => [s.id, s.name, s.amountPaise])).toEqual([[null, 'Ravi', 50_000], [null, 'Someone Gone', 49_900], [ids.asha, 'Asha', 29_900]]);

    const mixed = list.invoices.find((i) => i.number === 'V/2026-27/0102')!;
    const inv = (await (await call(`/api/admin/invoices/${mixed.id}`, {}, tokens.owner)).json() as { invoice: Invoice }).invoice;
    expect(inv.payments.map((p) => [p.method, p.amountPaise, p.note ?? null, p.by])).toEqual([['cash', 52_400, null, 'Dingg'], ['other', 50_000, 'Prepaid/voucher', 'Dingg']]);
    expect(inv.taxes.map((t) => [t.percent, t.included, t.taxPaise])).toEqual([[5, false, 2_500], [18, true, 7_612]]);
    expect(inv.totalPaise).toBe(102_400);

    // The next invoice made here is still in the salon's own S99 series (its counter outlives test resets, so no fixed number).
    const own = await send('/api/admin/invoices', {
      date: '2026-12-01', customerName: 'Test Walk-in', customerPhone: '9800000003', payment: 'cash',
      lines: [{ kind: 'service', name: 'Hair Cut', category: '', employeeId: ids.asha, quantity: 1, pricePaise: 29_900 }],
    }, tokens.owner);
    expect(((await own.json()) as { number: string }).number).toMatch(/^S99\/26-27\/\d{4}$/);

    const audit = await db().audit_log.find({ action: 'invoice.import' });
    expect(audit).toHaveLength(1);
    expect(audit[0].summary).toMatch(/imported 3 invoices from Dingg, 2026-11-03 to 2026-11-05/);
    expect(await (await call('/api/admin/import/dingg', {}, tokens.owner)).json()).toEqual({ invoices: 3, customers: 0, from: '2026-11-03', to: '2026-11-05' });
  });

  it('adds each client once and only fills in what is missing', async () => {
    const r = readDingg(files);
    expect(await (await send('/api/admin/import/dingg/customers', { customers: r.customers }, tokens.owner)).json()).toEqual({ added: 3, updated: 0, skipped: 0 });
    const again = r.customers.map((c) => (c.phone === '9800000009' ? { ...c, name: 'Changed In Dingg', firstVisit: '2025-01-01' } : c));
    expect(await (await send('/api/admin/import/dingg/customers', { customers: again }, tokens.owner)).json()).toEqual({ added: 0, updated: 1, skipped: 2 });
    const meghana = await db().customers.findOne({ phone: '9800000009' });
    expect(meghana).toMatchObject({ name: 'Test Meghana', first_visit: '2025-01-01', member: true, source: 'dingg' });
    expect(await db().customers.count({})).toBe(3);
  });

  it('is for the owner only and checks what it is sent', async () => {
    const r = readDingg(files);
    expect((await send('/api/admin/import/dingg/invoices', { invoices: r.invoices }, tokens.asha)).status).toBe(403);
    expect((await call('/api/admin/import/dingg')).status).toBe(401);
    expect((await send('/api/admin/import/dingg/invoices', { invoices: [] }, tokens.owner)).status).toBe(400);
    expect((await send('/api/admin/import/dingg/invoices', { invoices: [{ ...r.invoices[0], number: 'bad number!' }] }, tokens.owner)).status).toBe(400);
    expect((await send('/api/admin/import/dingg/invoices', { invoices: [{ ...r.invoices[0], date: '2999-01-01' }] }, tokens.owner)).status).toBe(400);
    expect((await send('/api/admin/import/dingg/invoices', { invoices: [{ ...r.invoices[0], lines: [] }] }, tokens.owner)).status).toBe(400);
    expect(await db().invoices.count({})).toBe(0);
  });

  it('lists clients with what they spent, and adds a new customer from their first bill', async () => {
    const r = readDingg(files);
    await send('/api/admin/import/dingg/customers', { customers: r.customers }, tokens.owner);
    await send('/api/admin/import/dingg/invoices', { invoices: r.invoices }, tokens.owner);
    const list = async (q = '') => (await call(`/api/admin/customers${q}`, {}, tokens.owner)).json() as Promise<import('../src/clients').ClientList>;
    expect((await list()).counts.all).toBe(3);
    const kavya = (await list('?q=kavya')).clients;
    expect(kavya).toHaveLength(1);
    expect(kavya[0]).toMatchObject({ phone: '9800000001', visits: 1, amountPaise: 31395, lastVisit: '2026-11-03' });

    const bill = { customerName: 'Test Walk In', customerPhone: '9800000055', lines: [{ kind: 'other', name: 'Visit', quantity: 1, pricePaise: 10000 }], payments: [] };
    expect((await send('/api/admin/invoices', bill, tokens.owner)).status).toBe(201);
    expect((await send('/api/admin/invoices', bill, tokens.owner)).status).toBe(201);
    expect((await list('?q=9800000055')).clients).toMatchObject([{ name: 'Test Walk In', visits: 2 }]);
    expect((await list()).counts.all).toBe(4);
    expect((await call('/api/admin/customers?size=7', {}, tokens.owner)).status).toBe(400);
  });

  it('opens one client’s past record: each visit, who did what, what was paid and what is due', async () => {
    const r = readDingg(files);
    await send('/api/admin/import/dingg/customers', { customers: r.customers }, tokens.owner);
    await send('/api/admin/import/dingg/invoices', { invoices: r.invoices }, tokens.owner);
    const find = async (q: string) => ((await (await call(`/api/admin/customers?q=${q}`, {}, tokens.owner)).json()) as import('../src/clients').ClientList).clients[0];
    const record = async (id: number) => (await (await call(`/api/admin/customers/${id}`, {}, tokens.owner)).json()) as import('../src/clients').ClientRecord;

    const kavya = await find('kavya');
    // A later bill made here, part paid, and one cancelled: the first counts, the second is only listed.
    const bill = { customerName: 'Test Kavya', customerPhone: '9800000001', lines: [{ kind: 'other', name: 'Visit', quantity: 1, pricePaise: 10000 }], payments: [{ method: 'cash', amountPaise: 4000 }] };
    expect((await send('/api/admin/invoices', bill, tokens.owner)).status).toBe(201);
    const wrong = (await (await send('/api/admin/invoices', bill, tokens.owner)).json()) as { id: number };
    expect((await send(`/api/admin/invoices/${wrong.id}/void`, { reason: 'Entered twice' }, tokens.owner)).status).toBe(200);

    const k = await record(kavya.id);
    expect(k.client).toMatchObject({ name: 'Test Kavya', phone: '9800000001', firstVisit: '2025-06-01', visits: 2, amountPaise: 41395, paidPaise: 35395, duePaise: 6000 });
    expect(k.visits.map((v) => [v.status, v.duePaise])).toEqual([['cancelled', 0], ['part', 6000], ['paid', 0]]);
    expect(k.visits[2]).toMatchObject({ number: 'V/2026-27/0101', date: '2026-11-03', totalPaise: 31395, lines: [{ kind: 'service', staff: expect.any(String) }], payments: [{ amountPaise: 31395 }] });

    // An old bill is found by its number whatever its date, and a period still limits the list when one is given.
    const search = async (q: string) => ((await (await call(`/api/admin/invoices?${q}`, {}, tokens.owner)).json()) as InvoiceList).invoices.map((i) => i.number);
    expect(await search('period=all&q=26-27/0101')).toEqual(['V/2026-27/0101']);
    expect(await search('from=2026-11-04&to=2026-11-30&q=26-27/0101')).toEqual([]);
    expect((await call('/api/admin/invoices.csv?period=all', {}, tokens.owner)).status).toBe(200);

    // Someone else's bills never show, and someone not billed yet has an empty record.
    const arjun = await record((await find('arjun')).id);
    expect(arjun.visits.map((v) => v.number)).toEqual(['V/2026-27/0102']);
    expect((await record((await find('meghana')).id)).visits).toEqual([]);

    expect((await call('/api/admin/customers/999999', {}, tokens.owner)).status).toBe(404);
    expect((await call(`/api/admin/customers/${kavya.id}`)).status).toBe(401);
    expect((await call(`/api/admin/customers/${kavya.id}`, {}, tokens.asha)).status).toBe(403);
  });

  it('keeps a client without a usable mobile number apart by their Dingg code', async () => {
    const [invoice] = readDingg(files).invoices;
    const as = (number: string, customerCode: string, customerName: string) => ({ ...invoice, number, customerCode, customerName, customerPhone: '' });
    const who = (code: string, name: string) => ({ phone: '', name, gender: null, code, firstVisit: null, member: false });
    await send('/api/admin/import/dingg/customers', { customers: [who('N-1', 'Test One'), who('N-2', 'Test Two')] }, tokens.owner);
    await send('/api/admin/import/dingg/invoices', { invoices: [as('V/1', 'N-1', 'Test One'), as('V/2', 'N-2', 'Test Two')] }, tokens.owner);
    const { clients } = (await (await call('/api/admin/customers', {}, tokens.owner)).json()) as import('../src/clients').ClientList;
    expect(clients.map((c) => [c.name, c.visits])).toEqual([['Test Two', 1], ['Test One', 1]]);
    const one = (await (await call(`/api/admin/customers/${clients[1].id}`, {}, tokens.owner)).json()) as import('../src/clients').ClientRecord;
    expect(one.visits.map((v) => v.number)).toEqual(['V/1']);
  });
});
