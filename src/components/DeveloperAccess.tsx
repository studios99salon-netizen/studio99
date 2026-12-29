'use client';

import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { allowDeveloper } from '../developer-access';

/** The small way in under the words of the "new features" page: a link that asks for the developer PIN. */
export default function DeveloperAccess() {
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function enter(event: FormEvent) {
    event.preventDefault();
    if (!pin || busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/app/developer', { method: 'POST', body: JSON.stringify({ pin }) });
      allowDeveloper();
      window.location.reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Please try again.');
      setPin('');
      setBusy(false);
    }
  }

  const close = () => { setOpen(false); setPin(''); setError(''); };

  return <div className="s99-developer">
    {open ? <form onSubmit={(event) => void enter(event)} onKeyDown={(event) => { if (event.key === 'Escape') close(); }}>
      <input type="password" inputMode="numeric" autoComplete="off" maxLength={12} autoFocus aria-label="Developer PIN" placeholder="PIN"
        value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))} />
      <button type="submit" className="bg-lm-primary s99-developer-enter" disabled={busy || !pin}>{busy ? 'Checking…' : 'Enter'}</button>
      <button type="button" className="s99-developer-link" onClick={close}>Cancel</button>
      {error && <p role="alert">{error}</p>}
    </form> : <button type="button" className="s99-developer-link" onClick={() => setOpen(true)}>Are you a developer?</button>}
  </div>;
}
