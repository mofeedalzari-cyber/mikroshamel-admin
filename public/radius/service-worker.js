'use strict';
// Retire previous app-shell caches; keep the authenticated panel network-only.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith('mikroshamel-radius-')) await caches.delete(key);
  }
  await self.clients.claim();
})()));
