const C = 'memebot-v6';
const SHELL = ['./', 'index.html', 'styles.css?v=6', 'app.js?v=6', 'manifest.json', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(C).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });
// Network-first for everything (app shell and data): always try the network, bypassing the HTTP cache for the
// app shell, and fall back to the cached copy only when offline.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  const shell = u.origin === location.origin;
  e.respondWith((async () => {
    try {
      let r;
      try { r = await fetch(shell ? new Request(req, { cache: 'no-cache' }) : req); } catch (err) { r = await fetch(req); }
      if (shell && r && r.ok) { const cp = r.clone(); caches.open(C).then((c) => c.put(req, cp)).catch(() => {}); }
      return r;
    } catch (err) {
      const m = shell ? await caches.match(req, { ignoreSearch: false }) : null;
      return m || Response.error();
    }
  })());
});
