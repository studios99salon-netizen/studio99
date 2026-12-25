'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import type { EmployeeOverview, EmployeesResponse } from '../../compensation';
import { formatDay, formatTime } from '../../format';
import Icon from '../../components/Icon';
import { ListSkeleton } from '../../components/Skeleton';
import type { DayData } from './Dashboard';
import { DetailsDialog } from './EmployeeDetailsDialog';
import EmployeeCompensation from './EmployeeCompensation';
import type { RequestList } from '../../work-data';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const filters = ['All', 'At work', 'Absent', 'Late'] as const;

function staffStatus(day: DayData | undefined) {
  const result = new Map<number, { label: string; working?: boolean; late?: boolean; absent?: boolean }>();
  if (!day) return result;
  for (const { user, record } of day.present) {
    const working = !record.checkedOutAt;
    const late = record.status?.late;
    const time = formatTime(record.checkedOutAt ?? record.checkedInAt, day.timezone);
    result.set(user.id, { working, late, label: [working ? 'In' : 'Out', time, late && '· Late'].filter(Boolean).join(' ') });
  }
  for (const person of day.absent) result.set(person.id, { label: 'Absent', absent: true });
  for (const person of day.onLeave ?? []) result.set(person.id, { label: person.type === 'remote' ? 'Remote' : 'On leave' });
  for (const person of day.dayOff ?? []) result.set(person.id, { label: 'Day off' });
  for (const person of day.notStarted ?? []) result.set(person.id, { label: 'Not started' });
  return result;
}

export default function OwnerOverview() {
  const attendance = useSWR<DayData, Error>('/api/admin/attendance', { refreshInterval: 30_000 });
  const directory = useSWR<EmployeesResponse, Error>('/api/admin/employees', { refreshInterval: 120_000 });
  const requests = useSWR<RequestList, Error>('/api/admin/requests?status=pending', { refreshInterval: 60_000 });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<typeof filters[number]>('All');
  const [editing, setEditing] = useState<{ person: EmployeeOverview; mode: 'details' | 'pay' } | null>(null);
  const day = attendance.data;
  const employees = directory.data?.employees.filter(person => person.active && person.role !== 'admin') ?? [];
  const statuses = staffStatus(day);
  const search = query.trim().toLowerCase();
  const rows = employees.filter(person => {
    const status = statuses.get(person.id);
    if (filter === 'At work' && !status?.working) return false;
    if (filter === 'Absent' && !status?.absent) return false;
    if (filter === 'Late' && !status?.late) return false;
    return [person.name, person.phone, person.branch, person.jobTitle, person.username].some(value => value?.toLowerCase().includes(search));
  });
  const close = () => setEditing(null);
  const saved = () => { close(); void directory.mutate(); };
  const totals = directory.data?.totals;
  const sources = { attendance, requests, employees: directory };
  return <div className="owner-overview">
    <div className="owner-heading"><h1>Control panel</h1>{day && <time dateTime={day.date}>{formatDay(day.date)}</time>}</div>
    <div className="owner-counts">
      <Link href="/admin"><strong>{day?.present.filter(item => !item.record.checkedOutAt).length ?? '—'}</strong>At work</Link>
      <Link href="/admin"><strong>{day?.absent.length ?? '—'}</strong>Absent</Link>
      <Link href="/admin"><strong>{day?.summary?.late ?? '—'}</strong>Late</Link>
      <Link href="/admin/requests"><strong>{requests.data?.counts.pending ?? '—'}</strong>Pending requests</Link>
    </div>
    {day?.closed && <p>{day.closed}</p>}
    {Object.entries(sources).map(([label, source]) => source.error && <p className="error" key={label} role="alert">
      Couldn’t refresh {label}. <button className="link" onClick={() => void source.mutate()}>Try again</button>
    </p>)}
    <div className="owner-columns">
      <section>
        <div className="owner-heading"><h2>Team today</h2><Link href="/admin">Attendance →</Link></div>
        <input type="search" aria-label="Search employees" placeholder="Search name, phone or branch" value={query} onChange={e => setQuery(e.target.value)} />
        <div className="owner-filters">{filters.map(item => <button key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}</div>
        {!directory.data && !directory.error && <ListSkeleton label="Loading employees" />}
        {rows.map(person => {
          const status = statuses.get(person.id);
          return <details className="owner-person" key={person.id}>
            <summary>
              <span><strong>{person.name}</strong><small>{[person.jobTitle, person.branch].filter(Boolean).join(' · ') || 'No branch assigned'}</small></span>
              <span data-working={status?.working}>{status?.label ?? '—'}</span>
              <Icon name="chevronDown" size={16} />
            </summary>
            <p>{person.phone || 'No phone'} · {person.daysPresent} days present this month</p>
            <p>{person.compensation ? 'Salary ' + money.format(person.compensation.salaryPaise / 100) : 'Salary unset'} · {person.targetQuantity ? person.completedQuantity + ' of ' + person.targetQuantity + ' completed' : 'No targets'}</p>
            <button onClick={() => setEditing({ person, mode: 'details' })}>Details →</button>
            <button onClick={() => setEditing({ person, mode: 'pay' })}>Pay &amp; targets →</button>
          </details>;
        })}
        {directory.data && !rows.length && (day || filter === 'All') && <p className="muted">{employees.length ? 'No matching employees.' : 'No active employees.'}</p>}
      </section>
      <section>
        <div className="owner-heading"><h2>Monthly payroll</h2><Link href="/admin/employees">View all →</Link></div>
        <div className="owner-pay">
          <strong>{totals ? money.format(totals.netPaise / 100) : '—'}</strong>
          <p>{totals ? totals.paid + ' of ' + totals.withPay + ' paid' : 'Net pay'}</p>
          {totals && totals.withoutPay > 0 && <p>{totals.withoutPay} without salary details</p>}
        </div>
        <nav aria-label="Management shortcuts">
          <Link href="/admin/requests">Review requests →</Link>
          <Link href="/admin/tasks">Team tasks →</Link>
          <Link href="/admin/activity">Activity log →</Link>
          <Link href="/admin/codes">Employee codes →</Link>
        </nav>
      </section>
    </div>
    {editing?.mode === 'details' && directory.data && <DetailsDialog person={editing.person} today={directory.data.today} onClose={close} onSaved={saved} />}
    {editing?.mode === 'pay' && <EmployeeCompensation person={editing.person} onClose={close} onSaved={saved} />}
  </div>;
}
