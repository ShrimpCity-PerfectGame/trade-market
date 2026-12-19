// Trade Market's offline copy. Rules:
//   files under assets/ never change once named (the name carries a hash): answered from the saved copy;
//   everything else (the page itself, the data files): asked from the network first, so a visitor online
//     always gets the newest values, and the saved copy is used only when the network does not answer;
//   /api/ (the PC copy's own answers, which include the owner's teams) and other sites: never saved,
//     except the fonts, so the installed app looks right offline.
const CACHE = 'trade-market-1'
const MAX_SAVED = 600

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())
))

const save = async (req, res) => {
  if (!res || !(res.ok || res.type === 'opaque')) return
  const cache = await caches.open(CACHE)
  await cache.put(req, res)
  const keys = await cache.keys()
  if (keys.length > MAX_SAVED) await Promise.all(keys.slice(0, keys.length - MAX_SAVED + 100).map((k) => cache.delete(k)))
}
const savedFirst = async (req) => {
  const hit = await caches.match(req)
  if (hit) return hit
  const res = await fetch(req)
  save(req, res.clone())
  return res
}
const networkFirst = async (req) => {
  try {
    const res = await fetch(req)
    save(req, res.clone())
    return res
  } catch (err) {
    const hit = await caches.match(req) || (req.mode === 'navigate' && await caches.match(new URL('./', self.registration.scope).href))
    if (hit) return hit
    throw err
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) {
    if (url.hostname === 'fonts.gstatic.com') e.respondWith(savedFirst(req))
    else if (url.hostname === 'fonts.googleapis.com') e.respondWith(networkFirst(req))
    return
  }
  if (url.pathname.startsWith('/api/')) return
  e.respondWith(url.pathname.includes('/assets/') ? savedFirst(req) : networkFirst(req))
})
