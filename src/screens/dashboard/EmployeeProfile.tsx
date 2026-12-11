'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Fragment, useState } from 'react';
import useSWR, { mutate as refresh } from 'swr';
import { ArrowRight } from 'lucide-react';
import { ApiError, api, shownEmail } from '../../api';
import { useTodayAttendance } from '../../attendance-data';
import { useAuth } from '../../auth';
import DayStatusTags from '../../components/DayStatusTags';
import { GoalList } from '../../components/GoalsCard';
import Icon from '../../components/Icon';
import { genderLabel, tenure } from '../../employee-details';
import type { DayKind, EmployeeProfile as Profile } from '../../employee-profile';
import { formatDay, formatDuration, formatTime } from '../../format';
import { requestTypeLabel, taskStatusLabel, taskStatusTone } from '../../work-data';
import EmployeeCompensation from '../admin/EmployeeCompensation';
import { DetailsDialog } from '../admin/EmployeeDetailsDialog';
import EmployeeFace from '../admin/EmployeeFace';
import MarkPaid from '../admin/MarkPaid';
import { AccessDialog, ConfirmDialog, peopleHref, type Confirm } from './People';
import { AbsenceFact, DashHeader, OvertimeFact, Progress, Section, StatRow, monthLabel, quantity, rupees } from './parts';

const EMPLOYEES = '/dashboard/employees/';
export const profileHref = (id: number) => `${EMPLOYEES}profile/?id=${id}`;

const ACCESS = { admin: 'Admin', manager: 'Branch manager', staff: 'Staff' } as const;
const REQUEST_TONE = { pending: 'accent', approved: 'green', declined: 'red' } as const;
const REQUEST_LABEL = { pending: 'Pending', approved: 'Approved', declined: 'Declined' } as const;
const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const when = (ms: number, timeZone: string) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone });
const dash = <span className="muted db-dash">—</span>;
const longDay = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const DAY_LABEL: Record<DayKind, string> = {
  present: 'Present', absent: 'Absent', leave: 'On leave', remote: 'From home', off: 'Day off', 'not-started': 'Not started', upcoming: 'Upcoming', pending: 'Not in yet',
};
const DAY_TONE: Record<DayKind, string> = { present: 'green', absent: 'red', leave: 'neutral', remote: 'neutral', off: 'neutral', 'not-started': 'neutral', upcoming: 'neutral', pending: 'neutral' };
const answer = (v: boolean | null) => (v === null ? 'Not answered yet' : v ? 'Agreed' : 'Turned off');

/** Everything the owner can see about one employee, for the chosen month. Opened from the Employees table. */
export default function EmployeeProfile() {
  const { user: me } = useAuth();
  const faceMode = useTodayAttendance().data?.faceCheck;
  const id = Number(useSearchParams().get('id'));
  const valid = Number.isSafeInteger(id) && id > 0;
  const [month, setMonth] = useState('');
  const [editing, setEditing] = useState<'pay' | 'details' | 'paid' | 'access' | 'face' | null>(null);
  const [confirm, setConfirm] = useState<Confirm['kind'] | null>(null);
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
  const isMe = e.id === me?.id;
  const byDate = new Map(att.records.map((r) => [r.date, r]));
  const open = data.goals.filter((g) => !g.done);
  const done = data.goals.filter((g) => g.done);
  const saved = (message: string) => {
    setEditing(null); setConfirm(null); setFailure(null); setNotice(message);
    void mutate(); void refresh('/api/admin/users'); void refresh((k) => typeof k === 'string' && k.startsWith('/api/admin/employees'));
  };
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
    <DashHeader eyebrow={`${e.details.jobTitle || ACCESS[e.access]} · ${e.branch ?? 'No branch'}${e.active ? '' : ' · Access removed'}`} title={e.name}>
      <label><span className="sr-only">Month</span><input className="db-month" type="month" value={data.month} onChange={(ev) => ev.target.value && setMonth(ev.target.value)} /></label>
      <button className="btn primary compact" onClick={() => { setNotice(null); setEditing('pay'); }}>Edit pay &amp; targets</button>
      {e.active && <Link className="cb-link" href={`/dashboard/messages/?to=${e.id}`}>Message <ArrowRight size={14} aria-hidden="true" /></Link>}
    </DashHeader>

    {notice && <p className="notice" role="status">{notice}</p>}
    {failure && <p className="error" role="alert">{failure}</p>}
    {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}

    <StatRow label={`${e.name} in ${monthLabel(data.month)}`} stats={[
      { label: 'Days present', value: att.workingDays ? <>{att.daysPresent}<span className="muted"> / {att.workingDays}</span></> : att.daysPresent, tone: 'ok',
        note: [!!att.workingDays && 'working days so far', att.manualDays && `${att.manualDays} added by a manager`].filter(Boolean).join(' · ') || undefined },
      { label: 'Absent', value: att.absentDays ?? '—', tone: att.absentDays ? 'bad' : 'neutral',
        note: [att.lateDays && `${att.lateDays} late`, att.leaveDays && `${att.leaveDays} on leave`, att.remoteDays && `${att.remoteDays} from home`].filter(Boolean).join(' · ') || 'No late arrivals' },
      { label: 'Hours worked', value: formatDuration(att.workMinutes), tone: 'accent' },
      { label: 'Take-home', value: comp ? rupees(comp.netPaise) : '—', tone: 'accent', note: comp ? `${rupees(comp.salaryPaise)} salary + ${rupees(comp.earnedBonusPaise)} bonus${comp.overtimePaise ? ` + ${rupees(comp.overtimePaise)} overtime` : ''}${comp.deductionsPaise + comp.absencePaise ? ` − ${rupees(comp.deductionsPaise + comp.absencePaise)}` : ''} · ${comp.paidAt ? 'paid' : 'not paid yet'}` : 'No salary set' },
    ]} />

    <Section label="Details" aside={<button className="cb-link" onClick={() => { setNotice(null); setEditing('details'); }}>Edit details</button>}>
      <dl className="db-facts db-profile-facts">
        <dt>Role</dt><dd>{e.details.jobTitle || dash}</dd>
        <dt>Joined</dt><dd>{e.details.joinedOn ? <>{longDay(e.details.joinedOn)}{tenure(e.details.joinedOn, data.today) && <span className="muted"> · {tenure(e.details.joinedOn, data.today)}</span>}</> : dash}</dd>
        <dt>Phone</dt><dd>{e.phone ? <a className="link inline" href={`tel:${e.phone.replace(/[^\d+]/g, '')}`}>{e.phone}</a> : dash}</dd>
        <dt>Gender</dt><dd>{genderLabel(e.details.gender) || dash}</dd>
        <dt>Date of birth</dt><dd>{e.dateOfBirth ? <>{longDay(e.dateOfBirth)} <span className="muted">· {e.age} years</span></> : e.age !== null ? <>{e.age} years <span className="muted">· birthday not known</span></> : dash}</dd>
        <dt>Address</dt><dd className="db-pre">{e.details.address || dash}</dd>
        <dt>Emergency contact</dt><dd>{e.details.emergencyName || e.details.emergencyPhone
          ? <>{e.details.emergencyName}{e.details.emergencyName && e.details.emergencyPhone && ' · '}{e.details.emergencyPhone && <a className="link inline" href={`tel:${e.details.emergencyPhone.replace(/[^\d+]/g, '')}`}>{e.details.emergencyPhone}</a>}</> : dash}</dd>
        {e.details.notes && <><dt>Notes</dt><dd className="db-pre">{e.details.notes}</dd></>}
      </dl>
      <h3 className="db-subhead">Login and access</h3>
      <dl className="db-facts db-profile-facts">
        <dt>Username</dt><dd>{e.username ?? <span className="muted">None · signs in with their email</span>} · <button className="link inline" onClick={() => { setNotice(null); setConfirm('username'); }}>{e.username ? 'Change' : 'Set username'}</button></dd>
        {shownEmail(e.email) && <><dt>Email</dt><dd>{e.email}</dd></>}
        <dt>Password</dt><dd>{e.hasPassword === false ? 'No password yet, so they can’t sign in' : 'Set'} · <button className="link inline" onClick={() => { setNotice(null); setConfirm('password'); }}>{e.hasPassword === false ? 'Set password' : 'Reset password'}</button></dd>
        {e.mailbox && <><dt>Company mail</dt><dd>{e.mailbox === 'forwarding' ? 'Forwarded to the owner’s inbox'
          : <>Not forwarded yet · <button className="link inline" disabled={busy} onClick={() => void forward()}>{busy ? 'Turning on…' : 'Turn on forwarding'}</button></>}</dd></>}
        <dt>Home branch</dt><dd>{e.branch ? <>{e.branch} · <button className="link inline" onClick={() => { setNotice(null); setEditing('access'); }}>Change</button></> : <button className="link inline" onClick={() => { setNotice(null); setEditing('access'); }}>Set branch</button>}</dd>
        <dt>Access</dt><dd>{ACCESS[e.access]}{e.managedBranches.length > 0 && <span className="muted"> · manages {e.managedBranches.join(', ')}</span>}{!isMe && <> · <button className="link inline" onClick={() => { setNotice(null); setEditing('access'); }}>Change</button></>}</dd>
        <dt>Account</dt><dd>{e.active ? 'Active' : 'Access removed'} · made {day(e.createdAt)}{!isMe && <> · <button className="link inline" onClick={() => { setNotice(null); setConfirm('active'); }}>{e.active ? 'Remove access' : 'Restore access'}</button></>}</dd>
        <dt>Face scan</dt><dd>{e.faceEnrolled ? `Set up${e.faceEnrolledAt ? ` on ${day(e.faceEnrolledAt)}` : ''}` : 'Not set up'}{e.active && faceMode && (faceMode === 'verified' || e.faceEnrolled) && <> · <button className="link inline" onClick={() => { setNotice(null); setEditing('face'); }}>{faceMode === 'verified' && !e.faceEnrolled ? 'Set up face' : 'Manage'}</button></>}</dd>
        <dt>Face check consent</dt><dd>{answer(e.consent.face)}</dd>
        <dt>Location consent</dt><dd>{answer(e.consent.location)}</dd>
        <dt>Terms</dt><dd>{e.consent.terms ? `Accepted${e.consent.termsAt ? ` on ${day(e.consent.termsAt)}` : ''}` : 'Not accepted yet'}</dd>
      </dl>
      <p className="muted small"><Link className="link inline" href={peopleHref(e.id)}>Open in People &amp; access</Link> to compare permissions across roles.</p>
    </Section>

    <Section label="Pay & targets" aside={<span className="muted small">{monthLabel(data.month)}</span>}>
      {comp ? <dl className="db-facts db-profile-facts">
        <dt>Base salary</dt><dd className="db-num">{rupees(comp.salaryPaise)}</dd>
        <dt>Bonus earned</dt><dd className="db-num">{rupees(comp.earnedBonusPaise)}</dd>
        <OvertimeFact comp={comp} />
        <dt>Gross</dt><dd className="db-num">{rupees(comp.grossPaise)}</dd>
        {comp.deductions.map((d, i) => <Fragment key={i}><dt>{d.label}</dt><dd className="db-num">−{rupees(d.amountPaise)}</dd></Fragment>)}
        <AbsenceFact comp={comp} />
        <dt>Day’s pay</dt><dd className="db-num">{rupees(comp.perDayPaise)}</dd>
        <dt>Take-home</dt><dd className="db-num"><b>{rupees(comp.netPaise)}</b></dd>
        <dt>Paid</dt><dd>{comp.paidAt ? <>Yes · {day(comp.paidAt)}{comp.paidMethod && ` · ${comp.paidMethod}`}</> : 'Not yet'} · <button className="link inline" onClick={() => { setNotice(null); setEditing('paid'); }}>{comp.paidAt ? 'Undo' : 'Mark paid'}</button></dd>
      </dl> : <p className="muted">No salary set for this month. <button className="link inline" onClick={() => setEditing('pay')}>Set salary</button></p>}
      {comp && <h3 className="db-subhead">Targets{comp.targets.length ? ` · ${comp.targetsMet} of ${comp.targets.length} met` : ''}</h3>}
      {comp && (comp.targets.length ? <ul className="db-targets">{comp.targets.map((t) => <li key={t.label}>
        <div><span>{t.label}</span><span className="db-num">{quantity.format(t.completedQuantity)} <span className="muted">/ {quantity.format(t.targetQuantity)}</span></span></div>
        <Progress done={t.completedQuantity} of={t.targetQuantity} label={`${t.label}: ${t.completedQuantity} of ${t.targetQuantity}`} />
        <span className="small muted">{t.targetMet ? `Met · ${rupees(t.earnedBonusPaise)} bonus added` : `${rupees(t.bonusPaise)} bonus when met · ${quantity.format(Math.max(0, t.targetQuantity - t.completedQuantity))} to go`}</span>
      </li>)}</ul> : <p className="muted small">No targets set for this month.</p>)}
    </Section>

    <Section label="Attendance" count={att.records.length} aside={<span className="muted small">{monthLabel(data.month)}</span>}>
      {att.days ? <div className="db-table-wrap">
        <table className="db-table db-stack">
          <caption className="sr-only">{e.name}’s attendance, day by day, in {monthLabel(data.month)}</caption>
          <thead><tr><th scope="col">Day</th><th scope="col">Status</th><th scope="col">In</th><th scope="col">Out</th><th scope="col" className="num">Hours</th><th scope="col">Branch</th><th scope="col">Notes</th></tr></thead>
          <tbody>{[...att.days].reverse().filter((d) => d.kind !== 'upcoming').map((d) => {
            const r = byDate.get(d.date);
            return <tr key={d.date} className={d.kind === 'not-started' || d.kind === 'off' ? 'inactive' : ''}>
              <th scope="row">{formatDay(d.date)}</th>
              <td data-label="Status"><span className={`pill ${DAY_TONE[d.kind]}`}>{r?.status?.late ? 'Late' : DAY_LABEL[d.kind]}</span></td>
              <td data-label="In">{r ? formatTime(r.checkedInAt, timezone) : dash}</td>
              <td data-label="Out">{r?.checkedOutAt ? formatTime(r.checkedOutAt, timezone) : r ? <span className="db-quiet">No check-out</span> : dash}</td>
              <td data-label="Hours" className="num">{r ? formatDuration(r.workMinutes) : dash}</td>
              <td data-label="Branch">{r?.siteName ?? dash}</td>
              <td>{r ? <DayStatusTags record={r} compact /> : d.note ? <span className="muted small">{d.note}</span> : null}</td>
            </tr>;
          })}</tbody>
        </table>
      </div> : att.records.length ? <div className="db-table-wrap">
        <table className="db-table db-stack">
          <caption className="sr-only">{e.name}’s attendance in {monthLabel(data.month)}</caption>
          <thead><tr><th scope="col">Day</th><th scope="col">In</th><th scope="col">Out</th><th scope="col" className="num">Hours</th><th scope="col">Branch</th><th scope="col">Notes</th></tr></thead>
          <tbody>{att.records.map((r) => <tr key={r.id}>
            <th scope="row">{formatDay(r.date)}</th>
            <td data-label="In">{formatTime(r.checkedInAt, timezone)}</td>
            <td data-label="Out">{r.checkedOutAt ? formatTime(r.checkedOutAt, timezone) : dash}</td>
            <td data-label="Hours" className="num">{formatDuration(r.workMinutes)}</td>
            <td data-label="Branch">{r.siteName ?? dash}</td>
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

    <Section label="Signed-in devices" count={data.devices.length} aside={data.devices.length > 0 ? <button className="cb-link" onClick={() => { setNotice(null); setConfirm('signout'); }}>Sign out everywhere</button> : undefined}>
      {data.devices.length ? <ul className="db-profile-list">{data.devices.map((d, i) => <li key={i}>
        <span><b>{d.device ?? 'Unknown device'}</b>{d.platform && ` · ${d.platform === 'android' ? 'Android app' : 'Web'}`}{d.appVersion && ` ${d.appVersion}`}{d.place && <span className="muted"> · {d.place}</span>}</span>
        <span className="meta">{d.lastSeenAt ? `Last active ${when(d.lastSeenAt, timezone)}` : d.signedInAt ? `Signed in ${when(d.signedInAt, timezone)}` : 'Signed in'}</span>
      </li>)}</ul> : <p className="muted">Not signed in on any device.</p>}
    </Section>

    {editing === 'pay' && <EmployeeCompensation person={e} initialMonth={data.month} onClose={() => setEditing(null)} onSaved={() => saved(`Pay and targets saved for ${e.name}.`)} />}
    {editing === 'paid' && comp && <MarkPaid person={e} comp={comp} onClose={() => setEditing(null)} onSaved={saved} />}
    {editing === 'details' && <DetailsDialog person={e} details={e.details} today={data.today} onClose={() => setEditing(null)} onSaved={() => saved(`Details saved for ${e.name}.`)} />}
    {editing === 'access' && <AccessDialog user={e} isMe={isMe} onClose={() => setEditing(null)} onSaved={saved} />}
    {editing === 'face' && <EmployeeFace person={e} basic={faceMode === 'basic'} onClose={() => setEditing(null)} onSaved={(enrolled) => saved(
      enrolled ? `Face check set up for ${e.name}.` : faceMode === 'basic' ? `Face scan reset. ${e.name} will scan again before their next clock-in.` : `Face reference removed for ${e.name}.`,
    )} />}
    {confirm && <ConfirmDialog confirm={{ kind: confirm, user: e }} isMe={isMe} onClose={() => setConfirm(null)} onDone={saved} />}
  </div>;
}
