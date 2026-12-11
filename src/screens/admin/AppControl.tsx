'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { api, APP_STATUS_EVENT, type ApiError, type AppControl as Control } from '../../api';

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
  return <form className="app-control" onSubmit={save}>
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
  </form>;
}
