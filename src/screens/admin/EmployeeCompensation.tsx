'use client';

import { useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { api, type AdminUser } from '../../api';
import type { Compensation, CompensationInput, CompensationResponse } from '../../compensation';
import Dialog from '../../components/Dialog';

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

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const values: CompensationInput = {
      salaryPaise: Math.round(Number(form.get('salary')) * 100),
      bonusPaise: Math.round(Number(form.get('bonus')) * 100),
      targetLabel: String(form.get('targetLabel')),
      targetQuantity: Number(form.get('targetQuantity')),
      completedQuantity: Number(form.get('completedQuantity')),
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
    <div className="when-fields two">
      <label>Base salary (₹)<input name="salary" required type="number" min="0" max="9999999.99" step="0.01" defaultValue={record ? record.salaryPaise / 100 : ''} disabled={busy} /></label>
      <label>Bonus at target (₹)<input name="bonus" required type="number" min="0" max="9999999.99" step="0.01" defaultValue={record ? record.bonusPaise / 100 : '0'} disabled={busy} /></label>
    </div>
    <label>Target name<input name="targetLabel" placeholder="Client appointments" required maxLength={100} defaultValue={record?.targetLabel} disabled={busy} /></label>
    <div className="when-fields two">
      <label>Target quantity<input name="targetQuantity" type="number" min="1" max="999999999" required defaultValue={record?.targetQuantity} disabled={busy} /></label>
      <label>Quantity completed<input name="completedQuantity" type="number" min="0" max="999999999" required defaultValue={record?.completedQuantity ?? 0} disabled={busy} /></label>
    </div>
    <p className="muted small">The full bonus is earned when the completed quantity reaches the target.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save pay and target'}</button>
    <button className="btn secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
  </form>;
}

export default function EmployeeCompensation({ person, onClose, onSaved }: {
  person: AdminUser; onClose: () => void; onSaved: () => void;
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
