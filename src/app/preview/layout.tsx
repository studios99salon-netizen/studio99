import type { ReactNode } from 'react';
import Layout from '../../components/Layout';
import '../../generated.css';

export default function PreviewLayout({ children }: { children: ReactNode }) {
  return <Layout>{children}</Layout>;
}
