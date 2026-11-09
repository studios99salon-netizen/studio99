import { Skeleton } from './Skeleton';

export default function ScreenSkeleton() {
  return <div className="workspace-skeleton" role="status" aria-label="Loading your workspace">
    <div className="skeleton-header" aria-hidden="true"><div><Skeleton className="sk-line" style={{ width: 150 }} /><Skeleton className="sk-line" style={{ width: 210, height: 22, marginTop: 8 }} /></div><Skeleton className="sk-avatar" /></div>
    <Skeleton className="skeleton-today" />
    <Skeleton className="skeleton-strip" />
    <Skeleton className="skeleton-list" />
    <span className="sr-only">Loading your workspace…</span>
  </div>;
}
