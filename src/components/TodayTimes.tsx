import type { AttendanceRecord } from '../api';
import { formatDuration, formatTime } from '../format';

/** Clock-in, clock-out and worked time for one day, as three aligned figures. */
export default function TodayTimes({ record }: { record: AttendanceRecord | null | undefined }) {
  const cell = (label: string, value: string | null) => <div><dt>{label}</dt><dd className={value ? undefined : 'empty'}>{value ?? '—'}</dd></div>;
  return <dl className="today-times">
    {cell('Clock in', record ? formatTime(record.checkedInAt) : null)}
    {cell('Clock out', record?.checkedOutAt ? formatTime(record.checkedOutAt) : null)}
    {cell('Worked', record?.workMinutes != null ? formatDuration(record.workMinutes) : null)}
  </dl>;
}
