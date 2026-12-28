const CACHE = 'x-batch-shell-v1';
const BASE_PATH = '/';
const PRECACHE_ASSETS = [];
const SHELL = Array.from(new Set([
  BASE_PATH,
  `${BASE_PATH}manifest.webmanifest`,
  `${BASE_PATH}favicon.svg`,
  `${BASE_PATH}icon.svg`,
  `${BASE_PATH}icon-maskable.svg`,
  ...PRECACHE_ASSETS,
]));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/__xbatch_') || url.pathname === BASE_PATH + 'rising.json') return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(async (response) => {
      if (response.ok) await (await caches.open(CACHE)).put(BASE_PATH, response.clone());
      return response;
    }).catch(() => caches.match(BASE_PATH)));
    return;
  }
  event.respondWith(caches.match(request).then(async (cached) => {
    if (cached) return cached;
    const byPath = url.search ? undefined : await caches.match(url.pathname);
    if (byPath) return byPath;
    const response = await fetch(request);
    if (response.ok) {
      await (await caches.open(CACHE)).put(request, response.clone());
    }
    return response;
  }));
});
