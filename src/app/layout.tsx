import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import Providers from '../components/Providers';
import { themeScript } from '../theme-script';
import '../generated.css';

export const metadata: Metadata = {
  title: 'Studio99 Attendance',
  description: 'Your day at Studio99. Clock in with a selfie at your workplace.',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Attendance' },
  icons: { icon: '/favicon.svg', apple: '/apple-touch-icon-180x180.png' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: [{ media: '(prefers-color-scheme: light)', color: '#ffffff' }, { media: '(prefers-color-scheme: dark)', color: '#060c20' }] };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head><body><Providers>{children}</Providers></body></html>;
}
