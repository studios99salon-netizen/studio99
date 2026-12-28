'use client';

import { useRef, useState } from 'react';
import { api } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';

/**
 * Takes away someone's access when they leave, or gives it back. Removing it signs them out on every device and deletes
 * their code (worker/admin.ts); their records stay. Coming back, an employee gets a new code here. Admins use their password.
 */
export default function PersonAccess({ person, onClose, onDone, onChanged }: {
  person: { id: number; name: string; active: boolean; admin: boolean };
  onClose: () => void; onDone: (message: string) => void;
  /** Access changed while the dialog stays open to show the new code. */
  onChanged?: () => void;
}) {
  // Kept from when the dialog opened: the list behind it refreshes as soon as access changes.
  const [{ name, active, admin, id }] = useState(person);
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const title = active ? 'Remove access' : 'Restore access';
  const restored = `${name} can sign in again.`;

  const confirm = async () => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      await api(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify({ active: !active }) });
      if (active) return onDone(`${name} is signed out and can no longer sign in. Their attendance and pay are kept.`);
      if (admin) return onDone(restored);
      const made = await api<{ code: string }>('/api/admin/codes', { method: 'POST', body: JSON.stringify({ userId: id }) }).catch(() => null);
      if (!made) return onDone(`${name}’s access is restored, but no code was made. Make one in Login codes.`);
      setCode(made.code);
      onChanged?.();
    } catch (err) { setError((err as Error).message); }
    finally { pending.current = false; setBusy(false); }
  };
  const close = () => (code ? onDone(restored) : onClose());

  return <Dialog label={`${title}: ${name}`} onClose={close} dismissible={!busy}><div className="dialog-form">
    <div className="section-heading"><h2>{code ? 'New code ready' : `${title}?`}</h2><button type="button" className="icon-button" disabled={busy} onClick={close} aria-label="Close"><Icon name="close" /></button></div>
    {code ? <>
      <p className="code-digits large">{code}</p>
      <p className="muted">Give this to {name} only. It works once, on one phone.</p>
      <button type="button" className="text-button" onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy code'}</button>
      <button type="button" className="btn primary" onClick={close}>Done</button>
    </> : <>
      <p className="muted">{active
        ? `${name} will be signed out on every device, and their ${admin ? 'password' : 'code'} will stop working. Their attendance and pay stay, and you can restore access in People.`
        : admin ? `${name} will be able to sign in again with their password.`
        : `${name} will get a new code to sign in with. Their old attendance and pay are still here.`}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className={`btn ${active ? 'danger' : 'primary'}`} disabled={busy} onClick={() => void confirm()}>{busy ? 'Saving…' : title}</button>
    </>}
  </div></Dialog>;
}
