const CACHE = 'betspapa-shell-v2';
/** Club badges seen once stay on the phone, so they draw at once and offline. */
const CRESTS = 'betspapa-crests-v1';
const CREST_LIMIT = 1500;
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png'];
const KEEP = new Set([CACHE, CRESTS]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !KEEP.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function isCrest(url) {
  if (url.origin === self.location.origin) return url.pathname.startsWith('/crests/img/') || url.pathname.startsWith('/crests/id/');
  return url.hostname === 'api.betspapa.com' && (url.pathname.startsWith('/crests/id/') || url.pathname.startsWith('/crests/img/'));
}

let crestWrites = 0;
async function trimCrests() {
  const cache = await caches.open(CRESTS);
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - CREST_LIMIT))) await cache.delete(key);
}

/** Cache first. Badge URLs carry a content hash, so a stored copy never goes stale. */
async function crestResponse(request) {
  const url = new URL(request.url);
  url.searchParams.delete('try');
  const key = url.href;
  const cache = await caches.open(CRESTS);
  const hit = await cache.match(key);
  if (hit) return hit;
  let response;
  try {
    // A CORS read is a normal response the cache can size, unlike an opaque one.
    response = await fetch(key, { mode: 'cors', credentials: 'omit' });
  } catch {
    response = await fetch(request);
  }
  if (response.ok && response.type !== 'opaque') {
    await cache.put(key, response.clone()).catch(() => {});
    crestWrites += 1;
    if (crestWrites % 50 === 0) trimCrests().catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  if (isCrest(url)) {
    event.respondWith(crestResponse(event.request).catch(() => fetch(event.request)));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Built files have a content hash in the name and never change: serve the stored copy first.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(event.request).then(
        (hit) =>
          hit ||
          fetch(event.request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {});
            }
            return response;
          }),
      ),
    );
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(async () => (await caches.match('/index.html')) || (await caches.match('/'))),
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(event.request)),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type !== 'notify') return;
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: data.tag,
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            try {
              await client.navigate(target);
            } catch {
              /* the focused window stays open */
            }
          }
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
