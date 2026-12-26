'use client';

import type { AttendanceRecord } from '../api';
import { useAttendanceHistory } from '../attendance-data';
import { useClockFormat } from '../clock-format';
import { formatDuration } from '../format';
import { previewAttendance } from '../reference-data';
import DayStatusTags from './DayStatusTags';
import { Skeleton } from './Skeleton';
import Figure from './ui/Figure';
import Tile from './ui/Tile';

interface Shift { date: string; start: string; end: string | null; worked: string | null; record?: AttendanceRecord }

/** The last seven days as cards: when I worked, and for how long. */
export default function AttendanceLog({ preview = false }: { preview?: boolean }) {
  const { data, error, mutate } = useAttendanceHistory(!preview);
  const { time, clock } = useClockFormat();
  if (error) return <div className="card"><p className="error" role="alert">{error.message}</p><button className="btn" onClick={() => void mutate()}>Try again</button></div>;
  const today = preview ? '2026-01-26' : data?.today;
  if (!today) return <div className="stack" role="status" aria-label="Loading shifts">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="sk-tile" />)}</div>;
  const shifts: Shift[] = preview
    ? previewAttendance.map((row) => ({ date: row.date, start: clock(row.clockIn), end: clock(row.clockOut), worked: row.workHours }))
    : data!.records.map((record) => ({
      date: record.date, record, start: time(record.checkedInAt, data!.timezone),
      end: record.checkedOutAt ? time(record.checkedOutAt, data!.timezone) : null,
      worked: record.workMinutes === null ? null : formatDuration(record.workMinutes),
    }));
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(`${today}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() - i);
    const label = day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    return { date: day.toISOString().slice(0, 10), label: i === 0 ? `Today, ${label}` : i === 1 ? `Yesterday, ${label}` : label };
  });
  return <section aria-label="Your last seven days">{days.map((day) => {
    const shift = shifts.find((row) => row.date === day.date);
    const label = <time dateTime={day.date}>{day.label}</time>;
    if (!shift) return <Tile key={day.date} size="slim" title={label} figure="No clock-in" />;
    return <Tile key={day.date} eyebrow={label} title={shift.end ? <>{shift.start}–{shift.end}</> : `Since ${shift.start}`}
      figure={shift.worked ? <><span className="sr-only">Worked </span><Figure>{shift.worked}</Figure></> : undefined}>
      {shift.record && <DayStatusTags record={shift.record} compact />}
    </Tile>;
  })}</section>;
}
