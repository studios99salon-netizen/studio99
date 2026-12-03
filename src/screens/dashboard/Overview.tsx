'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { accessOf } from '../../api';
import { useAuth } from '../../auth';
import type { EmployeesResponse } from '../../compensation';
import DayStatusTags from '../../components/DayStatusTags';
import { Skeleton } from '../../components/Skeleton';
import { formatClock, formatDuration, formatTime } from '../../format';
import type { DayData } from '../admin/Dashboard';
import { DashHeader, PersonCell, Progress, Section, StatRow, longDate, monthLabel, percent, quantity, rupees } from './parts';

function greeting(hour: number) {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function Loading({ rows = 4 }: { rows?: number }) {
  return <div role="status" aria-label="Loading" className="db-loading">
    {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="sk-line" style={{ width: `${90 - i * 12}%`, height: 14 }} />)}
  </div>;
}

/** A single bar split into who is in, on leave and absent, so the day reads at a glance. */
function DayBar({ day }: { day: DayData }) {
  const present = day.present.length;
  const leave = day.onLeave?.length ?? 0;
  const absent = day.absent.length;
  const total = present + leave + absent;
  if (!total) return null;
  const share = (n: number) => `${(n / total) * 100}%`;
  return <div className="db-daybar">
    <div className="db-daybar-track" aria-hidden="true">
      {present > 0 && <span className="ok" style={{ width: share(present) }} />}
      {leave > 0 && <span className="neutral" style={{ width: share(leave) }} />}
      {absent > 0 && <span className="bad" style={{ width: share(absent) }} />}
    </div>
    <p className="small muted">{percent(present, total)}% of the team is in · {present} of {total}</p>
  </div>;
}

export default function Overview() {
  const { user } = useAuth();
  const isAdmin = accessOf(user) === 'admin';
  const day = useSWR<DayData, Error>('/api/admin/attendance', { refreshInterval: 60_000 });
  const month = useSWR<EmployeesResponse, Error>(isAdmin ? '/api/admin/employees' : null);
  const d = day.data;
  const s = d?.summary;
  const firstName = user?.name.split(/\s+/)[0] ?? '';

  const stillIn = d?.present.filter((p) => !p.record.checkedOutAt) ?? [];
  const leaders = month.data?.employees
    .filter((e) => e.active && e.targetQuantity > 0)
    .sort((a, b) => b.completedQuantity / b.targetQuantity - a.completedQuantity / a.targetQuantity)
    .slice(0, 6) ?? [];
  const t = month.data?.totals;

  return <div className="db-page">
    <DashHeader eyebrow={d ? longDate(d.date) : 'Today'} title={`${greeting(new Date().getHours())}, ${firstName}`}>
      <Link className="btn secondary compact" href="/dashboard/attendance/">Open attendance</Link>
    </DashHeader>

    {day.error && <div className="error" role="alert">{day.error.message}<button className="link" onClick={() => void day.mutate()}>Try again</button></div>}
    {!d && !day.error && <Loading rows={3} />}
    {d && <>
      <StatRow label="Today’s attendance" stats={[
        { label: 'Present', value: s?.present ?? d.present.length, tone: 'ok' },
        { label: 'Late', value: s?.late ?? 0, tone: 'accent' },
        { label: 'Absent', value: s?.absent ?? d.absent.length, tone: 'bad' },
        { label: 'On leave', value: s?.onLeave ?? d.onLeave?.length ?? 0 },
        { label: 'Still in', value: stillIn.length, tone: 'accent', note: d.rules ? `Shift ${formatClock(d.rules.shiftStart)}–${formatClock(d.rules.shiftEnd)}` : undefined },
      ]} />
      <DayBar day={d} />

      <Section label="In today" count={d.present.length} aside={<Link className="db-more" href="/dashboard/attendance/">All attendance</Link>}>
        {d.present.length === 0 ? <p className="muted">No one has clocked in yet today.</p> : <ul className="db-rows">
          {d.present.map(({ user: p, record }) => <li key={record.id}>
            <PersonCell person={p} meta={record.siteName ?? (record.manual ? 'Added by manager' : 'Removed location')} />
            <span className="db-times"><span><span className="muted small">In</span> {formatTime(record.checkedInAt, d.timezone)}</span>
              <span><span className="muted small">Out</span> {record.checkedOutAt ? formatTime(record.checkedOutAt, d.timezone) : '—'}</span>
              <span className="muted small">{record.checkedOutAt ? formatDuration(record.workMinutes) : 'Still in'}</span></span>
            <span className="db-row-tags"><DayStatusTags record={record} compact /></span>
          </li>)}
        </ul>}
      </Section>

      <Section label="Not in yet" count={d.absent.length}>
        {d.absent.length === 0 ? <p className="muted">Everyone who’s working today has clocked in.</p> : <ul className="db-chips">
          {d.absent.map((p) => <li key={p.id}><PersonCell person={p} /></li>)}
        </ul>}
      </Section>

      {!!d.onLeave?.length && <Section label="On leave" count={d.onLeave.length}>
        <ul className="db-chips">{d.onLeave.map((p) => <li key={p.id}><PersonCell person={p} meta={p.type === 'remote' ? 'Working from home' : 'Approved leave'} /></li>)}</ul>
      </Section>}
    </>}

    {isAdmin && <Section label={month.data ? monthLabel(month.data.month) : 'This month'} aside={<Link className="db-more" href="/dashboard/employees/">Salaries &amp; targets</Link>}>
      {month.error && <div className="error" role="alert">{month.error.message}<button className="link" onClick={() => void month.mutate()}>Try again</button></div>}
      {!month.data && !month.error && <Loading rows={2} />}
      {t && <>
        <StatRow label="This month’s pay and targets" stats={[
          { label: 'Payroll with bonus', value: rupees(t.payrollPaise), tone: 'accent' },
          { label: 'Bonus earned', value: rupees(t.bonusPaise), tone: 'ok' },
          { label: 'Sales target', value: `${percent(t.completedQuantity, t.targetQuantity)}%`, tone: 'accent', note: `${quantity.format(t.completedQuantity)} of ${quantity.format(t.targetQuantity)} done` },
        ]} />
        {t.withoutPay > 0 && <p className="small muted db-hint">{t.withoutPay === 1 ? '1 employee has' : `${t.withoutPay} employees have`} no salary set this month. <Link href="/dashboard/employees/">Add it</Link></p>}
        <h3 className="db-subhead">Closest to target</h3>
        {leaders.length === 0 ? <p className="muted">No sales targets set this month yet.</p> : <ol className="db-leaders">
          {leaders.map((e) => <li key={e.id}>
            <PersonCell person={e} meta={e.branch ?? 'No branch'} />
            <span className="db-num">{quantity.format(e.completedQuantity)} <span className="muted">/ {quantity.format(e.targetQuantity)}</span></span>
            <Progress done={e.completedQuantity} of={e.targetQuantity} label={`${e.name}: ${e.completedQuantity} of ${e.targetQuantity}`} />
          </li>)}
        </ol>}
      </>}
    </Section>}
  </div>;
}
