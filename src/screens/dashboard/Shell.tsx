'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, ViewTransition, type ReactNode } from 'react';
import { MotionConfig } from 'motion/react';
import { accessOf } from '../../api';
import { useAuth } from '../../auth';
import Wordmark from '../../components/Wordmark';
import Onboarding, { useOnboardingGate } from '../../components/Onboarding';
import { Skeleton } from '../../components/Skeleton';
import Tour, { startTour, type TourStep } from '../../components/Tour';
import { useAdminRequests } from '../../work-data';
import { Avatar } from './corbel';
import { BarsIcon, BellIcon, BullhornIcon, CalendarIcon, ChartIcon, DownIcon, GearsIcon, HomeIcon, ReceiptIcon, StaffIcon, UsersIcon, type FaIcon } from './icons';

export const DASHBOARD = '/dashboard/';
/** While true, the owner sees only a full-screen maintenance notice after signing in. The attendance app is not affected. */
const UNDER_MAINTENANCE: boolean = true;
/** The old dashboard sign-in address, which now forwards to the one sign-in page. */
const OLD_DASHBOARD_LOGIN = '/dashboard/login/';
const LOGIN = '/login/';

/** The side menu, in Dingg's order. `match` lists the pages that keep an item selected. */
const NAV: { href: string; label: string; icon: FaIcon; match: string[] }[] = [
  { href: '/dashboard/', label: 'Dashboard', icon: HomeIcon, match: [] },
  { href: '/dashboard/invoices/new/', label: 'Invoice', icon: ReceiptIcon, match: ['/dashboard/invoices/'] },
  { href: '/dashboard/clients/', label: 'Clients', icon: UsersIcon, match: ['/dashboard/clients/'] },
  { href: '/dashboard/attendance/', label: 'Attendance', icon: CalendarIcon, match: ['/dashboard/attendance/'] },
  { href: '/dashboard/messages/', label: 'Messages', icon: BullhornIcon, match: ['/dashboard/messages/'] },
  { href: '/dashboard/employees/', label: 'Staff', icon: StaffIcon, match: ['/dashboard/employees/', '/dashboard/requests/', '/dashboard/tasks/', '/dashboard/people/'] },
  { href: '/dashboard/reports/', label: 'Reports', icon: ChartIcon, match: ['/dashboard/reports/'] },
  { href: '/dashboard/settings/', label: 'Settings', icon: GearsIcon, match: ['/dashboard/settings/', '/dashboard/branches/', '/dashboard/history/', '/dashboard/privacy/'] },
];

/** The tabs across the top of the Invoice and Staff pages. */
const TABS: { href: string; label: string }[][] = [
  [{ href: '/dashboard/invoices/new/', label: 'Invoice' }, { href: '/dashboard/invoices/', label: 'Previous invoices' }],
  [{ href: '/dashboard/employees/', label: 'Manage staff' }, { href: '/dashboard/requests/', label: 'Requests' }, { href: '/dashboard/tasks/', label: 'Tasks' }, { href: '/dashboard/people/', label: 'Permissions' }],
];
/** Where a page puts its own buttons, at the right end of the tabs. */
export const TAB_ACTIONS = 'dash-tab-actions';
const MENU_KEY = 'studio99-dash-menu';

/** The first-visit guide to the dashboard: what each part answers, one sentence each. */
const DASH_TOUR: TourStep[] = [
  { title: 'Your team at a glance', body: 'This page answers who is in, who is late and how the month is going. Here is where to look.' },
  { target: 'dash-kpis', title: 'Today in four numbers', body: 'Who is in, who was late, and who has not arrived yet. The small arrow compares with a normal day.' },
  { target: 'dash-punctuality', title: 'Punctuality', body: 'The share of arrivals on time this month, against last month.' },
  { target: 'dash-days', title: 'Days worked', body: 'Each month against the same month last year. Hover or tap a bar for hours, people and late arrivals.' },
  { target: 'dash-today', title: 'Today’s list', body: 'Everyone who has clocked in, with their times and any notes from the day.' },
  { target: 'dash-nav', title: 'The menu', body: 'Billing, clients, attendance, staff, reports and settings. This button opens and closes it.' },
  { target: 'dash-dock', title: 'Requests', body: 'Leave and other requests waiting for you. Your name beside it replays this tour and signs you out.' },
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

function Maintenance({ onSignOut }: { onSignOut: () => void }) {
  return <main className="dg-maintenance">
    <h1>This page is under maintenance</h1>
    <button type="button" className="btn secondary compact" onClick={onSignOut}>Sign out</button>
  </main>;
}

/** How many leave and other requests are waiting for the owner, as a count on the bell. */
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
  if (UNDER_MAINTENANCE) return <Canvas><Maintenance onSignOut={() => void logout()} /></Canvas>;
  if (onboarding.active) return <Canvas><Onboarding surface="dashboard" onDone={onboarding.done} /></Canvas>;

  return <DashboardFrame name={user.name} pathname={pathname} onSignOut={() => void logout()} onNeedPage={() => router.push(DASHBOARD)}>{children}</DashboardFrame>;
}

/** The signed-in frame, laid out as Dingg's: a bar across the top, the menu down the left, tabs above the page. */
function DashboardFrame({ name, pathname, onSignOut, onNeedPage, children }: { name: string; pathname: string; onSignOut: () => void; onNeedPage: () => void; children: ReactNode }) {
  // Wide screens keep the menu open or as icons, as last left. Phones open it over the page.
  const [wide, setWide] = useState(true);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => { try { setWide(localStorage.getItem(MENU_KEY) !== 'icons'); } catch { /* storage blocked: stay open */ } }, []);
  useEffect(() => {
    if (!drawer) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [drawer]);
  const toggle = () => {
    if (!window.matchMedia('(min-width: 1024px)').matches) { setDrawer((d) => !d); return; }
    setWide((w) => { try { localStorage.setItem(MENU_KEY, w ? 'icons' : 'open'); } catch { /* not remembered */ } return !w; });
  };
  const home = same(pathname, DASHBOARD);
  const current = home ? DASHBOARD : NAV.find((n) => n.match.some((p) => pathname.startsWith(p.replace(/\/$/, ''))))?.href;
  const tabs = TABS.find((group) => group.some((t) => pathname.startsWith(t.href.replace(/\/$/, ''))));
  const tab = tabs && (tabs.find((t) => same(pathname, t.href)) ?? tabs.find((t) => pathname.startsWith(t.href)))?.href;

  return <MotionConfig reducedMotion="user">
    <div data-theme="light" className="cb dg" data-menu={wide ? 'open' : 'icons'} data-drawer={drawer || undefined}>
      <header className="dg-top print-hide">
        <button type="button" className="dg-icon" data-tour="dash-nav" onClick={toggle} aria-label="Menu" aria-controls="dash-menu"><BarsIcon size={16} /></button>
        <Link href={DASHBOARD} className="dg-brand" aria-label="Studio 99 dashboard"><Wordmark /></Link>
        <span className="dg-gap" />
        <Link href="/dashboard/requests/" className="dg-icon" data-tour="dash-dock" aria-label="Requests"><BellIcon size={17} /><PendingRequests /></Link>
        <details className="dg-user" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}>
          <summary><Avatar name={name} size={34} /><span><b>{name}</b><small>Owner</small></span><DownIcon size={12} /></summary>
          <div onClick={(e) => e.currentTarget.closest('details')?.removeAttribute('open')}><button type="button" onClick={() => startTour('dashboard')}>Take the tour</button><button type="button" onClick={onSignOut}>Sign out</button></div>
        </details>
      </header>
      <button type="button" className="dg-scrim print-hide" aria-label="Close the menu" onClick={() => setDrawer(false)} />
      <nav id="dash-menu" className="dg-menu print-hide" aria-label="Dashboard">
        {NAV.map((n) => <Link key={n.href} href={n.href} title={wide ? undefined : n.label} aria-current={current === n.href ? 'page' : undefined} onClick={() => setDrawer(false)}>
          <i><n.icon size={15} /></i><span>{n.label}</span></Link>)}
      </nav>
      {/* Keyed by page, so a navigation swaps the whole <main> while the bar and menu stay still. */}
      <ViewTransition key={pathname} enter="dash-in" exit="dash-out" default="none">
        <main className="cb-scroll dg-main">
          {tabs && <nav className="cb-pane dg-tabs print-hide" aria-label="Pages in this section">
            {tabs.map((t) => <Link key={t.href} href={t.href} aria-current={tab === t.href ? 'page' : undefined}>{t.label}</Link>)}
            <span id={TAB_ACTIONS} className="dg-tab-actions" />
          </nav>}
          {children}
        </main>
      </ViewTransition>
      <Tour id="dashboard" steps={DASH_TOUR} autoStart enabled={home} onNeedPage={onNeedPage} />
    </div>
  </MotionConfig>;
}
