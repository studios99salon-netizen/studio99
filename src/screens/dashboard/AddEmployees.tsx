'use client';

import { useMemo, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { ApiError, api, type Site } from '../../api';
import {
  LOCAL_PART_RE, MAX_BULK_LOGINS, MAX_LOCAL_PART, RESERVED_LOCAL_PARTS, freeLocalPart, localPartFor,
  type BulkLoginInput, type BulkLoginResult, type MailInfo,
} from '../../company-email';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { PHONE_RE } from '../../employee-details';
import { readSpreadsheet } from '../../spreadsheet';
import { peopleIn, type ImportedPerson } from '../../staff-import';
import { generatePassword } from './People';
import { rupees } from './parts';

/** One login to make. Rows from a spreadsheet carry its details and can be left out (`include`). */
interface Row { name: string; local: string; password: string; include: boolean; existing?: boolean; from?: ImportedPerson }
/** A login that was made, with its starting password, or null when it was made without one. */
type Made = BulkLoginResult & { password: string | null };

/** The branch a sheet called "Koramangala staff" belongs to: one whose name it contains, or that contains it. */
function branchFor(sheet: string, sites: Site[]): string {
  const s = sheet.toLowerCase().trim();
  const hit = sites.find((b) => s.includes(b.name.toLowerCase().trim()) || b.name.toLowerCase().includes(s));
  return hit ? String(hit.id) : '';
}

const namesIn = (text: string) => [...new Set(text.split(/[\n,;]+/).map((n) => n.replace(/\s+/g, ' ').trim()).filter(Boolean))];

/** Why an address can't be used, or null when it is fine. */
function problem(row: Row, rows: Row[], taken: ReadonlySet<string>, takenUsernames: ReadonlySet<string>, domain: string): string | null {
  if (!row.local) return 'Enter an address';
  if (row.local.length > MAX_LOCAL_PART || !LOCAL_PART_RE.test(row.local)) return 'Use letters, digits and dots only';
  if (RESERVED_LOCAL_PARTS.has(row.local)) return 'This address is reserved';
  if (taken.has(`${row.local}@${domain}`) || takenUsernames.has(row.local)) return 'Already used by someone else';
  if (rows.filter((r) => r.include && r.local === row.local).length > 1) return 'Listed twice';
  return null;
}

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/**
 * Creates logins for several employees at once. Each gets a username (also their address on the studio's domain) and
 * a starting password made here in the browser; the passwords are shown once on the last step and are not kept
 * anywhere readable.
 */
export default function AddEmployeesDialog({ takenEmails, takenUsernames: takenNames, existingNames, onClose, onCreated }: {
  takenEmails: string[]; takenUsernames: string[]; existingNames: string[]; onClose: () => void; onCreated: (count: number) => void;
}) {
  const { data: mail, error: mailError } = useSWR<MailInfo, Error>('/api/admin/mail');
  const { data: siteData } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const sites = siteData?.sites ?? [];
  const taken = useMemo(() => new Set(takenEmails.map((e) => e.toLowerCase())), [takenEmails]);
  const takenUsernames = useMemo(() => new Set(takenNames), [takenNames]);
  const [names, setNames] = useState('');
  const [siteId, setSiteId] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  /** For an imported file: each sheet's home branch (site id, '' for none). */
  const [sheetSites, setSheetSites] = useState<Record<string, string>>({});
  /** Whether each person gets a starting password now. Imports start without: the owner sets each later in People & access. */
  const [withPasswords, setWithPasswords] = useState(true);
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
    setRows(toRows(list.map((name) => ({ name }))));
    setWithPasswords(true);
    setError(null);
  };

  /** Usernames for new people, stepping past ones already taken. People whose name is already on the team start unticked. */
  const toRows = (people: { name: string; from?: ImportedPerson }[]): Row[] => {
    const used = new Set([...[...taken].filter((e) => e.endsWith(`@${domain}`)).map((e) => e.slice(0, -domain.length - 1)), ...takenUsernames]);
    const onTeam = new Set(existingNames.map((n) => n.trim().toLowerCase()));
    return people.map(({ name, from }) => {
      const local = freeLocalPart(localPartFor(name), used);
      used.add(local);
      const existing = onTeam.has(name.trim().toLowerCase());
      return { name, local, password: generatePassword(), include: !existing, existing, from };
    });
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const people = peopleIn(await readSpreadsheet(file));
      if (!people.length) { setError('No one found in that file. Put the names in a column headed “Name”.'); return; }
      setSheetSites(Object.fromEntries([...new Set(people.map((p) => p.sheet))].map((sheet) => [sheet, branchFor(sheet, sites)])));
      setRows(toRows(people.map((from) => ({ name: from.name, from }))));
      setWithPasswords(false);
    } catch (err) { setError(err instanceof Error ? err.message : 'That file could not be read.'); }
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!rows || running.current) return;
    const chosen = rows.filter((r) => r.include);
    if (!chosen.length) { setError('Tick at least one person to add.'); return; }
    if (chosen.some((r) => problem(r, rows, taken, takenUsernames, domain))) { setError('Fix the usernames marked below first.'); return; }
    running.current = true; setBusy(true); setError(null);
    const year = new Date().getFullYear();
    const people = chosen.map((r): BulkLoginInput => {
      const f = r.from;
      const password = withPasswords ? r.password : null;
      if (!f) return { name: r.name, local: r.local, password };
      return {
        name: r.name, local: r.local, password, siteId: sheetSites[f.sheet] ? Number(sheetSites[f.sheet]) : null,
        jobTitle: f.jobTitle, salaryPaise: f.salaryPaise, phone: PHONE_RE.test(f.phone) ? f.phone : '', gender: f.gender, birthYear: f.age ? year - f.age : null,
      };
    });
    // The server makes at most MAX_BULK_LOGINS at once, each batch all or none.
    const done: Made[] = [];
    try {
      for (let i = 0; i < people.length; i += MAX_BULK_LOGINS) {
        const batch = people.slice(i, i + MAX_BULK_LOGINS);
        const { users } = await api<{ users: BulkLoginResult[] }>('/api/admin/users/bulk', { method: 'POST', body: JSON.stringify({ people: batch, siteId: siteId ? Number(siteId) : null }) });
        done.push(...users.map((u, j) => ({ ...u, password: batch[j].password ?? null })));
      }
    } catch (err) {
      setError(done.length ? `${(err as ApiError).message} The ${done.length} logins listed were made; add the rest again.` : (err as ApiError).message);
    } finally { running.current = false; setBusy(false); }
    if (done.length) { setMade(done); onCreated(done.length); }
  };

  const line = (u: Made) => `${u.name}\n${u.username ? `Username: ${u.username}` : `Sign in with: ${u.email}`}${u.password ? `\nPassword: ${u.password}` : ''}`;
  const doCopy = async (key: string, text: string) => {
    const ok = await copy(text);
    setCopied(ok ? key : null);
    setError(ok ? null : 'Copying is not available in this browser. Select the list and copy it by hand.');
  };

  const close = <button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button>;

  if (made) {
    const unforwarded = made.filter((u) => u.mailbox !== 'forwarding');
    const passwords = made.some((u) => u.password);
    return <Dialog label="New logins" onClose={onClose} dismissible={!passwords}>
      <div className="dialog-form db-dialog-wide">
        <div className="section-heading"><h2>{made.length === 1 ? '1 person added' : `${made.length} people added`}</h2></div>
        {passwords ? <p className="notice" role="status">Save these now. The passwords are shown only this once; after you close this list, you can only reset them.</p>
          : <p className="notice" role="status">They have no password yet, so nobody can sign in as them. When someone needs to sign in, set their password in People &amp; access.</p>}
        <ul className="db-credentials" aria-label="New usernames and starting passwords">{made.map((u) => <li key={u.id}>
          <div><b>{u.name}</b><button type="button" className="link" onClick={() => void doCopy(String(u.id), line(u))} aria-label={`Copy ${u.name}’s login`}>{copied === String(u.id) ? 'Copied' : 'Copy'}</button></div>
          <dl>{u.username ? <><dt>Username</dt><dd>{u.username}</dd></> : <><dt>Sign in with</dt><dd>{u.email}</dd></>}{u.password && <><dt>Password</dt><dd><code>{u.password}</code></dd></>}</dl>
        </li>)}</ul>
        <p className="muted small">{passwords ? 'Give each person their username and password in person. They sign in to the app with them and can change the password in Profile.' : 'Their usernames are kept on their profiles.'}
          {unforwarded.length === 0 && mail?.forwardTo && <> Mail sent to these addresses is forwarded to {mail.forwardTo}.</>}</p>
        {unforwarded.length > 0 && <p className="error" role="alert">
          The logins work, but mail forwarding was not turned on for {unforwarded.length === made.length ? 'these addresses' : unforwarded.map((u) => u.email).join(', ')}. {unforwarded[0].mailError} You can turn it on later from each employee’s profile.
        </p>}
        {error && <p className="error" role="alert">{error}</p>}
        {passwords && <button type="button" className="btn secondary" onClick={() => void doCopy('all', made.map(line).join('\n\n'))}>{copied === 'all' ? 'Copied the whole list' : 'Copy the whole list'}</button>}
        <button type="button" className="btn primary" onClick={onClose}>{passwords ? 'I’ve saved them' : 'Done'}</button>
      </div>
    </Dialog>;
  }

  if (rows) return <Dialog label="Check the usernames" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form db-dialog-wide" onSubmit={create}>
      <div className="section-heading"><h2>Check the usernames</h2>{close}</div>
      <p className="muted small">Each person signs in with this username; it is also their email address at @{domain}. Change any you like before creating the logins.</p>
      {Object.keys(sheetSites).length > 0 && <div className="db-import-sheets">
        {Object.entries(sheetSites).map(([sheet, site]) => <label key={sheet}>Home branch for “{sheet}”
          <select value={site} disabled={busy} onChange={(e) => setSheetSites({ ...sheetSites, [sheet]: e.target.value })}>
            <option value="">Not set</option>{sites.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          {!site && <span className="small">No branch matches this sheet. Pick one, or add it in Branches first and import again.</span>}
        </label>)}
      </div>}
      <ul className="db-bulk-rows">{rows.map((r, i) => {
        const issue = r.include ? problem(r, rows, taken, takenUsernames, domain) : null;
        const meta = r.from && [r.from.jobTitle, r.from.salaryPaise !== null && `${rupees(r.from.salaryPaise)} a month`].filter(Boolean).join(' · ');
        return <li key={`${r.name}-${i}`} className={r.include ? undefined : 'db-bulk-off'}>
          {r.from && <label className="check db-bulk-include"><input type="checkbox" checked={r.include} disabled={busy}
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)))} />
            <span className="sr-only">Add {r.name}</span></label>}
          <label><span>{r.name}{meta && <span className="muted small"> · {meta}</span>}{r.existing && <span className="small db-field-error"> · Already on the team?</span>}</span>
            <span className="db-address"><input autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={MAX_LOCAL_PART} value={r.local} disabled={busy} aria-invalid={!!issue}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, local: e.target.value.trim().toLowerCase() } : x)))} /><span className="muted">@{domain}</span></span>
            {issue && <span className="small db-field-error">{issue}</span>}
          </label>
        </li>;
      })}</ul>
      {error && <p className="error" role="alert">{error}</p>}
      <label className="check"><input type="checkbox" checked={withPasswords} disabled={busy} onChange={(e) => setWithPasswords(e.target.checked)} />
        Give each person a starting password now</label>
      {!withPasswords && <p className="muted small">Without a password nobody can sign in as them. Set each person’s password in People &amp; access when they need to sign in.</p>}
      {(() => {
        const n = rows.filter((r) => r.include).length;
        return <button className="btn primary" disabled={busy || !n}>{busy ? 'Adding…' : n === 1 ? 'Add 1 person' : `Add ${n} people`}</button>;
      })()}
      <button type="button" className="btn secondary" disabled={busy} onClick={() => { setRows(null); setSheetSites({}); setError(null); }}>Back</button>
    </form>
  </Dialog>;

  return <Dialog label="Add several employees" onClose={onClose}>
    <form className="dialog-form db-dialog-wide" onSubmit={review}>
      <div className="section-heading"><h2>Add several employees</h2>{close}</div>
      {mailError ? <p className="error" role="alert">{mailError.message}</p>
        : !mail ? <p className="muted" role="status">Loading…</p>
        : !mail.domain ? <p className="muted">This app has no company email domain set up, so add people one at a time with their own email.</p>
        : <>
          <p className="muted small">Each person gets a username, a matching address at @{mail.domain} and a starting password.
            {mail.forwarding ? ` Mail sent to their address is forwarded to ${mail.forwardTo}.` : ' Mail forwarding is not connected yet, so the addresses work for signing in only.'}</p>
          <label className="db-import-file">Import a spreadsheet
            <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ''; }} />
            <span className="small">An Excel (.xlsx) or CSV file with a “Name” column, and any of Salary, Role (or Profile), Phone, Gender and Age. Each sheet’s name is matched to a branch. Salaries are set for this month.</span>
          </label>
          <p className="db-or muted small">or type the names</p>
          <label>Names, one per line<textarea rows={7} value={names} placeholder={'Asha Verma\nRavi Kumar'} onChange={(e) => setNames(e.target.value)} />
            <span className="small">{list.length ? `${list.length} ${list.length === 1 ? 'person' : 'people'}` : `Up to ${MAX_BULK_LOGINS} at a time`}</span></label>
          <label>Home branch for all of them<select value={siteId} onChange={(e) => setSiteId(e.target.value)}><option value="">Not set</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary">Next: check addresses</button>
        </>}
    </form>
  </Dialog>;
}
