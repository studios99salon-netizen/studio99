'use client';

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import useSWR from 'swr';
import { api, type AdminUser } from '../../api';
import { MAX_DEDUCTIONS, MAX_TARGETS, type Compensation, type CompensationInput, type CompensationResponse } from '../../compensation';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';

/** One editable target; values stay as typed text until the form is saved. */
interface Row { key: number; label: string; targetQuantity: string; completedQuantity: string; bonus: string }

interface Cut { key: number; label: string; amount: string }

let nextKey = 0;
const blankRow = (): Row => ({ key: nextKey++, label: '', targetQuantity: '', completedQuantity: '0', bonus: '0' });
const DEDUCTION_LABELS = ['Salary advance', 'Unpaid leave', 'Late fine', 'Product purchase'];
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const daysIn = (ym: string) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();

function PayForm({ record, previous, month, path, onSaved, onClose, setSaving }: {
  record: Compensation | null;
  /** Last saved month, used to start an empty month with the same salary and targets. */
  previous: Compensation | null;
  month: string;
  path: string;
  onSaved: () => Promise<void>;
  onClose: () => void;
  setSaving: (value: boolean) => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const start = record ?? previous;
  const [salary, setSalary] = useState(start ? String(start.salaryPaise / 100) : '');
  const [rows, setRows] = useState<Row[]>(() => start
    ? start.targets.map((t) => ({ key: nextKey++, label: t.label, targetQuantity: String(t.targetQuantity), completedQuantity: record ? String(t.completedQuantity) : '0', bonus: String(t.bonusPaise / 100) }))
    : [blankRow()]);
  const [cuts, setCuts] = useState<Cut[]>(() => (record?.deductions ?? []).map((d) => ({ key: nextKey++, label: d.label, amount: String(d.amountPaise / 100) })));
  const edit = (key: number, change: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const editCut = (key: number, change: Partial<Cut>) => setCuts((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const days = daysIn(month);
  const daily = Number(salary) > 0 ? Number(salary) / days : 0;

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const values: CompensationInput = {
      salaryPaise: Math.round(Number(salary) * 100),
      targets: rows.map((r) => ({
        label: r.label,
        targetQuantity: Number(r.targetQuantity),
        completedQuantity: Number(r.completedQuantity),
        bonusPaise: Math.round(Number(r.bonus) * 100),
      })),
      deductions: cuts.map((d) => ({ label: d.label, amountPaise: Math.round(Number(d.amount) * 100) })),
    };
    pending.current = true;
    setSaving(true);
    setBusy(true);
    setError('');
    try {
      await api(`${path}?month=${month}`, { method: 'PUT', body: JSON.stringify(values) });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      pending.current = false;
      setSaving(false);
      setBusy(false);
    }
  };

  return <form className="dialog-form" onSubmit={save}>
    {!record && previous && <p className="notice info" role="status">Filled in from {monthName(previous.month)}: same salary and targets, with progress back at zero. Check it and save.</p>}
    {record?.paidAt && <p className="notice info" role="status">This month is marked paid. Changes here don’t change what was handed over.</p>}
    <label>Base salary (₹)<input name="salary" required type="number" min="0" max="9999999.99" step="0.01" value={salary} onChange={(e) => setSalary(e.target.value)} disabled={busy} />
      {daily > 0 && <span className="small">About {inr.format(daily)} a day over {days} days in {monthName(month)}.</span>}</label>
    <p className="group-label target-group-label">Targets</p>
    {rows.length === 0 && <p className="muted small">No targets this month. The employee earns the base salary only.</p>}
    {rows.map((row, i) => <fieldset key={row.key} className="target-fieldset">
      <legend className="sr-only">Target {i + 1}</legend>
      <div className="target-fieldset-head">
        <label>Target {rows.length > 1 ? i + 1 : ''} name<input placeholder={i === 0 ? 'Client appointments' : 'Product sales'} required maxLength={100} value={row.label} disabled={busy} onChange={(e) => edit(row.key, { label: e.target.value })} /></label>
        <button type="button" className="link danger" disabled={busy} onClick={() => setRows((list) => list.filter((r) => r.key !== row.key))} aria-label={`Remove target ${row.label || i + 1}`}>Remove</button>
      </div>
      <div className="when-fields three">
        <label>Target<input type="number" inputMode="numeric" min="1" max="999999999" required value={row.targetQuantity} disabled={busy} onChange={(e) => edit(row.key, { targetQuantity: e.target.value })} /></label>
        <label>Completed<input type="number" inputMode="numeric" min="0" max="999999999" required value={row.completedQuantity} disabled={busy} onChange={(e) => edit(row.key, { completedQuantity: e.target.value })} /></label>
        <label>Bonus (₹)<input type="number" min="0" max="9999999.99" step="0.01" required value={row.bonus} disabled={busy} onChange={(e) => edit(row.key, { bonus: e.target.value })} /></label>
      </div>
    </fieldset>)}
    {rows.length < MAX_TARGETS && <button type="button" className="btn secondary compact add-target" disabled={busy} onClick={() => setRows((list) => [...list, blankRow()])}>Add target</button>}
    <p className="muted small">Each target’s bonus is earned in full when its completed quantity reaches the target.</p>
    <p className="group-label target-group-label">Deductions</p>
    {cuts.length === 0 && <p className="muted small">Nothing taken off this month. Add salary advances, unpaid leave or fines here.</p>}
    {cuts.map((cut, i) => <div key={cut.key} className="when-fields two pay-cut">
      <label>Reason<input list="deduction-labels" required maxLength={100} placeholder="Salary advance" value={cut.label} disabled={busy} onChange={(e) => editCut(cut.key, { label: e.target.value })} /></label>
      <label>Amount (₹)<span className="pay-cut-amount"><input type="number" min="0.01" max="9999999.99" step="0.01" required value={cut.amount} disabled={busy} onChange={(e) => editCut(cut.key, { amount: e.target.value })} />
        <button type="button" className="link danger" disabled={busy} onClick={() => setCuts((list) => list.filter((r) => r.key !== cut.key))} aria-label={`Remove deduction ${cut.label || i + 1}`}>Remove</button></span>
        {/unpaid/i.test(cut.label) && daily > 0 && <span className="small">{[1, 2, 3].map((n) => <button key={n} type="button" className="link inline" disabled={busy} onClick={() => editCut(cut.key, { amount: (Math.round(daily * n * 100) / 100).toFixed(2) })}>{n} day{n > 1 ? 's' : ''}</button>).reduce<ReactNode[]>((a, b, j) => (j ? [...a, ' · ', b] : [b]), [])}</span>}
      </label>
    </div>)}
    <datalist id="deduction-labels">{DEDUCTION_LABELS.map((l) => <option key={l} value={l} />)}</datalist>
    {cuts.length < MAX_DEDUCTIONS && <button type="button" className="btn secondary compact add-target" disabled={busy} onClick={() => setCuts((list) => [...list, { key: nextKey++, label: '', amount: '' }])}>Add deduction</button>}
    {error && <p className="error" role="alert">{error}</p>}
    <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save pay and targets'}</button>
    <button className="btn secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
  </form>;
}

export default function EmployeeCompensation({ person, initialMonth = '', onClose, onSaved }: {
  person: Pick<AdminUser, 'id' | 'name'>; initialMonth?: string; onClose: () => void; onSaved: () => void;
}) {
  const path = `/api/admin/users/${person.id}/compensation`;
  const [month, setMonth] = useState(initialMonth);
  const [saving, setSaving] = useState(false);
  const { data, error, mutate } = useSWR<CompensationResponse, Error>(month ? `${path}?month=${month}` : path, { keepPreviousData: false });

  return <Dialog label="Employee pay and targets" onClose={onClose} dismissible={!saving}>
    <div className="dialog-form">
      <div className="section-heading"><h2>Pay and targets</h2><button type="button" className="icon-button" disabled={saving} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p>{person.name}</p>
      <label>Month<input autoFocus type="month" value={month || data?.month || ''} disabled={saving} onChange={(e) => setMonth(e.target.value)} /></label>
      {error ? <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>
        : !data ? <p className="muted" role="status">Loading pay and targets…</p>
        : <PayForm key={data.month} record={data.compensation} previous={data.previous ?? null} month={data.month} path={path} setSaving={setSaving} onClose={onClose}
            onSaved={async () => { await mutate(); onSaved(); }} />}
    </div>
  </Dialog>;
}
