'use client';

import { useLayoutEffect } from 'react';
import { usePathname } from 'next/navigation';
import { Capacitor } from '@capacitor/core';

/** Parts of the website that are not the app: the owner's web dashboard, the public landing page and the previews. */
const WEBSITE = /^\/(dashboard|welcome|preview)(\/|$)/;

/** Inside the Android app, keeps to the app's own screens and turns off web-page habits such as selecting labels. */
export default function AppShellOnly() {
  const pathname = usePathname();
  const native = Capacitor.isNativePlatform();
  useLayoutEffect(() => { if (native) document.documentElement.setAttribute('data-native', ''); }, [native]);
  // A full load, because the dashboard has its own stylesheet.
  useLayoutEffect(() => { if (native && WEBSITE.test(pathname)) window.location.replace('/'); }, [native, pathname]);
  return null;
}
