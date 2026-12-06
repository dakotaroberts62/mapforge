/* MapForge — map animation v2 (code-drawn, no assets): clearly visible, with three settings: Off / Subtle / Strong.
 * One extra canvas (#cAnim) sits above the static map, decor, shops and night overlay, and below tokens + fog, so tokens stay
 * readable and the player-view fog still fully covers it. Every effect is a pure function of time, so a still frame is reproducible.
 *   light pools that visibly brighten the floor (day and night) with dancing wobble, flame tongues on fires/torches/lamps/candles,
 *   rising embers + smoke wisps, lit windows, flowing water highlights + ripple rings + edge foam + glints, fireflies with trails
 *   (pollen by day), canopy sway waves, drifting cloud shadows by day, cave/dungeon mist + dust motes, big cauldron bubbles/steam,
 *   orb and rune pulses.
 * Sizes grow when the map is shown small (phone, whole-map view) so effects stay visible. Placement is seeded from `${map.seed}|anim`.
 * Drawing is capped at ~30 fps, only this canvas is redrawn, only what is on screen, sprites are cached; it pauses when the page is
 * hidden or Off. A governor first thins particles, then lowers fps (floor ~20), and while you drag/pan it runs light so dragging stays smooth.
 * State: A.mode 0 Off / 1 Subtle / 2 Strong (default Strong; Off with prefers-reduced-motion), localStorage `mf.anim2`,
 * URL hash `anim=0|1|2`, sent to the player/TV in the sync state as `anim`. On the player view nothing is drawn in fogged cells. */
(function (g) {
  'use strict';
  const DM = g.DM; if (!DM) return;
  const TAU = Math.PI * 2, PI = Math.PI, FPS_LEVELS = [30, 24, 20, 15], K_MAX = 28, MODES = ['Off', 'Subtle', 'Strong'];
  const A = { mode: 2, api: null, canvas: null, ctx: null, K: 20, src: null, sig: '', q: 0, fpsLevel: 0, busy: 0, stats: { frames: 0, ms: 0, max: 0, last: 0, items: 0 }, region: null, MODES };
  DM.Anim = A;
  Object.defineProperty(A, 'on', { get: () => A.mode > 0 });

  const reduced = () => { try { return !!(g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; } };
  const defMode = () => (reduced() ? 0 : 2);
  const stored = () => { try { const v = localStorage.getItem('mf.anim2'); return v === '0' || v === '1' || v === '2' ? +v : null; } catch (e) { return null; } };
  const fromHash = () => { const m = /(?:^|[#&])anim=([012])(?:&|$)/.exec(location.hash || ''); return m ? +m[1] : null; };
  const hashPart = () => (A.mode !== defMode() ? '&anim=' + A.mode : ''); // only written when it differs from the default
  const prevHE = DM.hashExtra;
  DM.hashExtra = () => (prevHE ? prevHE() : '') + hashPart();
  A.drivesFlies = () => !!(A.mode > 0 && A.api && A.api.map && A.api.map.type === 'forest'); // night.js skips its static fireflies then

  /* ---------------------------------------------------------------- seeded source lists */
  const KINDS = new Set(['torch', 'brazier', 'tree']);
  const items = () => ((typeof DM.decorItems === 'function' && DM.decorItems()) || []).filter((d) => d && KINDS.has(d.kind));
  const decorSig = () => items().map((d) => d.kind + d.x + ',' + d.y).join(';');
  const NONFIRE = new Set(['cauldron', 'orbTable', 'runes', 'displayCase']);

  function collect(map) {
    const rng = DM.makeRng(map.seed + '|anim'), T = DM.T, w = map.w, h = map.h, ph = () => rng.next() * TAU;
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : map.tiles[y * w + x]);
    const town = map.type === 'town', forest = map.type === 'forest', outdoor = town || forest;
    let warm = [], windows = [], shrooms = [];
    if (outdoor && DM.Night && DM.Night.collect) { const L = DM.Night.collect(map); warm = L.warm.slice(); windows = L.windows.slice(); shrooms = L.shrooms.slice(); }
    else {
      for (const o of map.objs || []) if (o.t === 'campfire') warm.push({ x: o.x + 0.5, y: o.y + 0.5, r: 5.5, a: 0.95, glow: 0.42, flame: 1 });
      for (const d of items()) if (d.kind === 'torch' || d.kind === 'brazier') { const big = d.kind === 'brazier'; warm.push({ x: d.x + 0.5, y: d.y + 0.5, r: big ? 3.6 : 2.6, a: 0.85, glow: big ? 0.38 : 0.3, flame: big ? 0.8 : 0.55 }); }
    }
    const S = { warm: [], windows: [], flies: [], shrooms: [], spark: [], glints: [], rings: [], foam: [], trees: [], mist: [], dust: [], clouds: [], cauldrons: [], orbs: [], runes: [], embers: [], smokes: [], flow: 0 };
    for (const l of warm) {
      const e = { x: l.x, y: l.y, r: l.r, glow: l.glow, flame: l.flame || 0.5, col: l.col || '255,150,60', lamp: !!l.lamp, k: l.k, ph: ph(), sp: 0.8 + rng.next() * 0.45 };
      e.fire = !NONFIRE.has(e.k) && e.flame >= 0.45;
      S.warm.push(e);
      if (e.fire && (e.flame >= 0.78 || e.k === 'oven')) S.embers.push(e);
      if (e.fire && (e.k === 'hearth' || e.k === 'forge' || e.k === 'oven' || (!e.k && e.flame >= 0.95))) S.smokes.push(e);
      if (l.k === 'cauldron') S.cauldrons.push(e); else if (l.k === 'orbTable') S.orbs.push(e); else if (l.k === 'runes') S.runes.push(e);
    }
    for (const q of windows) S.windows.push({ x: q.x, y: q.y, v: q.v, tav: q.tav, ph: ph() });
    for (const s of shrooms) S.shrooms.push({ x: s.x, y: s.y, ph: ph() });
    S.flow = rng.next() < 0.5 ? 1 : -1; // water flows down/right or up/left
    let floorN = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = map.tiles[y * w + x];
      if (t === T.WATER) {
        const n = 1 + (rng.next() < 0.35 ? 1 : 0);
        let rx = 0, ry = 0; for (let d = 1; d <= 3; d++) { if (at(x + d, y) === T.WATER) rx++; if (at(x - d, y) === T.WATER) rx++; if (at(x, y + d) === T.WATER) ry++; if (at(x, y - d) === T.WATER) ry++; }
        const vert = ry > rx; // streaks flow along the longer way of the water body
        for (let i = 0; i < n; i++) S.spark.push({ x: x + rng.next(), y: y + rng.next(), ph: rng.next(), sp: 0.5 + rng.next() * 0.9, v: vert });
        if (rng.next() < 0.4) S.glints.push({ x: x + 0.15 + rng.next() * 0.7, y: y + 0.15 + rng.next() * 0.7, ph: ph(), sp: 1.1 + rng.next() * 1.8 });
        if (rng.next() < 0.08) S.rings.push({ x: x + 0.2 + rng.next() * 0.6, y: y + 0.2 + rng.next() * 0.6, ph: rng.next(), sp: 0.4 + rng.next() * 0.3 });
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
          const nt = at(x + dx, y + dy); if (nt === -1 || nt === T.WATER || nt === T.BRIDGE) continue;
          for (let k = 0; k < 3; k++) { const a = (k + 0.5) / 3 + (rng.next() - 0.5) * 0.2; S.foam.push({ x: x + 0.5 + dx * 0.48 + (dy ? (a - 0.5) : 0), y: y + 0.5 + dy * 0.48 + (dx ? (a - 0.5) : 0), nx: dx, ny: dy, ph: ph(), sp: 1 + rng.next() * 0.8 }); }
        }
      } else if (t === T.TREE) S.trees.push({ x: x + 0.5, y: y + 0.5, ph: ph() });
      else if (t === T.FLOOR) floorN++;
    }
    for (const d of items()) if (d.kind === 'tree') S.trees.push({ x: d.x + 0.5, y: d.y + 0.5, ph: ph() });
    if (outdoor) { // fireflies at night, drifting pollen by day
      const nf = Math.min(300, Math.round(w * h / (forest ? 11 : 60)));
      for (let i = 0, tries = 0; i < nf && tries < nf * 12; tries++) {
        const x = rng.next() * w, y = rng.next() * h, t = at(Math.floor(x), Math.floor(y));
        if (forest ? t === T.ROCK || t === T.WATER : !(t === T.GRASS || t === T.GARDEN || t === T.FIELD)) continue;
        S.flies.push({ x, y, s: 0.6 + rng.next() * 0.7, ph: ph() }); i++;
      }
      const nc = Math.max(3, Math.round(w * h / 150));
      for (let i = 0; i < nc; i++) S.clouds.push({ y: rng.next() * h, x0: rng.next() * (w + 24), sw: 5 + rng.next() * 6, v: 0.75 + rng.next() * 0.5, a: 0.8 + rng.next() * 0.4, f: rng.next() < 0.5 });
    }
    if (map.type === 'cave' || map.type === 'dungeon') {
      const want = Math.min(90, Math.max(8, Math.round(floorN / 30))), p = want / Math.max(1, floorN), pd = Math.min(280, Math.max(20, Math.round(floorN / 5))) / Math.max(1, floorN);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (map.tiles[y * w + x] === T.FLOOR) {
        if (rng.next() < p) S.mist.push({ x: x + 0.5, y: y + 0.5, ph: ph(), sz: 2.4 + rng.next() * 2.2 });
        if (rng.next() < pd) S.dust.push({ x: x + rng.next(), y: y + rng.next(), ph: ph(), s: 0.6 + rng.next() * 0.8 });
      }
    }
    S.counts = { warm: S.warm.length, windows: S.windows.length, flies: S.flies.length, water: S.spark.length, glints: S.glints.length, rings: S.rings.length, foam: S.foam.length, trees: S.trees.length, mist: S.mist.length, dust: S.dust.length, clouds: S.clouds.length, cauldrons: S.cauldrons.length, orbs: S.orbs.length, runes: S.runes.length, embers: S.embers.length, smokes: S.smokes.length };
    S.any = Object.values(S.counts).some((n) => n > 0);
    return S;
  }
  function sources() {
    const map = A.api && A.api.map; if (!map) return null;
    const sig = map.seed + '|' + map.type + '|' + map.w + 'x' + map.h + '|' + (map.shops ? map.shops.length : 0) + '|' + decorSig();
    if (!A.src || sig !== A.sig) { A.sig = sig; A.src = collect(map); }
    return A.src;
  }
  A.sources = sources;

  /* ---------------------------------------------------------------- cached sprites */
  const SPR = new Map();
  function sprite(key, w, h, paint) {
    let s = SPR.get(key); if (s) return s;
    s = document.createElement('canvas'); s.width = w; s.height = h; paint(s.getContext('2d'), w, h); SPR.set(key, s); return s;
  }
  const radial = (c, col, stops) => { const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32); for (const [o, a] of stops) gr.addColorStop(o, `rgba(${col},${a})`); c.fillStyle = gr; c.fillRect(0, 0, 64, 64); };
  const glowS = (col) => sprite('g' + col, 64, 64, (c) => radial(c, col, [[0, 1], [0.3, 0.55], [0.65, 0.16], [1, 0]]));
  const poolS = (col) => sprite('p' + col, 64, 64, (c) => radial(c, col, [[0, 1], [0.35, 0.72], [0.7, 0.3], [1, 0]]));
  const blobS = (key, col, mid) => sprite('b' + key, 64, 64, (c) => radial(c, col, [[0, 1], [mid, 0.55], [1, 0]]));
  const starS = () => sprite('star', 64, 64, (c) => {
    radial(c, '255,255,255', [[0, 1], [0.12, 0.7], [0.3, 0]]);
    for (const a of [0, PI / 2]) { c.save(); c.translate(32, 32); c.rotate(a); c.scale(1, 0.09); const gr = c.createRadialGradient(0, 0, 0, 0, 0, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = gr; c.fillRect(-32, -32 / 0.09, 64, 64 / 0.09); c.restore(); }
  });
  const streakS = (col, ang) => sprite('s' + col + ang, 64, 64, (c) => {
    c.translate(32, 32); c.rotate(ang * PI / 8); c.scale(1, 0.16); const gr = c.createRadialGradient(0, 0, 0, 0, 0, 30);
    gr.addColorStop(0, `rgba(${col},1)`); gr.addColorStop(0.5, `rgba(${col},.5)`); gr.addColorStop(1, `rgba(${col},0)`); c.fillStyle = gr; c.fillRect(-32, -32 / 0.16, 64, 64 / 0.16);
  });
  const petalS = (inner) => sprite('pt' + inner, 40, 80, (c) => { // flame tongue: base at bottom centre, tip up
    const gr = c.createLinearGradient(0, 80, 0, 0);
    if (inner) { gr.addColorStop(0, 'rgba(255,250,220,.95)'); gr.addColorStop(0.5, 'rgba(255,225,120,.8)'); gr.addColorStop(1, 'rgba(255,190,60,0)'); }
    else { gr.addColorStop(0, 'rgba(255,190,70,.95)'); gr.addColorStop(0.5, 'rgba(255,100,20,.75)'); gr.addColorStop(1, 'rgba(255,50,10,0)'); }
    c.fillStyle = gr; c.beginPath(); c.moveTo(20, 80); c.bezierCurveTo(-6, 56, 6, 22, 20, 0); c.bezierCurveTo(34, 22, 46, 56, 20, 80); c.fill();
  });
  const cloudS = () => sprite('cloud', 256, 128, (c) => {
    for (const [x, y, r, a] of [[90, 70, 62, 0.8], [140, 56, 70, 1], [190, 72, 56, 0.8], [118, 86, 50, 0.7], [166, 90, 46, 0.7], [60, 76, 40, 0.5], [214, 80, 36, 0.5]]) {
      const gr = c.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(8,22,40,${0.8 * a})`); gr.addColorStop(0.55, `rgba(8,22,40,${0.5 * a})`); gr.addColorStop(1, 'rgba(10,26,44,0)'); c.fillStyle = gr; c.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  });
  const hh = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  // flicker noise in [-1,1] built from three fast sine bands
  const nz = (t, e) => { const a = t * e.sp; return Math.sin(a * 9.1 + e.ph) * 0.45 + Math.sin(a * 17.7 + e.ph * 1.9) * 0.35 + Math.sin(a * 31.3 + e.ph * 2.7) * 0.2; };

  /* ---------------------------------------------------------------- one frame (pure function of t) */
  function draw(t, o) {
    o = o || {};
    const api = A.api, c = A.canvas, x = A.ctx, map = api && api.map, info = api && api.info, mode = o.mode != null ? o.mode : A.mode; if (!map || !info || !c || !c.width || !mode) return 0;
    const S = sources(); if (!S) return 0;
    const K = A.K, W = map.w, H = map.h, night = !!(DM.Night && DM.Night.active && DM.Night.active()), strong = mode === 2, under = map.type === 'cave' || map.type === 'dungeon', lit = night || under; // `lit`: dark surroundings, so firelight reads at full strength
    const G = strong ? 1 : 0.55, SZ = strong ? 1 : 0.82; // overall alpha gain / size for Subtle
    const qd = o.full ? 0 : Math.max(A.q, A.busy ? 2 : 0);
    // visible window in cells (+margin for glows)
    let x0 = 0, y0 = 0, x1 = W, y1 = H, zb = 1;
    if (!o.full) {
      const v = api.view, cp = info.cp, vw = api.vp.clientWidth, vh = api.vp.clientHeight, m = 1.5;
      x0 = Math.max(0, -v.x / v.s / cp - m); x1 = Math.min(W, (vw - v.x) / v.s / cp + m); y0 = Math.max(0, -v.y / v.s / cp - m); y1 = Math.min(H, (vh - v.y) / v.s / cp + m);
      zb = clamp(Math.sqrt(26 / (cp * v.s)), 1, 2); // map shown small (phone / whole-map view): grow the small effects
    }
    const zp = 1 + (zb - 1) * 0.45, zq = Math.sqrt(zb), area = (x1 - x0) * (y1 - y0);
    // fog: on the player view, nothing is drawn in cells that are still hidden
    const f = api.S && api.S.fog, hid = !o.all && f && f.on && api.pv() ? f.cells : null, fw = f ? f.w : 0;
    const shown = (px, py) => !hid || (px >= 0 && py >= 0 && px < fw && py < f.h && hid[(py | 0) * fw + (px | 0)] === 1);
    const inV = (px, py, r) => px > x0 - r && px < x1 + r && py > y0 - r && py < y1 + r;
    let st = (area > 1500 ? 2 : 1) + qd; if (!strong) st += 1; // particle stride: thinner when zoomed far out, busy, or Subtle
    const nEmb = qd ? 3 : strong ? 6 : 3, dayK = night ? 1 : 0.8;
    // clear what the last frame drew
    x.setTransform(1, 0, 0, 1, 0, 0);
    const R = A.region; if (R) x.clearRect(R[0], R[1], R[2], R[3]); else x.clearRect(0, 0, c.width, c.height);
    const px0 = Math.max(0, Math.floor((x0 - 12) * K)), py0 = Math.max(0, Math.floor((y0 - 12) * K));
    A.region = [px0, py0, Math.min(c.width, Math.ceil((x1 + 12) * K)) - px0, Math.min(c.height, Math.ceil((y1 + 12) * K)) - py0];
    let n = 0;
    const put = (s, cx, cy, r, a) => { a *= G; if (a <= 0.003) return; x.globalAlpha = a > 1 ? 1 : a; x.drawImage(s, (cx - r) * K, (cy - r) * K, 2 * r * K, 2 * r * K); n++; };
    const wind = Math.sin(t * 0.13) * 0.25 + 0.55; // gentle wind (cells/s) for smoke/embers

    // 1. cloud shadows drifting across outdoor maps by day
    x.globalCompositeOperation = 'source-over';
    if (!night && S.clouds.length) {
      const cs = cloudS(), tw = W + 26;
      for (const q of S.clouds) {
        const cw = q.sw * 2.2, ch = cw * 0.5, px = ((q.x0 + t * q.v) % tw) - 13, py = q.y + Math.sin(t * 0.05 + q.x0) * 1.2;
        if (!inV(px, py, cw)) continue; x.globalAlpha = (strong ? 0.62 : 0.4) * q.a; x.drawImage(cs, (px - cw / 2) * K, (py - ch / 2) * K, cw * K, ch * K); n++;
      }
    }
    // 2. mist (caves, dungeons)
    if (S.mist.length) { const s = blobS('mist', '225,235,248', 0.5); for (const q of S.mist) { const px = q.x + Math.sin(t * 0.11 + q.ph) * 2.4, py = q.y + Math.cos(t * 0.085 + q.ph * 1.7) * 1.7; if (!inV(px, py, q.sz) || !shown(q.x, q.y)) continue; put(s, px, py, q.sz, 0.22 + 0.08 * Math.sin(t * 0.3 + q.ph * 3)); } }
    // 3. canopy: a wind gust travels across the trees; crowns swing, shadows and light patches slide over them
    if (S.trees.length) {
      const sh = blobS('leaf', '3,16,5', 0.5), lt = glowS('255,250,190'), tn = night ? 0.4 : 1;
      for (let i = 0; i < S.trees.length; i += st) {
        const q = S.trees[i]; if (!inV(q.x, q.y, 1.2) || !shown(q.x, q.y)) continue;
        const gw = Math.sin(t * 1.15 - (q.x * 0.33 + q.y * 0.21)), sw = 0.3 + 0.16 * gw;
        put(sh, q.x + Math.sin(t * 0.95 + q.ph) * sw, q.y + Math.cos(t * 0.7 + q.ph * 1.3) * sw * 0.8, 0.95, (0.42 + 0.16 * gw) * tn);
        put(sh, q.x + Math.cos(t * 1.3 + q.ph * 2) * 0.45, q.y + Math.sin(t * 1.1 + q.ph) * 0.4, 0.45, 0.32 * tn);
      }
      x.globalCompositeOperation = 'lighter';
      for (let i = 0; i < S.trees.length; i += st) {
        const q = S.trees.length ? S.trees[i] : null; if (!q || !inV(q.x, q.y, 1.2) || !shown(q.x, q.y)) continue;
        const gw = Math.sin(t * 1.15 - (q.x * 0.33 + q.y * 0.21));
        put(lt, q.x - Math.sin(t * 0.95 + q.ph) * 0.38, q.y - Math.cos(t * 0.7 + q.ph * 1.3) * 0.3, 0.6, (night ? 0.06 : 0.4 + 0.16 * gw) * (0.7 + 0.3 * Math.sin(t * 1.7 + q.ph)));
      }
      x.globalCompositeOperation = 'source-over';
    }
    // 4. water: edge foam, flowing highlights, ripple rings, glints
    if (S.spark.length) {
      const fm = blobS('foam', '255,255,255', 0.4), col = night ? '190,215,255' : '255,255,255', sk = streakS(col, S.flow);
      if (qd < 2) for (let i = 0; i < S.foam.length; i += st) {
        const q = S.foam[i]; if (!inV(q.x, q.y, 0.5) || !shown(q.x, q.y)) continue;
        const lap = Math.sin(t * q.sp + q.ph), off = lap * 0.07;
        put(fm, q.x - q.nx * off, q.y - q.ny * off, (0.12 + 0.05 * lap) * zq * SZ, (0.45 + 0.3 * lap) * (night ? 0.7 : 1));
      }
      const skH = streakS(col, 0), skV = streakS(col, 4), fl2 = S.flow;
      for (let i = 0; i < S.spark.length; i += st) {
        const q = S.spark[i], u = (t * q.sp * 0.22 + q.ph) % 1, s2 = (u - 0.5) * 1.5 * fl2, px = q.x + (q.v ? 0 : s2), py = q.y + (q.v ? s2 : 0); if (!inV(px, py, 0.7) || !shown(q.x, q.y)) continue;
        put(q.v ? skV : skH, px, py, 0.55 * zq * SZ, Math.pow(Math.sin(PI * u), 1.4) * (night ? 0.6 : 0.8));
      }
      x.lineWidth = Math.max(1.5, K * 0.06) * zq; x.strokeStyle = night ? 'rgb(205,226,255)' : 'rgb(255,255,255)';
      for (let i = 0; i < S.rings.length; i += st) {
        const q = S.rings[i]; if (!inV(q.x, q.y, 1.2) || !shown(q.x, q.y)) continue;
        for (let k = 0; k < 2; k++) {
          const p = (t * q.sp + q.ph + k * 0.3) % 1; x.globalAlpha = 0.7 * G * Math.pow(1 - p, 1.4) * Math.min(1, p * 6);
          x.beginPath(); x.arc(q.x * K, q.y * K, (0.08 + 0.9 * p) * zq * SZ * K, 0, TAU); x.stroke(); n++;
        }
      }
    }
    // 5. smoke wisps rising from big fires, hearths, forges and ovens
    if (S.smokes.length) {
      const sm = blobS(night ? 'smokeN' : 'smokeD', night ? '165,178,205' : '92,92,100', 0.4);
      for (const l of S.smokes) {
        if (!inV(l.x, l.y, 4) || !shown(l.x, l.y)) continue;
        for (let i = 0; i < (strong ? 4 : 2); i++) {
          const u = t / 3.6 + l.ph * 0.2 + i / (strong ? 4 : 2), p = u - Math.floor(u), nn = Math.floor(u);
          const sx = l.x + (hh(nn, i + l.ph) - 0.5) * 0.3 + wind * 1.3 * p + Math.sin(t * 1.3 + i * 2 + l.ph) * 0.12 * p, sy = l.y - 0.2 - 2.1 * p;
          put(sm, sx, sy, (0.2 + 0.5 * p) * zq * SZ, (night ? 0.2 : 0.3) * Math.sin(PI * Math.min(1, p * 1.05)) * (p < 0.12 ? p / 0.12 : 1));
        }
      }
    }
    // 6. lights: dancing pools that change the floor brightness, flame tongues, embers, windows (additive)
    x.globalCompositeOperation = 'lighter';
    const core = glowS('255,228,160'), pf = petalS(0), pi = petalS(1);
    for (const l of S.warm) {
      if (!inV(l.x, l.y, l.r * zp) || !shown(l.x, l.y)) continue;
      const amp = l.lamp ? 0.3 : l.flame >= 0.78 ? 0.62 : 0.5, nv = nz(t, l), v = 1 - amp * (0.5 - 0.5 * nv);
      const rr = l.r * (lit ? 0.95 : 0.72) * zp * (0.9 + 0.12 * v) * (strong ? 1 : 0.8), jx = 0.12 * Math.sin(t * 3.1 + l.ph) * zp, jy = 0.1 * Math.cos(t * 2.6 + l.ph * 1.4) * zp;
      const base = Math.min(0.7, l.glow * (lit ? 1.0 : 1.1)) * v;
      put(poolS(l.col), l.x + jx, l.y + jy, rr, base);
      put(poolS(l.col), l.x - jx * 1.6, l.y - jy * 1.6, rr * 0.55, base * 0.8 * (0.7 + 0.3 * Math.sin(t * 5.3 + l.ph * 2)));
      if (l.fire) { // flame tongues around the source
        const np = l.lamp ? 3 : strong ? 5 : 4, len = (0.16 + 0.3 * l.flame) * zq * SZ * (l.lamp ? 0.7 : 1);
        for (let i = 0; i < np; i++) {
          const a = i * TAU / np + l.ph + Math.sin(t * (2.1 + i * 0.37) + l.ph) * 0.5, e = { sp: l.sp * (1 + i * 0.13), ph: l.ph + i * 1.9 }, L = len * (0.75 + 0.5 * (0.5 + 0.5 * nz(t, e)));
          x.save(); x.translate(l.x * K, l.y * K); x.rotate(a + PI / 2 * 0); x.globalAlpha = Math.min(1, 0.95 * G * (lit ? 1 : 0.9)); x.drawImage(pf, -L * 0.34 * K, -L * K, L * 0.68 * K, L * K);
          x.globalAlpha = Math.min(1, 0.9 * G); x.drawImage(pi, -L * 0.2 * K, -L * 0.62 * K, L * 0.4 * K, L * 0.62 * K); x.restore(); n += 2;
        }
      }
      put(core, l.x, l.y, (0.2 + 0.2 * l.flame) * zq * SZ * (0.85 + 0.3 * v), (lit ? 0.95 : 0.8) * v);
    }
    // embers drifting up from big fires
    for (const l of S.embers) {
      if (!inV(l.x, l.y, 3) || !shown(l.x, l.y)) continue;
      for (let i = 0; i < nEmb; i++) {
        const u = t * 0.62 * (0.75 + 0.1 * i) + l.ph * 0.3 + i / nEmb, nn = Math.floor(u), p = u - nn;
        put(core, l.x + (hh(nn, i + l.ph) - 0.5) * 0.35 + wind * 0.9 * p + Math.sin(t * 3 + i * 1.7 + l.ph) * 0.1 * p, l.y - 0.1 - 1.7 * p, 0.12 * (1 - p * 0.55) * zq * SZ, (1 - p) * (1 - p * 0.3) * 1.15);
      }
    }
    // lit windows
    if (S.windows.length) {
      const wg = poolS('255,170,80');
      for (const q of S.windows) {
        if (!inV(q.x, q.y, 2) || !shown(q.x, q.y)) continue;
        const v = 0.82 + 0.18 * Math.sin(t * 2.3 + q.ph) * Math.sin(t * 0.9 + q.ph * 2.1) + 0.06 * Math.sin(t * 9 + q.ph);
        put(wg, q.x, q.y, (q.tav ? 1.9 : 1.4) * zp, (night ? (q.tav ? 0.5 : 0.4) : 0.26) * v);
        if (night) { x.globalAlpha = Math.min(1, (q.tav ? 0.6 : 0.5) * v * G); x.fillStyle = 'rgb(255,205,110)'; const a = 0.38 * K, b = 0.14 * K; if (q.v) x.fillRect(q.x * K - b / 2, q.y * K - a / 2, b, a); else x.fillRect(q.x * K - a / 2, q.y * K - b / 2, a, b); n++; }
      }
    }
    // 7. magic: cauldron glow + steam, orb pulse + rings, rune circle + glints, glowing mushrooms
    for (const q of S.cauldrons) {
      if (!inV(q.x, q.y, 2) || !shown(q.x, q.y)) continue;
      put(poolS('110,255,160'), q.x, q.y, 1.5 * zp, (night ? 0.55 : 0.4) + 0.2 * Math.sin(t * 2.6 + q.ph));
    }
    for (const q of S.orbs) {
      if (!inV(q.x, q.y, 2.5) || !shown(q.x, q.y)) continue;
      const s = Math.sin(t * 2.2 + q.ph);
      put(poolS('165,125,255'), q.x, q.y, (1.35 + 0.3 * s) * zp, (night ? 0.75 : 0.55) + 0.25 * s); put(glowS('240,225,255'), q.x, q.y, (0.3 + 0.07 * s) * zq, 0.7 + 0.3 * s);
      const os = glowS('215,190,255'); for (let k = 0; k < 5; k++) { const a = k * TAU / 5 + t * 1.3 * (k % 2 ? 1 : -1), rr = 0.5 + 0.08 * Math.sin(t * 2 + k); put(os, q.x + Math.cos(a) * rr, q.y + Math.sin(a) * rr, 0.14 * zq, 0.9); }
    }
    for (const q of S.runes) {
      if (!inV(q.x, q.y, 2.5) || !shown(q.x, q.y)) continue;
      put(poolS('175,135,255'), q.x, q.y, 1.9 * zp, (night ? 0.4 : 0.3) + 0.2 * Math.sin(t * 1.6 + q.ph));
      const gs = glowS('225,205,255');
      for (let k = 0; k < 8; k++) { const a = k * TAU / 8 + t * 0.3, sn = Math.sin(t * 1.9 + k * 0.8 + q.ph); put(gs, q.x + Math.cos(a) * 0.85, q.y + Math.sin(a) * 0.85, 0.25 * zq, sn * sn); }
    }
    if (night) for (const q of S.shrooms) { if (!inV(q.x, q.y, 1.5) || !shown(q.x, q.y)) continue; put(poolS('80,255,220'), q.x, q.y, 1.2 * zp, 0.22 + 0.16 * Math.sin(t * 1.8 + q.ph)); }
    // 8. fireflies with trails (night) / drifting pollen (day) / glints on the water
    if (S.flies.length) {
      if (night) {
        const fg = glowS('225,255,110'), fc = glowS('252,255,205');
        for (let i = 0; i < S.flies.length; i += (qd ? 2 : 1) * (area > 1500 ? 2 : 1) * (strong ? 1 : 2)) {
          const q = S.flies[i];
          for (let k = 0; k < (qd || area > 1500 ? 3 : 6); k++) {
            const tt = t - k * 0.09, px = q.x + Math.sin(tt * 0.62 * q.s + q.ph) * 1.1 + Math.sin(tt * 1.5 + q.ph * 2) * 0.35, py = q.y + Math.cos(tt * 0.5 * q.s + q.ph * 1.3) * 0.9 + Math.cos(tt * 1.2 + q.ph) * 0.3;
            if (!inV(px, py, 0.9) || !shown(q.x, q.y)) break;
            const b = Math.sin(tt * (1 + q.s) + q.ph * 3), a = 0.3 + 0.7 * (b > 0 ? b * b : 0), fade = k === 0 ? 1 : Math.pow(1 - k / 7, 1.6) * 0.6;
            if (k === 0) { put(fg, px, py, (0.75 * q.s + 0.28) * zq, 0.85 * a); put(fc, px, py, 0.16 * zq, a); } else put(fg, px, py, (0.22 + 0.2 * q.s) * zq, 0.7 * a * fade);
          }
        }
      } else {
        const pg = glowS('255,250,200');
        for (let i = 0; i < S.flies.length; i += (qd ? 2 : 1) * (strong ? 1 : 2)) {
          const q = S.flies[i], px = q.x + Math.sin(t * 0.35 * q.s + q.ph) * 1.6 + t * 0.15 * q.s * 0, py = q.y + Math.cos(t * 0.27 * q.s + q.ph * 1.3) * 1.2 - Math.sin(t * 0.5 + q.ph) * 0.4;
          if (!inV(px, py, 0.6) || !shown(q.x, q.y)) continue; put(pg, px, py, 0.24 * zq * SZ, 0.6 + 0.4 * Math.sin(t * 1.9 + q.ph * 3));
        }
      }
    }
    if (S.glints.length && qd < 2) {
      const sr = starS();
      for (let i = 0; i < S.glints.length; i += st) {
        const q = S.glints[i]; if (!inV(q.x, q.y, 0.5) || !shown(q.x, q.y)) continue;
        const s2 = Math.sin(t * q.sp + q.ph); if (s2 < 0.55) continue; put(sr, q.x, q.y, 0.3 * zq * SZ, (s2 - 0.55) / 0.45);
      }
    }
    // 9. dust motes in caves and dungeons
    if (S.dust.length) {
      const dg = glowS('255,238,205');
      for (let i = 0; i < S.dust.length; i += st) {
        const q = S.dust[i], px = q.x + Math.sin(t * 0.23 * q.s + q.ph) * 1.1, py = q.y + Math.cos(t * 0.19 * q.s + q.ph * 1.6) * 0.8 - ((t * 0.07 * q.s) % 1) * 0.5;
        if (!inV(px, py, 0.5) || !shown(q.x, q.y)) continue; const tw = 0.5 + 0.5 * Math.sin(t * 1.4 + q.ph * 4); put(dg, px, py, 0.15 * zq * SZ, 0.3 + 0.7 * tw * tw);
      }
    }
    x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
    // 10. cauldron bubbles + steam: big, crisp
    if (S.cauldrons.length) {
      const stm = blobS('steam', '190,255,215', 0.4);
      for (const q of S.cauldrons) {
        if (!inV(q.x, q.y, 2.5) || !shown(q.x, q.y)) continue;
        for (let i = 0; i < 2; i++) { const u = t / 2.6 + i * 0.5 + q.ph * 0.2, p = u - Math.floor(u); put(stm, q.x + Math.sin(t + i * 3 + q.ph) * 0.18 * p, q.y - 0.1 - 1.2 * p, (0.18 + 0.35 * p) * zq * SZ, 0.34 * Math.sin(PI * p)); }
        x.lineWidth = Math.max(1.5, K * 0.05) * zq;
        for (let i = 0; i < (strong ? 9 : 5); i++) {
          const cyc = 1.2 + 0.19 * i, u = t / cyc + i * 0.37 + q.ph * 0.2, nn = Math.floor(u), p = u - nn;
          const ang = hh(nn, i + q.ph) * TAU, rad = Math.sqrt(hh(i + q.ph, nn)) * 0.27, bx = q.x + Math.cos(ang) * rad, by = q.y + Math.sin(ang) * rad;
          const r = (0.03 + 0.1 * Math.pow(Math.min(1, p / 0.85), 0.7)) * zq * SZ, pop = p > 0.85 ? (p - 0.85) / 0.15 : 0;
          x.globalAlpha = (1 - pop) * G; x.fillStyle = 'rgba(170,255,200,.45)'; x.strokeStyle = pop ? 'rgb(245,255,248)' : 'rgb(215,255,230)';
          x.beginPath(); x.arc(bx * K, by * K, (r + pop * 0.07 * zq) * K, 0, TAU); if (!pop) x.fill(); x.stroke();
          if (!pop) { x.fillStyle = 'rgba(255,255,255,.9)'; x.beginPath(); x.arc((bx - r * 0.35) * K, (by - r * 0.35) * K, Math.max(1, r * 0.22 * K), 0, TAU); x.fill(); } n++;
        }
      }
      x.globalAlpha = 1;
    }
    // rune circle + orb rings (crisp strokes)
    if (S.runes.length || S.orbs.length) {
      x.lineWidth = Math.max(1.5, K * 0.06) * zq;
      for (const q of S.runes) { if (!inV(q.x, q.y, 2) || !shown(q.x, q.y)) continue; const p = (t * 0.45 + q.ph) % 1; x.strokeStyle = 'rgb(225,205,255)'; x.globalAlpha = (0.55 + 0.3 * Math.sin(t * 2 + q.ph)) * G; x.beginPath(); x.arc(q.x * K, q.y * K, (0.8 + 0.06 * Math.sin(t * 2)) * K, 0, TAU); x.stroke(); x.globalAlpha = 0.7 * (1 - p) * G; x.beginPath(); x.arc(q.x * K, q.y * K, (0.4 + 1.1 * p) * K, 0, TAU); x.stroke(); n += 2; }
      for (const q of S.orbs) { if (!inV(q.x, q.y, 2) || !shown(q.x, q.y)) continue; x.strokeStyle = 'rgb(220,200,255)'; for (let k = 0; k < 2; k++) { const p = (t * 0.55 + q.ph + k * 0.5) % 1; x.globalAlpha = 0.75 * (1 - p) * G; x.beginPath(); x.arc(q.x * K, q.y * K, (0.25 + 1.4 * p) * K, 0, TAU); x.stroke(); n++; } }
      x.globalAlpha = 1;
    }
    // fog rule, belt and braces: clear every hidden cell on the player view
    if (hid) {
      x.globalCompositeOperation = 'destination-out'; x.fillStyle = '#000';
      const ya = Math.max(0, Math.floor(y0)), yb = Math.min(H, Math.ceil(y1)), xa = Math.max(0, Math.floor(x0)), xb = Math.min(W, Math.ceil(x1));
      for (let yy = ya; yy < yb; yy++) { let rs = -1; for (let xx = xa; xx <= xb; xx++) { const hd = xx < xb && hid[yy * fw + xx] !== 1; if (hd && rs < 0) rs = xx; else if (!hd && rs >= 0) { x.fillRect(rs * K, yy * K, (xx - rs) * K, K); rs = -1; } } }
      x.globalCompositeOperation = 'source-over';
    }
    A.stats.items = n;
    return n;
  }
  A.draw = draw;

  /* ---------------------------------------------------------------- loop, governor, state, UI */
  let raf = 0, last = 0, hidden = false, busyT = 0;
  const T0 = performance.now(), nowT = () => (performance.now() - T0) / 1000;
  A.running = () => !!(A.mode > 0 && A.api && A.api.map && A.api.info && A.canvas && A.canvas.width && !hidden && !document.hidden && A.src && A.src.any);
  A.fps = () => (A.busy ? 15 : FPS_LEVELS[A.fpsLevel]);
  // Frame governor: ~30 fps normally. If a drawn frame makes the page's next frame slow (weak phone, software compositing) it first thins
  // particles (quality 0→1→2), and only then lowers fps, never below 20 unless the page is crawling (then 15). While you drag or pan it
  // runs light (15 fps, thin) so token dragging stays smooth.
  let after = 0, ema = 0, cnt = 0;
  function tick(now) {
    raf = 0; if (!A.running()) { after = 0; return; }
    raf = requestAnimationFrame(tick);
    A.busy = busyT && performance.now() < busyT ? 1 : 0;
    if (after && !A.busy) {
      const d = now - after; after = 0;
      if (d < 400) { ema = ema ? ema * 0.75 + d * 0.25 : d; if (++cnt >= 8) { cnt = 0; if (ema > 48) { if (A.q < 2) { A.q++; ema = 0; if (A.q === 2) update(); } else if (A.fpsLevel < 2 || (A.fpsLevel < 3 && ema > 110)) { A.fpsLevel++; ema = 0; } } } }
    } else after = 0;
    if (now - last < 1000 / A.fps() - 3) return; last = now;
    const s0 = performance.now(); draw(nowT());
    const ms = performance.now() - s0, s = A.stats; s.frames++; s.ms += ms; s.last = ms; if (ms > s.max) s.max = ms;
    after = now;
    if ((s.frames & 31) === 0) { sources(); if (!A.busy) { const K = wantK(); if (Math.abs(Math.log(K / A.K)) > 0.3) update(); } } // pick up edited torches/trees; follow zoom
  }
  // canvas resolution follows the on-screen size of a cell (soft effects don't need more) and is capped at ~1.3 Mpx: the software/phone
  // compositor pays for every pixel of big soft sprites, so a smaller canvas is the cheapest way to keep frames fast.
  function wantK() {
    const api = A.api, map = api.map, info = api.info; if (!map || !info) return A.K;
    const dpr = Math.min(3, g.devicePixelRatio || 1); let K = clamp(Math.round(info.cp * api.view.s * dpr * 0.75), 10, K_MAX);
    while (K > 10 && K * K * map.w * map.h > 1.3e6) K--;
    if (A.q >= 2) K = Math.max(10, Math.round(K * 0.72)); // struggling device: trade resolution for speed
    return K;
  }
  A.wantK = wantK;
  function update() {
    const api = A.api, c = A.canvas; if (!api || !c) return;
    const map = api.map, info = api.info, show = !!(A.mode > 0 && map && info);
    if (show) {
      const sr = sources(), K = wantK();
      if (c.width !== map.w * K || c.height !== map.h * K) { A.K = K; c.width = map.w * K; c.height = map.h * K; A.region = null; A.ctx = c.getContext('2d'); }
      c.style.width = info.W + 'px'; c.style.height = info.H + 'px';
      c.style.display = sr && sr.any ? '' : 'none';
    } else { c.style.display = 'none'; if (A.ctx && c.width) { A.ctx.clearRect(0, 0, c.width, c.height); A.region = null; } }
    syncButtons();
    if (A.running() && !raf) raf = requestAnimationFrame(tick);
  }
  A.update = update;
  document.addEventListener('visibilitychange', () => { hidden = document.hidden; if (!hidden) update(); });

  function syncButtons() {
    for (const id of ['btnAnim', 'tvAnim']) {
      const b = document.getElementById(id); if (!b) continue;
      b.setAttribute('aria-pressed', String(A.mode > 0)); b.dataset.mode = String(A.mode); b.textContent = '✨ Anim: ' + MODES[A.mode];
      b.title = 'Map animation: ' + MODES[A.mode] + ' — tap to change (Off → Subtle → Strong)';
    }
  }
  A.set = function (mode, opts) {
    mode = mode === true ? 2 : mode === false ? 0 : clamp(+mode | 0, 0, 2); const changed = mode !== A.mode; A.mode = mode;
    if (changed) { A.q = 0; A.fpsLevel = 0; }
    const api = A.api;
    update(); if (changed && DM.Night && DM.Night.redraw && DM.Night.active && DM.Night.active()) DM.Night.redraw(true);
    if (!api || api.ROLE !== 'dm' || (opts && opts.quiet)) return;
    try { localStorage.setItem('mf.anim2', String(mode)); } catch (e) { /* private mode */ }
    try { history.replaceState(null, '', (location.hash || '').replace(/&anim=[012]/g, '').replace(/^#anim=[012]&?/, '#') + hashPart()); } catch (e) { /* file:// */ }
    api.publish(true);
  };
  A.cycle = () => A.set((A.mode + 1) % 3); // Off → Subtle → Strong → Off
  function mkBtn(id, cls) { const b = document.createElement('button'); b.id = id; b.className = cls; b.addEventListener('click', () => A.cycle()); return b; }
  // dragging tokens / panning: run light so the gesture stays smooth
  const touchBusy = () => { busyT = performance.now() + 400; A.busy = 1; };

  DM.ext = DM.ext || [];
  DM.ext.push({
    name: 'anim',
    init(api) {
      A.api = api;
      const c = (A.canvas = document.createElement('canvas')); c.id = 'cAnim'; c.style.display = 'none'; c.setAttribute('aria-hidden', 'true');
      api.stage.insertBefore(c, api.tokLayer); // after map/grid/decor/shops/night, under tokens and fog
      A.mode = defMode();
      api.vp.addEventListener('pointerdown', () => { busyT = performance.now() + 1e9; A.busy = 1; }, { capture: true, passive: true });
      for (const ev of ['pointerup', 'pointercancel']) g.addEventListener(ev, () => { if (busyT > performance.now() + 1e8) busyT = performance.now() + 400; }, { passive: true });
      api.vp.addEventListener('wheel', touchBusy, { passive: true });
      if (api.ROLE === 'dm') {
        const h = fromHash(), s = stored(); if (h !== null) A.mode = h; else if (s !== null) A.mode = s;
        const after = document.getElementById('btnNight') || document.getElementById('btnGrid');
        if (after && after.parentNode) after.parentNode.insertBefore(mkBtn('btnAnim', 'toggle'), after.nextSibling);
        const tv = document.getElementById('tvNight') || document.getElementById('tvGrid');
        if (tv && tv.parentNode) tv.parentNode.insertBefore(mkBtn('tvAnim', 'toggle'), tv.nextSibling);
      }
      syncButtons();
    },
    onMapLoad() { A.src = null; A.sig = ''; A.region = null; A.q = 0; A.fpsLevel = 0; update(); },
    onBuildState(st) { st.anim = A.mode; },
    onRemoteState(m) {
      if (!A.api || A.api.ROLE === 'dm') return;
      const v = typeof m.anim === 'number' ? m.anim : typeof m.anim === 'boolean' ? (m.anim ? 2 : 0) : null;
      if (v !== null && v !== A.mode) A.set(v, { quiet: true }); else update();
    },
    onModeChange() { update(); },
    onExport(x, info) { // Save PNG: a single still frame of the animation layer (whole map)
      if (!A.mode || !A.canvas || !A.canvas.width || !A.api || !A.api.map) return;
      draw(nowT(), { full: true }); x.save(); x.imageSmoothingEnabled = true; x.drawImage(A.canvas, 0, 0, info.W, info.H); x.restore();
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
