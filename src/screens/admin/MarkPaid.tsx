'use client';

import { useState, type FormEvent } from 'react';
import { api, type ApiError } from '../../api';
import { PAY_METHODS, type Compensation } from '../../compensation';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

/** Records that a month's salary was handed over, and how, or takes the mark back off. */
export default function MarkPaid({ person, comp, onClose, onSaved }: {
  person: { id: number; name: string }; comp: Compensation; onClose: () => void; onSaved: (message: string) => void;
}) {
  const paid = !!comp.paidAt;
  const [method, setMethod] = useState<string>(comp.paidMethod ?? PAY_METHODS[0]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await api(`/api/admin/users/${person.id}/compensation/paid?month=${comp.month}`, { method: 'POST', body: JSON.stringify({ paid: !paid, method: paid ? null : method }) });
      onSaved(paid ? `${person.name}’s ${monthName(comp.month)} pay is marked not paid.` : `${person.name}’s ${monthName(comp.month)} pay is marked paid.`);
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };

  return <Dialog label={paid ? 'Mark as not paid' : 'Mark as paid'} onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={save}>
      <div className="section-heading"><h2>{paid ? 'Mark as not paid' : 'Mark as paid'}</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p>{person.name} · {monthName(comp.month)}</p>
      <dl className="db-facts">
        {comp.overtimePaise > 0 && <><dt>Overtime</dt><dd className="db-num">+{inr.format(comp.overtimePaise / 100)}</dd></>}
        <dt>Gross</dt><dd className="db-num">{inr.format(comp.grossPaise / 100)}</dd>
        {comp.deductionsPaise > 0 && <><dt>Deductions</dt><dd className="db-num">−{inr.format(comp.deductionsPaise / 100)}</dd></>}
        {comp.absencePaise > 0 && <><dt>Absent · {comp.absentDays === 1 ? '1 day' : `${comp.absentDays} days`}</dt><dd className="db-num">−{inr.format(comp.absencePaise / 100)}</dd></>}
        <dt>Take-home</dt><dd className="db-num"><b>{inr.format(comp.netPaise / 100)}</b></dd>
      </dl>
      {paid ? <p className="muted small">Marked paid on {new Date(comp.paidAt!).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}{comp.paidMethod && ` by ${comp.paidMethod.toLowerCase()}`}. Take the mark off if it was recorded by mistake.</p>
        : <fieldset className="db-filters" disabled={busy}>
          <legend className="db-field-label">How was it paid?</legend>
          {PAY_METHODS.map((m) => <button key={m} type="button" className={method === m ? 'active' : ''} aria-pressed={method === m} onClick={() => setMethod(m)}>{m}</button>)}
        </fieldset>}
      <p className="muted small">Saved to the activity log. To stop anyone changing this month’s pay afterwards, freeze it in History &amp; control.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button className={`btn ${paid ? 'secondary' : 'primary'}`} disabled={busy}>{busy ? 'Saving…' : paid ? 'Mark as not paid' : `Mark ${inr.format(comp.netPaise / 100)} as paid`}</button>
    </form>
  </Dialog>;
}
