'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { backTo } from '../back';
import FlashText from '../motion/FlashText';
import { useSwipeBack } from '../motion/useSwipeBack';
import Icon from './Icon';

/** The large screen title. Dock screens have no back control; nested screens pass `backHref`, which also enables edge swipe back. */
export default function PageHeader({ title, action, backHref }: { title: string; action?: ReactNode; backHref?: string }) {
  const router = useRouter();
  useSwipeBack(backHref);
  return <header className="page-header">
    {backHref && <button type="button" data-android-back className="icon-button back" onClick={() => backTo(backHref, router)} aria-label="Back"><Icon name="arrow" size={22} /></button>}
    {backHref && action && <div className="header-action">{action}</div>}
    <FlashText as="h1" text={title} />
    {!backHref && action && <div className="header-action">{action}</div>}
  </header>;
}
