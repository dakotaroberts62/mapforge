/* MapForge service worker – offline cache (network-first code, cache-first art) */
const CACHE = 'mapforge-v1-35'; // Seasonal tools: season overlay (Winter/Autumn/Spring), animated weather, Snow/Ice/Leaves paint brushes; was v1-34: Traps: PC dragging across a trap sets it off, triggered traps drawn above tokens with a bold ring + badge; was v1-33: LOS fog of war, monsters hidden in fog on player view, player zoom & pan controls, triggered traps; was v1-32: Room-code entry stays reachable: Room button + overlay on the player view, no fullscreen jump when touching the code box; was v1-31: Room-code sync: DM and TV/second browser pair over a public MQTT-over-WSS broker (HiveMQ, EMQX fallback); was v1-30: Eraser brush takes generated trails/lanes/bridges/corridors off the map, Room Erase also clears drawn paths, drawn paths use the generated look; was v1-29: Room brush can erase the generated map (Erase, Erase box, Restore: rooms, corridors, trails, lanes, yards); was v1-28: Grid lines on squares of erased generated trees/bushes/boulders; erased trees no longer block movement; was v1-27: Drawn rooms (Room brush: room, corridor, floor, door, remove; edits over the seeded map); was v1-26: Generated trees/bushes/rocks use the Draw tool art, grid extends over drawn paths; was v1-25: Draw tool (trees, rocks, paths, eraser, undo); was v1-24: darker grid lines (halo + dark core, Light/Normal/Bold strength, night light grid); was v1-23: stale-build fix: network-first code, SW takes over + page reloads, build label + diagnostics, soft canvases, view guard; was v1-22: black-map fix: phone canvas memory budget, blank-layer recovery, contextlost redraw; was v1-21: animation fixes: fires only on real props, no day fireflies, calmer water, no blank frames; was v1-20: animation v2: Off/Subtle/Strong, much more visible (js/anim.js); was v1-19: map animation (js/anim.js); was v1-18: [cave-stone] natural rough-rock cave walls/floor + optional seeded water; was v1-17: // realistic shop art (js/shops-art.js); was v1-16: // town shops (js/shops.js); was v1-14: // bookshelf art (decor-art.js); was v1-13: // Dec 4 release: painted renderer, portraits, bundled monster art, new generators
const BASE = new URL('./', self.location); // repo root or /mapforge/ on GitHub Pages
const FILES = ['./', 'index.html', 'style.css', 'css/decor.css', 'css/portraits.css', 'manifest.webmanifest', 'js/rng.js', 'js/diag.js', 'js/gen.js', 'js/render.js', 'js/render-painted.js', 'js/tokens.js', 'js/portrait-cache.js', 'js/portraits.js', 'js/fog.js', 'js/sync.js', 'js/decor.js', 'js/decor-art.js', 'js/decor-ui.js', 'js/trees.js', 'js/draw.js', 'js/rooms.js', 'js/shops-art.js', 'js/shops.js', 'js/night.js', 'js/anim.js', 'js/tokens-ui.js', 'js/traps.js', 'js/season.js', 'js/app.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'art/monsters/manifest.json', 'art/monsters/manifest.js',
  'art/monsters/goblin.webp', 'art/monsters/kobold.webp', 'art/monsters/orc.webp', 'art/monsters/hobgoblin.webp', 'art/monsters/bugbear.webp', 'art/monsters/gnoll.webp', 'art/monsters/bandit.webp', 'art/monsters/cultist.webp', 'art/monsters/guard.webp', 'art/monsters/skeleton.webp', 'art/monsters/zombie.webp', 'art/monsters/ghoul.webp', 'art/monsters/wolf.webp', 'art/monsters/dire-wolf.webp', 'art/monsters/spider.webp', 'art/monsters/giant-spider.webp', 'art/monsters/giant-rat.webp', 'art/monsters/bat.webp', 'art/monsters/brown-bear.webp', 'art/monsters/ogre.webp', 'art/monsters/troll.webp', 'art/monsters/owlbear.webp', 'art/monsters/harpy.webp', 'art/monsters/minotaur.webp', 'art/monsters/mimic.webp', 'art/monsters/gelatinous-cube.webp', 'art/monsters/gargoyle.webp', 'art/monsters/wyvern.webp', 'art/monsters/imp.webp', 'art/monsters/specter.webp'].map((f) => new URL(f, BASE).href);
/* install: fetch every file straight from the network (cache:'reload' skips the browser HTTP cache, which on GitHub Pages
   can hold the previous build for 10 minutes - that used to leave a NEW cache full of OLD files). */
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map(async (f) => {
    const url = new URL(f, BASE).href, res = await fetch(new Request(url, { cache: 'reload' }));
    if (!res.ok) throw new Error('precache ' + f + ' ' + res.status);
    await c.put(url, res);
  }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
/* code (html/js/css/json/manifest) is NETWORK-FIRST so a new build is used on the very next load (the cache is only the
   offline fallback); art and icons are cache-first with a background refresh. */
const isCode = (u) => /\.(js|css|html|json|webmanifest)$/.test(u.pathname) || u.pathname.endsWith('/');
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  const u = new URL(req.url);
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const offline = async () => (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? ((await cache.match(new URL('index.html', BASE).href)) || (await cache.match(new URL('./', BASE).href))) : null) || Response.error();
    if (isCode(u)) {
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
        const res = await fetch(req, { cache: 'no-cache', signal: ctl.signal }); clearTimeout(t);
        if (res && res.ok) { cache.put(req, res.clone()); return res; }
        return (await cache.match(req, { ignoreSearch: true })) || res;
      } catch (err) { return offline(); }
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    return hit || (await net) || offline();
  }));
});
