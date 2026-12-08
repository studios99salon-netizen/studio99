'use client';

import { createContext, useContext, useId, type ComponentPropsWithoutRef, type FormEventHandler, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { ListSkeleton, Skeleton } from '../../components/Skeleton';
import { Land, PaneHeader, RiseTitle } from './corbel';

const DashboardTool = createContext(false);

export function useDashboardTool() {
  return useContext(DashboardTool);
}

export default function ToolPage({ title, children }: { title: string; children: ReactNode }) {
  return <DashboardTool.Provider value={true}>
    <div className="cb-tool grid gap-6 pt-3 lg:pt-2">
      <RiseTitle text={title} />
      <div className="min-w-0">{children}</div>
    </div>
  </DashboardTool.Provider>;
}

/** The shared tool markup also runs in the employee workspace. */
export function ToolPane({ title, i = 0, onSubmit, submit, className, children }: {
  title?: string;
  i?: number;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  submit?: { label: string; disabled?: boolean };
  className?: string;
  children: ReactNode;
}) {
  const dashboard = useDashboardTool();
  const formId = useId();
  const submitButton = submit && <ToolAction type="submit" kind="primary" form={formId} disabled={submit.disabled}>{submit.label}</ToolAction>;
  if (!dashboard) {
    if (onSubmit) return <form id={formId} className={className ?? 'card'} onSubmit={onSubmit}><h2>{title}</h2>{children}{submitButton}</form>;
    return <section className={className}>{title && <h2>{title}</h2>}{children}</section>;
  }
  return <Land i={i} className="cb-pane p-[clamp(14px,2vw,24px)]">
    {title && <PaneHeader title={title}>{submit && <div className="ml-auto">{submitButton}</div>}</PaneHeader>}
    {onSubmit ? <form id={formId} className="grid min-w-0 gap-4" onSubmit={onSubmit}>{children}</form> : children}
  </Land>;
}

export function ToolAction({ kind = 'secondary', appClassName, children, ...props }: Omit<ComponentPropsWithoutRef<'button'>, 'className'> & {
  kind?: 'primary' | 'secondary' | 'danger' | 'retry';
  appClassName?: string;
}) {
  const dashboard = useDashboardTool();
  const primary = kind === 'primary';
  const appClass = { primary: 'btn primary', secondary: 'btn secondary', danger: 'link danger', retry: 'link' }[kind];
  const dashboardClass = primary ? 'cb-btn cb-btn-ink' : kind === 'danger' ? 'cb-link danger' : 'cb-link';
  return <button {...props} className={dashboard ? dashboardClass : appClassName ?? appClass}>
    {children}
    {dashboard && (kind === 'secondary' || kind === 'retry') && <ArrowRight size={14} aria-hidden="true" />}
  </button>;
}

export function ToolListSkeleton({ label }: { label: string }) {
  const dashboard = useDashboardTool();
  if (!dashboard) return <ListSkeleton rows={3} label={label} />;
  return <ul className="request-list" role="status" aria-label={label}>
    {[0, 1, 2].map((i) => <li key={i} className="request-item" aria-hidden="true">
      <div className="item-head"><Skeleton className="sk-line w-2/5" /><Skeleton className="sk-pill" /></div>
      <Skeleton className="sk-line w-3/5" />
    </li>)}
  </ul>;
}
