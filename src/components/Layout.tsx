'use client';

import { animate, useMotionValue, useMotionValueEvent } from 'motion/react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { dockSlots, type DockSlot } from '../adaptive/dock-slots';
import { DECELERATION, VelocityTracker, applyRubberBand, nearest, project, springFromResponse } from '../motion/physics';
import { useMotionPreference } from '../motion/use-motion-preference';
import { useInbox } from '../messages-data';
import InstallHint from './InstallHint';
import Icon from './Icon';
import WorkspaceIcon, { type WorkspaceName } from './WorkspaceIcon';
import PullToRefresh from './PullToRefresh';
import Tour, { startTour, type TourStep } from './Tour';

const tabs: { path: string; label: string; icon: WorkspaceName }[] = [
  { path: '', label: 'Home', icon: 'home' },
  { path: '/attendance', label: 'Attendance', icon: 'clock' },
  { path: '/requests', label: 'Requests', icon: 'history' },
  { path: '/tasks', label: 'Tasks', icon: 'clipboard' },
  { path: '/settings', label: 'Profile', icon: 'user' },
];

/** The first-run guide: a few stops, one sentence each, so the app never needs a manual. */
const APP_TOUR: TourStep[] = [
  { title: 'Welcome to Studio99', body: 'A quick look around. It takes under a minute, and you can skip it at any time.' },
  { target: 'tab-attendance', title: 'Clock in and out', body: 'Open Attendance when you arrive and when you leave. A quick selfie confirms it is you, and your hours add up on their own.' },
  { target: 'home-requests', title: 'Your requests at a glance', body: 'Leave and work-from-home requests waiting, approved or declined. Tap a number to see them.' },
  { target: 'tab-requests', title: 'Ask for time off', body: 'Request leave or a day working from home here. Your manager’s answer shows up in the same place.' },
  { target: 'tab-tasks', title: 'Your tasks', body: 'Work your manager has given you. Mark each one done as you finish it.' },
  { target: 'tab-profile', title: 'Pay, targets and help', body: 'Your pay, sales targets, devices and help live in Profile. You can take this tour again from there.' },
];

/** The capsule snapping between tabs: fast, with a touch of bounce. */
const PILL = springFromResponse(0.28, 0.86);
const LOCK = 10;
/** The furthest the pill can be pulled past the first or last tab. */
const OVERSCRUB = 16;

function isActive(path: string, activePath: string) {
  if (path === '') return activePath === '/' || activePath === '/messages';
  return activePath.startsWith(path) || (path === '/settings' && activePath.startsWith('/admin')) || (path === '/attendance' && activePath === '/history');
}

export default function Layout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname().replace(/\/$/, '') || '/';
  const prefix = pathname.startsWith('/preview') ? '/preview' : '';
  const activePath = pathname.replace(prefix, '') || '/';
  const routeIndex = tabs.findIndex((tab) => isActive(tab.path, activePath));
  // The pill moves on the press, not when the next route finishes loading; the route then confirms it.
  const [pressed, setPressed] = useState<{ index: number; from: string } | null>(null);
  const activeIndex = pressed && pressed.from === pathname ? pressed.index : routeIndex;
  // A dot on Home tells people a message is waiting, whichever screen they are on.
  const unread = useInbox(!prefix).data?.unread ?? 0;
  const hrefFor = (index: number) => !prefix && index === 0 ? '/?home' : `${prefix}${tabs[index].path}` || '/';

  // "Take the tour" in Profile links to Home with ?tour; start it once Home has drawn, then tidy the address.
  useEffect(() => {
    if (activePath !== '/' || !new URLSearchParams(window.location.search).has('tour')) return;
    const t = window.setTimeout(() => { window.history.replaceState(null, '', window.location.pathname); startTour('app'); }, 600);
    return () => window.clearTimeout(t);
  }, [activePath]);

  const dock = useRef<HTMLElement>(null);
  const track = useRef<HTMLSpanElement>(null);
  const { spring } = useMotionPreference();

  // The pill is one full-width shape clipped to the current tab, so moving it only repaints: no layout per frame.
  const center = useMotionValue(0);
  const width = useMotionValue(0);
  const geometry = useRef({ slots: [] as DockSlot[], trackWidth: 0, radius: 24, grow: 2.35, minimum: 44 });
  // The open tab is wider than the others, so where each tab sits depends on which one is open. Worked out from the
  // track width instead of read from the page, because the columns are still easing over when the capsule sets off.
  const slotsFor = (open: number) => {
    const { trackWidth, grow, minimum } = geometry.current;
    return dockSlots(tabs.length, open, trackWidth, grow, minimum);
  };
  const layout = useRef(activeIndex);
  layout.current = activeIndex;
  const clipFor = (c: number, w: number) => {
    const { trackWidth, radius } = geometry.current;
    const half = w / 2;
    return `inset(0 ${trackWidth - c - half}px 0 ${c - half}px round ${radius}px)`;
  };
  // Written straight to the element on every center/width change and after every measure. A motion-value style
  // binding drops the first placement in the Android WebView (it lands before the binding subscribes), which left
  // the pill unclipped across the whole dock until the first tab switch.
  const indicator = useRef<HTMLSpanElement>(null);
  const paint = () => { if (indicator.current) indicator.current.style.clipPath = clipFor(center.get(), width.get()); };
  useMotionValueEvent(center, 'change', paint);
  useMotionValueEvent(width, 'change', paint);
  const heading = useRef(-2); // the tab the pill was last sent to

  const measure = () => {
    const nav = dock.current;
    const rail = track.current;
    if (!nav || !rail) return;
    const origin = rail.getBoundingClientRect();
    geometry.current.trackWidth = origin.width;
    geometry.current.radius = origin.height / 2 || 24;
    const style = getComputedStyle(nav);
    geometry.current.grow = parseFloat(style.getPropertyValue('--tab-open')) || 2.35;
    geometry.current.minimum = parseFloat(style.getPropertyValue('--hit')) || 44;
    geometry.current.slots = slotsFor(layout.current);
  };

  // Between two tabs the pill takes an in-between width, so scrubbing past a wide tab grows it smoothly.
  // Past either end it squashes against the edge: the outer edge holds still while the pill narrows.
  const widthAt = (c: number) => {
    const { slots } = geometry.current;
    const first = slots[0], last = slots[slots.length - 1];
    if (c < first.center) return first.width - 2 * (first.center - c);
    if (c > last.center) return last.width - 2 * (c - last.center);
    if (c <= slots[0].center) return slots[0].width;
    for (let i = 0; i < slots.length - 1; i++) {
      const a = slots[i], b = slots[i + 1];
      if (c <= b.center) return a.width + ((c - a.center) / (b.center - a.center)) * (b.width - a.width);
    }
    return slots[slots.length - 1].width;
  };

  const sendTo = (index: number, velocity = 0) => {
    heading.current = index;
    const slot = slotsFor(index)[index];
    if (!slot) return;
    animate(center, slot.center, { ...spring(PILL), velocity });
    animate(width, slot.width, spring(PILL));
  };

  useLayoutEffect(() => {
    measure();
    const slot = geometry.current.slots[activeIndex];
    if (slot) { center.jump(slot.center); width.jump(slot.width); heading.current = activeIndex; }
    paint();
    // Placed once before paint; route changes animate below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeIndex >= 0 && heading.current !== activeIndex && scrub.current.phase !== 'scrubbing') sendTo(activeIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex]);

  useEffect(() => {
    const nav = dock.current;
    const surface = nav?.parentElement;
    if (!nav || !surface || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      surface.style.setProperty('--dock-height', `${nav.offsetHeight}px`);
      if (scrub.current.phase === 'scrubbing') return;
      measure();
      const slot = slotsFor(heading.current)[heading.current];
      if (slot) { center.jump(slot.center); width.jump(slot.width); }
      paint();
    });
    observer.observe(nav);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scrubbing: slide along the dock and the pill follows; let go to switch tabs. A tap still just follows the link.
  const scrub = useRef({ phase: 'idle' as 'idle' | 'pending' | 'scrubbing', id: -1, startX: 0, startY: 0, lockX: 0, origin: 0, shown: -1 });
  const tracker = useRef(new VelocityTracker());
  const justScrubbed = useRef(false);

  const show = (index: number) => {
    const nav = dock.current;
    if (!nav || scrub.current.shown === index) return;
    scrub.current.shown = index;
    // Written to the DOM, not state: this changes many times a second.
    if (index < 0) delete nav.dataset.scrub;
    else nav.dataset.scrub = String(index);
  };

  const endScrub = (event: ReactPointerEvent<HTMLElement>, released: boolean) => {
    const s = scrub.current;
    if (event.pointerId !== s.id) return;
    const wasScrubbing = s.phase === 'scrubbing';
    s.phase = 'idle';
    s.id = -1;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    show(-1);
    if (!wasScrubbing) return;
    justScrubbed.current = true;
    window.setTimeout(() => { justScrubbed.current = false; }, 0);
    // A cancelled touch goes back to where it was; a release lands where the slide was heading.
    if (!released) { sendTo(activeIndex); return; }
    const velocity = tracker.current.get().x;
    const centers = geometry.current.slots.map((slot) => slot.center);
    const index = centers.indexOf(nearest(center.get() + project(velocity, DECELERATION.fast), centers));
    sendTo(index, velocity);
    if (index !== routeIndex) { setPressed({ index, from: pathname }); router.push(hrefFor(index)); }
  };

  const scrubHandlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || event.ctrlKey) return;
      const s = scrub.current;
      if (s.phase === 'scrubbing' && event.currentTarget.hasPointerCapture(s.id)) return;
      Object.assign(s, { phase: 'pending', id: event.pointerId, startX: event.clientX, startY: event.clientY });
      tracker.current.reset();
      tracker.current.add(event.clientX, event.clientY);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const s = scrub.current;
      if (event.pointerId !== s.id || s.phase === 'idle') return;
      tracker.current.add(event.clientX, event.clientY);
      if (s.phase === 'pending') {
        const dx = event.clientX - s.startX;
        const dy = event.clientY - s.startY;
        if (Math.hypot(dx, dy) < LOCK) return;
        if (Math.abs(dx) <= Math.abs(dy)) { s.phase = 'idle'; s.id = -1; return; }
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { s.phase = 'idle'; s.id = -1; return; }
        measure();
        center.stop();
        width.stop();
        s.phase = 'scrubbing';
        s.lockX = event.clientX;
        s.origin = center.get();
      }
      const { slots } = geometry.current;
      // Past the first and last tab it resists, moving at most OVERSCRUB px, and squashes so it never leaves the dock.
      const c = applyRubberBand(s.origin + event.clientX - s.lockX, slots[0].center, slots[slots.length - 1].center, OVERSCRUB);
      center.set(c);
      width.set(widthAt(c));
      const centers = slots.map((slot) => slot.center);
      show(centers.indexOf(nearest(c, centers)));
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => endScrub(event, true),
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => endScrub(event, false),
    onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => { if (event.target === event.currentTarget) endScrub(event, false); },
    onClickCapture: (event: ReactMouseEvent<HTMLElement>) => { if (justScrubbed.current) { event.preventDefault(); event.stopPropagation(); } },
  };

  return <div className="app"><div className="app-surface">
    <InstallHint />
    <PullToRefresh />
    <main className="content" id="main-content">{children}</main>
    <nav ref={dock} className="tabbar" aria-label="Main navigation" data-active={activeIndex} {...scrubHandlers}>
      <span ref={track} className="tab-track" aria-hidden="true"><span ref={indicator} className="tab-indicator" style={{ clipPath: 'inset(0 100% 0 0)' }} /></span>
      {tabs.map((tab, index) => {
        const active = index === activeIndex;
        return <Link key={tab.label} href={hrefFor(index)} data-tour={`tab-${tab.label.toLowerCase()}`} className={`tab${active ? ' active' : ''}`} aria-label={index === 0 && unread > 0 ? `Home, ${unread} new ${unread === 1 ? 'message' : 'messages'}` : tab.label} aria-current={index === routeIndex ? 'page' : undefined} draggable={false}
          onClick={(event) => { if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setPressed({ index, from: pathname }); }}>
          <span className="tab-icon">{active ? <Icon name={tab.icon === 'history' ? 'calendar' : tab.icon} size={22} /> : <WorkspaceIcon name={tab.icon} />}{index === 0 && unread > 0 && <i className="tab-dot" aria-hidden="true" />}</span><span className="tab-label">{tab.label}</span>
        </Link>;
      })}
    </nav>
    <Tour id="app" steps={APP_TOUR} autoStart={!prefix && activePath === '/'} />
  </div></div>;
}
