'use client';

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { accessOf, api, type User } from '../api';
import { useAuth } from '../auth';
import { NO_CONSENT, type Consent, type PrivacyContact } from '../consent';
import { LEGAL_TITLES, type LegalDoc } from '../legal';
import Dialog from '../components/Dialog';
import Icon from '../components/Icon';
import LegalSheet, { usePrivacyInfo } from '../components/LegalSheet';
import PageHeader from '../components/PageHeader';
import { ToolAction, ToolPane, useDashboardTool } from './dashboard/ToolPage';

const ITEMS = [
  { title: 'Your account', body: 'Your name, email, phone number if you add one, branch and role.' },
  { title: 'Each clock-in and clock-out', body: 'The time, a selfie, and your phone’s location with its accuracy, used to check you were at your branch. Location is only read while you clock in or out.' },
  { title: 'Your face scan', body: 'A face template (a list of numbers) and the photo from your scan, used to check it is you at each clock-in. Kept only while face check is allowed.' },
  { title: 'Your devices', body: 'For each device you sign in on: its name, the app version, and the approximate city of the network it uses. The network address itself is not kept. A device stays signed in for up to 30 days or until it signs out.' },
  { title: 'Pay and goals', body: 'Salary, targets and goals that an admin records for you.' },
  { title: 'History of changes', body: 'Every sign-in, sign-out and failed sign-in attempt, with the approximate city, and every change to a record: what it was before, what it became, who changed it and when. This lets an admin check and undo mistakes. Passwords, face templates and network addresses are never kept in this history.' },
  { title: 'Who can see it', body: 'You see your own records. Branch managers see the people in their branches, and admins see everyone, including the history of changes. Nothing is sold or used for advertising.' },
];

const RIGHTS = [
  { title: 'See your data', body: 'Your hours, requests, pay and devices are in the app. Ask the privacy contact for a full summary and who it was shared with.' },
  { title: 'Correct it', body: 'Edit your name and phone in Profile. For a wrong clock-in, file a request; for anything else, write to the privacy contact.' },
  { title: 'Delete it', body: 'Ask for data the studio no longer needs to be deleted. Attendance and pay records are kept as long as labour and tax laws require.' },
  { title: 'Nominate someone', body: 'Name a person who can use these rights for you if you die or cannot act yourself.' },
  { title: 'Complain', body: 'Write to the privacy contact first; the studio replies within 30 days. If you are not satisfied, you can complain to the Data Protection Board of India.' },
];

const SAMPLE_CONSENT: Consent = { terms: '2026-12', termsAt: Date.UTC(2026, 11, 1), team: null, face: true, location: true };
const SAMPLE_CONTACT: PrivacyContact = { studio: 'Studio99 Salon', name: 'Priya Sharma', email: 'privacy@studio99.example', phone: '+91 98765 43210' };

const CHOICES = [
  { key: 'face', title: 'Face check', icon: 'scan', on: 'Your face is matched at each clock-in.', off: 'Off. Your manager adds your attendance by hand.' },
  { key: 'location', title: 'Location', icon: 'pin', on: 'Read only while you clock in or out.', off: 'Off. Your manager adds your attendance by hand.' },
] as const;

function EditContact({ contact, onClose, onSaved }: { contact: PrivacyContact | null; onClose: () => void; onSaved: () => void }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await api('/api/admin/privacy-contact', { method: 'PUT', body: JSON.stringify(Object.fromEntries(['studio', 'name', 'email', 'phone'].map((k) => [k, String(form.get(k) ?? '')]))) });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return <Dialog label="Privacy contact" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={save}>
      <h2>Privacy contact</h2>
      <p className="muted small">Everyone at the studio sees this. They write here to see, correct or delete their data, or to complain.</p>
      <label>Studio’s registered name<input autoFocus name="studio" required maxLength={120} autoComplete="organization" defaultValue={contact?.studio ?? ''} disabled={busy} /></label>
      <label>Contact person<input name="name" required maxLength={100} autoComplete="name" defaultValue={contact?.name ?? ''} disabled={busy} /></label>
      <label>Email<input name="email" type="email" required maxLength={254} inputMode="email" autoComplete="email" defaultValue={contact?.email ?? ''} disabled={busy} /></label>
      <label>Phone (optional)<input name="phone" type="tel" maxLength={32} autoComplete="tel" defaultValue={contact?.phone ?? ''} disabled={busy} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <ToolAction kind="primary" disabled={busy}>{busy ? 'Saving…' : 'Save contact'}</ToolAction>
      <ToolAction type="button" disabled={busy} onClick={onClose}>Cancel</ToolAction>
    </form>
  </Dialog>;
}

function PrivacySection({ title, children }: { title: string; children: ReactNode }) {
  return <><p className="group-label">{title}</p>{children}</>;
}

export default function Privacy({ preview = false }: { preview?: boolean }) {
  const dashboard = useDashboardTool();
  const Section = dashboard ? ToolPane : PrivacySection;
  const { user, applyUser } = useAuth();
  const { data, error: loadError, mutate } = usePrivacyInfo(!preview);
  const access = preview ? 'staff' : accessOf(user);
  const consent = preview ? SAMPLE_CONSENT : user?.consent ?? NO_CONSENT;
  const contact = preview ? SAMPLE_CONTACT : data?.contact ?? null;
  const [doc, setDoc] = useState<LegalDoc | null>(null);
  const [confirmFaceOff, setConfirmFaceOff] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const choose = async (key: 'face' | 'location', value: boolean) => {
    if (preview || busy || consent[key] === value) return;
    setBusy(key);
    setError('');
    setNotice('');
    try {
      const r = await api<{ user: User }>('/api/consent', { method: 'PUT', body: JSON.stringify({ [key]: value }) });
      applyUser(r.user);
      void mutate();
      setNotice(value
        ? key === 'face' ? 'Face check is on. Scan your face in Attendance before your next clock-in.' : 'Location is on.'
        : key === 'face' ? 'Face check is off and your face scan has been deleted.' : 'Location is off.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
      setConfirmFaceOff(false);
    }
  };

  const docs: LegalDoc[] = ['privacy', 'terms', 'policies', ...(access !== 'staff' ? ['team' as const] : [])];
  return <>
    {!dashboard && <PageHeader title="Privacy" backHref={preview ? '/preview/settings' : '/settings'} />}
    <p className="page-intro">What Studio99 Attendance keeps about you, why, and what you can do about it. Handled under the Digital Personal Data Protection Act, 2023.</p>
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}

    <div className={dashboard ? 'grid gap-4' : undefined}>
      <Section title="Your choices">
        <ul className="info-list choice-list">
          {CHOICES.map((c) => <li key={c.key}>
            <div className="choice-text">
              <h3 id={`choice-${c.key}`}>{c.title}</h3>
              <p>{consent[c.key] === false ? c.off : consent[c.key] ? c.on : 'Not chosen yet.'}</p>
            </div>
            <div className="segmented" role="radiogroup" aria-labelledby={`choice-${c.key}`}>
              {[true, false].map((v) => <button key={String(v)} type="button" role="radio" aria-checked={consent[c.key] === v}
                className={consent[c.key] === v ? 'selected' : ''} disabled={!!busy}
                onClick={() => (c.key === 'face' && !v && consent.face ? setConfirmFaceOff(true) : void choose(c.key, v))}>
                {busy === c.key && consent[c.key] !== v ? 'Saving…' : v ? 'Allow' : 'Don’t allow'}
              </button>)}
            </div>
          </li>)}
        </ul>
      </Section>

      <Section title="What is kept" i={1}>
        <ul className="info-list">{ITEMS.map((i) => <li key={i.title}><h3>{i.title}</h3><p>{i.body}</p></li>)}</ul>
      </Section>

      <Section title="Your rights" i={2}>
        <ul className="info-list">{RIGHTS.map((i) => <li key={i.title}><h3>{i.title}</h3><p>{i.body}</p></li>)}</ul>
      </Section>

      <Section title="Privacy contact" i={3}>
        <div className="privacy-contact">
          {contact ? <div>
            <h3>{contact.name}</h3>
            <p className="muted">{contact.studio}</p>
            <p><a href={`mailto:${contact.email}`}>{contact.email}</a>{contact.phone && <> · <a href={`tel:${contact.phone.replace(/[^+\d]/g, '')}`}>{contact.phone}</a></>}</p>
          </div> : loadError ? <div className="error" role="alert">{loadError.message} <ToolAction kind="retry" onClick={() => void mutate()}>Try again</ToolAction></div>
            : <p className="muted">{data || preview ? (access === 'admin' ? 'Not named yet. Staff need a person to contact about their data.' : 'Not named yet. Ask the studio owner.') : 'Loading…'}</p>}
          {access === 'admin' && !preview && data && <ToolAction appClassName="btn secondary compact" onClick={() => setEditing(true)}>{contact ? 'Edit contact' : 'Add contact'}</ToolAction>}
        </div>
      </Section>

      <Section title="Documents" i={4}>
        <div className={dashboard ? 'grid justify-items-start' : 'settings-list'}>
          {docs.map((d) => dashboard
            ? <ToolAction key={d} type="button" onClick={() => setDoc(d)}>{LEGAL_TITLES[d]}</ToolAction>
            : <button key={d} type="button" onClick={() => setDoc(d)}><Icon name="doc" size={20} /><span>{LEGAL_TITLES[d]}</span><Icon name="chevron" size={18} /></button>)}
        </div>
        {consent.termsAt && <p className="device-footnote">You agreed to the terms on {new Date(consent.termsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}.</p>}
      </Section>
    </div>

    {doc && <LegalSheet doc={doc} contact={contact} preview={preview} onClose={() => setDoc(null)} />}
    {editing && <EditContact contact={contact} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void mutate(); setNotice('Privacy contact saved.'); }} />}
    {confirmFaceOff && <Dialog label="Turn off face check" onClose={() => setConfirmFaceOff(false)} dismissible={!busy}>
      <div className="dialog-form">
        <h2>Turn off face check?</h2>
        <p>Your face scan is deleted now. You won’t be able to clock in from the app until you turn this back on and scan again. Your manager can add your attendance meanwhile.</p>
        <ToolAction kind="danger" appClassName="btn danger" disabled={!!busy} onClick={() => void choose('face', false)}>{busy ? 'Turning off…' : 'Turn off and delete scan'}</ToolAction>
        <ToolAction disabled={!!busy} onClick={() => setConfirmFaceOff(false)}>Keep face check</ToolAction>
      </div>
    </Dialog>}
  </>;
}
