'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { accessOf } from '../api';
import { useAuth } from '../auth';
import { move } from '../move';
import { finishEmployeeTour, needsEmployeeTour } from '../employee-tour';
import WorkspaceTour from './WorkspaceTour';
import SessionLoading from './SessionLoading';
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
  if (loading || !allowed) return <SessionLoading />;
  // No workspace data, permission requests or attendance camera behind the tour.
  const workspace = onboarding.active ? <Onboarding surface="app" onDone={onboarding.done} /> : children;
  if (admin || team || access === 'admin') return workspace;
  return <EmployeeWelcome key={user.id} id={user.id} more={onboarding.active}>{workspace}</EmployeeWelcome>;
}

/** `more`: the terms and choices come after the tour, so it turns the page instead of opening the app. */
function EmployeeWelcome({ id, more, children }: { id: number; more: boolean; children: ReactNode }) {
  const [show, setShow] = useState(() => needsEmployeeTour(id));
  if (show) return <WorkspaceTour onClose={() => move(more ? 'forward' : 'lift', () => {
    finishEmployeeTour();
    setShow(false);
  })} />;
  return children;
}
