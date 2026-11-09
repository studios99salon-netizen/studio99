import type { NextConfig } from 'next';

const config: NextConfig = {
  // Prerender each App Router route, keeping the existing Worker API and native bundle.
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  poweredByHeader: false,
  // Keep the development overlay from covering mobile navigation in previews.
  devIndicators: false,
  ...(process.env.NODE_ENV === 'development' ? {
    async rewrites() {
      return [{ source: '/api/:path*', destination: 'http://127.0.0.1:8787/api/:path*' }];
    },
  } : {}),
};

export default config;
