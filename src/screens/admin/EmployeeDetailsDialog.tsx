'use client';

import { useState, type FormEvent } from 'react';
import useSWR, { mutate as refresh } from 'swr';
import { api, type ApiError } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import RolePicker from '../../components/RolePicker';
import { AGE_RANGE, DETAIL_LIMITS, GENDERS, ageOf, type EmployeeDetails } from '../../employee-details';
import type { EmployeeProfile } from '../../employee-profile';

/** The fields of the HR record as typed, plus their name: dates stay '' until set, and an age stands in for the birth year. */
type Form = Record<Exclude<keyof EmployeeDetails, 'birthYear'> | 'name' | 'age', string>;
const toForm = (name: string, d: EmployeeDetails, today: string): Form => {
  const { birthYear: _, ...rest } = d;
  return { ...rest, name, joinedOn: d.joinedOn ?? '', dateOfBirth: d.dateOfBirth ?? '', age: String(ageOf(d.dateOfBirth, d.birthYear, today) ?? '') };
};

/** Date of birth when it is known; otherwise just an age, which the API keeps as a birth year so it stays current. */
export function AgeFields({ dateOfBirth, age, today, disabled, onChange }: {
  dateOfBirth: string; age: string; today: string; disabled?: boolean; onChange: (v: { dateOfBirth?: string; age?: string }) => void;
}) {
  const fromBirthday = dateOfBirth ? ageOf(dateOfBirth, null, today) : null;
  return <div className="when-fields two">
    <label>Date of birth<input type="date" min="1900-01-01" max={today} disabled={disabled} value={dateOfBirth} onChange={(e) => onChange({ dateOfBirth: e.target.value })} /></label>
    <label>Age<input type="number" inputMode="numeric" min={AGE_RANGE.min} max={AGE_RANGE.max} step={1} disabled={disabled || !!dateOfBirth}
      placeholder={dateOfBirth ? '' : 'If birthday unknown'} value={fromBirthday ?? (dateOfBirth ? '' : age)} onChange={(e) => onChange({ age: e.target.value })} /></label>
  </div>;
}

/** The birth year to send for a typed age, or null when a date of birth covers it or the age is blank. */
export function birthYearFor(dateOfBirth: string, age: string, today: string): number | null {
  if (dateOfBirth || age.trim() === '') return null;
  return Number(today.slice(0, 4)) - Number(age);
}

export function GenderSelect({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (v: string) => void }) {
  return <label>Gender<select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
    <option value="">Not set</option>
    {GENDERS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
  </select></label>;
}

function DetailsForm({ person, details, today, onClose, onSaved }: {
  person: { id: number; name: string }; details: EmployeeDetails; today: string; onClose: () => void; onSaved: () => void;
}) {
  const [form, setForm] = useState<Form>(() => toForm(person.name, details, today));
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
      const { name, age, ...rest } = form;
      await api(`/api/admin/users/${person.id}`, { method: 'PATCH', body: JSON.stringify({
        ...rest, ...(name.trim() !== person.name ? { name } : {}),
        joinedOn: form.joinedOn || null, dateOfBirth: form.dateOfBirth || null, birthYear: birthYearFor(form.dateOfBirth, age, today),
      }) });
      void refresh('/api/admin/job-titles'); // a new role is offered from now on
      onSaved();
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };

  return <form className="dialog-form db-dialog-wide" onSubmit={save}>
    <div className="section-heading"><h2>Employee details</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
    <div className="when-fields two">
      <label>Full name<input autoFocus autoComplete="off" required maxLength={100} {...field('name')} /></label>
      <GenderSelect value={form.gender} disabled={busy} onChange={(gender) => setForm((f) => ({ ...f, gender }))} />
    </div>
    <AgeFields dateOfBirth={form.dateOfBirth} age={form.age} today={today} disabled={busy} onChange={(v) => setForm((f) => ({ ...f, ...v }))} />
    <div className="when-fields two">
      <RolePicker value={form.jobTitle} disabled={busy} onChange={(jobTitle) => setForm((f) => ({ ...f, jobTitle }))} />
      <label>Phone<input type="tel" inputMode="tel" autoComplete="off" maxLength={32} {...field('phone')} /></label>
    </div>
    <label>Joining date<input type="date" min="1950-01-01" {...field('joinedOn')} /></label>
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
 * Edits an employee's HR record: name, gender, age, job title, phone, joining date, birthday, address, emergency contact and notes.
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
