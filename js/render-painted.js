/* MapForge – painted battle-map look (ME-4). Wraps DM.render from render.js: the terrain, lighting and shadows are
   painted here; doors / stairs / props / trees are drawn directly with copies of the render.js painters
   (drawObjectsDirect, the default). DM.paintedObjectLift = true switches back to the old classic-lift (slower). Everything is procedural (no images) and seeded from the map seed.
   Palette + lighting live in ONE object: DM.PAINTED_THEME.  Quality: DM.paintedQuality = 'high' | 'low' (low = cheaper
   textures, no pixel grain; explicit only, never switched automatically).  DM.paintedOff = true -> classic renderer. */
(function (g) {
  'use strict';
  const DM = g.DM;
  const T = DM.T;
  const TAU = Math.PI * 2;
  const classic = DM.render;

  /* =================================================================== THEME (edit here to restyle) */
  const THEME = (DM.PAINTED_THEME = {
    dungeon: {
      floor: '#c9b78f', floorAlt: '#bfae86', grout: 'rgba(48,34,18,.6)', slabHi: 'rgba(255,244,215,.30)', slabLo: 'rgba(50,34,14,.28)',
      wall: '#2a2118', wallHi: '#4a3a29', wallLo: '#120d09', wallOutline: '#070503',
      shadow: 'rgba(0,0,0,.55)', ao: 'rgba(10,6,3,.42)',
      light: 'warm', lightAlpha: 0.34, ambient: 'rgba(6,4,2,.30)', vignette: 0.36,
    },
    cave: {
      // CAVE-STONE (v1-16): caves no longer use the flagstone/grout/block painters (floor/floorAlt/grout/slab* are unused by caves now).
      // rock* = wall mass + rubble tones, earth* = natural uneven rock / packed-earth floor tones (all [r,g,b]).
      rockDark: [32, 26, 21], rockMid: [68, 57, 46], rockLight: [112, 97, 78],
      earthDark: [116, 101, 80], earthMid: [148, 131, 106], earthLight: [178, 161, 132], pebble: ['#8d8576', '#a39a88', '#6f685b', '#b3a994'],
      floor: '#b9a884', floorAlt: '#ad9c78', grout: 'rgba(52,38,20,.45)', slabHi: 'rgba(255,240,210,.18)', slabLo: 'rgba(50,34,14,.22)',
      wall: '#241c15', wallHi: '#43362a', wallLo: '#0f0b08', wallOutline: '#080604',
      shadow: 'rgba(0,0,0,.5)', ao: 'rgba(12,7,3,.45)',
      light: 'warm', lightAlpha: 0.32, ambient: 'rgba(5,4,3,.32)', vignette: 0.38,
    },
    forest: {
      grass: '#4a7336', grassDark: '#3a5d2a', grassLight: '#6f9a4a',
      path: '#c8ad74', pathEdge: 'rgba(60,45,20,.8)',
      treeShadow: 'rgba(0,0,0,.34)', vignette: 0.22, light: 'day',
    },
    town: {
      grass: '#4a7336', grassDark: '#3a5d2a', grassLight: '#6f9a4a',
      path: '#c8ad74', pathEdge: 'rgba(60,45,20,.8)',
      cobble: '#9d9c97', cobbleEdge: '#3d372f', cobbleStone: ['#8c8b86', '#a9a8a2', '#b6b4ad', '#7f7e79'],
      wood: '#b88a55', woodAlt: '#ad7f4c', woodLine: 'rgba(60,32,10,.45)', woodHi: 'rgba(255,225,170,.22)',
      bldWall: '#16100b', bldWallIn: '#6e6153',
      field: '#b39a4e', fieldRow: '#7d6a2e', fieldLight: '#d3bb6c',
      garden: '#5b7a35', gardenSoil: '#5a3f24', gardenLeaf: '#7faa45',
      fence: '#7a5430', fenceHi: '#a67a48', fenceLine: '#2a1a0c',
      bridge: '#8a6038', bridgeHi: '#a87a48', bridgeLine: '#2c1a0a',
      treeShadow: 'rgba(0,0,0,.34)', vignette: 0.22, light: 'day',
    },
    water: { deep: '#1f5c80', mid: '#2d79a3', shallow: '#4f9cbf', shore: '#0f2f42', foam: 'rgba(190,232,246,.75)', ripple: 'rgba(215,242,250,.5)' },
    // furniture colours used when the classic-lift cannot separate a prop from a changed terrain
  });

  /* ---------- scratch canvas pool: temporary full-size layers are reused instead of re-allocated ----------
     mk(w, h) hands out a pooled canvas of that size (cleared); release(c) returns it to the pool (keep at most
     POOL_MAX per size). Persistent canvases (the app's main/grid, the terrain cache) are never pooled. */
  const POOL_MAX = 4;
  const pool = new Map();
  const mk = (w, h) => {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    const k = w + 'x' + h, arr = pool.get(k);
    let c;
    if (arr && arr.length) { c = arr.pop(); const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none'; x.clearRect(0, 0, w, h); }
    else { c = document.createElement('canvas'); c.width = w; c.height = h; }
    c.__pooled = false;
    if (DM.paintedMemStats) DM.paintedMemStats.alloc(w, h);
    return c;
  };
  const release = (...cs) => {
    for (const c of cs) {
      if (!c || c.__pooled) continue;
      const k = c.width + 'x' + c.height, arr = pool.get(k) || [];
      if (DM.paintedMemStats) DM.paintedMemStats.free(c.width, c.height);
      if (arr.length < POOL_MAX) { arr.push(c); c.__pooled = true; pool.set(k, arr); }
      else { c.width = 0; c.height = 0; }
    }
  };
  DM.paintedReleasePool = () => { for (const arr of pool.values()) for (const c of arr) { c.width = 0; c.height = 0; } pool.clear(); };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const hex = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const UNDER = (t) => t === 'dungeon' || t === 'cave';

  /* =================================================================== tile classification (by NAME, unknown-safe) */
  // kind: 'floor' | 'wall' | 'water' | 'tree' | 'grass' | 'path' | 'cobble' | 'wood' | 'field' | 'garden' | 'bridge' | 'fence'
  const KIND_BY_NAME = {
    ROCK: 'wall', FLOOR: 'floor', WATER: 'water', TREE: 'tree', GRASS: 'grass', PATH: 'path', COBBLE: 'cobble', WBLD: 'wood',
    FIELD: 'field', GARDEN: 'garden', BRIDGE: 'bridge', FENCE: 'fence',
  };
  function kindOf(map, code) {
    const meta = DM.TILE_META && DM.TILE_META[code];
    const name = meta ? meta.name : Object.keys(T).find((k) => T[k] === code);
    if (name && KIND_BY_NAME[name]) return KIND_BY_NAME[name];
    // unknown tile: walkable -> grass outdoors / floor underground; blocking -> tree outdoors / wall underground
    const walk = meta ? meta.walkable : true;
    return UNDER(map.type) ? (walk ? 'floor' : 'wall') : walk ? 'grass' : 'tree';
  }
  function classify(map) {
    const cache = [], out = new Array(map.tiles.length);
    for (let i = 0; i < map.tiles.length; i++) { const c = map.tiles[i]; if (cache[c] === undefined) cache[c] = kindOf(map, c); out[i] = cache[c]; }
    return out;
  }

  /* =================================================================== noise */
  function noiseField(rng, w, h) {
    const S = 64, v = new Float32Array(S * S);
    for (let i = 0; i < v.length; i++) v[i] = rng.next();
    const sm = (t) => t * t * (3 - 2 * t);
    const at = (a, b) => v[(b & 63) * S + (a & 63)];
    return (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi);
      const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
      return (a + (b - a) * xf) * (1 - yf) + (c + (d - c) * xf) * yf;
    };
  }
  // low-res fbm (3 octaves) sampled per output pixel of a `step`-px grid, returned as Float32Array(w/step * h/step)
  function fbmGrid(rng, W, H, step, freq) {
    const n1 = noiseField(rng, 0, 0), n2 = noiseField(rng, 0, 0), n3 = noiseField(rng, 0, 0);
    const gw = Math.ceil(W / step), gh = Math.ceil(H / step), out = new Float32Array(gw * gh);
    const ox = rng.float(0, 50), oy = rng.float(0, 50);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const px = (x * step) / freq + ox, py = (y * step) / freq + oy;
      out[y * gw + x] = (n1(px, py) * 0.55 + n2(px * 2.1, py * 2.1) * 0.3 + n3(px * 4.3, py * 4.3) * 0.15);
    }
    return { data: out, gw, gh };
  }

  /* =================================================================== masks */
  // Crisp cell mask (alpha 255 where pred) at canvas resolution
  function cellMask(map, cp, pred) {
    const c = mk(map.w * cp, map.h * cp), x = c.getContext('2d');
    x.fillStyle = '#fff';
    for (let y = 0; y < map.h; y++) for (let i = 0; i < map.w;) {
      if (pred(i, y)) { const s = i; while (i < map.w && pred(i, y)) i++; x.fillRect(s * cp, y * cp, (i - s) * cp, cp); } else i++;
    }
    return c;
  }
  // Organic mask: low-res blurred mask, upscaled smooth, thresholded -> soft rounded edges
  function organicMask(map, cp, pred, blurCells) {
    const K = 6, LW = map.w * K, LH = map.h * K;
    const low = mk(LW, LH), lx = low.getContext('2d');
    lx.fillStyle = '#fff';
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) if (pred(x, y)) lx.fillRect(x * K, y * K, K, K);
    const bl = mk(LW, LH), bx = bl.getContext('2d');
    bx.filter = `blur(${Math.max(0.5, K * blurCells)}px)`; bx.drawImage(low, 0, 0); bx.filter = 'none';
    const id = bx.getImageData(0, 0, LW, LH), d = id.data;
    for (let i = 3; i < d.length; i += 4) { const v = (d[i] - 128) * 6 + 128; d[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
    bx.putImageData(id, 0, 0);
    const full = mk(map.w * cp, map.h * cp), fx = full.getContext('2d');
    fx.imageSmoothingEnabled = true; fx.imageSmoothingQuality = 'high';
    fx.drawImage(bl, 0, 0, full.width, full.height);
    release(low, bl);
    return full;
  }
  function tint(mask, color) {
    const c = mk(mask.width, mask.height), x = c.getContext('2d');
    x.drawImage(mask, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
    return c;
  }
  // outline ring around a mask (draw tinted mask offset in 16 directions)
  function outlineMask(dst, mask, color, r, shadow) {
    const t = tint(mask, color);
    if (shadow) { // soft drop shadow under the outline (down-right), cheap downscaled blur instead of shadowBlur
      const tsd = tint(mask, 'rgba(0,0,0,.7)');
      const sdw = softBlur(tsd, shadow);
      release(tsd);
      dst.drawImage(sdw, shadow * 0.35, shadow * 0.45);
      release(sdw);
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      dst.drawImage(t, Math.cos(a) * r, Math.sin(a) * r);
    }
    release(t);
  }


  /* =================================================================== textures */
  // Fine film-grain / stone pores: a seeded 192px noise tile used as a repeating pattern (one fill, not millions of rects).
  function grain(ctx, rng, W, H, amount, step) {
    const N = 192, tile = mk(N, N), tx = tile.getContext('2d'), id = tx.createImageData(N, N), d = id.data;
    const s = Math.max(1, step | 0);
    for (let y = 0; y < N; y += s) for (let x = 0; x < N; x += s) {
      const v = (rng.next() - 0.5) * 2, a = Math.abs(v) * amount * 255, c = v > 0 ? 255 : 0;
      for (let yy = y; yy < Math.min(N, y + s); yy++) for (let xx = x; xx < Math.min(N, x + s); xx++) {
        const i = (yy * N + xx) * 4; d[i] = c; d[i + 1] = v > 0 ? 248 : 0; d[i + 2] = v > 0 ? 225 : 0; d[i + 3] = a;
      }
    }
    tx.putImageData(id, 0, 0);
    ctx.save(); ctx.fillStyle = ctx.createPattern(tile, 'repeat'); ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  // Soft colour blotches: pre-rendered radial-gradient sprites (one per colour) stamped with drawImage.
  // (creating a radial gradient per blotch is slow on software rasterisers)
  const spriteCache = new Map();
  function blobSprite(col, alpha) {
    const key = col.join(',') + '|' + alpha;
    let sp = spriteCache.get(key);
    if (sp) return sp;
    const N = 128; sp = mk(N, N); const x = sp.getContext('2d');
    const gr = x.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
    gr.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${alpha})`); gr.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
    x.fillStyle = gr; x.fillRect(0, 0, N, N);
    spriteCache.set(key, sp); return sp;
  }
  function blotches(c, rng, W, H, n, rmin, rmax, cols, alpha) {
    for (let i = 0; i < n; i++) {
      const x = rng.float(0, W), y = rng.float(0, H), r = rng.float(rmin, rmax), col = cols[(rng.next() * cols.length) | 0];
      c.drawImage(blobSprite(col, alpha), x - r, y - r, r * 2, r * 2);
    }
  }


  // Stone floor: irregular flagstones (running-bond, jittered), per-slab tint, bevel highlight/shade, grout.
  function stoneFloor(c, rng, map, cp, pal, lowDetail) {
    const W = map.w, H = map.h;
    c.fillStyle = pal.grout; // grout shows in gaps
    const rows = H * 2; // 2 slab rows per cell
    for (let r = 0; r < rows; r++) {
      const y0 = (r * cp) / 2, hgt = cp / 2;
      let x = -rng.float(0, cp) - (r % 2) * cp * 0.5;
      while (x < W * cp) {
        const wdt = cp * rng.float(0.75, 1.35);
        const tone = rng.float(-1, 1);
        const base = hex(tone > 0 ? pal.floor : pal.floorAlt);
        const k = 1 + tone * 0.07;
        const gap = Math.max(1, cp * 0.035);
        c.fillStyle = `rgb(${clamp(base[0] * k, 0, 255) | 0},${clamp(base[1] * k, 0, 255) | 0},${clamp(base[2] * k, 0, 255) | 0})`;
        c.fillRect(x + gap, y0 + gap, wdt - gap * 2, hgt - gap * 2);
        if (!lowDetail) {
          // bevel: light top/left edge, dark bottom/right edge
          c.fillStyle = pal.slabHi; c.fillRect(x + gap, y0 + gap, wdt - gap * 2, Math.max(1, cp * 0.03)); c.fillRect(x + gap, y0 + gap, Math.max(1, cp * 0.03), hgt - gap * 2);
          c.fillStyle = pal.slabLo; c.fillRect(x + gap, y0 + hgt - gap - Math.max(1, cp * 0.035), wdt - gap * 2, Math.max(1, cp * 0.035)); c.fillRect(x + wdt - gap - Math.max(1, cp * 0.035), y0 + gap, Math.max(1, cp * 0.035), hgt - gap * 2);
          // wear speckles
          if (rng.chance(0.35)) { c.fillStyle = 'rgba(60,42,20,.18)'; c.beginPath(); c.ellipse(x + rng.float(0.2, 0.8) * wdt, y0 + rng.float(0.2, 0.8) * hgt, cp * 0.05, cp * 0.035, rng.float(0, 3), 0, TAU); c.fill(); }
        }
        x += wdt;
      }
    }
  }
  // Rock wall mass: mottled stone with blocky facets
  function rockMass(c, rng, W, H, cp, pal, lowDetail) {
    c.fillStyle = pal.wall; c.fillRect(0, 0, W, H);
    blotches(c, rng, W, H, (W * H) / (cp * cp) * 1.2, cp * 0.6, cp * 2.2, [[70, 56, 40], [6, 4, 3], [90, 72, 50]], 0.32);
    if (lowDetail) return;
    // blocky facets: irregular polygons with lit top-left / shaded bottom-right
    const n = (W * H) / (cp * cp) * 1.6;
    for (let i = 0; i < n; i++) {
      const x = rng.float(0, W), y = rng.float(0, H), r = cp * rng.float(0.25, 0.6), sides = rng.int(5, 7), rot = rng.float(0, TAU);
      c.beginPath();
      for (let s = 0; s < sides; s++) { const a = rot + (s / sides) * TAU, rr = r * rng.float(0.75, 1.15); const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr; s ? c.lineTo(px, py) : c.moveTo(px, py); }
      c.closePath();
      c.fillStyle = rng.chance(0.5) ? 'rgba(120,96,66,.10)' : 'rgba(0,0,0,.16)'; c.fill();
      c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = Math.max(1, cp * 0.018); c.stroke();
    }
  }

  /* =================================================================== CAVE STONE (v1-16, Pam) ==========================
     Natural-cavern look, used ONLY when map.type === 'cave' (dungeon/town/outdoor paths are untouched). All seeded from the
     map rng, so the same seed paints the same pixels; goes through the normal per-seed terrain cache.
       caveColorField  - fbm noise -> 3-tone colour ramp, drawn low-res and smoothly upscaled (no tiles, no lines)
       caveRock        - wall mass: mottled strata, jagged un-outlined shards, random-walk cracks, grit
       caveFloor       - floor: uneven rock / packed earth: soft patches, hairline cracks, grit and pebbles (NO slabs, NO grout)
       caveMask        - organicMask with a noise-bitten threshold -> ragged, chipped rock edge instead of a smooth blob
       caveRubble      - pebbles and rubble heaped where the floor meets the wall
     Grid lines are drawn by classicGrid exactly as before, so the grid stays readable. */
  function caveColorField(rng, W, H, step, freq, c0, c1, c2) {
    const f = fbmGrid(rng, W, H, step, freq), cv = mk(f.gw, f.gh), x = cv.getContext('2d'), id = x.createImageData(f.gw, f.gh), d = id.data;
    for (let i = 0; i < f.data.length; i++) {
      const t = clamp((f.data[i] - 0.28) / 0.44, 0, 1), a = t < 0.5 ? c0 : c1, b = t < 0.5 ? c1 : c2, u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
      d[i * 4] = a[0] + (b[0] - a[0]) * u; d[i * 4 + 1] = a[1] + (b[1] - a[1]) * u; d[i * 4 + 2] = a[2] + (b[2] - a[2]) * u; d[i * 4 + 3] = 255;
    }
    x.putImageData(id, 0, 0);
    return cv;
  }
  function drawField(c, cv, W, H) { c.save(); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(cv, 0, 0, W, H); c.restore(); }
  // wandering crack: random walk with small turns and the odd fork; dark line + faint lit lip below it
  function crack(c, rng, x, y, ang, segLen, n, dark, lit, lw, fork) {
    c.lineCap = 'round'; c.lineJoin = 'round';
    const pts = [[x, y]];
    for (let i = 0; i < n; i++) {
      ang += rng.float(-0.75, 0.75); x += Math.cos(ang) * segLen * rng.float(0.6, 1.3); y += Math.sin(ang) * segLen * rng.float(0.6, 1.3); pts.push([x, y]);
      if (fork && i > 1 && rng.chance(0.18)) crack(c, rng, x, y, ang + rng.float(0.6, 1.2) * (rng.chance(0.5) ? 1 : -1), segLen, rng.int(2, 4), dark, lit, lw * 0.7, false);
    }
    const trace = (dx, dy) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0] + dx, p[1] + dy) : c.moveTo(p[0] + dx, p[1] + dy))); c.stroke(); };
    c.strokeStyle = lit; c.lineWidth = lw; trace(lw * 0.9, lw * 1.1);
    c.strokeStyle = dark; c.lineWidth = lw; trace(0, 0);
  }
  // jagged chip of rock (random angular outline, no stroke): lit top-left facet over a dark offset copy
  function shard(c, rng, x, y, r, litCol, darkCol) {
    const sides = rng.int(4, 8), rot = rng.float(0, TAU), sq = rng.float(0.55, 1), pts = [];
    for (let i = 0; i < sides; i++) { const a = rot + (i / sides) * TAU + rng.float(-0.3, 0.3), rr = r * rng.float(0.45, 1.1); pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr * sq]); }
    const path = (ox, oy) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0] + ox, p[1] + oy) : c.moveTo(p[0] + ox, p[1] + oy))); c.closePath(); };
    path(r * 0.1, r * 0.13); c.fillStyle = darkCol; c.fill();
    path(0, 0); c.fillStyle = litCol; c.fill();
  }
  function caveRock(c, rng, W, H, cp, pal, low) {
    const area = (W * H) / (cp * cp);
    drawField(c, caveColorField(rng, W, H, low ? 8 : 4, cp * 1.3, pal.rockDark, pal.rockMid, pal.rockLight), W, H);
    blotches(c, rng, W, H, area * 1.1, cp * 0.5, cp * 1.8, [[6, 4, 3], [10, 8, 6], [80, 68, 54]], 0.3);
    if (low) return;
    // strata: long faint bands at a seeded dip, broken up
    const dip = rng.float(-0.5, 0.5);
    c.save(); c.lineCap = 'round';
    for (let i = 0; i < area * 0.5; i++) {
      const x = rng.float(0, W), y = rng.float(0, H), len = cp * rng.float(0.5, 1.6), a = dip + rng.float(-0.18, 0.18);
      c.strokeStyle = rng.chance(0.5) ? 'rgba(130,112,90,.10)' : 'rgba(0,0,0,.20)'; c.lineWidth = cp * rng.float(0.02, 0.06);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len + rng.float(-2, 2)); c.stroke();
    }
    c.restore();
    for (let i = 0; i < area * 2.2; i++) shard(c, rng, rng.float(0, W), rng.float(0, H), cp * rng.float(0.14, 0.5), rng.chance(0.55) ? 'rgba(135,114,88,.17)' : 'rgba(0,0,0,.2)', 'rgba(0,0,0,.26)');
    for (let i = 0; i < area * 0.75; i++) crack(c, rng, rng.float(0, W), rng.float(0, H), rng.float(0, TAU), cp * 0.2, rng.int(3, 8), 'rgba(4,3,2,.62)', 'rgba(150,128,100,.14)', Math.max(1, cp * 0.026), true);
    // grit
    for (let i = 0; i < area * 14; i++) { c.fillStyle = rng.chance(0.5) ? 'rgba(170,150,120,.20)' : 'rgba(0,0,0,.30)'; const r = cp * rng.float(0.01, 0.03); c.fillRect(rng.float(0, W), rng.float(0, H), r * 2, r * 1.6); }
  }
  function caveFloor(c, rng, map, cp, pal, low) {
    const W = map.w * cp, H = map.h * cp, area = map.w * map.h;
    drawField(c, caveColorField(rng, W, H, low ? 8 : 4, cp * 1.7, pal.earthDark, pal.earthMid, pal.earthLight), W, H);
    blotches(c, rng, W, H, area * 1.0, cp * 0.4, cp * 1.4, [[88, 72, 52], [196, 184, 160], [70, 62, 52]], 0.16);
    if (low) return;
    // uneven rock surface: faint raised / sunken plates with irregular edges (never a rectangular layout)
    for (let i = 0; i < area * 1.6; i++) shard(c, rng, rng.float(0, W), rng.float(0, H), cp * rng.float(0.2, 0.6), rng.chance(0.5) ? 'rgba(240,226,196,.12)' : 'rgba(40,26,12,.11)', 'rgba(30,20,10,.14)');
    for (let i = 0; i < area * 0.5; i++) crack(c, rng, rng.float(0, W), rng.float(0, H), rng.float(0, TAU), cp * 0.22, rng.int(3, 8), 'rgba(36,26,15,.42)', 'rgba(240,226,196,.10)', Math.max(1, cp * 0.02), true);
    // grit + tiny pebbles
    for (let i = 0; i < area * 20; i++) { c.fillStyle = rng.chance(0.5) ? 'rgba(240,228,205,.16)' : 'rgba(30,20,10,.20)'; const r = cp * rng.float(0.01, 0.03); c.fillRect(rng.float(0, W), rng.float(0, H), r * 2, r * 1.6); }
    for (let i = 0; i < area * 1.2; i++) pebble(c, rng, rng.float(0, W), rng.float(0, H), cp * rng.float(0.03, 0.06), pal.pebble, 0.8);
  }
  function pebble(c, rng, x, y, r, tones, a) {
    c.save(); c.globalAlpha = a;
    c.fillStyle = 'rgba(0,0,0,.38)'; c.beginPath(); c.ellipse(x + r * 0.35, y + r * 0.5, r * 1.05, r * 0.8, 0, 0, TAU); c.fill();
    const n = 6, rot = rng.float(0, TAU); c.beginPath();
    for (let i = 0; i < n; i++) { const t = rot + (i / n) * TAU, rr = r * rng.float(0.8, 1.15); const px = x + Math.cos(t) * rr, py = y + Math.sin(t) * rr * 0.85; i ? c.lineTo(px, py) : c.moveTo(px, py); }
    c.closePath(); c.fillStyle = tones[(rng.next() * tones.length) | 0]; c.fill();
    c.fillStyle = 'rgba(255,248,230,.28)'; c.beginPath(); c.ellipse(x - r * 0.3, y - r * 0.35, r * 0.4, r * 0.28, 0, 0, TAU); c.fill();
    c.restore();
  }
  function caveMask(map, cp, pred, rng) {
    const K = 12, LW = map.w * K, LH = map.h * K, low = mk(LW, LH), lx = low.getContext('2d');
    lx.fillStyle = '#fff';
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) if (pred(x, y)) lx.fillRect(x * K, y * K, K, K);
    const bl = mk(LW, LH), bx = bl.getContext('2d');
    bx.filter = `blur(${K * 0.42}px)`; bx.drawImage(low, 0, 0); bx.filter = 'none';
    const id = bx.getImageData(0, 0, LW, LH), d = id.data, n1 = noiseField(rng, 0, 0), n2 = noiseField(rng, 0, 0), n3 = noiseField(rng, 0, 0);
    for (let y = 0; y < LH; y++) for (let x = 0; x < LW; x++) {
      const i = (y * LW + x) * 4 + 3;
      if (d[i] === 0 || d[i] === 255) continue; // only the blurred edge band needs the noise
      const nz = n1(x / (K * 0.7), y / (K * 0.7)) * 0.5 + n2(x / (K * 0.3), y / (K * 0.3)) * 0.32 + n3(x / (K * 0.12), y / (K * 0.12)) * 0.18; // ~0..1
      const v = (d[i] - 128 + (nz - 0.5) * 120) * 9 + 128; d[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    bx.putImageData(id, 0, 0);
    const full = mk(map.w * cp, map.h * cp), fx = full.getContext('2d');
    fx.imageSmoothingEnabled = true; fx.imageSmoothingQuality = 'high'; fx.drawImage(bl, 0, 0, full.width, full.height);
    release(low, bl);
    return full;
  }
  // pebbles / rubble heaped along the wall foot (floor cell next to a wall cell), a few spilling onto the rock side
  function caveRubble(g, rng, map, cp, K, pal, low) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const k = K(x, y); if (k === 'wall' || k === 'water') continue;
      for (const [dx, dy] of dirs) {
        if (K(x + dx, y + dy) !== 'wall' || !rng.chance(low ? 0.3 : 0.6)) continue;
        const cluster = rng.int(1, low ? 2 : 4), ex = x + 0.5 + dx * 0.5, ey = y + 0.5 + dy * 0.5;
        for (let i = 0; i < cluster; i++) {
          const along = rng.float(-0.4, 0.4), inward = rng.float(-0.06, 0.26), px = ex + -dy * along - dx * inward, py = ey + dx * along - dy * inward;
          pebble(g, rng, px * cp, py * cp, cp * rng.float(0.035, 0.1), pal.pebble, 0.95);
        }
      }
    }
  }

  /* ---------- cheap soft shadow: blur a 1/DS-scale copy and scale it back up (shadowBlur on big canvases is very slow) ---------- */
  const DS = 6;
  function softBlur(src, radiusPx) {
    const w = Math.max(1, Math.ceil(src.width / DS)), h = Math.max(1, Math.ceil(src.height / DS));
    const s = mk(w, h), sx = s.getContext('2d');
    sx.imageSmoothingEnabled = true; sx.imageSmoothingQuality = 'high';
    sx.filter = `blur(${Math.max(0.3, radiusPx / DS)}px)`;
    sx.drawImage(src, 0, 0, w, h);
    sx.filter = 'none';
    const out = mk(src.width, src.height), ox = out.getContext('2d');
    ox.imageSmoothingEnabled = true; ox.imageSmoothingQuality = 'high';
    ox.drawImage(s, 0, 0, out.width, out.height);
    release(s);
    return out;
  }
  // Dark inner rim inside `mask` (ambient occlusion near walls / depth in water).
  function innerShade(dst, mask, color, radiusPx, strength) {
    const W = mask.width, H = mask.height;
    const inv = mk(W, H), ix = inv.getContext('2d');
    ix.fillStyle = '#000'; ix.fillRect(0, 0, W, H);
    ix.globalCompositeOperation = 'destination-out'; ix.drawImage(mask, 0, 0);
    const ti = tint(inv, color);
    release(inv);
    const bl = softBlur(ti, radiusPx);
    release(ti);
    const lay = mk(W, H), lx = lay.getContext('2d');
    lx.drawImage(bl, 0, 0);
    if (strength && strength > 1) lx.drawImage(bl, 0, 0);
    release(bl);
    lx.globalCompositeOperation = 'destination-in'; lx.drawImage(mask, 0, 0);
    dst.drawImage(lay, 0, 0);
    release(lay);
  }
  /* =================================================================== directional shadow / AO from a "caster" mask */
  // Shade the area down-right of `casterMask` (light from top-left). Returns nothing; draws onto dst.
  function castShadow(dst, casterMask, cp, len, color, steps) {
    const t = tint(casterMask, color);
    dst.save();
    for (let i = 1; i <= steps; i++) { dst.globalAlpha = (1 - i / (steps + 1)) * 0.9; const d = (len * i) / steps; dst.drawImage(t, d * 0.75, d); }
    dst.restore();
    release(t);
  }

  /* =================================================================== object painters copied verbatim from render.js (fallback when the classic lift is off) */
  function rr(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath(); c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function at(c, cp, x, y, rot, fn) { c.save(); c.translate(x * cp, y * cp); if (rot) c.rotate(rot); c.scale(cp, cp); fn(c); c.restore(); }

  function drawChest(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, (o.rot || 0) * Math.PI / 2, (c) => {
      c.fillStyle = 'rgba(0,0,0,.35)'; rr(c, -0.33, -0.2, 0.7, 0.5, 0.06); c.fill();
      c.fillStyle = '#82511f'; c.strokeStyle = '#25140a'; c.lineWidth = 0.05;
      rr(c, -0.36, -0.26, 0.72, 0.52, 0.07); c.fill(); c.stroke();
      c.fillStyle = '#a06a2c'; rr(c, -0.31, -0.21, 0.62, 0.2, 0.05); c.fill();
      c.fillStyle = '#3a3a3a';
      c.fillRect(-0.2, -0.26, 0.06, 0.52); c.fillRect(0.14, -0.26, 0.06, 0.52);
      c.fillStyle = '#e0b43a'; c.strokeStyle = '#4a3308'; c.lineWidth = 0.03;
      c.beginPath(); c.arc(0.36, 0, 0.07, 0, TAU); c.fill(); c.stroke();
    });
  }
  function drawPillar(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.4)'; c.beginPath(); c.arc(0.08, 0.1, 0.38, 0, TAU); c.fill();
      const gr = c.createRadialGradient(-0.1, -0.1, 0.03, 0, 0, 0.38);
      gr.addColorStop(0, '#e2dccd'); gr.addColorStop(1, '#8d8677');
      c.fillStyle = gr; c.strokeStyle = '#27221c'; c.lineWidth = 0.06;
      c.beginPath(); c.arc(0, 0, 0.36, 0, TAU); c.fill(); c.stroke();
      c.strokeStyle = 'rgba(40,30,20,.35)'; c.lineWidth = 0.025; c.beginPath(); c.arc(0, 0, 0.22, 0, TAU); c.stroke();
    });
  }
  function poly(c, rng, n, r, jit) {
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, rad = r * rng.float(1 - jit, 1 + jit);
      const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.closePath();
  }
  function drawBoulder(c, cp, o, pal) {
    const rng = DM.makeRng('b' + o.seed);
    const parts = o.t === 'stal' ? 1 : rng.int(1, 3);
    for (let i = 0; i < parts; i++) {
      const ox = i ? rng.float(-0.35, 0.35) : 0, oy = i ? rng.float(-0.3, 0.3) : 0;
      const s = (o.t === 'stal' ? 0.3 : 0.28 * (o.s || 1)) * (i ? 0.75 : 1);
      at(c, cp, o.x + 0.5 + ox, o.y + 0.5 + oy, rng.float(0, 6), (c) => {
        const st = rng.int(1, 9999);
        const r1 = DM.makeRng('p' + st);
        c.save(); c.translate(0.07, 0.09); c.fillStyle = 'rgba(0,0,0,.35)'; poly(c, r1, 9, s, 0.15); c.fill(); c.restore();
        const r2 = DM.makeRng('p' + st);
        c.fillStyle = pal[0]; c.strokeStyle = pal[2]; c.lineWidth = 0.045; poly(c, r2, 9, s, 0.15); c.fill(); c.stroke();
        const r3 = DM.makeRng('p' + st);
        c.save(); c.translate(-0.05, -0.05); c.scale(0.62, 0.62); c.fillStyle = pal[1]; poly(c, r3, 9, s, 0.15); c.fill(); c.restore();
      });
    }
  }
  function drawBush(c, cp, o) {
    const rng = DM.makeRng('bu' + o.seed);
    const n = rng.int(3, 4);
    const pts = [];
    for (let i = 0; i < n; i++) pts.push([rng.float(-0.2, 0.2), rng.float(-0.2, 0.2), rng.float(0.2, 0.3)]);
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.28)'; for (const [x, y, r] of pts) { c.beginPath(); c.arc(x + 0.06, y + 0.08, r, 0, TAU); c.fill(); }
      c.lineWidth = 0.035; c.strokeStyle = '#1e3c1a';
      for (const [x, y, r] of pts) { c.fillStyle = '#35682f'; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); c.stroke(); }
      for (const [x, y, r] of pts) { c.fillStyle = '#4e8d40'; c.beginPath(); c.arc(x - r * 0.25, y - r * 0.3, r * 0.5, 0, TAU); c.fill(); }
    });
  }
  function drawCampfire(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      const gl = c.createRadialGradient(0, 0, 0.1, 0, 0, 1.6);
      gl.addColorStop(0, 'rgba(255,170,60,.45)'); gl.addColorStop(1, 'rgba(255,170,60,0)');
      c.fillStyle = gl; c.fillRect(-1.7, -1.7, 3.4, 3.4);
      c.fillStyle = '#7c7a74'; c.strokeStyle = '#2b2a27'; c.lineWidth = 0.03;
      for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; c.beginPath(); c.arc(Math.cos(a) * 0.36, Math.sin(a) * 0.36, 0.09, 0, TAU); c.fill(); c.stroke(); }
      c.fillStyle = '#2a1a0d'; c.beginPath(); c.arc(0, 0, 0.27, 0, TAU); c.fill();
      let gr = c.createRadialGradient(0, 0, 0.02, 0, 0, 0.24);
      gr.addColorStop(0, '#fff2a8'); gr.addColorStop(0.5, '#ff9a2a'); gr.addColorStop(1, '#c2330c');
      c.fillStyle = gr; c.beginPath(); c.arc(0, 0, 0.22, 0, TAU); c.fill();
    });
  }
  function drawLog(c, cp, o) {
    at(c, cp, o.fx, o.fy, o.a, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; rr(c, -0.42, -0.1, 0.88, 0.26, 0.12); c.fill();
      c.fillStyle = '#7b4f2a'; c.strokeStyle = '#2c1a0c'; c.lineWidth = 0.04;
      rr(c, -0.45, -0.14, 0.9, 0.26, 0.12); c.fill(); c.stroke();
      c.strokeStyle = 'rgba(30,15,5,.4)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(-0.3, -0.03); c.lineTo(0.3, -0.03); c.stroke();
    });
  }
  function drawFountain(c, cp, o) {
    at(c, cp, o.fx, o.fy, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); c.arc(0.08, 0.1, o.r, 0, TAU); c.fill();
      c.fillStyle = '#a19c92'; c.strokeStyle = '#2c2924'; c.lineWidth = 0.07;
      c.beginPath(); c.arc(0, 0, o.r, 0, TAU); c.fill(); c.stroke();
      const gr = c.createRadialGradient(0, 0, 0.1, 0, 0, o.r * 0.8);
      gr.addColorStop(0, '#74bfd8'); gr.addColorStop(1, '#3f86a8');
      c.fillStyle = gr; c.strokeStyle = '#27536b'; c.lineWidth = 0.04;
      c.beginPath(); c.arc(0, 0, o.r * 0.78, 0, TAU); c.fill(); c.stroke();
      c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 0.025;
      for (const k of [0.45, 0.6]) { c.beginPath(); c.arc(0, 0, o.r * k, 0, TAU * 0.8); c.stroke(); }
      c.fillStyle = '#b9b4a8'; c.strokeStyle = '#2c2924'; c.lineWidth = 0.05;
      c.beginPath(); c.arc(0, 0, 0.3, 0, TAU); c.fill(); c.stroke();
      c.fillStyle = '#8fd0e6'; c.beginPath(); c.arc(0, 0, 0.13, 0, TAU); c.fill();
    });
  }
  const STALL = [['#b8352b', '#f0e2c0'], ['#2f5fa0', '#f0e2c0'], ['#3c8a47', '#f0e2c0'], ['#d1a026', '#7d4a1d']];
  function drawStall(c, cp, o) {
    const cols = STALL[o.hue % 4];
    at(c, cp, o.x, o.y, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(0.12, 0.17, 1.85, 0.8);
      c.strokeStyle = '#2a1a0e'; c.lineWidth = 0.04;
      c.fillStyle = '#7b5230'; c.fillRect(0.06, 0.08, 1.88, 0.84); c.strokeRect(0.06, 0.08, 1.88, 0.84);
      const n = 8, sw = 1.88 / n;
      for (let i = 0; i < n; i++) { c.fillStyle = cols[i % 2]; c.fillRect(0.06 + i * sw, 0.08, sw, 0.84); }
      c.strokeRect(0.06, 0.08, 1.88, 0.84);
      c.strokeStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.moveTo(0.06, 0.5); c.lineTo(1.94, 0.5); c.stroke();
    });
  }
  function drawTable(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; c.strokeStyle = '#2a1608'; c.lineWidth = 0.05;
      if (o.round) {
        c.beginPath(); c.arc(0.06, 0.08, 0.42, 0, TAU); c.fill();
        c.fillStyle = '#9a6a38'; c.beginPath(); c.arc(0, 0, 0.42, 0, TAU); c.fill(); c.stroke();
        c.strokeStyle = 'rgba(40,20,5,.35)'; c.lineWidth = 0.02; c.beginPath(); c.arc(0, 0, 0.28, 0, TAU); c.stroke();
      } else {
        rr(c, -0.66, -0.34, 1.4, 0.8, 0.05); c.fill();
        c.fillStyle = '#9a6a38'; rr(c, -0.7, -0.38, 1.4, 0.76, 0.05); c.fill(); c.stroke();
        c.strokeStyle = 'rgba(40,20,5,.35)'; c.lineWidth = 0.02;
        for (const yy of [-0.13, 0.13]) { c.beginPath(); c.moveTo(-0.65, yy); c.lineTo(0.65, yy); c.stroke(); }
      }
    });
  }
  function drawBed(c, cp, o) {
    at(c, cp, o.x, o.y, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(0.12, 0.16, 1.85, 0.8);
      c.strokeStyle = '#2a1608'; c.lineWidth = 0.045;
      c.fillStyle = '#7a4f28'; c.fillRect(0.06, 0.08, 1.88, 0.84); c.strokeRect(0.06, 0.08, 1.88, 0.84);
      c.fillStyle = '#b84a3c'; c.fillRect(0.58, 0.14, 1.32, 0.72);
      c.strokeStyle = 'rgba(0,0,0,.3)'; c.lineWidth = 0.025; c.strokeRect(0.58, 0.14, 1.32, 0.72);
      c.fillStyle = '#efe6d2'; c.strokeStyle = '#2a1608'; c.lineWidth = 0.03; rr(c, 0.14, 0.18, 0.38, 0.64, 0.08); c.fill(); c.stroke();
    });
  }
  function drawBarrel(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.arc(0.06, 0.08, 0.33, 0, TAU); c.fill();
      c.fillStyle = '#80522a'; c.strokeStyle = '#2a1608'; c.lineWidth = 0.05; c.beginPath(); c.arc(0, 0, 0.33, 0, TAU); c.fill(); c.stroke();
      c.strokeStyle = '#3b3b3b'; c.lineWidth = 0.035; c.beginPath(); c.arc(0, 0, 0.24, 0, TAU); c.stroke();
      c.fillStyle = '#a77846'; c.beginPath(); c.arc(0, 0, 0.18, 0, TAU); c.fill();
    });
  }
  function drawStairs(c, cp, o) {
    const ang = Math.atan2(o.dy, o.dx);
    at(c, cp, o.x + 0.5 + o.dx * 0.5, o.y + 0.5 + o.dy * 0.5, ang, (c) => {
      const n = 8, sw = 2 / n;
      c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(-0.96, -0.46, 2, 1);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        // local -x is the wall side
        const v = o.kind === 'down' ? Math.round(210 - (1 - t) * 150) : Math.round(120 + (1 - t) * 100);
        c.fillStyle = `rgb(${v},${Math.round(v * 0.93)},${Math.round(v * 0.8)})`;
        c.fillRect(-1 + i * sw, -0.5, sw + 0.005, 1);
      }
      c.strokeStyle = 'rgba(20,12,5,.8)'; c.lineWidth = 0.025;
      for (let i = 1; i < n; i++) { c.beginPath(); c.moveTo(-1 + i * sw, -0.5); c.lineTo(-1 + i * sw, 0.5); c.stroke(); }
      c.strokeStyle = '#1a1009'; c.lineWidth = 0.06; c.strokeRect(-1, -0.5, 2, 1);
      if (o.kind === 'up') { c.lineWidth = 0.05; c.strokeStyle = '#4a3320'; c.beginPath(); c.moveTo(-1, -0.46); c.lineTo(1, -0.46); c.moveTo(-1, 0.46); c.lineTo(1, 0.46); c.stroke(); }
      c.fillStyle = 'rgba(20,12,5,.8)';
      c.beginPath();
      if (o.kind === 'down') { c.moveTo(0.1, -0.2); c.lineTo(-0.3, 0); c.lineTo(0.1, 0.2); } else { c.moveTo(-0.3, -0.2); c.lineTo(0.1, 0); c.lineTo(-0.3, 0.2); }
      c.closePath(); c.fill();
    });
  }
  function drawDoor(c, cp, d) {
    if (d.kind === 'arch') {
      at(c, cp, d.x + 0.5 + d.dx * 0.5, d.y + 0.5 + d.dy * 0.5, d.dx ? 0 : Math.PI / 2, (c) => {
        c.fillStyle = '#2a2420'; c.fillRect(-0.09, -0.5, 0.18, 0.12); c.fillRect(-0.09, 0.38, 0.18, 0.12);
      });
      return;
    }
    at(c, cp, d.x + 0.5 + d.dx * 0.5, d.y + 0.5 + d.dy * 0.5, d.dx ? 0 : Math.PI / 2, (c) => {
      c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(-0.08, -0.4, 0.2, 0.84);
      c.fillStyle = d.kind === 'locked' ? '#5b3a1c' : '#9a6630'; c.strokeStyle = '#1f1208'; c.lineWidth = 0.045;
      c.fillRect(-0.12, -0.42, 0.24, 0.84); c.strokeRect(-0.12, -0.42, 0.24, 0.84);
      c.strokeStyle = 'rgba(30,15,5,.45)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(0, -0.4); c.lineTo(0, 0.4); c.stroke();
      if (d.kind === 'locked') {
        c.fillStyle = '#3b3b3b'; c.fillRect(-0.12, -0.2, 0.24, 0.06); c.fillRect(-0.12, 0.14, 0.24, 0.06);
        c.fillStyle = '#e0b43a'; c.strokeStyle = '#4a3308'; c.lineWidth = 0.025; c.beginPath(); c.arc(0, 0, 0.065, 0, TAU); c.fill(); c.stroke();
      } else { c.fillStyle = '#d9c36a'; c.beginPath(); c.arc(0, 0.2, 0.035, 0, TAU); c.fill(); }
      c.fillStyle = '#2a2420'; c.fillRect(-0.14, -0.5, 0.28, 0.1); c.fillRect(-0.14, 0.4, 0.28, 0.1);
    });
  }
  function drawTree(c, cp, x, y, rng, shadowOnly) {
    const cx = (x + 0.5 + rng.float(-0.12, 0.12)) * cp, cy = (y + 0.5 + rng.float(-0.12, 0.12)) * cp;
    const R = cp * rng.float(0.62, 0.86);
    const pine = rng.chance(0.3);
    const v = rng.int(0, 2);
    if (shadowOnly) { c.fillStyle = 'rgba(0,0,0,.26)'; c.beginPath(); c.arc(cx + cp * 0.14, cy + cp * 0.2, R, 0, TAU); c.fill(); return; }
    const pal = pine ? ['#2a5846', '#33705a', '#47917a'] : [['#2e5a29', '#3f7a35', '#5ba04a'], ['#355d2a', '#4a8236', '#6aa84f'], ['#3b5b27', '#58852f', '#7cad45']][v];
    c.fillStyle = pal[0]; c.strokeStyle = 'rgba(15,35,15,.9)'; c.lineWidth = cp * 0.05;
    c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill(); c.stroke();
    const n = 5;
    for (let i = 0; i < n; i++) {
      const a = rng.float(0, TAU), d = R * rng.float(0.15, 0.5), r = R * rng.float(0.32, 0.5);
      c.fillStyle = pal[1 + (i % 2)];
      c.beginPath(); c.arc(cx + Math.cos(a) * d - R * 0.12, cy + Math.sin(a) * d - R * 0.14, r, 0, TAU); c.fill();
    }
    c.strokeStyle = 'rgba(10,30,10,.35)'; c.lineWidth = cp * 0.02;
    for (let i = 0; i < 6; i++) { const a = rng.float(0, TAU), d = R * rng.float(0.2, 0.8); c.beginPath(); c.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, R * 0.14, a, a + 2); c.stroke(); }
  }

  /* =================================================================== main painted pipeline */
  function paint(map, canv, quality) {
    const cp = DM.cellPx(map), W = map.w * cp, H = map.h * cp;
    const low = quality === 'low';
    const rng = DM.makeRng(`${map.seed}|painted|${map.type}|${map.size}`);
    const kinds = classify(map);
    const K = (x, y) => (x < 0 || y < 0 || x >= map.w || y >= map.h ? (UNDER(map.type) ? 'wall' : 'grass') : kinds[y * map.w + x]);
    const isK = (...ks) => (x, y) => ks.includes(K(x, y));
    const main = canv.main; main.width = W; main.height = H;
    const g = main.getContext('2d');
    const pal = THEME[map.type] || THEME.town;
    const area = (W * H) / (cp * cp);

    if (UNDER(map.type)) paintUnderground(g, map, cp, rng, K, pal, low, area);
    else paintOutdoor(g, map, cp, rng, K, pal, low, area);

    // ---- lift props/doors/stairs/trees-objects from the classic renderer -------------------------------
    if (DM.paintedObjectLift) liftClassicObjects(map, g, canv); else drawObjectsDirect(map, g, cp);

    // ---- lighting -----------------------------------------------------------------------------------------
    lighting(g, map, cp, rng, K, pal, low);
    return { cp, W, H };
  }

  function paintUnderground(g, map, cp, rng, K, pal, low, area) {
    const W = map.w * cp, H = map.h * cp, dungeon = map.type === 'dungeon', cave = map.type === 'cave' && DM.caveStone !== false; // DM.caveStone = false -> old flagstone cave (A/B screenshots)
    if (cave) caveRock(g, rng, W, H, cp, pal, low); else rockMass(g, rng, W, H, cp, pal, low);
    const floorPred = (x, y) => { const k = K(x, y); return k !== 'wall'; };
    const mask = dungeon ? cellMask(map, cp, floorPred) : cave ? caveMask(map, cp, floorPred, rng) : organicMask(map, cp, floorPred, 0.5);
    // wall outline + cast shadow of the rock mass onto the floor (down-right)
    outlineMask(g, mask, pal.wallOutline, cp * 0.1, cp * 0.3);
    // floor: stone slabs (clipped to floor mask)
    const fl = mk(W, H), fx = fl.getContext('2d');
    if (cave) caveFloor(fx, rng, map, cp, pal, low); // natural rock / packed earth, no slabs
    else {
      stoneFloor(fx, rng, map, cp, pal, low);
      blotches(fx, rng, W, H, area * 1.2, cp * 0.6, cp * 2.2, [[120, 98, 60], [235, 220, 175], [150, 130, 95]], 0.16);
      if (!low) grain(fx, rng, W, H, 0.07, Math.max(2, Math.round(cp / 16)));
    }
    fx.globalCompositeOperation = 'destination-in'; fx.drawImage(mask, 0, 0);
    g.drawImage(fl, 0, 0);
    release(fl);
    // ambient occlusion: dark rim just inside the floor edge
    innerShade(g, mask, pal.ao, cp * 0.45, 2);
    // directional cast shadow from walls onto floor (down-right of wall)
    const wallMask = mk(W, H), wx = wallMask.getContext('2d');
    wx.fillStyle = '#fff'; wx.fillRect(0, 0, W, H); wx.globalCompositeOperation = 'destination-out'; wx.drawImage(mask, 0, 0);
    const sh = mk(W, H), sx = sh.getContext('2d');
    castShadow(sx, wallMask, cp, cp * 0.55, pal.shadow, low ? 3 : 6);
    sx.globalCompositeOperation = 'destination-in'; sx.drawImage(mask, 0, 0);
    g.drawImage(sh, 0, 0);
    release(sh);
    // lit lip on wall edges facing top-left: highlight on rock side opposite to shadow
    const lip = mk(W, H), lx = lip.getContext('2d');
    const tm = tint(mask, pal.wallHi);
    lx.drawImage(tm, -cp * 0.07, -cp * 0.09);
    lx.globalCompositeOperation = 'destination-out'; lx.drawImage(mask, 0, 0);
    g.save(); g.globalAlpha = 0.55; g.drawImage(lip, 0, 0); g.restore();
    release(lip, tm);
    release(wallMask);
    if (cave) caveRubble(g, rng, map, cp, K, pal, low);
    waterLayer(g, map, cp, rng, K, low, !dungeon);
    release(mask);
  }

  function waterLayer(g, map, cp, rng, K, low, organic) {
    let has = false;
    for (let y = 0; y < map.h && !has; y++) for (let x = 0; x < map.w; x++) if (K(x, y) === 'water') { has = true; break; }
    if (!has) return;
    const W = map.w * cp, H = map.h * cp, P = THEME.water;
    const mask = organicMask(map, cp, (x, y) => K(x, y) === 'water', organic ? 0.55 : 0.4);
    outlineMask(g, mask, P.shore, cp * 0.07);
    const wl = mk(W, H), wx = wl.getContext('2d');
    wx.fillStyle = P.mid; wx.fillRect(0, 0, W, H);
    blotches(wx, rng, W, H, area_(W, H, cp) * 0.7, cp * 0.8, cp * 2, [[20, 70, 100], [120, 190, 215], [60, 120, 160]], 0.2);
    // depth: darker toward the middle
    innerShade(wx, mask, P.deep, cp * 0.9, 2);
    // foam + ripples
    if (!low) {
      wx.strokeStyle = P.ripple; wx.lineWidth = Math.max(1, cp * 0.028); wx.lineCap = 'round';
      for (let i = 0; i < area_(W, H, cp) * 1.1; i++) {
        const x = rng.float(0, W), y = rng.float(0, H), r = cp * rng.float(0.1, 0.22);
        wx.beginPath(); wx.arc(x, y, r, Math.PI * 1.15, Math.PI * 1.85); wx.stroke();
      }
    }
    wx.globalCompositeOperation = 'destination-in'; wx.drawImage(mask, 0, 0);
    g.drawImage(wl, 0, 0);
    // foam line: thin bright ring inside the shore
    const foam = tint(mask, P.foam);
    const fo = mk(W, H), fox = fo.getContext('2d');
    fox.drawImage(foam, 0, 0);
    fox.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; fox.drawImage(mask, Math.cos(a) * cp * 0.05, Math.sin(a) * cp * 0.05); }
    g.save(); g.globalAlpha = 0.8; g.drawImage(fo, 0, 0); g.restore();
    release(wl, foam, fo, mask);
  }
  const area_ = (W, H, cp) => (W * H) / (cp * cp);

  function paintOutdoor(g, map, cp, rng, K, pal, low, area) {
    const W = map.w * cp, H = map.h * cp;
    // grass base with variation
    g.fillStyle = pal.grass; g.fillRect(0, 0, W, H);
    blotches(g, rng, W, H, area * 1.4, cp * 0.8, cp * 2.4, [hex(pal.grassDark), hex(pal.grassLight), [70, 110, 45], [95, 140, 55]], 0.24);
    if (!low) {
      grain(g, rng, W, H, 0.06, Math.max(2, Math.round(cp / 12)));
      g.lineCap = 'round'; g.lineWidth = Math.max(1, cp * 0.02);
      for (let i = 0; i < area * 2.2; i++) {
        const x = rng.float(0, W), y = rng.float(0, H), s = cp * rng.float(0.05, 0.1);
        g.strokeStyle = rng.chance(0.5) ? 'rgba(30,60,20,.45)' : 'rgba(160,200,100,.4)';
        g.beginPath(); g.moveTo(x, y); g.lineTo(x - s * 0.7, y - s * 1.4); g.moveTo(x, y); g.lineTo(x + s * 0.2, y - s * 1.6); g.moveTo(x, y); g.lineTo(x + s * 0.8, y - s * 1.3); g.stroke();
      }
    }
    const region = (kinds, organic, blur, fn, outline) => {
      let has = false;
      for (let y = 0; y < map.h && !has; y++) for (let x = 0; x < map.w; x++) if (kinds.includes(K(x, y))) { has = true; break; }
      if (!has) return null;
      const pred = (x, y) => kinds.includes(K(x, y));
      const mask = organic ? organicMask(map, cp, pred, blur) : cellMask(map, cp, pred);
      if (outline) outlineMask(g, mask, outline.color, outline.width);
      const L = mk(W, H), lx = L.getContext('2d');
      fn(lx, mask);
      lx.globalCompositeOperation = 'destination-in'; lx.drawImage(mask, 0, 0);
      g.drawImage(L, 0, 0);
      release(L, mask);
      return null;
    };
    // fields
    region(['field'], true, 0.5, (c) => {
      c.fillStyle = pal.field; c.fillRect(0, 0, W, H);
      blotches(c, rng, W, H, area * 0.5, cp, cp * 2, [hex(pal.fieldLight), hex(pal.fieldRow)], 0.25);
      // crop rows: diagonal-ish parallel furrows
      c.strokeStyle = 'rgba(90,70,25,.45)'; c.lineWidth = Math.max(1, cp * 0.06);
      const step = cp * 0.33;
      for (let y = -H; y < H * 2; y += step) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y + W * 0.12); c.stroke(); }
      if (!low) { c.fillStyle = 'rgba(230,210,120,.35)'; for (let i = 0; i < area * 3; i++) { c.beginPath(); c.arc(rng.float(0, W), rng.float(0, H), cp * 0.025, 0, TAU); c.fill(); } }
    }, { color: 'rgba(70,55,20,.55)', width: cp * 0.04 });
    // gardens: soil beds with rows of plants
    region(['garden'], false, 0, (c) => {
      c.fillStyle = pal.gardenSoil; c.fillRect(0, 0, W, H);
      for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
        if (K(x, y) !== 'garden') continue;
        const horiz = ((x + y) & 1) === 0 ? rng.chance(0.7) : rng.chance(0.3);
        for (let k = 0; k < 3; k++) {
          const off = (k + 0.5) / 3;
          for (let j = 0; j < 3; j++) {
            const px = (x + (horiz ? (j + 0.5) / 3 : off)) * cp, py = (y + (horiz ? off : (j + 0.5) / 3)) * cp, r = cp * 0.11;
            c.fillStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.arc(px + cp * 0.02, py + cp * 0.03, r, 0, TAU); c.fill();
            c.fillStyle = rng.chance(0.25) ? '#9fc457' : pal.gardenLeaf; c.beginPath(); c.arc(px, py, r, 0, TAU); c.fill();
            c.fillStyle = 'rgba(220,240,160,.45)'; c.beginPath(); c.arc(px - r * 0.3, py - r * 0.3, r * 0.4, 0, TAU); c.fill();
          }
        }
      }
    }, { color: 'rgba(40,30,15,.7)', width: cp * 0.04 });
    // dirt paths
    region(['path'], true, 0.6, (c) => {
      c.fillStyle = pal.path; c.fillRect(0, 0, W, H);
      blotches(c, rng, W, H, area, cp * 0.6, cp * 1.6, [[110, 85, 45], [225, 200, 145], [140, 110, 65]], 0.28);
      for (let i = 0; i < area * 3; i++) {
        const x = rng.float(0, W), y = rng.float(0, H), r = cp * rng.float(0.015, 0.045);
        c.fillStyle = rng.chance(0.5) ? 'rgba(240,225,190,.55)' : 'rgba(60,40,20,.5)';
        c.beginPath(); c.ellipse(x, y, r * 1.3, r, rng.float(0, 3), 0, TAU); c.fill();
      }
    }, { color: pal.pathEdge, width: cp * 0.06 });
    // cobbles
    region(['cobble'], true, 0.35, (c) => {
      c.fillStyle = pal.cobble; c.fillRect(0, 0, W, H);
      for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
        if (K(x, y) !== 'cobble') continue;
        for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
          const px = (x + (i + 0.5) / 3 + rng.float(-0.05, 0.05) + (j % 2) * 0.12) * cp, py = (y + (j + 0.5) / 3 + rng.float(-0.05, 0.05)) * cp;
          const rx = cp * rng.float(0.13, 0.17), ry = cp * rng.float(0.11, 0.15), rot = rng.float(-0.4, 0.4);
          c.fillStyle = 'rgba(30,28,24,.55)'; c.beginPath(); c.ellipse(px + cp * 0.015, py + cp * 0.025, rx, ry, rot, 0, TAU); c.fill();
          c.fillStyle = pal.cobbleStone[rng.int(0, pal.cobbleStone.length - 1)]; c.beginPath(); c.ellipse(px, py, rx, ry, rot, 0, TAU); c.fill();
          if (!low) { c.fillStyle = 'rgba(255,255,250,.22)'; c.beginPath(); c.ellipse(px - rx * 0.25, py - ry * 0.3, rx * 0.5, ry * 0.4, rot, 0, TAU); c.fill(); }
        }
      }
    }, { color: pal.cobbleEdge, width: cp * 0.06 });
    // water
    waterLayer(g, map, cp, rng, K, low, true);
    // bridges (wood planks) on top of water
    region(['bridge'], false, 0, (c) => {
      for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
        if (K(x, y) !== 'bridge') continue;
        const waterNS = K(x, y - 1) === 'water' || K(x, y + 1) === 'water', waterEW = K(x - 1, y) === 'water' || K(x + 1, y) === 'water';
        const horizDeck = waterNS && !waterEW ? true : waterEW && !waterNS ? false : true; // deck runs along travel direction
        c.save(); c.translate(x * cp, y * cp);
        c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(cp * 0.06, cp * 0.1, cp, cp);
        c.fillStyle = pal.bridge; c.fillRect(0, 0, cp, cp);
        c.strokeStyle = pal.bridgeLine; c.lineWidth = Math.max(1, cp * 0.025);
        for (let k = 1; k < 4; k++) { c.beginPath(); if (horizDeck) { c.moveTo((k * cp) / 4, 0); c.lineTo((k * cp) / 4, cp); } else { c.moveTo(0, (k * cp) / 4); c.lineTo(cp, (k * cp) / 4); } c.stroke(); }
        // side rails
        c.fillStyle = pal.bridgeHi;
        if (horizDeck) { c.fillRect(0, 0, cp, cp * 0.1); c.fillRect(0, cp * 0.9, cp, cp * 0.1); } else { c.fillRect(0, 0, cp * 0.1, cp); c.fillRect(cp * 0.9, 0, cp * 0.1, cp); }
        c.restore();
      }
    });
    // buildings: wooden plank floors (tile-based => handles L-shapes), walls drawn as edges between wood and non-wood
    region(['wood'], false, 0, (c) => {
      c.fillStyle = pal.wood; c.fillRect(0, 0, W, H);
      for (let y = 0; y < map.h; y++) {
        for (let k = 0; k < 3; k++) {
          const yy = (y + k / 3) * cp;
          c.fillStyle = rng.chance(0.5) ? pal.woodHi : 'rgba(60,30,10,.08)'; c.fillRect(0, yy, W, cp / 3);
          c.strokeStyle = pal.woodLine; c.lineWidth = Math.max(1, cp * 0.018);
          c.beginPath(); c.moveTo(0, yy); c.lineTo(W, yy); c.stroke();
          let jx = rng.float(0, cp * 1.5);
          while (jx < W) { c.beginPath(); c.moveTo(jx, yy); c.lineTo(jx, yy + cp / 3); c.stroke(); jx += rng.float(cp * 1.2, cp * 2.8); }
        }
      }
    });
    buildingWalls(g, map, cp, K, pal);
    // fences / hedges
    fences(g, map, cp, rng, K, pal);
  }

  function buildingWalls(g, map, cp, K, pal) {
    const doorCells = new Set();
    for (const d of map.doors || []) doorCells.add(d.x + ',' + d.y + ',' + d.dx + ',' + d.dy);
    const segs = [];
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      if (K(x, y) !== 'wood') continue;
      // edges: [neighbour dx,dy]
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        if (K(x + dx, y + dy) === 'wood') continue;
        if (doorCells.has(x + ',' + y + ',' + dx + ',' + dy)) continue;
        if (dx === 0) segs.push([x, y + (dy > 0 ? 1 : 0), x + 1, y + (dy > 0 ? 1 : 0)]);
        else segs.push([x + (dx > 0 ? 1 : 0), y, x + (dx > 0 ? 1 : 0), y + 1]);
      }
    }
    const pass = (col, lw) => {
      g.strokeStyle = col; g.lineWidth = lw * cp; g.lineCap = 'square';
      g.beginPath(); for (const s of segs) { g.moveTo(s[0] * cp, s[1] * cp); g.lineTo(s[2] * cp, s[3] * cp); } g.stroke();
    };
    // drop shadow of walls to the down-right
    g.save(); g.translate(cp * 0.08, cp * 0.12); pass('rgba(0,0,0,.35)', 0.3); g.restore();
    pass(pal.bldWall, 0.3);
    pass(pal.bldWallIn, 0.15);
  }

  function fences(g, map, cp, rng, K, pal) {
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      if (K(x, y) !== 'fence') continue;
      const l = K(x - 1, y) === 'fence', r = K(x + 1, y) === 'fence', u = K(x, y - 1) === 'fence', d = K(x, y + 1) === 'fence';
      const horiz = l || r || !(u || d);
      const cx = (x + 0.5) * cp, cy = (y + 0.5) * cp;
      g.save(); g.translate(cx, cy); if (!horiz) g.rotate(Math.PI / 2);
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(-cp * 0.5 + cp * 0.05, -cp * 0.02 + cp * 0.07, cp, cp * 0.2);
      g.fillStyle = pal.fence; g.strokeStyle = pal.fenceLine; g.lineWidth = Math.max(1, cp * 0.03);
      for (const yy of [-0.12, 0.08]) { g.fillRect(-cp * 0.5, yy * cp, cp, cp * 0.08); g.strokeRect(-cp * 0.5, yy * cp, cp, cp * 0.08); }
      g.fillStyle = pal.fenceHi;
      for (const xx of [-0.36, 0.36]) { g.fillRect(xx * cp - cp * 0.06, -cp * 0.26, cp * 0.12, cp * 0.52); g.strokeRect(xx * cp - cp * 0.06, -cp * 0.26, cp * 0.12, cp * 0.52); }
      g.restore();
    }
  }

  /* =================================================================== objects drawn directly (same painters as render.js) */
  /* [town-organic] copied from render.js */
  function drawWell(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.32)'; c.beginPath(); c.arc(0.07, 0.09, 0.44, 0, TAU); c.fill();
      c.fillStyle = '#8e8a80'; c.strokeStyle = '#1b120a'; c.lineWidth = 0.045;
      c.beginPath(); c.arc(0, 0, 0.42, 0, TAU); c.fill(); c.stroke();
      c.strokeStyle = 'rgba(30,25,20,.55)'; c.lineWidth = 0.025;
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + 0.2; c.beginPath(); c.moveTo(Math.cos(a) * 0.26, Math.sin(a) * 0.26); c.lineTo(Math.cos(a) * 0.42, Math.sin(a) * 0.42); c.stroke(); }
      c.beginPath(); c.arc(0, 0, 0.25, 0, TAU); c.fillStyle = '#1d3346'; c.fill(); c.strokeStyle = '#1b120a'; c.lineWidth = 0.04; c.stroke();
      c.lineCap = 'round'; c.strokeStyle = '#1b120a'; c.lineWidth = 0.11; c.beginPath(); c.moveTo(-0.5, 0); c.lineTo(0.5, 0); c.stroke();
      c.strokeStyle = '#7a4d22'; c.lineWidth = 0.06; c.stroke();
      c.fillStyle = '#6b4220'; c.strokeStyle = '#1b120a'; c.lineWidth = 0.03; c.beginPath(); c.arc(0, 0, 0.07, 0, TAU); c.fill(); c.stroke();
    });
  }
  function drawObjectsDirect(map, g, cp) {
    const under = UNDER(map.type);
    for (const d of map.doors || []) drawDoor(g, cp, d);
    for (const o of map.objs || []) {
      switch (o.t) {
        case 'chest': drawChest(g, cp, o); break;
        case 'pillar': drawPillar(g, cp, o); break;
        case 'stairs': drawStairs(g, cp, o); break;
        case 'stal': drawBoulder(g, cp, o, ['#77695a', '#9a8b78', '#2a2219']); break;
        case 'boulder': if (!(DM.Trees && DM.Trees.active)) drawBoulder(g, cp, o, ['#8d8d86', '#b0b0a8', '#2f2f2c']); break;
        case 'bush': if (!(DM.Trees && DM.Trees.active)) drawBush(g, cp, o); break;
        case 'campfire': drawCampfire(g, cp, o); break;
        case 'log': drawLog(g, cp, o); break;
        case 'fountain': drawFountain(g, cp, o); break;
        case 'stall': drawStall(g, cp, o); break;
        case 'table': drawTable(g, cp, o); break;
        case 'bed': drawBed(g, cp, o); break;
        case 'barrel': drawBarrel(g, cp, o); break;
        case 'well': drawWell(g, cp, o); break;
        default: break; // unknown prop: skipped
      }
    }
    if (!under) {
      const kinds = classify(map), tr = DM.makeRng(map.seed + '|trees'), trees = [];
      for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) if (kinds[y * map.w + x] === 'tree') trees.push([x, y, tr.int(1, 1e9)]);
      if (!(DM.Trees && DM.Trees.active)) { // generated trees: decor tree art on the decor layer (js/trees.js)
        for (const [x, y, sd] of trees) drawTree(g, cp, x, y, DM.makeRng('t' + sd), true);
        for (const [x, y, sd] of trees) drawTree(g, cp, x, y, DM.makeRng('t' + sd), false);
      }
    }
  }

  /* =================================================================== lift classic objects (difference of two classic renders) */
  let scratchA = null, scratchB = null;
  function liftClassicObjects(map, g, canv) {
    const W = canv.main.width, H = canv.main.height;
    if (!scratchA || scratchA.width !== W || scratchA.height !== H) { scratchA = mk(W, H); scratchB = mk(W, H); }
    const dummyGrid = mk(1, 1);
    const withObjs = Object.assign({}, map);
    const noObjs = Object.assign({}, map, { objs: [], doors: [] }); // keep buildings: their floors/walls come from our tile-based pass
    // trees are tile-based; the classic renderer draws them in both, so they cancel out.
    const savedGrid = canv.grid;
    classic(withObjs, { main: scratchA, grid: dummyGrid });
    classic(noObjs, { main: scratchB, grid: dummyGrid });
    void savedGrid;
    const a = scratchA.getContext('2d').getImageData(0, 0, W, H), b = scratchB.getContext('2d').getImageData(0, 0, W, H);
    const A = a.data, B = b.data;
    // alpha = max channel diff; where different, take "with objects" pixels
    for (let i = 0; i < A.length; i += 4) {
      const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2]));
      A[i + 3] = d < 6 ? 0 : Math.min(255, (d - 6) * 6);
    }
    const lay = mk(W, H); lay.getContext('2d').putImageData(a, 0, 0);
    g.drawImage(lay, 0, 0);
  }

  /* =================================================================== lighting */
  function lighting(g, map, cp, rng, K, pal, low) {
    const W = map.w * cp, H = map.h * cp;
    if (pal.light === 'warm') {
      // ambient darkness + warm pools around light sources (campfires) and a few seeded pools in rooms
      const amb = mk(W, H), ax = amb.getContext('2d');
      ax.fillStyle = pal.ambient; ax.fillRect(0, 0, W, H);
      ax.globalCompositeOperation = 'destination-out';
      const lights = [];
      for (const o of map.objs || []) if (o.t === 'campfire') lights.push([(o.x + 0.5) * cp, (o.y + 0.5) * cp, 3.2]);
      const rooms = (map.rooms || []).filter((r) => r.w >= 3 && r.h >= 3);
      const nPool = Math.min(rooms.length, map.size === 'large' ? 7 : map.size === 'medium' ? 5 : 3);
      const shuffled = rng.shuffle(rooms.slice());
      for (let i = 0; i < nPool; i++) { const r = shuffled[i]; if (map.tiles[Math.floor(r.y + r.h / 2) * map.w + Math.floor(r.x + r.w / 2)] === DM.T.ROCK) continue; /* erased room: no glow (the shuffle stays the same) */ lights.push([(r.x + r.w / 2) * cp, (r.y + r.h / 2) * cp, Math.max(2.6, Math.min(r.w, r.h) * 0.75)]); }
      if (!rooms.length) { // cave: seeded pools on floor
        const fl = [];
        for (let y = 1; y < map.h - 1; y++) for (let x = 1; x < map.w - 1; x++) if (map._base ? map._base[y * map.w + x] === DM.T.FLOOR : K(x, y) === 'floor') fl.push([x, y]); // generated floor only (drawn rooms get their own pools); erased squares are skipped below, so the picks stay putn't move the seeded pools
        const n = map.size === 'large' ? 8 : 5;
        for (let i = 0; i < n && fl.length; i++) { const [x, y] = fl.splice(rng.int(0, fl.length - 1), 1)[0]; if (map.tiles[y * map.w + x] !== DM.T.FLOOR) continue; lights.push([(x + 0.5) * cp, (y + 0.5) * cp, 3.4]); }
      }
      for (const r of map.newRooms || []) lights.push([(r.x + r.w / 2) * cp, (r.y + r.h / 2) * cp, Math.max(2.6, Math.min(r.w, r.h) * 0.75)]); // drawn rooms (js/rooms.js) get a light pool too
      for (const [x, y, rc] of lights) {
        const R = rc * cp, gr = ax.createRadialGradient(x, y, 0, x, y, R);
        gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.55, 'rgba(0,0,0,.75)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        ax.fillStyle = gr; ax.fillRect(x - R, y - R, R * 2, R * 2);
      }
      g.drawImage(amb, 0, 0);
      release(amb);
      // warm tint inside the pools
      g.save(); g.globalCompositeOperation = 'lighter';
      for (const [x, y, rc] of lights) {
        const R = rc * cp * 0.9, gr = g.createRadialGradient(x, y, 0, x, y, R);
        gr.addColorStop(0, `rgba(255,170,80,${pal.lightAlpha})`); gr.addColorStop(0.5, `rgba(255,140,50,${pal.lightAlpha * 0.4})`); gr.addColorStop(1, 'rgba(255,120,40,0)');
        g.fillStyle = gr; g.fillRect(x - R, y - R, R * 2, R * 2);
      }
      g.restore();
    }
    // soft vignette
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.hypot(W, H) * 0.55);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, `rgba(0,0,0,${pal.vignette})`);
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
  }

  /* ---------- terrain cache: the painted map (terrain + props + lighting) and its grid, keyed by the map's own data
     + quality. Re-loading the same seed (back button, TV re-sync, toggling back to a previous map) is a blit. ---------- */
  const CACHE_N = DM.lowMem ? 1 : 3; // entries (phones: 1 - Android blanks canvases past its memory limit) (each Large entry = 2 x 3200x1800 canvases ~ 46 MB)
  const tcache = [];
  function cacheKey(map, q) {
    let h = 2166136261;
    const str = map.type + '|' + map.size + '|' + map.seed + '|' + map.w + 'x' + map.h + '|' + q + '|cp' + DM.cellPx(map) + '|g' + DM.gridStrength + (DM.gridNight ? 'n' : '');
    const mix = (v) => { h ^= v & 0xff; h = Math.imul(h, 16777619); h ^= (v >> 8) & 0xff; h = Math.imul(h, 16777619); };
    for (let i = 0; i < str.length; i++) mix(str.charCodeAt(i));
    const tl = map.tiles || [];
    for (let i = 0; i < tl.length; i++) mix(tl[i] | 0);
    const cut = DM.Trees && DM.Trees.active ? DM.Trees.encode().join('.') : ''; // erased generated trees change the grid layer
    for (let i = 0; i < cut.length; i++) mix(cut.charCodeAt(i));
    const extra = JSON.stringify([map.objs || [], map.doors || [], map.buildings || [], map.rooms || [], map.newRooms || [], map.extraBuildings || []]);
    for (let i = 0; i < extra.length; i++) mix(extra.charCodeAt(i));
    return (h >>> 0).toString(36) + ':' + str;
  }
  function cacheGet(key) {
    const i = tcache.findIndex((e) => e.key === key);
    if (i < 0) return null;
    const e = tcache.splice(i, 1)[0]; tcache.push(e); return e;
  }
  function cachePut(key, canv, info) {
    if (DM.lowMem) { DM.paintedClearCache(); DM.paintedReleasePool(); } // free the old entry + scratch layers BEFORE allocating the copy
    const main = document.createElement('canvas'), grid = document.createElement('canvas');
    main.width = canv.main.width; main.height = canv.main.height; main.getContext('2d').drawImage(canv.main, 0, 0);
    grid.width = canv.grid.width; grid.height = canv.grid.height; grid.getContext('2d').drawImage(canv.grid, 0, 0);
    tcache.push({ key, main, grid, info: Object.assign({}, info) });
    while (tcache.length > CACHE_N) { const e = tcache.shift(); e.main.width = e.main.height = e.grid.width = e.grid.height = 0; }
  }
  DM.paintedClearCache = () => { while (tcache.length) { const e = tcache.pop(); e.main.width = e.main.height = e.grid.width = e.grid.height = 0; } };


  /* Small repeating floor texture made with this map's own floor painters (stone slabs + blotches + grain for dungeons, packed earth for caves),
     so paths drawn with the Draw tool (js/draw.js) get the same stones/colours as the generated floor. 6 x 4 squares, cached per seed + cell size. */
  let ftile = null;
  DM.paintedFloorTile = (map, cp) => {
    const key = map.type + '|' + map.seed + '|' + cp;
    if (ftile && ftile.key === key) return ftile.canvas;
    const pal = THEME[map.type]; if (!pal || (map.type !== 'dungeon' && map.type !== 'cave')) return null;
    const w = 6, h = 4, fake = { w, h, type: map.type, seed: map.seed }, rng = DM.makeRng(String(map.seed) + '|pathtile');
    const c = document.createElement('canvas'); c.width = w * cp; c.height = h * cp; const x = c.getContext('2d');
    x.fillStyle = map.type === 'cave' ? (pal.floor || '#7a6a55') : pal.grout; x.fillRect(0, 0, c.width, c.height);
    if (map.type === 'cave') caveFloor(x, rng, fake, cp, pal, false);
    else { stoneFloor(x, rng, fake, cp, pal, false); blotches(x, rng, w * cp, h * cp, w * h * 1.2, cp * 0.6, cp * 2.2, [[120, 98, 60], [235, 220, 175], [150, 130, 95]], 0.16); grain(x, rng, w * cp, h * cp, 0.07, Math.max(2, Math.round(cp / 16))); }
    const gd = x.getImageData(0, 0, c.width, c.height); for (let i = 3; i < gd.data.length; i += 4) gd.data[i] = 255; x.putImageData(gd, 0, 0); // grain leaves the tile see-through; a drawn path must be opaque over whatever is under it
    if (ftile) ftile.canvas.width = ftile.canvas.height = 0;
    ftile = { key, canvas: c }; return c;
  };
  DM.paintedBlobSprite = blobSprite; // soft colour blotch sprite (outdoor drawn paths use the generated dirt-path mottling)

  /* =================================================================== entry */
  DM.renderClassic = classic;
  DM.redrawGridOnly = (map, grid, cp) => { // re-stroke just the grid layer (grid strength / night changed) without re-rendering the map
    cp = cp || DM.cellPx(map);
    if (DM.paintedOff && DM.drawGridClassic) { grid.width = map.w * cp; grid.height = map.h * cp; DM.drawGridClassic(map, grid.getContext('2d'), cp); return; }
    classicGrid(map, { grid }, cp);
  };
  DM.render = function (map, canv, opts) {
    if (DM.paintedOff) return classic(map, canv);
    // Quality is an explicit setting only ('high' | 'low'): never switched automatically, so the same seed always
    // renders identical pixels (an automatic time-based drop made town/medium non-deterministic under load).
    const q = (opts && opts.quality) || (DM.paintedQuality === 'low' ? 'low' : 'high');
    const t0 = performance.now();
    let info;
    const key = cacheKey(map, q);
    const hit = DM.paintedCache === false ? null : cacheGet(key);
    if (hit) {
      canv.main.width = hit.main.width; canv.main.height = hit.main.height;
      canv.main.getContext('2d').drawImage(hit.main, 0, 0);
      canv.grid.width = hit.grid.width; canv.grid.height = hit.grid.height;
      canv.grid.getContext('2d').drawImage(hit.grid, 0, 0);
      const ms = performance.now() - t0;
      DM.lastRenderMs = ms; DM.lastRenderCached = true;
      return Object.assign({}, hit.info, { ms, cached: true });
    }
    if (DM.lowMem) { DM.paintedClearCache(); DM.paintedReleasePool(); } // phones: nothing from the previous map stays allocated while the new one paints
    try { info = paint(map, canv, q); } catch (e) { console.error('painted renderer failed, using classic', e); DM.paintedReleasePool(); return classic(map, canv); }
    if (DM.lowMem) DM.paintedReleasePool();
    // grid: classic draws it on canv.grid; reuse by rendering classic grid only
    classicGrid(map, canv, info.cp);
    if (DM.paintedCache !== false) cachePut(key, canv, info);
    DM.lastRenderCached = false;
    const ms = performance.now() - t0;
    DM.lastRenderMs = ms;
    info.painted = true; info.quality = q; info.ms = ms;
    return info;
  };
  function classicGrid(map, canv, cp) {
    const gc = canv.grid.getContext('2d'), W = map.w, H = map.h;
    canv.grid.width = W * cp; canv.grid.height = H * cp; gc.clearRect(0, 0, canv.grid.width, canv.grid.height);
    const kinds = classify(map);
    const K = (x, y) => kinds[y * W + x];
    const open = (x, y) => x >= 0 && y >= 0 && x < W && y < H && K(x, y) !== 'wall' && K(x, y) !== 'tree';
    const pcp = DM.gridPathCell(map), oc = DM.gridOpenCell(map); // squares covered by drawn paths, and squares of erased generated trees (js/trees.js), get grid lines too
    const pc = (x, y) => pcp(x, y) || oc(x, y);
    DM.drawGridLines(gc, cp, UNDER(map.type), (p) => {
      for (let y = 0; y < H; y++) for (let x = 0; x <= W; x++) {
      if (!((open(x - 1, y) && open(x, y)) || pc(x - 1, y) || pc(x, y))) continue;
      p.moveTo(x * cp, y * cp); p.lineTo(x * cp, (y + 1) * cp);
    }
      for (let y = 0; y <= H; y++) for (let x = 0; x < W; x++) {
      if (!((open(x, y - 1) && open(x, y)) || pc(x, y - 1) || pc(x, y))) continue;
      p.moveTo(x * cp, y * cp); p.lineTo((x + 1) * cp, y * cp);
    }
    });
  }
})(window);
