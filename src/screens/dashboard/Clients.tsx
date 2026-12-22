'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import type { ApiError } from '../../api';
import { CLIENT_PAGE_SIZES, type ClientList, type ClientShow } from '../../clients';
import { shortDate } from './Invoices';
import { quantity, rupees } from './parts';

export const CLIENTS = '/dashboard/clients/';
export const clientHref = (id: number) => `${CLIENTS}view/?id=${id}`;

const TILES: { show: ClientShow; label: string; tone: string }[] = [
  { show: 'all', label: 'Total', tone: 'red' },
  { show: 'male', label: 'Male', tone: 'sky' },
  { show: 'female', label: 'Female', tone: 'green' },
  { show: 'member', label: 'Member', tone: 'amber' },
];

/** Every client, laid out as in Dingg: search, count tiles that filter the list, then name, mobile, last visit, amount. */
export default function Clients() {
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<ClientShow>('all');
  const [size, setSize] = useState<number>(CLIENT_PAGE_SIZES[0]);
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ show, size: String(size), page: String(page), ...(query.trim() ? { q: query.trim() } : {}) });
  const { data, error, mutate, isLoading } = useSWR<ClientList, ApiError>(`/api/admin/customers?${params}`, { keepPreviousData: true });
  const pages = data ? Math.max(1, Math.ceil(data.matching / size)) : 1;

  return <div className="db-page">
    <h1 className="sr-only">Clients</h1>
    <div className="cb-pane dg-card">
      <label className="db-search dg-search"><span className="sr-only">Search clients</span>
        <input type="search" placeholder="Search by name, mobile or code" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} /></label>
      {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
      <div className="dg-counts" role="group" aria-label="Show">
        {TILES.map((t) => <button key={t.show} type="button" data-tone={t.tone} aria-pressed={show === t.show} onClick={() => { setShow(t.show); setPage(1); }}>
          <span>{t.label}</span><b>{data ? quantity.format(data.counts[t.show]) : '—'}</b>
        </button>)}
      </div>
      <div className="db-table-wrap" aria-busy={isLoading}><table className="db-table db-stack">
        <caption className="sr-only">Clients</caption>
        <thead><tr><th scope="col">Name</th><th scope="col">Mobile no.</th><th scope="col">Code</th><th scope="col">Last visit</th><th scope="col" className="num">Visits</th><th scope="col" className="num">Amount</th></tr></thead>
        <tbody>{data?.clients.map((c) => <tr key={c.id}>
          <th scope="row"><Link className="link inline" href={clientHref(c.id)}>{c.name}</Link></th>
          <td data-label="Mobile">{c.phone || '—'}</td>
          <td data-label="Code">{c.code || '—'}</td>
          <td data-label="Last visit">{c.lastVisit ? shortDate(c.lastVisit) : '—'}</td>
          <td data-label="Visits" className="num">{quantity.format(c.visits)}</td>
          <td data-label="Amount" className="num">{rupees(c.amountPaise)}</td>
        </tr>)}</tbody>
      </table>
        {!data && !error && <p className="muted db-empty" role="status">Loading clients…</p>}
        {data && data.clients.length === 0 && <p className="muted db-empty">{query || show !== 'all' ? 'No client matches.' : 'No clients yet. A customer is added here with their first bill.'}</p>}
      </div>
      {data && data.matching > 0 && <div className="dg-pager">
        <button type="button" className="dg-chip" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="small muted">Page {page} of {quantity.format(pages)}</span>
        <button type="button" className="dg-chip" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        <label className="dg-size"><span className="small muted">Rows</span><select value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1); }}>{CLIENT_PAGE_SIZES.map((n) => <option key={n}>{n}</option>)}</select></label>
      </div>}
    </div>
  </div>;
}
