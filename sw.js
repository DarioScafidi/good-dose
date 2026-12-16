// Good Dose: service worker.
// Shell: cache con versione nel nome (stale-while-revalidate).
// feed.json e channels.json: rete prima, cache come ripiego.
// Nulla di YouTube (o di altri domini) passa da qui.
const VERSION = 'v1';
const SHELL = `gooddose-shell-${VERSION}`;
const DATA = 'gooddose-data';
const SHELL_FILES = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('gooddose-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(req, key) {
  const cache = await caches.open(DATA);
  try {
    const res = await fetch(req, { cache: 'no-store' });
    if (res.ok) await cache.put(key, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  }
}

async function shellFirst(req, event) {
  const cache = await caches.open(SHELL);
  const key = req.mode === 'navigate' ? './' : req;
  const hit = await cache.match(key, { ignoreSearch: req.mode === 'navigate' });
  const update = fetch(req)
    .then((res) => {
      if (res.ok && res.type === 'basic') cache.put(key, res.clone());
      return res;
    })
    .catch(() => null);
  if (hit) {
    event.waitUntil(update);
    return hit;
  }
  return (await update) || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // YouTube & co.: mai in cache
  const scope = new URL(self.registration.scope);
  const rel = url.pathname.slice(scope.pathname.length);
  if (rel === 'feed.json' || rel === 'channels.json') {
    e.respondWith(networkFirst(req, new URL(rel, scope).href));
    return;
  }
  e.respondWith(shellFirst(req, e));
});
