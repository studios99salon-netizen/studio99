import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';

// One id per build, from the commit being built (the same in every build worker). It is inlined in the page and
// served as /version.json, so an app that stays open, such as the Android app resumed from the background, can see
// that a newer deploy is live and reload itself (src/components/VersionCheck.tsx).
const BUILD_ID = (() => {
  try { return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
})();

const config: NextConfig = {
  // Prerender each App Router route, keeping the existing Worker API and native bundle.
  output: 'export',
  // Not random, so the same commit always builds the same files and phones download only what changed.
  generateBuildId: () => BUILD_ID,
  trailingSlash: true,
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  poweredByHeader: false,
  // Keep the development overlay from covering mobile navigation in previews.
  devIndicators: false,
  turbopack: {
    // Human's package exports resolve to its Node build (which needs tfjs-node) during prerendering, and its
    // subpath exports are malformed. Always use the self-contained browser bundle; it only loads on the client.
    resolveAlias: { '@vladmandic/human': './node_modules/@vladmandic/human/dist/human.esm.js' },
  },
  ...(process.env.NODE_ENV === 'development' ? {
    async rewrites() {
      return [{ source: '/api/:path*', destination: 'http://127.0.0.1:8787/api/:path*' }];
    },
  } : {}),
};

export default (phase: string): NextConfig => {
  if (phase === PHASE_PRODUCTION_BUILD) writeFileSync('public/version.json', `${JSON.stringify({ build: BUILD_ID })}\n`);
  return config;
};
