'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { accessOf } from '../../api';
import { useAuth } from '../../auth';
import NavLink from '../../components/NavLink';
import PageHeader from '../../components/PageHeader';
import { OWNER_APP_HOME } from '../../landing';

const titles: Record<string, string> = {
  '/admin': 'Attendance',
  '/admin/codes': 'Employees',
  '/admin/employees': 'Employees',
  '/admin/requests': 'Requests',
  '/admin/tasks': 'Tasks',
  '/admin/messages': 'Messages',
  '/admin/users': 'Employees',
  '/admin/sites': 'Branches',
  '/admin/activity': 'Activity',
  '/admin/app': 'App control',
};
/** In the owner's dock (Layout.tsx), so these have no back control. */
const ownerDock = ['/admin', '/admin/employees', '/admin/codes', '/admin/users', '/admin/requests'];
/** What a branch manager can open. */
const managerSections = [['/admin', 'Attendance'], ['/admin/requests', 'Requests'], ['/admin/tasks', 'Tasks'], ['/admin/messages', 'Messages']];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname().replace(/\/$/, '');
  const owner = accessOf(useAuth().user) === 'admin';
  const title = titles[pathname] ?? 'Team';
  if (owner) return <div className="admin-workspace">
    {pathname !== OWNER_APP_HOME && <PageHeader title={title} backHref={ownerDock.includes(pathname) ? undefined : OWNER_APP_HOME} />}
    {children}
  </div>;
  return <div className="admin-workspace">
    <PageHeader title={`Team ${title.toLowerCase()}`} backHref="/settings" />
    <nav className="scroll-row chip-row" aria-label="Team">{managerSections.map(([path, label]) => <NavLink key={path} href={path} end className="chip">{label}</NavLink>)}</nav>
    {children}
  </div>;
}
