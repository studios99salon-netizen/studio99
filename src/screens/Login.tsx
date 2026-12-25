'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import Signup, { type CodeSetup, type DemoProfile } from './Signup';
import Onboarding from '../components/Onboarding';
import { ApiError, api, setToken, type User } from '../api';
import { finishEmployeeTour } from '../employee-tour';
import { move } from '../move';
import { useAuth } from '../auth';
import { CODE_LENGTH } from '../employee-codes';
import ClockFace from '../components/ClockFace';
import Icon from '../components/Icon';
import CodeInput from '../components/ui/CodeInput';
import { useClockFormat } from '../clock-format';
import SessionLoading from '../components/SessionLoading';
import Wordmark from '../components/Wordmark';
import { goTo, landingFor } from '../landing';
import { iosMode, isSandboxSite } from '../phone-app';

const DemoAttendance = dynamic(() => import('./CheckIn'), { ssr: false });

/**
 * The one sign-in page. Employees and branch managers type their code, and a code used for the first time asks for a
 * profile. The owner and other admins switch to a username and password.
 * After signing in, each person lands where they work (see landing.ts).
 */
export default function Login() {
  const { user, loading, login, applyUser } = useAuth();
  const router = useRouter();
  const { hour12 } = useClockFormat();
  const [signup, setSignup] = useState<CodeSetup | 'demo' | null>(null);
  // In an iPhone's browser only owners get here, past the install guide (AppGate). A code typed there would be wasted.
  const [ownerOnly] = useState(() => iosMode() === 'browser');
  // The iPhone app is for employees. The owner uses the Android app or the dashboard.
  const [employeeOnly] = useState(() => iosMode() === 'app');
  const [owner, setOwner] = useState(ownerOnly);
  const [code, setCode] = useState('');
  // A demo or a half-filled profile exists in memory only. A background update must wait until the user exits.
  useEffect(() => {
    if (!signup) return;
    document.documentElement.setAttribute('data-signup', '');
    return () => document.documentElement.removeAttribute('data-signup');
  }, [signup]);
  const [profile, setProfile] = useState<DemoProfile | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const endDemo = () => move('lower', () => {
    setProfile(null);
    setAllowed(null);
    setSignup(null);
    setCode('');
    window.scrollTo(0, 0);
  });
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
    if ('setup' in r) return move('rise', () => setSignup({ code, name: r.name, branch: r.branch }));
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
  return <main className={signup ? 'sign-in blue-page' : 'sign-in'}>
    <div className="sign-in-top"><Wordmark />
      {!signup && !ownerOnly && !employeeOnly && (owner
        ? <button data-android-back className="icon-button" type="button" disabled={busy} onClick={() => { setPassword(''); setError(null); setOwner(false); }} aria-label="Back to employee sign in"><Icon name="arrow" size={22} /></button>
        : <button className="text-button" type="button" disabled={busy} onClick={() => { setError(null); setOwner(true); }}>Owner sign in</button>)}
    </div>
    {signup ? <Signup setup={signup === 'demo' ? undefined : signup} onBack={endDemo} onDemo={signup === 'demo' ? (next) => move('forward', () => setProfile(next)) : undefined} />
      : <>
        <div className="sign-in-clock"><ClockFace hour12={hour12} /></div>
        {owner ? <section className="sign-in-form" key="owner">
          <h1>Owner sign in</h1>
          <form onSubmit={submit}>
            <label>Username or work email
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
        </section>
        : <section className="sign-in-form" key="code">
          <h1>Enter your {CODE_LENGTH}‑digit code</h1>
          <form onSubmit={submitCode}>
            <CodeInput label={`${CODE_LENGTH}-digit employee code`} length={CODE_LENGTH} value={code} invalid={!!error} onChange={(next) => { setError(null); setCode(next); }} />
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn primary big" disabled={busy || code.length !== CODE_LENGTH}>{busy ? 'Checking…' : 'Continue'}</button>
          </form>
          <div className="sign-in-foot">
            <p className="small muted">The salon owner gives you your code. It works once.</p>
            <button className="link" type="button" disabled={busy} onClick={() => { setError(null); move('rise', () => setSignup('demo')); }}>Try the demo</button>
            {employeeOnly && isSandboxSite() && <a className="link" href="/preview/">Open the sandbox</a>}
          </div>
        </section>}
      </>}
  </main>;
}
