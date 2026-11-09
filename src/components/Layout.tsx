'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import InstallHint from './InstallHint';
import Icon, { type IconName } from './Icon';

const tabs: { path: string; label: string; icon: IconName }[] = [
  { path: '', label: 'Home', icon: 'home' },
  { path: '/attendance', label: 'Attendance', icon: 'clock' },
  { path: '/requests', label: 'Requests', icon: 'history' },
  { path: '/tasks', label: 'Tasks', icon: 'clipboard' },
  { path: '/settings', label: 'Profile', icon: 'user' },
];

function isActive(path: string, activePath: string) {
  if (path === '') return activePath === '/';
  return activePath.startsWith(path) || (path === '/settings' && activePath.startsWith('/admin')) || (path === '/attendance' && activePath === '/history');
}

export default function Layout({ children }: { children: ReactNode }) {
  const pathname = usePathname().replace(/\/$/, '') || '/';
  const prefix = pathname.startsWith('/preview') ? '/preview' : '';
  const activePath = pathname.replace(prefix, '') || '/';
  const activeIndex = tabs.findIndex((tab) => isActive(tab.path, activePath));
  const dock = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = dock.current;
    const surface = nav?.parentElement;
    if (!nav || !surface || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => surface.style.setProperty('--dock-height', `${nav.offsetHeight}px`));
    observer.observe(nav);
    return () => observer.disconnect();
  }, []);
  return <div className="app"><div className="app-surface">
    <InstallHint />
    <main className="content" id="main-content">{children}</main>
    <nav ref={dock} className="tabbar" aria-label="Main navigation" data-active={activeIndex}>
      <span className="tab-track" aria-hidden="true"><span className="tab-indicator" /></span>
      {tabs.map((tab, index) => {
        const href = `${prefix}${tab.path}` || '/';
        const active = index === activeIndex;
        return <Link key={tab.label} href={href} className={`tab${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined}>
          <span className="tab-icon"><Icon name={tab.icon} size={22} /></span><span className="tab-label">{tab.label}</span>
        </Link>;
      })}
    </nav>
  </div></div>;
}
