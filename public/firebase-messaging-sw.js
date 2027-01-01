/* Unified PWA + Firebase Cloud Messaging (FCM) Service Worker */
const CACHE_NAME = 'hk-live-transit-v11';
const MAP_ASSET_CACHE = 'hk-map-assets-v1';
const MAP_TILE_CACHE = 'hk-map-tiles-v1';
const MAX_MAP_TILES = 140;
const APP_SHELL = ['/', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png'];

function trimCache(cacheName, maxItems) {
  caches.open(cacheName).then((cache) =>
    cache.keys().then((keys) => {
      if (keys.length > maxItems) {
        const excess = keys.slice(0, keys.length - maxItems);
        return Promise.all(excess.map((k) => cache.delete(k)));
      }
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== MAP_ASSET_CACHE && k !== MAP_TILE_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Cache static MTR network + 614 exits JSON with stale-while-revalidate for 0ms repeat boots
  if (url.pathname === '/api/mtr/network') {
    event.respondWith(
      caches.open(MAP_ASSET_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const netFetch = fetch(req)
            .then((res) => {
              if (res && res.ok) cache.put(req, res.clone());
              return res;
            })
            .catch(() => cached);
          return cached || netFetch;
        }),
      ),
    );
    return;
  }

  // Never cache SSE streams or live ETA/traffic API endpoints
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // Network-first for HTML navigation, cache-fallback for offline resilience
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/') || new Response('Offline', { status: 503 })),
    );
    return;
  }

  // Cache OpenFreeMap 3D fonts (200KB+ CJK glyph packs), sprites & style JSON for instant mobile 3D reloads!
  if (
    url.hostname === 'tiles.openfreemap.org' &&
    (url.pathname.startsWith('/fonts/') ||
      url.pathname.startsWith('/sprites/') ||
      url.pathname.startsWith('/styles/'))
  ) {
    event.respondWith(
      caches.open(MAP_ASSET_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const netFetch = fetch(req)
            .then((res) => {
              if (res && res.ok) {
                cache.put(req, res.clone());
              }
              return res;
            })
            .catch(() => cached);
          return cached || netFetch;
        }),
      ),
    );
    return;
  }

  // Bounded LRU-style cache (140 tiles) for OpenFreeMap 3D vector tiles so frequent HK areas load in <0.3s!
  if (url.hostname === 'tiles.openfreemap.org' && url.pathname.endsWith('.pbf')) {
    event.respondWith(
      caches.open(MAP_TILE_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const netFetch = fetch(req)
            .then((res) => {
              if (res && res.ok) {
                cache.put(req, res.clone());
                trimCache(MAP_TILE_CACHE, MAX_MAP_TILES);
              }
              return res;
            })
            .catch(() => cached);
          return cached || netFetch;
        }),
      ),
    );
    return;
  }

  // Stale-while-revalidate for local static assets
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const netFetch = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || netFetch;
      }),
    );
  }
});

// Handle incoming FCM / Web Push payloads (works when browser tab is closed or backgrounded)
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { notification: { title: 'HK Live Transit', body: event.data ? event.data.text() : '新到站通知' } };
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const title = notif.title || data.title || 'HK Live Transit · 到站提醒';
  const body = notif.body || data.body || '您追蹤的交通工具即將到站。';

  const options = {
    body,
    icon: notif.icon || '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    vibrate: [200, 100, 200],
    tag: data.tag || `hk-transit-${data.route || 'alert'}`,
    renotify: true,
    requireInteraction: true,
    data: {
      url: data.url || payload.fcmOptions?.link || '/',
      route: data.route,
      stopId: data.stopId,
      mode: data.mode,
    },
    actions: [
      { action: 'open', title: '查看實時地圖' },
      { action: 'dismiss', title: '關閉' },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Allow client app to show notifications through Service Worker (required on Mobile Chrome / iOS PWA)
self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'SHOW_NOTIFICATION') {
    const title = msg.title || 'HK Live Transit · 到站提醒';
    const options = {
      body: msg.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      vibrate: [180, 90, 180],
      tag: msg.tag || `hk-transit-local-${Date.now()}`,
      renotify: true,
      data: msg.data || { url: '/' },
    };
    event.waitUntil(self.registration.showNotification(title, options));
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({ type: 'NOTIFICATION_CLICK', data: event.notification.data });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    }),
  );
});
