import type { Metadata } from 'next';
import { Mulish } from 'next/font/google';
import type { ReactNode } from 'react';
import DashboardShell from '../../screens/dashboard/Shell';
import '../../dashboard.generated.css';

/** Dingg's typeface (Muli, now published as Mulish). Downloaded at build time and served from our own site. */
const mulish = Mulish({ subsets: ['latin'], weight: ['400', '600', '700'], variable: '--font-dash', display: 'swap' });

export const metadata: Metadata = { title: 'Studio99 Dashboard', description: 'Attendance, employees, salaries and sales targets for Studio99.' };

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <div className={mulish.variable}><DashboardShell>{children}</DashboardShell></div>;
}
