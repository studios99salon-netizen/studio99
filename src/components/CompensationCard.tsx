'use client';

import { useState } from 'react';
import useSWR from 'swr';
import type { CompensationResponse } from '../compensation';
import SmoothHeight from './ui/SmoothHeight';
import { formatDuration } from '../format';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', trailingZeroDisplay: 'stripIfInteger' });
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

  return <>
    <section className="card pay-card" aria-labelledby="pay-heading">
      <div className="pay-head">
        <h2 id="pay-heading">Take-home pay</h2>
        <label><span className="sr-only">Month</span><input type="month" value={month || selected?.month || ''} disabled={preview} onChange={(e) => setMonth(e.target.value)} /></label>
      </div>
      <SmoothHeight className="stack">{error ? <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>
        : !selected ? <p className="muted" role="status">Loading your pay…</p>
        : !record ? <p className="muted">Your admin hasn’t added pay or targets for this month.</p>
        : <>
          <div>
            <p className="pay-net">{rupees(record.netPaise)}</p>
            <p className="pay-status">{record.paidAt
              ? <><span className="pill green">Paid</span>{new Date(record.paidAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}{record.paidMethod && ` · ${record.paidMethod}`}</>
              : <span className="pill accent">Payment pending</span>}</p>
          </div>
          <dl className="pay-lines">
            <div><dt>Base salary</dt><dd>{rupees(record.salaryPaise)}</dd></div>
            {record.earnedBonusPaise > 0 && <div><dt>Bonus</dt><dd>+{rupees(record.earnedBonusPaise)}</dd></div>}
            {record.overtimePaise > 0 && <div><dt>Overtime · {formatDuration(record.overtimeMinutes)}</dt><dd>+{rupees(record.overtimePaise)}</dd></div>}
            {record.deductions.map((d, i) => <div key={i}><dt>{d.label}</dt><dd>−{rupees(d.amountPaise)}</dd></div>)}
            {record.absencePaise > 0 && <div><dt>Absent · {record.absentDays === 1 ? '1 day' : `${record.absentDays} days`}</dt><dd>−{rupees(record.absencePaise)}</dd></div>}
          </dl>
        </>}</SmoothHeight>
    </section>
    {!!record?.targets.length && <section className="card" aria-labelledby="targets-heading">
      <div className="section-heading"><h2 id="targets-heading">Targets</h2><span className="muted small">{record.targetsMet} of {record.targets.length} met</span></div>
      <ul className="target-list">{record.targets.map((t) => <li key={t.label} className="target-block">
        <div className="target-header"><h3>{t.label}</h3><span className="target-figure">{quantity.format(t.completedQuantity)}<span className="muted"> / {quantity.format(t.targetQuantity)}</span></span></div>
        <progress aria-label={`${t.label} progress`} value={Math.min(t.completedQuantity, t.targetQuantity)} max={t.targetQuantity} />
        <p className="muted small">{t.targetMet ? `Target met · ${rupees(t.earnedBonusPaise)} bonus earned` : `${rupees(t.bonusPaise)} bonus at target`}</p>
      </li>)}</ul>
    </section>}
  </>;
}
