'use client';

import { useRef, useState, type FormEvent } from 'react';
import { api, type AdminUser } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';

export default function EmployeeFace({ person, onClose, onSaved }: {
  person: AdminUser;
  onClose: () => void;
  onSaved: (enrolled: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData();
    const photo = input.current?.files?.[0];
    if (!remove) {
      if (!photo || photo.size > 2 * 1024 * 1024) return setError('Choose a JPEG under 2 MB.');
      form.set('photo', photo);
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await api(`/api/admin/users/${person.id}/face`, remove ? { method: 'DELETE' } : { method: 'PUT', body: form });
      onSaved(!remove);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the face reference.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return <Dialog label="Face verification" onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={submit}>
      <div className="section-heading"><h2>Face verification</h2><button className="icon-button" type="button" disabled={busy} onClick={onClose} aria-label="Close face verification"><Icon name="close" /></button></div>
      <p>{person.name}</p>
      {remove ? <p className="muted">Remove this face reference? {person.name} will need a new reference before clocking in or out.</p>
        : <label>Verified reference photo
          <input ref={input} type="file" accept="image/jpeg,.jpg,.jpeg" required />
          <span className="small">Confirm this person’s identity in person. Use a clear, front-facing JPEG under 2 MB with only their face in view.</span>
        </label>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : remove ? 'Remove face reference' : 'Save face reference'}</button>
      {person.faceEnrolled && <button type="button" className={remove ? 'link' : 'link danger'} disabled={busy} onClick={() => { setError(''); setRemove(!remove); }}>
        {remove ? 'Keep face reference' : 'Remove existing reference'}
      </button>}
    </form>
  </Dialog>;
}
