'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { accessOf } from '../api';
import { useAuth } from '../auth';
import { goTo, landingFor } from '../landing';
import RequireUser from './RequireUser';
import Layout, { OwnerLayout } from './Layout';
import SessionLoading from './SessionLoading';

function Surface({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const pathname = usePathname().replace(/\/$/, '');
  const router = useRouter();
  const owner = accessOf(user) === 'admin';
  const ownerPage = pathname === '/admin' || pathname.startsWith('/admin/')
    || pathname === '/settings' || pathname === '/settings/devices';
  const redirect = owner && !ownerPage && user ? landingFor(user) : null;
  useEffect(() => {
    if (redirect) goTo(redirect, router.replace);
  }, [redirect, router]);
  if (redirect) return <SessionLoading />;
  if (owner) return <OwnerLayout>{children}</OwnerLayout>;
  return <Layout>{children}</Layout>;
}

export default function Workspace({ children }: { children: ReactNode }) {
  return <RequireUser><Surface>{children}</Surface></RequireUser>;
}
