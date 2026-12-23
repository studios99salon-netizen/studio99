'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { api, APP_STATUS_EVENT, type ApiError, type AppControl as Control } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';

type Mode = Control['mode'];
const MODES: { value: Mode; label: string; hint: string }[] = [
  { value: 'open', label: 'Open', hint: 'Everyone can use the app as normal.' },
  { value: 'maintenance', label: 'Under maintenance', hint: 'Everyone except admins sees your message instead of the app.' },
  { value: 'blocked', label: 'Access off', hint: 'Turns the app off for everyone except admins until you open it again.' },
];
const PLACEHOLDER: Record<Mode, string> = {
  open: '',
  maintenance: 'The app is under maintenance. Please check back soon.',
  blocked: 'Access to this app has been turned off. Please contact your manager.',
};

/** Ends every sign-in but this one, for a leaked password or a stolen phone. */
function SignOutEveryone() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const { signedOut } = await api<{ signedOut: number }>('/api/admin/sign-out-everyone', { method: 'POST' });
      setDone(signedOut === 0 ? 'No other device was signed in.' : `Signed out ${signedOut} ${signedOut === 1 ? 'device' : 'devices'}.`);
      setOpen(false);
    } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  };
  return <section className="card app-control app-signout">
    <h2>Sign-ins</h2>
    <p className="small muted">Sign everyone out, including admins, on every device except this one. To sign out or reset one person, open them in People.</p>
    {done && <p className="notice" role="status">{done}</p>}
    <button type="button" className="btn secondary" onClick={() => { setDone(null); setError(null); setOpen(true); }}>Sign out everyone</button>
    {open && <Dialog label="Sign out everyone" onClose={() => setOpen(false)} dismissible={!busy}>
      <form className="dialog-form" onSubmit={submit}>
        <div className="section-heading"><h2>Sign out everyone</h2><button type="button" className="icon-button" disabled={busy} onClick={() => setOpen(false)} aria-label="Close"><Icon name="close" /></button></div>
        <p className="muted small">Everyone has to sign in again. Passwords stay the same, so to keep someone out, remove their access or reset their password first.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn danger" disabled={busy}>{busy ? 'Signing out…' : 'Sign out everyone'}</button>
      </form>
    </Dialog>}
  </section>;
}

/** The owner's remote switch: open or close the app on every phone, with a message and an optional banner. */
export default function AppControl() {
  const { data, error: loadError, mutate } = useSWR<Control, Error>('/api/admin/app-control');
  const [mode, setMode] = useState<Mode>('open');
  const [message, setMessage] = useState('');
  const [banner, setBanner] = useState('');
  const edited = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!data || edited.current) return;
    setMode(data.mode); setMessage(data.customMessage); setBanner(data.banner);
  }, [data]);
  const edit = <T,>(set: (v: T) => void) => (v: T) => { edited.current = true; setSaved(null); set(v); };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null); setSaved(null);
    try {
      const next = await api<Control>('/api/admin/app-control', { method: 'PUT', body: JSON.stringify({ mode, message, banner }) });
      edited.current = false;
      await mutate(next, { revalidate: false });
      window.dispatchEvent(new Event(APP_STATUS_EVENT));
      setSaved(mode === 'open' ? 'The app is open for everyone.' : 'Saved. Phones switch over within a minute.');
    } catch (err) { setError((err as ApiError).message); } finally { setBusy(false); }
  };

  if (loadError) return <div className="error" role="alert">{loadError.message}<button className="link" onClick={() => void mutate()}>Try again</button></div>;
  if (!data) return <p className="muted">Loading…</p>;
  return <><form className="app-control" onSubmit={save}>
    <section className="card">
      <h2>App access</h2>
      <div className="app-modes" role="radiogroup" aria-label="App access">
        {MODES.map((m) => <label key={m.value} className={`app-mode ${mode === m.value ? 'is-on' : ''} ${m.value}`}>
          <input type="radio" name="mode" value={m.value} checked={mode === m.value} disabled={busy} onChange={() => edit(setMode)(m.value)} />
          <span><b>{m.label}</b><span className="small muted">{m.hint}</span></span>
        </label>)}
      </div>
      {mode !== 'open' && <label>Message on screen
        <textarea rows={3} maxLength={300} placeholder={PLACEHOLDER[mode]} value={message} disabled={busy} onChange={(e) => edit(setMessage)(e.target.value)} />
        <span className="small">Leave it empty to use the message shown here.</span>
      </label>}
    </section>
    <section className="card">
      <h2>Banner</h2>
      <label>Banner text
        <input maxLength={160} placeholder="For example: New services added today" value={banner} disabled={busy} onChange={(e) => edit(setBanner)(e.target.value)} />
        <span className="small">Shown at the top of the app while it is open. People can close it. Leave it empty for no banner.</span>
      </label>
    </section>
    {error && <p className="error" role="alert">{error}</p>}
    {saved && <p className="notice" role="status">{saved}</p>}
    <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
    {data.updatedAt && <p className="small muted">Last changed by {data.updatedBy ?? 'an admin'}, {new Date(data.updatedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.</p>}
  </form>
  <SignOutEveryone /></>;
}
