'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, apiFetch } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { PAYMENT_LABEL, STATUS_LABEL, money, paiseFrom, readPriceList, serviceRows, type InvoiceList, type InvoiceProfile, type Service } from '../../invoices';
import { readSpreadsheet } from '../../spreadsheet';
import { DownloadIcon } from './icons';
import { quantity, rupees } from './parts';

export const INVOICES = '/dashboard/invoices/';
export const invoiceHref = (id: number) => `${INVOICES}view/?id=${id}`;
export const NEW_INVOICE = `${INVOICES}new/`;
export const shortDate = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const shift = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

type Preset = 'today' | 'yesterday' | 'month' | 'all' | 'custom';

/** Every invoice in a date range, with the period's sales and what each employee brought in. */
export default function Invoices() {
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [preset, setPreset] = useState<Preset>('month');
  const [query, setQuery] = useState('');
  const [dueOnly, setDueOnly] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const params = new URLSearchParams({ ...(preset === 'all' ? { period: 'all' } : range ?? {}), ...(query.trim() ? { q: query.trim() } : {}), ...(dueOnly ? { status: 'due' } : {}) }).toString();
  const { data, error, mutate, isLoading } = useSWR<InvoiceList, ApiError>(`/api/admin/invoices${params ? `?${params}` : ''}`, { keepPreviousData: true });
  const today = data?.today ?? '';

  const choose = (p: Preset) => {
    setPreset(p);
    if (!today) return;
    if (p === 'today') setRange({ from: today, to: today });
    if (p === 'yesterday') setRange({ from: shift(today, -1), to: shift(today, -1) });
    if (p === 'month' || p === 'all') setRange(null);
    // Leaving "All dates" for a custom range starts from this month, not from the first bill ever.
    if (p === 'custom' && preset === 'all') setRange({ from: `${today.slice(0, 8)}01`, to: today });
  };
  // A bill can be from any date, so a search looks through all of them unless a period was picked.
  const search = (q: string) => {
    setQuery(q);
    if (q.trim() && preset === 'month') choose('all');
    if (!q.trim() && preset === 'all') choose('month');
  };

  const exportCsv = async () => {
    if (!data || exporting) return;
    setExporting(true);
    try {
      const blob = await (await apiFetch(`/api/admin/invoices.csv?${preset === 'all' ? 'period=all' : `from=${data.from}&to=${data.to}`}`)).blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = preset === 'all' ? `invoices-all-to-${data.to}.csv` : `invoices-${data.from}-to-${data.to}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (err) { setNotice((err as ApiError).message); } finally { setExporting(false); }
  };

  const t = data?.totals;
  const period = preset === 'all' ? 'all dates' : data ? (data.from === data.to ? shortDate(data.from) : `${shortDate(data.from)} to ${shortDate(data.to)}`) : '';

  return <div className="db-page">
    <h1 className="sr-only">Previous invoices</h1>
    <div className="cb-pane dg-card">
      <div className="dg-toolbar">
        <label className="db-search dg-search"><span className="sr-only">Search invoices</span><input type="search" placeholder="Search by name, mobile or invoice no." value={query} onChange={(e) => search(e.target.value)} /></label>
        <select className="db-select" aria-label="Period" value={preset} onChange={(e) => choose(e.target.value as Preset)}>
          <option value="today">Today</option><option value="yesterday">Yesterday</option><option value="month">This month</option><option value="all">All dates</option><option value="custom">Custom range</option>
        </select>
        <select className="db-select" aria-label="Show" value={dueOnly ? 'due' : 'all'} onChange={(e) => setDueOnly(e.target.value === 'due')}>
          <option value="all">All invoices</option><option value="due">Due only</option>
        </select>
        <button className="dg-export dg-end" onClick={() => void exportCsv()} disabled={!data || exporting}><DownloadIcon size={13} />{exporting ? 'Preparing…' : 'Export'}</button>
      </div>
      {preset === 'custom' && data && <div className="when-fields two inv-range">
        <label>From<input type="date" value={data.from} max={data.to} onChange={(e) => e.target.value && setRange({ from: e.target.value, to: data.to })} /></label>
        <label>To<input type="date" value={data.to} min={data.from} max={today} onChange={(e) => e.target.value && setRange({ from: data.from, to: e.target.value })} /></label>
      </div>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}

      <dl className="dg-tiles" aria-label={`Totals, ${period}`}>
        {[
          ['Invoice total', t && rupees(t.totalPaise)], ['Collection', t && rupees(t.collectedPaise)], ['Due', t && rupees(t.duePaise)],
          ...(t?.byMethod ?? []).map((m) => [PAYMENT_LABEL[m.method], rupees(m.amountPaise)]),
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}
        <div className="plain"><dt>Bills</dt><dd>{t ? quantity.format(t.count) : '—'}</dd></div>
        <div className="plain"><dt>Cancelled</dt><dd>{t ? quantity.format(t.cancelled) : '—'}</dd></div>
      </dl>

      <div className="db-table-wrap" aria-busy={isLoading}>
        <table className="db-table db-stack">
          <caption className="sr-only">Invoices, {period}</caption>
          <thead><tr>
            <th scope="col">Invoice no.</th><th scope="col">Date</th><th scope="col">Client</th><th scope="col">Mobile</th><th scope="col">Items</th>
            <th scope="col" className="num">Total</th><th scope="col" className="num">Current due</th><th scope="col">Payment</th><th scope="col">Status</th>
          </tr></thead>
          <tbody>
            {!data && !error && Array.from({ length: 5 }, (_, i) => <tr key={i} aria-hidden="true"><td colSpan={9}><span className="skeleton sk-line" style={{ width: `${70 - i * 8}%` }} /></td></tr>)}
            {data?.invoices.map((inv) => <tr key={inv.id} className={inv.voided ? 'inactive' : ''}>
              <th scope="row" className="dg-number"><Link className="link inline" href={invoiceHref(inv.id)}>{inv.number}</Link></th>
              <td data-label="Date">{shortDate(inv.date)}</td>
              <td data-label="Client">{inv.customerName}</td>
              <td data-label="Mobile">{inv.customerPhone || '—'}</td>
              <td data-label="Items" className="db-wide inv-cell-wrap">{inv.services.slice(0, 2).join(', ')}{inv.services.length > 2 && <span className="muted"> +{inv.services.length - 2} more</span>}</td>
              <td data-label="Total" className="num">{inv.voided ? <s className="muted">{money(inv.totalPaise)}</s> : money(inv.totalPaise)}</td>
              <td data-label="Current due" className="num">{money(inv.voided ? 0 : inv.duePaise)}</td>
              <td data-label="Payment">{inv.payments.map((m) => PAYMENT_LABEL[m]).join(' + ') || '—'}</td>
              <td data-label="Status"><span className={`pill ${inv.status === 'paid' ? 'green' : inv.status === 'part' ? '' : 'red'}`}>{STATUS_LABEL[inv.status]}</span></td>
            </tr>)}
          </tbody>
        </table>
        {data && data.invoices.length === 0 && <p className="dg-empty">{dueOnly ? 'Nothing is due on invoices in this period.' : query ? 'No invoice matches this search.' : 'No invoices in this period yet.'}</p>}
        {data && t && t.count + t.cancelled > data.invoices.length && <p className="small muted db-hint">Showing the latest {data.invoices.length}. Export has every invoice in the period.</p>}
      </div>
    </div>
  </div>;
}

/** The services the invoice form offers, with their prices. The owner replaces it by importing their sheet. */
export function PriceListDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (message: string) => void }) {
  const { data, error } = useSWR<{ services: Service[]; custom: boolean }, ApiError>('/api/admin/services');
  const [pending, setPending] = useState<{ services: Service[]; skipped: number; file: string } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const running = useRef(false);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setFailure(null);
    try {
      setPending({ ...readPriceList(await readSpreadsheet(file)), file: file.name });
    } catch (err) { setPending(null); setFailure((err as Error).message); }
  };
  const save = async (body: unknown, message: string) => {
    if (running.current) return;
    running.current = true; setBusy(true); setFailure(null);
    try {
      await api('/api/admin/services', { method: 'PUT', body: JSON.stringify(body) });
      onSaved(message);
    } catch (err) { setFailure((err as ApiError).message); } finally { running.current = false; setBusy(false); }
  };

  const shown = pending?.services ?? data?.services ?? [];
  const f = filter.trim().toLowerCase();
  const visible = f ? shown.filter((s) => `${s.category} ${s.name}`.toLowerCase().includes(f)) : shown;

  return <Dialog label="Price list" className="inv-dialog" onClose={onClose} dismissible={!busy}>
    <div className="dialog-form db-dialog-wide">
      <div className="section-heading"><h2>Price list</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p className="muted small">{pending
        ? `${pending.services.length} services from ${pending.file}${pending.skipped ? `. ${pending.skipped} rows without a name or price were left out` : ''}. Check them, then use this list.`
        : data ? `${data.services.length} services${data.custom ? ', imported by you' : ', from the salon’s service sheet'}. The invoice form offers these; the price can still be changed on each invoice.` : 'Loading the price list…'}</p>
      {error && <p className="error" role="alert">{error.message}</p>}
      <label className="db-import-file">Import a spreadsheet (Excel or CSV) with “Service Name” and “Service Price” columns
        <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(e) => void pick(e.target.files?.[0])} />
      </label>
      <label className="db-search inv-wide-search"><span className="sr-only">Search services</span><input type="search" placeholder="Search services" value={filter} onChange={(e) => setFilter(e.target.value)} /></label>
      <div className="db-table-wrap inv-price-scroll"><table className="db-table">
        <caption className="sr-only">Services and prices</caption>
        <thead><tr><th scope="col">Service</th><th scope="col">Category</th><th scope="col" className="num">Minutes</th><th scope="col" className="num">Price</th></tr></thead>
        <tbody>{visible.map((s, i) => <tr key={`${s.category}-${s.name}-${i}`}>
          <td className="inv-cell-wrap">{s.name}</td><td className="muted inv-cell-wrap">{s.category || '—'}</td>
          <td className="num">{s.minutes || '—'}</td><td className="num">{rupees(s.pricePaise)}</td>
        </tr>)}</tbody>
      </table></div>
      {failure && <p className="error" role="alert">{failure}</p>}
      {pending
        ? <><button className="btn primary" disabled={busy} onClick={() => void save({ services: serviceRows(pending.services) }, `Price list saved: ${pending.services.length} services.`)}>{busy ? 'Saving…' : `Use these ${pending.services.length} services`}</button>
          <button className="btn secondary" disabled={busy} onClick={() => setPending(null)}>Cancel</button></>
        : data?.custom && <button className="link" disabled={busy} onClick={() => void save({ reset: true }, 'Back to the salon’s built-in price list.')}>Go back to the built-in price list</button>}
    </div>
  </Dialog>;
}

/** The salon's name, address, phone, GSTIN and GST rate, printed on every invoice. */
export function ProfileDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { data, error } = useSWR<{ profile: InvoiceProfile }, ApiError>('/api/admin/invoice-profile');
  return <Dialog label="Invoice details" onClose={onClose}>
    {data ? <ProfileForm profile={data.profile} onClose={onClose} onSaved={onSaved} />
      : <div className="dialog-form"><div className="section-heading"><h2>Invoice details</h2></div>{error ? <p className="error" role="alert">{error.message}</p> : <p className="muted" role="status">Loading…</p>}</div>}
  </Dialog>;
}

function ProfileForm({ profile, onClose, onSaved }: { profile: InvoiceProfile; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ ...profile, taxPercent: String(profile.taxPercent), productTaxPercent: String(profile.productTaxPercent) });
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const tax = paiseFrom(form.taxPercent || '0');
    const productTax = paiseFrom(form.productTaxPercent || '0');
    if (tax === null || productTax === null) { setFailure('Enter GST as a number, such as 5 or 18, or 0 for none.'); return; }
    setBusy(true); setFailure(null);
    try {
      await api('/api/admin/invoice-profile', { method: 'PUT', body: JSON.stringify({ ...form, taxPercent: tax / 100, productTaxPercent: productTax / 100 }) });
      onSaved();
    } catch (err) { setFailure((err as ApiError).message); } finally { setBusy(false); }
  };
  return <form className="dialog-form" onSubmit={save}>
    <div className="section-heading"><h2>Invoice details</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
    <p className="muted small">Printed at the top and bottom of every invoice. Changes apply to new invoices.</p>
    <label>Salon name<input required maxLength={80} value={form.name} onChange={set('name')} /></label>
    <label>Address<textarea rows={2} maxLength={200} value={form.address} onChange={set('address')} /></label>
    <div className="when-fields two">
      <label>Phone<input type="tel" maxLength={40} value={form.phone} onChange={set('phone')} /></label>
      <label>GSTIN<input maxLength={15} value={form.gstin} placeholder="Leave empty if not registered" onChange={set('gstin')} /></label>
    </div>
    <div className="when-fields two">
      <label>GST on services (%)<input inputMode="decimal" value={form.taxPercent} onChange={set('taxPercent')} />
        </label>
      <label>GST on products (%)<input inputMode="decimal" value={form.productTaxPercent} onChange={set('productTaxPercent')} />
        </label>
    </div>
    <div className="when-fields two">
      <label className="check"><input type="checkbox" checked={form.serviceTaxIncluded} onChange={(e) => setForm((f) => ({ ...f, serviceTaxIncluded: e.target.checked }))} />Service prices already include GST</label>
      <label className="check"><input type="checkbox" checked={form.productTaxIncluded} onChange={(e) => setForm((f) => ({ ...f, productTaxIncluded: e.target.checked }))} />Product prices already include GST</label>
    </div>
    <p className="small muted">As in Dingg: 5% added to services, 18% already in product prices. Use 0 if the salon isn’t registered for GST. Packages and other charges follow services.</p>
    <label>Note at the bottom<input maxLength={200} value={form.footer} onChange={set('footer')} /></label>
    {failure && <p className="error" role="alert">{failure}</p>}
    <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
  </form>;
}
