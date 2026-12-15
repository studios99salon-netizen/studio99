'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import {
  KIND, PAYMENT_LABEL, PAYMENT_METHODS, STATUS_LABEL, gstHalves, halfRate, invoiceText, money, paiseFrom, type Invoice, type InvoiceLine, type InvoiceProfile,
  type LineKind, type PaymentMethod,
} from '../../invoices';
import { DashHeader } from './parts';
import { INVOICES, NEW_INVOICE, shortDate } from './Invoices';

const qty = (n: number) => (n === 1 ? '1' : String(n));
/** The type column of the printed invoice, as Dingg prints it. */
const TYPE: Record<LineKind, string> = { service: 'Service', retail: 'Product', product: 'Used', package: 'Package', other: 'Other' };
const when = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

/** One invoice as the customer gets it: printed, saved as a PDF from the print dialog, or sent on WhatsApp. */
export default function InvoiceView() {
  const id = Number(useSearchParams().get('id'));
  const valid = Number.isSafeInteger(id) && id > 0;
  const { data, error, mutate } = useSWR<{ invoice: Invoice; profile: InvoiceProfile }, ApiError>(valid ? `/api/admin/invoices/${id}` : null);
  const [dialog, setDialog] = useState<'cancel' | 'pay' | null>(null);
  const back = <Link className="db-back print-hide" href={INVOICES}><Icon name="arrow" size={16} />All invoices</Link>;

  if (!valid || error?.status === 404) return <div className="db-page">{back}<DashHeader eyebrow="Invoice" title="Not found" /><p className="muted">This invoice doesn’t exist. Pick one from the Invoices list.</p></div>;
  if (error && !data) return <div className="db-page">{back}<div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div></div>;
  if (!data) return <div className="db-page" role="status" aria-label="Loading invoice">{back}
    {Array.from({ length: 6 }, (_, i) => <p key={i} aria-hidden="true"><span className="skeleton sk-line" style={{ width: `${70 - i * 8}%` }} /></p>)}
  </div>;

  const { invoice: inv, profile } = data;
  // Charged items first, then what was used on the customer, numbered down the page as Dingg prints them.
  const order: LineKind[] = ['service', 'retail', 'package', 'other', 'product'];
  const lines = [...inv.lines].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const whatsapp = inv.customerPhone ? `https://wa.me/91${inv.customerPhone}?text=${encodeURIComponent(invoiceText(inv, profile))}` : null;
  const due = !inv.voided && inv.duePaise > 0;

  return <div className="db-page">
    {back}
    <div className="print-hide">
      <DashHeader eyebrow={`${inv.customerName} · ${shortDate(inv.date)} · ${STATUS_LABEL[inv.status]}`} title={inv.number}>
        {!inv.voided && <button className="link danger" onClick={() => setDialog('cancel')}>Cancel invoice</button>}
        <Link className="link" href={NEW_INVOICE}>New invoice</Link>
        {whatsapp && !inv.voided && <a className="btn secondary compact" href={whatsapp} target="_blank" rel="noopener noreferrer"><Icon name="message" size={16} />Send on WhatsApp</a>}
        {due
          ? <button className="btn primary compact" onClick={() => setDialog('pay')}>Take payment · {money(inv.duePaise)}</button>
          : <button className="btn primary compact" onClick={() => window.print()}><Icon name="doc" size={16} />Print or save PDF</button>}
        {due && <button className="link" onClick={() => window.print()}>Print or save PDF</button>}
      </DashHeader>
      {inv.voided && <p className="error" role="status">Cancelled by {inv.voided.by} on {new Date(inv.voided.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}: {inv.voided.reason}. It no longer counts in sales.</p>}
      {due && <p className="notice info" role="status">{money(inv.duePaise)} is still due on this invoice{inv.paidPaise > 0 ? `, after ${money(inv.paidPaise)} paid` : ''}.</p>}
    </div>

    <article className="inv-sheet" aria-label={`Invoice ${inv.number}`}>
      <header className="inv-sheet-head">
        <div>
          <p className="muted small">{profile.gstin ? 'Tax invoice' : 'Invoice'}</p>
          <p className="inv-salon">{profile.name}</p>
          {profile.address && <p className="muted small inv-pre">{profile.address}</p>}
          {profile.gstin && <p className="muted small">GSTIN {profile.gstin}</p>}
          {(profile.phone || inv.branch) && <p className="muted small">{[inv.branch, profile.phone && `Contact ${profile.phone}`].filter(Boolean).join(' · ')}</p>}
        </div>
        <dl className="inv-meta">
          <div><dt>Invoice</dt><dd>{inv.number}</dd></div>
          <div><dt>Date</dt><dd>{shortDate(inv.date)}</dd></div>
          {inv.status !== 'paid' && <div><dt>Status</dt><dd className={inv.voided ? 'inv-void' : ''}>{STATUS_LABEL[inv.status]}</dd></div>}
        </dl>
      </header>

      <section className="inv-billed" aria-label="Customer">
        <span className="muted small">Billed to</span>
        <p><b>{inv.customerName}</b>{inv.customerPhone && <span className="muted"> · {inv.customerPhone.replace(/(\d{5})(\d{5})/, '$1 $2')}</span>}</p>
      </section>

      <LineTable lines={lines} />

      <dl className="inv-sheet-totals">
        <div><dt>Subtotal</dt><dd>{money(inv.subtotalPaise)}</dd></div>
        {inv.discountPaise > 0 && <>
          <div><dt>Discount{inv.billDiscountPercent ? ` (${inv.billDiscountPercent}% on the bill)` : ''}</dt><dd>−{money(inv.discountPaise)}</dd></div>
          <div><dt>Net</dt><dd>{money(inv.netPaise)}</dd></div>
        </>}
        {inv.taxes.flatMap((t) => {
          const [c, s] = gstHalves(t.taxPaise);
          const note = t.included ? ' (in price)' : '';
          return [<div key={`c${t.percent}${t.included}`}><dt>CGST {halfRate(t.percent)}%{note}</dt><dd>{money(c)}</dd></div>,
            <div key={`s${t.percent}${t.included}`}><dt>SGST {halfRate(t.percent)}%{note}</dt><dd>{money(s)}</dd></div>];
        })}
        <div className="inv-grand"><dt>Grand total</dt><dd>{money(inv.totalPaise)}</dd></div>
        {inv.payments.map((p, i) => <div key={i}><dt>Paid · {p.note ?? PAYMENT_LABEL[p.method]}</dt><dd>{money(p.amountPaise)}</dd></div>)}
        {!inv.voided && inv.duePaise > 0 && <div><dt>Balance due</dt><dd>{money(inv.duePaise)}</dd></div>}
      </dl>

      {inv.notes && <p className="small inv-pre">{inv.notes}</p>}
      <footer className="inv-sheet-foot muted small">
        {profile.footer && <p>{profile.footer}</p>}
        <p>Generated by {inv.createdBy} on {when(inv.createdAt)}</p>
        {inv.payments.length > 1 && <p className="print-hide">Payments: {inv.payments.map((p) => `${p.note ?? PAYMENT_LABEL[p.method]} ${money(p.amountPaise)} on ${when(p.at)} by ${p.by}`).join('; ')}</p>}
      </footer>
    </article>

    {dialog === 'cancel' && <CancelDialog invoice={inv} onClose={() => setDialog(null)} onDone={() => { setDialog(null); void mutate(); }} />}
    {dialog === 'pay' && <PayDialog invoice={inv} onClose={() => setDialog(null)} onDone={() => { setDialog(null); void mutate(); }} />}
  </div>;
}

/** Every line in one table, with Dingg's columns: #, type, item, rate, quantity, price, discount and amount. */
function LineTable({ lines }: { lines: InvoiceLine[] }) {
  return <table className="inv-table">
    <caption className="sr-only">Items</caption>
    <thead><tr>
      <th scope="col">#</th><th scope="col">Type</th><th scope="col">Item</th><th scope="col" className="num">Rate</th><th scope="col" className="num">Qty</th>
      <th scope="col" className="num">Price</th><th scope="col" className="num">Discount</th><th scope="col" className="num">Amount</th>
    </tr></thead>
    <tbody>{lines.map((l, i) => <tr key={i}>
      <td>{i + 1}</td>
      <td>{TYPE[l.kind]}</td>
      <td>{l.name}{l.employeeName && <span className="inv-who print-hide">{KIND[l.kind].who} {l.employeeName}</span>}</td>
      <td className="num">{money(l.pricePaise)}</td>
      <td className="num">{qty(l.quantity)}</td>
      <td className="num">{money(l.pricePaise * l.quantity)}</td>
      <td className="num">{l.discountPaise ? `−${money(l.discountPaise)}` : money(0)}</td>
      <td className="num">{l.amountPaise === 0 && l.kind === 'product' ? <span className="muted">Not charged</span> : money(l.amountPaise)}</td>
    </tr>)}</tbody>
  </table>;
}

/** Takes what is still owed on a bill, by one method; a split is two payments, one after the other. */
function PayDialog({ invoice, onClose, onDone }: { invoice: Invoice; onClose: () => void; onDone: () => void }) {
  const [method, setMethod] = useState<PaymentMethod>('upi');
  const [amount, setAmount] = useState(String(invoice.duePaise / 100));
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const paise = paiseFrom(amount);
    if (!paise) { setFailure('Enter the amount paid in rupees, such as 500.'); return; }
    if (paise > invoice.duePaise) { setFailure(`Only ${money(invoice.duePaise)} is due.`); return; }
    setBusy(true); setFailure(null);
    try {
      await api(`/api/admin/invoices/${invoice.id}/payments`, { method: 'POST', body: JSON.stringify({ method, amountPaise: paise }) });
      onDone();
    } catch (err) { setFailure((err as ApiError).message); setBusy(false); }
  };
  return <Dialog label="Take payment" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={submit}>
      <div className="section-heading"><h2>Take payment</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p className="muted small">{money(invoice.duePaise)} is due on {invoice.number} for {invoice.customerName}. For a split, take one part now and the rest after.</p>
      <div className="db-filters" role="group" aria-label="Paid by">
        {PAYMENT_METHODS.map((m) => <button type="button" key={m} className={method === m ? 'active' : ''} aria-pressed={method === m} onClick={() => setMethod(m)}>{PAYMENT_LABEL[m]}</button>)}
      </div>
      <label>Amount ₹<input inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      {failure && <p className="error" role="alert">{failure}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : `Take ${paiseFrom(amount) ? money(paiseFrom(amount)!) : 'payment'} by ${PAYMENT_LABEL[method]}`}</button>
    </form>
  </Dialog>;
}

function CancelDialog({ invoice, onClose, onDone }: { invoice: Invoice; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setFailure(null);
    try {
      await api(`/api/admin/invoices/${invoice.id}/void`, { method: 'POST', body: JSON.stringify({ reason }) });
      onDone();
    } catch (err) { setFailure((err as ApiError).message); setBusy(false); }
  };
  return <Dialog label="Cancel invoice" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={submit}>
      <div className="section-heading"><h2>Cancel {invoice.number}?</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p className="muted small">The invoice stays on record, marked cancelled, and stops counting in sales. Its number isn’t used again. Make a new invoice if the bill was wrong.</p>
      <label>Reason<input required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Such as: entered twice" /></label>
      {failure && <p className="error" role="alert">{failure}</p>}
      <button className="btn danger" disabled={busy}>{busy ? 'Cancelling…' : 'Cancel invoice'}</button>
      <button type="button" className="btn secondary" disabled={busy} onClick={onClose}>Keep it</button>
    </form>
  </Dialog>;
}
