'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import FlashText from '../motion/FlashText';
import { useSwipeBack } from '../motion/useSwipeBack';
import Icon from './Icon';
import AttendanceAnimation, { type Illustration } from './AttendanceAnimation';

/** Left-aligned screen title. Tab screens have no back control; nested screens pass `backHref`, which also enables edge swipe back. */
export default function PageHeader({ title, action, backHref, illustration }: { illustration?: Illustration; title: string; action?: ReactNode; backHref?: string }) {
  useSwipeBack(backHref);
  return <header className="page-header">
    {backHref && <Link className="icon-button back" href={backHref} aria-label="Back"><Icon name="arrow" size={22} /></Link>}
    {illustration && <AttendanceAnimation kind={illustration} />}
    <FlashText as="h1" text={title} />
    {action && <div className="header-action">{action}</div>}
  </header>;
}
