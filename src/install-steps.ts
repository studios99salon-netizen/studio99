import type { IconName } from './components/Icon';

/** `app` is Studio99's own icon, as it looks on the Home Screen. */
export interface InstallStep { icon: IconName | 'app'; title: string; hint: string }

const OPEN: InstallStep = { icon: 'app', title: 'Open Studio99 from your Home Screen', hint: 'Type your code there. It works once, so keep it for the app.' };

/** Safari's version, which is also the iOS version from 26 on. Null in other browsers. */
export function safariVersion(ua: string): number | null {
  return /CriOS|FxiOS|EdgiOS|OPT\//.test(ua) || !/Safari\//.test(ua) ? null : Number(ua.match(/Version\/(\d+)/)?.[1]) || null;
}

/**
 * How to put Studio99 on the Home Screen from this browser, as Apple's iPhone User Guide has it. The first tap moves:
 * - iOS 27: the Page Menu button, three lines inside the address bar on its left.
 * - iOS 26: the More button, three dots on the right of the address.
 * - iOS 18 and older, and the Bottom and Top tab layouts of 26 and 27: the Share button itself.
 * A page opened inside another app (WhatsApp, Instagram) cannot install at all.
 */
export function installSteps(ua: string): InstallStep[] {
  if (!/Safari\//.test(ua)) {
    return [
      { icon: 'share', title: 'Open this page in Safari', hint: 'You are inside another app. Look for Open in Safari or the compass in its menu.' },
      { icon: 'check', title: 'Follow the steps there', hint: 'This page then shows how to add Studio99 to your Home Screen.' },
    ];
  }
  const safari = safariVersion(ua);
  const iphone = /iPhone|iPod/.test(ua);
  const orShare = ', or tap Share if you see it.';
  const first: InstallStep[] = iphone && safari && safari >= 27
    ? [{ icon: 'menu', title: 'Tap the three lines', hint: `At the left end of the address bar${orShare}` }, { icon: 'share', title: 'Tap Share', hint: 'Near the top of the menu.' }]
    : iphone && safari === 26
    ? [{ icon: 'moreCircle', title: 'Tap the three dots', hint: `On the right of the address${orShare}` }, { icon: 'share', title: 'Tap Share', hint: 'In the menu that opens.' }]
    : [{ icon: 'share', title: 'Tap Share', hint: iphone && safari ? 'In the bar at the bottom of Safari.' : 'Beside the address.' }];
  return [
    ...first,
    { icon: 'addSquare', title: 'Tap Add to Home Screen', hint: safari && safari >= 26 ? 'Tap View More first if you don’t see it.' : 'Scroll down the list to find it.' },
    { icon: 'check', title: 'Tap Add', hint: safari && safari >= 26 ? 'Keep Open as Web App on.' : 'It is at the top right.' },
    OPEN,
  ];
}

/** Screen size in points, short side first. Safari never says which iPhone it is, and several models share a size. */
const MODELS: Record<string, string> = {
  '375x667': 'iPhone SE',
  '414x896': 'iPhone 11 or 11 Pro Max',
  '390x844': 'iPhone 12, 13, 14, 16e or 17e',
  '428x926': 'iPhone 12 Pro Max, 13 Pro Max or 14 Plus',
  '393x852': 'iPhone 14 Pro, 15, 15 Pro or 16',
  '430x932': 'iPhone 14 Pro Max, 15 Plus, 15 Pro Max or 16 Plus',
  '402x874': 'iPhone 16 Pro, 17, 17 Pro or 18 Pro',
  '420x912': 'iPhone Air',
  '440x956': 'iPhone 16 Pro Max, 17 Pro Max or 18 Pro Max',
};

/** “iPhone 14 Pro, 15, 15 Pro or 16 · iOS 27”. A size it cannot place (375 × 812 is also a zoomed Pro Max) is “iPhone”. */
export function describeIphone(ua: string, screen: { width: number; height: number }): string {
  const size = [screen.width, screen.height].sort((a, b) => a - b).join('x');
  const version = safariVersion(ua);
  return [MODELS[size] ?? 'iPhone', version && `iOS ${version}`].filter(Boolean).join(' · ');
}

/** What iphone.salon99.studio shows on anything that is not an iPhone. */
export function wrongDeviceSteps(ua: string): { title: string; steps: InstallStep[] } {
  const apple = /iPad|Macintosh/.test(ua);
  return {
    title: apple ? 'Open this on your iPhone' : 'Use an Apple device to open Studio99 here',
    steps: [
      { icon: 'phone', title: 'This address opens only on an iPhone', hint: 'Open iphone.salon99.studio in Safari on the iPhone.' },
      ...(apple ? [] : [{ icon: 'building', title: 'Using an Android phone?', hint: 'Use the Studio99 Android app. The salon owner can give it to you.' } as InstallStep]),
    ],
  };
}
