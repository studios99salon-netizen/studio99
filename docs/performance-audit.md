# Performance audit · 6 November 2026

The requested Mobbin-style stack is already implemented where it benefits this attendance app. The reference UI is preserved.

| Area | Decision |
| --- | --- |
| Next.js App Router, React, Turbopack, Tailwind | Already installed and used in the production build. |
| Prerendering and prefetching | Already enabled. UI routes are built ahead of time; Next links prefetch production routes. |
| Hashed JavaScript/CSS | Already served with a one-year immutable cache header. |
| Attendance data | Existing SWR cache is isolated per account and reused between screens. |
| Motion | Use the lightweight `motion/react-m` entry point; load the full layout/gesture features after hydration. Existing transform/opacity transitions and reduced-motion support remain. |
| Camera | Split the camera UI into an on-demand chunk. MediaPipe and its model still load only after check-in starts. |
| Admin selfies | Fetch only when a thumbnail approaches the viewport. Disconnect observers, abort unfinished fetches, and revoke blob URLs when leaving the screen. |
| Reference avatars | Use explicitly sized 1x/2x sources, asynchronous decoding, and lazy loading below the fold. The small profile portrait remains eager. |
| Service worker | Keep the offline page/model cache; register after page load during idle time, with a Safari/WebView fallback. Private API responses remain outside this cache. |
| Hosting | Keep the existing Cloudflare configuration. Changing to Vercel would add migration work without a demonstrated bottleneck. No hosting deployment was performed in this audit. |
| Server image optimization | Not introduced for a few tiny public avatars and authenticated blob photos. A new optimizer endpoint would complicate the static export and native bundle. |
| Rendering containment | Not applied to short screens or camera/dialog containers. Visible-only admin photo fetching addresses the material off-screen work. |
| Video, Mux, Lottie, analytics, custom font, permanent will-change | Not needed for this workflow; no extra packages or tracking scripts added. |

## Build-size comparison

These are sums of separately gzipped JavaScript files referenced by script tags in the generated route HTML. They are build estimates, not measured network transfers or load times. Deferred animation/camera chunks are excluded and still download when needed. The legacy `noModule` polyfill is excluded from the modern-browser figures.

| Route | Before, gzip bytes | After, gzip bytes | Reduction |
| --- | ---: | ---: | ---: |
| Preview home, all script tags | 244,417 | 211,939 | 13.3% |
| Attendance, all script tags | 244,664 | 212,129 | 13.3% |
| Preview home, modern scripts | 204,790 | 172,312 | 15.9% |
| Attendance, modern scripts | 205,037 | 172,502 | 15.9% |

## Verification and limits

The Next/Turbopack production build and TypeScript checks passed. Eleven existing API tests and four visibility-loading regression tests passed. The regression checks cover off-screen deferral, one request per thumbnail, cancellation, and the fallback without IntersectionObserver. Browser checks cover the responsive image attributes, navigation, task-dialog behavior, and console errors.

Brotli negotiation, HTTP version, edge location, cache hit rates, and real-user load times require measurement against the deployed HTTPS application. Localhost does not verify those production properties. No end-to-end camera capture or large real attendance dataset was used for this audit.
