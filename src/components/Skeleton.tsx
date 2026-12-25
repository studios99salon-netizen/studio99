import type { CSSProperties } from 'react';

/** A softly pulsing placeholder block. Decorative: pair with a labelled status region. */
export function Skeleton({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return <span className={`skeleton ${className}`} style={style} aria-hidden="true" />;
}

export function TaskCardsSkeleton({ count = 3 }: { count?: number }) {
  return <ul className="task-list" role="status" aria-label="Loading tasks">
    {Array.from({ length: count }, (_, i) => <li key={i} aria-hidden="true"><div className="task-row">
      <span className="grow"><Skeleton className="sk-line" style={{ width: `${70 - i * 12}%`, height: 14 }} /><Skeleton className="sk-line" style={{ width: '40%', marginTop: 6 }} /></span>
      <Skeleton className="sk-pill" />
    </div></li>)}
    <li className="sr-only">Loading tasks…</li>
  </ul>;
}

export function ListSkeleton({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return <ul className="list" role="status" aria-label={label}>
    {Array.from({ length: rows }, (_, i) => <li key={i} aria-hidden="true">
      <Skeleton className="sk-avatar" /><div className="grow"><Skeleton className="sk-line" style={{ width: '55%', height: 14 }} /><Skeleton className="sk-line" style={{ width: '80%', marginTop: 8 }} /></div>
    </li>)}
    <li className="sr-only">{label}…</li>
  </ul>;
}
