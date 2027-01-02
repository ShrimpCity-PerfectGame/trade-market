// Trade Market's offline copy. Rules:
//   the page is kept only together with every script and style file it names (one release, all three themes),
//     so the saved page can always start. keepRelease() does this after the visit has settled, and only then
//     clears the release before it;
//   files under assets/ never change once named (the name carries a hash): answered from the saved copy;
//   everything else (the data files and icons): asked from the network first, so a visitor online always gets
//     the newest values, and the saved copy is used only when the network does not answer;
//   /api/ (the PC copy's own answers, which include the owner's teams) and other sites: never saved,
//     except the fonts, so the installed app looks right offline.
const CACHE = 'trade-market-1'      // renaming it empties every visitor's offline copy until their next visit
const MAX_SAVED = 600               // player, pick and other data files; what the app needs to open is not counted
const SCOPE = self.registration.scope

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(
  // only this site's own copies: other sites can share the host, and with it this list of names
  caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith('trade-market-') && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())
))

const isAsset = (url) => url.pathname.includes('/assets/')
const isData = (url) => url.origin === self.location.origin && url.pathname.includes('/data/')
// 'once' = never changes, 'fresh' = ask the network first, null = not ours to answer
function kindOf(url) {
  if (url.hostname === 'fonts.gstatic.com') return 'once'
  if (url.hostname === 'fonts.googleapis.com') return 'fresh'
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return null
  return isAsset(url) ? 'once' : 'fresh'
}

// The address an answer is saved under. A data file is asked for with the build time in its address
// (?v=, see snapshot.js); it is saved without it, so a refresh replaces the old copy instead of adding one.
function keyOf(address) {
  const url = new URL(address)
  url.hash = ''
  if (isData(url)) url.search = ''
  return url.href
}
// The first version of this file saved data with the build time still in the address. Until the newer copy is in,
// those answer too, the latest one first. The page can tell how old an answer is from the address it came from.
async function find(address) {
  const cache = await caches.open(CACHE), key = keyOf(address)
  const hit = await cache.match(key, { ignoreVary: true })
  return hit || !isData(new URL(key)) ? hit : (await cache.matchAll(key, { ignoreSearch: true, ignoreVary: true })).pop()
}

// What the app cannot open without. The limit on saved files never removes these: the page, its files and fonts, and
// the data files outside the asset/ folders (names, the scorecard, and each format's rankings, market and trades:
// about 15). So a long visit, or weeks of player pages, never pushes out what the app needs to open offline.
const needed = (address) => address === SCOPE || /\/assets\/|\/app\/|manifest\.webmanifest|\/data\/(?!asset\/)[^/]+(?:\/[^/]+)?$|^https:\/\/fonts\.g/.test(address)

let trimming = null                 // one clean-up at a time: two at once would each remove a share
const trim = (cache) => trimming || (trimming = (async () => {
  const keys = (await cache.keys()).filter((k) => !needed(k.url))
  if (keys.length > MAX_SAVED) await Promise.all(keys.slice(0, keys.length - MAX_SAVED + 100).map((k) => cache.delete(k)))
})().finally(() => { trimming = null }))

// An error page, or a login page some networks answer with, must not be saved as a script or a data file.
const isPage = (res) => /text\/html/.test(res.headers.get('content-type') || '')
const save = async (address, res) => {
  if (!res || !(res.ok || res.type === 'opaque') || isPage(res)) return
  const cache = await caches.open(CACHE)
  await cache.put(keyOf(address), res)
  await trim(cache)
}

const savedFirst = async (e) => {
  const hit = await find(e.request.url)
  if (hit) return hit
  const res = await fetch(e.request)
  e.waitUntil(save(e.request.url, res.clone()).catch(() => {}))
  return res
}
const networkFirst = async (e) => {
  try {
    const res = await fetch(e.request)
    e.waitUntil(save(e.request.url, res.clone()).catch(() => {}))
    return res
  } catch (err) {
    const hit = await find(e.request.url)
    if (hit) return hit
    throw err
  }
}

// Opening a page. With no connection, any address at the top level gets the saved page. A share link (p/<id>/)
// goes to that player inside the app, and any other address to the start: the page names its files from the
// top level, so it cannot be answered further down.
const open = async (req) => {
  try { return await fetch(req) } catch (err) {
    const page = await find(SCOPE)
    if (!page) throw err
    const rest = req.url.slice(SCOPE.length).split(/[?#]/)[0]
    if (!rest.includes('/')) return page
    const share = /^p\/([A-Za-z0-9-]+)\/?$/.exec(rest)
    return Response.redirect(SCOPE + (share ? '#/p/' + encodeURIComponent(share[1].replace(/-/g, ':')) : ''), 302)
  }
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return
  const kind = kindOf(new URL(e.request.url))
  if (!kind) return
  e.respondWith(e.request.mode === 'navigate' ? open(e.request) : kind === 'once' ? savedFirst(e) : networkFirst(e))
})

// Save the page and all its files as one release. The page goes in last, so a connection that drops half way
// leaves the copy from before, which is complete.
async function keepRelease(cache) {
  const page = await fetch(SCOPE)
  const names = page.ok ? (await page.clone().text()).match(/assets\/[\w.-]+\.(?:js|css)/g) : null
  if (!names) return                // not the site's page
  const files = [...new Set(names)].map((name) => new URL(name, SCOPE).href)
  await Promise.all(files.map(async (file) => {
    if (await cache.match(file, { ignoreVary: true })) return
    const res = await fetch(file)
    if (!res.ok || isPage(res)) throw new Error(`${file}: ${res.status}`)
    await cache.put(file, res)
  }))
  await cache.put(SCOPE, page)
  const old = (await cache.keys()).filter((k) => isAsset(new URL(k.url)) && !files.includes(k.url))
  await Promise.all(old.map((k) => cache.delete(k)))
}

const built = (address) => Number((/[?&]v=(\d+)/.exec(address) || [])[1] || 0)        // when a data file's values were built

// The page says which files this visit used (install.js), once it has settled. Those that came before this
// worker was in charge, as on a first visit, are saved now, and before the page: a saved page has its values.
async function keep(used) {
  const cache = await caches.open(CACHE)
  await Promise.all(used.map(async (address) => {
    const url = new URL(address)
    if (!kindOf(url) || isAsset(url) || url.pathname.endsWith('/sw.js')) return
    const hit = await cache.match(keyOf(address), { ignoreVary: true })
    if (hit && (!isData(url) || built(hit.url) >= built(address))) return
    try { await save(address, await fetch(address)) } catch { /* saved the next time it is used */ }
  }))
  await keepRelease(cache)
  // data the first version of this file saved under ?v= addresses goes once a newer copy of the same file is in
  const saved = (await cache.keys()).filter((k) => isData(new URL(k.url))).reverse()
  const have = new Set(saved.filter((k) => k.url === keyOf(k.url)).map((k) => k.url))
  for (const k of saved) {
    const key = keyOf(k.url)
    if (k.url === key) continue
    if (have.has(key)) await cache.delete(k)
    have.add(key)
  }
}
// One at a time: two at once could each clear files the other's page needs.
let keeping = Promise.resolve()
self.addEventListener('message', (e) => {
  if (e.data && Array.isArray(e.data.keep)) e.waitUntil(keeping = keeping.then(() => keep(e.data.keep)).catch(() => {}))
})
