// Offline support for The Bionic Body. Network first, with the saved copy as a fallback.
const CACHE = 'bionic-body-v1';
const PRECACHE = [
  "./",
  "./index.html",
  "./deck/",
  "./deck/index.html",
  "./deck/outline.js",
  "./tracker/",
  "./tracker/index.html",
  "./tracker/app.js",
  "./tracker/view.js",
  "./tracker/data.json",
  "./tracker/style.css",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('bionic-body-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(scope.pathname) || req.headers.has('range')) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const plain = new URL(url.pathname, url.origin).href;
    const known = PRECACHE.some(p => new URL(p, scope).href === plain);
    const fallback = async () => {
      const hit = await c.match(req);
      if (hit) return hit;
      return known ? await c.match(plain) : undefined;
    };
    try {
      const res = await fetch(req);
      if (res.ok && res.status === 200) {
        const copy = res.clone();
        e.waitUntil(c.put(known ? plain : req, copy));
        return res;
      }
      if (res.status >= 500) {
        const hit = await fallback();
        if (hit) return hit;
      }
      return res;
    } catch (err) {
      const hit = await fallback();
      return hit || Response.error();
    }
  })());
});
