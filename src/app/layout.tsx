import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import Providers from '../components/Providers';
import { launchScript } from '../launch';
import { CURRENT_BUILD, recoveryScript } from '../recovery-script';
import { themeScript } from '../theme-script';

const recovery = process.env.NODE_ENV === 'production' ? recoveryScript(CURRENT_BUILD) : '';
// The Android build only. The website and the dashboard start as they always have.
const launch = process.env.NEXT_PUBLIC_BUNDLED === '1' ? launchScript : '';

export const metadata: Metadata = {
  title: 'Studio99',
  description: 'Your day at Studio99. Clock in with a selfie at your workplace.',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Studio99' },
  icons: { icon: [{ url: '/favicon.ico', sizes: '48x48' }, { url: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }], apple: '/apple-touch-icon-180x180.png' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#ffffff', colorScheme: 'light' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }} />{launch && <script dangerouslySetInnerHTML={{ __html: launch }} />}{recovery && <script dangerouslySetInnerHTML={{ __html: recovery }} />}</head><body><Providers>{children}</Providers></body></html>;
}
