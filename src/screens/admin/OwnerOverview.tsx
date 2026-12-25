'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import type { EmployeeOverview, EmployeesResponse } from '../../compensation';
import { formatDay, formatTime } from '../../format';
import WorkspaceIcon from '../../components/WorkspaceIcon';
import { useArrival } from '../../motion/useArrival';
import Icon from '../../components/Icon';
import { ListSkeleton } from '../../components/Skeleton';
import type { DayData } from './Dashboard';
import { DetailsDialog } from './EmployeeDetailsDialog';
import EmployeeCompensation from './EmployeeCompensation';
import AdminRequests from './Requests';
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
  const [branch, setBranch] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<typeof filters[number]>('All');
  const [editing, setEditing] = useState<{ person: EmployeeOverview; mode: 'details' | 'pay' } | null>(null);
  const results = useArrival(JSON.stringify([branch, filter]));
  const day = attendance.data;
  const employees = directory.data?.employees.filter(person => person.active && person.role !== 'admin') ?? [];
  const statuses = staffStatus(day);
  const search = query.trim().toLowerCase();
  const branches = [...new Set(employees.map(person => person.branch).filter((name): name is string => !!name))].sort();
  const team = employees.filter(person => !branch || person.branch === branch);
  const counts = {
    All: team.length,
    'At work': team.filter(person => statuses.get(person.id)?.working).length,
    Absent: team.filter(person => statuses.get(person.id)?.absent).length,
    Late: team.filter(person => statuses.get(person.id)?.late).length,
  };
  const rows = team.filter(person => {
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
    <nav className="owner-actions" aria-label="Manage team">
      <Link href="/admin/codes"><Icon name="badge" />Codes</Link>
      <Link href="/admin/tasks"><WorkspaceIcon name="clipboard" size={20} />Tasks</Link>
      <Link href="/admin/messages"><Icon name="message" />Messages</Link>
      <Link href="/admin/activity"><Icon name="history" />Activity</Link>
    </nav>
    <button className="owner-review" aria-expanded={reviewing} onClick={() => setReviewing(!reviewing)}>
      <WorkspaceIcon name="history" size={20} />Pending requests <strong>{requests.data?.counts.pending ?? '—'}</strong>
      <Icon name="chevronDown" size={16} />
    </button>
    {reviewing && <div className="owner-review-body"><AdminRequests /></div>}
    <div className="owner-heading"><h1>Team today</h1>{day && <time dateTime={day.date}>{formatDay(day.date)}</time>}</div>
    {branches.length > 1 && <select aria-label="Filter by branch" value={branch} onChange={e => setBranch(e.target.value)}>
      <option value="">All branches</option>
      {branches.map(name => <option key={name}>{name}</option>)}
    </select>}
    <div className="owner-counts" role="group" aria-label="Filter employees by attendance">
      {filters.map(item => <button key={item} aria-pressed={filter === item} onClick={() => { setFilter(item); setQuery(''); }}>
        <strong>{directory.data && (day || item === 'All') ? counts[item] : '—'}</strong>{item}
      </button>)}
    </div>
    {day?.closed && <p>{day.closed}</p>}
    {Object.entries(sources).map(([label, source]) => source.error && <p className="error" key={label} role="alert">
      Couldn’t refresh {label}. <button className="link" onClick={() => void source.mutate()}>Try again</button>
    </p>)}
    <div className="owner-sections">
      <section ref={results}>
        <div className="owner-heading"><h2>{filter === 'All' ? 'Employees' : filter}</h2><Link href="/admin">Attendance →</Link></div>
        <input type="search" aria-label="Search employees" placeholder="Search name, phone or branch" value={query} onChange={e => setQuery(e.target.value)} />
        {!directory.data && !directory.error && <ListSkeleton label="Loading employees" />}
        {rows.map(person => {
          const status = statuses.get(person.id);
          return <details className="owner-person" key={person.id}>
            <summary>
              <span><strong>{person.name}</strong><small>{[person.jobTitle, person.branch].filter(Boolean).join(' · ') || 'No branch assigned'}</small></span>
              <span data-working={status?.working}>{status?.label ?? '—'}</span>
              <Icon name="chevronDown" size={16} />
            </summary>
            <div className="owner-record">
              <p>{person.phone || 'No phone'} · {person.daysPresent} days present this month</p>
              <p>{person.compensation ? 'Salary ' + money.format(person.compensation.salaryPaise / 100) : 'Salary unset'} · {person.targetQuantity ? person.completedQuantity + ' of ' + person.targetQuantity + ' completed' : 'No targets'}</p>
              <button onClick={() => setEditing({ person, mode: 'details' })}>Details →</button>
              <button onClick={() => setEditing({ person, mode: 'pay' })}>Pay &amp; targets →</button>
            </div>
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
      </section>
    </div>
    {editing?.mode === 'details' && directory.data && <DetailsDialog person={editing.person} today={directory.data.today} onClose={close} onSaved={saved} />}
    {editing?.mode === 'pay' && <EmployeeCompensation person={editing.person} onClose={close} onSaved={saved} />}
  </div>;
}
