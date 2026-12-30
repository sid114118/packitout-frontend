// Conservative PWA App-Shell Service Worker for Zeepzy
// Caches Vite static assets & index.html shell so Counter POS opens offline.
// NEVER intercepts API calls (/shops, /orders, /auth, etc.) or SSE streams.

const CACHE_NAME = 'zeepzy-app-shell-v1';
const SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/favicon-96.png',
  '/zeepzy-icon-192.png',
  '/zeepzy-icon-512.png',
];

const API_PATH_PREFIXES = [
  '/shops/',
  '/orders',
  '/parchis',
  '/auth/',
  '/admin/',
  '/master-products',
  '/public/',
  '/shop-events/',
  '/user-events/',
  '/rider-events/',
  '/notifications',
  '/complaints',
  '/reviews',
  '/campaigns',
  '/brands',
  '/ranking-config',
  '/coin-config',
  '/missed-searches',
  '/product-requests',
  '/rider',
  '/users',
  '/ping',
  '/upload-parchi',
  '/extract-parchi',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('zeepzy-app-shell-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache or intercept API or SSE traffic
  if (API_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    return;
  }

  // Navigation requests (HTML shell): Network-first with cached fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match('/index.html');
          return cached || caches.match('/');
        })
    );
    return;
  }

  // Vite hashed bundles (/assets/*) and static icons: Cache-first + background cache fill
  if (url.pathname.startsWith('/assets/') || SHELL_URLS.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
  }
});
