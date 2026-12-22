'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import type { ApiError } from '../../api';
import type { ClientRecord } from '../../clients';
import Icon from '../../components/Icon';
import { PAYMENT_LABEL, STATUS_LABEL, money } from '../../invoices';
import { CLIENTS } from './Clients';
import { invoiceHref, shortDate } from './Invoices';
import { DashHeader, quantity } from './parts';

/** One client's past record: totals, then every visit with what was done, who did it, what was paid and what is due. */
export default function ClientView() {
  const id = Number(useSearchParams().get('id'));
  const valid = Number.isSafeInteger(id) && id > 0;
  const { data, error, mutate } = useSWR<ClientRecord, ApiError>(valid ? `/api/admin/customers/${id}` : null);
  const back = <Link className="db-back print-hide" href={CLIENTS}><Icon name="arrow" size={16} />All clients</Link>;

  if (!valid || error?.status === 404) return <div className="db-page">{back}<DashHeader eyebrow="Client" title="Not found" /><p className="muted">This client doesn’t exist. Pick one from the Clients list.</p></div>;
  if (error && !data) return <div className="db-page">{back}<div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div></div>;
  if (!data) return <div className="db-page" role="status" aria-label="Loading client">{back}
    {Array.from({ length: 6 }, (_, i) => <p key={i} aria-hidden="true"><span className="skeleton sk-line" style={{ width: `${70 - i * 8}%` }} /></p>)}
  </div>;

  const { client: c, visits, bills } = data;
  return <div className="db-page">
    {back}
    <DashHeader eyebrow={[c.phone || 'No mobile number', c.code, c.member && 'Member'].filter(Boolean).join(' · ')} title={c.name} />
    <div className="cb-pane dg-card">
      <dl className="dg-tiles" aria-label="Totals">
        <div><dt>Total spent</dt><dd>{money(c.amountPaise)}</dd></div>
        <div><dt>Paid</dt><dd>{money(c.paidPaise)}</dd></div>
        <div><dt>Due</dt><dd>{money(c.duePaise)}</dd></div>
        <div className="plain"><dt>Visits</dt><dd>{quantity.format(c.visits)}</dd></div>
        <div className="plain"><dt>First visit</dt><dd>{c.firstVisit ? shortDate(c.firstVisit) : '—'}</dd></div>
        <div className="plain"><dt>Last visit</dt><dd>{c.lastVisit ? shortDate(c.lastVisit) : '—'}</dd></div>
      </dl>
      <div className="db-table-wrap">
        <table className="db-table db-stack">
          <caption className="sr-only">Past visits of {c.name}</caption>
          <thead><tr>
            <th scope="col">Date</th><th scope="col">Invoice no.</th><th scope="col">What was done</th><th scope="col" className="num">Total</th>
            <th scope="col">Paid by</th><th scope="col" className="num">Due</th><th scope="col">Status</th>
          </tr></thead>
          <tbody>{visits.map((v) => <tr key={v.id} className={v.voided ? 'inactive' : ''}>
            <th scope="row" className="dg-number">{shortDate(v.date)}</th>
            <td data-label="Invoice" className="dg-number"><Link className="link inline" href={invoiceHref(v.id)}>{v.number}</Link></td>
            <td data-label="Done" className="db-wide dg-done"><ul>{v.lines.map((l, i) => <li key={i}>
              {l.name}{l.quantity > 1 && ` × ${l.quantity}`}{l.staff && <span className="muted"> · {l.staff}</span>}
            </li>)}</ul></td>
            <td data-label="Total" className="num">{v.voided ? <s className="muted">{money(v.totalPaise)}</s> : money(v.totalPaise)}</td>
            <td data-label="Paid by">{v.payments.map((p) => `${p.note ?? PAYMENT_LABEL[p.method]} ${money(p.amountPaise)}`).join(' + ') || '—'}</td>
            <td data-label="Due" className="num">{money(v.duePaise)}</td>
            <td data-label="Status"><span className={`pill ${v.status === 'paid' ? 'green' : v.status === 'part' ? '' : 'red'}`}>{STATUS_LABEL[v.status]}</span></td>
          </tr>)}</tbody>
        </table>
        {visits.length === 0 && <p className="dg-empty">No bills for this client yet.</p>}
        {bills > visits.length && <p className="small muted db-hint">Showing the latest {quantity.format(visits.length)} of {quantity.format(bills)} bills. The totals cover all of them.</p>}
      </div>
    </div>
  </div>;
}
