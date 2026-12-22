import type { ReactNode } from 'react';
import RequireUser from '../../components/RequireUser';
import Layout from '../../components/Layout';
import '../../generated.css';

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <RequireUser><Layout>{children}</Layout></RequireUser>;
}
