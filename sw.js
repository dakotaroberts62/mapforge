/* MapForge service worker – offline cache (stale-while-revalidate) */
const CACHE = 'mapforge-v1-5';
const BASE = new URL('./', self.location); // repo root or /mapforge/ on GitHub Pages
const FILES = ['./', 'index.html', 'style.css', 'css/decor.css', 'manifest.webmanifest', 'js/rng.js', 'js/gen.js', 'js/render.js', 'js/tokens.js', 'js/fog.js', 'js/sync.js', 'js/decor.js', 'js/decor-ui.js', 'js/tokens-ui.js', 'js/app.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'].map((f) => new URL(f, BASE).href);
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    return hit || (await net) || (req.mode === 'navigate' ? ((await cache.match(new URL('index.html', BASE).href)) || (await cache.match(new URL('./', BASE).href))) : Response.error());
  }));
});
