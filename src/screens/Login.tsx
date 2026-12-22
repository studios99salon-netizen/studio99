'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Signup from './Signup';
import { ApiError } from '../api';
import { useAuth } from '../auth';
import Wordmark from '../components/Wordmark';
import { landingFor } from '../landing';
import FlashText from '../motion/FlashText';
import { useReveal } from '../motion/useReveal';

/**
 * The one sign-in for everyone: staff, branch managers and the owner. New staff can join with an owner-issued branch code.
 * After signing in, each person lands where they work (see landing.ts). It uses the dashboard's warm look.
 */
export default function Login() {
  const { user, login } = useAuth();
  const router = useRouter();
  const [signup, setSignup] = useState(false);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const fields = useReveal({ items: true, delay: 0.3 });

  useEffect(() => { if (user) router.replace(landingFor(user)); }, [user, router]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await login(name.trim(), password);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 0 ? 'No internet connection. Check it and try again.' : (err as Error).message.replace(/ \(ref [^)]+\)$/, ''));
      setPassword('');
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  };

  return <div data-theme="light" className="cb min-h-[100dvh] w-full min-w-0">
    <div className="db-login-screen">
      <div className="db-login">
        <section className="db-login-brand">
          <Wordmark />
          <p className="db-login-lede">Attendance, pay and targets for the Studio99 team.</p>
          <ul className="db-login-points">
            <li>Clock in and out with a quick photo check</li>
            <li>Hours, pay and targets, month by month</li>
            <li>One sign-in for staff, managers and the owner</li>
          </ul>
        </section>
        {signup ? <Signup onBack={() => setSignup(false)} /> : <section className="db-login-form">
          <FlashText as="h1" text="Sign in" delay={0.15} />
          <p className="muted">Use your username or work email.</p>
          <form onSubmit={submit} {...fields}>
            <label>Username
              <input type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={254} value={name} onChange={(e) => setName(e.target.value)} />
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
          <button className="text-button" type="button" disabled={busy} onClick={() => { setPassword(''); setError(null); setSignup(true); }}>Create account with branch code</button>
          <p className="small muted">Forgot your password? Ask the owner or your branch manager to reset it.</p>
        </section>}
      </div>
    </div>
  </div>;
}
