// Offline page only. Pages, course files and messages are never stored on the device.
const CACHE = 'aiu-offline-v1'
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/offline.html', '/icon-192.png'])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k)
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(async () => (await caches.match('/offline.html')) || Response.error()))
  } else if (new URL(e.request.url).pathname === '/icon-192.png') {
    e.respondWith(fetch(e.request).catch(async () => (await caches.match('/icon-192.png')) || Response.error()))
  }
})
