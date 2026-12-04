'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import useSWR from 'swr';
import type { EmployeeOverview, EmployeesResponse } from '../../compensation';
import Icon from '../../components/Icon';
import { formatTime } from '../../format';
import type { DayData } from '../admin/Dashboard';
import EmployeeCompensation from '../admin/EmployeeCompensation';
import { DetailsDialog } from '../admin/Employees';
import AddEmployeesDialog from './AddEmployees';
import { profileHref } from './EmployeeProfile';
import { AddPersonDialog } from './People';
import { DashHeader, PersonCell, Progress, StatePill, StatRow, dayStates, monthLabel, percent, quantity, rupees, type DayState } from './parts';

type Sort = 'name' | 'salary' | 'progress' | 'present';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'salary', label: 'Salary' },
  { value: 'progress', label: 'Target progress' },
  { value: 'present', label: 'Days present' },
];
type Filter = 'all' | 'in' | 'out' | 'met' | 'nopay';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'in', label: 'In today' },
  { value: 'out', label: 'Not in today' },
  { value: 'met', label: 'Target met' },
  { value: 'nopay', label: 'No salary set' },
];

const isIn = (s: DayState | undefined) => s?.kind === 'in' || s?.kind === 'late' || s?.kind === 'done' || s?.kind === 'present';
const ratio = (e: EmployeeOverview) => (e.targetQuantity ? e.completedQuantity / e.targetQuantity : -1);

function sortBy(list: EmployeeOverview[], sort: Sort) {
  const key: Record<Sort, (e: EmployeeOverview) => number> = {
    name: () => 0,
    salary: (e) => -(e.compensation?.salaryPaise ?? -1),
    progress: (e) => -ratio(e),
    present: (e) => -e.daysPresent,
  };
  return [...list].sort((a, b) => Number(b.active) - Number(a.active) || key[sort](a) - key[sort](b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/** The selected employee's month in full: salary, every target and the bonus it carries. */
function EmployeePanel({ e, state, timezone, onPay, onDetails, onClose }: {
  e: EmployeeOverview; state: DayState | undefined; timezone?: string; onPay: () => void; onDetails: () => void; onClose: () => void;
}) {
  const comp = e.compensation;
  return <aside className="db-panel" aria-label={`${e.name}’s details`}>
    <div className="db-panel-head">
      <PersonCell person={e} meta={e.branch ?? 'No branch'} />
      <button className="icon-button" onClick={onClose} aria-label="Close details"><Icon name="close" size={18} /></button>
    </div>
    <dl className="db-facts">
      <dt>Today</dt><dd><StatePill state={state} />{state && 'record' in state && timezone && <span className="muted small"> {state.record.checkedOutAt
        ? `${formatTime(state.record.checkedInAt, timezone)}–${formatTime(state.record.checkedOutAt, timezone)}`
        : `since ${formatTime(state.record.checkedInAt, timezone)}`}</span>}</dd>
      <dt>Email</dt><dd>{e.email}</dd>
      <dt>Phone</dt><dd>{e.phone || <span className="muted">—</span>}</dd>
      <dt>Age</dt><dd>{e.age ?? <button className="link inline" onClick={onDetails}>Add date of birth</button>}</dd>
      <dt>Days present</dt><dd>{e.daysPresent} this month</dd>
    </dl>
    <h3 className="db-subhead">Pay</h3>
    {comp ? <dl className="db-facts">
      <dt>Base salary</dt><dd className="db-num">{rupees(comp.salaryPaise)}</dd>
      <dt>Bonus earned</dt><dd className="db-num">{rupees(comp.earnedBonusPaise)}</dd>
      <dt>Gross</dt><dd className="db-num"><b>{rupees(comp.grossPaise)}</b></dd>
    </dl> : <p className="muted small">No salary set for this month.</p>}
    <h3 className="db-subhead">Targets{comp?.targets.length ? ` · ${comp.targetsMet} of ${comp.targets.length} met` : ''}</h3>
    {comp?.targets.length ? <ul className="db-targets">{comp.targets.map((t) => <li key={t.label}>
      <div><span>{t.label}</span><span className="db-num">{quantity.format(t.completedQuantity)} <span className="muted">/ {quantity.format(t.targetQuantity)}</span></span></div>
      <Progress done={t.completedQuantity} of={t.targetQuantity} label={`${t.label}: ${t.completedQuantity} of ${t.targetQuantity}`} />
      <span className="small muted">{t.targetMet ? `Met · ${rupees(t.earnedBonusPaise)} bonus added` : `${rupees(t.bonusPaise)} bonus when met · ${quantity.format(Math.max(0, t.targetQuantity - t.completedQuantity))} to go`}</span>
    </li>)}</ul> : <p className="muted small">No targets set for this month.</p>}
    <button className="btn primary compact" onClick={onPay}>Edit pay &amp; targets</button>
    <Link className="btn secondary compact" href={profileHref(e.id)}>Open full profile</Link>
  </aside>;
}

export default function Employees() {
  const [month, setMonth] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [filter, setFilter] = useState<Filter>('all');
  const [showInactive, setShowInactive] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [payFor, setPayFor] = useState<EmployeeOverview | null>(null);
  const [detailsFor, setDetailsFor] = useState<EmployeeOverview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState<'one' | 'several' | null>(null);
  const { data, error, mutate } = useSWR<EmployeesResponse, Error>(month ? `/api/admin/employees?month=${month}` : '/api/admin/employees', { keepPreviousData: true });
  const day = useSWR<DayData, Error>('/api/admin/attendance', { refreshInterval: 60_000 });
  const states = useMemo(() => dayStates(day.data), [day.data]);
  const shownMonth = month || data?.month || '';

  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const list = data.employees.filter((e) => {
      if (!showInactive && !e.active) return false;
      if (q && !`${e.name} ${e.email} ${e.branch ?? ''} ${e.phone}`.toLowerCase().includes(q)) return false;
      if (filter === 'in') return isIn(states.get(e.id));
      if (filter === 'out') return e.active && !isIn(states.get(e.id));
      if (filter === 'met') return e.targetQuantity > 0 && e.completedQuantity >= e.targetQuantity;
      if (filter === 'nopay') return !e.compensation;
      return true;
    });
    return sortBy(list, sort);
  }, [data, query, sort, filter, showInactive, states]);
  const selected = data?.employees.find((e) => e.id === selectedId) ?? null;
  const inactive = data?.employees.filter((e) => !e.active).length ?? 0;
  const t = data?.totals;

  return <div className="db-page">
    <DashHeader eyebrow="Employees" title={shownMonth ? monthLabel(shownMonth) : 'Employees'}>
      <label><span className="sr-only">Month</span><input className="db-month" type="month" value={shownMonth} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
      <button className="btn primary compact" onClick={() => { setNotice(null); setAdding('one'); }}><Icon name="plus" size={16} />Add employee</button>
      <button className="btn secondary compact" onClick={() => { setNotice(null); setAdding('several'); }}>Add several</button>
    </DashHeader>

    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
    {t && <StatRow label="Team totals" stats={[
      { label: 'Employees', value: t.people },
      { label: 'Payroll with bonus', value: rupees(t.payrollPaise), tone: 'accent' },
      { label: 'Bonus earned', value: rupees(t.bonusPaise), tone: 'ok' },
      { label: 'Sales target', value: `${percent(t.completedQuantity, t.targetQuantity)}%`, tone: 'accent', note: `${quantity.format(t.completedQuantity)} of ${quantity.format(t.targetQuantity)} done` },
    ]} />}

    <div className="db-toolbar">
      <div className="db-filters" role="group" aria-label="Show">
        {FILTERS.map((f) => <button key={f.value} className={filter === f.value ? 'active' : ''} aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>{f.label}</button>)}
      </div>
      <label className="db-search"><span className="sr-only">Search employees</span><input type="search" placeholder="Search name, email, phone or branch" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <label><span className="sr-only">Sort by</span><select className="db-select" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>{SORTS.map((s) => <option key={s.value} value={s.value}>Sort: {s.label}</option>)}</select></label>
      {inactive > 0 && <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />Deactivated ({inactive})</label>}
    </div>

    <div className={`db-split ${selected ? 'has-panel' : ''}`}>
      <div className="db-table-wrap">
        <table className="db-table db-table-select">
          <caption className="sr-only">Employees, today’s attendance, pay and sales targets for {shownMonth && monthLabel(shownMonth)}</caption>
          <thead><tr>
            <th scope="col">Employee</th><th scope="col">Today</th><th scope="col" className="num">Salary</th>
            <th scope="col" className="num">Target</th><th scope="col" className="num">Done</th><th scope="col">Progress</th>
            <th scope="col" className="num">Bonus</th><th scope="col" className="num">Days</th><th scope="col"><span className="sr-only">Full profile</span></th>
          </tr></thead>
          <tbody>
            {!data && !error && Array.from({ length: 6 }, (_, i) => <tr key={i} aria-hidden="true"><td colSpan={9}><span className="skeleton sk-line" style={{ width: `${75 - i * 8}%` }} /></td></tr>)}
            {rows.map((e) => {
              const targets = !!e.compensation?.targets.length;
              return <tr key={e.id} className={`${e.active ? '' : 'inactive'} ${e.id === selectedId ? 'selected' : ''}`}>
                <th scope="row"><button className="db-row-button" onClick={() => setSelectedId(e.id === selectedId ? null : e.id)} aria-expanded={e.id === selectedId}>
                  <PersonCell person={e} meta={<>{e.branch ?? 'No branch'}{e.role === 'admin' && ' · Admin'}{!e.active && ' · Deactivated'}</>} />
                </button></th>
                <td>{e.active ? <StatePill state={states.get(e.id)} /> : <span className="muted small">—</span>}</td>
                <td className="num">{e.compensation ? rupees(e.compensation.salaryPaise) : <button className="link" onClick={() => setPayFor(e)}>Set salary</button>}</td>
                <td className="num">{targets ? quantity.format(e.targetQuantity) : <span className="muted">—</span>}</td>
                <td className="num">{targets ? quantity.format(e.completedQuantity) : <span className="muted">—</span>}</td>
                <td>{targets ? <Progress done={e.completedQuantity} of={e.targetQuantity} label={`${e.name}: ${e.completedQuantity} of ${e.targetQuantity}`} /> : <span className="muted small">{e.compensation ? 'No targets' : '—'}</span>}</td>
                <td className="num">{e.compensation ? rupees(e.compensation.earnedBonusPaise) : <span className="muted">—</span>}</td>
                <td className="num">{e.daysPresent}</td>
                <td><Link className="link" href={profileHref(e.id)} aria-label={`Open ${e.name}’s full profile`}>Profile</Link></td>
              </tr>;
            })}
          </tbody>
        </table>
        {data && rows.length === 0 && <p className="muted db-empty">{data.employees.length === 0 ? 'No employees yet. Add your first employee to get started.' : 'No employees match this filter.'}</p>}
      </div>
      {selected && <EmployeePanel key={selected.id} e={selected} state={states.get(selected.id)} timezone={day.data?.timezone}
        onPay={() => { setNotice(null); setPayFor(selected); }} onDetails={() => { setNotice(null); setDetailsFor(selected); }} onClose={() => setSelectedId(null)} />}
    </div>

    {adding === 'one' && <AddPersonDialog onClose={() => setAdding(null)} onCreated={(message) => { setAdding(null); setNotice(message); void mutate(); }} />}
    {adding === 'several' && <AddEmployeesDialog takenEmails={data?.employees.map((e) => e.email) ?? []} onClose={() => setAdding(null)}
      onCreated={(count) => { setNotice(count === 1 ? '1 login created.' : `${count} logins created.`); void mutate(); }} />}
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
