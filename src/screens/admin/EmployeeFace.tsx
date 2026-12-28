'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, photoUrl, type AdminUser } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';

export type FacePerson = Pick<AdminUser, 'id' | 'name' | 'faceEnrolled' | 'facePhoto'>;

/** The photo from the employee's own face scan, so an admin can confirm the right person enrolled. */
function ScanPhoto({ person }: { person: FacePerson }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!person.facePhoto) return;
    const controller = new AbortController();
    let url: string | undefined;
    photoUrl(`/api/admin/users/${person.id}/face/photo`, controller.signal).then((next) => {
      if (controller.signal.aborted) return URL.revokeObjectURL(next);
      url = next;
      setSrc(next);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [person.id, person.facePhoto]);
  if (!person.facePhoto || failed) return <p className="muted small">No scan photo is available.</p>;
  return <div className="face-scan-photo">{src ? <img src={src} alt={`Face scan of ${person.name}`} width={120} height={160} decoding="async" /> : <span className="skeleton" role="status" aria-label="Loading face scan photo" />}</div>;
}

export default function EmployeeFace({ person, basic = false, onClose, onSaved }: {
  person: FacePerson;
  /** Basic mode: the employee scanned their own face; the admin can only view or reset it. */
  basic?: boolean;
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
    if (basic && !remove) return setRemove(true);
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
      setError(err instanceof Error ? err.message : basic ? 'Could not reset the face scan.' : 'Could not update the face reference.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  if (basic) {
    return <Dialog label="Face scan" onClose={onClose} dismissible={!busy}>
      <form className="dialog-form" onSubmit={submit}>
        <div className="section-heading"><h2>Face scan</h2><button className="icon-button" type="button" disabled={busy} onClick={onClose} aria-label="Close face scan"><Icon name="close" /></button></div>
        <p>{person.name}</p>
        <ScanPhoto person={person} />
        <p className="muted small">{person.name} scanned their own face in the app. Every clock-in must match this scan, with a blink to show it is not a picture.</p>
        {remove && <p className="muted">Reset this face scan? {person.name} will scan their face again before they can clock in or out.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className={remove ? 'btn primary' : 'btn secondary'} disabled={busy}>{busy ? 'Resetting…' : remove ? 'Reset face scan' : 'Reset face scan…'}</button>
        {remove && <button type="button" className="link" disabled={busy} onClick={() => { setError(''); setRemove(false); }}>Keep this face scan</button>}
      </form>
    </Dialog>;
  }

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
