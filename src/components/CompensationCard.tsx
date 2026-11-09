'use client';

import { useState } from 'react';
import useSWR from 'swr';
import type { CompensationResponse } from '../compensation';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const quantity = new Intl.NumberFormat('en-IN');

const sample: CompensationResponse = {
  month: '2026-01',
  compensation: {
    month: '2026-01', salaryPaise: 2_800_000, bonusPaise: 300_000, targetLabel: 'Client appointments',
    targetQuantity: 40, completedQuantity: 32, targetMet: false, earnedBonusPaise: 0, grossPaise: 2_800_000,
  },
};

export default function CompensationCard({ preview }: { preview: boolean }) {
  const [month, setMonth] = useState('');
  const { data, error, mutate } = useSWR<CompensationResponse, Error>(
    preview ? null : `/api/compensation${month ? `?month=${month}` : ''}`,
    { keepPreviousData: false },
  );
  const selected = preview ? sample : data;
  const record = selected?.compensation;

  return <section className="card compensation-card" aria-labelledby="compensation-heading">
    <div className="compensation-header">
      <div><h2 id="compensation-heading">Pay and targets</h2><p className="muted small">Monthly salary, bonus and progress</p></div>
      <label>Month<input type="month" value={month || selected?.month || ''} disabled={preview} onChange={(e) => setMonth(e.target.value)} /></label>
    </div>
    {error ? <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>
      : !selected ? <p className="muted" role="status">Loading pay and targets…</p>
      : !record ? <p className="muted">Your admin hasn’t added pay or targets for this month.</p>
      : <>
        <dl className="pay-figures">
          <div><dt>Base salary</dt><dd>{currency.format(record.salaryPaise / 100)}</dd></div>
          <div><dt>Bonus earned</dt><dd>{currency.format(record.earnedBonusPaise / 100)}</dd></div>
          <div><dt>Gross total</dt><dd>{currency.format(record.grossPaise / 100)}</dd></div>
        </dl>
        <div className="target-block">
          <div className="target-header"><h3>{record.targetLabel}</h3><span className={`pill ${record.targetMet ? 'green' : 'accent'}`}>{record.targetMet ? 'Target met' : 'In progress'}</span></div>
          <progress aria-label={`${record.targetLabel} progress`} value={Math.min(record.completedQuantity, record.targetQuantity)} max={record.targetQuantity} />
          <p className="muted small">{quantity.format(record.completedQuantity)} of {quantity.format(record.targetQuantity)} completed · {currency.format(record.bonusPaise / 100)} bonus at target</p>
        </div>
      </>}
  </section>;
}
