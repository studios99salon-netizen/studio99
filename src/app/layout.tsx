import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import Providers from '../components/Providers';
import { CURRENT_BUILD, recoveryScript } from '../recovery-script';
import { themeScript } from '../theme-script';

const recovery = process.env.NODE_ENV === 'production' ? recoveryScript(CURRENT_BUILD) : '';

export const metadata: Metadata = {
  title: 'Studio99 Attendance',
  description: 'Your day at Studio99. Clock in with a selfie at your workplace.',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Attendance' },
  icons: { icon: [{ url: '/favicon.ico', sizes: '48x48' }, { url: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }], apple: '/apple-touch-icon-180x180.png' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#f4f3ef', colorScheme: 'light' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }} />{recovery && <script dangerouslySetInnerHTML={{ __html: recovery }} />}</head><body><Providers>{children}</Providers></body></html>;
}
