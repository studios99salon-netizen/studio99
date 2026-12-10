'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { api } from '../api';
import Dialog from '../components/Dialog';
import Icon from '../components/Icon';
import PageHeader from '../components/PageHeader';
import { ListSkeleton } from '../components/Skeleton';
import {
  deviceDetails, formatLastActive, formatPlace, formatSignedIn, isComputer, versionStatus,
  type DeviceDetails, type DeviceSession, type DeviceSessions, type LatestRelease,
} from '../device';
import { previewDevices } from '../reference-data';

type Pending = { kind: 'one'; session: DeviceSession } | { kind: 'others'; count: number };

const deviceName = (s: DeviceSession) => s.device ?? 'Unknown device';

function DeviceRow({ session, latest, onSignOut }: { session: DeviceSession; latest: LatestRelease; onSignOut?: () => void }) {
  const place = formatPlace(session);
  const active = formatLastActive(session);
  const { text, pill } = versionStatus(session, latest);
  return <li>
    <span className="device-icon"><Icon name={isComputer(session) ? 'laptop' : 'phone'} size={20} /></span>
    <div className="device-body">
      <strong>{deviceName(session)}</strong>
      <span className="device-place"><Icon name="pin" size={14} />{place || 'Location unknown'}</span>
      <span className="device-meta">{[active, formatSignedIn(session.signedInAt)].filter(Boolean).join(' · ')}</span>
      {(text || pill || onSignOut) && <div className="device-foot">
        <span className="device-version">{text && <span>{text}</span>}{pill && <span className={`pill ${pill.tone}`}>{pill.label}</span>}</span>
        {onSignOut && <button type="button" className="link danger device-signout" onClick={onSignOut} aria-label={`Sign out ${deviceName(session)}`}>Sign out</button>}
      </div>}
    </div>
  </li>;
}

function ConfirmSignOut({ pending, onClose, onConfirm }: { pending: Pending; onClose: () => void; onConfirm: () => Promise<void> }) {
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await onConfirm();
    } catch (err) {
      setError((err as Error).message);
      busyRef.current = false;
      setBusy(false);
    }
  };
  const one = pending.kind === 'one';
  return <Dialog label={one ? 'Sign out device' : 'Sign out other devices'} onClose={onClose} dismissible={!busy}>
    <div className="dialog-form">
      <div className="section-heading">
        <h2>{one ? `Sign out ${deviceName(pending.session)}?` : `Sign out ${pending.count} devices?`}</h2>
        <button autoFocus className="icon-button" disabled={busy} onClick={onClose} aria-label="Cancel signing out"><Icon name="close" /></button>
      </div>
      {one && formatPlace(pending.session) && <p>{formatPlace(pending.session)}</p>}
      <p className="muted">{one ? 'It' : 'Each one'} will need your username and password to sign in again. This device stays signed in.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn danger" disabled={busy} onClick={() => void confirm()}>{busy ? 'Signing out…' : one ? 'Sign out device' : 'Sign out all other devices'}</button>
    </div>
  </Dialog>;
}

export default function Devices({ preview = false }: { preview?: boolean }) {
  const { data, error, mutate } = useSWR<DeviceSessions, Error>(preview ? null : '/api/auth/sessions');
  // The sample's times are relative to now, so it is built after the page loads.
  const [sample, setSample] = useState<DeviceSessions | null>(null);
  const [local, setLocal] = useState<DeviceDetails | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (preview) setSample(previewDevices());
    else void deviceDetails().then(setLocal, () => {});
  }, [preview]);

  const list = preview ? sample : data;
  // This device describes itself; the server's copy can be a report behind (the list may load before it lands).
  const sessions = list?.sessions.map((s) => (s.current && local
    ? { ...s, device: local.name, platform: local.platform, appVersion: local.version, appBuild: local.build } : s));
  const current = sessions?.find((s) => s.current);
  const others = sessions?.filter((s) => !s.current) ?? [];

  const signOut = async (target: Pending) => {
    if (preview) {
      setSample((prev) => prev && { ...prev, sessions: prev.sessions.filter((s) => (target.kind === 'one' ? s.id !== target.session.id : s.current)) });
    } else {
      await api(target.kind === 'one' ? `/api/auth/sessions/${target.session.id}` : '/api/auth/sessions', { method: 'DELETE' });
      await mutate();
    }
    setPending(null);
    setNotice(target.kind === 'one' ? `${deviceName(target.session)} has been signed out.` : 'Your other devices have been signed out.');
  };

  return <>
    <PageHeader title="Devices" backHref={preview ? '/preview/settings' : '/settings'} />
    <p className="page-intro">{preview ? 'Sample devices' : 'Where your account is signed in.'}</p>
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && !list && <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>}
    {!list && !error && <ListSkeleton rows={2} label="Loading devices" />}
    {list && <>
      <p className="group-label">This device</p>
      <ul className="device-list card">{current && <DeviceRow session={current} latest={list.latest} />}</ul>
      <p className="group-label">Other devices</p>
      {others.length
        ? <ul className="device-list card">{others.map((s) => <DeviceRow key={s.id} session={s} latest={list.latest} onSignOut={() => { setNotice(''); setPending({ kind: 'one', session: s }); }} />)}</ul>
        : <div className="empty-card"><strong>No other devices</strong><span>You are only signed in here.</span></div>}
      {others.length > 1 && <div className="settings-list card">
        <button type="button" className="danger" onClick={() => { setNotice(''); setPending({ kind: 'others', count: others.length }); }}><Icon name="logout" size={20} /><span>Sign out all other devices</span></button>
      </div>}
      <p className="device-footnote">Locations are approximate: they come from the network each device uses. If you don’t recognise a device, sign it out and change your password.</p>
    </>}
    {pending && <ConfirmSignOut pending={pending} onClose={() => setPending(null)} onConfirm={() => signOut(pending)} />}
  </>;
}
