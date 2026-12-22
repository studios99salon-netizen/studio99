'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import useSWR from 'swr';
import { ApiError, api, type AdminUser, type Site } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { todayLocal } from '../../format';
import {
  BILLING_LIVE, DEFAULT_PROFILE, KIND, MAX_LINES, MAX_PAYMENTS, PAYMENT_LABEL, PAYMENT_METHODS, billOf, discountFrom, invoiceNumber, gstHalves, halfRate, mobileNumber, money, paiseFrom,
  taxKey, taxRules, type InvoiceList, type InvoiceProfile, type LineKind, type PaymentMethod, type Service,
} from '../../invoices';
import type { ClientList } from '../../clients';
import { clientHref } from './Clients';
import { invoiceHref, shortDate } from './Invoices';
import { ClipboardIcon, FileIcon, SaveIcon } from './icons';
import { TAB_ACTIONS } from './Shell';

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
  // One box finds a client by name or mobile, as in Dingg. Letters are a name; anything else is their number.
  const [client, setClient] = useState('');
  /** The client chosen from the matches, by id. */
  const [picked, setPicked] = useState<number | null>(null);
  const isName = /\p{L}/u.test(client);
  const phone = isName ? '' : client;
  const [kind, setKind] = useState<LineKind>('service');
  const [lines, setLines] = useState<Draft[]>([]);
  const [search, setSearch] = useState('');
  const [discount, setDiscount] = useState('');
  const [payments, setPayments] = useState<PayDraft[]>([]);
  const [notes, setNotes] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [notLive, setNotLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  useEffect(() => { setActions(document.getElementById(TAB_ACTIONS)); }, []);
  const nextKey = useRef(1);
  const [worker, setWorker] = useState('');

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
      key: nextKey.current++, kind, name: s?.name ?? search.trim(), category: s?.category ?? '', discount: '',
      employeeId: worker, quantity: '1', price: s ? rupeesText(s.pricePaise) : kind === 'product' ? '0' : '',
    }]);
    setSearch('');
  };
  const update = (key: number, patch: Partial<Draft>) => {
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
  const name = typedName ?? visits[0]?.customerName ?? (isName ? client.trim() : '');
  const find = client.trim();
  const found = useSWR<ClientList>(picked === null && find.length >= 3 ? `/api/admin/customers?${new URLSearchParams({ q: find })}` : null, { keepPreviousData: false, revalidateOnFocus: false, shouldRetryOnError: false }).data?.clients ?? [];
  const owed = visits.reduce((n, v) => n + v.duePaise, 0);
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); if (kind === 'service' && matches[0]) add('service', matches[0]); else if (search.trim()) add(kind); }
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
    if (!BILLING_LIVE) { setNotLive(true); return; }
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
  const lineRow = (l: Draft) => {
    const i = lines.indexOf(l);
    const amount = bill.lines[i]?.amountPaise ?? 0;
    const about = KIND[l.kind];
    const label = l.name || `this ${about.label.toLowerCase()}`;
    // Every cell is a small label over a control of the same height, so the row lines up across.
    return <li key={l.key} className="inv-line">
      <label className="inv-cell inv-c-name"><span className="inv-mini">{about.label}{l.category && <span className="inv-cat-note"> · {l.category}</span>}</span>
        <input required maxLength={120} value={l.name} placeholder={about.placeholder} onChange={(e) => update(l.key, { name: e.target.value })} />
      </label>
      <label className="inv-cell inv-c-who"><span className="inv-mini">{about.who}</span>
        <select required={l.kind === 'service'} value={l.employeeId} onChange={(e) => update(l.key, { employeeId: e.target.value })} aria-label={`${about.who}, ${label}`}>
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

  return <form id="bill" className="db-page" onSubmit={save}>
    {actions && createPortal(<>
      <button type="button" className="dg-outline" onClick={() => { setClient(''); setPicked(null); setTypedName(null); setLines([]); setSearch(''); setDiscount(''); setPayments([]); setNotes(''); setFailure(null); }}><FileIcon size={14} />Create new</button>
      <button className="dg-outline" form="bill" disabled={!canSave}><SaveIcon size={14} />{busy ? 'Saving…' : 'Save'}</button>
    </>, actions)}
    <h1 className="sr-only">New invoice</h1>
    {notLive && <Dialog label="Billing isn’t live yet" onClose={() => setNotLive(false)}>
      <div className="dialog-form">
        <div className="section-heading"><h2>Billing isn’t live yet</h2><button type="button" className="icon-button" onClick={() => setNotLive(false)} aria-label="Close"><Icon name="close" /></button></div>
        <p>This bill was not saved. OTP messages to customers aren’t set up yet, so bills can’t be made here for now.</p>
        <p className="muted small">You can still find customers, see their past visits, add services and check the total.</p>
        <button type="button" className="btn primary" onClick={() => setNotLive(false)}>OK</button>
      </div>
    </Dialog>}
    {loadError && <div className="error" role="alert">{loadError.message}<button type="button" className="link" onClick={() => { void people.mutate(); void catalog.mutate(); void profile.mutate(); }}>Try again</button></div>}

    <div className="dg-bill">
      <div className="dg-bill-main">
        <section className="cb-pane dg-card" aria-label="Client and items">
          <div className="dg-bill-head">
            <div className="dg-find"><label>Client<span className="dg-group"><span>+91</span><input required autoComplete="off" maxLength={80} value={client} placeholder="Search by name or mobile"
              onChange={(e) => { setClient(e.target.value); setPicked(null); setTypedName(null); }} /></span></label>
              {found.length > 0 && <ul className="inv-matches" aria-label="Matching clients">{found.slice(0, 6).map((f) => <li key={f.id}><button type="button"
                onClick={() => { setClient(f.phone || f.name); setTypedName(f.name); setPicked(f.id); }}><span><b>{f.name}</b></span><span className="db-num">{f.phone || 'No mobile'}</span></button></li>)}</ul>}
            </div>
            <label>Date<input type="date" required value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} /></label>
            {sites.length > 1 && <label>Branch<select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <option value="">Choose a branch</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>}
            <label>Invoice number<span className="dg-group"><span>{invoiceNumber(date || todayLocal(), 0).replace(/\/\d+$/, '')}</span><input disabled value="On saving" /></span></label>
          </div>
          {lines.length > 0 ? <ul className="inv-lines">{lines.map(lineRow)}</ul> : <p className="dg-empty"><ClipboardIcon size={24} />Select and add items from the list below</p>}
        </section>

        <div className="dg-bill-low">
          <section className="cb-pane dg-card" aria-label="Add an item">
            <div className="dg-pick">
              <select aria-label="Type of item" value={kind} onChange={(e) => setKind(e.target.value as LineKind)}>{(['service', 'retail', 'product', 'package', 'other'] as const).map((k) => <option key={k} value={k}>{KIND[k].label}</option>)}</select>
              <select aria-label="Staff" value={worker} onChange={(e) => setWorker(e.target.value)}><option value="">Select staff</option>{staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              <input type="search" aria-label="Find an item" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={onSearchKey} autoComplete="off" placeholder={kind === 'service' ? 'Search services' : KIND[kind].placeholder} />
            </div>
            {kind === 'service' && matches.length > 0 && <ul className="inv-matches" aria-label="Matching services">
              {matches.map((s, i) => <li key={`${s.category}-${s.name}-${i}`}><button type="button" onClick={() => add('service', s)}>
                <span><b>{s.name}</b><span className="small muted">{s.category}{s.minutes ? ` · ${s.minutes} min` : ''}</span></span><span className="db-num">{money(s.pricePaise)}</span>
              </button></li>)}
            </ul>}
            {(kind !== 'service' || (search.trim() && matches.length === 0)) && <button type="button" className="link inv-add" onClick={() => add(kind)}><Icon name="plus" size={14} />{search.trim() ? `Add “${search.trim()}”` : `Add ${KIND[kind].label.toLowerCase()}`}</button>}
            <label>Note on the invoice<input maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" /></label>
          </section>
          <section className="cb-pane dg-card" aria-label="Totals">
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

          </section>
        </div>
      </div>

      <aside className="cb-pane dg-card dg-bill-side" aria-label="Client and payment">
        <div className="dg-facts">
          <label><b>Name:</b><input required maxLength={80} autoComplete="off" value={name} onChange={(e) => setTypedName(e.target.value)} /></label>
          <p><b>Visits this year:</b> {number && lookup.data ? visits.length : ''}</p>
          <p><b>Last visit:</b> {visits[0] ? shortDate(visits[0].date) : ''}</p>
          <p><b>Due from before:</b> {number && lookup.data ? money(owed) : ''}</p>
          {picked !== null && <p><a className="link inline" href={clientHref(picked)} target="_blank" rel="noopener">See past record</a></p>}
        </div>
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
        <button className="btn primary dg-save-small" disabled={!canSave}>{saveLabel}</button>
      </aside>
    </div>
  </form>;
}
