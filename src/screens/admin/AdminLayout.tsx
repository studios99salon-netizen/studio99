'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { accessOf } from '../../api';
import { useAuth } from '../../auth';
import NavLink from '../../components/NavLink';
import PageHeader from '../../components/PageHeader';

const sections = [
  { path: '/admin', label: 'Attendance', title: 'Team attendance' },
  { path: '/admin/codes', label: 'Codes', title: 'Employee codes', adminOnly: true },
  { path: '/admin/employees', label: 'Employees', title: 'Employees', adminOnly: true },
  { path: '/admin/requests', label: 'Team requests', title: 'Review requests' },
  { path: '/admin/tasks', label: 'Team tasks', title: 'Team tasks' },
  { path: '/admin/messages', label: 'Messages', title: 'Messages to the team' },
  { path: '/admin/users', label: 'People', title: 'Manage people', adminOnly: true },
  { path: '/admin/sites', label: 'Branches', title: 'Branch settings', adminOnly: true },
  { path: '/admin/activity', label: 'Activity', title: 'Activity log', adminOnly: true },
  { path: '/admin/app', label: 'App control', title: 'App control', adminOnly: true },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  const pathname = usePathname().replace(/\/$/, '');
  const isAdmin = accessOf(useAuth().user) === 'admin';
  const visible = sections.filter((section) => !section.adminOnly || isAdmin);
  const title = visible.find((section) => section.path === pathname)?.title ?? 'Team management';
  useEffect(() => {
    const bar = nav.current;
    const link = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !link) return;
    const bounds = bar.getBoundingClientRect();
    const target = link.getBoundingClientRect();
    if (target.left < bounds.left) bar.scrollLeft += target.left - bounds.left;
    if (target.right > bounds.right) bar.scrollLeft += target.right - bounds.right;
  }, [pathname]);
  return <div className="admin-workspace"><PageHeader title={title} backHref="/settings" /><nav ref={nav} className="subnav" aria-label="Team management">
    {visible.map((section) => <NavLink key={section.path} href={section.path} end>{section.label}</NavLink>)}
  </nav>{children}</div>;
}
