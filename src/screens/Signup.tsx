'use client';

import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { api, setToken, type User } from '../api';
import { startEmployeeTour } from '../employee-tour';
import { useAuth } from '../auth';
import { move } from '../move';
import { useBlueScreen } from '../blue-screen';
import { AGE_RANGE, GENDERS } from '../employee-details';
import Icon from '../components/Icon';

export type DemoProfile = { name: string; start: string; end: string };
export type CodeSetup = { code: string; name: string; branch: string | null };

const questions = [
  'What’s your full name?',
  'How old are you?',
  'What’s your gender?',
  'When do you usually work?',
];

export default function Signup({ setup, onBack, onDemo }: { setup?: CodeSetup; onBack: () => void; onDemo?: (profile: DemoProfile) => void }) {
  useBlueScreen();
  const { applyUser } = useAuth();
  const [step, setStep] = useState(0);
  const [name, setName] = useState(setup?.name ?? '');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState('');
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('19:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const ageField = useRef<HTMLInputElement>(null);
  const last = step === questions.length - 1;
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    // From the name straight to the age with the keyboard still up, instead of closing and opening it.
    const next = document.documentElement.hasAttribute('data-keyboard') && step === 1 ? ageField.current : null;
    (next ?? heading.current)?.focus({ preventScroll: true });
  }, [step]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (step === 0 && !name.trim()) return setError('Enter your full name.');
    if (!last) return move('forward', () => setStep(step + 1));
    if (start === end) return setError('Choose different clock-in and clock-out times.');
    const profile = { name: name.trim(), start, end };
    if (onDemo) return onDemo(profile);
    setBusy(true);
    try {
      const result = await api<{ token: string; user: User }>('/api/signup/register', {
        method: 'POST', body: JSON.stringify({ ...profile, code: setup?.code, gender, age: Number(age) }),
      });
      setToken(result.token);
      startEmployeeTour(result.user.id);
      applyUser(result.user);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return <section className="signup-questions">
    <div className="signup-progress">
      <button data-android-back type="button" className="icon-button" aria-label="Back" disabled={busy} onClick={() => {
        setError('');
        if (step) move('back', () => setStep(step - 1)); else onBack();
      }}><Icon name="arrow" size={22} /></button>
      <span>{onDemo ? 'Demo' : 'Your profile'} · {step + 1} of {questions.length}</span>
    </div>
    <div className="step-body">
    <h1 id="profile-question" key={step} ref={heading} tabIndex={-1}>{questions[step]}</h1>
    <form onSubmit={submit}>
      {step === 0 && <input aria-labelledby="profile-question" name="name" autoComplete="name" required maxLength={100}
        value={name} onChange={e => setName(e.target.value)} />}
      {step === 1 && <input ref={ageField} aria-labelledby="profile-question" type="number" name="age" inputMode="numeric"
        required min={AGE_RANGE.min} max={AGE_RANGE.max} value={age} onChange={e => setAge(e.target.value)} />}
      {step === 2 && <fieldset aria-labelledby="profile-question" className="signup-options">
        {GENDERS.map(g => <label key={g.value}><input type="radio" name="gender" required value={g.value}
          checked={gender === g.value} onChange={() => setGender(g.value)} />{g.label}</label>)}
      </fieldset>}
      {last && <div className="when-fields two">
        <label>Clock in<input type="time" name="start" required value={start} onChange={e => setStart(e.target.value)} /></label>
        <label>Clock out<input type="time" name="end" required value={end} onChange={e => setEnd(e.target.value)} /></label>
      </div>}
      {error ? <p className="error" role="alert">{error}</p> : <p className="muted small">{onDemo ? 'Demo only. Your details won’t be saved.' : step === 0
        ? 'Your name, age and gender go in your employee profile and a separate onboarding record.'
        : last ? 'These are your usual hours. Clock in on Attendance when you start work.' : null}</p>}
      <button className="btn primary big" disabled={busy}>{busy ? 'Saving…' : !last ? 'Next' : onDemo ? 'Start demo' : 'Save and start'}</button>
    </form>
    </div>
  </section>;
}
