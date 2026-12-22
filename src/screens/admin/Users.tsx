'use client';

import { useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, type AdminUser, type Role, type Site, signInName } from '../../api';
import { useTodayAttendance } from '../../attendance-data';
import { useAuth } from '../../auth';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { ListSkeleton } from '../../components/Skeleton';
import EmployeeCompensation from './EmployeeCompensation';
import EmployeeGoals from './EmployeeGoals';
import BranchInvite from './BranchInvite';
import EmployeeFace from './EmployeeFace';

type UserAction = { kind: 'password' | 'role' | 'active' | 'branch'; user: AdminUser };
const TITLES: Record<UserAction['kind'], string> = { password: 'Reset password', role: 'Change role', active: 'Change account access', branch: 'Branch and manager access' };

export default function Users() {
  const { user: me } = useAuth();
  const { data, error: loadError, mutate } = useSWR<{ users: AdminUser[] }, Error>('/api/admin/users', { refreshInterval: 30_000 });
  const { data: siteData } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const sites = siteData?.sites ?? [];
  // Verified mode: admins upload each reference. Basic mode: employees scan their own face; admins view or reset it.
  const faceCheck = useTodayAttendance().data?.faceCheck;
  const siteName = (id: number | null) => sites.find((s) => s.id === id)?.name;
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'staff' as Role, siteId: '' });
  const [action, setAction] = useState<UserAction | null>(null);
  const [payFor, setPayFor] = useState<AdminUser | null>(null);
  const [goalsFor, setGoalsFor] = useState<AdminUser | null>(null);
  const [faceFor, setFaceFor] = useState<AdminUser | null>(null);
  const [password, setPassword] = useState('');
  const [home, setHome] = useState('');
  const [managed, setManaged] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null); setNotice(null);
    try {
      await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ ...form, siteId: form.siteId ? Number(form.siteId) : null }) });
      setNotice(`Account created for ${form.name}. Share the sign-in details with them.`);
      setForm({ name: '', email: '', password: '', role: 'staff', siteId: '' });
      await mutate();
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
      : kind === 'branch' ? { siteId: home ? Number(home) : null, ...(user.role === 'admin' ? {} : { managedSiteIds: managed }) }
      : { active: !user.active };
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify(change) });
      setNotice(kind === 'password' ? `Password changed for ${user.name}. They have been signed out.`
        : kind === 'role' ? `${user.name} is now ${user.role === 'admin' ? 'a team member' : 'an administrator'}.`
        : kind === 'branch' ? `${user.name}’s branch access is updated.`
        : `${user.name} ${user.active ? 'deactivated' : 'reactivated'}.`);
      setAction(null); setPassword('');
      await mutate();
    } catch (err) { setError((err as ApiError).message); }
    finally { pending.current = false; setBusy(false); }
  };
  const openAction = (next: UserAction) => {
    setError(null); setPassword('');
    setHome(next.user.siteId ? String(next.user.siteId) : '');
    setManaged(next.user.managedSiteIds ?? []);
    setAction(next);
  };
  const close = () => { setAction(null); setError(null); };

  return <div>
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && !action && <p className="error" role="alert">{error}</p>}
    <div className="admin-columns"><section><div className="section-heading"><h2>People</h2><BranchInvite sites={sites} /></div>
      {loadError && <div className="error" role="alert">{loadError.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
      {!data && !loadError && <ListSkeleton rows={4} label="Loading people" />}
      {data && <ul className="list">{data.users.map((user) => <li key={user.id} className={`person ${user.active ? '' : 'inactive'}`}>
        <div className="grow">
          <div>{user.name} {user.role === 'admin' && <span className="tag">Admin</span>} {user.managedSiteIds.length > 0 && <span className="tag green">Manager</span>} {!user.active && <span className="tag bad">Deactivated</span>}</div>
          <div className="muted small">{signInName(user)}</div>
          <div className="muted small">{siteName(user.siteId) ? `Branch: ${siteName(user.siteId)}` : 'No branch set'}{user.managedSiteIds.length > 0 && ` · Manages ${user.managedSiteIds.map(siteName).filter(Boolean).join(', ')}`}</div>
        </div>
        <div className="actions">
          {user.active && faceCheck === 'verified' && <button className="link" disabled={busy} onClick={() => { setNotice(null); setFaceFor(user); }}>{user.faceEnrolled ? 'Face reference' : 'Set up face'}</button>}
          {user.active && faceCheck === 'basic' && (user.faceEnrolled
            ? <button className="link" disabled={busy} onClick={() => { setNotice(null); setFaceFor(user); }} aria-label={`Face scan for ${user.name}`}>Face scan</button>
            : <span className="muted small">No face scan yet</span>)}
          <button className="link" disabled={busy} onClick={() => { setNotice(null); setPayFor(user); }} aria-label={`Pay and targets for ${user.name}`}>Pay &amp; targets</button>
          <button className="link" disabled={busy} onClick={() => { setNotice(null); setGoalsFor(user); }} aria-label={`Goals for ${user.name}`}>Goals</button>
          <button className="link" disabled={busy} onClick={() => openAction({ kind: 'branch', user })}>Branch</button>
          <button className="link" disabled={busy} onClick={() => openAction({ kind: 'password', user })}>Reset password</button>
          {user.id !== me?.id && <><button className="link" disabled={busy} onClick={() => openAction({ kind: 'role', user })}>{user.role === 'admin' ? 'Make staff' : 'Make admin'}</button><button className="link danger" disabled={busy} onClick={() => openAction({ kind: 'active', user })}>{user.active ? 'Deactivate' : 'Reactivate'}</button></>}
        </div>
      </li>)}{data.users.length === 0 && <li className="muted">No people yet. Add an account to get started.</li>}</ul>}
    </section><form className="card" onSubmit={create}><h2>Add a person</h2>
      <label>Full name<input autoComplete="name" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <label>Email<input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
      <label>Starting password<input type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /><span className="small">At least 8 characters.</span></label>
      <div className="when-fields two">
        <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}><option value="staff">Team member</option><option value="admin">Administrator</option></select></label>
        <label>Branch<select value={form.siteId} onChange={(e) => setForm({ ...form, siteId: e.target.value })}><option value="">Not set</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      </div>
      <button className="btn primary" disabled={busy}>{busy && !action ? 'Creating…' : 'Create account'}</button>
    </form></div>
    {faceFor && <EmployeeFace person={faceFor} basic={faceCheck === 'basic'} onClose={() => setFaceFor(null)} onSaved={(enrolled) => {
      setNotice(enrolled ? `Face verification set up for ${faceFor.name}.`
        : faceCheck === 'basic' ? `Face scan reset. ${faceFor.name} will scan their face again before their next clock-in.` : `Face reference removed for ${faceFor.name}.`);
      setFaceFor(null);
      void mutate();
    }} />}
    {payFor && <EmployeeCompensation person={payFor} onClose={() => setPayFor(null)} onSaved={() => {
      setNotice(`Pay and targets saved for ${payFor.name}.`);
      setPayFor(null);
    }} />}
    {goalsFor && <EmployeeGoals person={goalsFor} onClose={() => setGoalsFor(null)} />}
    {action && <Dialog label={TITLES[action.kind]} onClose={close} dismissible={!busy}><form onSubmit={applyAction} className="dialog-form">
      <div className="section-heading"><h2>{action.kind === 'active' ? (action.user.active ? 'Deactivate account' : 'Reactivate account') : TITLES[action.kind]}</h2><button type="button" className="icon-button" disabled={busy} onClick={close} aria-label="Cancel account change"><Icon name="close" /></button></div>
      <p>{action.user.name}</p>
      {action.kind === 'password' ? <label>New password<input autoFocus type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} /><span className="small">{action.user.id === me?.id ? 'At least 8 characters. You will be signed out everywhere, including here, and need to sign in again.' : 'At least 8 characters. Existing sessions will end.'}</span></label>
        : action.kind === 'branch' ? <>
          <label>Home branch<select value={home} onChange={(e) => setHome(e.target.value)}><option value="">Not set</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select><span className="small">Managers of this branch see this person’s attendance and requests.</span></label>
          {action.user.role === 'admin' ? <p className="muted small">Administrators already manage every branch.</p>
            : <fieldset className="check-list"><legend>Manages</legend>{sites.length === 0 && <p className="muted small">Add a work location first.</p>}{sites.map((s) => <label key={s.id} className="check"><input type="checkbox" checked={managed.includes(s.id)} onChange={(e) => setManaged((m) => (e.target.checked ? [...m, s.id] : m.filter((id) => id !== s.id)))} />{s.name}</label>)}<span className="small">A manager can review requests, assign tasks, correct attendance and export for these branches.</span></fieldset>}
        </>
        : <p className="muted">{action.kind === 'role' ? `Make this person ${action.user.role === 'admin' ? 'a team member' : 'an administrator'}?` : action.user.active ? 'This person will no longer be able to sign in.' : 'This person will be able to sign in again.'}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Confirm change'}</button>
    </form></Dialog>}
  </div>;
}
