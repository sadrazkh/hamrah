const files = __FILES__
const prefix = 'hamrah-shell-'
const name = prefix + '__VERSION__'
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(name)
      .then((cache) => cache.addAll(files.map((path) => new Request(path, { cache: 'reload' })))),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== name) await caches.delete(key)
      }
      await self.clients.claim()
    })(),
  )
})
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  if (!files.includes(path)) return
  event.respondWith(
    (async () => {
      const cache = await caches.open(name)
      return (await cache.match(path)) || fetch(event.request)
    })(),
  )
})
self.addEventListener('message', (event) => {
  // Only the update button sends this. Without it, a new version starts once every tab is closed.
  if (event.data === 'use-new-version') return event.waitUntil(self.skipWaiting())
  if (event.data !== 'check-shell') return
  event.waitUntil(
    (async () => {
      const cache = await caches.open(name)
      const keys = new Set((await cache.keys()).map((req) => new URL(req.url).pathname))
      event.ports[0].postMessage(files.every((path) => keys.has(path)))
    })(),
  )
})
