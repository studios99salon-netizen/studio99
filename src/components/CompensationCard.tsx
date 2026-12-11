'use client';

import { useState } from 'react';
import useSWR from 'swr';
import type { CompensationResponse } from '../compensation';
import { formatDuration } from '../format';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const quantity = new Intl.NumberFormat('en-IN');
const rupees = (paise: number) => currency.format(paise / 100);

const sample: CompensationResponse = {
  month: '2026-01',
  compensation: {
    month: '2026-01', salaryPaise: 2_800_000, targetsMet: 1, earnedBonusPaise: 50_000, grossPaise: 2_850_000,
    perDayPaise: 93_333, overtimeMinutes: 0, overtimePaise: 0, absentDays: 0, absencePaise: 0,
    deductions: [{ label: 'Salary advance', amountPaise: 200_000 }], deductionsPaise: 200_000, netPaise: 2_650_000, paidAt: null, paidMethod: null,
    targets: [
      { label: 'Client appointments', targetQuantity: 40, completedQuantity: 32, bonusPaise: 300_000, targetMet: false, earnedBonusPaise: 0 },
      { label: 'Product sales', targetQuantity: 10, completedQuantity: 12, bonusPaise: 50_000, targetMet: true, earnedBonusPaise: 50_000 },
    ],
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
      <div><h2 id="compensation-heading">Pay and targets</h2><p className="muted small">Monthly salary, bonuses and progress</p></div>
      <label>Month<input type="month" value={month || selected?.month || ''} disabled={preview} onChange={(e) => setMonth(e.target.value)} /></label>
    </div>
    {error ? <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>
      : !selected ? <p className="muted" role="status">Loading pay and targets…</p>
      : !record ? <p className="muted">Your admin hasn’t added pay or targets for this month.</p>
      : <>
        <dl className="pay-figures">
          <div><dt>Base salary</dt><dd>{rupees(record.salaryPaise)}</dd></div>
          <div><dt>Bonus earned</dt><dd>{rupees(record.earnedBonusPaise)}</dd></div>
          {record.overtimePaise > 0 && <div><dt>Overtime · {formatDuration(record.overtimeMinutes)}</dt><dd>{rupees(record.overtimePaise)}</dd></div>}
          <div><dt>Gross total</dt><dd>{rupees(record.grossPaise)}</dd></div>
          {record.deductionsPaise > 0 && <div><dt>Deductions</dt><dd>−{rupees(record.deductionsPaise)}</dd></div>}
          {record.absencePaise > 0 && <div><dt>Absent · {record.absentDays === 1 ? '1 day' : `${record.absentDays} days`}</dt><dd>−{rupees(record.absencePaise)}</dd></div>}
          {(record.deductionsPaise > 0 || record.absencePaise > 0) && <div><dt>Take-home</dt><dd>{rupees(record.netPaise)}</dd></div>}
        </dl>
        {record.deductions.length > 0 && <p className="muted small">Taken off: {record.deductions.map((d) => `${d.label} ${rupees(d.amountPaise)}`).join(' · ')}</p>}
        <p className="small">{record.paidAt
          ? <><span className="pill green">Paid</span> {new Date(record.paidAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}{record.paidMethod && ` · ${record.paidMethod}`}</>
          : <span className="muted">Not paid yet</span>}</p>
        {record.targets.length === 0 ? <p className="muted small">No targets set for this month.</p> : <>
          {record.targets.length > 1 && <p className="small targets-summary">{record.targetsMet} of {record.targets.length} targets met</p>}
          <ul className="target-list">{record.targets.map((t) => <li key={t.label} className={`target-block ${t.targetMet ? 'is-met' : ''}`}>
            <div className="target-header"><h3>{t.label}</h3><span className={`pill ${t.targetMet ? 'green' : 'accent'}`}>{t.targetMet ? 'Target met' : 'In progress'}</span></div>
            <progress aria-label={`${t.label} progress`} value={Math.min(t.completedQuantity, t.targetQuantity)} max={t.targetQuantity} />
            <p className="muted small">{quantity.format(t.completedQuantity)} of {quantity.format(t.targetQuantity)} completed · {t.targetMet ? `${rupees(t.earnedBonusPaise)} bonus earned` : `${rupees(t.bonusPaise)} bonus at target`}</p>
          </li>)}</ul>
        </>}
      </>}
  </section>;
}
