'use client';

import { useState } from 'react';
import useSWR from 'swr';
import type { ApiError } from '../../api';
import { PAYMENT_LABEL, type InvoiceList } from '../../invoices';
import { shortDate } from './Invoices';
import { PersonCell, quantity, rupees } from './parts';

type Period = 'day' | 'week' | 'month' | 'custom';
const PERIODS: { value: Period; label: string }[] = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'custom', label: 'Custom range' }];

/** The last `days` days up to and including `today`. */
const back = (today: string, days: number) => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days + 1);
  return d.toISOString().slice(0, 10);
};

/** Sales for a day, week, month or range: by type with a chart, by payment, and by employee, as in Dingg's Reports. */
export default function Reports() {
  const [period, setPeriod] = useState<Period>('month');
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const { data, error, mutate } = useSWR<InvoiceList, ApiError>(`/api/admin/invoices${range ? `?${new URLSearchParams(range)}` : ''}`, { keepPreviousData: true });
  const today = data?.today ?? '';
  const choose = (p: Period) => {
    setPeriod(p);
    if (!today) return;
    if (p === 'day') setRange({ from: today, to: today });
    if (p === 'week') setRange({ from: back(today, 7), to: today });
    if (p === 'month') setRange(null);
  };
  const t = data?.totals;
  const types = [{ label: 'Services', paise: t?.servicesPaise ?? 0 }, { label: 'Products', paise: t?.productsPaise ?? 0 }, { label: 'Packages and other', paise: t?.otherPaise ?? 0 }];
  const top = Math.max(1, ...types.map((x) => x.paise));

  return <div className="db-page">
    <h1 className="sr-only">Reports</h1>
    <div className="cb-pane dg-card">
      <div className="db-toolbar dg-toolbar">
        <div className="db-filters" role="group" aria-label="Period">
          {PERIODS.map((p) => <button key={p.value} type="button" className={period === p.value ? 'active' : ''} aria-pressed={period === p.value} disabled={!data} onClick={() => choose(p.value)}>{p.label}</button>)}
        </div>
        {period === 'custom' && data && <div className="when-fields two inv-range">
          <label>From<input type="date" value={data.from} max={data.to} onChange={(e) => e.target.value && setRange({ from: e.target.value, to: data.to })} /></label>
          <label>To<input type="date" value={data.to} min={data.from} max={today} onChange={(e) => e.target.value && setRange({ from: data.from, to: e.target.value })} /></label>
        </div>}
      </div>
      {data && <p className="small muted">{data.from === data.to ? shortDate(data.from) : `${shortDate(data.from)} to ${shortDate(data.to)}`} · {data.totals.count === 1 ? '1 bill' : `${quantity.format(data.totals.count)} bills`}</p>}
      {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}

      <div className="dg-report">
        <figure className="dg-chart">
          <div aria-hidden="true">{types.map((x) => <div key={x.label}><b>{rupees(x.paise)}</b><i style={{ height: `${Math.max(1, (x.paise / top) * 180)}px` }} /><span>{x.label}</span></div>)}</div>
          <figcaption>Sales summary, before discount and GST</figcaption>
        </figure>
        <table className="db-table"><caption className="sr-only">Sales by type</caption>
          <thead><tr><th scope="col">Type</th><th scope="col" className="num">Sale amount</th></tr></thead>
          <tbody>
            {types.map((x) => <tr key={x.label}><td>{x.label}</td><td className="num">{rupees(x.paise)}</td></tr>)}
            <tr><td><b>Billed, after discount and GST</b></td><td className="num"><b>{t ? rupees(t.totalPaise) : '—'}</b></td></tr>
          </tbody></table>
      </div>
    </div>

    <div className="dg-report">
      <div className="cb-pane dg-card"><h2 className="inv-heading">Staff</h2>
        <table className="db-table"><caption className="sr-only">Sales by employee</caption>
          <thead><tr><th scope="col">Employee</th><th scope="col" className="num">Services</th><th scope="col" className="num">Amount</th></tr></thead>
          <tbody>{data?.byStaff.map((s) => <tr key={s.id ?? s.name}><td><PersonCell person={{ name: s.name }} /></td><td className="num">{quantity.format(s.services)}</td><td className="num">{rupees(s.amountPaise)}</td></tr>)}</tbody></table>
        {data && !data.byStaff.length && <p className="muted small">No sales in this period.</p>}
      </div>
      <div className="cb-pane dg-card"><h2 className="inv-heading">Payments</h2>
        <table className="db-table"><caption className="sr-only">Payments by method</caption>
          <thead><tr><th scope="col">Method</th><th scope="col" className="num">Amount</th></tr></thead>
          <tbody>
            {t?.byMethod.map((m) => <tr key={m.method}><td>{PAYMENT_LABEL[m.method]}</td><td className="num">{rupees(m.amountPaise)}</td></tr>)}
            <tr><td><b>Collected</b></td><td className="num"><b>{t ? rupees(t.collectedPaise) : '—'}</b></td></tr>
            <tr><td>Due</td><td className="num">{t ? rupees(t.duePaise) : '—'}</td></tr>
          </tbody></table>
      </div>
    </div>
  </div>;
}
