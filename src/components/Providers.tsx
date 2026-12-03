'use client';

import { LazyMotion, MotionConfig } from 'motion/react';
import { SWRConfig } from 'swr';
import { useEffect, type ReactNode } from 'react';
import { useKeyboard } from '../adaptive/useKeyboard';
import { ApiError, api } from '../api';
import { AuthProvider, useAuth } from '../auth';
import { reportDevice } from '../device';
import AppGate from './AppGate';
import ServiceWorker from './ServiceWorker';
import VersionCheck from './VersionCheck';

const loadMotionFeatures = () => import('./motion-features').then((module) => module.default);

/** Keeps this device's entry in Profile → Devices current: on open and whenever the app comes back. */
function useDeviceReport(userId: number | undefined) {
  useEffect(() => {
    if (userId === undefined) return;
    void reportDevice();
    const onVisible = () => { if (document.visibilityState === 'visible') void reportDevice(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId]);
}

function AccountCache({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  useDeviceReport(user?.id);
  // A fresh cache per account prevents one person's records carrying into another session.
  return <SWRConfig key={user?.id ?? 'guest'} value={{
    provider: () => new Map(),
    fetcher: api,
    dedupingInterval: 10_000,
    keepPreviousData: true,
    // Retry only what can recover (offline, 5xx); a 4xx answer won't change by asking again.
    onErrorRetry: (error, _key, _config, revalidate, { retryCount }) => {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) return;
      if (retryCount >= 3) return;
      window.setTimeout(() => void revalidate({ retryCount }), 1000 * 2 ** retryCount);
    },
  }}>{children}</SWRConfig>;
}

export default function Providers({ children }: { children: ReactNode }) {
  useKeyboard();
  return <MotionConfig reducedMotion="user" transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}>
    <LazyMotion features={loadMotionFeatures} strict>
      <AuthProvider><AppGate><AccountCache>{children}</AccountCache></AppGate></AuthProvider>
      <ServiceWorker />
      <VersionCheck />
    </LazyMotion>
  </MotionConfig>;
}
