import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import DashboardShell from '../../screens/dashboard/Shell';

export const metadata: Metadata = { title: 'Studio99 Dashboard', description: 'Attendance, employees, salaries and sales targets for Studio99.' };

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <DashboardShell>{children}</DashboardShell>;
}
