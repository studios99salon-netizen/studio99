'use client';

import { useRouter } from 'next/navigation';
import { backTo } from '../back';
import type { ReactNode } from 'react';
import FlashText from '../motion/FlashText';
import { useSwipeBack } from '../motion/useSwipeBack';
import Icon from './Icon';
import AttendanceAnimation, { type Illustration } from './AttendanceAnimation';

/** Left-aligned screen title. Tab screens have no back control; nested screens pass `backHref`, which also enables edge swipe back. */
export default function PageHeader({ title, action, backHref, illustration }: { illustration?: Illustration; title: string; action?: ReactNode; backHref?: string }) {
  const router = useRouter();
  useSwipeBack(backHref);
  return <header className="page-header">
    {backHref && <button type="button" data-android-back className="icon-button back" onClick={() => backTo(backHref, router)} aria-label="Back"><Icon name="arrow" size={22} /></button>}
    {illustration && <AttendanceAnimation kind={illustration} />}
    <FlashText as="h1" text={title} />
    {action && <div className="header-action">{action}</div>}
  </header>;
}
