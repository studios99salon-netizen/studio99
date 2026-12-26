'use client';

import type { CSSProperties } from 'react';

export type IconName = 'home' | 'clock' | 'history' | 'settings' | 'arrow' | 'menu' | 'moreCircle' | 'chevron' | 'bell' | 'pin' | 'camera' | 'scan' | 'check' | 'sun' | 'user' | 'logout' | 'calendar' | 'fingerprint' | 'shield' | 'close' | 'folder' | 'laptop' | 'note' | 'message' | 'touch' | 'doc' | 'notes' | 'more' | 'chevronDown' | 'flash' | 'plus' | 'alarm' | 'clipboard' | 'dotsV' | 'minus' | 'locate' | 'chevronLeft' | 'moon' | 'mail' | 'building' | 'phone' | 'badge' | 'help' | 'lock' | 'info' | 'share' | 'addSquare';

const paths: Record<IconName, React.ReactNode> = {
  // share, addSquare, menu and moreCircle are drawn after the buttons Safari shows on an iPhone (InstallGuide).
  share: <><path d="M12 14.5v-12M8.5 6 12 2.5 15.5 6" /><path d="M8.5 9H7a2.5 2.5 0 0 0-2.5 2.5V19A2.5 2.5 0 0 0 7 21.5h10a2.5 2.5 0 0 0 2.5-2.5v-7.5A2.5 2.5 0 0 0 17 9h-1.5" /></>,
  moreCircle: <><circle cx="12" cy="12" r="9.5" /><circle cx="7.7" cy="12" r=".7" fill="currentColor" /><circle cx="12" cy="12" r=".7" fill="currentColor" /><circle cx="16.3" cy="12" r=".7" fill="currentColor" /></>,
  addSquare: <><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8.5v7M8.5 12h7" /></>,
  touch: <><path d="M9.5 13V5.5a1.5 1.5 0 0 1 3 0V11m0-1a1.5 1.5 0 0 1 3 0v1.5m0-.5a1.5 1.5 0 0 1 3 0v3.5a6 6 0 0 1-6 6h-1.2a5 5 0 0 1-3.9-1.9l-2.6-3.3a1.5 1.5 0 0 1 2.3-1.9L9.5 15" /><path d="M6.6 7.5a4.5 4.5 0 1 1 8.8 0" /></>,
  doc: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 3v18m3.5-13H16m-3.5 4H16" /></>,
  notes: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6m-6 4h6m-6 4h3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  alarm: <><circle cx="12" cy="13" r="7.5" /><path d="M12 9.5V13l2.5 2M5 3.5 2.5 6M19 3.5 21.5 6M7 19.5 5.5 21M17 19.5l1.5 1.5" /></>,
  clipboard: <><rect x="5" y="4" width="14" height="17" rx="2.5" /><path d="M9 4V3h6v1M9 10h6M9 14h4" /></>,
  dotsV: <><circle cx="12" cy="5.5" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="18.5" r="1" fill="currentColor" /></>,
  locate: <><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2.5" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3" /></>,
  chevronLeft: <path d="m15 5-7 7 7 7" />,
  menu: <path d="M3.5 6h17M3.5 12h17M3.5 18h11" />,
  more: <><circle cx="5.5" cy="12" r=".8" fill="currentColor" /><circle cx="12" cy="12" r=".8" fill="currentColor" /><circle cx="18.5" cy="12" r=".8" fill="currentColor" /></>,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  flash: <><path d="M7 3h10v3.5l-2 3.5v11H9V10L7 6.5Z" /><path d="M7 6.5h10M12 13v3" /></>,
  folder: <><path d="M3 7V4h7l2 3h9v3M3 10h19l-4 10H2Z" /></>,
  laptop: <><rect x="4" y="3" width="16" height="13" rx="1" /><path d="M2 19h20v-3H2Zm8-12h4" /></>,
  note: <><path d="M4 3h16v14h-9l-5 4v-4H4Z" /><path d="M8 7h8M8 11h5" /></>,
  message: <><path d="M21 11a9 9 0 0 1-9 9H3l1.5-5A9 9 0 1 1 21 11Z" /><path d="M8 11h.01M12 11h.01M16 11h.01" /></>,
  home: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5h4" /></>,
  history: <><path d="M5 3h14v18l-3-2-4 2-4-2-3 2Z" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
  settings: <><path d="m9 3-.7 2.5-2 .9-2.3-.7-2 3.5 1.7 1.8v2L2 15l2 3.4 2.3-.6 2 .9L9 21h4l.7-2.3 2-.9 2.3.6 2-3.4-1.7-2v-2L20 9.2l-2-3.5-2.3.7-2-.9L13 3Z" transform="translate(1)" /><circle cx="12" cy="12" r="3" /></>,
  arrow: <path d="m14 6-6 6 6 6" />,
  chevron: <path d="m9 5 7 7-7 7" />,
  bell: <><path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5ZM10 21h4" /><path d="M12 2v2" /></>,
  pin: <><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
  camera: <><path d="M8 6 9.5 3h5L16 6h5v14H3V6Z" /><circle cx="12" cy="12.5" r="4" /></>,
  scan: <><path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5" /><rect x="7" y="7" width="10" height="10" rx="1" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
  logout: <><path d="M9 4H4v16h5m6-13 5 5-5 5m-6-5h11" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 2v6m10-6v6M3 11h18m-14 4h3m4 0h3" /></>,
  fingerprint: <><path d="M8 12V7a4 4 0 0 1 8 0v4m-5 3V7a1 1 0 0 1 2 0v9m-5-4-2-2a2 2 0 0 0-3 2l5 8c1 2 3 3 5 3 4 0 7-3 7-7v-3a2 2 0 0 0-4 0v3M5 7a7 7 0 0 1 14-1" /></>,
  shield: <><path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6Z" /><path d="m8 12 3 3 5-6" /></>,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" />,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 6.5 8.5 6.5 8.5-6.5" /></>,
  building: <><path d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17M3 21h18" /><path d="M9 7h1m4 0h1m-6 4h1m4 0h1m-6 4h1m4 0h1M10 21v-3h4v3" /></>,
  phone: <><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M10.5 18.5h3" /></>,
  badge: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 16a3 3 0 0 1 6 0m3-6h3m-3 3h3" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" /></>,
  lock: <><rect x="4.5" y="10.5" width="15" height="10.5" rx="2" /><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5M12 14.5v2.5" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5h.01" /></>,
};

export default function Icon({ name, size = 18, style }: { name: IconName; size?: number; style?: CSSProperties }) {
  return <svg data-icon={name} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}>{paths[name]}</svg>;
}
