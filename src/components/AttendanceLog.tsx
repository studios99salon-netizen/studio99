'use client';

import { useAttendanceHistory } from '../attendance-data';
import { formatDuration, formatTime } from '../format';
import { Skeleton } from './Skeleton';
import { previewAttendance } from '../reference-data';
import DayStatusTags from './DayStatusTags';
import type { AttendanceRecord } from '../api';

function formatShift(r: AttendanceRecord, zone?: string) {
  return {
    date: r.date, clockIn: formatTime(r.checkedInAt, zone),
    clockOut: r.checkedOutAt ? formatTime(r.checkedOutAt, zone) : '—',
    workHours: formatDuration(r.workMinutes), record: r,
  };
}

export default function AttendanceLog({ preview = false, sample }: { preview?: boolean; sample?: AttendanceRecord | null }) {
  const { data, error, mutate } = useAttendanceHistory(!preview);
  const today = preview ? '2026-01-26' : data?.today;
  const rows = preview
    ? [...sample ? [formatShift(sample, 'Asia/Kolkata')] : [], ...previewAttendance]
    : data?.records.map(r => formatShift(r, data.timezone));
  const days = today ? Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() - i);
    const date = d.toISOString().slice(0, 10);
    const title = i === 0 ? 'Today' : i === 1 ? 'Yesterday' : d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
    return { date, title, label: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) };
  }) : [];
  return <section className="attendance-log" aria-label="Your recent shifts">
    <div className="section-heading"><h2>Last 7 days</h2></div>
    {error ? <div className="card"><p className="error" role="alert">{error.message}</p>
      <button className="btn secondary" onClick={() => void mutate()}>Try again</button></div>
      : !today || !rows ? <div role="status" aria-label="Loading shifts">
        {[0, 1, 2].map(i => <Skeleton key={i} className="shift-placeholder" />)}</div>
      : <ul className="shift-list">{days.map(day => {
        const shift = rows.find(row => row.date === day.date);
        const record = shift && 'record' in shift ? shift.record : undefined;
        return <li key={day.date}>
          <div className="shift-summary">
            <time dateTime={day.date}>{day.title} <span className="muted">{day.label}</span></time>
            {shift && shift.workHours !== '—' && <span><span className="sr-only">Worked </span>{shift.workHours}</span>}
          </div>
          {shift ? <p className="shift-times small">
            <span><span className="muted">In </span>{shift.clockIn}</span>
            <span><span className="muted">Out </span>{shift.clockOut}</span>
          </p> : <p className="muted small">No clock-in recorded</p>}
          {record && (record.status?.late || record.status?.missedCheckout || record.manual || record.corrected)
            ? <DayStatusTags record={record} compact /> : null}
        </li>;
      })}</ul>}
  </section>;
}
