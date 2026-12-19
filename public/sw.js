// GroupSave service worker (research R11). The app is a SPA shell: cache the shell and the
// hashed assets as they load, so every page opens with no network. API calls are never cached;
// money writes go through the IndexedDB outbox instead.
const CACHE = 'groupsave-v1'
const SHELL = '/'

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([SHELL, '/manifest.webmanifest', '/favicon.svg'])))
  self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('groupsave-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin) return
  if (url.pathname.startsWith('/_serverFn') || url.pathname.startsWith('/api/')) return

  // Pages: network first (fresh deploys), fall back to the cached shell offline.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) void caches.open(CACHE).then((c) => c.put(SHELL, res.clone()))
          return res
        })
        .catch(() => caches.match(SHELL)),
    )
    return
  }

  // Hashed build assets never change: cache first, fill the cache as they load.
  if (url.pathname.startsWith('/assets/') || /\.(png|svg|webmanifest|css|js)$/.test(url.pathname)) {
    e.respondWith(
      caches.match(req).then((hit) =>
        hit ??
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone()
            e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)))
          }
          return res
        }),
      ),
    )
  }
})
