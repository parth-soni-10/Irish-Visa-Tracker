/*
 * Minimal service worker for the installed PWA.
 *
 * It deliberately has no fetch handler and no Cache Storage: pages, scripts,
 * styles and data always go to the network, so the next deployment is visible
 * on the next load. Older versions cached the shell and assets; those caches
 * are deleted when this version activates.
 */
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(cacheNames => Promise.all(cacheNames.map(name => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
