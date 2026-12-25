'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { accessOf } from '../../api';
import { useAuth } from '../../auth';
import { goTo, landingFor } from '../../landing';
import { useArrival } from '../../motion/useArrival';
import RequireUser from '../../components/RequireUser';
import Layout from '../../components/Layout';
import SessionLoading from '../../components/SessionLoading';
import '../../generated.css';

function Workspace({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const pathname = usePathname().replace(/\/$/, '');
  const router = useRouter();
  const content = useArrival(pathname);
  const owner = accessOf(user) === 'admin';
  const ownerPage = pathname === '/admin' || pathname.startsWith('/admin/')
    || pathname === '/settings' || pathname === '/settings/devices';
  const redirect = owner && !ownerPage && user ? landingFor(user) : null;
  useEffect(() => {
    if (redirect) goTo(redirect, router.replace);
  }, [redirect, router]);
  if (redirect) return <SessionLoading />;
  if (owner) return <div className="app"><div className="app-surface">
    <main ref={content} className="content" id="main-content">{children}</main>
  </div></div>;
  return <Layout>{children}</Layout>;
}

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <RequireUser><Workspace>{children}</Workspace></RequireUser>;
}
