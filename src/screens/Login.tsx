'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError } from '../api';
import { useAuth } from '../auth';
import DotMark from '../components/DotMark';
import FlashText from '../motion/FlashText';
import { useReveal } from '../motion/useReveal';

/** Accounts are made by the owner in the dashboard; this screen only signs in. */
export default function Login() {
  const { user, login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  const fields = useReveal({ items: true, delay: 0.3 });
  const router = useRouter();
  useEffect(() => { if (user) router.replace('/'); }, [user, router]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 0 ? 'No internet connection. Check it and try again.' : (err as Error).message.replace(/ \(ref [^)]+\)$/, ''));
      setPassword('');
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  };

  return (
    <div className="login-screen"><div className="login">
      <DotMark />
      <FlashText as="h1" text="Sign in" delay={0.15} />
      <p className="login-intro">Studio99</p>
      <form onSubmit={submit} {...fields}>
        <label>Email
          <input type="email" autoComplete="username" inputMode="email" autoCapitalize="none" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>Password
          <input type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="small muted login-help">Forgot your password? Ask your manager to reset it.</p>
    </div></div>
  );
}
