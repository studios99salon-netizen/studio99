'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import Signup, { type DemoProfile } from './Signup';
import Onboarding from '../components/Onboarding';
import { ApiError } from '../api';
import { useAuth } from '../auth';
import Wordmark from '../components/Wordmark';
import { landingFor } from '../landing';
import FlashText from '../motion/FlashText';
import { useReveal } from '../motion/useReveal';

const DemoAttendance = dynamic(() => import('./CheckIn'), { ssr: false });

/**
 * The one sign-in for everyone: staff, branch managers and the owner. New staff can join with an owner-issued branch code.
 * After signing in, each person lands where they work (see landing.ts). It uses the dashboard's warm look.
 */
export default function Login() {
  const { user, login } = useAuth();
  const router = useRouter();
  const [signup, setSignup] = useState<'join' | 'demo' | null>(null);
  // A demo exists in memory only. A background update must wait until the user exits.
  useEffect(() => {
    if (!signup) return;
    document.documentElement.setAttribute('data-signup', '');
    return () => document.documentElement.removeAttribute('data-signup');
  }, [signup]);
  const [profile, setProfile] = useState<DemoProfile | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const endDemo = () => {
    setProfile(null);
    setAllowed(null);
    setSignup(null);
    window.scrollTo(0, 0);
  };
  useEffect(() => { window.scrollTo(0, 0); }, [signup, profile, allowed]);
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

  if (profile) {
    if (allowed === null) return <Onboarding surface="app" demoUser={{ id: 0, role: 'staff', name: profile.name, username: profile.username, email: '' }} onDone={setAllowed} onExit={endDemo} />;
    if (!allowed) return <main className="content"><div className="card dialog-form">
      <h2>Face check is off</h2><p>Allow both face check and location to try clocking in.</p>
      <button className="btn primary" onClick={() => setAllowed(null)}>Review choices</button>
      <button className="text-button" onClick={endDemo}>End demo</button>
    </div></main>;
    return <main className="content demo-content"><DemoAttendance demo={{ ...profile, endDemo }} /></main>;
  }
  return <div data-theme="light" className="employee-login">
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
        {signup ? <Signup key={signup} onBack={endDemo} onDemo={signup === 'demo' ? setProfile : undefined} /> : <section className="db-login-form">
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
          <button className="text-button" type="button" disabled={busy} onClick={() => { setPassword(''); setError(null); setSignup('join'); }}>Create account with branch code</button>
          <button className="text-button" type="button" disabled={busy} onClick={() => { setPassword(''); setError(null); setSignup('demo'); }}>Try employee demo</button>
          <p className="small muted">Forgot your password? Ask the owner or your branch manager to reset it.</p>
        </section>}
      </div>
    </div>
  </div>;
}
