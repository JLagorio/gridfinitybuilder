/*
 * Gridfit's service worker: the app keeps working offline after one visit.
 * The build writes it to dist/sw.js with the list of the build's files filled in
 * (scripts/pwa.ts); `vite dev` never registers it.
 *
 * - Install: every file of this build goes into the cache. Files an earlier version
 *   already cached with the same content are kept, not fetched again. The rest are
 *   checked with the server, so what the page has just downloaded isn't downloaded
 *   again (an unchanged file answers 304 from the browser's HTTP cache).
 * - Pages: from the network when it answers, so an online visit always gets the
 *   latest deploy; the cached page when offline (or when the network is too slow).
 * - The build's other files: from the cache.
 * - Only this build's own files go into the app cache, never responses seen while running,
 *   so a cached page and the chunks it loads always belong to the same version.
 * - A new version waits until the page asks it to take over (the "Reload" button),
 *   then drops the files only the old version needed.
 * - Prepared exports have a separate, temporary cache: their named download URLs
 *   return the finished file for an hour, including ordinary page navigations.
 *
 * Share links keep the whole project in the URL's #hash, which never reaches a
 * service worker: every link gets the same page, and the page reads its own hash.
 */

const PRECACHE = /* PRECACHE */ [];
const VERSION = /* VERSION */ 'dev';
const CACHE = 'gridfit-precache';
// Also defined in lib/downloads.ts, which the static service worker cannot import.
const DOWNLOAD_CACHE = 'gridfit-downloads-v1';
const DOWNLOAD_PATH = '__gridfit_downloads/';
const DOWNLOAD_AGE = 60 * 60 * 1000;
/** How long a page request waits for the network before the cached page is used (ms). */
const NETWORK_WAIT = 4000;

const base = new URL('./', self.location.href);
const downloadBase = new URL(DOWNLOAD_PATH, base);
const entries = PRECACHE.map(([path, rev]) => {
  const url = new URL(path, base).href;
  return { url, key: `${url}${url.includes('?') ? '&' : '?'}__rev=${rev}` };
});
/** File URL → its cache key (the URL plus its content hash). */
const keyOf = new Map(entries.map((e) => [e.url, e.key]));

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

async function precache() {
  const cache = await caches.open(CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  await Promise.all(
    entries
      .filter((e) => !have.has(e.key))
      .map(async (e) => {
        const res = await fetch(new Request(e.url, { cache: 'no-cache' }));
        if (!res.ok) throw new Error(`Gridfit offline cache: ${e.url} answered ${res.status}`);
        // A redirected response can't answer a page request; store a plain copy.
        await cache.put(e.key, res.redirected ? new Response(await res.blob(), { headers: res.headers }) : res);
      }),
  );
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set(entries.map((e) => e.key));
      const cache = await caches.open(CACHE);
      for (const req of await cache.keys()) if (!keep.has(req.url)) await cache.delete(req);
      for (const name of await caches.keys()) if (name.startsWith('gridfit-') && name !== CACHE && name !== DOWNLOAD_CACHE) await caches.delete(name);
      await expireDownloads(await caches.open(DOWNLOAD_CACHE));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (msg?.type === 'skip-waiting') self.skipWaiting();
  else if (msg?.type === 'download-support' && event.ports[0]) event.ports[0].postMessage({ downloads: true });
  // "Is this script part of your version?": how a page tells whether it already runs this version.
  else if (msg?.type === 'has' && event.ports[0]) {
    event.ports[0].postMessage({ has: keyOf.has(new URL(msg.url, base).href), version: VERSION });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' && req.method !== 'HEAD') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(base.href)) return;
  // A download must never reach the page fallback, even after its bytes expire.
  if (isDownload(url)) {
    // Vite's advertised HTTP transport remains authoritative if this worker claims
    // a page after it published a file. Its directory HEAD probe must reach it too.
    if (url.searchParams.get('transport') === 'http' || (req.method === 'HEAD' && url.pathname === downloadBase.pathname)) return;
    event.respondWith(download(req));
    return;
  }
  if (req.method !== 'GET') return;
  if (req.mode === 'navigate') {
    event.respondWith(page(req, url));
    return;
  }
  const key = keyOf.get(url.href);
  if (key) event.respondWith(cached(key, req));
});

function isDownload(url) {
  return url.origin === downloadBase.origin && url.pathname.startsWith(downloadBase.pathname);
}

async function expireDownloads(cache) {
  const now = Date.now();
  for (const req of await cache.keys()) {
    if (!isDownload(new URL(req.url))) continue;
    const res = await cache.match(req);
    const created = Number(res?.headers.get('x-gridfit-download-created'));
    if (!Number.isFinite(created) || created <= 0 || now - created > DOWNLOAD_AGE) await cache.delete(req);
  }
}

async function download(req) {
  const cache = await caches.open(DOWNLOAD_CACHE);
  await expireDownloads(cache);
  // Match by URL so a HEAD request can read the GET response stored by the page.
  const res = await cache.match(req.url);
  if (!res) return new Response(req.method === 'HEAD' ? null : 'This export is no longer available. Return to Gridfit and regenerate the file.', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
  return req.method === 'HEAD' ? new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers }) : res;
}

async function cached(key, req) {
  return (await caches.match(key)) ?? fetch(req);
}

/** Network first, with a time limit; then the cached file, or the app's page. */
async function page(req, url) {
  const network = fetch(req).then((res) => (res.status >= 500 ? Promise.reject(new Error(`${res.status}`)) : res));
  network.catch(() => {});
  try {
    const res = await Promise.race([network, new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT, null))]);
    if (res) return res;
  } catch {
    // Offline, or the server failed: the cached copy below.
  }
  const own = `${url.origin}${url.pathname}`;
  const key = keyOf.get(own) ?? keyOf.get(base.href);
  return (key && (await caches.match(key))) || network;
}
