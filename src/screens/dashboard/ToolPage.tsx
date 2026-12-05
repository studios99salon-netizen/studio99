import type { ReactNode } from 'react';
import { RiseTitle } from './corbel';

export default function ToolPage({ title, children }: { title: string; children: ReactNode }) {
  return <div className="cb-tool grid gap-6 pt-3 lg:pt-2">
    <RiseTitle text={title} />
    <div className="min-w-0">{children}</div>
  </div>;
}
