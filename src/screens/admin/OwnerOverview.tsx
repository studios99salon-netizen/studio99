'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { useClockFormat } from '../../clock-format';
import type { EmployeeOverview, EmployeesResponse } from '../../compensation';
import { formatDay } from '../../format';
import { useArrival } from '../../motion/useArrival';
import Icon from '../../components/Icon';
import { Skeleton } from '../../components/Skeleton';
import AvatarStack, { initialsOf } from '../../components/ui/AvatarStack';
import Figure from '../../components/ui/Figure';
import PillSwitch from '../../components/ui/PillSwitch';
import SmoothHeight from '../../components/ui/SmoothHeight';
import Tile, { TileIcon, TileRow } from '../../components/ui/Tile';
import type { DayData } from './Dashboard';
import ShiftHistory from './ShiftHistory';
import { DetailsDialog } from './EmployeeDetailsDialog';
import EmployeeCompensation from './EmployeeCompensation';
import type { RequestList } from '../../work-data';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const filters = ['All', 'In', 'Absent', 'Late'] as const;

/** Where one person stands today: `figure` is the large word or time on their card. */
interface Status { figure: string; note?: string; time?: boolean; working?: boolean; late?: boolean; absent?: boolean }

function staffStatus(day: DayData | undefined, time: (ms: number, timeZone?: string) => string) {
  const result = new Map<number, Status>();
  if (!day) return result;
  for (const { user, record } of day.present) {
    const working = !record.checkedOutAt;
    const late = record.status?.late;
    result.set(user.id, {
      working, late, time: true, figure: time(record.checkedOutAt ?? record.checkedInAt, day.timezone),
      note: [working ? 'In' : 'Left', late && 'late'].filter(Boolean).join(', '),
    });
  }
  for (const person of day.absent) result.set(person.id, { figure: 'Absent', absent: true });
  for (const person of day.onLeave ?? []) result.set(person.id, { figure: person.type === 'remote' ? 'Remote' : 'On leave' });
  for (const person of day.dayOff ?? []) result.set(person.id, { figure: 'Day off' });
  for (const person of day.notStarted ?? []) result.set(person.id, { figure: 'Not in yet' });
  return result;
}

/** The owner's first screen: who is in, what is waiting, what the month costs. */
export default function OwnerOverview() {
  const { time } = useClockFormat();
  const attendance = useSWR<DayData, Error>('/api/admin/attendance', { refreshInterval: 30_000 });
  const directory = useSWR<EmployeesResponse, Error>('/api/admin/employees', { refreshInterval: 120_000 });
  const requests = useSWR<RequestList, Error>('/api/admin/requests?status=pending', { refreshInterval: 60_000 });
  const [branch, setBranch] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<typeof filters[number]>('All');
  const [editing, setEditing] = useState<{ person: EmployeeOverview; mode: 'details' | 'pay' | 'times' } | null>(null);
  const results = useArrival(JSON.stringify([branch, filter]));
  const day = attendance.data;
  const employees = directory.data?.employees.filter(person => person.active && person.role !== 'admin') ?? [];
  const statuses = staffStatus(day, time);
  const search = query.trim().toLowerCase();
  const branches = [...new Set(employees.map(person => person.branch).filter((name): name is string => !!name))].sort();
  const team = employees.filter(person => !branch || person.branch === branch);
  const counts = {
    All: team.length,
    In: team.filter(person => statuses.get(person.id)?.working).length,
    Absent: team.filter(person => statuses.get(person.id)?.absent).length,
    Late: team.filter(person => statuses.get(person.id)?.late).length,
  };
  const rows = team.filter(person => {
    const status = statuses.get(person.id);
    if (filter === 'In' && !status?.working) return false;
    if (filter === 'Absent' && !status?.absent) return false;
    if (filter === 'Late' && !status?.late) return false;
    return [person.name, person.phone, person.branch, person.jobTitle, person.username].some(value => value?.toLowerCase().includes(search));
  });
  const close = () => setEditing(null);
  const saved = () => { close(); void directory.mutate(); };
  const totals = directory.data?.totals;
  const sources = { attendance, requests, employees: directory };
  const pending = requests.data?.counts.pending;
  const known = !!directory.data && !!day;
  const waiting = Object.values(sources).some((source) => !source.data && !source.error);
  return <div className="owner-overview" data-loading={waiting || undefined}>
    <div className="top-row owner-top">
      <AvatarStack people={team.map((person) => ({ id: person.id, name: person.name, on: !!statuses.get(person.id)?.working }))} label={`${counts.In} of ${counts.All} at work`} />
      <Link href="/admin/messages" className="icon-button" aria-label="Message the team"><Icon name="message" size={24} /></Link>
    </div>
    <div className="owner-title"><h1>{known ? <>{counts.In} of {counts.All}<br />at work</> : <><span className="sr-only">Team today</span><span aria-hidden="true"><span className="ghost">0 of 00</span><br /><span className="ghost">at work</span></span></>}</h1>{day && <time dateTime={day.date}>{formatDay(day.date).split(', ').map((part, i) => <span key={part}>{i > 0 && <br />}{part}{i === 0 && ','}</span>)}</time>}</div>
    {day?.closed && <p className="page-intro">{day.closed}</p>}
    {Object.entries(sources).map(([label, source]) => source.error && <p className="error" key={label} role="alert">
      Couldn’t refresh {label}. <button className="link" onClick={() => void source.mutate()}>Try again</button>
    </p>)}
    <Tile size="main" href="/admin/employees" lead={<TileIcon><Icon name="user" size={20} /></TileIcon>} eyebrow="Pay this month"
      title={totals ? <>{totals.paid} of {totals.withPay} paid<br /><span className="muted small">{totals.withoutPay > 0 ? `${totals.withoutPay} without a salary` : totals.paid < totals.withPay ? `${totals.withPay - totals.paid} left to pay` : 'All done'}</span></>
        : <><span className="sr-only">Loading…</span><span aria-hidden="true"><span className="ghost">0 of 0 paid</span><br /><span className="ghost small">0 left to pay</span></span></>}
      figure={totals ? money.format(totals.netPaise / 100) : <span className="ghost" aria-hidden="true">₹0,00,000</span>} />
    {/* Everything below waits for its data, so nothing already on screen is pushed down. */}
    {waiting ? <div className="stack owner-loading" role="status" aria-label="Loading the team">{[0, 1, 2].map((i) => <Skeleton key={i} className="sk-tile" />)}</div> : <>
    <SmoothHeight className={pending ? 'home-tiles' : undefined}>{!!pending && <Tile href="/admin/requests" lead={<TileIcon><Icon name="calendar" size={20} /></TileIcon>} eyebrow="Requests" title={pending === 1 ? 'Waiting for your answer' : 'Waiting for your answers'} figure={pending} />}</SmoothHeight>

    <h2 className="group-label">Team</h2>
    <div className="owner-filters">
      {branches.length > 1 && <select aria-label="Filter by branch" value={branch} onChange={e => setBranch(e.target.value)}>
        <option value="">All branches</option>
        {branches.map(name => <option key={name}>{name}</option>)}
      </select>}
      <PillSwitch label="Filter employees by attendance" value={filter} onChange={(next) => { setFilter(next); setQuery(''); }}
        options={filters.map((item) => ({ value: item, label: item, count: directory.data && (day || item === 'All') ? counts[item] : undefined }))} />
      <input type="search" aria-label="Search employees" placeholder="Search name, phone or branch" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    <section ref={results} className="owner-list" aria-label="Employees">
      {rows.map(person => {
        const status = statuses.get(person.id);
        return <details className="tile person-tile" name="owner-person" key={person.id}>
          <summary>
            <TileRow lead={<span className="tile-icon" aria-hidden="true">{initialsOf(person.name)}<i className="person-mark" data-state={status?.late ? 'late' : status?.working ? 'working' : undefined} /></span>}
              eyebrow={[person.jobTitle, person.branch].filter(Boolean).join(' · ') || undefined} title={person.name}
              figure={<>{status?.note && <span className="sr-only">{status.note} </span>}{status?.time ? <Figure>{status.figure}</Figure> : <span className="tile-word">{status?.figure ?? '–'}</span>}</>} />
          </summary>
          <div className="person-more">
            <dl>
              {status?.note && <div><dt>Today</dt><dd>{status.note} at {status.figure}</dd></div>}
              <div><dt>Phone</dt><dd>{person.phone ? <a href={`tel:${person.phone.replace(/[^+\d]/g, '')}`}>{person.phone}</a> : 'Not added'}</dd></div>
              <div><dt>This month</dt><dd>{person.daysPresent} days present</dd></div>
              <div><dt>Salary</dt><dd>{person.compensation ? money.format(person.compensation.salaryPaise / 100) : 'Not set'}</dd></div>
              {!!person.targetQuantity && <div><dt>Targets</dt><dd>{person.completedQuantity} of {person.targetQuantity}</dd></div>}
            </dl>
            <button className="btn block times-button" onClick={() => setEditing({ person, mode: 'times' })}><Icon name="clock" size={18} />Check-in and check-out times</button>
            <div className="item-actions">
              <button className="btn" onClick={() => setEditing({ person, mode: 'details' })}>Details</button>
              <button className="btn primary" onClick={() => setEditing({ person, mode: 'pay' })}>Pay and targets</button>
            </div>
          </div>
        </details>;
      })}
      {directory.data && !rows.length && (day || filter === 'All') && <div className="empty-card"><p>{employees.length ? 'No matching employees.' : 'No active employees.'}</p></div>}
    </section></>}
    {editing?.mode === 'details' && directory.data && <DetailsDialog person={editing.person} today={directory.data.today} onClose={close} onSaved={saved} />}
    {editing?.mode === 'times' && <ShiftHistory person={editing.person} onClose={close} />}
    {editing?.mode === 'pay' && <EmployeeCompensation person={editing.person} onClose={close} onSaved={saved} />}
  </div>;
}
