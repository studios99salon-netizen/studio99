'use client';

import { useMemo, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, type AdminUser, type Role, type Site, signInName } from '../../api';
import { useTodayAttendance } from '../../attendance-data';
import { useAuth } from '../../auth';
import type { EmployeeOverview, EmployeesResponse } from '../../compensation';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { ListSkeleton } from '../../components/Skeleton';
import { initialsOf } from '../../components/ui/AvatarStack';
import PillSwitch from '../../components/ui/PillSwitch';
import { TileRow } from '../../components/ui/Tile';
import Codes from './Codes';
import EmployeeCompensation from './EmployeeCompensation';
import { DetailsDialog } from './EmployeeDetailsDialog';
import EmployeeFace from './EmployeeFace';
import ShiftHistory from './ShiftHistory';
import EmployeeGoals from './EmployeeGoals';
import PersonAccess from './PersonAccess';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const quantity = new Intl.NumberFormat('en-IN');
const rupees = (paise: number) => currency.format(paise / 100);
const percent = (done: number, of: number) => (of > 0 ? Math.round((done / of) * 100) : 0);

type Sort = 'name' | 'salary' | 'progress' | 'age';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'salary', label: 'Salary' },
  { value: 'progress', label: 'Target progress' },
  { value: 'age', label: 'Age' },
];

/** One person: their account, with the month's pay and targets once those load. */
interface Person { user: AdminUser; pay?: EmployeeOverview }

function sortBy(list: Person[], sort: Sort) {
  const key: Record<Sort, (p: Person) => number> = {
    name: () => 0,
    salary: ({ pay }) => -(pay?.compensation?.salaryPaise ?? -1),
    progress: ({ pay }) => -(pay?.targetQuantity ? pay.completedQuantity / pay.targetQuantity : -1),
    age: ({ pay }) => pay?.age ?? Number.MAX_SAFE_INTEGER,
  };
  return [...list].sort((a, b) => Number(b.user.active) - Number(a.user.active) || key[sort](a) - key[sort](b)
    || a.user.name.localeCompare(b.user.name, undefined, { sensitivity: 'base' }));
}

type UserAction = { kind: 'password' | 'role' | 'branch'; user: AdminUser };
const TITLES: Record<UserAction['kind'], string> = { password: 'Reset password', role: 'Change role', branch: 'Branch and manager access' };

export type TeamSection = 'people' | 'codes';

/** Everything about the team in one place: each person's pay, account and access, and the codes they sign in with. */
export default function Employees({ section: first = 'people' }: { section?: TeamSection }) {
  const [section, setSection] = useState<TeamSection>(first);
  const [adding, setAdding] = useState(false);
  return <div className="employees">
    <PillSwitch label="Show" value={section} onChange={(next) => { setAdding(false); setSection(next); }}
      options={[{ value: 'people', label: 'People' }, { value: 'codes', label: 'Login codes' }]} />
    <div className="team-section">{section === 'codes' ? <Codes startNew={adding} /> : <People onAddEmployee={() => { setAdding(true); setSection('codes'); window.scrollTo(0, 0); }} />}</div>
  </div>;
}

function People({ onAddEmployee }: { onAddEmployee: () => void }) {
  const { user: me } = useAuth();
  const [month, setMonth] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [showInactive, setShowInactive] = useState(false);
  const users = useSWR<{ users: AdminUser[] }, Error>('/api/admin/users', { refreshInterval: 30_000 });
  const pay = useSWR<EmployeesResponse, Error>(month ? `/api/admin/employees?month=${month}` : '/api/admin/employees', { keepPreviousData: true });
  const refresh = () => Promise.all([users.mutate(), pay.mutate()]);
  const { data: siteData } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const sites = siteData?.sites ?? [];
  const siteName = (id: number | null) => sites.find((s) => s.id === id)?.name;
  // Verified mode: admins upload each reference. Basic mode: employees scan their own face; admins view or reset it.
  const faceCheck = useTodayAttendance().data?.faceCheck;

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'admin' as Role, siteId: '' });
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [action, setAction] = useState<UserAction | null>(null);
  const [payFor, setPayFor] = useState<Person | null>(null);
  const [detailsFor, setDetailsFor] = useState<EmployeeOverview | null>(null);
  const [timesFor, setTimesFor] = useState<AdminUser | null>(null);
  const [goalsFor, setGoalsFor] = useState<AdminUser | null>(null);
  const [faceFor, setFaceFor] = useState<AdminUser | null>(null);
  const [accessFor, setAccessFor] = useState<AdminUser | null>(null);
  const [password, setPassword] = useState('');
  const [home, setHome] = useState('');
  const [managed, setManaged] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  const people = useMemo<Person[]>(() => {
    const paid = new Map(pay.data?.employees.map((e) => [e.id, e]));
    return (users.data?.users ?? []).map((user) => ({ user, pay: paid.get(user.id) }));
  }, [users.data, pay.data]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortBy(people.filter(({ user, pay: p }) => (showInactive || user.active)
      && (!q || [user.name, user.username, user.email, user.phone, p?.branch, p?.jobTitle].some((v) => v?.toLowerCase().includes(q)))), sort);
  }, [people, query, sort, showInactive]);
  const inactive = people.filter(({ user }) => !user.active).length;
  const shownMonth = month || pay.data?.month || '';
  const totals = pay.data?.totals;

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null); setNotice(null);
    try {
      await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ ...form, siteId: form.siteId ? Number(form.siteId) : null }) });
      setNotice(`Account created for ${form.name}. Share the sign-in details with them.`);
      setForm({ name: '', email: '', password: '', role: 'admin', siteId: '' });
      setAddingAdmin(false);
      await refresh();
    } catch (err) { setError((err as ApiError).message); }
    finally { pending.current = false; setBusy(false); }
  };

  const applyAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!action || pending.current) return;
    pending.current = true; setBusy(true); setError(null); setNotice(null);
    const { user, kind } = action;
    const change = kind === 'password' ? { password }
      : kind === 'role' ? { role: user.role === 'admin' ? 'staff' : 'admin' }
      : { siteId: home ? Number(home) : null, ...(user.role === 'admin' ? {} : { managedSiteIds: managed }) };
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify(change) });
      setNotice(kind === 'password' ? `Password changed for ${user.name}. They have been signed out.`
        : kind === 'role' ? `${user.name} is now ${user.role === 'admin' ? 'a team member' : 'an administrator'}.`
        : `${user.name}’s branch access is updated.`);
      setAction(null); setPassword('');
      await refresh();
    } catch (err) { setError((err as ApiError).message); }
    finally { pending.current = false; setBusy(false); }
  };
  const openAction = (next: UserAction) => {
    setError(null); setNotice(null); setPassword('');
    setHome(next.user.siteId ? String(next.user.siteId) : '');
    setManaged(next.user.managedSiteIds ?? []);
    setAction(next);
  };
  const close = () => { setAction(null); setAddingAdmin(false); setError(null); };

  return <>
    <div className="dash-head"><h2>Pay for</h2><label><span className="sr-only">Month</span><input type="month" value={shownMonth} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label></div>
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && !action && !addingAdmin && <p className="error" role="alert">{error}</p>}
    {[users, pay].map((source, i) => source.error && <div className="error" role="alert" key={i}>{source.error.message}<button className="link" onClick={() => void source.mutate()}>Try again</button></div>)}
    {!totals && !pay.error && <div className="stats" aria-hidden="true">{['Payroll, with bonus', 'Targets'].map((label) => <div className="stat" key={label}><b><span className="ghost">₹0,00,000</span></b><span>{label}</span></div>)}</div>}
    {totals && <div className="stats">
      <div className="stat"><b>{rupees(totals.payrollPaise)}</b><span>Payroll, with bonus</span></div>
      <div className="stat"><b>{percent(totals.completedQuantity, totals.targetQuantity)}%</b><span>{quantity.format(totals.completedQuantity)} of {quantity.format(totals.targetQuantity)} targets</span></div>
    </div>}
    <div className="employee-tools">
      <input type="search" aria-label="Search employees" placeholder="Search name, phone or branch" value={query} onChange={(e) => setQuery(e.target.value)} />
      <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>{SORTS.map((s) => <option key={s.value} value={s.value}>Sort: {s.label}</option>)}</select>
      {inactive > 0 && <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />Show people without access ({inactive})</label>}
    </div>

    {!users.data && !users.error && <ListSkeleton rows={5} label="Loading employees" />}
    <div className="team-list">{rows.map(({ user, pay: p }) => {
      const comp = p?.compensation;
      return <details key={user.id} className="tile person-tile" name="person">
        <summary>
          <TileRow lead={<span className="tile-icon" aria-hidden="true">{initialsOf(user.name)}</span>} title={user.name}
            eyebrow={[!user.active && 'Access removed', user.role === 'admin' && 'Admin', user.managedSiteIds.length > 0 ? `Manages ${user.managedSiteIds.map(siteName).filter(Boolean).join(', ')}` : p?.branch ?? siteName(user.siteId) ?? (user.role !== 'admin' && 'No branch')].filter(Boolean).join(' · ')}
            figure={<span className="tile-word">{comp ? rupees(comp.salaryPaise) : user.role === 'admin' || !pay.data ? '' : 'No pay set'}</span>} />
        </summary>
        <div className="person-more">
          {p && <dl>
            {comp && <div><dt>Bonus</dt><dd>{rupees(comp.earnedBonusPaise)}</dd></div>}
            {!!comp?.targets.length && <div><dt>Targets</dt><dd>{quantity.format(p.completedQuantity)} of {quantity.format(p.targetQuantity)}</dd>
              <progress aria-label={`${user.name}: ${p.completedQuantity} of ${p.targetQuantity} completed`} value={Math.min(p.completedQuantity, p.targetQuantity)} max={p.targetQuantity} /></div>}
            <div><dt>Days present</dt><dd>{p.daysPresent}</dd></div>
            {p.age !== null && <div><dt>Age</dt><dd>{p.age}</dd></div>}
            <div><dt>Signs in with</dt><dd>{user.hasPassword === false ? 'A code' : signInName(user)}</dd></div>
          </dl>}
          <div className="item-actions">
            {p && <button className="btn" onClick={() => { setNotice(null); setDetailsFor(p); }} aria-label={`Details for ${user.name}`}>Details</button>}
            <button className="btn primary" onClick={() => { setNotice(null); setPayFor({ user, pay: p }); }} aria-label={`Pay and targets for ${user.name}`}>Pay and targets</button>
          </div>
          <div className="person-actions">
            {p && <button disabled={busy} onClick={() => { setNotice(null); setTimesFor(user); }} aria-label={`Check-in and check-out times for ${user.name}`}>Check-in and check-out times</button>}
            <button disabled={busy} onClick={() => { setNotice(null); setGoalsFor(user); }} aria-label={`Goals for ${user.name}`}>Goals</button>
            <button disabled={busy} onClick={() => openAction({ kind: 'branch', user })}>Branch and manager access</button>
            {user.active && faceCheck === 'verified' && <button disabled={busy} onClick={() => { setNotice(null); setFaceFor(user); }}>{user.faceEnrolled ? 'Face reference' : 'Set up face'}</button>}
            {user.active && faceCheck === 'basic' && (user.faceEnrolled
              ? <button disabled={busy} onClick={() => { setNotice(null); setFaceFor(user); }} aria-label={`Face scan for ${user.name}`}>Face scan</button>
              : <p className="muted">No face scan yet</p>)}
            {user.hasPassword !== false && <button disabled={busy} onClick={() => openAction({ kind: 'password', user })}>Reset password</button>}
            {user.id !== me?.id && <>{user.hasPassword !== false && <button disabled={busy} onClick={() => openAction({ kind: 'role', user })}>{user.role === 'admin' ? 'Make staff' : 'Make admin'}</button>}
              <button className={user.active ? 'danger' : undefined} disabled={busy} onClick={() => { setNotice(null); setAccessFor(user); }} aria-label={`${user.active ? 'Remove' : 'Restore'} access for ${user.name}`}>{user.active ? 'Remove access' : 'Restore access'}</button></>}
          </div>
        </div>
      </details>;
    })}</div>
    {users.data && rows.length === 0 && <div className="empty-card"><p>{people.length === 0 ? 'No employees yet. Add the first one.' : 'No employees match your search.'}</p></div>}
    {users.data && <div className="team-add">
      <button type="button" className="btn block" onClick={onAddEmployee}><Icon name="plus" size={20} />Add an employee</button>
      <button type="button" className="link" onClick={() => { setError(null); setNotice(null); setAddingAdmin(true); }}>Add an administrator</button>
    </div>}

    {faceFor && <EmployeeFace person={faceFor} basic={faceCheck === 'basic'} onClose={() => setFaceFor(null)} onSaved={(enrolled) => {
      setNotice(enrolled ? `Face verification set up for ${faceFor.name}.`
        : faceCheck === 'basic' ? `Face scan reset. ${faceFor.name} will scan their face again before their next clock-in.` : `Face reference removed for ${faceFor.name}.`);
      setFaceFor(null);
      void refresh();
    }} />}
    {accessFor && <PersonAccess person={{ ...accessFor, admin: accessFor.role === 'admin' }} onChanged={() => void refresh()} onClose={() => setAccessFor(null)} onDone={(message) => {
      setNotice(message);
      setAccessFor(null);
      void refresh();
    }} />}
    {payFor && <EmployeeCompensation person={payFor.pay ?? payFor.user} onClose={() => setPayFor(null)} onSaved={() => {
      setNotice(`Pay and targets saved for ${payFor.user.name}.`);
      setPayFor(null);
      void refresh();
    }} />}
    {detailsFor && pay.data && <DetailsDialog person={detailsFor} today={pay.data.today} onClose={() => setDetailsFor(null)} onSaved={() => {
      setNotice(`Details saved for ${detailsFor.name}.`);
      setDetailsFor(null);
      void refresh();
    }} />}
    {timesFor && <ShiftHistory person={timesFor} onClose={() => setTimesFor(null)} />}
    {goalsFor && <EmployeeGoals person={goalsFor} onClose={() => setGoalsFor(null)} />}
    {addingAdmin && <Dialog label="Add an administrator" onClose={close} dismissible={!busy}><form className="dialog-form" onSubmit={create}>
      <div className="section-heading"><h2>Add an administrator</h2><button type="button" className="icon-button" disabled={busy} onClick={close} aria-label="Close"><Icon name="close" /></button></div>
      <p className="muted small">Administrators sign in with a password and can see and change everything.</p>
      <label>Full name<input autoComplete="name" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <label>Email<input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
      <label>Starting password<input type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /><span className="small">At least 8 characters.</span></label>
      <label>Branch<select value={form.siteId} onChange={(e) => setForm({ ...form, siteId: e.target.value })}><option value="">Not set</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy && !action ? 'Creating…' : 'Create account'}</button>
    </form></Dialog>}
    {action && <Dialog label={TITLES[action.kind]} onClose={close} dismissible={!busy}><form onSubmit={applyAction} className="dialog-form">
      <div className="section-heading"><h2>{TITLES[action.kind]}</h2><button type="button" className="icon-button" disabled={busy} onClick={close} aria-label="Cancel account change"><Icon name="close" /></button></div>
      <p>{action.user.name}</p>
      {action.kind === 'password' ? <label>New password<input autoFocus type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} /><span className="small">{action.user.id === me?.id ? 'At least 8 characters. You will be signed out everywhere, including here, and need to sign in again.' : 'At least 8 characters. Existing sessions will end.'}</span></label>
        : action.kind === 'branch' ? <>
          <label>Home branch<select value={home} onChange={(e) => setHome(e.target.value)}><option value="">Not set</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select><span className="small">Managers of this branch see this person’s attendance and requests.</span></label>
          {action.user.role === 'admin' ? <p className="muted small">Administrators already manage every branch.</p>
            : <fieldset className="check-list"><legend>Manages</legend>{sites.length === 0 && <p className="muted small">Add a work location first.</p>}{sites.map((s) => <label key={s.id} className="check"><input type="checkbox" checked={managed.includes(s.id)} onChange={(e) => setManaged((m) => (e.target.checked ? [...m, s.id] : m.filter((id) => id !== s.id)))} />{s.name}</label>)}<span className="small">A manager can review requests, assign tasks, correct attendance and export for these branches.</span></fieldset>}
        </>
        : <p className="muted">Make this person {action.user.role === 'admin' ? 'a team member' : 'an administrator'}?</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Confirm change'}</button>
    </form></Dialog>}
  </>;
}
