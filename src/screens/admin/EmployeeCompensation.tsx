'use client';

import { useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { api, type AdminUser } from '../../api';
import { MAX_TARGETS, type Compensation, type CompensationInput, type CompensationResponse } from '../../compensation';
import Dialog from '../../components/Dialog';

/** One editable target; values stay as typed text until the form is saved. */
interface Row { key: number; label: string; targetQuantity: string; completedQuantity: string; bonus: string }

let nextKey = 0;
const blankRow = (): Row => ({ key: nextKey++, label: '', targetQuantity: '', completedQuantity: '0', bonus: '0' });

function PayForm({ record, month, path, onSaved, onClose, setSaving }: {
  record: Compensation | null;
  month: string;
  path: string;
  onSaved: () => Promise<void>;
  onClose: () => void;
  setSaving: (value: boolean) => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [rows, setRows] = useState<Row[]>(() => record
    ? record.targets.map((t) => ({ key: nextKey++, label: t.label, targetQuantity: String(t.targetQuantity), completedQuantity: String(t.completedQuantity), bonus: String(t.bonusPaise / 100) }))
    : [blankRow()]);
  const edit = (key: number, change: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const values: CompensationInput = {
      salaryPaise: Math.round(Number(form.get('salary')) * 100),
      targets: rows.map((r) => ({
        label: r.label,
        targetQuantity: Number(r.targetQuantity),
        completedQuantity: Number(r.completedQuantity),
        bonusPaise: Math.round(Number(r.bonus) * 100),
      })),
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
    <label>Base salary (₹)<input name="salary" required type="number" min="0" max="9999999.99" step="0.01" defaultValue={record ? record.salaryPaise / 100 : ''} disabled={busy} /></label>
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
    {error && <p className="error" role="alert">{error}</p>}
    <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save pay and targets'}</button>
    <button className="btn secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
  </form>;
}

export default function EmployeeCompensation({ person, onClose, onSaved }: {
  person: Pick<AdminUser, 'id' | 'name'>; onClose: () => void; onSaved: () => void;
}) {
  const path = `/api/admin/users/${person.id}/compensation`;
  const [month, setMonth] = useState('');
  const [saving, setSaving] = useState(false);
  const { data, error, mutate } = useSWR<CompensationResponse, Error>(month ? `${path}?month=${month}` : path, { keepPreviousData: false });

  return <Dialog label="Employee pay and targets" onClose={onClose} dismissible={!saving}>
    <div className="dialog-form">
      <h2>Pay and targets</h2>
      <p>{person.name}</p>
      <label>Month<input autoFocus type="month" value={month || data?.month || ''} disabled={saving} onChange={(e) => setMonth(e.target.value)} /></label>
      {error ? <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>
        : !data ? <p className="muted" role="status">Loading pay and targets…</p>
        : <PayForm key={data.month} record={data.compensation} month={data.month} path={path} setSaving={setSaving} onClose={onClose}
            onSaved={async () => { await mutate(); onSaved(); }} />}
    </div>
  </Dialog>;
}
