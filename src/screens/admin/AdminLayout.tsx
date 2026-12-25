'use client';

import { type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { accessOf } from '../../api';
import { useAuth } from '../../auth';
import Icon, { type IconName } from '../../components/Icon';
import Link from 'next/link';
import { OWNER_APP_HOME } from '../../landing';
import NavLink from '../../components/NavLink';
import PageHeader from '../../components/PageHeader';

const sections: { path: string; icon: IconName; label: string; title: string; adminOnly?: boolean }[] = [
  { path: '/admin', icon: 'clock', label: 'Team attendance', title: 'Team attendance' },
  { path: '/admin/codes', icon: 'badge', label: 'Codes', title: 'Employee codes', adminOnly: true },
  { path: '/admin/employees', icon: 'user', label: 'Employees', title: 'Employees', adminOnly: true },
  { path: '/admin/requests', icon: 'calendar', label: 'Team requests', title: 'Review requests' },
  { path: '/admin/tasks', icon: 'clipboard', label: 'Team tasks', title: 'Team tasks' },
  { path: '/admin/messages', icon: 'message', label: 'Messages', title: 'Messages to the team' },
  { path: '/admin/users', icon: 'user', label: 'People', title: 'Manage people', adminOnly: true },
  { path: '/admin/sites', icon: 'building', label: 'Branches', title: 'Branch settings', adminOnly: true },
  { path: '/admin/activity', icon: 'history', label: 'Activity', title: 'Activity log', adminOnly: true },
  { path: '/admin/app', icon: 'settings', label: 'App control', title: 'App control', adminOnly: true },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname().replace(/\/$/, '');
  const isAdmin = accessOf(useAuth().user) === 'admin';
  const visible = sections.filter((section) => !section.adminOnly || isAdmin);
  const title = visible.find((section) => section.path === pathname)?.title ?? 'Team management';
  return <div className="admin-workspace">
    <PageHeader title={title} backHref={isAdmin ? (pathname === OWNER_APP_HOME ? undefined : OWNER_APP_HOME) : '/settings'}
      action={isAdmin && <Link className="text-button" href="/settings">Account</Link>} />
    <details className="team-menu" key={pathname}>
      <summary><Icon name="folder" />Team tools<Icon name="chevronDown" /></summary>
      <nav aria-label="Team management">
        {visible.map(section => <NavLink key={section.path} href={section.path} end>
          <Icon name={section.icon} />{section.label}
        </NavLink>)}
      </nav>
    </details>
    {children}
  </div>;
}
