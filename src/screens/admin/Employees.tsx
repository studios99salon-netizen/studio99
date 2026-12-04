'use client';

import { useMemo, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { api, type ApiError } from '../../api';
import type { EmployeeOverview, EmployeesResponse } from '../../compensation';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { ListSkeleton } from '../../components/Skeleton';
import EmployeeCompensation from './EmployeeCompensation';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const quantity = new Intl.NumberFormat('en-IN');
const rupees = (paise: number) => currency.format(paise / 100);
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString([], { month: 'long', year: 'numeric' });
const percent = (done: number, of: number) => (of > 0 ? Math.round((done / of) * 100) : 0);

type Sort = 'name' | 'salary' | 'progress' | 'age';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'salary', label: 'Salary' },
  { value: 'progress', label: 'Target progress' },
  { value: 'age', label: 'Age' },
];

function sortBy(list: EmployeeOverview[], sort: Sort) {
  const byName = (a: EmployeeOverview, b: EmployeeOverview) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const key: Record<Sort, (e: EmployeeOverview) => number> = {
    name: () => 0,
    salary: (e) => -(e.compensation?.salaryPaise ?? -1),
    progress: (e) => -(e.targetQuantity ? e.completedQuantity / e.targetQuantity : -1),
    age: (e) => e.age ?? Number.MAX_SAFE_INTEGER,
  };
  return [...list].sort((a, b) => Number(b.active) - Number(a.active) || key[sort](a) - key[sort](b) || byName(a, b));
}

/** Sets or clears someone's date of birth; age on this screen is worked out from it. */
export function DetailsDialog({ person, today, onClose, onSaved }: { person: Pick<EmployeeOverview, 'id' | 'name' | 'dateOfBirth'>; today: string; onClose: () => void; onSaved: () => void }) {
  const [dob, setDob] = useState(person.dateOfBirth ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await api(`/api/admin/users/${person.id}`, { method: 'PATCH', body: JSON.stringify({ dateOfBirth: dob || null }) });
      onSaved();
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };
  return <Dialog label={`${person.name}’s details`} onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={save}>
      <div className="section-heading"><h2>Employee details</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p>{person.name}</p>
      <label>Date of birth<input autoFocus type="date" min="1900-01-01" max={today} value={dob} disabled={busy} onChange={(e) => setDob(e.target.value)} /><span className="small">Used to show their age. Only administrators can see it. Leave it empty to remove it.</span></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
    </form>
  </Dialog>;
}

function TargetCell({ e }: { e: EmployeeOverview }) {
  const comp = e.compensation;
  if (!comp) return <span className="muted small">No pay set</span>;
  if (!comp.targets.length) return <span className="muted small">No targets</span>;
  const met = e.completedQuantity >= e.targetQuantity;
  return <div className={`employee-progress ${met ? 'is-met' : ''}`}>
    <progress aria-label={`${e.name}: ${e.completedQuantity} of ${e.targetQuantity} completed`} value={Math.min(e.completedQuantity, e.targetQuantity)} max={e.targetQuantity} />
    <span className="small">{percent(e.completedQuantity, e.targetQuantity)}% · {comp.targetsMet} of {comp.targets.length} met</span>
  </div>;
}

export default function Employees() {
  const [month, setMonth] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [showInactive, setShowInactive] = useState(false);
  const [payFor, setPayFor] = useState<EmployeeOverview | null>(null);
  const [detailsFor, setDetailsFor] = useState<EmployeeOverview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { data, error, mutate } = useSWR<EmployeesResponse, Error>(month ? `/api/admin/employees?month=${month}` : '/api/admin/employees', { keepPreviousData: true });
  const shownMonth = month || data?.month || '';

  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const list = data.employees.filter((e) => (showInactive || e.active) && (!q || `${e.name} ${e.email} ${e.branch ?? ''}`.toLowerCase().includes(q)));
    return sortBy(list, sort);
  }, [data, query, sort, showInactive]);
  const inactive = data?.employees.filter((e) => !e.active).length ?? 0;
  const t = data?.totals;

  return <div className="employees">
    <div className="dash-head"><h2>{shownMonth ? monthLabel(shownMonth) : 'Employees'}</h2><label><span className="sr-only">Month</span><input type="month" value={shownMonth} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label></div>
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
    {!data && !error && <ListSkeleton rows={5} label="Loading employees" />}
    {data && t && <>
      <div className="stats four">
        <div className="stat"><b>{t.people}</b><span>Employees</span></div>
        <div className="stat accent"><b>{rupees(t.payrollPaise)}</b><span>Payroll, with bonus</span></div>
        <div className="stat ok"><b>{rupees(t.bonusPaise)}</b><span>Bonus earned</span></div>
        <div className="stat accent"><b>{percent(t.completedQuantity, t.targetQuantity)}%</b><span>{quantity.format(t.completedQuantity)} of {quantity.format(t.targetQuantity)} done</span></div>
      </div>
      {t.withoutPay > 0 && <p className="muted small rules-line">{t.withoutPay === 1 ? '1 employee has' : `${t.withoutPay} employees have`} no pay set for {monthLabel(data.month)}. Use Pay &amp; targets to add it.</p>}

      <div className="employee-tools">
        <label className="grow"><span className="sr-only">Search employees</span><input type="search" placeholder="Search by name, email or branch" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <label><span className="sr-only">Sort by</span><select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>{SORTS.map((s) => <option key={s.value} value={s.value}>Sort: {s.label}</option>)}</select></label>
        {inactive > 0 && <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />Show deactivated ({inactive})</label>}
      </div>

      <div className="employee-table-wrap">
      <table className="employee-table">
        <caption className="sr-only">Employees, their pay and sales targets for {monthLabel(data.month)}</caption>
        <thead><tr>
          <th scope="col">Employee</th><th scope="col" className="num">Age</th><th scope="col" className="num">Salary</th>
          <th scope="col" className="num">Target given</th><th scope="col" className="num">Completed</th><th scope="col">Progress</th>
          <th scope="col" className="num">Bonus</th><th scope="col" className="num">Days present</th><th scope="col"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>
          {rows.map((e) => <tr key={e.id} className={e.active ? '' : 'inactive'}>
            <th scope="row">
              <div className="employee-name">{e.name} {e.role === 'admin' && <span className="tag">Admin</span>} {!e.active && <span className="tag bad">Deactivated</span>}</div>
              <div className="muted small">{[e.branch ?? 'No branch', e.phone || e.email].join(' · ')}</div>
            </th>
            <td className="num" data-label="Age">{e.age ?? <button className="link" onClick={() => setDetailsFor(e)} aria-label={`Add ${e.name}’s date of birth`}>Add</button>}</td>
            <td className="num" data-label="Salary">{e.compensation ? rupees(e.compensation.salaryPaise) : <span className="muted">—</span>}</td>
            <td className="num" data-label="Target given">{e.compensation?.targets.length ? quantity.format(e.targetQuantity) : <span className="muted">—</span>}</td>
            <td className="num" data-label="Completed">{e.compensation?.targets.length ? quantity.format(e.completedQuantity) : <span className="muted">—</span>}</td>
            <td data-label="Progress"><TargetCell e={e} /></td>
            <td className="num" data-label="Bonus">{e.compensation ? rupees(e.compensation.earnedBonusPaise) : <span className="muted">—</span>}</td>
            <td className="num" data-label="Days present">{e.daysPresent}</td>
            <td className="employee-actions">
              <button className="link" onClick={() => { setNotice(null); setPayFor(e); }} aria-label={`Pay and targets for ${e.name}`}>Pay &amp; targets</button>
              <button className="link" onClick={() => { setNotice(null); setDetailsFor(e); }} aria-label={`Details for ${e.name}`}>Details</button>
            </td>
          </tr>)}
        </tbody>
      </table>
      </div>
      {rows.length === 0 && <ul className="list"><li className="muted">{data.employees.length === 0 ? 'No employees yet. Add people in the People tab.' : 'No employees match your search.'}</li></ul>}
    </>}
    {payFor && <EmployeeCompensation person={payFor} onClose={() => setPayFor(null)} onSaved={() => {
      setNotice(`Pay and targets saved for ${payFor.name}.`);
      setPayFor(null);
      void mutate();
    }} />}
    {detailsFor && data && <DetailsDialog person={detailsFor} today={data.today} onClose={() => setDetailsFor(null)} onSaved={() => {
      setNotice(`Details saved for ${detailsFor.name}.`);
      setDetailsFor(null);
      void mutate();
    }} />}
  </div>;
}
