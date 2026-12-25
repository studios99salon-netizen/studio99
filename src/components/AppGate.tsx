'use client';

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter, useSelectedLayoutSegment } from 'next/navigation';
import { api, APP_STATUS_EVENT, type AppStatus } from '../api';
import { useAuth } from '../auth';
import { useBlueScreen } from '../blue-screen';
import { iosMode, isIphoneSite, isPhoneApp, isSandboxSite, isWrongDevice } from '../phone-app';
import Wordmark from './Wordmark';
import { androidBack } from '../back';
import AppUpdate from './AppUpdate';
import Icon from './Icon';

/**
 * While true, every page opened in a browser shows only the illustrated curtain with its countdown, signed in or not.
 * The Android app, the iPhone Home Screen app and the public landing page are not affected, and an iPhone's browser
 * shows how to install the app at /login/, as iphone.salon99.studio does everywhere. The date is in screens/Curtain.tsx.
 */
const UNDER_MAINTENANCE: boolean = true;
const Curtain = dynamic(() => import('../screens/Curtain'));
const InstallGuide = dynamic(() => import('../screens/InstallGuide'));

const CHECK_EVERY_MS = 30_000;
const STATUS_KEY = 'studio99.app-status';
const DISMISSED_KEY = 'studio99.banner-dismissed';

function readStored(): AppStatus | null {
  try { return JSON.parse(localStorage.getItem(STATUS_KEY) ?? 'null') as AppStatus | null; } catch { return null; }
}

/** The owner's switch for the app: asks the server on start, every half minute, on focus and whenever a request is held. */
function useAppStatus() {
  const [status, setStatus] = useState<AppStatus | null>(null);
  const check = useCallback(() => {
    api<AppStatus>('/api/app/status').then((next) => {
      setStatus(next);
      try { localStorage.setItem(STATUS_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
    }).catch(() => { /* offline: keep what we last knew */ });
  }, []);
  useEffect(() => {
    // Last known state first, so a closed app stays closed when reopened offline.
    setStatus(readStored());
    check();
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(APP_STATUS_EVENT, check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(APP_STATUS_EVENT, check);
    };
  }, [check]);
  return { status, check };
}

function ClosedScreen({ status, onRetry, onAdmin }: { status: AppStatus; onRetry: () => void; onAdmin: () => void }) {
  const { user, logout } = useAuth();
  const maintenance = status.mode === 'maintenance';
  return <div className="login-screen"><div className="login app-closed" role="alert">
    <Wordmark />
    <h1>{maintenance ? 'Back soon' : 'Access paused'}</h1>
    <p className="login-intro">{status.message}</p>
    <div className="app-closed-actions">
      <button className="btn primary big" onClick={onRetry}>Try again</button>
      {user ? <button className="link" onClick={() => void logout()}>Sign out</button> : <button className="link" onClick={onAdmin}>Admin sign in</button>}
    </div>
  </div></div>;
}

function Banner({ text }: { text: string }) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => { try { setDismissed(localStorage.getItem(DISMISSED_KEY)); } catch { /* storage unavailable */ } }, []);
  if (!text || dismissed === text) return null;
  return <div className="app-banner" role="status">
    <span>{text}</span>
    <button className="icon-button" aria-label="Dismiss" onClick={() => {
      setDismissed(text);
      try { localStorage.setItem(DISMISSED_KEY, text); } catch { /* storage unavailable */ }
    }}><Icon name="close" /></button>
  </div>;
}

/** The public landing page is not part of the app: it stays up when the app is paused and shows no app banners. */
export default function AppGate({ children }: { children: ReactNode }) {
  // The route, not the address: the Worker serves this page at / on salon99.studio.
  const segment = useSelectedLayoutSegment();
  const landing = segment === 'welcome';
  // The APK carries its own copy of the site, built with NEXT_PUBLIC_BUNDLED. Older versions load the live pages, which
  // are built ahead of time for browsers, so those apps are recognised once the page runs.
  const native = useSyncExternalStore(noChanges, isPhoneApp, () => !!process.env.NEXT_PUBLIC_BUNDLED);
  const iosBrowser = useSyncExternalStore(noChanges, () => iosMode() === 'browser', () => false);
  const iphoneSite = useSyncExternalStore(noChanges, isIphoneSite, () => false);
  const signInPage = usePathname().replace(/\/$/, '') === '/login';
  const [ownerSignIn, setOwnerSignIn] = useState(false);
  const { user } = useAuth();
  // An iPhone keeps the Home Screen app's sign-in apart from Safari's, and a code works once. An employee who used their
  // code in Safari would find the app signed out and the code spent, so they install first. On the main address, someone
  // still signed in to the website in this browser goes on to their own page.
  const sandbox = useSyncExternalStore(noChanges, isSandboxSite, () => false) && segment === 'preview';
  const wrongDevice = useSyncExternalStore(noChanges, isWrongDevice, () => false);
  const install = wrongDevice || !native && !sandbox && (iphoneSite || (iosBrowser && signInPage && !ownerSignIn && (UNDER_MAINTENANCE || !user)));
  useBlueScreen(install);
  if (landing) return children;
  if (install) return <InstallGuide onOwner={iphoneSite || UNDER_MAINTENANCE ? undefined : () => setOwnerSignIn(true)} />;
  if (sandbox) return <Gate>
    <div className="app-banner"><span>Sandbox. Nothing here is saved.</span><a href="/">Exit</a></div>
    {children}
  </Gate>;
  return UNDER_MAINTENANCE && !native ? <Curtain /> : <Gate>{children}</Gate>;
}

const noChanges = () => () => {};

function Gate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { status, check } = useAppStatus();
  const router = useRouter();
  const pathname = usePathname().replace(/\/$/, '');
  useEffect(() => {
    const back = (event: Event) => androidBack(event, router);
    window.addEventListener('studio99:back', back);
    return () => window.removeEventListener('studio99:back', back);
  }, [router]);
  const [adminSignIn, setAdminSignIn] = useState(false);
  const closed = status && status.mode !== 'open';
  const owner = user?.role === 'admin';
  // "Admin sign in" opens the sign-in page so the owner can get in; anyone else who tries is told the app is closed.
  const signingIn = adminSignIn && !user && pathname === '/login';
  if (closed && !owner && !signingIn) {
    return <ClosedScreen status={status} onRetry={check} onAdmin={() => { setAdminSignIn(true); router.push('/login'); }} />;
  }
  return <>
    {closed && owner && <div className="app-banner warn" role="status">
      <span>{status.mode === 'maintenance' ? 'Under maintenance' : 'Access is off'} for everyone except admins.</span>
      <Link href="/admin/app">Change</Link>
    </div>}
    {!closed && status?.banner && <Banner text={status.banner} />}
    <AppUpdate />
    {children}
  </>;
}
