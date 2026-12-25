'use client';

import useSWR from 'swr';
import { api } from '../../api';
import { useClockFormat } from '../../clock-format';
import type { DayKind, EmployeeProfile } from '../../employee-profile';
import { formatDay, formatDuration, todayLocal } from '../../format';
import DayStatusTags from '../../components/DayStatusTags';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { Skeleton } from '../../components/Skeleton';
import Figure from '../../components/ui/Figure';
import { TileRow } from '../../components/ui/Tile';

const DAYS = 30;
const WITHOUT_SHIFT: Partial<Record<DayKind, string>> = {
  absent: 'Absent', leave: 'On leave', remote: 'Working from home', off: 'Day off', pending: 'Not in yet',
};

const daysBefore = (date: string, days: number) => {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - days);
  return day.toISOString().slice(0, 10);
};

/** One employee's last 30 days. The server answers by month, so this joins every month the 30 days touch. */
async function loadShifts([, id]: [string, number]) {
  const today = todayLocal();
  const months = [...new Set(Array.from({ length: DAYS }, (_, i) => daysBefore(today, i).slice(0, 7)))];
  const answers = await Promise.all(months.map((month) => api<EmployeeProfile>(`/api/admin/employees/${id}?month=${month}`)));
  const { today: until, timezone } = answers[0];
  const from = daysBefore(until, DAYS - 1);
  const records = new Map(answers.flatMap((a) => a.attendance.records).map((record) => [record.date, record]));
  const kinds = new Map(answers.flatMap((a) => a.attendance.days ?? []).map((day) => [day.date, day]));
  const days = Array.from({ length: DAYS }, (_, i) => daysBefore(until, i))
    .map((date) => ({ date, record: records.get(date), kind: kinds.get(date)?.kind, note: kinds.get(date)?.note }))
    .filter((day) => day.record || (day.kind && WITHOUT_SHIFT[day.kind]));
  return { from, until, timezone, days };
}

/** The owner's record of when someone checked in and out, newest day first. */
export default function ShiftHistory({ person, onClose }: { person: { id: number; name: string }; onClose: () => void }) {
  const { time } = useClockFormat();
  const { data, error, mutate } = useSWR(['shifts', person.id], loadShifts);
  const shifts = data?.days.flatMap((day) => day.record ?? []) ?? [];
  const late = shifts.filter((record) => record.status?.late).length;
  const minutes = shifts.reduce((sum, record) => sum + (record.workMinutes ?? 0), 0);
  return <Dialog label={`${person.name}’s last ${DAYS} days`} onClose={onClose}>
    <div className="dialog-form shift-history">
      <div className="section-heading"><h2>{person.name}</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p className="muted">In and out times, last {DAYS} days</p>
      {error ? <p className="error" role="alert">{(error as Error).message}<button className="link" onClick={() => void mutate()}>Try again</button></p>
        : !data ? <div className="stack" role="status" aria-label="Loading times">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="sk-tile" />)}</div>
        : <>
          <div className="stats three">
            <div className="stat"><b>{shifts.length}</b><span>Days in</span></div>
            <div className="stat"><b>{late}</b><span>Late</span></div>
            <div className="stat"><b><Figure>{`${Math.round(minutes / 60)}h`}</Figure></b><span>Worked</span></div>
          </div>
          {data.days.length === 0 ? <div className="empty-card"><p>No attendance in the last {DAYS} days.</p></div>
            : <ul className="shift-days">{data.days.map(({ date, record, kind, note }) => <li key={date} className={`tile${record ? '' : ' is-slim'}`}>
              {record ? <>
                <TileRow eyebrow={<time dateTime={date}>{formatDay(date)}{date === data.until && ', today'}</time>}
                  title={<span className="shift-times"><span><i>In</i> {time(record.checkedInAt, data.timezone)}</span> <span>{record.checkedOutAt ? <><i>Out</i> {time(record.checkedOutAt, data.timezone)}</> : <i>{date === data.until ? 'Still in' : 'No check-out'}</i>}</span></span>}
                  figure={record.workMinutes !== null && record.checkedOutAt ? <><span className="sr-only">Worked </span><Figure>{formatDuration(record.workMinutes)}</Figure></> : undefined} />
                <DayStatusTags record={record} compact />
              </> : <TileRow title={<time dateTime={date}>{formatDay(date)}</time>} figure={note || (kind && WITHOUT_SHIFT[kind])} />}
            </li>)}</ul>}
        </>}
    </div>
  </Dialog>;
}
