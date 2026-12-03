'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { accessOf } from '../../api';
import { useAuth } from '../../auth';
import DotMark from '../../components/DotMark';
import Icon, { type IconName } from '../../components/Icon';
import NavLink from '../../components/NavLink';
import Onboarding, { useOnboardingGate } from '../../components/Onboarding';
import { Skeleton } from '../../components/Skeleton';

export const DASHBOARD = '/dashboard/';
export const DASHBOARD_LOGIN = '/dashboard/login/';

const NAV: { href: string; label: string; icon: IconName; adminOnly?: boolean }[] = [
  { href: '/dashboard/', label: 'Overview', icon: 'home' },
  { href: '/dashboard/attendance/', label: 'Attendance', icon: 'clock' },
  { href: '/dashboard/employees/', label: 'Employees', icon: 'user', adminOnly: true },
  { href: '/dashboard/people/', label: 'People & access', icon: 'shield', adminOnly: true },
  { href: '/dashboard/history/', label: 'History & control', icon: 'history', adminOnly: true },
];

/** Requests, tasks and branches still live in the app's team tools; the dashboard links out to them. */
const TEAM_TOOLS: { href: string; label: string; adminOnly?: boolean }[] = [
  { href: '/admin/requests/', label: 'Requests' },
  { href: '/admin/tasks/', label: 'Tasks' },
  { href: '/admin/sites/', label: 'Branches', adminOnly: true },
  { href: '/settings/privacy/', label: 'Privacy & consent' },
];

function ShellSkeleton() {
  return <div className="db-shell" role="status" aria-label="Loading the dashboard">
    <aside className="db-side" aria-hidden="true"><Skeleton className="sk-line" style={{ width: 120, height: 18 }} /></aside>
    <main className="db-main" aria-hidden="true">
      <Skeleton className="sk-line" style={{ width: 160 }} />
      <Skeleton className="sk-line" style={{ width: 320, height: 40, marginTop: 12 }} />
      <Skeleton className="sk-line" style={{ width: '100%', height: 96, marginTop: 40 }} />
    </main>
    <span className="sr-only">Loading the dashboard…</span>
  </div>;
}

/** Staff accounts sign in fine but have nothing to manage here; point them back to the attendance app. */
function StaffOnly({ name, onSignOut }: { name: string; onSignOut: () => void }) {
  return <div className="db-login-screen"><div className="db-staff">
    <span className="eyebrow">Studio99 Dashboard</span>
    <h1>This dashboard is for owners and managers</h1>
    <p className="muted">{name}, your account is a staff account. Clock in, see your hours and your targets in the attendance app.</p>
    <div className="db-staff-actions"><Link className="btn primary compact" href="/">Open the attendance app</Link><button className="btn secondary compact" onClick={onSignOut}>Sign out</button></div>
  </div></div>;
}

export default function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, logout } = useAuth();
  const onLogin = pathname.replace(/\/$/, '') === DASHBOARD_LOGIN.replace(/\/$/, '');
  const access = accessOf(user);
  const onboarding = useOnboardingGate(user);

  useEffect(() => {
    if (!onLogin && !loading && !user) router.replace(DASHBOARD_LOGIN);
  }, [onLogin, loading, user, router]);

  if (onLogin) return children;
  if (loading || !user) return <ShellSkeleton />;
  if (access === 'staff') return <StaffOnly name={user.name} onSignOut={() => void logout()} />;
  if (onboarding.active) return <Onboarding surface="dashboard" onDone={onboarding.done} />;

  const isAdmin = access === 'admin';
  return <div className="db-shell">
    <aside className="db-side">
      <div className="db-brand">
        <DotMark className="db-dot" />
        <Link href={DASHBOARD}><b>Studio99</b><span className="muted">Dashboard</span></Link>
      </div>
      <nav className="db-nav" aria-label="Dashboard">
        {NAV.filter((item) => isAdmin || !item.adminOnly).map((item) => <NavLink key={item.href} href={item.href} end={item.href === DASHBOARD}>
          <Icon name={item.icon} size={18} />{item.label}
        </NavLink>)}
      </nav>
      <div className="db-side-group">
        <span className="eyebrow">Team tools</span>
        {TEAM_TOOLS.filter((item) => isAdmin || !item.adminOnly).map((item) => <Link key={item.href} href={item.href}>{item.label}<Icon name="chevron" size={14} /></Link>)}
      </div>
      <div className="db-account">
        <span className="db-avatar" aria-hidden="true">{user.name.trim().charAt(0).toUpperCase() || '?'}</span>
        <span className="grow"><b>{user.name}</b><span className="muted small">{isAdmin ? 'Owner · admin' : 'Branch manager'}</span></span>
        <button className="icon-button" onClick={() => void logout()} aria-label="Sign out" title="Sign out"><Icon name="logout" size={18} /></button>
      </div>
    </aside>
    <main className="db-main">{children}</main>
  </div>;
}
