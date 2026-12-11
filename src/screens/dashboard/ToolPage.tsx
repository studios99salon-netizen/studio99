import type { ReactNode } from 'react';
import { DashHeader } from './parts';

export default function ToolPage({ title, eyebrow = 'Team tools', children }: { title: string; eyebrow?: string; children: ReactNode }) {
  return <div className="db-page cb-tool">
    <DashHeader eyebrow={eyebrow} title={title} />
    <div className="min-w-0">{children}</div>
  </div>;
}
