// The application itself (its page, code, styles, fonts and icons) is kept so it opens at once and
// without Internet. The school's data is never stored here: the page keeps the signed-in account's
// last answers itself and erases them at sign-out. API, sign-in and writes always go to the network.
const CACHE_PREFIX = 'assakina-offline-';
const CACHE_NAME = CACHE_PREFIX + '__BUILD_VERSION__';
const OFFLINE_URL = '/offline.html';
const SHELL_URL = '/index.html';
const PRECACHE = __PRECACHE__;
// A navigation waits this long for the network before showing the kept page.
const NAVIGATION_TIMEOUT_MS = 3000;
const PRIVATE = /^\/(api|auth|realms|admin|resources|verifier)(\/|$)/;
const STATIC = /^\/(assets|pwa)\/|\.(png|svg|ico|webp|jpg|jpeg|woff2?|webmanifest)$/;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(async cache => {
    await cache.add(new Request(OFFLINE_URL, { cache: 'reload', credentials: 'omit' }));
    // The rest is a bonus: a failed file must not block the update.
    await Promise.all([SHELL_URL, ...PRECACHE].map(url => cache.add(new Request(url, { cache: 'reload', credentials: 'omit' })).catch(() => undefined)));
  }));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

async function navigation(request) {
  const cache = await caches.open(CACHE_NAME);
  // The kept page is the one installed with this version's files: never replaced here, so it always matches them.
  const network = fetch(request);
  const kept = await cache.match(SHELL_URL);
  if (!kept) return network.catch(async () => (await cache.match(OFFLINE_URL)) || Response.error());
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(() => resolve(kept), NAVIGATION_TIMEOUT_MS); });
  try { return await Promise.race([network, late]); }
  catch { return kept; }
  finally { clearTimeout(timer); }
}

async function staticFile(request) {
  const cache = await caches.open(CACHE_NAME);
  const kept = await cache.match(request);
  if (kept) return kept;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone()).catch(() => undefined);
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || PRIVATE.test(url.pathname)) return;
  if (request.mode === 'navigate') { event.respondWith(navigation(request)); return; }
  if (STATIC.test(url.pathname) && url.pathname !== '/sw.js') event.respondWith(staticFile(request));
});
// Notifications of the school (payments, absences, requests…), shown even when the application is closed.
// Only the title, the short text and the page to open are received; nothing is stored.
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'École As Sakina';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '', icon: '/pwa/icon-192.png', badge: '/pwa/icon-192.png', tag: data.tag ? data.tag + ':' + title : undefined,
    data: { link: typeof data.link === 'string' && data.link.startsWith('/') && !data.link.startsWith('//') ? data.link : '/' },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const link = event.notification.data?.link || '/';
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (open) { await open.focus(); if ('navigate' in open) return open.navigate(link).catch(() => undefined); return undefined; }
    return self.clients.openWindow(link);
  })());
});
