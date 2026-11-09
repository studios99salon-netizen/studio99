'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { accessOf } from '../api';
import { useAuth } from '../auth';
import ScreenSkeleton from './ScreenSkeleton';

/** `team`: admins and branch managers. `admin`: admins only. The server enforces the same rules. */
export default function RequireUser({ admin = false, team = false, children }: { admin?: boolean; team?: boolean; children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const access = accessOf(user);
  const allowed = !!user && (admin ? access === 'admin' : team ? access !== 'staff' : true);
  useEffect(() => {
    if (loading) return;
    if (!user) router.replace('/login/');
    else if (!allowed) router.replace(team || access === 'staff' ? '/' : '/admin/');
  }, [user, loading, allowed, access, team, router]);
  if (loading || !allowed) return <ScreenSkeleton />;
  return children;
}
