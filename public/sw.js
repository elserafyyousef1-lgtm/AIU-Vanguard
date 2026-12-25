// 1. The "no internet" page. Pages, course files and messages are never stored on the device.
// 2. Notifications of the installed app: they arrive here also while the site is closed.
const CACHE = 'aiu-offline-v3'
const ICON = '/icon-192.png'
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/offline.html', ICON])).then(() => self.skipWaiting()))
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
  } else if (new URL(e.request.url).pathname === ICON) {
    e.respondWith(fetch(e.request).catch(async () => (await caches.match(ICON)) || Response.error()))
  }
})

const pages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })
// Apple takes the permission back from a site that receives something and shows nothing.
const APPLE = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Android/.test(navigator.userAgent)

// Is there a page in front of the person whose bell is awake? Not every page has one (a shared post, a study page).
const bellAwake = async () => {
  const ask = (p) => new Promise((done) => {
    const line = new MessageChannel()
    line.port1.onmessage = () => done(true)
    setTimeout(() => done(false), 900)
    p.postMessage({ type: 'aiu-bell' }, [line.port2])     // answered in lib/notificationStore.ts
  })
  return (await Promise.all((await pages()).filter((p) => p.visibilityState === 'visible').map(ask))).some(Boolean)
}

self.addEventListener('push', (e) => e.waitUntil((async () => {
  let n = {}
  try { n = e.data.json() } catch { /* show the plain one */ }
  // The site is open in front of the person: the bell in it moves and rings, a second one would be too much.
  if (!APPLE && await bellAwake()) return
  await self.registration.showNotification(n.title || 'AIU Vanguard', {
    body: n.body || 'You have a new notification.',
    icon: n.icon || ICON,
    badge: '/badge-96.png',                       // the small white mark in Android's status bar
    image: n.image,
    tag: n.tag || n.id, renotify: !!(n.tag || n.id) && n.again !== false,
    silent: !!n.silent,                           // "Sound" is off in the person's settings
    timestamp: n.at || Date.now(),
    dir: 'auto',
    actions: n.button ? [{ action: 'open', title: n.button }] : [],
    data: { id: n.id, url: n.url || '/dashboard' },
  })
  // The number on the app's icon = how many are waiting in the list.
  const waiting = (await self.registration.getNotifications()).length
  if (waiting && self.navigator.setAppBadge) await self.navigator.setAppBadge(waiting).catch(() => {})
})()))

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const { id, url: to } = e.notification.data || {}
  const url = new URL(to || '/dashboard', self.location.origin)
  if (url.origin !== self.location.origin) return
  e.waitUntil((async () => {
    // The app is already open: bring it forward and let it go there itself, without loading everything again.
    for (const p of await pages()) {
      try { await p.focus(); p.postMessage({ type: 'aiu-open', id, url: url.pathname + url.search + url.hash }); return } catch { /* the next one */ }
    }
    if (id) url.searchParams.set('n', id)         // the page marks it as read (components/ui/ServiceWorker.tsx)
    await self.clients.openWindow(url.href)
  })())
})
