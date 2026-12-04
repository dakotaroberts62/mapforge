/* MapForge – portrait cache (IndexedDB) + fal.ai key storage (device only) + bundled monster-pack loader.
   Portraits are image Blobs in IndexedDB, keyed by sha256(styleVersion \n model \n seed \n prompt).
   The service worker is NOT used for portrait blobs (it only precaches the app shell).
   The fal key lives in localStorage['mapforge.portrait.key.v1'] on this device only; it is never exported,
   never synced to the player view and never written into map records. */
(function (g) {
  'use strict';
  const DM = g.DM || (g.DM = {});
  const DB_NAME = 'mapforge-portraits', DB_VER = 1, STORE = 'portraits';
  const KEY_LS = 'mapforge.portrait.key.v1';
  const STYLE_VERSION = 'mapforge-portrait-v1';
  const STYLE_PREFIX = 'TABLETOP RPG battle-map token portrait, painted fantasy illustration, oil and acrylic on canvas, ' +
    'visible brushstrokes, warm parchment and umber palette, dramatic torch lighting, bust and shoulders, facing the camera, ' +
    'circular composition, readable silhouette at small size, no text, no frame, no watermark, no UI, plain or softly vignetted background, ' +
    // T5 v2 §2.3 face safe zone (added after the bundled monster pack was generated; pack keeps styleVersion v1)
    'head and upper chest, face centred, eyes slightly above the middle, the whole face and hairline inside the central 70% of the frame, ' +
    'even margin around the head, background plain dark warm grey-brown';
  const AVOID = 'Avoid: modern photography, anime, chibi, watermark, caption, text, extra limbs, cropped eyes, busy background, logos, close-up crop, face cut off at top, head touching frame edge, full body, wide shot.';

  /* ------------------------------------------------------------ hashing */
  // Minimal SHA-256 (used when crypto.subtle is unavailable, e.g. some file:// contexts) – same hex output as subtle.
  function sha256js(str) {
    const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
      0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
      0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
      0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
    let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const bytes = new TextEncoder().encode(str), l = bytes.length, n = ((l + 9 + 63) >> 6) << 6;
    const m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
    const dv = new DataView(m.buffer); dv.setUint32(n - 4, (l * 8) >>> 0); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
    const w = new Uint32Array(64), rotr = (x, k) => (x >>> k) | (x << (32 - k));
    for (let off = 0; off < n; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, h, hh] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), ch = (e & f) ^ (~e & h), t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + mj) | 0;
        hh = h; h = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H = H.map((x, i) => (x + [a, b, c, d, e, f, h, hh][i]) | 0);
    }
    return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
  async function sha256(str) {
    try {
      if (g.crypto && crypto.subtle && crypto.subtle.digest) {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
        return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) { /* fall through */ }
    return sha256js(str);
  }

  /* ------------------------------------------------------------ IndexedDB */
  let dbP = null;
  const mem = new Map(); // fallback when IndexedDB is unavailable (private mode etc.)
  function openDB() {
    if (dbP) return dbP;
    dbP = new Promise((resolve) => {
      let req;
      try { req = g.indexedDB && indexedDB.open(DB_NAME, DB_VER); } catch (e) { return resolve(null); }
      if (!req) return resolve(null);
      req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'hash' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
    return dbP;
  }
  function tx(db, mode, fn) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode), s = t.objectStore(STORE);
      let out;
      const r = fn(s);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  async function put(rec) {
    const db = await openDB();
    if (!db) { mem.set(rec.hash, rec); return rec; }
    try { await tx(db, 'readwrite', (s) => s.put(rec)); } catch (e) { mem.set(rec.hash, rec); }
    return rec;
  }
  async function get(hash) {
    if (!hash) return null;
    if (mem.has(hash)) return mem.get(hash);
    const db = await openDB();
    if (!db) return null;
    try { return (await tx(db, 'readonly', (s) => s.get(hash))) || null; } catch (e) { return null; }
  }
  async function all() {
    const db = await openDB();
    const out = [...mem.values()];
    if (db) { try { const rows = await tx(db, 'readonly', (s) => s.getAll()); for (const r of rows || []) if (!mem.has(r.hash)) out.push(r); } catch (e) { /* ignore */ } }
    return out;
  }

  /* ------------------------------------------------------------ key (device only) */
  function getKey() { try { return localStorage.getItem(KEY_LS) || ''; } catch (e) { return ''; } }
  function setKey(k) { k = String(k || '').trim(); try { if (k) localStorage.setItem(KEY_LS, k); else localStorage.removeItem(KEY_LS); } catch (e) { /* ignore */ } return k; }

  /* ------------------------------------------------------------ prompts */
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  function buildPrompt(kind, name, desc) {
    desc = norm(desc); name = norm(name);
    if (kind === 'monster') {
      const art = (w) => (/^[aeiou]/i.test(w) ? 'an ' : 'a ');
      const body = desc && desc.toLowerCase() !== name.toLowerCase() ? `${art(name)}${name}, ${desc}` : `${art(name)}${name || 'fantasy creature'}`;
      return `${STYLE_PREFIX} Creature token: ${body}. Menacing, distinct silhouette. Not a human portrait unless the creature is a humanoid. ${AVOID}`;
    }
    return `${STYLE_PREFIX} Player character: ${desc || name || 'a fantasy adventurer'}. Heroic, distinct face and kit. ${AVOID}`;
  }
  async function deriveSeed(kind, desc, n) {
    const hex = await sha256(`${STYLE_VERSION}|${kind}|${norm(desc).toLowerCase()}${n ? '|' + n : ''}`);
    return parseInt(hex.slice(0, 8), 16) >>> 0;
  }
  function cacheKey(prompt, model, seed) { return sha256(`${STYLE_VERSION}\n${model}\n${seed}\n${prompt}`); }

  /* ------------------------------------------------------------ bundled monster pack (manifest slot; empty until generated) */
  const bundled = { loaded: false, byName: new Map(), manifest: null };
  async function loadBundled() {
    if (bundled.loaded) return bundled;
    bundled.loaded = true;
    try {
      const url = new URL('art/monsters/manifest.json', document.baseURI).href;
      let man;
      if (g.DM_BUNDLED_MONSTER_MANIFEST) man = g.DM_BUNDLED_MONSTER_MANIFEST; // embedded copy (works on file://)
      else {
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) return bundled;
        man = await res.json();
      }
      bundled.manifest = man;
      for (const it of man.items || []) {
        if (!it || !it.name || !it.file) continue;
        bundled.byName.set(norm(it.name).toLowerCase(), Object.assign({}, it, { url: new URL(it.file, url).href }));
      }
    } catch (e) { /* no pack shipped / offline before first cache: icons are used */ }
    return bundled;
  }
  const bundledFor = (name) => bundled.byName.get(norm(name).toLowerCase()) || null;

  /* ------------------------------------------------------------ base64 helpers (session export/import) */
  function blobToB64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => { const s = String(fr.result); resolve(s.slice(s.indexOf(',') + 1)); };
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
  }
  function b64ToBlob(b64, mime) {
    const bin = atob(b64), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime || 'image/webp' });
  }

  DM.PortraitCache = {
    STYLE_VERSION, STYLE_PREFIX, KEY_LS,
    sha256, put, get, all, getKey, setKey, buildPrompt, deriveSeed, cacheKey,
    loadBundled, bundledFor, blobToB64, b64ToBlob,
  };
})(window);
