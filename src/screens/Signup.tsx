'use client';

import { useState, type FormEvent } from 'react';
import { api, setToken, type User } from '../api';
import { useAuth } from '../auth';
import { AGE_RANGE, GENDERS } from '../employee-details';

export default function Signup({ onBack }: { onBack: () => void }) {
  const { applyUser } = useAuth();
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (!details) return setDetails(true);
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await api<{ token: string; user: User }>('/api/signup/register', {
        method: 'POST', body: JSON.stringify({ ...Object.fromEntries(fields), age: Number(fields.get('age')) }),
      });
      setToken(result.token);
      applyUser(result.user);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return <section className="db-login-form">
    <h1>{details ? 'Your details' : 'Create account'}</h1>
    <p className="muted">{details ? 'Enter your usual hours in salon time. You’ll clock in and out each day.' : 'Ask your owner for a one-time branch code and choose your own login.'}</p>
    <form onSubmit={submit}>
      <div hidden={details}><div className="dialog-form">
        <label>Branch code<input name="code" required autoComplete="off" autoCapitalize="characters" maxLength={32} placeholder="XXXX XXXX XXXX" /></label>
        <label>Username<input name="username" autoComplete="username" autoCapitalize="none" required minLength={3} maxLength={32} spellCheck={false} /></label>
        <label>Password<input type="password" name="password" required minLength={8} maxLength={128} autoComplete="new-password" /><span className="small">At least 8 characters</span></label>
      </div></div>
      <div hidden={!details}><div className="dialog-form">
        <label>Full name<input name="name" autoComplete="name" required={details} maxLength={100} /></label>
        <div className="when-fields two">
          <label>Age<input type="number" name="age" inputMode="numeric" required={details} min={AGE_RANGE.min} max={AGE_RANGE.max} /></label>
          <label>Gender<select name="gender" required={details}><option value="">Choose</option>{GENDERS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}</select></label>
        </div>
        <div className="when-fields two">
          <label>Clock in<input type="time" name="start" required={details} defaultValue="10:00" /></label>
          <label>Clock out<input type="time" name="end" required={details} defaultValue="19:00" /></label>
        </div>
      </div></div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" disabled={busy}>{busy ? 'Creating account…' : details ? 'Create account and start' : 'Continue'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => { setError(''); if (details) setDetails(false); else onBack(); }}>{details ? 'Back to login details' : 'Already registered? Sign in'}</button>
    </form>
  </section>;
}
