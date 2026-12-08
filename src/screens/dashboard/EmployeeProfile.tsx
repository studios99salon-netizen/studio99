'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import useSWR from 'swr';
import { ArrowRight } from 'lucide-react';
import { ApiError, api } from '../../api';
import DayStatusTags from '../../components/DayStatusTags';
import { GoalList } from '../../components/GoalsCard';
import Icon from '../../components/Icon';
import type { EmployeeProfile as Profile } from '../../employee-profile';
import { formatDay, formatDuration, formatTime } from '../../format';
import { requestTypeLabel, taskStatusLabel, taskStatusTone } from '../../work-data';
import EmployeeCompensation from '../admin/EmployeeCompensation';
import { DetailsDialog } from '../admin/Employees';
import { DashHeader, Progress, Section, StatRow, monthLabel, quantity, rupees } from './parts';

const EMPLOYEES = '/dashboard/employees/';
export const profileHref = (id: number) => `${EMPLOYEES}profile/?id=${id}`;

const ACCESS = { admin: 'Admin', manager: 'Branch manager', staff: 'Staff' } as const;
const REQUEST_TONE = { pending: 'accent', approved: 'green', declined: 'red' } as const;
const REQUEST_LABEL = { pending: 'Pending', approved: 'Approved', declined: 'Declined' } as const;
const day = (ms: number) => new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const when = (ms: number, timeZone: string) => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone });
const dash = <span className="muted">—</span>;
const answer = (v: boolean | null) => (v === null ? 'Not answered yet' : v ? 'Agreed' : 'Turned off');

/** Everything the owner can see about one employee, for the chosen month. Opened from the Employees table. */
export default function EmployeeProfile() {
  const id = Number(useSearchParams().get('id'));
  const valid = Number.isSafeInteger(id) && id > 0;
  const [month, setMonth] = useState('');
  const [editing, setEditing] = useState<'pay' | 'details' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, error, mutate } = useSWR<Profile, ApiError>(valid ? `/api/admin/employees/${id}${month ? `?month=${month}` : ''}` : null, { keepPreviousData: true });
  const back = <Link className="db-back" href={EMPLOYEES}><Icon name="arrow" size={16} />All employees</Link>;

  if (!valid || error?.status === 404) return <div className="db-page">{back}<DashHeader eyebrow="Employee" title="Not found" /><p className="muted">This employee doesn’t exist. Pick someone from the Employees list.</p></div>;
  if (error && !data) return <div className="db-page">{back}<div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div></div>;
  if (!data) return <div className="db-page" role="status" aria-label="Loading employee">{back}
    {Array.from({ length: 5 }, (_, i) => <p key={i} aria-hidden="true"><span className="skeleton sk-line" style={{ width: `${70 - i * 9}%` }} /></p>)}
  </div>;

  const { employee: e, compensation: comp, attendance: att, timezone } = data;
  const open = data.goals.filter((g) => !g.done);
  const done = data.goals.filter((g) => g.done);
  const saved = (message: string) => { setEditing(null); setFailure(null); setNotice(message); void mutate(); };
  const forward = async () => {
    if (busy) return;
    setBusy(true); setFailure(null); setNotice(null);
    try {
      await api(`/api/admin/users/${e.id}/mailbox`, { method: 'POST' });
      saved(`Mail to ${e.email} is now forwarded.`);
    } catch (err) { setFailure((err as ApiError).message); } finally { setBusy(false); }
  };

  return <div className="db-page">
    {back}
    <DashHeader eyebrow={`${ACCESS[e.access]} · ${e.branch ?? 'No branch'}${e.active ? '' : ' · Access removed'}`} title={e.name}>
      <label><span className="sr-only">Month</span><input className="db-month" type="month" value={data.month} onChange={(ev) => ev.target.value && setMonth(ev.target.value)} /></label>
      {e.active && <Link className="cb-link" href={`/dashboard/messages/?to=${e.id}`}>Message <ArrowRight size={14} aria-hidden="true" /></Link>}
      <button className="btn primary compact" onClick={() => { setNotice(null); setEditing('pay'); }}>Edit pay &amp; targets</button>
    </DashHeader>

    {notice && <p className="notice" role="status">{notice}</p>}
    {failure && <p className="error" role="alert">{failure}</p>}
    {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}

    <StatRow label={`${e.name} in ${monthLabel(data.month)}`} stats={[
      { label: 'Days present', value: att.daysPresent, tone: 'ok', note: att.manualDays ? `${att.manualDays} added by a manager` : undefined },
      { label: 'Late arrivals', value: att.lateDays, tone: att.lateDays ? 'bad' : 'neutral' },
      { label: 'Hours worked', value: formatDuration(att.workMinutes), tone: 'accent' },
      { label: 'Pay with bonus', value: comp ? rupees(comp.grossPaise) : '—', tone: 'accent', note: comp ? `${rupees(comp.salaryPaise)} salary + ${rupees(comp.earnedBonusPaise)} bonus` : 'No salary set' },
    ]} />

    <Section label="Details">
      <dl className="db-facts db-profile-facts">
        <dt>Sign-in email</dt><dd>{e.email}</dd>
        {e.mailbox && <><dt>Company mail</dt><dd>{e.mailbox === 'forwarding' ? 'Forwarded to the owner’s inbox'
          : <>Not forwarded yet · <button className="link inline" disabled={busy} onClick={() => void forward()}>{busy ? 'Turning on…' : 'Turn on forwarding'}</button></>}</dd></>}
        <dt>Phone</dt><dd>{e.phone || dash}</dd>
        <dt>Home branch</dt><dd>{e.branch ?? dash}</dd>
        <dt>Access</dt><dd>{ACCESS[e.access]}{e.managedBranches.length > 0 && <span className="muted"> · manages {e.managedBranches.join(', ')}</span>}</dd>
        <dt>Account</dt><dd>{e.active ? 'Active' : 'Access removed'} · made {day(e.createdAt)}</dd>
        <dt>Date of birth</dt><dd>{e.dateOfBirth ? <>{new Date(`${e.dateOfBirth}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })} · {e.age} years · </> : null}
          <button className="link inline" onClick={() => { setNotice(null); setEditing('details'); }}>{e.dateOfBirth ? 'Change' : 'Add date of birth'}</button></dd>
        <dt>Face scan</dt><dd>{e.faceEnrolled ? `Set up${e.faceEnrolledAt ? ` on ${day(e.faceEnrolledAt)}` : ''}` : 'Not set up'}</dd>
        <dt>Face check consent</dt><dd>{answer(e.consent.face)}</dd>
        <dt>Location consent</dt><dd>{answer(e.consent.location)}</dd>
        <dt>Terms</dt><dd>{e.consent.terms ? `Accepted${e.consent.termsAt ? ` on ${day(e.consent.termsAt)}` : ''}` : 'Not accepted yet'}</dd>
      </dl>
      <p className="muted small">Change their access, password or face scan in <Link className="link inline" href="/dashboard/people/">People &amp; access</Link>.</p>
    </Section>

    <Section label="Pay & targets" aside={<span className="muted small">{monthLabel(data.month)}</span>}>
      {comp ? <dl className="db-facts db-profile-facts">
        <dt>Base salary</dt><dd className="db-num">{rupees(comp.salaryPaise)}</dd>
        <dt>Bonus earned</dt><dd className="db-num">{rupees(comp.earnedBonusPaise)}</dd>
        <dt>Gross</dt><dd className="db-num"><b>{rupees(comp.grossPaise)}</b></dd>
      </dl> : <p className="muted">No salary set for this month. <button className="link inline" onClick={() => setEditing('pay')}>Set salary</button></p>}
      {comp && <h3 className="db-subhead">Targets{comp.targets.length ? ` · ${comp.targetsMet} of ${comp.targets.length} met` : ''}</h3>}
      {comp && (comp.targets.length ? <ul className="db-targets">{comp.targets.map((t) => <li key={t.label}>
        <div><span>{t.label}</span><span className="db-num">{quantity.format(t.completedQuantity)} <span className="muted">/ {quantity.format(t.targetQuantity)}</span></span></div>
        <Progress done={t.completedQuantity} of={t.targetQuantity} label={`${t.label}: ${t.completedQuantity} of ${t.targetQuantity}`} />
        <span className="small muted">{t.targetMet ? `Met · ${rupees(t.earnedBonusPaise)} bonus added` : `${rupees(t.bonusPaise)} bonus when met · ${quantity.format(Math.max(0, t.targetQuantity - t.completedQuantity))} to go`}</span>
      </li>)}</ul> : <p className="muted small">No targets set for this month.</p>)}
    </Section>

    <Section label="Attendance" count={att.records.length} aside={<span className="muted small">{monthLabel(data.month)}</span>}>
      {att.records.length ? <div className="db-table-wrap">
        <table className="db-table">
          <caption className="sr-only">{e.name}’s attendance in {monthLabel(data.month)}</caption>
          <thead><tr><th scope="col">Day</th><th scope="col">In</th><th scope="col">Out</th><th scope="col" className="num">Hours</th><th scope="col">Branch</th><th scope="col">Notes</th></tr></thead>
          <tbody>{att.records.map((r) => <tr key={r.id}>
            <th scope="row">{formatDay(r.date)}</th>
            <td>{formatTime(r.checkedInAt, timezone)}</td>
            <td>{r.checkedOutAt ? formatTime(r.checkedOutAt, timezone) : dash}</td>
            <td className="num">{formatDuration(r.workMinutes)}</td>
            <td>{r.siteName ?? dash}</td>
            <td><DayStatusTags record={r} compact /></td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="muted">No attendance recorded in {monthLabel(data.month)}.</p>}
    </Section>

    <Section label="Goals" count={data.goals.length}>
      {data.goals.length === 0 ? <p className="muted">{e.name} hasn’t set any goals yet. Employees add their own in Profile.</p> : <>
        {open.length > 0 && <GoalList goals={open} label="Open goals" />}
        {done.length > 0 && <><p className="group-label goals-done-label">Done</p><GoalList goals={done} label="Finished goals" /></>}
      </>}
    </Section>

    <Section label="Requests" count={data.requests.length}>
      {data.requests.length ? <ul className="db-profile-list">{data.requests.map((r) => <li key={r.id}>
        <span><b>{requestTypeLabel[r.type]}</b> · {formatDay(r.startDate)}{r.endDate !== r.startDate && ` to ${formatDay(r.endDate)}`}<br /><span className="muted">{r.reason}{r.reviewNote && ` · Note: ${r.reviewNote}`}</span></span>
        <span className="meta"><span className={`pill ${REQUEST_TONE[r.status]}`}>{REQUEST_LABEL[r.status]}</span>Asked {day(r.createdAt)}</span>
      </li>)}</ul> : <p className="muted">No leave or other requests yet.</p>}
    </Section>

    <Section label="Tasks" count={data.tasks.length}>
      {data.tasks.length ? <ul className="db-profile-list">{data.tasks.map((t) => <li key={t.id}>
        <span><b>{t.title}</b>{t.description && <><br /><span className="muted">{t.description}</span></>}</span>
        <span className="meta"><span className={`pill ${taskStatusTone[t.status]}`}>{taskStatusLabel[t.status]}</span>{t.dueDate && `Due ${formatDay(t.dueDate)}`}</span>
      </li>)}</ul> : <p className="muted">No tasks assigned.</p>}
    </Section>

    <Section label="Signed-in devices" count={data.devices.length}>
      {data.devices.length ? <ul className="db-profile-list">{data.devices.map((d, i) => <li key={i}>
        <span><b>{d.device ?? 'Unknown device'}</b>{d.platform && ` · ${d.platform === 'android' ? 'Android app' : 'Web'}`}{d.appVersion && ` ${d.appVersion}`}{d.place && <span className="muted"> · {d.place}</span>}</span>
        <span className="meta">{d.lastSeenAt ? `Last active ${when(d.lastSeenAt, timezone)}` : d.signedInAt ? `Signed in ${when(d.signedInAt, timezone)}` : 'Signed in'}</span>
      </li>)}</ul> : <p className="muted">Not signed in on any device.</p>}
    </Section>

    {editing === 'pay' && <EmployeeCompensation person={e} onClose={() => setEditing(null)} onSaved={() => saved(`Pay and targets saved for ${e.name}.`)} />}
    {editing === 'details' && <DetailsDialog person={e} today={data.today} onClose={() => setEditing(null)} onSaved={() => saved(`Details saved for ${e.name}.`)} />}
  </div>;
}
