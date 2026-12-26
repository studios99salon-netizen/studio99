'use client';

import { useBlueScreen } from '../blue-screen';
import { tourWaiting } from '../employee-tour';
import Wordmark from './Wordmark';

/** Between the last sign-up question and the tour, which opens on another page: stay blue, so nothing flashes. */
function BlueWait() {
  useBlueScreen();
  return <div role="status" aria-label="Opening Studio 99" className="sign-in blue-page"><div className="sign-in-top"><Wordmark /></div></div>;
}

/** Shared by the root route and session gates before we know which screen to show. */
export default function SessionLoading() {
  if (tourWaiting()) return <BlueWait />;
  return <div role="status" aria-label="Opening Studio 99"
    style={{ minHeight: '100svh', display: 'grid', placeItems: 'center', background: 'var(--bg, #ffffff)' }}>
    <Wordmark />
  </div>;
}
