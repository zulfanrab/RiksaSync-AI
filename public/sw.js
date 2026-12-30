// AksaraSync AI - Service Worker v13 (Safe Chunk Cache Guard, Network-Only /api/* & /version.json, Preserve AI Model Cache)
const CACHE_NAME = 'aksarasync-v13';
const PRESERVED_CACHES = new Set([CACHE_NAME, 'aksarasync-scanner-models-v1']);
const STATIC_ASSETS = ['/', '/index.html', '/logo-AksaraSyncAI.png', '/custom-notification.mp3'];

// ── Install: pre-cache static assets ──────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

// ── Activate: purge old caches (keep active app cache & offline AI model cache) ──
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !PRESERVED_CACHES.has(k)).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function isCodeOrBinaryAssetRequest(request, url) {
  const dest = request.destination;
  if (dest === 'script' || dest === 'style' || dest === 'worker' || dest === 'sharedworker') {
    return true;
  }
  return /\.(?:m?js|css|wasm|onnx|json)(?:\?.*)?$/i.test(url.pathname);
}

// ── Fetch: bypass /api/* & /sw.js, network-first for HTML, guarded cache-first for static ──
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // NEVER cache API requests, version check manifest, or the service worker script itself
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js' || url.pathname === '/version.json') return;

  // Network-First for HTML/Navigation requests to ensure app gets latest version
  if (event.request.mode === 'navigate' || event.request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.ok && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => {
          return caches.match(event.request).then((cached) => {
            return cached || caches.match('/index.html') || new Response('Offline', { status: 503 });
          });
        })
    );
    return;
  }

  // Cache-First for static assets (JS, CSS, Images, WASM) with HTML-poisoning guard
  const expectsAsset = isCodeOrBinaryAssetRequest(event.request, url);
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) {
        const cachedType = (cached.headers.get('content-type') || '').toLowerCase();
        // Jangan pernah melayani HTML palsu yang tersimpan di cache untuk file JS/CSS/WASM!
        if (!expectsAsset || !cachedType.includes('text/html')) {
          return cached;
        }
        caches.open(CACHE_NAME).then((cache) => cache.delete(event.request)).catch(() => {});
      }
      return fetch(event.request)
        .then((response) => {
          const respType = (response.headers.get('content-type') || '').toLowerCase();
          if (expectsAsset && respType.includes('text/html')) {
            // Chunk lama sudah tidak ada di deploy terbaru -> kembalikan 404 asli agar app auto-reload!
            return new Response('Asset chunk outdated', { status: 404, statusText: 'Not Found' });
          }
          if (response && response.ok && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => new Response('Offline', { status: 503 }));
    })
  );
});

// ── Push: terima notifikasi dari server walau app tertutup ─────────────────
self.addEventListener('push', (event) => {
  let data = { title: 'AksaraSync AI', body: 'Ada pembaruan baru.', url: '/' };

  try {
    if (event.data) {
      data = { ...data, ...event.data.json() };
    }
  } catch (e) {
    if (event.data) data.body = event.data.text();
  }

  const options = {
    body: data.body,
    icon: '/logo-AksaraSyncAI.png',
    badge: '/logo-AksaraSyncAI.png',
    sound: '/custom-notification.mp3',
    tag: data.tag || 'aksarasync-notif',   // group notifikasi sejenis
    renotify: true,                         // selalu bunyi walau tag sama
    requireInteraction: false,
    data: { url: data.url || '/' },
    vibrate: [200, 100, 200],
    actions: [
      { action: 'open', title: 'Buka App' },
      { action: 'dismiss', title: 'Tutup' }
    ]
  };

  event.waitUntil(
    self.registration.showNotification(data.title, options)
  );
});

// ── Notification click: buka / fokus ke app ───────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') return;

  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      // Kalau app sudah terbuka, fokus ke sana & navigasi jika URL berbeda
      for (const client of windowClients) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          if (targetUrl && targetUrl !== '/' && 'navigate' in client) {
            client.navigate(targetUrl).catch(() => {});
          }
          return client.focus();
        }
      }
      // Kalau app tertutup, buka tab baru
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
