// Service worker: keeps the app shell in a versioned cache so local and computer games
// work offline. Pages and files are fetched network-first (a deploy shows up on the next
// load) and the cache is the fallback; /api/* and other origins are never touched.
// Bump VERSION when SHELL changes; activate deletes caches of older versions.
const VERSION = 'v1';
const CACHE = 'checkers-shell-' + VERSION;
const SHELL = [
  './',
  'vendor/qr.js',
  'vendor/qr-scan.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png',
];
const NAV_TIMEOUT_MS = 3500; // slow network: show the cached page instead of waiting

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('checkers-shell-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Which requests the worker answers: same-origin GETs outside /api/.
function handles(req) {
  if (req.method !== 'GET') return false;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return false;
  return !(url.pathname === '/api' || url.pathname.startsWith('/api/'));
}

// Fetch and refresh the cache. Redirected responses are not stored: a browser refuses
// them as the answer to a navigation.
function fromNetwork(req, key) {
  return fetch(req).then(async (res) => {
    if (res.ok && res.type === 'basic' && !res.redirected) { const c = await caches.open(CACHE); await c.put(key, res.clone()); }
    return res;
  });
}

async function respond(req) {
  const nav = req.mode === 'navigate';
  // Every page of the app is index.html with a hash route, so navigations share one cache entry.
  const key = nav ? new URL('./', self.registration.scope).href : req;
  const net = fromNetwork(req, key);
  net.catch(() => {}); // handled below; avoids an unhandled rejection after a timeout
  try {
    return await (nav ? Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), NAV_TIMEOUT_MS))]) : net);
  } catch (err) {
    const hit = await caches.match(key, { ignoreSearch: nav });
    return hit || net; // no cached copy: keep waiting for the network (or fail with its error)
  }
}

self.addEventListener('fetch', (e) => {
  if (handles(e.request)) e.respondWith(respond(e.request));
});
