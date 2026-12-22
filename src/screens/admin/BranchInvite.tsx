'use client';

import { useState } from 'react';
import { api, type Site } from '../../api';
import Dialog from '../../components/Dialog';

export default function BranchInvite({ sites }: { sites: Site[] }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { setOpen(false); setCode(''); setError(''); };
  return <>
    <button type="button" className="text-button" onClick={() => setOpen(true)}>Invite employee</button>
    {open && <Dialog label="Invite employee" onClose={close} dismissible={!busy}>
      <form className="dialog-form" onSubmit={async event => {
        event.preventDefault();
        if (busy || code) return;
        const siteId = Number(new FormData(event.currentTarget).get('site'));
        setBusy(true);
        setError('');
        try {
          const result = await api<{ code: string }>('/api/signup/invite', { method: 'POST', body: JSON.stringify({ siteId }) });
          setCode(result.code);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}>
        <h2>Invite employee</h2>
        {sites.length ? <label>Branch<select name="site" required disabled={busy || !!code}>
          {sites.length > 1 && <option value="">Choose branch</option>}
          {sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
        </select></label> : <p>Add a work location in Branches first.</p>}
        {code && <label>Branch code<input readOnly value={code.match(/.{4}/g)?.join(' ')} onFocus={event => event.target.select()} /></label>}
        <p className="muted">Give this code to one employee. It works once for 24 hours. They can choose Create account in the app and enter the code.</p>
        {error && <p className="error" role="alert">{error}</p>}
        {!code && !!sites.length && <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create branch code'}</button>}
        <button className="btn secondary" disabled={busy} type="button" onClick={close}>{code ? 'Done' : 'Cancel'}</button>
      </form>
    </Dialog>}
  </>;
}
