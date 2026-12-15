'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, type AdminUser, type Site } from '../../api';
import Icon from '../../components/Icon';
import { todayLocal } from '../../format';
import {
  DEFAULT_PROFILE, KIND, MAX_LINES, MAX_PAYMENTS, PAYMENT_LABEL, PAYMENT_METHODS, billOf, discountFrom, gstHalves, halfRate, mobileNumber, money, paiseFrom,
  taxKey, taxRules, type InvoiceList, type InvoiceProfile, type LineKind, type PaymentMethod, type Service,
} from '../../invoices';
import { DashHeader } from './parts';
import { INVOICES, invoiceHref } from './Invoices';

interface Draft { key: number; kind: LineKind; name: string; category: string; employeeId: string; quantity: string; price: string; discount: string }
interface PayDraft { key: number; method: PaymentMethod; amount: string }

const MATCHES = 8;
const rupeesText = (paise: number) => String(paise / 100);

/**
 * A bill for one visit, in the order Dingg takes it: the customer, each service with who did it (and any discount on
 * it), products and other items, the discount on the whole bill, GST, and then how it was paid: one method, several,
 * or nothing yet (the rest stays due).
 */
export default function NewInvoice() {
  const router = useRouter();
  const people = useSWR<{ users: AdminUser[] }, ApiError>('/api/admin/users');
  const catalog = useSWR<{ services: Service[] }, ApiError>('/api/admin/services');
  const profile = useSWR<{ profile: InvoiceProfile }, ApiError>('/api/admin/invoice-profile');
  const branches = useSWR<{ sites: Site[] }, ApiError>('/api/admin/sites');

  const [date, setDate] = useState(todayLocal());
  const [siteId, setSiteId] = useState('');
  const [typedName, setTypedName] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [lines, setLines] = useState<Draft[]>([]);
  const [search, setSearch] = useState('');
  const [discount, setDiscount] = useState('');
  const [payments, setPayments] = useState<PayDraft[]>([]);
  const [notes, setNotes] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nextKey = useRef(1);
  const lastEmployee = useRef('');

  const staff = useMemo(() => (people.data?.users ?? []).filter((u) => u.active), [people.data]);
  const sites = branches.data?.sites ?? [];
  const settings = profile.error ? undefined : profile.data?.profile;
  const canSave = !busy && !!catalog.data && settings !== undefined;

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/);
    // "haircut" finds "Hair Cut" too: each word is matched with and without the spaces in the name.
    return (catalog.data?.services ?? []).filter((s) => {
      const hay = `${s.name} ${s.category}`.toLowerCase();
      const squashed = hay.replace(/[\s-]+/g, '');
      return words.every((w) => hay.includes(w) || squashed.includes(w));
    }).slice(0, MATCHES);
  }, [search, catalog.data]);

  const add = (kind: LineKind, s?: Service) => {
    if (lines.length >= MAX_LINES) { setFailure(`An invoice can have up to ${MAX_LINES} lines.`); return; }
    setLines((ls) => [...ls, {
      key: nextKey.current++, kind, name: s?.name ?? '', category: s?.category ?? '', discount: '',
      employeeId: kind === 'service' ? lastEmployee.current : '', quantity: '1', price: s ? rupeesText(s.pricePaise) : kind === 'product' ? '0' : '',
    }]);
    setSearch('');
  };
  const update = (key: number, patch: Partial<Draft>) => {
    if (patch.employeeId) lastEmployee.current = patch.employeeId;
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };
  const remove = (key: number) => setLines((ls) => ls.filter((l) => l.key !== key));

  // The bill as the server will work it out (it does it again on save, from the same rules).
  const parsed = lines.map((l) => {
    const d = discountFrom(l.discount) ?? { paise: 0, percent: 0 };
    return { kind: l.kind, quantity: Math.max(0, Math.floor(Number(l.quantity) || 0)), pricePaise: paiseFrom(l.price || '0') ?? 0, discountPaise: d.paise, discountPercent: d.percent };
  });
  const billDiscount = discountFrom(discount) ?? { paise: 0, percent: 0 };
  const bill = billOf(parsed, { discountPaise: billDiscount.paise, discountPercent: billDiscount.percent }, taxRules(settings ?? DEFAULT_PROFILE));
  const totalLabel = settings === undefined ? '—' : money(bill.totalPaise);
  const paidPaise = payments.reduce((n, p) => n + (paiseFrom(p.amount || '0') ?? 0), 0);
  const balance = bill.totalPaise - paidPaise;

  // A method button adds that payment for whatever is still owed, like Dingg's Cash / Card / UPI buttons.
  const pay = (method: PaymentMethod) => {
    if (payments.length >= MAX_PAYMENTS) return;
    setPayments((ps) => [...ps, { key: nextKey.current++, method, amount: balance > 0 ? rupeesText(balance) : '' }]);
  };
  const setAmount = (key: number, amount: string) => setPayments((ps) => ps.map((p) => (p.key === key ? { ...p, amount } : p)));
  const unpay = (key: number) => setPayments((ps) => ps.filter((p) => p.key !== key));

  // Derive autofill only from the current phone's results. A manual edit takes precedence.
  const number = mobileNumber(phone);
  const from = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const lookup = useSWR<InvoiceList>(number ? `/api/admin/invoices?from=${from}&q=${number}` : null, {
    keepPreviousData: false, revalidateOnFocus: false, shouldRetryOnError: false,
  });
  const visits = lookup.data?.invoices.filter((i) => i.customerPhone === number && !i.voided) ?? [];
  const name = typedName ?? visits[0]?.customerName ?? '';
  const owed = visits.reduce((n, v) => n + v.duePaise, 0);
  const returning = visits.length
    ? `Returning customer · ${visits.length === 1 ? '1 visit' : `${visits.length} visits`} this year${owed > 0 ? ` · ${money(owed)} due from before` : ''}`
    : null;

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); if (matches[0]) add('service', matches[0]); }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSave || !settings) return;
    setFailure(null);
    if (!lines.some((l) => l.kind !== 'product')) { setFailure('Add at least one service, product sold or other item.'); return; }
    const missing = lines.find((l) => l.kind === 'service' && !l.employeeId);
    if (missing) { setFailure(`Choose who did ${missing.name || 'each service'}.`); return; }
    const badPrice = lines.find((l, i) => paiseFrom(l.price || '0') === null || parsed[i].quantity < 1);
    if (badPrice) { setFailure(`Check the price and quantity of ${badPrice.name || 'each line'}.`); return; }
    const badDiscount = lines.find((l) => discountFrom(l.discount) === null);
    if (badDiscount) { setFailure(`Enter the discount on ${badDiscount.name || 'each line'} in rupees, such as 50, or as a percentage, such as 10%.`); return; }
    if (discountFrom(discount) === null) { setFailure('Enter the discount in rupees, such as 100, or as a percentage, such as 10%.'); return; }
    if (phone && !mobileNumber(phone)) { setFailure('Enter a 10-digit mobile number, or leave the phone empty.'); return; }
    const badPay = payments.find((p) => !(paiseFrom(p.amount || '') ?? 0));
    if (badPay) { setFailure(`Enter the amount paid by ${PAYMENT_LABEL[badPay.method]}, or remove it.`); return; }
    if (balance < 0) { setFailure(`The payments are ${money(-balance)} more than the bill.`); return; }
    setBusy(true);
    try {
      const { id } = await api<{ id: number }>('/api/admin/invoices', {
        method: 'POST',
        body: JSON.stringify({
          date, siteId: siteId ? Number(siteId) : null, customerName: name, customerPhone: phone, notes,
          discountPaise: billDiscount.paise, discountPercent: billDiscount.percent, expectedTax: taxKey(settings),
          payments: payments.map((p) => ({ method: p.method, amountPaise: paiseFrom(p.amount) })),
          lines: lines.map((l, i) => ({ name: l.name, category: l.category, employeeId: l.employeeId ? Number(l.employeeId) : null, ...parsed[i] })),
        }),
      });
      router.push(invoiceHref(id));
    } catch (err) {
      setFailure((err as ApiError).message);
      if (err instanceof ApiError && err.status === 409) await profile.mutate().catch(() => {});
      setBusy(false);
    }
  };

  const loadError = people.error ?? catalog.error ?? profile.error;
  const services = lines.filter((l) => l.kind === 'service');
  const others = lines.filter((l) => l.kind !== 'service');
  const lineRow = (l: Draft) => {
    const i = lines.indexOf(l);
    const amount = bill.lines[i]?.amountPaise ?? 0;
    const kind = KIND[l.kind];
    const label = l.name || `this ${kind.label.toLowerCase()}`;
    // Every cell is a small label over a control of the same height, so the row lines up across.
    return <li key={l.key} className="inv-line">
      <label className="inv-cell inv-c-name"><span className="inv-mini">{kind.label}{l.category && <span className="inv-cat-note"> · {l.category}</span>}</span>
        <input required maxLength={120} value={l.name} placeholder={kind.placeholder} onChange={(e) => update(l.key, { name: e.target.value })} />
      </label>
      <label className="inv-cell inv-c-who"><span className="inv-mini">{kind.who}</span>
        <select required={l.kind === 'service'} value={l.employeeId} onChange={(e) => update(l.key, { employeeId: e.target.value })} aria-label={`${kind.who}, ${label}`}>
          <option value="">{l.kind === 'service' ? 'Choose…' : 'Nobody in particular'}</option>
          {staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="inv-cell inv-c-qty"><span className="inv-mini">Qty</span><input className="inv-num-input" inputMode="numeric" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value.replace(/\D/g, '').slice(0, 3) })} aria-label={`Quantity of ${label}`} /></label>
      <label className="inv-cell inv-c-rate"><span className="inv-mini">Rate ₹</span><input className="inv-num-input" inputMode="decimal" value={l.price} onChange={(e) => update(l.key, { price: e.target.value })} aria-label={`Price of ${label} in rupees`} /></label>
      <label className="inv-cell inv-c-disc"><span className="inv-mini">Disc ₹ or %</span><input className="inv-num-input" inputMode="decimal" value={l.discount} placeholder="0" onChange={(e) => update(l.key, { discount: e.target.value })} aria-label={`Discount on ${label}, in rupees or a percentage such as 10%`} /></label>
      <div className="inv-cell inv-c-amount"><span className="inv-mini">Amount</span>
        <span className="inv-amount db-num">{l.kind === 'product' && amount === 0 ? <span className="muted">Not charged</span> : money(amount)}</span></div>
      <div className="inv-cell inv-c-remove"><span className="inv-mini" aria-hidden="true">&nbsp;</span>
        <button type="button" className="icon-button" onClick={() => remove(l.key)} aria-label={`Remove ${label}`}><Icon name="close" size={16} /></button></div>
    </li>;
  };

  const saveLabel = busy ? 'Saving…' : settings === undefined ? 'Save invoice'
    : balance > 0 && bill.totalPaise > 0 ? (paidPaise > 0 ? `Save · ${money(balance)} due` : `Save unpaid · ${money(balance)} due`)
      : `Save invoice · ${totalLabel}`;

  return <form className="db-page" onSubmit={save}>
    <Link className="db-back" href={INVOICES}><Icon name="arrow" size={16} />All invoices</Link>
    <DashHeader eyebrow="Invoices" title="New invoice" />
    {loadError && <div className="error" role="alert">{loadError.message}<button type="button" className="link" onClick={() => { void people.mutate(); void catalog.mutate(); void profile.mutate(); }}>Try again</button></div>}

    <div className="db-split has-panel">
      <div className="grid gap-8 min-w-0">
        <section aria-labelledby="inv-customer" className="grid gap-3">
          <h2 id="inv-customer" className="inv-heading">Customer</h2>
          <div className="when-fields two">
            <label>Mobile number<input type="tel" inputMode="tel" maxLength={20} autoComplete="off" value={phone} placeholder="10-digit mobile"
              onChange={(e) => {
                setPhone(e.target.value);
                if (typedName === '') setTypedName(null);
              }} />
              {returning && <span className="small muted">{returning}</span>}</label>
            <label>Name<input required maxLength={80} autoComplete="off" value={name} onChange={(e) => setTypedName(e.target.value)} placeholder="Customer’s name" /></label>
          </div>
          <div className="when-fields two">
            <label>Date of visit<input type="date" required value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} /></label>
            {sites.length > 1 && <label>Branch<select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <option value="">Choose a branch</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>}
          </div>
        </section>

        <section aria-labelledby="inv-services" className="grid gap-3">
          <h2 id="inv-services" className="inv-heading">Services{services.length > 0 && <span className="muted"> · {services.length}</span>}</h2>
          <div className="inv-picker">
            <label className="db-search inv-wide-search"><span className="sr-only">Find a service</span>
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={onSearchKey} autoComplete="off"
                placeholder={catalog.data ? `Find a service: haircut, facial, pedicure… (${catalog.data.services.length} on the price list)` : 'Loading the price list…'} />
            </label>
            {matches.length > 0 && <ul className="inv-matches" aria-label="Matching services">
              {matches.map((s, i) => <li key={`${s.category}-${s.name}-${i}`}><button type="button" onClick={() => add('service', s)}>
                <span><b>{s.name}</b><span className="small muted">{s.category}{s.minutes ? ` · ${s.minutes} min` : ''}</span></span><span className="db-num">{money(s.pricePaise)}</span>
              </button></li>)}
            </ul>}
            {search.trim() && matches.length === 0 && catalog.data && <p className="small muted">Nothing on the price list matches. <button type="button" className="link inline" onClick={() => { add('service'); }}>Add a service by hand</button></p>}
          </div>
          {services.length > 0 ? <ul className="inv-lines">{services.map(lineRow)}</ul>
            : <p className="muted small">Find each service the customer had above. Choose who did it on each line.</p>}
          <button type="button" className="link inv-add" onClick={() => add('service')}><Icon name="plus" size={14} />Add a service that isn’t on the list</button>
        </section>

        <section aria-labelledby="inv-others" className="grid gap-3">
          <h2 id="inv-others" className="inv-heading">Products and other items{others.length > 0 && <span className="muted"> · {others.length}</span>}</h2>
          {others.length > 0 ? <ul className="inv-lines">{others.map(lineRow)}</ul>
            : <p className="muted small">Products the customer buys, products used on them (leave the rate at 0 if not charged), packages, memberships and other charges.</p>}
          <div className="inv-add-row">
            {(['retail', 'product', 'package', 'other'] as const).map((k) => <button key={k} type="button" className="link inv-add" onClick={() => add(k)}><Icon name="plus" size={14} />{KIND[k].label}</button>)}
          </div>
        </section>

        <label>Note on the invoice<input maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional, such as the next appointment" /></label>
      </div>

      <aside className="db-panel inv-summary" aria-label="Bill">
        <h2 className="inv-heading">Bill</h2>
        <dl className="inv-totals">
          <div><dt>Subtotal</dt><dd className="db-num">{money(bill.subtotalPaise)}</dd></div>
          {bill.lineDiscountPaise > 0 && <div><dt>Discount on lines</dt><dd className="db-num">−{money(bill.lineDiscountPaise)}</dd></div>}
          <div><dt><label htmlFor="inv-discount">Discount ₹ or %</label></dt>
            <dd><input id="inv-discount" className="inv-num-input" inputMode="decimal" value={discount} placeholder="0" onChange={(e) => setDiscount(e.target.value)} /></dd></div>
          {bill.discountPaise > 0 && <div><dt>Net</dt><dd className="db-num">{money(bill.netPaise)}</dd></div>}
          {settings !== undefined && bill.taxes.flatMap((t) => {
            const [c, s] = gstHalves(t.taxPaise);
            const note = t.included ? ' (in price)' : '';
            return [<div key={`c${t.percent}${t.included}`}><dt>CGST {halfRate(t.percent)}%{note}</dt><dd className="db-num">{money(c)}</dd></div>,
              <div key={`s${t.percent}${t.included}`}><dt>SGST {halfRate(t.percent)}%{note}</dt><dd className="db-num">{money(s)}</dd></div>];
          })}
          <div className="inv-total"><dt>Total</dt><dd className="db-num">{totalLabel}</dd></div>
        </dl>

        <div className="grid gap-3" role="group" aria-labelledby="inv-paid">
          <h3 id="inv-paid" className="inv-heading">Payment</h3>
          <div className="db-filters" role="group" aria-label="Add a payment">
            {PAYMENT_METHODS.map((m) => <button type="button" key={m} disabled={payments.length >= MAX_PAYMENTS} onClick={() => pay(m)}>{PAYMENT_LABEL[m]}</button>)}
          </div>
          {payments.length > 0 && <ul className="inv-pay" aria-label="Payments">
            {payments.map((p) => <li key={p.key}>
              <span>{PAYMENT_LABEL[p.method]}</span>
              <span className="inv-pay-amount">
                <input className="inv-num-input" inputMode="decimal" value={p.amount} onChange={(e) => setAmount(p.key, e.target.value)} aria-label={`Amount paid by ${PAYMENT_LABEL[p.method]}, in rupees`} />
                <button type="button" className="icon-button" onClick={() => unpay(p.key)} aria-label={`Remove the ${PAYMENT_LABEL[p.method]} payment`}><Icon name="close" size={16} /></button>
              </span>
            </li>)}
          </ul>}
          <dl className="inv-totals">
            <div><dt>Paid</dt><dd className="db-num">{money(paidPaise)}</dd></div>
            <div className={balance > 0 && lines.length > 0 ? 'inv-due' : ''}><dt>{balance < 0 ? 'Paid too much' : 'Balance'}</dt><dd className="db-num">{money(Math.abs(balance))}</dd></div>
          </dl>
          {payments.length === 0 && lines.length > 0 && <p className="small muted">Tap how the customer paid. With no payment, the bill is saved as due.</p>}
        </div>

        {failure && <p className="error" role="alert">{failure}</p>}
        <button className="btn primary" disabled={!canSave}>{saveLabel}</button>
        <p className="small muted">Saved invoices can be printed, sent on WhatsApp, paid later if anything is due, or cancelled with a reason.</p>
      </aside>
    </div>
  </form>;
}
