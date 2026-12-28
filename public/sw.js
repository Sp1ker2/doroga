// The whole site is put into the phone at the first visit: the second one may be without any connection.
const FILES = ['./'] /* filled in by the build */
const NAME = 'doroga-app-dev'
const CITIES = 'doroga-cities' // kept by the page, never cleaned here

addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(NAME)
  await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))
  await skipWaiting()
})()))
addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const key of await caches.keys()) if (key !== NAME && key !== CITIES) await caches.delete(key)
  await clients.claim()
})()))
addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/cities/')) return
  // First from the phone: with a dying connection, waiting for the network is worse than an old version.
  e.respondWith((async () => (await caches.match(e.request, { cacheName: NAME, ignoreSearch: true, ignoreVary: true })) ?? (e.request.mode === 'navigate' ? await caches.match('./', { cacheName: NAME, ignoreVary: true }) : null) ?? fetch(e.request))())
})
