'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import useSWR, { mutate as refresh } from 'swr';
import { ArrowRight } from 'lucide-react';
import { ApiError, api, shownEmail, signInName, type AdminUser, type Site } from '../../api';
import { useTodayAttendance } from '../../attendance-data';
import { useAuth } from '../../auth';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import EmployeeFace from '../admin/EmployeeFace';
import RolePicker from '../../components/RolePicker';
import { localPartFor } from '../../company-email';
import { todayLocal } from '../../format';
import { AgeFields, GenderSelect, birthYearFor } from '../admin/EmployeeDetailsDialog';
import { profileHref } from './EmployeeProfile';
import { DashHeader, PersonCell, Section, StatRow } from './parts';

export const peopleHref = (id: number) => `/dashboard/people/?id=${id}`;

export interface Account extends AdminUser { devices: number; lastActiveAt: number | null }
type Level = 'staff' | 'manager' | 'admin';

const LEVELS: { value: Level; label: string; summary: string }[] = [
  { value: 'staff', label: 'Staff', summary: 'Clocks in and out, sees their own hours, pay, targets, tasks and requests.' },
  { value: 'manager', label: 'Branch manager', summary: 'Everything staff can do, plus their branches’ attendance, requests and tasks.' },
  { value: 'admin', label: 'Admin', summary: 'Full control: people, pay, branches, settings and the activity log.' },
];

/** What each level can do. Mirrors MANAGER_CAPS in worker/access.ts; the server enforces it. */
const PERMISSIONS: { label: string; staff: boolean; manager: boolean | 'branch'; admin: boolean }[] = [
  { label: 'Clock in and out, see own hours, pay and targets', staff: true, manager: true, admin: true },
  { label: 'See team attendance', staff: false, manager: 'branch', admin: true },
  { label: 'Correct or add attendance', staff: false, manager: 'branch', admin: true },
  { label: 'Approve leave and other requests', staff: false, manager: 'branch', admin: true },
  { label: 'Assign tasks', staff: false, manager: 'branch', admin: true },
  { label: 'Export attendance to CSV', staff: false, manager: 'branch', admin: true },
  { label: 'Set salaries, bonuses and sales targets', staff: false, manager: false, admin: true },
  { label: 'Add people, reset passwords, change access', staff: false, manager: false, admin: true },
  { label: 'Add branches, change shift rules', staff: false, manager: false, admin: true },
  { label: 'Read the activity log and record history', staff: false, manager: false, admin: true },
  { label: 'Undo changes, freeze and unfreeze data', staff: false, manager: false, admin: true },
];

const levelOf = (u: Pick<AdminUser, 'role' | 'managedSiteIds'>): Level => (u.role === 'admin' ? 'admin' : u.managedSiteIds.length ? 'manager' : 'staff');

function ago(ms: number | null, devices = 0) {
  // Older sessions predate activity tracking, so they have no time.
  if (ms === null) return devices ? 'Signed in' : 'Not signed in';
  const minutes = Math.round((Date.now() - ms) / 60_000);
  if (minutes < 2) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A readable starting password: three short words' worth of letters and digits, no look-alike characters. */
export function generatePassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const raw = Array.from(bytes, (b) => chars[b % chars.length]).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

function LevelPicker({ value, onChange, disabled, name }: { value: Level; onChange: (l: Level) => void; disabled?: boolean; name: string }) {
  return <fieldset className="db-levels" disabled={disabled}>
    <legend className="sr-only">Access level</legend>
    {LEVELS.map((l) => <label key={l.value} className={value === l.value ? 'active' : ''}>
      <input type="radio" name={name} value={l.value} checked={value === l.value} onChange={() => onChange(l.value)} />
      <span><b>{l.label}</b><span className="small muted">{l.summary}</span></span>
    </label>)}
  </fieldset>;
}

function BranchChecks({ sites, value, onChange, disabled }: { sites: Site[]; value: number[]; onChange: (ids: number[]) => void; disabled?: boolean }) {
  return <fieldset className="check-list db-branch-checks" disabled={disabled}>
    <legend>Manages these branches</legend>
    {sites.length === 0 && <p className="muted small">Add a branch first, in Team tools → Branches.</p>}
    {sites.map((s) => <label key={s.id} className="check"><input type="checkbox" checked={value.includes(s.id)} onChange={(e) => onChange(e.target.checked ? [...value, s.id] : value.filter((id) => id !== s.id))} />{s.name}</label>)}
  </fieldset>;
}

function PasswordField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [show, setShow] = useState(false);
  return <label>{label}
    <span className="db-password">
      <input type={show ? 'text' : 'password'} autoComplete="new-password" required minLength={8} maxLength={128} value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="link" onClick={() => setShow((v) => !v)} aria-pressed={show}>{show ? 'Hide' : 'Show'}</button>
    </span>
    <span className="small">At least 8 characters. <button type="button" className="link inline" onClick={() => { onChange(generatePassword()); setShow(true); }}>Generate one</button></span>
  </label>;
}

/** Creates a login. The person signs in with this username and starting password, then changes it in Profile. */
export function AddPersonDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (message: string) => void }) {
  const { data: siteData } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const sites = siteData?.sites ?? [];
  const [form, setForm] = useState({ name: '', username: '', email: '', password: '', siteId: '', jobTitle: '', phone: '', joinedOn: '', gender: '', dateOfBirth: '', age: '' });
  const [level, setLevel] = useState<Level>('staff');
  // The username follows the name ("Asha Verma" → asha.verma) until the owner types one of their own.
  const [ownUsername, setOwnUsername] = useState(false);
  const today = todayLocal();
  const [managed, setManaged] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (running.current) return;
    if (level === 'manager' && !managed.length) { setError('Choose at least one branch for a branch manager.'); return; }
    running.current = true; setBusy(true); setError(null);
    try {
      const { user } = await api<{ user: AdminUser }>('/api/admin/users', { method: 'POST', body: JSON.stringify({
        name: form.name, username: form.username.trim().toLowerCase(), email: form.email.trim() || null, password: form.password, role: level === 'admin' ? 'admin' : 'staff', siteId: form.siteId ? Number(form.siteId) : null,
        jobTitle: form.jobTitle, phone: form.phone, joinedOn: form.joinedOn || null,
        gender: form.gender, dateOfBirth: form.dateOfBirth || null, birthYear: birthYearFor(form.dateOfBirth, form.age, today),
      }) });
      if (level === 'manager') await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ managedSiteIds: managed }) });
      void refresh('/api/admin/job-titles'); // a new role is offered from now on
      onCreated(`Login created for ${user.name}. Share their username (${signInName(user)}) and starting password with them in person; they can change the password in Profile.`);
    } catch (err) { setError((err as ApiError).message); running.current = false; setBusy(false); }
  };

  return <Dialog label="Add a person" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form db-dialog-wide" onSubmit={submit}>
      <div className="section-heading"><h2>Add a person</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <div className="when-fields two">
        <label>Full name<input autoFocus autoComplete="off" required maxLength={100} value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value, ...(ownUsername ? {} : { username: localPartFor(e.target.value).slice(0, 32) }) })} /></label>
        <label>Username<input autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required minLength={3} maxLength={32}
          pattern="[A-Za-z0-9._\-]{3,32}" title="3 to 32 letters, numbers, dots, dashes or underscores" value={form.username}
          onChange={(e) => { setOwnUsername(true); setForm({ ...form, username: e.target.value }); }} /></label>
      </div>
      <label>Email (optional)<input type="email" autoComplete="off" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <span className="small">They sign in with the username. Add an email only if they have one you want on record.</span></label>
      <PasswordField label="Starting password" value={form.password} onChange={(password) => setForm({ ...form, password })} />
      <GenderSelect value={form.gender} disabled={busy} onChange={(gender) => setForm({ ...form, gender })} />
      <AgeFields dateOfBirth={form.dateOfBirth} age={form.age} today={today} disabled={busy} onChange={(v) => setForm({ ...form, ...v })} />
      <div className="when-fields two">
        <RolePicker value={form.jobTitle} disabled={busy} onChange={(jobTitle) => setForm((f) => ({ ...f, jobTitle }))} />
        <label>Phone<input type="tel" inputMode="tel" autoComplete="off" maxLength={32} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
      </div>
      <div className="when-fields two">
        <label>Home branch<select value={form.siteId} onChange={(e) => setForm({ ...form, siteId: e.target.value })}><option value="">Not set</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Joining date<input type="date" min="1950-01-01" value={form.joinedOn} onChange={(e) => setForm({ ...form, joinedOn: e.target.value })} /></label>
      </div>
      <p className="muted small">Address, emergency contact and notes can be added from their profile afterwards.</p>
      <span className="db-field-label">Access</span>
      <LevelPicker name="new-level" value={level} onChange={setLevel} disabled={busy} />
      {level === 'manager' && <BranchChecks sites={sites} value={managed} onChange={setManaged} disabled={busy} />}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create login'}</button>
    </form>
  </Dialog>;
}

export interface ConfirmUser { id: number; name: string; email: string; username?: string | null; active: boolean; hasPassword?: boolean }
export type Confirm = { kind: 'password' | 'username' | 'signout' | 'active'; user: ConfirmUser };

export function ConfirmDialog({ confirm, isMe, onClose, onDone }: { confirm: Confirm; isMe: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const { kind, user } = confirm;
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState(user.username ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const noPassword = user.hasPassword === false;
  const title = kind === 'password' ? (noPassword ? 'Set password' : 'Reset password') : kind === 'username' ? (user.username ? 'Change username' : 'Set username') : kind === 'signout' ? 'Sign out everywhere' : user.active ? 'Remove access' : 'Restore access';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      if (kind === 'signout') await api(`/api/admin/users/${user.id}/sessions`, { method: 'DELETE' });
      else await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify(kind === 'password' ? { password } : kind === 'username' ? { username: username.trim().toLowerCase() } : { active: !user.active, reason: reason || undefined }) });
      onDone(kind === 'password' ? (noPassword ? `${user.name} can now sign in with this password. Tell them in person.` : `Password reset for ${user.name}. They were signed out on every device.`)
        : kind === 'username' ? (username.trim() ? `${user.name} now signs in as “${username.trim().toLowerCase()}”.` : `${user.name} now signs in with their email.`)
        : kind === 'signout' ? `${user.name} was signed out on every device.`
        : user.active ? `${user.name} can no longer sign in. Their attendance and pay history is kept.` : noPassword ? `${user.name}’s access is restored. Make them a new sign-in code in the app.` : `${user.name} can sign in again.`);
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };
  return <Dialog label={`${title}: ${user.name}`} onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={submit}>
      <div className="section-heading"><h2>{title}</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p>{user.name} · {signInName(user)}</p>
      {kind === 'password' && <><PasswordField label="New password" value={password} onChange={setPassword} /><p className="muted small">{isMe ? 'You will be signed out here too and need to sign in again.' : noPassword ? 'Tell them the password in person. They can change it in Profile.' : 'They will be signed out on every device. Tell them the new password in person.'}</p></>}
      {kind === 'username' && <label>Username
        <input autoFocus autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={32} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. owner" />
        <span className="small">The name they sign in with: 3 to 32 letters, numbers, dots, dashes or underscores. Leave it empty to remove it.</span>
      </label>}
      {kind === 'signout' && <p className="muted small">Ends every session, for example after a lost or shared phone. Their password stays the same.</p>}
      {kind === 'active' && <>
        <p className="muted small">{user.active ? 'They are signed out on every device at once, and their password or sign-in code stops working. Attendance, pay and activity history stay, and you can restore access at any time.' : noPassword ? 'Then make them a new sign-in code in the app, under Login codes. Their old code stays deleted.' : 'They can sign in again with their existing password.'}</p>
        <label>Reason (optional)<input maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={user.active ? 'e.g. Left the salon' : 'e.g. Rejoined'} /><span className="small">Saved to the activity log.</span></label>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className={`btn ${kind === 'active' && user.active ? 'danger' : 'primary'}`} disabled={busy}>{busy ? 'Saving…' : title}</button>
    </form>
  </Dialog>;
}

/** Edits someone's home branch and access level from their employee profile. */
export function AccessDialog({ user, isMe, onClose, onSaved }: {
  user: { id: number; name: string; role: 'admin' | 'staff'; active: boolean; siteId?: number | null; managedSiteIds?: number[] };
  isMe: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { data: siteData } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const sites = siteData?.sites ?? [];
  const startLevel = levelOf({ role: user.role, managedSiteIds: user.managedSiteIds ?? [] });
  const [level, setLevel] = useState<Level>(startLevel);
  const [managed, setManaged] = useState<number[]>(user.managedSiteIds ?? []);
  const [home, setHome] = useState(user.siteId ? String(user.siteId) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (level === 'manager' && !managed.length) { setError('Choose at least one branch for a branch manager.'); return; }
    setBusy(true); setError(null);
    try {
      const change: Record<string, unknown> = { siteId: home ? Number(home) : null };
      if (!isMe) {
        if (level === 'admin') change.role = 'admin';
        else { change.role = 'staff'; change.managedSiteIds = level === 'manager' ? managed : []; }
      }
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify(change) });
      void refresh('/api/admin/users');
      void refresh((k) => typeof k === 'string' && k.startsWith('/api/admin/employees'));
      onSaved(`Branch and access saved for ${user.name}.`);
    } catch (err) { setError((err as ApiError).message); setBusy(false); }
  };

  return <Dialog label={`Branch and access: ${user.name}`} onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={submit}>
      <div className="section-heading"><h2>Branch and access</h2><button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <p>{user.name}</p>
      <label>Home branch<select value={home} disabled={busy || !user.active} onChange={(e) => setHome(e.target.value)}>
        <option value="">Not set</option>
        {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select><span className="small">Managers of this branch see this person’s attendance and requests.</span></label>
      <span className="db-field-label">Access</span>
      {isMe && <p className="muted small">You can’t lower your own access. Another admin can.</p>}
      <LevelPicker name={`dlg-level-${user.id}`} value={level} onChange={setLevel} disabled={busy || isMe || !user.active} />
      {level === 'manager' && <BranchChecks sites={sites} value={managed} onChange={setManaged} disabled={busy || !user.active} />}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save branch and access'}</button>
    </form>
  </Dialog>;
}

/** One person's login and access, with the controls an admin needs. */
function AccountPanel({ user, sites, isMe, faceMode, onClose, onSaved, onConfirm, onFace }: {
  user: Account; sites: Site[]; isMe: boolean; faceMode?: string; onClose: () => void; onSaved: (message: string) => void; onConfirm: (c: Confirm) => void; onFace: () => void;
}) {
  const [level, setLevel] = useState<Level>(levelOf(user));
  const [managed, setManaged] = useState<number[]>(user.managedSiteIds);
  const [home, setHome] = useState(user.siteId ? String(user.siteId) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = level !== levelOf(user) || home !== (user.siteId ? String(user.siteId) : '')
    || (level === 'manager' && [...managed].sort().join() !== [...user.managedSiteIds].sort().join());

  const save = async () => {
    if (level === 'manager' && !managed.length) { setError('Choose at least one branch for a branch manager.'); return; }
    setBusy(true); setError(null);
    try {
      const change: Record<string, unknown> = { siteId: home ? Number(home) : null };
      if (level === 'admin') change.role = 'admin';
      else { change.role = 'staff'; change.managedSiteIds = level === 'manager' ? managed : []; }
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify(change) });
      onSaved(`${user.name} is now ${LEVELS.find((l) => l.value === level)!.label.toLowerCase()}${level === 'manager' ? ` of ${managed.map((id) => sites.find((s) => s.id === id)?.name).filter(Boolean).join(', ')}` : ''}.`);
    } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  };

  return <aside className="db-panel" aria-label={`${user.name}’s login and access`}>
    <div className="db-panel-head">
      <PersonCell person={user} meta={user.active ? (isMe ? 'This is you' : 'Active') : 'Access removed'} />
      <button className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
    </div>

    <h3 className="db-subhead">Login</h3>
    <dl className="db-facts">
      <dt>Username</dt><dd>{user.username ?? <span className="muted">None</span>} · <button className="link inline" onClick={() => onConfirm({ kind: 'username', user })}>{user.username ? 'Change' : 'Set username'}</button></dd>
      {shownEmail(user.email) && <><dt>Email</dt><dd>{user.email}</dd></>}
      <dt>Password</dt><dd>{user.hasPassword === false ? <>No password yet, so they can’t sign in · <button className="link inline" onClick={() => onConfirm({ kind: 'password', user })}>Set password</button></> : 'Set'}</dd>
      <dt>Last active</dt><dd>{ago(user.lastActiveAt, user.devices)}</dd>
      <dt>Signed in on</dt><dd>{user.devices === 0 ? 'No devices' : user.devices === 1 ? '1 device' : `${user.devices} devices`}</dd>
      <dt>Account made</dt><dd>{new Date(user.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</dd>
    </dl>
    <div className="db-panel-actions">
      <button className="btn secondary compact" onClick={() => onConfirm({ kind: 'password', user })}><Icon name="lock" size={16} />{user.hasPassword === false ? 'Set password' : 'Reset password'}</button>
      {user.devices > 0 && <button className="btn secondary compact" onClick={() => onConfirm({ kind: 'signout', user })}><Icon name="logout" size={16} />Sign out everywhere</button>}
      {user.active && faceMode && (faceMode === 'verified' || user.faceEnrolled) && <button className="btn secondary compact" onClick={onFace}><Icon name="scan" size={16} />{faceMode === 'verified' && !user.faceEnrolled ? 'Set up face' : 'Face scan'}</button>}
    </div>

    <h3 className="db-subhead">Access</h3>
    {isMe && <p className="muted small db-panel-note">You can’t lower your own access. Another admin can.</p>}
    <LevelPicker name={`level-${user.id}`} value={level} onChange={setLevel} disabled={busy || isMe || !user.active} />
    {level === 'manager' && <BranchChecks sites={sites} value={managed} onChange={setManaged} disabled={busy || !user.active} />}
    <label className="db-panel-field">Home branch<select value={home} disabled={busy || !user.active} onChange={(e) => setHome(e.target.value)}><option value="">Not set</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select><span className="small">Managers of this branch see this person’s attendance and requests.</span></label>
    {error && <p className="error" role="alert">{error}</p>}
    {dirty && <button className="btn primary compact db-panel-save" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save access'}</button>}
    <Link className="cb-link mt-3" href={profileHref(user.id)}>Employee profile &amp; pay <ArrowRight size={14} aria-hidden="true" /></Link>

    {!isMe && <>
      <h3 className="db-subhead">{user.active ? 'Remove' : 'Restore'}</h3>
      <p className="muted small">{user.active ? 'Removing access signs them out and stops sign-in. Their records are kept.' : 'Let them sign in again with their existing password.'}</p>
      <button className={`btn compact ${user.active ? 'db-danger-outline' : 'secondary'}`} onClick={() => onConfirm({ kind: 'active', user })}>{user.active ? 'Remove access' : 'Restore access'}</button>
    </>}
  </aside>;
}

type Filter = 'all' | Level | 'removed';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'admin', label: 'Admins' },
  { value: 'manager', label: 'Managers' },
  { value: 'staff', label: 'Staff' },
  { value: 'removed', label: 'Access removed' },
];

export default function People() {
  const { user: me } = useAuth();
  const { data, error, mutate } = useSWR<{ users: Account[] }, Error>('/api/admin/users');
  const { data: siteData } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const faceMode = useTodayAttendance().data?.faceCheck;
  const sites = siteData?.sites ?? [];
  const siteName = (id: number | null) => (id === null ? null : sites.find((s) => s.id === id)?.name ?? null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [faceFor, setFaceFor] = useState<Account | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get('id'));
    if (Number.isSafeInteger(id) && id > 0) setSelectedId(id);
  }, []);

  const users = data?.users ?? [];
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (q && !`${u.name} ${u.username ?? ''} ${u.email} ${u.phone ?? ''}`.toLowerCase().includes(q)) return false;
      if (filter === 'removed') return !u.active;
      if (filter === 'all') return true;
      return u.active && levelOf(u) === filter;
    });
  }, [users, filter, query]);
  const active = users.filter((u) => u.active);
  const count = (l: Level) => active.filter((u) => levelOf(u) === l).length;
  const selected = users.find((u) => u.id === selectedId) ?? null;
  const done = (message: string) => { setNotice(message); setConfirm(null); void mutate(); };

  return <div className="db-page">
    <DashHeader eyebrow="Logins, passwords & permissions" title="People & access">
      <Link className="cb-link" href="/dashboard/employees/">Pay, targets &amp; HR records <ArrowRight size={14} aria-hidden="true" /></Link>
      <button className="btn primary compact" onClick={() => { setNotice(null); setAdding(true); }}><Icon name="plus" size={16} />Add person</button>
    </DashHeader>

    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <div className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>}
    {data && <StatRow label="Accounts" stats={[
      { label: 'Active logins', value: active.length, tone: 'ok' },
      { label: 'Admins', value: count('admin'), tone: 'accent' },
      { label: 'Branch managers', value: count('manager'), tone: 'accent' },
      { label: 'Staff', value: count('staff') },
      { label: 'Access removed', value: users.length - active.length, tone: users.length - active.length ? 'bad' : undefined },
    ]} />}

    <div className="db-toolbar">
      <div className="db-filters" role="group" aria-label="Show">
        {FILTERS.map((f) => <button key={f.value} className={filter === f.value ? 'active' : ''} aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>{f.label}</button>)}
      </div>
      <label className="db-search"><span className="sr-only">Search people</span><input type="search" placeholder="Search name, username or phone" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
    </div>

    <div className={`db-split ${selected ? 'has-panel' : ''}`}>
      <div className="db-table-wrap">
        <table className="db-table db-stack db-table-select">
          <caption className="sr-only">Logins and access levels</caption>
          <thead><tr><th scope="col">Person</th><th scope="col">Access</th><th scope="col">Home branch</th><th scope="col">Last active</th><th scope="col" className="num">Devices</th></tr></thead>
          <tbody>
            {!data && !error && Array.from({ length: 5 }, (_, i) => <tr key={i} aria-hidden="true"><td colSpan={5}><span className="skeleton sk-line" style={{ width: `${70 - i * 8}%` }} /></td></tr>)}
            {rows.map((u) => {
              const level = levelOf(u);
              return <tr key={u.id} className={`${u.active ? '' : 'inactive'} ${u.id === selectedId ? 'selected' : ''}`}>
                <th scope="row"><button className="db-row-button" onClick={() => setSelectedId(u.id === selectedId ? null : u.id)} aria-expanded={u.id === selectedId}>
                  <PersonCell person={u} meta={<>{signInName(u)}{u.hasPassword === false && ' · No password yet'}{u.id === me?.id && ' · You'}</>} />
                </button></th>
                <td data-label="Access" className="db-wide">{!u.active ? <span className="pill red">Access removed</span>
                  : <span className="db-status"><span className={`pill ${level === 'staff' ? 'neutral' : 'accent'}`}>{LEVELS.find((l) => l.value === level)!.label}</span>
                    {level === 'manager' && <span className="muted small">{u.managedSiteIds.map(siteName).filter(Boolean).join(', ')}</span>}</span>}</td>
                <td data-label="Home branch">{siteName(u.siteId) ?? <span className="muted">Not set</span>}</td>
                <td data-label="Last active">{u.active ? ago(u.lastActiveAt, u.devices) : <span className="muted db-dash">—</span>}</td>
                <td data-label="Devices" className="num">{u.devices}</td>
              </tr>;
            })}
          </tbody>
        </table>
        {data && rows.length === 0 && <p className="muted db-empty">{users.length ? 'No one matches this filter.' : 'No logins yet. Add the first person.'}</p>}
      </div>
      {selected && <AccountPanel key={`${selected.id}:${selected.role}:${selected.managedSiteIds.join()}:${selected.siteId}:${selected.active}`} user={selected} sites={sites} isMe={selected.id === me?.id} faceMode={faceMode}
        onClose={() => setSelectedId(null)} onSaved={done} onConfirm={(c) => { setNotice(null); setConfirm(c); }} onFace={() => { setNotice(null); setFaceFor(selected); }} />}
    </div>

    <Section label="What each role can do">
      <div className="db-table-wrap">
        <table className="db-table db-permissions">
          <caption className="sr-only">Permissions by access level</caption>
          <thead><tr><th scope="col">Permission</th><th scope="col">Staff</th><th scope="col">Branch manager</th><th scope="col">Admin</th></tr></thead>
          <tbody>{PERMISSIONS.map((p) => <tr key={p.label}>
            <th scope="row">{p.label}</th>
            {[p.staff, p.manager, p.admin].map((v, i) => <td key={i}>{v === 'branch' ? <span className="db-yes">Own branches</span> : v ? <span className="db-yes">Yes</span> : <span className="db-no">No</span>}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </Section>

    {adding && <AddPersonDialog onClose={() => setAdding(false)} onCreated={(message) => { setAdding(false); done(message); }} />}
    {confirm && <ConfirmDialog confirm={confirm} isMe={confirm.user.id === me?.id} onClose={() => setConfirm(null)} onDone={done} />}
    {faceFor && <EmployeeFace person={faceFor} basic={faceMode === 'basic'} onClose={() => setFaceFor(null)} onSaved={(enrolled) => {
      setFaceFor(null);
      done(enrolled ? `Face check set up for ${faceFor.name}.` : faceMode === 'basic' ? `Face scan reset. ${faceFor.name} will scan again before their next clock-in.` : `Face reference removed for ${faceFor.name}.`);
    }} />}
  </div>;
}
