'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { accessOf, api, shownEmail, signInName, type User } from '../api';
import { useAuth } from '../auth';
import { useBlueScreen } from '../blue-screen';
import { move } from '../move';
import { NO_CONSENT, TEAM_VERSION, TERMS_VERSION, needsOnboarding, type PrivacyContact } from '../consent';
import type { LegalDoc } from '../legal';
import { LEGAL_TITLES } from '../legal';
import FlashText from '../motion/FlashText';
import Icon, { type IconName } from './Icon';
import LegalSheet, { usePrivacyInfo } from './LegalSheet';

type Step = 'terms' | 'choices' | 'contact';

/**
 * Keeps onboarding on screen from the moment it is needed until its last step is done, even once the account no
 * longer needs it (the owner's privacy-contact step comes after everything the account itself records).
 */
export function useOnboardingGate(user: User | null) {
  const needed = needsOnboarding(user);
  const [active, setActive] = useState(needed);
  useEffect(() => { if (needed) setActive(true); }, [needed]);
  const done = useCallback(() => setActive(false), []);
  return { active: !!user && (active || needed), done };
}

/** Ask the phone for camera and location now, while the reason is on screen, rather than mid clock-in. */
async function primePermissions(face: boolean, location: boolean) {
  if (face && navigator.mediaDevices?.getUserMedia) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      stream.getTracks().forEach((t) => t.stop());
    } catch { /* they can still allow it at clock-in */ }
  }
  if (location && 'geolocation' in navigator) {
    await new Promise<void>((resolve) => navigator.geolocation.getCurrentPosition(() => resolve(), () => resolve(), { timeout: 15_000, maximumAge: 600_000 }));
  }
}

function DocLink({ doc, open }: { doc: LegalDoc; open: (doc: LegalDoc) => void }) {
  return <button type="button" className="text-link" onClick={() => open(doc)}>{LEGAL_TITLES[doc]}</button>;
}

function Progress({ index, total }: { index: number; total: number }) {
  if (total < 2) return null;
  return <p className="onboard-progress" aria-label={`Step ${index + 1} of ${total}`}>
    {Array.from({ length: total }, (_, i) => <span key={i} data-on={i <= index ? '' : undefined} />)}
  </p>;
}

function Choice({ icon, title, children, value, onChange, name }: {
  icon: IconName; title: string; children: ReactNode; value: boolean | null; onChange: (v: boolean) => void; name: string;
}) {
  return <li className="onboard-row">
    <Icon name={icon} size={22} />
    <div>
      <h3 id={`${name}-label`}>{title}</h3>
      <p>{children}</p>
      <div className="segmented onboard-choice" role="radiogroup" aria-labelledby={`${name}-label`}>
        {[true, false].map((v) => <button key={String(v)} type="button" role="radio" aria-checked={value === v}
          className={value === v ? 'selected' : ''} onClick={() => onChange(v)}>{v ? 'Allow' : 'Don’t allow'}</button>)}
      </div>
    </div>
  </li>;
}

export default function Onboarding({ surface, onDone, demoUser, onExit }: {
  surface: 'app' | 'dashboard'; onDone: (allowed: boolean) => void; demoUser?: User; onExit?: () => void;
}) {
  const { user: account, applyUser, logout } = useAuth();
  const user = demoUser ?? account;
  const { data: info, mutate } = usePrivacyInfo(!demoUser);
  const access = accessOf(user);
  const team = access !== 'staff';
  const consent = user?.consent ?? NO_CONSENT;
  // Decided once, so the steps and their count don't shift as answers are saved.
  const [steps] = useState<Step[]>(() => [
    ...(consent.terms !== TERMS_VERSION || (team && consent.team !== TEAM_VERSION) ? ['terms' as const] : []),
    ...(access !== 'admin' && (consent.face === null || consent.location === null) ? ['choices' as const] : []),
    ...(access === 'admin' ? ['contact' as const] : []),
  ]);
  const [index, setIndex] = useState(0);
  const [doc, setDoc] = useState<LegalDoc | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [face, setFace] = useState<boolean | null>(consent.face);
  const [location, setLocation] = useState<boolean | null>(consent.location);
  const pending = useRef(false);
  const step = steps[index];

  useEffect(() => { if (!step) onDone(!!face && !!location); }, [step, onDone, face, location]);
  // Skip what is already settled: answers given on another device (this one opened with an older cached account), or
  // a privacy contact another admin has already named.
  const settled = !busy && ((step === 'terms' && consent.terms === TERMS_VERSION && (!team || consent.team === TEAM_VERSION))
    || (step === 'choices' && consent.face !== null && consent.location !== null)
    || (step === 'contact' && !!info?.contact));
  useEffect(() => { if (settled) setIndex((i) => i + 1); }, [settled, index]);
  useLayoutEffect(() => { window.scrollTo({ top: 0 }); }, [index]);

  /** To step `next`: a turn of the page in the app, and past the last one the blue lifts off it. */
  const go = (next: number) => {
    const change = () => { setIndex(next); setBusy(null); };
    if (surface === 'app') move(next < index ? 'back' : steps[next] ? 'forward' : 'lift', change);
    else change();
  };

  const run = async (label: string, work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(label);
    setError('');
    try {
      await work();
      go(index + 1);
    } catch (err) {
      setError((err as Error).message.replace(/ \(ref [^)]+\)$/, ''));
      setBusy(null);
    } finally {
      pending.current = false;
    }
  };

  const save = async (body: Record<string, unknown>) => {
    if (demoUser) return;
    const r = await api<{ user: User }>('/api/consent', { method: 'PUT', body: JSON.stringify(body) });
    applyUser(r.user);
    void mutate();
  };

  const agree = () => run('Saving…', () => save({ terms: TERMS_VERSION, ...(team ? { team: TEAM_VERSION } : {}) }));

  const choose = () => run(surface === 'app' && (face || location) ? 'Asking your phone…' : 'Saving…', async () => {
    if (surface === 'app' && face && location) {
      // Load the models during the permission prompts. Camera frames only run on Attendance.
      void import('../face-engine').then((m) => m.loadFaceEngine()).catch(() => {});
      void import('../face').then((m) => m.loadFaceLandmarker()).catch(() => {});
    }
    await save({ face, location });
    if (surface === 'app') await primePermissions(!!face, !!location);
  });

  const saveContact = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run('Saving…', async () => {
      const contact = Object.fromEntries(['studio', 'name', 'email', 'phone'].map((k) => [k, String(form.get(k) ?? '')])) as unknown as PrivacyContact;
      await api('/api/admin/privacy-contact', { method: 'PUT', body: JSON.stringify(contact) });
      void mutate();
    });
  };

  const visible = !!user && !!step && !settled;
  useBlueScreen(surface === 'app' && visible);
  if (!user || !step || settled) return null;
  const contact = info?.contact ?? null;
  const footer = demoUser ? null : <p className="onboard-signout small muted">Signed in as {signInName(user) || user.name}. <button type="button" className="text-link" onClick={() => void logout()}>Not you? Sign out</button></p>;

  return <div className="onboard-screen" data-surface={surface}>
    <main className={surface === 'app' ? 'onboard blue-page' : 'onboard'} key={step}>
      {demoUser && <div className="onboard-demo">
        <div className="section-heading"><span className="eyebrow">Employee demo</span>
          <button data-android-back type="button" className="text-button" disabled={!!busy} onClick={() => index ? go(index - 1) : onExit?.()}>{index ? 'Back' : 'End demo'}</button>
        </div>
        <p className="muted small">Real camera and GPS. Demo data stays on this phone until you end the demo.</p>
      </div>}
      <Progress index={index} total={steps.length} />
      <div className="step-body">

      {step === 'terms' && <>
        <FlashText as="h1" text="Terms and policies" />
        <div className="onboard-body">
          <p>Studio99 records your working time{contact?.studio ? ` at ${contact.studio}` : ''}. Your data is handled under India’s Digital Personal Data Protection Act, 2023.</p>
          <p>By tapping <b>I agree</b>, you confirm you are 18 or older and agree to the <DocLink doc="terms" open={setDoc} />, <DocLink doc="privacy" open={setDoc} /> and <DocLink doc="policies" open={setDoc} />{team && <>, and, because you can see other people’s records, the <DocLink doc="team" open={setDoc} /></>}.</p>
          <p>The <DocLink doc="privacy" open={setDoc} /> explains what the studio keeps about you, such as clock-in times, selfies and location, why, who can see it, and how to see, correct or delete it.</p>
        </div>
        <div className="onboard-actions">
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary big" disabled={!!busy} onClick={() => void agree()}>{busy ?? 'I agree'}</button>
          <p className="small muted">Under 18? Talk to your manager first: the studio needs your parent’s or guardian’s consent.</p>
          {footer}
        </div>
      </>}

      {step === 'choices' && <>
        <FlashText as="h1" text="Face and location" />
        <ul className="onboard-rows">
          <Choice name="face" icon="scan" title="Face check" value={face} onChange={setFace}>
            {demoUser ? 'Scan your face at clock-in and match it at clock-out.' : 'Your face is matched to your face scan each time you clock in, so no one can clock in for you. The scan is kept only while this is allowed.'}
          </Choice>
          <Choice name="location" icon="pin" title="Location" value={location} onChange={setLocation}>
            {demoUser ? 'Try GPS when clocking in and out. The demo works away from the branch.' : 'Read only for the few seconds you clock in or out, to check you are at your branch. Never tracked in the background.'}
          </Choice>
          {!demoUser && <li className="onboard-row">
            <Icon name="clipboard" size={22} />
            <div>
              <h3>Records for your job</h3>
              <p>Your hours, pay, targets, requests, devices and a history of changes. These are part of your employment, so they are kept either way. <button type="button" className="text-link" onClick={() => setDoc('privacy')}>Learn more</button></p>
            </div>
          </li>}
        </ul>
        <div className="onboard-actions">
          {(face === false || location === false) && <p className="onboard-note" role="status">You won’t be able to clock in from the app. Your manager will add your attendance by hand instead.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          {!demoUser && <p className="small muted">You can change these at any time in Profile → Privacy.</p>}
          {face === null || location === null ? <p className="small muted">Choose Allow or Don’t allow for each to continue.</p> : null}
          <button className="btn primary big" disabled={!!busy || face === null || location === null} onClick={() => void choose()}>{busy ?? 'Next'}</button>
        </div>
      </>}

      {step === 'contact' && <>
        <FlashText as="h1" text="Who answers privacy questions?" />
        <div className="onboard-body">
          <p>Name the person your staff can contact about their data. Everyone sees this in Profile → Privacy and in the Privacy notice. The DPDP Act asks you to give staff this contact and to answer their questions and complaints.</p>
        </div>
        {info ? <form className="onboard-form" onSubmit={saveContact}>
          <label>Studio’s registered name<input name="studio" required maxLength={120} autoComplete="organization" defaultValue={contact?.studio ?? ''} placeholder="Studio99 Salon Pvt Ltd" disabled={!!busy} /></label>
          <label>Contact person<input name="name" required maxLength={100} autoComplete="name" defaultValue={contact?.name ?? user.name} disabled={!!busy} /></label>
          <label>Email<input name="email" type="email" required maxLength={254} autoComplete="email" inputMode="email" defaultValue={contact?.email ?? shownEmail(user.email) ?? ''} disabled={!!busy} /></label>
          <label>Phone (optional)<input name="phone" type="tel" maxLength={32} autoComplete="tel" defaultValue={contact?.phone ?? ''} disabled={!!busy} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary big" disabled={!!busy}>{busy ?? 'Save and continue'}</button>
          <button type="button" className="link onboard-later" disabled={!!busy} onClick={() => go(index + 1)}>Add later in Profile → Privacy</button>
        </form> : <p className="muted" role="status">Loading…</p>}
        <div className="onboard-actions">{footer}</div>
      </>}
      </div>
    </main>
    {doc && <LegalSheet preview={!!demoUser} doc={doc} contact={contact} onClose={() => setDoc(null)} />}
  </div>;
}
