'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { accessOf } from '../api';
import { useAuth } from '../auth';
import DotMark from '../components/DotMark';
import Dialog from '../components/Dialog';
import CompensationCard from '../components/CompensationCard';
import Icon from '../components/Icon';
import { useTheme, type ThemePref } from '../theme';
import PageHeader from '../components/PageHeader';
import { previewUser } from '../reference-data';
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

export default function Settings({ preview = false }: { preview?: boolean }) {
  const { user: signedInUser, logout, updateProfile } = useAuth();
  const { data, error, mutate } = useSWR<{ profile: { phone: string; branch: string | null } }, Error>(preview ? null : '/api/employee/profile');
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const { pref, setTheme } = useTheme();
  const user = preview ? previewUser : signedInUser;
  const access = preview ? 'staff' : accessOf(user);
  const reveal = useReveal({ preset: 'grow', delay: 0.1 });
  const details = data?.profile;
  return <>
    <PageHeader title="Profile" />
    {preview && <p className="page-intro">Sample employee profile</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <section className="profile-card card" {...reveal}>
      <div className="avatar large">{user?.name.split(' ').map((s) => s[0]).slice(0, 2).join('')}</div>
      <div className="profile-details">
        <h2>{user?.name}</h2><p>{user?.email}{details?.phone && <><br />{details.phone}</>}</p>
        <span className="pill green">{ROLE[access]}</span>{details?.branch && <span className="pill neutral profile-branch">{details.branch}</span>}
      </div>
      {!preview && <button className="btn secondary profile-edit" disabled={!details} onClick={() => { setNotice(''); setEditing(true); }}>Edit profile</button>}
    </section>
    {error && <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>}
    <CompensationCard preview={preview} />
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
    <p className="group-label">Appearance</p>
    <div className="settings-list card">
      <div className="theme-setting"><span>Theme</span>
        <div className="segmented" role="group" aria-label="Theme">{THEMES.map((t) => <button key={t.key} type="button" aria-pressed={pref === t.key} className={pref === t.key ? 'selected' : ''} onClick={() => setTheme(t.key)}>{t.label}</button>)}</div>
      </div>
    </div>
    <div className="settings-list card" style={{ marginTop: 32 }}>
      {preview ? <Link href="/login" className="danger"><Icon name="logout" size={20} /><span>Go to sign in</span></Link>
        : <button onClick={logout} className="danger"><Icon name="logout" size={20} /><span>Sign out</span></button>}
    </div>
    <div className="profile-footnote"><DotMark /><span>Studio99 Attendance</span></div>
  </>;
}
