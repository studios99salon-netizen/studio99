'use client';

import { useRef, useState, type FormEvent } from 'react';
import { api, type Site } from '../../api';
import Dialog from '../../components/Dialog';

export default function EmployeeInvite({ sites, onClose }: { sites: Site[]; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [branch, setBranch] = useState('');
  const [invite, setInvite] = useState<{ email: string; code: string; expiresAt: number } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  const change = async (revoke: boolean) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (revoke) {
        await api(`/api/admin/employee-invites?email=${encodeURIComponent(email)}`, { method: 'DELETE' });
        setInvite(null);
        setNotice('Invite revoked.');
      } else {
        const code = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
        const { expiresAt } = await api<{ expiresAt: number }>('/api/admin/employee-invites', {
          method: 'PUT', body: JSON.stringify({ email, code, siteId: branch ? Number(branch) : null }),
        });
        setInvite({ email, code, expiresAt });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return <Dialog label="Invite employee" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={(e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      void change((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'revoke');
    }}>
      <h2>Invite employee</h2>
      <p className="muted small">Share the one-time code so the employee can create their profile. A new code replaces any previous invite for that email.</p>
      <label>Employee email<input autoFocus type="email" autoComplete="off" required maxLength={254} value={email} disabled={busy} onChange={(e) => setEmail(e.target.value)} /></label>
      <label>Branch<select value={branch} disabled={busy} onChange={(e) => setBranch(e.target.value)}>
        <option value="">Set later</option>{sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
      </select></label>
      {invite && invite.email === email && <div className="form-stack">
        <label>Invite code<input readOnly value={invite.code} onFocus={(e) => e.target.select()} /></label>
        <p className="muted small">Expires {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(invite.expiresAt)}. The employee enters this code on the sign-in screen.</p>
      </div>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Working…' : 'Generate invite code'}</button>
      <button className="btn secondary" value="revoke" disabled={busy}>Revoke invite for this email</button>
      <button className="link" type="button" disabled={busy} onClick={onClose}>Done</button>
    </form>
  </Dialog>;
}
