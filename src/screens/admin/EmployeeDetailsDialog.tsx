'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { api, type ApiError } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { DETAIL_LIMITS, JOB_TITLES, type EmployeeDetails } from '../../employee-details';
import type { EmployeeProfile } from '../../employee-profile';

/** The fields of the HR record, as typed: dates stay '' until set. */
type Form = Record<keyof EmployeeDetails, string>;
const toForm = (d: EmployeeDetails): Form => ({ ...d, joinedOn: d.joinedOn ?? '', dateOfBirth: d.dateOfBirth ?? '' });

function DetailsForm({ person, details, today, onClose, onSaved }: {
  person: { id: number; name: string }; details: EmployeeDetails; today: string; onClose: () => void; onSaved: () => void;
}) {
  const [form, setForm] = useState<Form>(() => toForm(details));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = (key: keyof Form) => ({
    value: form[key], disabled: busy,
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await api(`/api/admin/users/${person.id}`, { method: 'PATCH', body: JSON.stringify({ ...form, joinedOn: form.joinedOn || null, dateOfBirth: form.dateOfBirth || null }) });
      onSaved();
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };

  return <form className="dialog-form db-dialog-wide" onSubmit={save}>
    <div className="section-heading"><h2>Employee details</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
    <p>{person.name}</p>
    <div className="when-fields two">
      <label>Job title<input autoFocus list="job-titles" maxLength={DETAIL_LIMITS.jobTitle} placeholder="Hair stylist" {...field('jobTitle')} /></label>
      <label>Phone<input type="tel" inputMode="tel" autoComplete="off" maxLength={32} {...field('phone')} /></label>
    </div>
    <datalist id="job-titles">{JOB_TITLES.map((t) => <option key={t} value={t} />)}</datalist>
    <div className="when-fields two">
      <label>Joining date<input type="date" min="1950-01-01" {...field('joinedOn')} /></label>
      <label>Date of birth<input type="date" min="1900-01-01" max={today} {...field('dateOfBirth')} /></label>
    </div>
    <label>Home address<textarea rows={2} maxLength={DETAIL_LIMITS.address} {...field('address')} /></label>
    <div className="when-fields two">
      <label>Emergency contact<input autoComplete="off" maxLength={DETAIL_LIMITS.emergencyName} placeholder="Name and relation" {...field('emergencyName')} /></label>
      <label>Emergency phone<input type="tel" inputMode="tel" autoComplete="off" maxLength={32} {...field('emergencyPhone')} /></label>
    </div>
    <label>Notes<textarea rows={3} maxLength={DETAIL_LIMITS.notes} placeholder="Skills, documents checked, uniform size…" {...field('notes')} />
      <span className="small">Only admins see these details. Leave any field empty to clear it.</span></label>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
  </form>;
}

/**
 * Edits an employee's HR record: job title, phone, joining date, birthday, address, emergency contact and notes.
 * Pass `details` when the page already has them; otherwise they are loaded from the employee's profile.
 */
export function DetailsDialog({ person, details, today, onClose, onSaved }: {
  person: { id: number; name: string }; details?: EmployeeDetails; today: string; onClose: () => void; onSaved: () => void;
}) {
  const { data, error, mutate } = useSWR<EmployeeProfile, Error>(details ? null : `/api/admin/employees/${person.id}`);
  const loaded = details ?? data?.employee.details;
  return <Dialog label={`${person.name}’s details`} onClose={onClose}>
    {loaded ? <DetailsForm person={person} details={loaded} today={today} onClose={onClose} onSaved={onSaved} />
      : <div className="dialog-form">
        <div className="section-heading"><h2>Employee details</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        {error ? <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>
          : <p className="muted" role="status">Loading details…</p>}
      </div>}
  </Dialog>;
}
