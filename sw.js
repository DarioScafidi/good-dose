// Good Dose: service worker.
// Shell: rete prima (timeout breve) con ripiego sulla cache versionata,
// così le correzioni arrivano alla prima apertura.
// feed.json e channels.json: rete prima, cache come ripiego.
// Nulla di YouTube (o di altri domini) passa da qui.
const VERSION = 'v3';
const SHELL_TIMEOUT_MS = 2500;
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

async function shellNetworkFirst(req, event) {
  const cache = await caches.open(SHELL);
  const nav = req.mode === 'navigate';
  const key = nav ? new URL('./', self.registration.scope).href : req;
  const net = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(key, res.clone());
    return res;
  });
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), SHELL_TIMEOUT_MS); });
  try {
    return await Promise.race([net, late]);
  } catch {
    const hit = await cache.match(key, { ignoreSearch: nav });
    if (hit) {
      event.waitUntil(net.catch(() => null)); // la rete lenta aggiorna comunque la cache
      return hit;
    }
    try {
      return await net;
    } catch {
      return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  } finally {
    clearTimeout(timer);
  }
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
  e.respondWith(shellNetworkFirst(req, e));
});
