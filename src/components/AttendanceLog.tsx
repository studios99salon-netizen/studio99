'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useAttendanceHistory } from '../attendance-data';
import { formatDuration, formatTime, todayLocal } from '../format';
import { Skeleton } from './Skeleton';
import { previewAttendance } from '../reference-data';
import Icon from './Icon';
import FlashText from '../motion/FlashText';
import DayStatusTags from './DayStatusTags';
import type { AttendanceRecord } from '../api';

const pad = (n: number) => String(n).padStart(2, '0');
const clock = formatTime;
const rowDate = (ymd: string) => {
  const d = new Date(`${ymd}T12:00:00`);
  return `${d.toLocaleDateString('en-GB', { weekday: 'short' })}, ${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}`;
};

/** Only the exceptions that matter in the shift list: late, missed check-out, corrected or added by a manager. */
function logTags(r: AttendanceRecord) {
  if (!r.status?.late && !r.status?.missedCheckout && !r.corrected && !r.manual) return null;
  return <DayStatusTags record={{ ...r, status: r.status && { ...r.status, overtimeMinutes: 0, earlyLeaveMinutes: 0, dayType: null } }} compact />;
}

/** The current month and the five before it, labelled the way the reference reads ("This month", "Last month", …). */
function monthOptions(current: string) {
  const [y, m] = current.split('-').map(Number);
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(y, m - 1 - i, 1);
    const value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    const label = i === 0 ? 'This month' : i === 1 ? 'Last month' : d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    return { value, label };
  });
}

export default function AttendanceLog({ preview = false }: { preview?: boolean }) {
  const current = preview ? '2026-01' : todayLocal().slice(0, 7);
  const [month, setMonth] = useState(current);
  const options = useMemo(() => monthOptions(current), [current]);
  const { data, error, mutate } = useAttendanceHistory(month, !preview);
  const rows = preview
    ? previewAttendance.filter((r) => r.date.startsWith(month))
    : data?.records.map((r) => ({ tags: logTags(r), id: r.id, date: r.date, clockIn: clock(r.checkedInAt, data.timezone), clockOut: r.checkedOutAt ? clock(r.checkedOutAt, data.timezone) : '—', workHours: formatDuration(r.workMinutes) }));
  return <section className="attendance-log">
    <div className="section-heading"><FlashText as="h2" text="Shifts" trigger="visible" />
      <label className="month-select"><span className="sr-only">Attendance month</span><select value={month} onChange={(e) => setMonth(e.target.value)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select><Icon name="chevronDown" size={14} /></label>
    </div>
    {error ? <div className="card"><p className="error" role="alert">{error.message}</p><button className="btn secondary" onClick={() => void mutate()}>Try again</button></div>
      : !rows ? <div role="status" aria-label="Loading shifts">{[0, 1, 2].map(i => <Skeleton key={i} className="shift-placeholder" />)}</div>
      : !rows.length ? <div className="empty-card"><strong>No check-ins this month</strong><p>Days you clock in will be listed here.</p></div>
      : <ul className="shift-list">{rows.map(r => <li key={r.id}>
        <div className="shift-summary">
          <time dateTime={r.date}>{rowDate(r.date)}</time>
          <span><span className="sr-only">Worked </span>{r.workHours}</span>
        </div>
        <p className="muted small">
          <span className="sr-only">Clock in </span>{r.clockIn}
          <span aria-hidden="true"> – </span><span className="sr-only">Clock out </span>{r.clockOut}
        </p>
        {'tags' in r ? (r.tags as ReactNode) : null}
      </li>)}</ul>}
  </section>;
}
