'use client';

import { useLayoutEffect } from 'react';
import { usePathname } from 'next/navigation';
import { iosMode, isPhoneApp, isSandboxSite } from '../phone-app';

/** Parts of the website that are not the app: the owner's web dashboard, the public landing page and the previews. */
const WEBSITE = /^\/(dashboard|welcome|preview)(\/|$)/;

/** Inside the Android or iPhone app, keeps to the app's own screens and turns off web-page habits such as selecting labels. */
export default function AppShellOnly() {
  const pathname = usePathname();
  const native = isPhoneApp();
  useLayoutEffect(() => { if (native) document.documentElement.setAttribute('data-native', ''); }, [native]);
  // A full load, because the dashboard has its own stylesheet.
  useLayoutEffect(() => { if (native && WEBSITE.test(pathname) && !(isSandboxSite() && pathname.startsWith('/preview'))) window.location.replace('/'); }, [native, pathname]);
  // An employee's code works once, so ask iOS not to clear the saved sign-in when the phone runs low on space.
  useLayoutEffect(() => { if (iosMode() === 'app') void navigator.storage?.persist?.().catch(() => {}); }, []);
  return null;
}
