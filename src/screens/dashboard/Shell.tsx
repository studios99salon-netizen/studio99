'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, ViewTransition, type ReactNode } from 'react';
import { MotionConfig } from 'motion/react';
import * as m from 'motion/react-m';
import { CircleHelp, Inbox, ListChecks, LogOut, MapPin, MessageSquare, ShieldCheck, type LucideIcon } from 'lucide-react';
import { accessOf } from '../../api';
import { useAuth } from '../../auth';
import Wordmark from '../../components/Wordmark';
import Onboarding, { useOnboardingGate } from '../../components/Onboarding';
import { Skeleton } from '../../components/Skeleton';
import Tour, { startTour, type TourStep } from '../../components/Tour';
import { useAdminRequests } from '../../work-data';
import { Avatar, DUR, EXPO, PillTabs } from './corbel';

export const DASHBOARD = '/dashboard/';
/** The old dashboard sign-in address, which now forwards to the one sign-in page. */
const OLD_DASHBOARD_LOGIN = '/dashboard/login/';
const LOGIN = '/login/';

const NAV: { href: string; label: string }[] = [
  { href: '/dashboard/', label: 'Overview' },
  { href: '/dashboard/attendance/', label: 'Attendance' },
  { href: '/dashboard/employees/', label: 'Employees' },
  { href: '/dashboard/invoices/', label: 'Invoices' },
  { href: '/dashboard/people/', label: 'People & access' },
  { href: '/dashboard/history/', label: 'History & control' },
];

const TEAM_TOOLS: { href: string; label: string; short: string; icon: LucideIcon }[] = [
  { href: '/dashboard/requests/', label: 'Requests', short: 'Requests', icon: Inbox },
  { href: '/dashboard/tasks/', label: 'Tasks', short: 'Tasks', icon: ListChecks },
  { href: '/dashboard/messages/', label: 'Send a message', short: 'Messages', icon: MessageSquare },
  { href: '/dashboard/branches/', label: 'Branches', short: 'Branches', icon: MapPin },
  { href: '/dashboard/privacy/', label: 'Privacy & consent', short: 'Privacy', icon: ShieldCheck },
];

/** The first-visit guide to the dashboard: what each part answers, one sentence each. */
const DASH_TOUR: TourStep[] = [
  { title: 'Your team at a glance', body: 'This page answers who is in, who is late and how the month is going. Here is where to look.' },
  { target: 'dash-kpis', title: 'Today in four numbers', body: 'Who is in, who was late, and who has not arrived yet. The small arrow compares with a normal day.' },
  { target: 'dash-punctuality', title: 'Punctuality', body: 'The share of arrivals on time this month, against last month.' },
  { target: 'dash-days', title: 'Days worked', body: 'Each month against the same month last year. Hover or tap a bar for hours, people and late arrivals.' },
  { target: 'dash-today', title: 'Today’s list', body: 'Everyone who has clocked in, with their times and any notes from the day.' },
  { target: 'dash-nav', title: 'More pages', body: 'Attendance has the full register and the monthly export; Invoices bills customers; Employees, People & access and History hold everyone’s records.' },
  { target: 'dash-dock', title: 'Team tools', body: 'Requests and tasks waiting for you, plus privacy. The question mark replays this tour.' },
];

/** Every screen of the dashboard, sign-in and onboarding included, sits on the same warm canvas and tokens. */
function Canvas({ children }: { children: ReactNode }) {
  return <div data-theme="light" className="cb min-h-[100dvh] w-full min-w-0">{children}</div>;
}

/** The shell's own outline while the session loads: the header row, a title and the four figure tiles. */
function ShellSkeleton() {
  return <div className="mx-auto w-full max-w-[100rem] pl-[var(--page-start)] pr-[var(--page-end)] pt-[calc(16px+var(--safe-top))] lg:pl-[104px] lg:pr-7 lg:pt-[22px]" role="status" aria-label="Loading the dashboard">
    <div className="grid gap-4" aria-hidden="true">
      <div className="flex items-center gap-5">
        <Skeleton className="sk-line" style={{ width: 110, height: 24 }} />
        <Skeleton className="sk-line max-lg:hidden" style={{ width: 440, height: 40, borderRadius: 999, marginInline: 'auto' }} />
      </div>
      <Skeleton className="sk-line" style={{ width: 180, marginTop: 28 }} />
      <Skeleton className="sk-line" style={{ width: 'min(420px, 80%)', height: 44 }} />
      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="sk-line" style={{ height: 132, borderRadius: 12 }} />)}</div>
    </div>
    <span className="sr-only">Loading the dashboard…</span>
  </div>;
}

/** Only the owner manages the salon here. Branch managers and staff sign in fine but work in the attendance app. */
function OwnerOnly({ name, manager, onSignOut }: { name: string; manager: boolean; onSignOut: () => void }) {
  return <div className="db-login-screen"><div className="db-staff">
    <span className="eyebrow">Studio99 Dashboard</span>
    <h1>This dashboard is for the owner</h1>
    <p className="muted">{manager
      ? `${name}, your branch’s attendance, requests, tasks and messages are in the attendance app, where you also clock in.`
      : `${name}, your account is a staff account. Clock in, see your hours and your targets in the attendance app.`}</p>
    <div className="db-staff-actions"><Link className="btn primary compact" href="/">Open the attendance app</Link><button className="btn secondary compact" onClick={onSignOut}>Sign out</button></div>
  </div></div>;
}

/** How many leave and other requests are waiting for the owner, as a count on the dock's Requests button. */
function PendingRequests() {
  const pending = useAdminRequests('pending').data?.counts.pending ?? 0;
  if (!pending) return null;
  return <span className="cb-dock-count">{pending > 9 ? '9+' : pending}<span className="sr-only"> waiting</span></span>;
}

const same = (a: string, b: string) => a.replace(/\/$/, '') === b.replace(/\/$/, '');

export default function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, logout } = useAuth();
  const onLogin = same(pathname, OLD_DASHBOARD_LOGIN);
  const access = accessOf(user);
  const onboarding = useOnboardingGate(user);

  useEffect(() => {
    if (!onLogin && !loading && !user) router.replace(LOGIN);
  }, [onLogin, loading, user, router]);

  if (onLogin) return <Canvas>{children}</Canvas>;
  if (loading || !user) return <Canvas><ShellSkeleton /></Canvas>;
  if (access !== 'admin') return <Canvas><OwnerOnly name={user.name} manager={access === 'manager'} onSignOut={() => void logout()} /></Canvas>;
  if (onboarding.active) return <Canvas><Onboarding surface="dashboard" onDone={onboarding.done} /></Canvas>;

  // Pages below a tab (an employee's profile) keep that tab selected.
  const current = (NAV.find((item) => same(pathname, item.href)) ?? NAV.find((item) => item.href !== DASHBOARD && pathname.startsWith(item.href)))?.href ?? null;

  return <MotionConfig reducedMotion="user">
    <div data-theme="light" className="cb relative isolate w-full min-w-0 overflow-x-clip lg:h-[100dvh] lg:overflow-hidden">
      <div className="relative mx-auto flex w-full max-w-[100rem] flex-col lg:h-full">
        {/* The dock: a white pill at the left edge on wide screens, a bar at the bottom on phones. */}
        <div className="cb-floating-dock print-hide pointer-events-none fixed right-[var(--safe-right)] bottom-[calc(12px+var(--safe-bottom))] left-[var(--safe-left)] z-40 flex justify-center px-2 lg:absolute lg:right-auto lg:bottom-0 lg:left-5 lg:top-0 lg:items-center lg:px-0">
          <m.nav aria-label="Team tools" data-tour="dash-dock"
            className="cb-noscroll pointer-events-auto relative flex max-w-full gap-1 rounded-full bg-[var(--cb-dock)] p-1.5 text-[var(--cb-on-dock)] shadow-[var(--cb-shadow-pop)] max-[375px]:gap-0 max-[375px]:px-1 max-lg:overflow-x-auto max-lg:overscroll-x-contain lg:flex-col lg:p-2"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO }}>
            {TEAM_TOOLS.map((t) => <Link key={t.href} href={t.href}
              aria-current={same(pathname, t.href) ? 'page' : undefined} aria-label={t.label} className="cb-dock-btn">
              <t.icon size={18} aria-hidden="true" /><span className="cb-dock-label" aria-hidden="true">{t.short}</span><span className="cb-tipr">{t.label}</span>
              {t.href === '/dashboard/requests/' && <PendingRequests />}
            </Link>)}
            <button type="button" className="cb-dock-btn" onClick={() => startTour('dashboard')} aria-label="Take the tour">
              <CircleHelp size={18} aria-hidden="true" /><span className="cb-dock-label" aria-hidden="true">Tour</span><span className="cb-tipr">Take the tour</span>
            </button>
            <span className="mx-1 my-2.5 w-px shrink-0 bg-[var(--cb-line-2)] max-[375px]:mx-0 lg:mx-2.5 lg:my-1 lg:h-px lg:w-auto" aria-hidden="true" />
            <button type="button" className="cb-dock-btn" onClick={() => void logout()} aria-label="Sign out">
              <LogOut size={18} aria-hidden="true" /><span className="cb-dock-label" aria-hidden="true">Sign out</span><span className="cb-tipr">Sign out</span>
            </button>
          </m.nav>
        </div>

        {/* Top bar: the mark, the pages and who is signed in. */}
        <m.header className="print-hide grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-3 pb-3 pl-[var(--page-start)] pr-[var(--page-end)] pt-[calc(16px+var(--safe-top))] lg:grid-cols-[auto_1fr_auto] lg:gap-5 lg:pb-5 lg:pl-[104px] lg:pr-7 lg:pt-[22px]"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO }}>
          <Link href={DASHBOARD} className="inline-flex min-w-0 items-center gap-3 rounded-[14px]" aria-label="Studio 99 dashboard">
            <span className="grid min-w-0 leading-[1.2]">
              <Wordmark />
              <small className="cb-muted whitespace-nowrap text-xs">Dashboard</small>
            </span>
          </Link>
          <div data-tour="dash-nav" className="col-span-2 row-start-2 min-w-0 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:justify-self-center">
            <PillTabs label="Dashboard" items={NAV} value={current} />
          </div>
          <div className="flex items-center gap-2.5 justify-self-end lg:col-start-3">
            <span className="grid text-right leading-[1.2] max-xl:hidden">
              <b className="text-[13.5px] font-semibold">{user.name}</b>
              <small className="cb-muted text-xs">Owner · admin</small>
            </span>
            <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--cb-glass-2)] p-0.5 shadow-[inset_0_0_0_1px_var(--cb-rim)]" title={user.name}>
              <Avatar name={user.name} size={38} /><span className="sr-only">Signed in as {user.name}</span>
            </span>
          </div>
        </m.header>

        {/* Keyed by page, so a navigation swaps the whole <main>: the header and dock stay still while the old page
            fades out and the new one fades in (corbel.css). A fresh <main> also starts scrolled to the top. */}
        <ViewTransition key={pathname} enter="dash-in" exit="dash-out" default="none">
          <main className="cb-scroll min-w-0 flex-1 pb-[calc(120px+var(--safe-bottom))] pl-[var(--page-start)] pr-[var(--page-end)] lg:overflow-y-auto lg:pb-10 lg:pl-[104px] lg:pr-7">
            {children}
          </main>
        </ViewTransition>
      </div>
      <Tour id="dashboard" steps={DASH_TOUR} autoStart enabled={current === DASHBOARD} onNeedPage={() => router.push(DASHBOARD)} />
    </div>
  </MotionConfig>;
}
