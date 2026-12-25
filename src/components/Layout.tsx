'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useTodayAttendance } from '../attendance-data';
import { useInbox } from '../messages-data';
import { useArrival } from '../motion/useArrival';
import { useAdminRequests } from '../work-data';
import Dialog from './Dialog';
import Dock, { type DockItem } from './Dock';
import Icon, { type IconName } from './Icon';
import InstallHint from './InstallHint';
import PullToRefresh from './PullToRefresh';
import WorkspaceTour from './WorkspaceTour';
import { move } from '../move';

/** The disc moves on the press, not when the next screen finishes loading; the route then confirms it. */
function usePressed(pathname: string, routeIndex: number) {
  const [pressed, setPressed] = useState<{ index: number; from: string } | null>(null);
  useLayoutEffect(() => { setPressed(null); }, [pathname]);
  return [pressed && pressed.from === pathname ? pressed.index : routeIndex, (index: number) => setPressed({ index, from: pathname })] as const;
}

const usePath = () => usePathname().replace(/\/$/, '') || '/';

const tabs: { path: string; label: string; icon: IconName; also?: string }[] = [
  { path: '', label: 'Home', icon: 'home', also: '/messages' },
  { path: '/attendance', label: 'Attendance', icon: 'clock', also: '/history' },
  { path: '/requests', label: 'Requests', icon: 'calendar' },
  { path: '/tasks', label: 'Tasks', icon: 'clipboard' },
  { path: '/settings', label: 'Profile', icon: 'user', also: '/admin' },
];

/** The employee and branch manager app. */
export default function Layout({ children }: { children: ReactNode }) {
  const pathname = usePath();
  const content = useArrival(pathname);
  const prefix = pathname.startsWith('/preview') ? '/preview' : '';
  const activePath = pathname.replace(prefix, '') || '/';
  const current = tabs.findIndex((tab) => (tab.path ? activePath.startsWith(tab.path) : activePath === '/') || (!!tab.also && activePath.startsWith(tab.also)));
  const [active, press] = usePressed(pathname, current);
  useTodayAttendance(!prefix);
  // A dot on Home tells people a message is waiting, whichever screen they are on.
  const unread = useInbox(!prefix).data?.unread ?? 0;
  const items: DockItem[] = tabs.map((tab, index) => ({
    label: tab.label,
    icon: tab.icon,
    href: !prefix && index === 0 ? '/?home' : `${prefix}${tab.path}` || '/',
    ...(index === 0 && unread > 0 ? { dot: true, announce: `Home, ${unread} new ${unread === 1 ? 'message' : 'messages'}` } : {}),
  }));

  const [tour, setTour] = useState(false);
  useEffect(() => {
    if (activePath !== '/' && activePath !== '/attendance') return;
    if (!new URLSearchParams(window.location.search).has('tour')) return;
    window.history.replaceState(null, '', prefix ? window.location.pathname : '/?home');
    move('rise', () => setTour(true));
  }, [activePath, prefix]);

  return <div className="app"><div className="app-surface">
    <InstallHint />
    <PullToRefresh />
    <main ref={content} className="content" id="main-content">{children}</main>
    <Dock items={items} active={active} current={current} onPick={press} />
    {tour && <WorkspaceTour onClose={() => move('lift', () => setTour(false))} />}
  </div></div>;
}

const ownerTabs: { path: string; label: string; icon: IconName; also?: string[] }[] = [
  { path: '/admin/overview', label: 'Today', icon: 'home', also: ['/admin/messages'] },
  { path: '/admin', label: 'Attendance', icon: 'clock' },
  { path: '/admin/employees', label: 'Employees and pay', icon: 'user', also: ['/admin/users', '/admin/codes'] },
  { path: '/admin/requests', label: 'Requests', icon: 'calendar' },
];
/** Only what the dock does not already reach: a screen belongs in one of the two, never both. */
const ownerMore: { path: string; label: string; icon: IconName }[] = [
  { path: '/admin/tasks', label: 'Tasks', icon: 'clipboard' },
  { path: '/admin/sites', label: 'Branches', icon: 'building' },
  { path: '/admin/activity', label: 'Activity', icon: 'history' },
  { path: '/admin/app', label: 'App control', icon: 'phone' },
  { path: '/settings', label: 'Account', icon: 'settings' },
];

/** The owner app: the four daily screens in the dock, everything else one tap further under More. */
export function OwnerLayout({ children }: { children: ReactNode }) {
  const pathname = usePath();
  const content = useArrival(pathname);
  const [more, setMore] = useState(false);
  const route = ownerTabs.findIndex((tab) => tab.path === pathname || tab.also?.includes(pathname));
  const current = route < 0 ? ownerTabs.length : route;
  const [active, press] = usePressed(pathname, current);
  const pending = useAdminRequests('pending').data?.counts.pending ?? 0;
  useEffect(() => { setMore(false); }, [pathname]);
  const items: DockItem[] = [
    ...ownerTabs.map((tab) => ({
      label: tab.label, icon: tab.icon, href: tab.path,
      ...(tab.path === '/admin/requests' && pending > 0 ? { dot: true, announce: `Requests, ${pending} waiting` } : {}),
    })),
    { label: 'More', icon: 'more', onPress: () => setMore(true) },
  ];
  return <div className="app"><div className="app-surface">
    <PullToRefresh />
    <main ref={content} className="content" id="main-content">{children}</main>
    <Dock items={items} active={more ? ownerTabs.length : active} current={current} onPick={(index) => { if (index < ownerTabs.length) press(index); }} />
    {more && <Dialog label="More" onClose={() => setMore(false)}>
      <div className="section-heading"><h2>More</h2><button type="button" className="icon-button" onClick={() => setMore(false)} aria-label="Close"><Icon name="close" /></button></div>
      <nav className="more-grid" aria-label="More screens">{ownerMore.map((item) => <Link key={item.path} href={item.path} aria-current={pathname.startsWith(item.path) ? 'page' : undefined} onClick={() => { if (pathname === item.path) setMore(false); }}>
        <Icon name={item.icon} size={24} />{item.label}
      </Link>)}</nav>
    </Dialog>}
  </div></div>;
}
