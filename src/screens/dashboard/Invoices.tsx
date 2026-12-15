'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, apiFetch } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { PAYMENT_LABEL, STATUS_LABEL, money, paiseFrom, readPriceList, serviceRows, type InvoiceList, type InvoiceProfile, type Service } from '../../invoices';
import { readSpreadsheet } from '../../spreadsheet';
import DinggImportDialog from './DinggImport';
import { DashHeader, PersonCell, Section, StatRow, quantity, rupees } from './parts';

export const INVOICES = '/dashboard/invoices/';
export const invoiceHref = (id: number) => `${INVOICES}view/?id=${id}`;
export const NEW_INVOICE = `${INVOICES}new/`;
export const shortDate = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const shift = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

type Preset = 'today' | 'yesterday' | 'month' | 'custom';

/** Every invoice in a date range, with the period's sales and what each employee brought in. */
export default function Invoices() {
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [preset, setPreset] = useState<Preset>('month');
  const [query, setQuery] = useState('');
  const [dueOnly, setDueOnly] = useState(false);
  const [dialog, setDialog] = useState<'prices' | 'details' | 'dingg' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const params = new URLSearchParams({ ...(range ?? {}), ...(query.trim() ? { q: query.trim() } : {}), ...(dueOnly ? { status: 'due' } : {}) }).toString();
  const { data, error, mutate, isLoading } = useSWR<InvoiceList, ApiError>(`/api/admin/invoices${params ? `?${params}` : ''}`, { keepPreviousData: true });
  const today = data?.today ?? '';

  const choose = (p: Preset) => {
    setPreset(p);
    if (!today) return;
    if (p === 'today') setRange({ from: today, to: today });
    if (p === 'yesterday') setRange({ from: shift(today, -1), to: shift(today, -1) });
    if (p === 'month') setRange(null);
  };

  const exportCsv = async () => {
    if (!data || exporting) return;
    setExporting(true);
    try {
      const blob = await (await apiFetch(`/api/admin/invoices.csv?from=${data.from}&to=${data.to}`)).blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `invoices-${data.from}-to-${data.to}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (err) { setNotice((err as ApiError).message); } finally { setExporting(false); }
  };

  const t = data?.totals;
  const period = data ? (data.from === data.to ? shortDate(data.from) : `${shortDate(data.from)} to ${shortDate(data.to)}`) : '';

  return <div className="db-page">
    <DashHeader eyebrow={period || 'Invoices'} title="Invoices">
      <button className="link" onClick={() => setDialog('prices')}>Price list</button>
      <button className="link" onClick={() => setDialog('details')}>Invoice details</button>
      <button className="link" onClick={() => setDialog('dingg')}>Import from Dingg</button>
      <button className="btn secondary compact" onClick={() => void exportCsv()} disabled={!data || exporting}><Icon name="doc" size={16} />{exporting ? 'Preparing…' : 'Export CSV'}</button>
      <Link className="btn primary compact" href={NEW_INVOICE}><Icon name="plus" size={16} />New invoice</Link>
    </DashHeader>

    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}

    <StatRow label="Sales in this period" stats={[
      { label: 'Sales', value: t ? rupees(t.totalPaise) : '—' },
      { label: 'Invoices', value: t ? quantity.format(t.count) : '—' },
      { label: 'Average bill', value: t?.count ? rupees(Math.round(t.totalPaise / t.count)) : '—' },
      { label: 'Services', value: t ? rupees(t.servicesPaise) : '—', note: 'Before discount' },
      { label: 'Products', value: t ? rupees(t.productsPaise) : '—', note: 'Before discount' },
      { label: 'Packages and other', value: t ? rupees(t.otherPaise ?? 0) : '—', note: 'Before discount' },
    ]} />
    <StatRow label="Payments in this period" stats={[
      { label: 'Collected', value: t ? rupees(t.collectedPaise) : '—' },
      { label: 'Due', value: t ? rupees(t.duePaise) : '—', note: t?.dueCount ? `On ${quantity.format(t.dueCount)} ${t.dueCount === 1 ? 'invoice' : 'invoices'}` : undefined, tone: t?.duePaise ? 'bad' as const : undefined },
      ...(t?.byMethod ?? []).slice(0, 4).map((m) => ({ label: PAYMENT_LABEL[m.method], value: rupees(m.amountPaise) })),
    ]} />

    <div className="db-toolbar">
      <div className="db-filters" role="group" aria-label="Period">
        {([['today', 'Today'], ['yesterday', 'Yesterday'], ['month', 'This month'], ['custom', 'Choose dates']] as const).map(([value, label]) =>
          <button key={value} className={preset === value ? 'active' : ''} aria-pressed={preset === value} onClick={() => choose(value)}>{label}</button>)}
      </div>
      {preset === 'custom' && data && <div className="when-fields two inv-range">
        <label>From<input type="date" value={data.from} max={data.to} onChange={(e) => e.target.value && setRange({ from: e.target.value, to: data.to })} /></label>
        <label>To<input type="date" value={data.to} min={data.from} max={today} onChange={(e) => e.target.value && setRange({ from: data.from, to: e.target.value })} /></label>
      </div>}
      <div className="db-filters" role="group" aria-label="Show">
        <button className={dueOnly ? '' : 'active'} aria-pressed={!dueOnly} onClick={() => setDueOnly(false)}>All</button>
        <button className={dueOnly ? 'active' : ''} aria-pressed={dueOnly} onClick={() => setDueOnly(true)}>Due only</button>
      </div>
      <label className="db-search"><span className="sr-only">Search invoices</span><input type="search" placeholder="Search by customer, phone or number" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
    </div>

    <div className="db-table-wrap" aria-busy={isLoading}>
      <table className="db-table db-stack">
        <caption className="sr-only">Invoices, {period}</caption>
        <thead><tr>
          <th scope="col">Customer</th><th scope="col">Invoice</th><th scope="col">Date</th><th scope="col">Items</th>
          <th scope="col">Done by</th><th scope="col">Payment</th><th scope="col" className="num">Total</th>
        </tr></thead>
        <tbody>
          {!data && !error && Array.from({ length: 5 }, (_, i) => <tr key={i} aria-hidden="true"><td colSpan={7}><span className="skeleton sk-line" style={{ width: `${70 - i * 8}%` }} /></td></tr>)}
          {data?.invoices.map((inv) => <tr key={inv.id} className={inv.voided ? 'inactive' : ''}>
            <th scope="row"><Link className="db-row-button" href={invoiceHref(inv.id)}><PersonCell person={{ name: inv.customerName }} meta={inv.customerPhone || 'No phone'} /></Link></th>
            <td data-label="Invoice" className="db-span2"><Link className="link inline" href={invoiceHref(inv.id)}>{inv.number}</Link>{inv.status !== 'paid' && <> <span className={`pill ${inv.status === 'part' ? '' : 'red'}`}>{STATUS_LABEL[inv.status]}</span></>}</td>
            <td data-label="Date">{shortDate(inv.date)}</td>
            <td data-label="Items" className="db-wide inv-cell-wrap">{inv.services.slice(0, 2).join(', ')}{inv.services.length > 2 && <span className="muted"> +{inv.services.length - 2} more</span>}</td>
            <td data-label="Done by" className="db-wide inv-cell-wrap">{inv.staff.join(', ') || <span className="muted db-dash">—</span>}</td>
            <td data-label="Payment">{inv.payments.map((m) => PAYMENT_LABEL[m]).join(' + ') || <span className="muted">Not paid</span>}{!inv.voided && inv.duePaise > 0 && inv.paidPaise > 0 && <span className="muted small"> · {money(inv.duePaise)} due</span>}</td>
            <td data-label="Total" className="num">{inv.voided ? <s className="muted">{money(inv.totalPaise)}</s> : money(inv.totalPaise)}</td>
          </tr>)}
        </tbody>
      </table>
      {data && data.invoices.length === 0 && <p className="muted db-empty">{dueOnly ? 'Nothing is due on invoices in this period.' : query ? 'No invoice matches this search.' : 'No invoices in this period yet. Make one with New invoice.'}</p>}
      {data && t && t.count + t.cancelled > data.invoices.length && <p className="small muted db-hint">Showing the latest {data.invoices.length}. Export CSV has every invoice in the period.</p>}
    </div>

    {data && data.byStaff.length > 0 && <Section label="Sales by employee" count={data.byStaff.length}>
      <div className="db-table-wrap"><table className="db-table db-stack">
        <caption className="sr-only">Services done and items sold by each employee, {period}</caption>
        <thead><tr><th scope="col">Employee</th><th scope="col" className="num">Services done</th><th scope="col" className="num">Amount, services and sales</th></tr></thead>
        <tbody>{data.byStaff.map((s) => <tr key={s.id ?? 'none'}>
          <th scope="row"><PersonCell person={{ name: s.name }} /></th>
          <td data-label="Services done" className="num">{quantity.format(s.services)}</td><td data-label="Amount" className="num">{rupees(s.amountPaise)}</td>
        </tr>)}</tbody>
      </table></div>
    </Section>}

    {dialog === 'prices' && <PriceListDialog onClose={() => setDialog(null)} onSaved={(m) => { setDialog(null); setNotice(m); }} />}
    {dialog === 'dingg' && <DinggImportDialog onClose={() => setDialog(null)} onDone={(m) => { setDialog(null); setNotice(m); void mutate(); }} />}
    {dialog === 'details' && <ProfileDialog onClose={() => setDialog(null)} onSaved={() => { setDialog(null); setNotice('Invoice details saved. New invoices use them.'); }} />}
  </div>;
}

/** The services the invoice form offers, with their prices. The owner replaces it by importing their sheet. */
function PriceListDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (message: string) => void }) {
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
function ProfileDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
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
