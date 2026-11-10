import type { AttendanceRecord } from '../api';
import { formatDuration, formatTime } from '../format';

/** Clock-in, clock-out and worked time for one day, as three aligned figures. */
export default function TodayTimes({ record, timeZone }: { record: AttendanceRecord | null | undefined; timeZone?: string }) {
  const cell = (label: string, value: string | null) => <div><dt>{label}</dt><dd className={value ? undefined : 'empty'}>{value ?? '—'}</dd></div>;
  return <dl className="today-times">
    {cell('Clock in', record ? formatTime(record.checkedInAt, timeZone) : null)}
    {cell('Clock out', record?.checkedOutAt ? formatTime(record.checkedOutAt, timeZone) : null)}
    {cell('Worked', record?.workMinutes != null ? formatDuration(record.workMinutes) : null)}
  </dl>;
}
