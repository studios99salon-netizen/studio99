import type { AttendanceRecord } from '../api';
import { formatDuration } from '../format';

/** The rules engine's verdict for a day, as small tags. Renders nothing for an ordinary on-time day. */
export default function DayStatusTags({ record, compact = false }: { record: AttendanceRecord; compact?: boolean }) {
  const s = record.status;
  if (!s) return null;
  const tags: { label: string; tone: string }[] = [];
  if (s.missedCheckout) tags.push({ label: 'Missed check-out', tone: 'red' });
  if (s.late) tags.push({ label: compact ? `Late ${formatDuration(s.lateMinutes)}` : `Late by ${formatDuration(s.lateMinutes)}`, tone: 'accent' });
  if (s.earlyLeaveMinutes > 0) tags.push({ label: `Left ${formatDuration(s.earlyLeaveMinutes)} early`, tone: 'accent' });
  if (s.overtimeMinutes > 0) tags.push({ label: `+${formatDuration(s.overtimeMinutes)} overtime`, tone: 'green' });
  if (s.dayType === 'half') tags.push({ label: 'Half day', tone: 'neutral' });
  if (s.dayType === 'short') tags.push({ label: 'Short day', tone: 'neutral' });
  if (record.manual) tags.push({ label: 'Added by manager', tone: 'neutral' });
  else if (record.corrected) tags.push({ label: 'Corrected', tone: 'neutral' });
  if (!tags.length) return null;
  return <span className="status-tags">{tags.map((t) => <span key={t.label} className={`pill small-pill ${t.tone}`}>{t.label}</span>)}</span>;
}
