'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { accessOf, api } from '../api';
import { useAuth } from '../auth';
import { hasUpdater, START_UPDATE_EVENT, updater, type DeviceSessions } from '../device';
import DotMark from '../components/DotMark';
import Dialog from '../components/Dialog';
import CompensationCard from '../components/CompensationCard';
import GoalsCard from '../components/GoalsCard';
import Icon from '../components/Icon';
import { useTheme, type ThemePref } from '../theme';
import PageHeader from '../components/PageHeader';
import { previewBranch, previewUser } from '../reference-data';
import { useReveal } from '../motion/useReveal';

const ROLE = { admin: 'Administrator', manager: 'Branch manager', staff: 'Team member' } as const;
const THEMES: { key: ThemePref; label: string }[] = [{ key: 'system', label: 'System' }, { key: 'light', label: 'Light' }, { key: 'dark', label: 'Dark' }];

function EditProfile({ name, phone, onClose, onSave }: {
  name: string; phone: string; onClose: () => void; onSave: (name: string, phone: string) => Promise<void>;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave(String(form.get('name')), String(form.get('phone')));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return <Dialog label="Edit profile" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={save}>
      <h2>Edit profile</h2>
      <label>Full name<input autoFocus name="name" autoComplete="name" required maxLength={100} defaultValue={name} disabled={busy} /></label>
      <label>Phone number (optional)<input type="tel" name="phone" autoComplete="tel" maxLength={32} defaultValue={phone} disabled={busy} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
      <button className="btn secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
    </form>
  </Dialog>;
}

function ChangePassword({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get('newPassword'));
    if (newPassword !== String(form.get('confirmPassword'))) { setError('The new passwords do not match.'); return; }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword: String(form.get('currentPassword')), newPassword }) });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return <Dialog label="Change password" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={save}>
      <h2>Change password</h2>
      <label>Current password<input autoFocus type="password" name="currentPassword" autoComplete="current-password" required maxLength={128} disabled={busy} /></label>
      <label>New password<input type="password" name="newPassword" autoComplete="new-password" required minLength={8} maxLength={128} disabled={busy} /><span className="small">At least 8 characters. Your other devices will be signed out.</span></label>
      <label>Confirm new password<input type="password" name="confirmPassword" autoComplete="new-password" required minLength={8} maxLength={128} disabled={busy} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      <button className="btn secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
    </form>
  </Dialog>;
}

/** The installed Android app's version against the newest release; on the web the page itself is always current. */
function AppVersion({ preview }: { preview: boolean }) {
  const native = !preview && hasUpdater();
  const [installed, setInstalled] = useState<{ version: string; build: number } | null>(null);
  const { data: latest } = useSWR<{ build: number; version?: string }>(native ? '/api/app/android' : null);
  useEffect(() => {
    if (native) void updater.info().then(({ version, build }) => setInstalled({ version, build }), () => {});
  }, [native]);
  const label = <><Icon name="info" size={20} /><span>App version</span></>;
  if (!native) {
    // A browser loads the newest web app each time the page opens, so there is nothing to compare.
    return <div className="setting-row">{label}<span className="setting-value">{preview ? '1.16' : 'Web app'}</span>
      {preview && <span className="pill green">Latest</span>}</div>;
  }
  if (installed && latest && latest.build > installed.build) {
    return <button type="button" onClick={() => window.dispatchEvent(new Event(START_UPDATE_EVENT))}>{label}
      <span className="setting-value">{installed.version}</span><span className="pill accent">Update to {latest.version ?? 'latest'}</span></button>;
  }
  return <div className="setting-row">{label}<span className="setting-value">{installed?.version ?? ''}</span>
    {installed && latest?.build ? <span className="pill green">Latest</span> : null}</div>;
}

export default function Settings({ preview = false }: { preview?: boolean }) {
  const { user: signedInUser, logout, updateProfile } = useAuth();
  const { data, error, mutate } = useSWR<{ profile: { phone: string; branch: string | null } }, Error>(preview ? null : '/api/employee/profile');
  const [editing, setEditing] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [notice, setNotice] = useState('');
  const { pref, setTheme } = useTheme();
  const user = preview ? previewUser : signedInUser;
  const access = preview ? 'staff' : accessOf(user);
  const reveal = useReveal({ preset: 'grow', delay: 0.1 });
  const details = data?.profile;
  const { data: devices } = useSWR<DeviceSessions, Error>(preview ? null : '/api/auth/sessions');
  const deviceCount = preview ? 3 : devices?.sessions.length;
  const branch = preview ? previewBranch : details ? details.branch ?? 'Not assigned' : '';
  const base = preview ? '/preview' : '';
  return <>
    <PageHeader title="Profile" />
    {preview && <p className="page-intro">Sample employee profile</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <section className="profile-card card" {...reveal}>
      <div className="avatar large">{user?.name.split(' ').map((s) => s[0]).slice(0, 2).join('')}</div>
      <div className="profile-details">
        <h2>{user?.name}</h2>{details?.phone && <p>{details.phone}</p>}
      </div>
      {!preview && <button className="btn secondary profile-edit" disabled={!details} onClick={() => { setNotice(''); setEditing(true); }}>Edit profile</button>}
    </section>
    {error && <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>}
    <CompensationCard preview={preview} />
    <GoalsCard preview={preview} />
    {editing && user && details && <EditProfile name={user.name} phone={details.phone} onClose={() => setEditing(false)} onSave={async (name, phone) => {
      const updated = await updateProfile(name, phone);
      await mutate((previous) => previous && { profile: { ...previous.profile, phone: updated.phone } }, { revalidate: false });
      setEditing(false);
      setNotice('Profile saved.');
    }} />}
    <p className="group-label">Your work</p>
    <div className="settings-list card">
      <Link href={preview ? '/preview/history' : '/history'}><Icon name="calendar" size={20} /><span>Attendance history</span><Icon name="chevron" size={18} /></Link>
      <Link href={preview ? '/preview/requests' : '/requests'}><Icon name="history" size={20} /><span>My requests</span><Icon name="chevron" size={18} /></Link>
    </div>
    {access !== 'staff' && <>
      <p className="group-label">Team</p>
      <div className="settings-list card">
        <Link href="/admin"><Icon name="user" size={20} /><span>{access === 'admin' ? 'Manage team' : 'My branch'}</span><Icon name="chevron" size={18} /></Link>
        {access === 'admin' && <Link href="/admin/activity"><Icon name="shield" size={20} /><span>Activity log</span><Icon name="chevron" size={18} /></Link>}
      </div>
    </>}
    <p className="group-label">Account</p>
    <div className="settings-list card">
      <div className="setting-row"><Icon name="mail" size={20} /><span>Email</span><span className="setting-value">{user?.email}</span></div>
      <div className="setting-row"><Icon name="building" size={20} /><span>Branch</span><span className="setting-value">{branch}</span></div>
      <div className="setting-row"><Icon name="badge" size={20} /><span>Role</span><span className="setting-value">{ROLE[access]}</span></div>
      <Link href={`${base}/settings/devices`}><Icon name="phone" size={20} /><span>Devices</span>
        {!!deviceCount && <span className="setting-value">{deviceCount} signed in</span>}<Icon name="chevron" size={18} /></Link>
      {!preview && <button type="button" onClick={() => { setNotice(''); setChangingPassword(true); }}><Icon name="lock" size={20} /><span>Change password</span><Icon name="chevron" size={18} /></button>}
    </div>
    {changingPassword && <ChangePassword onClose={() => setChangingPassword(false)} onDone={() => {
      setChangingPassword(false);
      setNotice('Password changed. Your other devices have been signed out.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }} />}
    <p className="group-label">Appearance</p>
    <div className="settings-list card">
      <div className="theme-setting"><span>Theme</span>
        <div className="segmented" role="group" aria-label="Theme">{THEMES.map((t) => <button key={t.key} type="button" aria-pressed={pref === t.key} className={pref === t.key ? 'selected' : ''} onClick={() => setTheme(t.key)}>{t.label}</button>)}</div>
      </div>
    </div>
    <p className="group-label">About</p>
    <div className="settings-list card">
      <AppVersion preview={preview} />
      <Link href={`${base}/settings/help`}><Icon name="help" size={20} /><span>Help</span><Icon name="chevron" size={18} /></Link>
      <Link href={`${base}/settings/privacy`}><Icon name="shield" size={20} /><span>Privacy</span><Icon name="chevron" size={18} /></Link>
    </div>
    <div className="settings-list card" style={{ marginTop: 32 }}>
      {preview ? <Link href="/login" className="danger"><Icon name="logout" size={20} /><span>Go to sign in</span></Link>
        : <button onClick={logout} className="danger"><Icon name="logout" size={20} /><span>Sign out</span></button>}
    </div>
    <div className="profile-footnote"><DotMark /><span>Studio99 Attendance</span></div>
  </>;
}
