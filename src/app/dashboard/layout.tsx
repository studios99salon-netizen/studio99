import type { Metadata } from 'next';
import { Figtree } from 'next/font/google';
import type { ReactNode } from 'react';
import DashboardShell from '../../screens/dashboard/Shell';

/** The dashboard's typeface: a clean modern sans with even-width figures. Downloaded at build time and served from our own site. */
const figtree = Figtree({ subsets: ['latin', 'latin-ext'], variable: '--font-dash', display: 'swap' });

export const metadata: Metadata = { title: 'Studio99 Dashboard', description: 'Attendance, employees, salaries and sales targets for Studio99.' };

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <div className={figtree.variable}><DashboardShell>{children}</DashboardShell></div>;
}
