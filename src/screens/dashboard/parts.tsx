'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { AttendanceRecord } from '../../api';
import type { Compensation } from '../../compensation';
import { formatDuration } from '../../format';
import { RiseTitle } from './corbel';
import type { DayData, Person } from '../admin/Dashboard';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const quantity = new Intl.NumberFormat('en-IN');
export const rupees = (paise: number) => currency.format(paise / 100);
export const percent = (done: number, of: number) => (of > 0 ? Math.round((done / of) * 100) : 0);
export const monthLabel = (ym: string) => new Date(`${ym}-01T12:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
export const longDate = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** The page head: a small date or context line over a title whose letters rise out of their mask. */
export function DashHeader({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return <header className="db-header mb-5 flex min-h-12 flex-wrap items-end gap-x-6 gap-y-3 max-md:mb-4">
    <div className="grid min-w-0 flex-1 gap-1.5"><span className="cb-muted text-[13px]">{eyebrow}</span><RiseTitle key={title} text={title} /></div>
    {children && <div className="db-header-actions">{children}</div>}
  </header>;
}

export type Tone = 'ok' | 'accent' | 'bad' | 'neutral';
export interface Stat { label: string; value: ReactNode; tone?: Tone; note?: ReactNode }

/** Big tabular figures separated by hairlines; the coloured square carries the meaning next to its label. */
export function StatRow({ stats, label }: { stats: Stat[]; label: string }) {
  return <dl className="db-stats" aria-label={label} style={{ '--cols': stats.length } as React.CSSProperties}>
    {stats.map((s) => <div key={s.label} className={s.tone ?? ''}>
      <dt>{s.label}</dt><dd>{s.value}</dd>{s.note && <dd className="db-stat-note">{s.note}</dd>}
    </div>)}
  </dl>;
}

/** A left label column and content, separated from the previous section by a hairline. */
export function Section({ label, count, aside, children }: { label: string; count?: number; aside?: ReactNode; children: ReactNode }) {
  return <section className="db-section">
    <div className="db-section-label"><h2 className="eyebrow">{label}{count !== undefined && <span>{'\u00A0'}· {count}</span>}</h2>{aside}</div>
    <div className="db-section-body">{children}</div>
  </section>;
}

export function Progress({ done, of, label }: { done: number; of: number; label: string }) {
  const met = of > 0 && done >= of;
  return <span className={`db-progress ${met ? 'is-met' : ''}`}>
    <span className="db-progress-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={of} aria-valuenow={Math.min(done, of)}>
      <span style={{ transform: `scaleX(${of > 0 ? Math.min(1, done / of) : 0})` }} />
    </span>
    <span className="small">{percent(done, of)}%</span>
  </span>;
}

/** Where each person stands on a given day, worked out from the day's attendance response. */
export type DayState =
  | { kind: 'in' | 'late' | 'done' | 'present'; record: AttendanceRecord }
  | { kind: 'absent' }
  | { kind: 'leave' | 'remote' | 'off' | 'not-started' };

export function dayStates(day: DayData | undefined): Map<number, DayState> {
  const map = new Map<number, DayState>();
  if (!day) return map;
  for (const { user, record } of day.present) {
    // A past day left open shows as present; its "Missed check-out" tag carries the detail.
    const kind = record.checkedOutAt ? 'done' : record.status?.missedCheckout ? 'present' : record.status?.late ? 'late' : 'in';
    map.set(user.id, { kind, record });
  }
  for (const p of day.absent) map.set(p.id, { kind: 'absent' });
  for (const p of day.onLeave ?? []) map.set(p.id, { kind: p.type });
  for (const p of day.dayOff ?? []) map.set(p.id, { kind: 'off' });
  for (const p of day.notStarted ?? []) map.set(p.id, { kind: 'not-started' });
  return map;
}

const STATE_LABEL: Record<DayState['kind'], { label: string; tone: string }> = {
  in: { label: 'In', tone: 'green' },
  late: { label: 'In · late', tone: 'accent' },
  done: { label: 'Clocked out', tone: 'neutral' },
  present: { label: 'Present', tone: 'green' },
  absent: { label: 'Absent', tone: 'red' },
  leave: { label: 'On leave', tone: 'neutral' },
  remote: { label: 'Working from home', tone: 'neutral' },
  off: { label: 'Day off', tone: 'neutral' },
  'not-started': { label: 'Not started', tone: 'neutral' },
};

export function StatePill({ state }: { state: DayState | undefined }) {
  if (!state) return <span className="muted small db-dash">—</span>;
  const { label, tone } = STATE_LABEL[state.kind];
  return <span className={`pill ${tone}`}>{label}</span>;
}

function Initial({ name }: { name: string }) {
  return <span className="db-avatar" aria-hidden="true">{name.trim().charAt(0).toUpperCase() || '?'}</span>;
}

export function PersonCell({ person, meta }: { person: Pick<Person, 'name'>; meta?: ReactNode }) {
  return <span className="db-person"><Initial name={person.name} /><span><b>{person.name}</b>{meta && <span className="muted small">{meta}</span>}</span></span>;
}

/** The month's overtime, as a line in a pay breakdown (before gross). Nothing when there is none. */
export function OvertimeFact({ comp }: { comp: Compensation }) {
  if (!comp.overtimePaise) return null;
  return <><dt>Overtime · {formatDuration(comp.overtimeMinutes)}</dt><dd className="db-num">+{rupees(comp.overtimePaise)}</dd></>;
}

/** Absent days taken off pay, as a line in a pay breakdown (after deductions). Nothing when none are. */
export function AbsenceFact({ comp }: { comp: Compensation }) {
  if (!comp.absencePaise) return null;
  return <><dt>Absent · {comp.absentDays === 1 ? '1 day' : `${comp.absentDays} days`} at {rupees(comp.perDayPaise)}</dt><dd className="db-num">−{rupees(comp.absencePaise)}</dd></>;
}

/** Says attendance has not started on `date` (or at all), with where the owner starts it. Nothing once it counts. */
export function NotStartedNotice({ start, date }: { start: string | null | undefined; date: string }) {
  if (start === undefined || (start !== null && date >= start)) return null;
  return <p className="notice info" role="status">
    {start === null ? 'Attendance hasn’t started yet, so nobody is marked absent and pay ignores attendance.' : `Attendance starts on ${new Date(`${start}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. Days before it aren’t counted.`}{' '}
    Set the start date in <Link className="link inline" href="/dashboard/branches/">Branches</Link>.
  </p>;
}
