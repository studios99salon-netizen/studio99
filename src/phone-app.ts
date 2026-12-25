import { Capacitor } from '@capacitor/core';

/**
 * How this page is open on an iPhone or iPad: `app` from its Home Screen icon, `browser` in Safari or another browser,
 * null on everything else. Worked out before the first paint by theme-script.ts.
 */
export function iosMode(): 'app' | 'browser' | null {
  const mode = typeof document === 'undefined' ? null : document.documentElement.getAttribute('data-ios');
  return mode === 'app' || mode === 'browser' ? mode : null;
}

/** Studio99 as an app: the Android app, or the iPhone one on the Home Screen. Both keep to the app's own screens. */
export const isPhoneApp = () => Capacitor.isNativePlatform() || iosMode() === 'app';

/** The iPhone address opened on anything but an iPhone (theme-script.ts). It shows only that an iPhone is needed. */
export const isWrongDevice = () => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-wrong-device');

/** iphone.salon99.studio: the link staff add to an iPhone's Home Screen. In a browser it only shows how to do that. */
export const isIphoneSite = () => typeof location !== 'undefined' && location.hostname.startsWith('iphone.');

/**
 * Temporary (December 2026): the owner checks the employee screens on an iPhone at iphone.salon99.studio/preview/,
 * without a code. Sample data, but the real camera and location on Attendance. Set to false to close it.
 */
export const SANDBOX_OPEN: boolean = true;
export const isSandboxSite = () => SANDBOX_OPEN && isIphoneSite();
