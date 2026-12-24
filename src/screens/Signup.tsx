'use client';

import { useState, type FormEvent } from 'react';
import { api, setToken, type User } from '../api';
import { startEmployeeTour } from '../employee-tour';
import { useAuth } from '../auth';
import { AGE_RANGE, GENDERS } from '../employee-details';

export type DemoProfile = { name: string; start: string; end: string };
/** A code nobody has used yet: the name and branch the owner gave it. */
export type CodeSetup = { code: string; name: string; branch: string | null };

/** An employee's own details, asked once: the first time their code is used, or for the demo. */
export default function Signup({ setup, onBack, onDemo }: { setup?: CodeSetup; onBack: () => void; onDemo?: (profile: DemoProfile) => void }) {
  const { applyUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    const fields = new FormData(event.currentTarget);
    const start = String(fields.get('start'));
    const end = String(fields.get('end'));
    if (start === end) return setError('Choose different clock-in and clock-out times.');
    if (onDemo) return onDemo({ name: String(fields.get('name')), start, end });
    setBusy(true);
    try {
      const result = await api<{ token: string; user: User }>('/api/signup/register', {
        method: 'POST', body: JSON.stringify({ ...Object.fromEntries(fields), code: setup?.code, age: Number(fields.get('age')) }),
      });
      setToken(result.token);
      startEmployeeTour(result.user.id);
      applyUser(result.user);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return <section className="db-login-form">
    <div className="signup-step"><span>{onDemo ? 'Employee demo' : setup?.branch ?? 'Studio 99'}</span>{setup && <span>Code {setup.code}</span>}</div>
    <h1>Your profile</h1>
    <p className="muted">{onDemo ? 'Try attendance with sample details. Your team won’t see any demo data.' : 'You only do this once. Next time, your code signs you straight in.'}</p>
    <form onSubmit={submit}>
      <label>Full name<input name="name" autoComplete="name" required maxLength={100} defaultValue={setup?.name ?? ''} /></label>
      <div className="when-fields two personal-fields">
        <label>Age<input type="number" name="age" inputMode="numeric" required min={AGE_RANGE.min} max={AGE_RANGE.max} /></label>
        <label>Gender<select name="gender" required><option value="">Choose</option>{GENDERS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}</select></label>
      </div>
      <div className="when-fields two">
        <label>Clock in<input type="time" name="start" required defaultValue="10:00" /></label>
        <label>Clock out<input type="time" name="end" required defaultValue="19:00" /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" disabled={busy}>{busy ? 'Saving…' : onDemo ? 'Start demo' : 'Save and start'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={onBack}>{onDemo ? 'Back to sign in' : 'Use a different code'}</button>
    </form>
  </section>;
}
