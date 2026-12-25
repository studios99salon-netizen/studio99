'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import Signup, { type CodeSetup, type DemoProfile } from './Signup';
import Onboarding from '../components/Onboarding';
import { ApiError, api, setToken, type User } from '../api';
import { finishEmployeeTour } from '../employee-tour';
import { useAuth } from '../auth';
import { CODE_LENGTH } from '../employee-codes';
import AttendanceAnimation from '../components/AttendanceAnimation';
import SessionLoading from '../components/SessionLoading';
import Wordmark from '../components/Wordmark';
import { goTo, landingFor } from '../landing';
import FlashText from '../motion/FlashText';

const DemoAttendance = dynamic(() => import('./CheckIn'), { ssr: false });

/**
 * The one sign-in page. Employees and branch managers type their code, and a code used for the first time asks for a
 * profile. The owner and other admins switch to a username and password.
 * After signing in, each person lands where they work (see landing.ts).
 */
export default function Login() {
  const { user, loading, login, applyUser } = useAuth();
  const router = useRouter();
  const [signup, setSignup] = useState<CodeSetup | 'demo' | null>(null);
  const [owner, setOwner] = useState(false);
  const [code, setCode] = useState('');
  // A demo or a half-filled profile exists in memory only. A background update must wait until the user exits.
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
    setCode('');
    window.scrollTo(0, 0);
  };
  useEffect(() => { window.scrollTo(0, 0); }, [signup, owner, profile, allowed]);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  useEffect(() => { if (user) goTo(landingFor(user), router.replace); }, [user, router]);

  const signIn = async (e: FormEvent, work: () => Promise<void>, clear: () => void) => {
    e.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 0 ? 'No internet connection. Check it and try again.' : (err as Error).message.replace(/ \(ref [^)]+\)$/, ''));
      clear();
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  };

  const submit = (e: FormEvent) => signIn(e, () => login(name.trim(), password), () => setPassword(''));
  const submitCode = (e: FormEvent) => signIn(e, async () => {
    const r = await api<{ token: string; user: User } | { setup: true; name: string; branch: string | null }>('/api/signup/code', {
      method: 'POST', body: JSON.stringify({ code }),
    });
    if ('setup' in r) return setSignup({ code, name: r.name, branch: r.branch });
    setToken(r.token);
    finishEmployeeTour();
    applyUser(r.user);
  }, () => {});

  // Someone already signed in is on their way to their own page: never show them the form.
  if (loading || user) return <SessionLoading />;
  if (profile) {
    if (allowed === null) return <Onboarding surface="app" demoUser={{ id: 0, role: 'staff', name: profile.name, email: '' }} onDone={setAllowed} onExit={endDemo} />;
    if (!allowed) return <main className="content"><div className="card dialog-form">
      <h2>Face check is off</h2><p>Allow both face check and location to try clocking in.</p>
      <button data-android-back className="btn primary" onClick={() => setAllowed(null)}>Review choices</button>
      <button className="text-button" onClick={endDemo}>End demo</button>
    </div></main>;
    return <main className="content demo-content"><DemoAttendance demo={{ ...profile, endDemo }} /></main>;
  }
  return <div data-theme="light" className="employee-login">
    <div className="db-login-screen">
      <div className="db-login">
        <section className="db-login-brand">
          <div className="login-signature"><Wordmark />
            {!signup && !owner && <AttendanceAnimation kind="welcome" />}
          </div>
          <p className="db-login-lede">Clock in, check your shifts and review your pay.</p>
          <ul className="db-login-points">
            <li>Clock in and out with a quick photo check</li>
            <li>Hours, pay and targets, month by month</li>
            <li>Your own code, no password to remember</li>
          </ul>
        </section>
        {signup ? <Signup setup={signup === 'demo' ? undefined : signup} onBack={endDemo} onDemo={signup === 'demo' ? setProfile : undefined} />
          : owner ? <section className="db-login-form" key="owner">
            <FlashText as="h1" text="Owner sign in" delay={0.15} />
            <p className="muted">Use your username or work email.</p>
            <form onSubmit={submit}>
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
            <button data-android-back className="text-button" type="button" disabled={busy} onClick={() => { setPassword(''); setError(null); setOwner(false); }}>Sign in with an employee code</button>
          </section>
          : <section className="db-login-form employee-code" key="code">
            <FlashText as="h1" text="Employee sign in" delay={0.15} />

            <form onSubmit={submitCode}>
              <label>{CODE_LENGTH}-digit employee code
                <input className="code-input" type="text" inputMode="numeric" autoComplete="off" pattern={`[0-9]{${CODE_LENGTH}}`} title={`${CODE_LENGTH} digits`} required maxLength={CODE_LENGTH} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              </label>
              {error && <p className="error" role="alert">{error}</p>}
              <button className="btn primary big" disabled={busy || code.length !== CODE_LENGTH}>{busy ? 'Checking…' : 'Continue'}</button>
            </form>
            <p className="small muted">Ask the salon owner for your code.</p>
            <div className="login-options">
              <button className="text-button" type="button" disabled={busy} onClick={() => { setError(null); setOwner(true); }}>Owner sign in</button>
              <button className="text-button" type="button" disabled={busy} onClick={() => { setError(null); setSignup('demo'); }}>Try employee demo</button>
            </div>
          </section>}
      </div>
    </div>
  </div>;
}
