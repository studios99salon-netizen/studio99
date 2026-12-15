'use client';

import { useRef, useState } from 'react';
import useSWR from 'swr';
import { ApiError, api } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { IMPORT_BATCH, REPORT_LABEL, readDingg, type DinggImport, type Sheet } from '../../dingg';
import { money } from '../../invoices';
import { readSpreadsheet } from '../../spreadsheet';
import { StatRow, quantity } from './parts';

interface Imported { invoices: number; customers: number; from: string | null; to: string | null }

const day = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/**
 * Brings past bills and clients over from Dingg. The owner exports Dingg's reports, picks the files here and checks
 * what was read before anything is saved. Importing the same files again adds nothing twice.
 */
export default function DinggImportDialog({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const { data: before, mutate } = useSWR<Imported, ApiError>('/api/admin/import/dingg');
  const [files, setFiles] = useState<{ name: string; sheets: Sheet[] }[]>([]);
  const [read, setRead] = useState<DinggImport | null>(null);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const running = useRef(false);
  const busy = reading || progress !== null;

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setFailure(null); setReading(true);
    try {
      // Files picked later are added to the earlier ones (a file picked again replaces itself).
      const picked = await Promise.all([...list].map(async (f) => ({ name: f.name, sheets: await readSpreadsheet(f) })));
      const all = [...files.filter((f) => !picked.some((p) => p.name === f.name)), ...picked];
      const result = readDingg(all);
      if (!result.invoices.length && !result.customers.length) setFailure(result.problems[0] ?? 'Nothing in these files could be read.');
      else { setFiles(all); setRead(result); }
    } catch (err) { setFailure((err as Error).message); } finally { setReading(false); }
  };

  const run = async () => {
    if (!read || running.current) return;
    running.current = true; setFailure(null);
    let added = 0, skipped = 0, customers = 0, updated = 0;
    try {
      for (let i = 0; i < read.customers.length; i += IMPORT_BATCH.customers) {
        setProgress(`Customers: ${quantity.format(i)} of ${quantity.format(read.customers.length)}`);
        const r = await api<{ added: number; updated: number }>('/api/admin/import/dingg/customers', {
          method: 'POST', body: JSON.stringify({ customers: read.customers.slice(i, i + IMPORT_BATCH.customers) }),
        });
        customers += r.added; updated += r.updated;
      }
      for (let i = 0; i < read.invoices.length; i += IMPORT_BATCH.invoices) {
        setProgress(`Invoices: ${quantity.format(i)} of ${quantity.format(read.invoices.length)}`);
        const r = await api<{ added: number; skipped: number }>('/api/admin/import/dingg/invoices', {
          method: 'POST', body: JSON.stringify({ invoices: read.invoices.slice(i, i + IMPORT_BATCH.invoices) }),
        });
        added += r.added; skipped += r.skipped;
      }
      await mutate();
      const parts = [
        `${quantity.format(added)} invoices`, `${quantity.format(customers)} customers`,
      ];
      const already = skipped ? ` ${quantity.format(skipped)} invoices were already here.` : '';
      onDone(`Imported from Dingg: ${parts.join(' and ')}${updated ? `, ${quantity.format(updated)} customers updated` : ''}.${already}`);
    } catch (err) {
      // What came over so far stays; running the import again carries on where it stopped.
      setFailure(`${(err as ApiError).message}. ${quantity.format(added)} invoices and ${quantity.format(customers)} customers came over before this. Import again to carry on; nothing is added twice.`);
      await mutate();
    } finally { running.current = false; setProgress(null); }
  };

  const detailed = read?.invoices.filter((i) => i.detailed).length ?? 0;
  const recent = read ? read.invoices.slice(-12).reverse() : [];

  return <Dialog label="Import from Dingg" className="inv-dialog" onClose={onClose} dismissible={!busy}>
    <div className="dialog-form db-dialog-wide">
      <div className="section-heading"><h2>Import from Dingg</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      {!read && <>
        <p className="muted small">In Dingg, open Reports and export each of these as Full Report, CSV, then Export. Dingg lets a report cover up to a year (the item-wise one up to three months), so export one file per period and pick them all here.</p>
        <ul className="dingg-steps small">
          <li><strong>Invoice → Invoice Item wise</strong>: every bill with its services, products and who did them.</li>
          <li><strong>Invoice → Invoice</strong>: how each bill was paid.</li>
          <li><strong>Customer → New Customers</strong>: your clients.</li>
        </ul>
        {before && (before.invoices > 0 || before.customers > 0) && <p className="notice info small">Already here from Dingg: {quantity.format(before.invoices)} invoices ({day(before.from)} to {day(before.to)}) and {quantity.format(before.customers)} customers. Importing the same files again adds nothing twice.</p>}
        <label className="db-import-file">Choose the exported files (Excel or CSV); pick several at once
          <input type="file" multiple accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(e) => void pick(e.target.files)} />
        </label>
        {reading && <p className="muted small" role="status">Reading the files…</p>}
      </>}

      {read && <>
        <ul className="dingg-files small">{read.files.map((f) => <li key={f.name}>
          <span className="dingg-file-name">{f.name}</span>
          <span className="muted">{f.report ? `${REPORT_LABEL[f.report]} · ${quantity.format(f.rows)} rows` : 'Not read'}</span>
        </li>)}</ul>
        <label className="db-import-file">Add more files
          <input type="file" multiple accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(e) => { void pick(e.target.files); e.target.value = ''; }} />
        </label>
        {reading && <p className="muted small" role="status">Reading the files…</p>}
        <StatRow label="What will come over" stats={[
          { label: 'Invoices', value: quantity.format(read.invoices.length), note: read.from ? `${day(read.from)} to ${day(read.to)}` : undefined },
          { label: 'Sales', value: money(read.totalPaise), note: 'Cancelled bills left out' },
          { label: 'Customers', value: quantity.format(read.customers.length) },
        ]} />
        {read.invoices.length > 0 && detailed < read.invoices.length && <p className="notice info small">
          {detailed === 0 ? 'These bills come' : `${quantity.format(read.invoices.length - detailed)} of these bills come`} without their services and staff: add the Invoice Item wise report for the same dates to bring those over too. Without it each bill comes over as one line with its total.
        </p>}
        {read.problems.length > 0 && <details className="small">
          <summary>{read.problems.length === 50 ? '50 or more rows' : `${read.problems.length} ${read.problems.length === 1 ? 'row' : 'rows'}`} to check</summary>
          <ul className="dingg-problems">{read.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </details>}
        {recent.length > 0 && <div className="db-table-wrap inv-price-scroll"><table className="db-table">
          <caption className="sr-only">The latest bills in these files</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Invoice</th><th scope="col">Customer</th><th scope="col">Paid by</th><th scope="col" className="num">Total</th></tr></thead>
          <tbody>{recent.map((i) => <tr key={i.number}>
            <td>{day(i.date)}</td><td>{i.number}</td><td className="inv-cell-wrap">{i.customerName}</td>
            <td className="muted">{i.cancelled ? 'Cancelled' : i.payments.map((p) => p.label).join(' + ') || 'Not paid'}</td>
            <td className="num">{money(i.totalPaise)}</td>
          </tr>)}</tbody>
        </table></div>}
        <p className="muted small">Bills keep their Dingg numbers, so your own numbering carries on as it is. Staff are matched to your team by name. Prepaid and voucher payments are recorded as Other.</p>
        {progress && <p className="muted small" role="status">Importing… {progress}</p>}
        {failure && <p className="error" role="alert">{failure}</p>}
        <button className="btn primary" disabled={busy || (!read.invoices.length && !read.customers.length)} onClick={() => void run()}>
          {progress ? 'Importing…' : `Import ${quantity.format(read.invoices.length)} invoices and ${quantity.format(read.customers.length)} customers`}
        </button>
        <button className="btn secondary" disabled={busy} onClick={() => { setFiles([]); setRead(null); setFailure(null); }}>Start again with other files</button>
      </>}
      {!read && failure && <p className="error" role="alert">{failure}</p>}
    </div>
  </Dialog>;
}
