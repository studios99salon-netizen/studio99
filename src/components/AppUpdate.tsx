'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, API_BASE } from '../api';
import { hasUpdater as supported, START_UPDATE_EVENT, updater } from '../device';
import Wordmark from './Wordmark';

type Release = { build: number; version?: string; notes?: string[]; minBuild?: number; apk?: { file: string; sha256: string; size: number } };
type Phase = { step: 'idle' } | { step: 'downloading'; percent: number } | { step: 'installing' } | { step: 'error'; message: string };

/** Checks for a newer Android release whenever the app opens or comes back. The browser downloads it and Android installs it;
 * up to 1.44 the app did both itself. */
export default function AppUpdate() {
  const [installed, setInstalled] = useState<number | null>(null);
  const [release, setRelease] = useState<Release | null>(null);
  const [byBrowser, setByBrowser] = useState(false);
  const [skipped, setSkipped] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });

  const check = useCallback(async () => {
    try {
      const [info, latest] = await Promise.all([updater.info(), api<Release>('/api/app/android')]);
      setInstalled(info.build);
      setByBrowser(info.canInstall === undefined);
      setRelease(latest);
    } catch { /* offline: try again next time */ }
  }, []);

  useEffect(() => {
    if (!supported()) return;
    void check();
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [check]);

  const running = useRef(false);
  const update = useCallback(async () => {
    if (!release?.apk || running.current) return;
    running.current = true;
    const url = `${API_BASE || window.location.origin}/api/app/android/${release.apk.file}`;
    if (byBrowser) {
      try { await updater.openDownload({ url }); setPhase({ step: 'idle' }); }
      catch (e) { setPhase({ step: 'error', message: (e as Error).message || 'Could not open the download. Please try again.' }); }
      finally { running.current = false; }
      return;
    }
    const listener = await updater.addListener('progress', ({ percent }) => setPhase({ step: 'downloading', percent }));
    try {
      setPhase({ step: 'downloading', percent: 0 });
      await updater.download({ url, sha256: release.apk.sha256 });
      setPhase({ step: 'installing' });
      await updater.install();
      // Android's installer is now on screen; if they cancel it, the prompt is still here to try again.
      setPhase({ step: 'idle' });
    } catch (e) {
      const message = (e as Error).message === 'permission'
        ? 'Turn on “Allow from this source” for Studio99, then tap Update again.'
        : (e as Error).message || 'Could not update. Please try again.';
      setPhase({ step: 'error', message });
    } finally {
      running.current = false;
      void listener.remove();
    }
  }, [release, byBrowser]);

  // Profile → App version can start the update, which also brings the banner back after "Later".
  useEffect(() => {
    const start = () => { setSkipped(null); void update(); };
    window.addEventListener(START_UPDATE_EVENT, start);
    return () => window.removeEventListener(START_UPDATE_EVENT, start);
  }, [update]);

  if (installed === null || !release?.apk || release.build <= installed) return null;
  const required = installed < (release.minBuild ?? 0);
  if (!required && skipped === release.build) return null;

  const busy = phase.step === 'downloading' || phase.step === 'installing';
  const label = phase.step === 'downloading' ? (phase.percent >= 0 ? `Downloading ${phase.percent}%` : 'Downloading…')
    : phase.step === 'installing' ? 'Opening installer…' : 'Update now';

  if (required) {
    return <div className="login-screen app-update-required"><div className="login app-closed" role="alert">
      <Wordmark />
      <h1>Update needed</h1>
      <p className="login-intro">Version {release.version} is required to keep using Studio99.</p>
      {!!release.notes?.length && <ul className="app-update-notes">{release.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <div className="app-closed-actions">
        <button className="btn primary big" disabled={busy} onClick={() => void update()}>{label}</button>
        {phase.step === 'error' && <p className="app-update-error" role="status">{phase.message}</p>}
      </div>
    </div></div>;
  }

  // A quiet card above the dock: what is new in one line, one pill to update, "Later" until the app next opens.
  const note = release.notes?.[0];
  return <aside className="update-card" role="status" aria-label="App update">
    <div className="update-card-text">
      <strong>Update ready</strong> <span className="muted">· Version {release.version}</span>
      {phase.step === 'error' ? <p className="update-card-error">{phase.message}</p> : note && <p className="muted">{note}</p>}
    </div>
    {busy
      ? <div className="update-card-progress" aria-live="polite">
          <span className="update-card-track"><span style={{ transform: `scaleX(${phase.step === 'downloading' && phase.percent >= 0 ? phase.percent / 100 : 1})` }} /></span>
          <span className="muted small">{label}</span>
        </div>
      : <div className="update-card-actions">
          <button className="text-button" onClick={() => setSkipped(release.build)}>Later</button>
          <button className="btn primary compact" onClick={() => void update()}>{phase.step === 'error' ? 'Try again' : 'Update'}</button>
        </div>}
  </aside>;
}
