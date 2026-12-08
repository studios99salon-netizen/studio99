// Stamped by scripts/copy-mediapipe.mjs with a hash of the model files; do not edit by hand.
const MODEL_CACHE = 'studio99-model-a3d1e153bdfa';
const OFFLINE_CACHE = 'studio99-offline-v2';
const OFFLINE_PAGE = '/offline.html';
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const response = await fetch(OFFLINE_PAGE, { cache: 'reload' });
    if (!response.ok) throw new Error('Could not cache the offline page');
    const cache = await caches.open(OFFLINE_CACHE);
    // Static hosting can redirect /offline.html to /offline/. Navigations need a fresh response.
    await cache.put(OFFLINE_PAGE, new Response(response.body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  // Old offline pages and face model files go: a new MODEL_CACHE name means the files changed (see copy-mediapipe.mjs).
  const stale = (key) => key.startsWith('workbox-')
    || (key.startsWith('studio99-offline-') && key !== OFFLINE_CACHE)
    || (key.startsWith('studio99-model-') && key !== MODEL_CACHE);
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter(stale).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/mediapipe/') || url.pathname.startsWith('/models/')) {
    event.respondWith(caches.open(MODEL_CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    }));
  } else if (event.request.mode === 'navigate') {
    // Leave Next's versioned HTML, RSC payloads and scripts to the network/browser cache.
    event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE_PAGE, { cacheName: OFFLINE_CACHE })));
  }
});
