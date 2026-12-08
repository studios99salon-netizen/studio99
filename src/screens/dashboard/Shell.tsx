'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, ViewTransition, type ReactNode } from 'react';
import { MotionConfig, useReducedMotion } from 'motion/react';
import * as m from 'motion/react-m';
import { CircleHelp, Inbox, ListChecks, LogOut, MapPin, MessageSquare, ShieldCheck, type LucideIcon } from 'lucide-react';
import { accessOf } from '../../api';
import { useAuth } from '../../auth';
import Wordmark from '../../components/Wordmark';
import Onboarding, { useOnboardingGate } from '../../components/Onboarding';
import { Skeleton } from '../../components/Skeleton';
import Tour, { startTour, type TourStep } from '../../components/Tour';
import { Avatar, DUR, EXPO, PillTabs } from './corbel';

export const DASHBOARD = '/dashboard/';
/** The old dashboard sign-in address, which now forwards to the one sign-in page. */
const OLD_DASHBOARD_LOGIN = '/dashboard/login/';
const LOGIN = '/login/';

const NAV: { href: string; label: string; adminOnly?: boolean }[] = [
  { href: '/dashboard/', label: 'Overview' },
  { href: '/dashboard/attendance/', label: 'Attendance' },
  { href: '/dashboard/employees/', label: 'Employees', adminOnly: true },
  { href: '/dashboard/people/', label: 'People & access', adminOnly: true },
  { href: '/dashboard/history/', label: 'History & control', adminOnly: true },
];

const TEAM_TOOLS: { href: string; label: string; icon: LucideIcon; adminOnly?: boolean }[] = [
  { href: '/dashboard/requests/', label: 'Requests', icon: Inbox },
  { href: '/dashboard/tasks/', label: 'Tasks', icon: ListChecks },
  { href: '/dashboard/messages/', label: 'Send a message', icon: MessageSquare },
  { href: '/dashboard/branches/', label: 'Branches', icon: MapPin, adminOnly: true },
  { href: '/dashboard/privacy/', label: 'Privacy & consent', icon: ShieldCheck },
];

/** The first-visit guide to the dashboard: what each part answers, one sentence each. */
const DASH_TOUR: TourStep[] = [
  { title: 'Your team at a glance', body: 'This page answers who is in, who is late and how the month is going. Here is where to look.' },
  { target: 'dash-kpis', title: 'Today in four numbers', body: 'Who is in, who was late, and who has not arrived yet. The small arrow compares with a normal day.' },
  { target: 'dash-punctuality', title: 'Punctuality', body: 'The share of arrivals on time this month, against last month.' },
  { target: 'dash-days', title: 'Days worked', body: 'Each month against the same month last year. Hover or tap a bar for hours, people and late arrivals.' },
  { target: 'dash-today', title: 'Today’s list', body: 'Everyone who has clocked in, with their times and any notes from the day.' },
  { target: 'dash-nav', title: 'More pages', body: 'Attendance has the full register and the monthly export. Owners also manage employees, access and history here.' },
  { target: 'dash-dock', title: 'Team tools', body: 'Find requests, tasks, messages, privacy and owner-only branch settings here.' },
];

/** Every screen of the dashboard, sign-in and onboarding included, sits on the same warm canvas and tokens. */
function Canvas({ children }: { children: ReactNode }) {
  return <div data-theme="light" className="cb min-h-[100dvh] w-full min-w-0">{children}</div>;
}

/** The shell's own outline while the session loads: the header row, a title and the four figure tiles. */
function ShellSkeleton() {
  return <div className="mx-auto w-full max-w-[100rem] px-4 pt-[calc(16px+env(safe-area-inset-top))] sm:px-6 lg:pl-[104px] lg:pr-7 lg:pt-[22px]" role="status" aria-label="Loading the dashboard">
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

/** Staff accounts sign in fine but have nothing to manage here; point them back to the attendance app. */
function StaffOnly({ name, onSignOut }: { name: string; onSignOut: () => void }) {
  return <div className="db-login-screen"><div className="db-staff">
    <span className="eyebrow">Studio99 Dashboard</span>
    <h1>This dashboard is for owners and managers</h1>
    <p className="muted">{name}, your account is a staff account. Clock in, see your hours and your targets in the attendance app.</p>
    <div className="db-staff-actions"><Link className="btn primary compact" href="/">Open the attendance app</Link><button className="btn secondary compact" onClick={onSignOut}>Sign out</button></div>
  </div></div>;
}

const same = (a: string, b: string) => a.replace(/\/$/, '') === b.replace(/\/$/, '');

export default function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const { user, loading, logout } = useAuth();
  const onLogin = same(pathname, OLD_DASHBOARD_LOGIN);
  const access = accessOf(user);
  const onboarding = useOnboardingGate(user);
  const activeTool = TEAM_TOOLS.find((tool) => same(pathname, tool.href));
  const blockedTool = access === 'manager' && activeTool?.adminOnly;

  useEffect(() => {
    if (!onLogin && !loading && !user) router.replace(LOGIN);
    if (!loading && blockedTool) router.replace(DASHBOARD);
  }, [onLogin, loading, user, blockedTool, router]);

  if (onLogin) return <Canvas>{children}</Canvas>;
  if (loading || !user) return <Canvas><ShellSkeleton /></Canvas>;
  if (access === 'staff') return <Canvas><StaffOnly name={user.name} onSignOut={() => void logout()} /></Canvas>;
  if (onboarding.active) return <Canvas><Onboarding surface="dashboard" onDone={onboarding.done} /></Canvas>;

  const isAdmin = access === 'admin';
  const nav = NAV.filter((item) => isAdmin || !item.adminOnly);
  // Pages below a tab (an employee's profile) keep that tab selected.
  const current = (nav.find((item) => same(pathname, item.href)) ?? nav.find((item) => item.href !== DASHBOARD && pathname.startsWith(item.href)))?.href ?? null;

  return <MotionConfig reducedMotion="user">
    <div data-theme="light" className="cb relative isolate w-full min-w-0 overflow-x-clip lg:h-[100dvh] lg:overflow-hidden">
      <div className="relative mx-auto flex w-full max-w-[100rem] flex-col lg:h-full">
        {/* The dock: a white pill at the left edge on wide screens, a bar at the bottom on phones. */}
        <div className="cb-dock fixed inset-x-0 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 flex justify-center lg:absolute lg:inset-x-auto lg:bottom-0 lg:left-5 lg:top-0 lg:items-center">
          <m.nav aria-label="Team tools" data-tour="dash-dock"
            className="relative flex gap-1 rounded-full bg-[var(--cb-dock)] p-1.5 text-[var(--cb-on-dock)] shadow-[var(--cb-shadow-pop)] max-[375px]:gap-0 max-[375px]:px-1 lg:flex-col lg:p-2"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO }}>
            {TEAM_TOOLS.filter((t) => isAdmin || !t.adminOnly).map((t) => <Link key={t.href} href={t.href}
              aria-current={activeTool === t ? 'page' : undefined} aria-label={t.label} className="cb-dock-btn">
              <t.icon size={18} aria-hidden="true" /><span className="cb-tipr">{t.label}</span>
            </Link>)}
            <button type="button" className="cb-dock-btn" onClick={() => startTour('dashboard')} aria-label="Take the tour">
              <CircleHelp size={18} aria-hidden="true" /><span className="cb-tipr">Take the tour</span>
            </button>
            <span className="mx-1 my-2.5 w-px bg-[var(--cb-line-2)] max-[375px]:mx-0 lg:mx-2.5 lg:my-1 lg:h-px lg:w-auto" aria-hidden="true" />
            <button type="button" className="cb-dock-btn" onClick={() => void logout()} aria-label="Sign out">
              <LogOut size={18} aria-hidden="true" /><span className="cb-tipr">Sign out</span>
            </button>
          </m.nav>
        </div>

        {/* Top bar: the mark, the pages and who is signed in. */}
        <m.header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-3 px-4 pb-3 pt-[calc(16px+env(safe-area-inset-top))] sm:px-6 lg:grid-cols-[auto_1fr_auto] lg:gap-5 lg:pb-5 lg:pl-[104px] lg:pr-7 lg:pt-[22px]"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.base, ease: EXPO }}>
          <Link href={DASHBOARD} className="inline-flex min-w-0 items-center gap-3 rounded-[14px]" aria-label="Studio 99 dashboard">
            <span className="grid min-w-0 leading-[1.2]">
              <Wordmark />
              <small className="cb-muted whitespace-nowrap text-xs">Dashboard</small>
            </span>
          </Link>
          <div data-tour="dash-nav" className="col-span-2 row-start-2 min-w-0 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:justify-self-center">
            <PillTabs label="Dashboard" items={nav} value={current} />
          </div>
          <div className="flex items-center gap-2.5 justify-self-end lg:col-start-3">
            <span className="grid text-right leading-[1.2] max-xl:hidden">
              <b className="text-[13.5px] font-semibold">{user.name}</b>
              <small className="cb-muted text-xs">{isAdmin ? 'Owner · admin' : 'Branch manager'}</small>
            </span>
            <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--cb-glass-2)] p-0.5 shadow-[inset_0_0_0_1px_var(--cb-rim)]" title={user.name}>
              <Avatar name={user.name} size={38} /><span className="sr-only">Signed in as {user.name}</span>
            </span>
          </div>
        </m.header>

        {/* Keyed by page, so a navigation swaps the whole <main>: the header and dock stay still while the old page
            fades out and the new one fades in (corbel.css). A fresh <main> also starts scrolled to the top. */}
        <ViewTransition key={pathname} enter={reduceMotion ? 'none' : 'dash-in'} exit={reduceMotion ? 'none' : 'dash-out'} default="none">
          <main className="cb-scroll min-w-0 flex-1 px-4 pb-[120px] sm:px-6 lg:overflow-y-auto lg:pb-10 lg:pl-[104px] lg:pr-7">
            {blockedTool ? null : children}
          </main>
        </ViewTransition>
      </div>
      <Tour id="dashboard" steps={DASH_TOUR} autoStart={current === DASHBOARD} />
    </div>
  </MotionConfig>;
}
