import type { IconName } from './components/Icon';

export interface InstallStep { icon: IconName; title: string; hint: string }

const OPEN: InstallStep = { icon: 'home', title: 'Open Studio99 from your Home Screen', hint: 'Type your code there. It works once, so keep it for the app.' };

/**
 * How to put Studio99 on the Home Screen from this browser. Safari 26 moved Share behind its ••• button on iPhone and
 * added the Open as Web App switch. A page opened inside another app (WhatsApp, Instagram) cannot install at all.
 */
export function installSteps(ua: string, ios = true): InstallStep[] {
  if (!ios) {
    return [
      { icon: 'phone', title: 'Open this page on an iPhone', hint: 'Use Safari. It then shows how to add Studio99 to the Home Screen.' },
      { icon: 'building', title: 'On Android?', hint: 'Use the Studio99 Android app. The salon owner can give it to you.' },
    ];
  }
  if (!/Safari\//.test(ua)) {
    return [
      { icon: 'share', title: 'Open this page in Safari', hint: 'You are inside another app. Look for Open in Safari or the compass in its menu.' },
      { icon: 'check', title: 'Follow the steps there', hint: 'This page then shows how to add Studio99 to your Home Screen.' },
    ];
  }
  const safari = /CriOS|FxiOS|EdgiOS|OPT\//.test(ua) ? 0 : Number(ua.match(/Version\/(\d+)/)?.[1] ?? 0);
  const iphone = /iPhone|iPod/.test(ua);
  const share: InstallStep = iphone && safari >= 26
    ? { icon: 'more', title: 'Tap the three dots, then Share', hint: 'They are beside the address. If you see the Share button already, tap that.' }
    : { icon: 'share', title: 'Tap Share', hint: iphone && safari ? 'At the bottom of Safari.' : 'Beside the address.' };
  return [
    share,
    { icon: 'addSquare', title: 'Tap Add to Home Screen', hint: 'Scroll down to find it. It may be under View More.' },
    { icon: 'check', title: 'Tap Add', hint: safari >= 26 ? 'Keep Open as Web App on.' : 'It is at the top right.' },
    OPEN,
  ];
}
