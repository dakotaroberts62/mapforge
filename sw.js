/* MapForge service worker – offline cache (stale-while-revalidate) */
const CACHE = 'mapforge-v1-22'; // black-map fix: phone canvas memory budget, blank-layer recovery, contextlost redraw; was v1-21: animation fixes: fires only on real props, no day fireflies, calmer water, no blank frames; was v1-20: animation v2: Off/Subtle/Strong, much more visible (js/anim.js); was v1-19: map animation (js/anim.js); was v1-18: [cave-stone] natural rough-rock cave walls/floor + optional seeded water; was v1-17: // realistic shop art (js/shops-art.js); was v1-16: // town shops (js/shops.js); was v1-14: // bookshelf art (decor-art.js); was v1-13: // Dec 4 release: painted renderer, portraits, bundled monster art, new generators
const BASE = new URL('./', self.location); // repo root or /mapforge/ on GitHub Pages
const FILES = ['./', 'index.html', 'style.css', 'css/decor.css', 'css/portraits.css', 'manifest.webmanifest', 'js/rng.js', 'js/gen.js', 'js/render.js', 'js/render-painted.js', 'js/tokens.js', 'js/portrait-cache.js', 'js/portraits.js', 'js/fog.js', 'js/sync.js', 'js/decor.js', 'js/decor-art.js', 'js/decor-ui.js', 'js/shops-art.js', 'js/shops.js', 'js/night.js', 'js/anim.js', 'js/tokens-ui.js', 'js/app.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'art/monsters/manifest.json', 'art/monsters/manifest.js',
  'art/monsters/goblin.webp', 'art/monsters/kobold.webp', 'art/monsters/orc.webp', 'art/monsters/hobgoblin.webp', 'art/monsters/bugbear.webp', 'art/monsters/gnoll.webp', 'art/monsters/bandit.webp', 'art/monsters/cultist.webp', 'art/monsters/guard.webp', 'art/monsters/skeleton.webp', 'art/monsters/zombie.webp', 'art/monsters/ghoul.webp', 'art/monsters/wolf.webp', 'art/monsters/dire-wolf.webp', 'art/monsters/spider.webp', 'art/monsters/giant-spider.webp', 'art/monsters/giant-rat.webp', 'art/monsters/bat.webp', 'art/monsters/brown-bear.webp', 'art/monsters/ogre.webp', 'art/monsters/troll.webp', 'art/monsters/owlbear.webp', 'art/monsters/harpy.webp', 'art/monsters/minotaur.webp', 'art/monsters/mimic.webp', 'art/monsters/gelatinous-cube.webp', 'art/monsters/gargoyle.webp', 'art/monsters/wyvern.webp', 'art/monsters/imp.webp', 'art/monsters/specter.webp'].map((f) => new URL(f, BASE).href);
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
