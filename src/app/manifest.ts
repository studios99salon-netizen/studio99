import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Studio99 Attendance', short_name: 'Attendance',
    description: 'Check in with a selfie to be marked present.',
    start_url: '/', display: 'standalone', orientation: 'portrait',
    background_color: '#f4f3ef', theme_color: '#f4f3ef',
    icons: [
      { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
      { src: '/maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
