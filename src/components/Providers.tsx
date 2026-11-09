'use client';

import { LazyMotion, MotionConfig } from 'motion/react';
import { SWRConfig } from 'swr';
import type { ReactNode } from 'react';
import { ApiError, api } from '../api';
import { AuthProvider, useAuth } from '../auth';
import ServiceWorker from './ServiceWorker';

const loadMotionFeatures = () => import('./motion-features').then((module) => module.default);

function AccountCache({ children }: { children: ReactNode }) {
  const { user } = useAuth();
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
  return <MotionConfig reducedMotion="user" transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}>
    <LazyMotion features={loadMotionFeatures} strict>
      <AuthProvider><AccountCache>{children}</AccountCache></AuthProvider>
      <ServiceWorker />
    </LazyMotion>
  </MotionConfig>;
}
