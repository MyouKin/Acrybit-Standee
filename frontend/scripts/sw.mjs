// The build script injects shell. Prefix by scope to avoid touching other applications on this origin.
const base = self.registration.scope
const prefix = 'acrybit-shell:' + new URL(base).pathname + ':'
const name = prefix + shell.version
const publicFiles = new Set(shell.files.map(file => new URL(file, base).href))
self.addEventListener('install', event => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(name)
      // Force fresh manifests on upgrade, even behind a host's static-file HTTP cache.
      await cache.addAll(
        [...publicFiles].map(url => new Request(url, { cache: 'reload', credentials: 'omit' })),
      )
    })(),
  )
})
self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== name) await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})
self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || request.headers.has('range')) return
  const url = shell.standalone && request.url === base ? new URL('index.html', base).href : request.url
  if (!publicFiles.has(url)) return
  event.respondWith(
    (async () => {
      const cache = await caches.open(name)
      return (await cache.match(url)) || fetch(request)
    })(),
  )
})
