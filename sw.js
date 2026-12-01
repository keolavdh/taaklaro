// Taaklaro service worker: caches the app shell so it opens offline.
// Bump VERSION whenever you change index.html, app.js or styles.
const VERSION = 'taaklaro-v7';
const SHELL = ['./', './index.html', './app.js', './config.js', './manifest.webmanifest', './favicon.png', './icon-192.png', './apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Only handle our own GET requests; API calls to Google/Microsoft always go to the network.
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first (so updates show up), fall back to cache when offline.
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
