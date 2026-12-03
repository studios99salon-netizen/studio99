'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError } from '../../api';
import { useAuth } from '../../auth';
import DotMark from '../../components/DotMark';
import FlashText from '../../motion/FlashText';
import { useReveal } from '../../motion/useReveal';
import { DASHBOARD } from './Shell';

/** Sign-in for the owner and branch managers. Accounts are the same as the attendance app's. */
export default function DashboardLogin() {
  const { user, login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const fields = useReveal({ items: true, delay: 0.3 });

  useEffect(() => { if (user) router.replace(DASHBOARD); }, [user, router]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 0 ? 'No internet connection. Check it and try again.' : (err as Error).message.replace(/ \(ref [^)]+\)$/, ''));
      setPassword('');
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  };

  return <div className="db-login-screen">
    <div className="db-login">
      <section className="db-login-brand">
        <DotMark />
        <span className="eyebrow">Studio99 Dashboard</span>
        <p className="db-login-lede">Who’s in today, what everyone earns and how close they are to target, in one place.</p>
        <ul className="db-login-points">
          <li>Live attendance across every branch</li>
          <li>Salaries, bonuses and sales targets by month</li>
          <li>Corrections and exports with a full activity log</li>
        </ul>
      </section>
      <section className="db-login-form">
        <FlashText as="h1" text="Sign in" delay={0.15} />
        <p className="muted">Use your Studio99 owner or manager account.</p>
        <form onSubmit={submit} {...fields}>
          <label>Email
            <input type="email" autoComplete="username" inputMode="email" autoCapitalize="none" autoFocus required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label>Password
            <span className="db-password">
              <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" required maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" className="link" onClick={() => setShowPassword((v) => !v)} aria-pressed={showPassword}>{showPassword ? 'Hide' : 'Show'}</button>
            </span>
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary big" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <p className="small muted">Forgot your password? The owner can reset it in People. Staff accounts use the attendance app instead.</p>
      </section>
    </div>
  </div>;
}
