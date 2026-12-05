/* MapForge — gentle map animation (code-drawn, no assets).
 * One extra canvas (#cAnim) sits above the static map, decor, shops and night overlay, and below tokens + fog, so tokens stay
 * readable and the player-view fog still fully covers it. Effects (all pure functions of time, so a still frame is reproducible):
 *   flickering light for torches/braziers/campfires/forges/hearths/ovens/candles/lanterns/street lamps/lit windows (strong at night,
 *   faint by day) · rising embers · shimmering water + ripples · fireflies (forest, night) · canopy leaf-shadow sway (trees)
 *   · cauldron bubbles, magic orb + rune pulse (shops) · faint drifting mist (caves + dungeons).
 * Placement is seeded from `${map.seed}|anim`. Drawing is capped at ~30 fps, only this canvas is redrawn, only what is on screen is
 * drawn, sprites are cached, and it pauses when the page is hidden or the switch is off.
 * State: A.on (default on; default off with prefers-reduced-motion), localStorage `mf.anim`, URL hash `anim=0|1`,
 * sent to the player/TV in the sync state as `anim`. On the player view nothing is drawn in fogged cells. */
(function (g) {
  'use strict';
  const DM = g.DM; if (!DM) return;
  const TAU = Math.PI * 2, FPS_LEVELS = [30, 20, 15, 10], K_MAX = 20;
  const A = { on: true, api: null, canvas: null, ctx: null, K: K_MAX, src: null, sig: '', level: 0, stats: { frames: 0, ms: 0, max: 0, last: 0, items: 0 }, region: null };
  DM.Anim = A;

  const reduced = () => { try { return !!(g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; } };
  const stored = () => { try { const v = localStorage.getItem('mf.anim'); return v === '1' ? true : v === '0' ? false : null; } catch (e) { return null; } };
  const fromHash = () => { const m = /(?:^|[#&])anim=([01])(?:&|$)/.exec(location.hash || ''); return m ? m[1] === '1' : null; };
  const hashPart = () => (A.on !== !reduced() ? '&anim=' + (A.on ? 1 : 0) : ''); // only written when it differs from the default
  const prevHE = DM.hashExtra;
  DM.hashExtra = () => (prevHE ? prevHE() : '') + hashPart();
  A.drivesFlies = () => !!(A.on && A.api && A.api.map && A.api.map.type === 'forest'); // night.js skips its static fireflies then

  /* ---------------------------------------------------------------- seeded source lists */
  const KINDS = new Set(['torch', 'brazier', 'tree']);
  const items = () => ((typeof DM.decorItems === 'function' && DM.decorItems()) || []).filter((d) => d && KINDS.has(d.kind));
  const decorSig = () => items().map((d) => d.kind + d.x + ',' + d.y).join(';');

  function collect(map) {
    const rng = DM.makeRng(map.seed + '|anim'), T = DM.T, w = map.w, h = map.h, ph = () => rng.next() * TAU;
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : map.tiles[y * w + x]);
    const town = map.type === 'town', forest = map.type === 'forest';
    let warm = [], windows = [], flies = [], shrooms = [];
    if ((town || forest) && DM.Night && DM.Night.collect) { const L = DM.Night.collect(map); warm = L.warm.slice(); windows = L.windows.slice(); flies = L.flies.slice(); shrooms = L.shrooms.slice(); }
    else {
      for (const o of map.objs || []) if (o.t === 'campfire') warm.push({ x: o.x + 0.5, y: o.y + 0.5, r: 5.5, a: 0.95, glow: 0.42, flame: 1 });
      for (const d of items()) if (d.kind === 'torch' || d.kind === 'brazier') { const big = d.kind === 'brazier'; warm.push({ x: d.x + 0.5, y: d.y + 0.5, r: big ? 3.6 : 2.6, a: 0.85, glow: big ? 0.38 : 0.3, flame: big ? 0.8 : 0.55 }); }
    }
    const S = { warm: [], windows: [], flies: [], shrooms: [], spark: [], rings: [], trees: [], mist: [], cauldrons: [], orbs: [], runes: [], embers: [] };
    for (const l of warm) {
      const e = { x: l.x, y: l.y, r: l.r, glow: l.glow, flame: l.flame || 0.5, col: l.col || '255,150,60', lamp: !!l.lamp, k: l.k, ph: ph(), sp: 0.8 + rng.next() * 0.45 };
      S.warm.push(e);
      if (e.flame >= 0.78) S.embers.push(e);
      if (l.k === 'cauldron') S.cauldrons.push(e); else if (l.k === 'orbTable') S.orbs.push(e); else if (l.k === 'runes') S.runes.push(e);
    }
    for (const q of windows) S.windows.push({ x: q.x, y: q.y, v: q.v, tav: q.tav, ph: ph() });
    for (const f of flies) S.flies.push({ x: f.x, y: f.y, s: f.s, ph: ph() });
    for (const s of shrooms) S.shrooms.push({ x: s.x, y: s.y, ph: ph() });
    let floorN = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = map.tiles[y * w + x];
      if (t === T.WATER) {
        if (rng.next() < 0.45) S.spark.push({ x: x + rng.next(), y: y + rng.next(), ph: ph(), sp: 0.9 + rng.next() * 1.6 });
        if (rng.next() < 0.03) S.rings.push({ x: x + 0.2 + rng.next() * 0.6, y: y + 0.2 + rng.next() * 0.6, ph: rng.next(), sp: 0.12 + rng.next() * 0.1 });
      } else if (t === T.TREE) S.trees.push({ x: x + 0.5, y: y + 0.5, ph: ph() });
      else if (t === T.FLOOR) floorN++;
    }
    for (const d of items()) if (d.kind === 'tree') S.trees.push({ x: d.x + 0.5, y: d.y + 0.5, ph: ph() });
    if (map.type === 'cave' || map.type === 'dungeon') {
      const want = Math.min(80, Math.max(6, Math.round(floorN / 40))), p = want / Math.max(1, floorN);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (map.tiles[y * w + x] === T.FLOOR && rng.next() < p) S.mist.push({ x: x + 0.5, y: y + 0.5, ph: ph(), sz: 2.2 + rng.next() * 1.6 });
    }
    S.counts = { warm: S.warm.length, windows: S.windows.length, flies: S.flies.length, water: S.spark.length, rings: S.rings.length, trees: S.trees.length, mist: S.mist.length, cauldrons: S.cauldrons.length, orbs: S.orbs.length, runes: S.runes.length, embers: S.embers.length };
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
  const glowS = (col) => sprite('g' + col, 64, 64, (c) => {
    const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${col},1)`); gr.addColorStop(0.3, `rgba(${col},.55)`); gr.addColorStop(0.65, `rgba(${col},.16)`); gr.addColorStop(1, `rgba(${col},0)`);
    c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
  });
  const blobS = (key, col, mid) => sprite('b' + key, 64, 64, (c) => {
    const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${col},1)`); gr.addColorStop(mid, `rgba(${col},.55)`); gr.addColorStop(1, `rgba(${col},0)`);
    c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
  });
  const streakS = (col) => sprite('s' + col, 64, 16, (c) => {
    c.scale(1, 0.25); const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${col},1)`); gr.addColorStop(0.45, `rgba(${col},.45)`); gr.addColorStop(1, `rgba(${col},0)`);
    c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
  });
  const hh = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const fl = (t, e, amp) => { const a = t * e.sp, n = Math.sin(a * 7.1 + e.ph) * 0.45 + Math.sin(a * 13.7 + e.ph * 1.9) * 0.35 + Math.sin(a * 29.3 + e.ph * 2.7) * 0.2; return 1 - amp * (0.5 - 0.5 * n); }; // 1-amp .. 1

  /* ---------------------------------------------------------------- one frame (pure function of t) */
  function draw(t, o) {
    o = o || {};
    const api = A.api, c = A.canvas, x = A.ctx, map = api && api.map, info = api && api.info; if (!map || !info || !c || !c.width) return 0;
    const S = sources(); if (!S) return 0;
    const K = A.K, W = map.w, H = map.h, night = !!(DM.Night && DM.Night.active && DM.Night.active()), fx = night ? 1 : 0.3;
    // visible window in cells (+margin for glows)
    let x0 = 0, y0 = 0, x1 = W, y1 = H;
    if (!o.full) {
      const v = api.view, cp = info.cp, vw = api.vp.clientWidth, vh = api.vp.clientHeight, m = 1.5;
      x0 = Math.max(0, -v.x / v.s / cp - m); x1 = Math.min(W, (vw - v.x) / v.s / cp + m); y0 = Math.max(0, -v.y / v.s / cp - m); y1 = Math.min(H, (vh - v.y) / v.s / cp + m);
    }
    // fog: on the player view, nothing is drawn in cells that are still hidden
    const f = api.S && api.S.fog, hid = !o.all && f && f.on && api.pv() ? f.cells : null, fw = f ? f.w : 0;
    const shown = (px, py) => !hid || (px >= 0 && py >= 0 && px < fw && py < f.h && hid[(py | 0) * fw + (px | 0)] === 1);
    const inV = (px, py, r) => px > x0 - r && px < x1 + r && py > y0 - r && py < y1 + r;
    // clear what the last frame drew
    x.setTransform(1, 0, 0, 1, 0, 0);
    const R = A.region; if (R) x.clearRect(R[0], R[1], R[2], R[3]); else x.clearRect(0, 0, c.width, c.height);
    const px0 = Math.max(0, Math.floor((x0 - 8) * K)), py0 = Math.max(0, Math.floor((y0 - 8) * K));
    A.region = [px0, py0, Math.min(c.width, Math.ceil((x1 + 8) * K)) - px0, Math.min(c.height, Math.ceil((y1 + 8) * K)) - py0];
    let n = 0;
    const put = (s, cx, cy, r, a) => { x.globalAlpha = a > 1 ? 1 : a; x.drawImage(s, (cx - r) * K, (cy - r) * K, 2 * r * K, 2 * r * K); n++; };
    const stride = (x1 - x0) * (y1 - y0) > 1500 ? 2 : 1; // zoomed far out: thin the busiest layers

    // 1. mist (caves, dungeons)
    x.globalCompositeOperation = 'source-over';
    if (S.mist.length) { const s = blobS('mist', '205,220,235', 0.45); for (const q of S.mist) { const px = q.x + Math.sin(t * 0.07 + q.ph) * 1.7, py = q.y + Math.cos(t * 0.055 + q.ph * 1.7) * 1.2; if (!inV(px, py, q.sz) || !shown(q.x, q.y)) continue; put(s, px, py, q.sz, 0.05 + 0.025 * Math.sin(t * 0.21 + q.ph * 3)); } }
    // 2. water: shimmer streaks + ripples
    if (S.spark.length) {
      const sk = streakS(night ? '190,215,255' : '255,255,255');
      for (let i = 0; i < S.spark.length; i += stride) {
        const q = S.spark[i], px = q.x + Math.sin(t * 0.4 + q.ph) * 0.09, py = q.y; if (!inV(px, py, 0.5) || !shown(q.x, q.y)) continue;
        const a = Math.sin(t * q.sp + q.ph); if (a <= 0) continue;
        x.globalAlpha = a * a * a * (night ? 0.45 : 0.6); x.drawImage(sk, (px - 0.28) * K, (py - 0.07) * K, 0.56 * K, 0.14 * K); n++;
      }
      x.lineWidth = Math.max(1, K * 0.045); x.strokeStyle = night ? 'rgb(200,222,255)' : 'rgb(240,248,255)';
      for (const q of S.rings) {
        if (!inV(q.x, q.y, 1) || !shown(q.x, q.y)) continue;
        const p = (t * q.sp + q.ph) % 1; x.globalAlpha = 0.34 * Math.pow(1 - p, 1.6) * Math.min(1, p * 8);
        x.beginPath(); x.arc(q.x * K, q.y * K, (0.06 + 0.5 * p) * K, 0, TAU); x.stroke(); n++;
      }
    }
    // 3. canopy: drifting leaf shadows and light flecks over the trees
    if (S.trees.length) {
      const sh = blobS('leaf', '4,18,6', 0.5), lt = glowS('255,250,190');
      for (let i = 0; i < S.trees.length; i += stride) {
        const q = S.trees[i]; if (!inV(q.x, q.y, 1) || !shown(q.x, q.y)) continue;
        put(sh, q.x + Math.sin(t * 0.8 + q.ph) * 0.12, q.y + Math.cos(t * 0.6 + q.ph * 1.3) * 0.1, 0.55, 0.1 + 0.05 * Math.sin(t * 1.1 + q.ph * 2));
      }
      x.globalCompositeOperation = 'lighter';
      for (let i = 0; i < S.trees.length; i += stride) {
        const q = S.trees[i]; if (!inV(q.x, q.y, 1) || !shown(q.x, q.y)) continue;
        put(lt, q.x + Math.cos(t * 0.7 + q.ph * 2) * 0.22, q.y + Math.sin(t * 0.9 + q.ph) * 0.2, 0.3, (night ? 0.025 : 0.07) * (0.6 + 0.4 * Math.sin(t * 1.3 + q.ph)));
      }
      x.globalCompositeOperation = 'source-over';
    }
    // 4. lights: flicker (additive)
    x.globalCompositeOperation = 'lighter';
    const core = glowS('255,225,150');
    for (const l of S.warm) {
      if (!inV(l.x, l.y, l.r) || !shown(l.x, l.y)) continue;
      const amp = l.lamp ? 0.18 : l.flame >= 0.78 ? 0.5 : 0.36, v = fl(t, l, amp);
      put(glowS(l.col), l.x, l.y, l.r * (night ? 0.8 : 0.5) * (0.94 + 0.06 * v), l.glow * fx * 0.85 * v);
      put(core, l.x, l.y, (0.32 * l.flame + 0.14) * (0.88 + 0.22 * v), (night ? 0.5 : 0.28) * v);
    }
    // embers drifting up from big fires
    for (const l of S.embers) {
      if (!inV(l.x, l.y, 1.5) || !shown(l.x, l.y)) continue;
      for (let i = 0; i < 3; i++) {
        const u = t * 0.55 * (0.8 + 0.2 * i) + l.ph * 0.3 + i / 3, nn = Math.floor(u), p = u - nn;
        put(core, l.x + (hh(nn, i + l.ph) - 0.5) * 0.25 + (hh(nn + 3, i) - 0.5) * 0.6 * p, l.y - 0.1 - 0.95 * p, 0.07 * (1 - p * 0.5), (1 - p) * (night ? 0.9 : 0.5));
      }
    }
    // lit windows
    if (S.windows.length) {
      const wg = glowS('255,170,80');
      for (const q of S.windows) {
        if (!inV(q.x, q.y, 1.5) || !shown(q.x, q.y)) continue;
        const v = 0.86 + 0.14 * Math.sin(t * 1.3 + q.ph) * Math.sin(t * 0.37 + q.ph * 2.1);
        put(wg, q.x, q.y, q.tav ? 1.3 : 0.95, (night ? (q.tav ? 0.38 : 0.28) : 0.07) * v);
        if (night) { x.globalAlpha = (q.tav ? 0.5 : 0.4) * v; x.fillStyle = 'rgb(255,205,110)'; const a = 0.34 * K, b = 0.12 * K; if (q.v) x.fillRect(q.x * K - b / 2, q.y * K - a / 2, b, a); else x.fillRect(q.x * K - a / 2, q.y * K - b / 2, a, b); n++; }
      }
    }
    // 5. magic: cauldron bubbles, orb + rune pulse, glowing mushrooms
    for (const q of S.cauldrons) {
      if (!inV(q.x, q.y, 1.5) || !shown(q.x, q.y)) continue;
      put(glowS('110,255,160'), q.x, q.y, 0.9, (night ? 0.3 : 0.16) + 0.1 * Math.sin(t * 2.1 + q.ph));
    }
    for (const q of S.orbs) {
      if (!inV(q.x, q.y, 2) || !shown(q.x, q.y)) continue;
      const s = Math.sin(t * 1.7 + q.ph); put(glowS('165,125,255'), q.x, q.y, 0.8 + 0.14 * s, (night ? 0.55 : 0.34) + 0.2 * s); put(glowS('235,215,255'), q.x, q.y, 0.2 + 0.04 * s, 0.55 + 0.3 * s);
    }
    for (const q of S.runes) {
      if (!inV(q.x, q.y, 2) || !shown(q.x, q.y)) continue;
      put(glowS('175,135,255'), q.x, q.y, 1.35, (night ? 0.2 : 0.1) + 0.08 * Math.sin(t * 1.2 + q.ph));
      const gs = glowS('215,190,255');
      for (let k = 0; k < 8; k++) { const a = k * TAU / 8 + t * 0.15, sn = Math.sin(t * 1.3 + k * 0.8 + q.ph); put(gs, q.x + Math.cos(a) * 0.78, q.y + Math.sin(a) * 0.78, 0.14, sn * sn * 0.8); }
    }
    if (night) for (const q of S.shrooms) { if (!inV(q.x, q.y, 1.2) || !shown(q.x, q.y)) continue; put(glowS('80,255,220'), q.x, q.y, 0.9, 0.12 + 0.1 * Math.sin(t * 1.5 + q.ph)); }
    // 6. fireflies (forest, night)
    if (night && S.flies.length) {
      const fg = glowS('220,255,120'), fc = glowS('250,255,200');
      for (const q of S.flies) {
        const px = q.x + Math.sin(t * 0.37 * q.s + q.ph) * 0.7 + Math.sin(t * 0.91 + q.ph * 2) * 0.25, py = q.y + Math.cos(t * 0.29 * q.s + q.ph * 1.3) * 0.6 + Math.cos(t * 0.77 + q.ph) * 0.2;
        if (!inV(px, py, 0.6) || !shown(q.x, q.y)) continue;
        const b = Math.sin(t * (0.8 + q.s) + q.ph * 3), a = 0.12 + 0.88 * (b > 0 ? b * b : 0);
        put(fg, px, py, 0.55 * q.s + 0.18, 0.8 * a); put(fc, px, py, 0.11, 1 * a);
      }
    }
    x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
    // cauldron bubbles are crisp rings, so they go last
    if (S.cauldrons.length) {
      x.lineWidth = Math.max(1, K * 0.04);
      for (const q of S.cauldrons) {
        if (!inV(q.x, q.y, 1) || !shown(q.x, q.y)) continue;
        for (let i = 0; i < 6; i++) {
          const cyc = 1.5 + 0.23 * i, u = t / cyc + i * 0.37 + q.ph * 0.2, nn = Math.floor(u), p = u - nn;
          const ang = hh(nn, i + q.ph) * TAU, rad = Math.sqrt(hh(i + q.ph, nn)) * 0.22, bx = q.x + Math.cos(ang) * rad, by = q.y + Math.sin(ang) * rad;
          const r = 0.015 + 0.05 * Math.pow(Math.min(1, p / 0.85), 0.7), pop = p > 0.85 ? (p - 0.85) / 0.15 : 0;
          x.globalAlpha = (1 - pop) * 0.85; x.strokeStyle = pop ? 'rgb(235,255,240)' : 'rgb(200,255,220)';
          x.beginPath(); x.arc(bx * K, by * K, (r + pop * 0.04) * K, 0, TAU); x.stroke(); n++;
        }
      }
      x.globalAlpha = 1;
    }
    A.stats.items = n;
    return n;
  }
  A.draw = draw;

  /* ---------------------------------------------------------------- loop, state, UI */
  let raf = 0, last = 0, hidden = false;
  const T0 = performance.now(), nowT = () => (performance.now() - T0) / 1000;
  A.running = () => !!(A.on && A.api && A.api.map && A.api.info && A.canvas && A.canvas.width && !hidden && !document.hidden && A.src && A.src.any);
  // Frame governor: normally ~30 fps. If a drawn frame makes the page's next frame slow (weak phone / software compositing, where every
  // canvas update re-composites the stacked map layers), step down to 20, 15 then 10 fps so panning and token dragging stay smooth.
  let after = 0, ema = 0, cnt = 0;
  A.fps = () => FPS_LEVELS[A.level];
  function tick(now) {
    raf = 0; if (!A.running()) { after = 0; return; }
    raf = requestAnimationFrame(tick);
    if (after) { const d = now - after; after = 0; if (d < 400) { ema = ema ? ema * 0.75 + d * 0.25 : d; if (++cnt >= 6 && ema > 55 && A.level < FPS_LEVELS.length - 1) { A.level++; ema = 0; cnt = 0; } } }
    if (now - last < 1000 / FPS_LEVELS[A.level] - 3) return; last = now;
    const s0 = performance.now(); draw(nowT());
    const ms = performance.now() - s0, st = A.stats; st.frames++; st.ms += ms; st.last = ms; if (ms > st.max) st.max = ms;
    after = now;
    if ((st.frames & 31) === 0) sources(); // pick up edited torches/trees
  }
  function update() {
    const api = A.api, c = A.canvas; if (!api || !c) return;
    const map = api.map, info = api.info, show = !!(A.on && map && info);
    if (show) {
      const sr = sources(), K = Math.max(8, Math.min(K_MAX, Math.floor(2000 / Math.max(map.w, map.h))));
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
      b.setAttribute('aria-pressed', String(A.on)); b.textContent = A.on ? '✨ Anim' : '✨ Anim off';
      b.title = A.on ? 'Map animation on — tap to turn off' : 'Map animation off — tap to turn on';
    }
  }
  function applyFlies() { if (DM.Night && DM.Night.redraw && DM.Night.active && DM.Night.active()) DM.Night.redraw(true); }
  A.set = function (on, opts) {
    on = !!on; const changed = on !== A.on; A.on = on;
    const api = A.api;
    update(); if (changed) applyFlies();
    if (!api || api.ROLE !== 'dm' || (opts && opts.quiet)) return;
    try { localStorage.setItem('mf.anim', on ? '1' : '0'); } catch (e) { /* private mode */ }
    try { history.replaceState(null, '', (location.hash || '').replace(/&anim=[01]/g, '').replace(/^#anim=[01]&?/, '#') + hashPart()); } catch (e) { /* file:// */ }
    api.publish(true);
  };
  function mkBtn(id, cls) { const b = document.createElement('button'); b.id = id; b.className = cls; b.addEventListener('click', () => A.set(!A.on)); return b; }

  DM.ext = DM.ext || [];
  DM.ext.push({
    name: 'anim',
    init(api) {
      A.api = api;
      const c = (A.canvas = document.createElement('canvas')); c.id = 'cAnim'; c.style.display = 'none'; c.setAttribute('aria-hidden', 'true');
      api.stage.insertBefore(c, api.tokLayer); // after map/grid/decor/shops/night, under tokens and fog
      A.on = !reduced();
      if (api.ROLE === 'dm') {
        const h = fromHash(), s = stored(); if (h !== null) A.on = h; else if (s !== null) A.on = s;
        const after = document.getElementById('btnNight') || document.getElementById('btnGrid');
        if (after && after.parentNode) after.parentNode.insertBefore(mkBtn('btnAnim', 'toggle'), after.nextSibling);
        const tv = document.getElementById('tvNight') || document.getElementById('tvGrid');
        if (tv && tv.parentNode) tv.parentNode.insertBefore(mkBtn('tvAnim', 'toggle'), tv.nextSibling);
      }
      syncButtons();
    },
    onMapLoad() { A.src = null; A.sig = ''; A.region = null; A.level = 0; update(); },
    onBuildState(st) { st.anim = !!A.on; },
    onRemoteState(m) { if (A.api && A.api.ROLE !== 'dm' && typeof m.anim === 'boolean' && m.anim !== A.on) A.set(m.anim, { quiet: true }); else update(); },
    onModeChange() { update(); },
    onExport(x, info) { // Save PNG: a single still frame of the animation layer (whole map)
      if (!A.on || !A.canvas || !A.canvas.width || !A.api || !A.api.map) return;
      draw(nowT(), { full: true }); x.save(); x.imageSmoothingEnabled = true; x.drawImage(A.canvas, 0, 0, info.W, info.H); x.restore();
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
