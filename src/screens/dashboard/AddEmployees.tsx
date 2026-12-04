'use client';

import { useMemo, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, type Site } from '../../api';
import {
  LOCAL_PART_RE, MAX_BULK_LOGINS, MAX_LOCAL_PART, RESERVED_LOCAL_PARTS, freeLocalPart, localPartFor,
  type BulkLoginResult, type MailInfo,
} from '../../company-email';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { generatePassword } from './People';

interface Row { name: string; local: string; password: string }
type Made = BulkLoginResult & { password: string };

const namesIn = (text: string) => [...new Set(text.split(/[\n,;]+/).map((n) => n.replace(/\s+/g, ' ').trim()).filter(Boolean))];

/** Why an address can't be used, or null when it is fine. */
function problem(row: Row, rows: Row[], taken: ReadonlySet<string>, domain: string): string | null {
  if (!row.local) return 'Enter an address';
  if (row.local.length > MAX_LOCAL_PART || !LOCAL_PART_RE.test(row.local)) return 'Use letters, digits and dots only';
  if (RESERVED_LOCAL_PARTS.has(row.local)) return 'This address is reserved';
  if (taken.has(`${row.local}@${domain}`)) return 'Already used by someone else';
  if (rows.filter((r) => r.local === row.local).length > 1) return 'Listed twice';
  return null;
}

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/**
 * Creates logins for several employees at once. Each gets an address on the studio's domain and a starting password
 * made here in the browser; the passwords are shown once on the last step and are not kept anywhere readable.
 */
export default function AddEmployeesDialog({ takenEmails, onClose, onCreated }: { takenEmails: string[]; onClose: () => void; onCreated: (count: number) => void }) {
  const { data: mail, error: mailError } = useSWR<MailInfo, Error>('/api/admin/mail');
  const { data: siteData } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const sites = siteData?.sites ?? [];
  const taken = useMemo(() => new Set(takenEmails.map((e) => e.toLowerCase())), [takenEmails]);
  const [names, setNames] = useState('');
  const [siteId, setSiteId] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [made, setMade] = useState<Made[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const running = useRef(false);
  const domain = mail?.domain ?? '';
  const list = namesIn(names);

  const review = (e: FormEvent) => {
    e.preventDefault();
    if (!list.length) { setError('Enter at least one name.'); return; }
    if (list.length > MAX_BULK_LOGINS) { setError(`Add up to ${MAX_BULK_LOGINS} people at a time. You entered ${list.length}.`); return; }
    const used = new Set([...taken].filter((e) => e.endsWith(`@${domain}`)).map((e) => e.slice(0, -domain.length - 1)));
    setRows(list.map((name) => {
      const local = freeLocalPart(localPartFor(name), used);
      used.add(local);
      return { name, local, password: generatePassword() };
    }));
    setError(null);
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!rows || running.current) return;
    if (rows.some((r) => problem(r, rows, taken, domain))) { setError('Fix the addresses marked below first.'); return; }
    running.current = true; setBusy(true); setError(null);
    try {
      const { users } = await api<{ users: BulkLoginResult[] }>('/api/admin/users/bulk', { method: 'POST', body: JSON.stringify({ people: rows, siteId: siteId ? Number(siteId) : null }) });
      setMade(users.map((u, i) => ({ ...u, password: rows[i].password })));
      onCreated(users.length);
    } catch (err) { setError((err as ApiError).message); } finally { running.current = false; setBusy(false); }
  };

  const line = (u: Made) => `${u.name}\nEmail: ${u.email}\nPassword: ${u.password}`;
  const doCopy = async (key: string, text: string) => {
    const ok = await copy(text);
    setCopied(ok ? key : null);
    setError(ok ? null : 'Copying is not available in this browser. Select the list and copy it by hand.');
  };

  const close = <button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button>;

  if (made) {
    const unforwarded = made.filter((u) => u.mailbox !== 'forwarding');
    return <Dialog label="New logins" onClose={onClose} dismissible={false}>
      <div className="dialog-form db-dialog-wide">
        <div className="section-heading"><h2>{made.length === 1 ? '1 login created' : `${made.length} logins created`}</h2></div>
        <p className="notice" role="status">Save these now. The passwords are shown only this once; after you close this list, you can only reset them.</p>
        <ul className="db-credentials" aria-label="New sign-in emails and starting passwords">{made.map((u) => <li key={u.id}>
          <div><b>{u.name}</b><button type="button" className="link" onClick={() => void doCopy(String(u.id), line(u))} aria-label={`Copy ${u.name}’s login`}>{copied === String(u.id) ? 'Copied' : 'Copy'}</button></div>
          <dl><dt>Email</dt><dd>{u.email}</dd><dt>Password</dt><dd><code>{u.password}</code></dd></dl>
        </li>)}</ul>
        <p className="muted small">Give each person their email and password in person. They sign in to the app with them and can change the password in Profile.
          {unforwarded.length === 0 && mail?.forwardTo && <> Mail sent to these addresses is forwarded to {mail.forwardTo}.</>}</p>
        {unforwarded.length > 0 && <p className="error" role="alert">
          The logins work, but mail forwarding was not turned on for {unforwarded.length === made.length ? 'these addresses' : unforwarded.map((u) => u.email).join(', ')}. {unforwarded[0].mailError} You can turn it on later from each employee’s profile.
        </p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="btn secondary" onClick={() => void doCopy('all', made.map(line).join('\n\n'))}>{copied === 'all' ? 'Copied the whole list' : 'Copy the whole list'}</button>
        <button type="button" className="btn primary" onClick={onClose}>I’ve saved them</button>
      </div>
    </Dialog>;
  }

  if (rows) return <Dialog label="Check the addresses" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form db-dialog-wide" onSubmit={create}>
      <div className="section-heading"><h2>Check the addresses</h2>{close}</div>
      <p className="muted small">Each person signs in with this address. Change any you like before creating the logins.</p>
      <ul className="db-bulk-rows">{rows.map((r, i) => {
        const issue = problem(r, rows, taken, domain);
        return <li key={r.name}>
          <label><span>{r.name}</span>
            <span className="db-address"><input autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={MAX_LOCAL_PART} value={r.local} disabled={busy} aria-invalid={!!issue}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, local: e.target.value.trim().toLowerCase() } : x)))} /><span className="muted">@{domain}</span></span>
            {issue && <span className="small db-field-error">{issue}</span>}
          </label>
        </li>;
      })}</ul>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : rows.length === 1 ? 'Create 1 login' : `Create ${rows.length} logins`}</button>
      <button type="button" className="btn secondary" disabled={busy} onClick={() => { setRows(null); setError(null); }}>Back to names</button>
    </form>
  </Dialog>;

  return <Dialog label="Add several employees" onClose={onClose}>
    <form className="dialog-form db-dialog-wide" onSubmit={review}>
      <div className="section-heading"><h2>Add several employees</h2>{close}</div>
      {mailError ? <p className="error" role="alert">{mailError.message}</p>
        : !mail ? <p className="muted" role="status">Loading…</p>
        : !mail.domain ? <p className="muted">This app has no company email domain set up, so add people one at a time with their own email.</p>
        : <>
          <p className="muted small">Each person gets their own sign-in address at @{mail.domain} and a starting password.
            {mail.forwarding ? ` Mail sent to their address is forwarded to ${mail.forwardTo}.` : ' Mail forwarding is not connected yet, so the addresses work for signing in only.'}</p>
          <label>Names, one per line<textarea autoFocus rows={7} value={names} placeholder={'Asha Verma\nRavi Kumar'} onChange={(e) => setNames(e.target.value)} />
            <span className="small">{list.length ? `${list.length} ${list.length === 1 ? 'person' : 'people'}` : `Up to ${MAX_BULK_LOGINS} at a time`}</span></label>
          <label>Home branch for all of them<select value={siteId} onChange={(e) => setSiteId(e.target.value)}><option value="">Not set</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary">Next: check addresses</button>
        </>}
    </form>
  </Dialog>;
}
