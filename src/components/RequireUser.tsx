'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { accessOf } from '../api';
import { useAuth } from '../auth';
import ScreenSkeleton from './ScreenSkeleton';
import Onboarding, { useOnboardingGate } from './Onboarding';

/** `team`: admins and branch managers. `admin`: admins only. The server enforces the same rules. */
export default function RequireUser({ admin = false, team = false, children }: { admin?: boolean; team?: boolean; children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const access = accessOf(user);
  const allowed = !!user && (admin ? access === 'admin' : team ? access !== 'staff' : true);
  const onboarding = useOnboardingGate(user);
  useEffect(() => {
    if (loading) return;
    if (!user) router.replace('/login/');
    else if (!allowed) router.replace(team || access === 'staff' ? '/' : '/admin/');
  }, [user, loading, allowed, access, team, router]);
  if (loading || !allowed) return <ScreenSkeleton />;
  // Terms, privacy choices and (for the owner) the privacy contact come before anything else.
  if (onboarding.active) return <Onboarding surface="app" onDone={onboarding.done} />;
  return children;
}
