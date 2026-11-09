'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../api';
import { useAuth } from '../auth';
import DotMark from '../components/DotMark';
import FlashText from '../motion/FlashText';
import { useReveal } from '../motion/useReveal';

export default function Login() {
  const { user, login } = useAuth();
  const [register, setRegister] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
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
    setNotice('');
    try {
      if (register) {
        await api('/api/employee/register', { method: 'POST', body: JSON.stringify({ name, email, code, password }) });
        setRegister(false);
        setCode('');
        setPassword('');
        setNotice('Your employee profile is ready. Sign in with your new password.');
      } else {
        await login(email, password);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  };

  return (
    <div className="login-screen"><div className="login">
      <DotMark />
      <FlashText as="h1" text={register ? 'Create profile' : 'Sign in'} delay={0.15} />
      <p className="login-intro">{register ? 'Use the email and invite code from your admin.' : 'Studio99 attendance and daily tasks'}</p>
      <form onSubmit={submit} {...fields}>
        {register && <label>Full name<input autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></label>}
        <label>Email
          <input type="email" autoComplete="username" inputMode="email" autoCapitalize="none" placeholder="you@studio99.com" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {register && <label>Invite code<input required minLength={32} maxLength={32} autoCapitalize="none" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value.trim())} /></label>}
        <label>Password
          <input type="password" autoComplete={register ? 'new-password' : 'current-password'} required minLength={register ? 8 : undefined} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}
        <button className="btn primary big" disabled={busy}>{register ? (busy ? 'Creating…' : 'Create profile') : (busy ? 'Signing in…' : 'Sign in')}</button>
      </form>
      <button className="link login-switch" disabled={busy} onClick={() => {
        setRegister(!register); setError(null); setNotice(''); setPassword('');
      }}>{register ? 'Back to sign in' : 'Create a profile with an invite'}</button>
    </div></div>
  );
}
