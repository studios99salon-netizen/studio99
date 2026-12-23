'use client';

import { useState } from 'react';
import { api, type Rules } from '../api';
import WorkspaceIcon from './WorkspaceIcon';
import { formatClock } from '../format';

type Hours = { start: string; end: string };

export default function UsualHours({ hours, rules, onSaved }: {
  hours: Hours | null;
  rules: Rules;
  onSaved: (hours: Hours) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (hours && !editing) return <div className="section-heading">
    <span className="muted">Usual hours {formatClock(hours.start)}–{formatClock(hours.end)}</span>
    <button type="button" className="text-button" onClick={() => setEditing(true)}>Edit hours</button>
  </div>;
  return <form className="card dialog-form shift-hours" onSubmit={async (event) => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const { usualHours } = await api<{ usualHours: Hours }>('/api/attendance/hours', {
        method: 'POST', body: JSON.stringify({ start: form.get('start'), end: form.get('end') }),
      });
      await onSaved(usualHours);
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }}>
    <h2><WorkspaceIcon name="clock" />Usual hours</h2>
    <div className="when-fields two">
      <label>Start time<input type="time" name="start" defaultValue={hours?.start ?? rules.shiftStart} required disabled={busy} /></label>
      <label>End time<input type="time" name="end" defaultValue={hours?.end ?? rules.shiftEnd} required disabled={busy} /></label>
    </div>
    <p className="muted">Enter your usual shift in salon time. You still need to clock in and out each day. Salon rules apply to pay.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save hours'}</button>
    {hours && <button className="btn secondary" type="button" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>}
  </form>;
}
