// Rewind service worker:
//  * makes the app installable + work offline
//  * adds COOP/COEP headers so the page is cross-origin isolated (GitHub Pages can't set headers),
//    which lets the multi-threaded Stockfish build use SharedArrayBuffer.
const CACHE = 'rewind-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

function isolate(res) {
  if (!res || res.status === 0 || res.type === 'opaque') return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // APIs go straight to network
  const cacheFirst = url.pathname.includes('/engine/') || url.pathname.endsWith('openings.json');
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (cacheFirst) {
      const hit = await cache.match(req);
      if (hit) return isolate(hit);
    }
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return isolate(res);
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (hit) return isolate(hit);
      if (req.mode === 'navigate') {
        const shell = await cache.match(new URL('./', self.location).href);
        if (shell) return isolate(shell);
      }
      throw err;
    }
  })());
});
