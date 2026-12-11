'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { KIND, PAYMENT_LABEL, invoiceText, money, type LineKind, type Invoice, type InvoiceLine, type InvoiceProfile } from '../../invoices';
import { DashHeader } from './parts';
import { INVOICES, NEW_INVOICE, shortDate } from './Invoices';

const qty = (n: number) => (n === 1 ? '1' : String(n));

/** One invoice as the customer gets it: printed, saved as a PDF from the print dialog, or sent on WhatsApp. */
export default function InvoiceView() {
  const id = Number(useSearchParams().get('id'));
  const valid = Number.isSafeInteger(id) && id > 0;
  const { data, error, mutate } = useSWR<{ invoice: Invoice; profile: InvoiceProfile }, ApiError>(valid ? `/api/admin/invoices/${id}` : null);
  const [cancelling, setCancelling] = useState(false);
  const back = <Link className="db-back print-hide" href={INVOICES}><Icon name="arrow" size={16} />All invoices</Link>;

  if (!valid || error?.status === 404) return <div className="db-page">{back}<DashHeader eyebrow="Invoice" title="Not found" /><p className="muted">This invoice doesn’t exist. Pick one from the Invoices list.</p></div>;
  if (error && !data) return <div className="db-page">{back}<div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div></div>;
  if (!data) return <div className="db-page" role="status" aria-label="Loading invoice">{back}
    {Array.from({ length: 6 }, (_, i) => <p key={i} aria-hidden="true"><span className="skeleton sk-line" style={{ width: `${70 - i * 8}%` }} /></p>)}
  </div>;

  const { invoice: inv, profile } = data;
  // Charged items first, then what was used on the customer.
  const groups = (['service', 'retail', 'package', 'other', 'product'] as LineKind[])
    .map((kind) => ({ kind, lines: inv.lines.filter((l) => l.kind === kind) })).filter((g) => g.lines.length);
  const whatsapp = inv.customerPhone ? `https://wa.me/91${inv.customerPhone}?text=${encodeURIComponent(invoiceText(inv, profile))}` : null;

  return <div className="db-page">
    {back}
    <div className="print-hide">
      <DashHeader eyebrow={`${inv.customerName} · ${shortDate(inv.date)}`} title={inv.number}>
        {!inv.voided && <button className="link danger" onClick={() => setCancelling(true)}>Cancel invoice</button>}
        <Link className="link" href={NEW_INVOICE}>New invoice</Link>
        {whatsapp && !inv.voided && <a className="btn secondary compact" href={whatsapp} target="_blank" rel="noopener noreferrer"><Icon name="message" size={16} />Send on WhatsApp</a>}
        <button className="btn primary compact" onClick={() => window.print()}><Icon name="doc" size={16} />Print or save PDF</button>
      </DashHeader>
      {inv.voided && <p className="error" role="status">Cancelled by {inv.voided.by} on {new Date(inv.voided.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}: {inv.voided.reason}. It no longer counts in sales.</p>}
    </div>

    <article className="inv-sheet" aria-label={`Invoice ${inv.number}`}>
      <header className="inv-sheet-head">
        <div>
          <p className="inv-salon">{profile.name}</p>
          {profile.address && <p className="muted small inv-pre">{profile.address}</p>}
          {(profile.phone || inv.branch) && <p className="muted small">{[inv.branch, profile.phone].filter(Boolean).join(' · ')}</p>}
          {profile.gstin && <p className="muted small">GSTIN {profile.gstin}</p>}
        </div>
        <dl className="inv-meta">
          <div><dt>{profile.gstin ? 'Tax invoice' : 'Invoice'}</dt><dd>{inv.number}</dd></div>
          <div><dt>Date</dt><dd>{shortDate(inv.date)}</dd></div>
          {inv.voided && <div><dt>Status</dt><dd className="inv-void">Cancelled</dd></div>}
        </dl>
      </header>

      <section className="inv-billed" aria-label="Customer">
        <span className="muted small">Billed to</span>
        <p><b>{inv.customerName}</b>{inv.customerPhone && <span className="muted"> · {inv.customerPhone.replace(/(\d{5})(\d{5})/, '$1 $2')}</span>}</p>
      </section>

      {groups.map((g) => <LineTable key={g.kind} kind={g.kind} lines={g.lines} />)}

      <dl className="inv-sheet-totals">
        <div><dt>Subtotal</dt><dd>{money(inv.subtotalPaise)}</dd></div>
        {inv.discountPaise > 0 && <div><dt>Discount</dt><dd>−{money(inv.discountPaise)}</dd></div>}
        {inv.taxPaise > 0 && <>
          <div><dt>CGST {inv.taxPercent / 2}%</dt><dd>{money(Math.floor(inv.taxPaise / 2))}</dd></div>
          <div><dt>SGST {inv.taxPercent / 2}%</dt><dd>{money(inv.taxPaise - Math.floor(inv.taxPaise / 2))}</dd></div>
        </>}
        <div className="inv-grand"><dt>Total</dt><dd>{money(inv.totalPaise)}</dd></div>
        <div><dt>Paid by</dt><dd>{PAYMENT_LABEL[inv.payment]}</dd></div>
      </dl>

      {inv.notes && <p className="small inv-pre">{inv.notes}</p>}
      <footer className="inv-sheet-foot muted small">
        {profile.footer && <p>{profile.footer}</p>}
        <p className="print-hide">Made by {inv.createdBy} on {new Date(inv.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</p>
      </footer>
    </article>

    {cancelling && <CancelDialog invoice={inv} onClose={() => setCancelling(false)} onDone={() => { setCancelling(false); void mutate(); }} />}
  </div>;
}

function LineTable({ kind, lines }: { kind: LineKind; lines: InvoiceLine[] }) {
  return <table className="inv-table">
    <caption>{KIND[kind].plural}</caption>
    <thead><tr><th scope="col">{KIND[kind].label}</th><th scope="col">{KIND[kind].who}</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Rate</th><th scope="col" className="num">Amount</th></tr></thead>
    <tbody>{lines.map((l, i) => <tr key={i}>
      <td>{l.name}{l.category && <span className="muted small inv-cat">{l.category}</span>}</td>
      <td>{l.employeeName ?? <span className="muted db-dash">—</span>}</td>
      <td className="num">{qty(l.quantity)}</td>
      <td className="num">{money(l.pricePaise)}</td>
      <td className="num">{l.amountPaise === 0 && l.kind === 'product' ? <span className="muted">Not charged</span> : money(l.amountPaise)}</td>
    </tr>)}</tbody>
  </table>;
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
