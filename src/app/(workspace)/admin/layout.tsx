import type { ReactNode } from 'react';
import RequireUser from '../../../components/RequireUser';
import AdminLayout from '../../../screens/admin/AdminLayout';

export default function TeamLayout({ children }: { children: ReactNode }) {
  return <RequireUser team><AdminLayout>{children}</AdminLayout></RequireUser>;
}
