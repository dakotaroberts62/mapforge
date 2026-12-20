/* MapForge – Seasonal tools (v1-35): whole-map season overlay, animated weather, painted seasonal terrain.
 *
 *   Season  (none | winter | autumn | spring): a non-destructive tint/texture layer (#cSeason) drawn over the map, paths, grid,
 *           props, shops and night shading, under tokens and fog. The generated tiles are never changed, so None restores the map.
 *             winter  snow-dusted ground, snow on trees/bushes/town roofs, icy frozen water, cool blue cast
 *             autumn  warm amber/ochre ground, crimson/orange/gold foliage
 *             spring  fresh bright greens, blossom flecks
 *   Painted seasonal terrain (DM.Season.paint, one byte per square): snow drifts, cracked ice, scattered autumn leaves.
 *           Painted with the Draw tool brushes Snow / Ice / Leaves / Season eraser; the Draw Eraser and Room Erase / Erase box
 *           also wipe it, and Draw Undo / Redo restore it.
 *   Weather (off | snow | blizzard | rain | leaves | embers): lightweight falling particles on #cWeather, above tokens/traps and
 *           below the fog, so fog of war still hides unexplored areas. ~30 fps, capped particle count, paused when hidden.
 *           PNG export draws one still frame.
 *   Synced DM -> player/TV (state.season = { s, w, p }), saved per map (rec.season), shown in Mirror and PNG export. */
(function (g) {
  'use strict';
  const DM = g.DM; if (!DM) return;
  const T = DM.T;
  const SEASONS = ['none', 'winter', 'autumn', 'spring'], WEATHERS = ['off', 'snow', 'blizzard', 'rain', 'leaves', 'embers'];
  const PAINT = { snow: 1, ice: 2, leaves: 3 };
  const SS = { api: null, season: 'none', weather: 'off', paint: null, canvas: null, wx: null, sig: '', parts: [], raf: 0, last: 0, t0: performance.now(), frames: 0 };
  DM.Season = SS;
  const $ = (id) => document.getElementById(id);
  const hash = (a, b, c) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const seedOf = (map) => { let h = 11; const s = String((map && map.seed) || ''); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h | 0; };
  const isDM = () => SS.api && SS.api.ROLE === 'dm';

  /* ------------------------------------------------------------------ paint data */
  function ensurePaint() { const m = SS.api && SS.api.map; if (!m) return null; if (!SS.paint || SS.paint.length !== m.w * m.h) SS.paint = new Uint8Array(m.w * m.h); return SS.paint; }
  const paintCount = () => { let n = 0; if (SS.paint) for (let i = 0; i < SS.paint.length; i++) if (SS.paint[i]) n++; return n; };
  function encodePaint() {
    const p = SS.paint; if (!p || !paintCount()) return '';
    const out = []; let v = p[0], n = 1;
    for (let i = 1; i < p.length; i++) { if (p[i] === v && n < 4095) n++; else { out.push(v.toString(4) + n.toString(36)); v = p[i]; n = 1; } }
    out.push(v.toString(4) + n.toString(36)); return out.join('.');
  }
  function decodePaint(s, map) {
    const p = new Uint8Array(map.w * map.h); if (typeof s !== 'string' || !s) return p;
    let i = 0;
    for (const part of s.split('.')) { const v = Math.min(3, parseInt(part[0], 4) || 0), n = parseInt(part.slice(1), 36) || 0; for (let k = 0; k < n && i < p.length; k++) p[i++] = v; }
    return p;
  }
  SS.snapshot = () => (SS.paint ? SS.paint.slice() : null);
  SS.restore = (snap) => { const m = SS.api && SS.api.map; if (!m) return; SS.paint = snap && snap.length === m.w * m.h ? snap.slice() : new Uint8Array(m.w * m.h); renderSeason(); };
  SS.paintDisc = (cx, cy, R, kind) => {
    const m = SS.api.map, p = ensurePaint(); if (!p) return false; let ch = false;
    const v = kind === 'serase' ? 0 : PAINT[kind] || 0;
    for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(m.h - 1, Math.floor(cy + R)); y++) for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(m.w - 1, Math.floor(cx + R)); x++) {
      const nx = Math.max(x, Math.min(cx, x + 1)), ny = Math.max(y, Math.min(cy, y + 1)); if (Math.hypot(nx - cx, ny - cy) > R) continue;
      const i = y * m.w + x; if (p[i] !== v) { p[i] = v; ch = true; }
    }
    if (ch) scheduleSeason(); return ch;
  };
  // Room Erase / Erase box / generated-path eraser: wipe painted seasonal terrain on those squares
  SS.eraseOps = (ops) => {
    const m = SS.api && SS.api.map, p = SS.paint; if (!m || !p || !Array.isArray(ops)) return false; let ch = false;
    const clr = (x, y) => { if (x < 0 || y < 0 || x >= m.w || y >= m.h) return; const i = y * m.w + x; if (p[i]) { p[i] = 0; ch = true; } };
    for (const o of ops) {
      if (!o) continue;
      if (o[0] === 'x' || o[0] === 'p') { for (let i = 0; i < o[1].length; i += 2) clr(o[1][i], o[1][i + 1]); }
      else if (o[0] === 'w') { for (let y = o[2]; y < o[2] + o[4]; y++) for (let x = o[1]; x < o[1] + o[3]; x++) clr(x, y); }
    }
    if (ch) renderSeason(); return ch;
  };
  SS.clearPaint = () => { if (!paintCount()) return false; SS.paint = new Uint8Array(SS.paint.length); commit(); return true; };
  function commit() { renderSeason(); if (isDM()) { SS.api.saveMap(); SS.api.publish(true); } updateUI(); }

  /* ------------------------------------------------------------------ season layer */
  let rafS = 0;
  function scheduleSeason() { if (rafS) return; rafS = requestAnimationFrame(() => { rafS = 0; renderSeason(); }); }
  function sizeCanvas(c, info) {
    if (c.width !== info.W || c.height !== info.H) { c.width = info.W; c.height = info.H; }
    c.style.width = info.W + 'px'; c.style.height = info.H + 'px';
  }
  function drawSeasonInto(x, info) {
    const map = SS.api.map, cp = info.cp, W = map.w, H = map.h, salt = seedOf(map), s = SS.season;
    x.clearRect(0, 0, info.W, info.H);
    const tile = (cx, cy) => map.tiles[cy * W + cx];
    if (s !== 'none') {
      // whole-map colour cast: gentle, so the map art, grid and details stay readable
      x.save();
      if (s === 'winter') { x.fillStyle = 'rgba(196,216,244,.30)'; x.fillRect(0, 0, info.W, info.H); }
      else if (s === 'autumn') { x.fillStyle = 'rgba(214,132,40,.20)'; x.fillRect(0, 0, info.W, info.H); }
      else if (s === 'spring') { x.fillStyle = 'rgba(120,210,90,.10)'; x.fillRect(0, 0, info.W, info.H); }
      x.restore();
      // soft snow / leaf drifts straddling square edges (drawn per 2x2 block so neighbouring squares blend)
      const drift = (cx, cy, col, r) => { const g = x.createRadialGradient((cx) * cp, (cy) * cp, 0, cx * cp, cy * cp, r); g.addColorStop(0, col); g.addColorStop(1, col.replace(/[\d.]+\)$/, '0)')); x.fillStyle = g; x.beginPath(); x.arc(cx * cp, cy * cp, r, 0, 6.2832); x.fill(); };
      for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) {
        const t = tile(cx, cy), ox = cx * cp, oy = cy * cp, h = (n) => hash(cx * 13 + n, cy * 7 - n, salt + n * 3);
        const ground = t !== T.WATER && t !== T.TREE && t !== T.ROCK;
        if (s === 'winter') {
          if (t === T.WATER) { x.fillStyle = 'rgba(170,212,238,.55)'; x.fillRect(ox, oy, cp, cp); x.strokeStyle = 'rgba(245,252,255,.6)'; x.lineWidth = Math.max(1, cp * 0.03); if (h(1) > 0.4) { x.beginPath(); x.moveTo(ox + h(2) * cp, oy + h(3) * cp); x.lineTo(ox + (0.3 + h(4) * 0.7) * cp, oy + h(5) * cp); x.stroke(); } }
          else if (t === T.WBLD) { x.fillStyle = 'rgba(240,246,253,.42)'; x.fillRect(ox, oy, cp, cp); if (h(2) > 0.7) { x.fillStyle = 'rgba(255,255,255,.5)'; x.fillRect(ox + cp * 0.1, oy + cp * 0.1, cp * 0.8, cp * 0.12); } }
          else if (ground) {
            if (h(1) > 0.62) drift(cx + h(4), cy + h(5), 'rgba(248,251,255,.55)', cp * (0.7 + h(3) * 0.6));
            for (let k = 0; k < 2; k++) if (h(10 + k) > 0.5) { x.fillStyle = 'rgba(255,255,255,.7)'; x.beginPath(); x.arc(ox + h(12 + k) * cp, oy + h(14 + k) * cp, cp * 0.025, 0, 6.2832); x.fill(); }
          }
        } else if (s === 'autumn') {
          if (ground) { if (h(1) > 0.7) drift(cx + h(4), cy + h(5), 'rgba(176,104,34,.22)', cp * (0.6 + h(3) * 0.5)); for (let k = 0; k < 2; k++) if (h(10 + k) > 0.5) leaf(x, ox + h(12 + k) * cp, oy + h(14 + k) * cp, cp * 0.075, h(16 + k) * 6, k + Math.floor(h(18) * 3)); }
        } else if (s === 'spring') {
          if (ground && h(5) > 0.8) blossom(x, ox + h(6) * cp, oy + h(7) * cp, cp * 0.06);
        }
      }
      // foliage: trees and bushes (tile trees, generated trees, decor trees) get snow caps / autumn colour / blossom flecks on their crowns,
      // kept translucent and smaller than the crown so the tree art still shows
      const crown = (ox, oy, r, hx) => {
        if (s === 'winter') { x.fillStyle = 'rgba(240,246,252,.55)'; x.beginPath(); x.ellipse(ox - r * 0.08, oy - r * 0.22, r * 0.62, r * 0.4, -0.2, 0, 6.2832); x.fill(); x.fillStyle = 'rgba(255,255,255,.55)'; x.beginPath(); x.ellipse(ox - r * 0.15, oy - r * 0.3, r * 0.3, r * 0.16, -0.2, 0, 6.2832); x.fill(); }
        else if (s === 'autumn') { const cols = ['rgba(200,64,28,.42)', 'rgba(224,130,30,.42)', 'rgba(214,170,40,.40)', 'rgba(150,48,30,.42)']; x.fillStyle = cols[Math.floor(hx * 4) % 4]; x.beginPath(); x.arc(ox, oy, r * 0.78, 0, 6.2832); x.fill(); }
        else if (s === 'spring') { x.fillStyle = 'rgba(120,210,75,.20)'; x.beginPath(); x.arc(ox, oy, r * 0.8, 0, 6.2832); x.fill(); if (hx > 0.45) blossom(x, ox + r * 0.25, oy - r * 0.25, r * 0.14); }
      };
      const treeTile = new Uint8Array(W * H);
      for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) if (tile(cx, cy) === T.TREE) treeTile[cy * W + cx] = 1;
      const items = [];
      try { if (DM.DecorUI && DM.DecorUI.state) items.push(...DM.DecorUI.state.items); } catch (e) { /* ignore */ }
      try { if (DM.Trees && DM.Trees.active) items.push(...DM.Trees.items()); } catch (e) { /* ignore */ }
      const itemCells = new Set();
      for (const it of items) {
        if (!it || (it.kind !== 'tree' && it.kind !== 'bush')) continue;
        itemCells.add(it.y * W + it.x);
        crown((it.x + 0.5) * cp, (it.y + 0.5) * cp, cp * (it.kind === 'bush' ? 0.36 : 0.5), hash(it.x, it.y, salt + 77));
      }
      for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) if (treeTile[cy * W + cx] && !itemCells.has(cy * W + cx)) crown((cx + 0.5) * cp, (cy + 0.5) * cp, cp * 0.5, hash(cx, cy, salt + 9));
      if (s === 'winter' && Array.isArray(map.buildings)) {
        x.fillStyle = 'rgba(244,248,253,.5)';
        for (const b of map.buildings) { if (!b) continue; if (Array.isArray(b.cells)) { for (const [bx, by] of b.cells) x.fillRect(bx * cp, by * cp, cp, cp); } else if (Number.isFinite(b.x)) x.fillRect(b.x * cp, b.y * cp, (b.w || 1) * cp, (b.h || 1) * cp); }
      }
    }
    drawPaint(x, cp, map, salt);
  }
  function leaf(x, px, py, r, rot, k) {
    const cols = ['#c8452a', '#e08a22', '#d9b02e', '#9c3a22', '#b8622a'];
    x.save(); x.translate(px, py); x.rotate(rot); x.fillStyle = cols[k % cols.length]; x.beginPath(); x.ellipse(0, 0, r * 1.6, r * 0.8, 0, 0, 6.2832); x.fill(); x.restore();
  }
  function blossom(x, px, py, r) {
    x.fillStyle = 'rgba(255,196,220,.9)';
    for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.2832; x.beginPath(); x.arc(px + Math.cos(a) * r, py + Math.sin(a) * r, r * 0.62, 0, 6.2832); x.fill(); }
    x.fillStyle = '#ffe27a'; x.beginPath(); x.arc(px, py, r * 0.4, 0, 6.2832); x.fill();
  }
  function drawPaint(x, cp, map, salt) {
    const p = SS.paint; if (!p || !paintCount()) return;
    const W = map.w, H = map.h, at = (cx, cy) => (cx < 0 || cy < 0 || cx >= W || cy >= H ? 0 : p[cy * W + cx]);
    // soft cover: rounded blobs per painted square, slightly overlapping so patches read as one drift / sheet
    for (const kind of [1, 2, 3]) {
      x.save(); x.beginPath(); let any = false;
      for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) {
        if (p[cy * W + cx] !== kind) continue; any = true;
        const h = hash(cx, cy, salt + 5), r = cp * (0.62 + h * 0.06);
        x.moveTo((cx + 0.5) * cp + r, (cy + 0.5) * cp); x.arc((cx + 0.5) * cp, (cy + 0.5) * cp, r, 0, 6.2832);
      }
      if (any) {
        if (kind === 1) { x.fillStyle = 'rgba(150,170,195,.35)'; x.fill(); x.save(); x.translate(0, -cp * 0.03); x.fillStyle = 'rgba(246,249,253,.93)'; x.fill(); x.restore(); }
        else if (kind === 2) { x.fillStyle = 'rgba(150,205,235,.55)'; x.fill(); }
        else { x.fillStyle = 'rgba(150,92,36,.22)'; x.fill(); }
      }
      x.restore();
    }
    for (let cy = 0; cy < H; cy++) for (let cx = 0; cx < W; cx++) {
      const v = p[cy * W + cx]; if (!v) continue; const ox = cx * cp, oy = cy * cp, h = (n) => hash(cx * 17 + n, cy * 29 - n, salt + n);
      if (v === 1) { // snow: sparkle + soft shading where the drift ends
        for (let k = 0; k < 3; k++) { x.fillStyle = h(k) > 0.5 ? 'rgba(255,255,255,.95)' : 'rgba(190,205,225,.6)'; x.beginPath(); x.arc(ox + h(4 + k) * cp, oy + h(8 + k) * cp, cp * (0.02 + h(12 + k) * 0.025), 0, 6.2832); x.fill(); }
        x.strokeStyle = 'rgba(120,145,175,.45)'; x.lineWidth = Math.max(1, cp * 0.04);
        x.beginPath();
        if (!at(cx, cy + 1) || p[(cy + 1) * W + cx] !== 1) { if (cy + 1 < H && at(cx, cy + 1) !== 1) { x.moveTo(ox + cp * 0.1, oy + cp * 0.98); x.lineTo(ox + cp * 0.9, oy + cp * 0.98); } }
        x.stroke();
      } else if (v === 2) { // ice: cracks + glints
        x.strokeStyle = 'rgba(235,250,255,.8)'; x.lineWidth = Math.max(1, cp * 0.035);
        x.beginPath(); const sx = ox + h(1) * cp * 0.4, sy = oy + h(2) * cp; x.moveTo(sx, sy); x.lineTo(ox + cp * (0.4 + h(3) * 0.2), oy + cp * (0.4 + h(4) * 0.2)); x.lineTo(ox + cp * (0.7 + h(5) * 0.25), oy + cp * h(6) * 0.5); x.moveTo(ox + cp * 0.5, oy + cp * 0.5); x.lineTo(ox + cp * (0.3 + h(7) * 0.5), oy + cp * (0.75 + h(8) * 0.2)); x.stroke();
        x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = Math.max(1, cp * 0.03);
        const gx = ox + cp * (0.2 + h(9) * 0.5), gy = oy + cp * (0.2 + h(10) * 0.3), gl = cp * 0.09;
        x.beginPath(); x.moveTo(gx - gl, gy); x.lineTo(gx + gl, gy); x.moveTo(gx, gy - gl); x.lineTo(gx, gy + gl); x.stroke();
        x.strokeStyle = 'rgba(70,130,170,.55)'; x.lineWidth = Math.max(1, cp * 0.05); x.beginPath();
        if (at(cx - 1, cy) !== 2) { x.moveTo(ox + cp * 0.02, oy); x.lineTo(ox + cp * 0.02, oy + cp); }
        if (at(cx + 1, cy) !== 2) { x.moveTo(ox + cp * 0.98, oy); x.lineTo(ox + cp * 0.98, oy + cp); }
        if (at(cx, cy - 1) !== 2) { x.moveTo(ox, oy + cp * 0.02); x.lineTo(ox + cp, oy + cp * 0.02); }
        if (at(cx, cy + 1) !== 2) { x.moveTo(ox, oy + cp * 0.98); x.lineTo(ox + cp, oy + cp * 0.98); }
        x.stroke();
      } else { // leaves
        const n = 4 + Math.floor(h(1) * 3);
        for (let k = 0; k < n; k++) leaf(x, ox + h(2 + k) * cp, oy + h(9 + k) * cp, cp * (0.07 + h(16 + k) * 0.04), h(23 + k) * 6, Math.floor(h(30 + k) * 5));
      }
    }
  }
  function renderSeason() {
    const api = SS.api, info = api && api.info, c = SS.canvas; if (!c || !info || !api.map) return;
    const active = SS.season !== 'none' || paintCount() > 0;
    if (!active) { c.style.display = 'none'; if (c.width) c.width = c.height = 0; return; }
    c.style.display = 'block'; sizeCanvas(c, info);
    drawSeasonInto(c.getContext('2d'), info);
  }
  SS.render = renderSeason;

  /* ------------------------------------------------------------------ weather */
  const COUNT = { snow: 160, blizzard: 420, rain: 260, leaves: 70, embers: 90 };
  function resetParts() {
    const w = SS.weather, n = COUNT[w] || 0, info = SS.api && SS.api.info; SS.parts = [];
    if (!n || !info) return;
    for (let i = 0; i < n; i++) SS.parts.push({ x: Math.random() * info.W, y: Math.random() * info.H, r: Math.random(), p: Math.random() * 6.2832, s: 0.6 + Math.random() * 0.8 });
  }
  function stepParts(dt, info, cp) {
    const w = SS.weather, W = info.W, H = info.H;
    for (const q of SS.parts) {
      q.p += dt * 2;
      if (w === 'snow') { q.y += dt * cp * 1.1 * q.s; q.x += Math.sin(q.p) * dt * cp * 0.35; }
      else if (w === 'blizzard') { q.y += dt * cp * 2.2 * q.s; q.x += dt * cp * 4.5 * q.s + Math.sin(q.p) * dt * cp * 0.6; }
      else if (w === 'rain') { q.y += dt * cp * 11 * q.s; q.x -= dt * cp * 2.2 * q.s; }
      else if (w === 'leaves') { q.y += dt * cp * 1.3 * q.s; q.x += (Math.sin(q.p) * 0.9 + 0.4) * dt * cp; }
      else if (w === 'embers') { q.y -= dt * cp * 0.9 * q.s; q.x += Math.sin(q.p * 0.8) * dt * cp * 0.4; }
      if (q.y > H + cp) { q.y -= H + 2 * cp; q.x = Math.random() * W; }
      if (q.y < -cp) { q.y += H + 2 * cp; q.x = Math.random() * W; }
      if (q.x > W + cp) q.x -= W + 2 * cp; if (q.x < -cp) q.x += W + 2 * cp;
    }
  }
  function drawWeather(x, info, cp) {
    const w = SS.weather; x.clearRect(0, 0, info.W, info.H);
    if (w === 'blizzard') { x.fillStyle = 'rgba(225,235,248,.16)'; x.fillRect(0, 0, info.W, info.H); }
    else if (w === 'rain') { x.fillStyle = 'rgba(40,60,90,.10)'; x.fillRect(0, 0, info.W, info.H); }
    for (const q of SS.parts) {
      if (w === 'snow' || w === 'blizzard') {
        const r = cp * (w === 'blizzard' ? 0.05 + q.r * 0.06 : 0.06 + q.r * 0.07);
        x.fillStyle = `rgba(255,255,255,${0.65 + q.r * 0.3})`;
        if (w === 'blizzard') { x.strokeStyle = x.fillStyle; x.lineWidth = r * 1.4; x.beginPath(); x.moveTo(q.x, q.y); x.lineTo(q.x - cp * 0.25 * q.s, q.y - cp * 0.12 * q.s); x.stroke(); }
        else { x.beginPath(); x.arc(q.x, q.y, r, 0, 6.2832); x.fill(); }
      } else if (w === 'rain') {
        x.strokeStyle = `rgba(190,215,240,${0.4 + q.r * 0.4})`; x.lineWidth = Math.max(1, cp * 0.035);
        x.beginPath(); x.moveTo(q.x, q.y); x.lineTo(q.x + cp * 0.09, q.y - cp * (0.35 + q.r * 0.25)); x.stroke();
      } else if (w === 'leaves') {
        leaf(x, q.x, q.y, cp * (0.09 + q.r * 0.05), q.p, Math.floor(q.r * 5));
      } else if (w === 'embers') {
        const r = cp * (0.035 + q.r * 0.035), flick = 0.55 + 0.45 * Math.abs(Math.sin(q.p * 1.7));
        x.fillStyle = `rgba(255,${140 + Math.floor(q.r * 80)},60,${flick})`; x.beginPath(); x.arc(q.x, q.y, r, 0, 6.2832); x.fill();
        x.fillStyle = `rgba(255,120,30,${flick * 0.25})`; x.beginPath(); x.arc(q.x, q.y, r * 2.4, 0, 6.2832); x.fill();
      }
    }
  }
  function loop(now) {
    SS.raf = 0;
    const api = SS.api, c = SS.wx; if (!api || !c || SS.weather === 'off' || document.hidden) return;
    const info = api.info; if (info) {
      if (now - SS.last >= 32) {
        const dt = Math.min(0.1, (now - (SS.last || now)) / 1000); SS.last = now;
        sizeCanvas(c, info); stepParts(dt, info, info.cp); drawWeather(c.getContext('2d'), info, info.cp); SS.frames++;
      }
    }
    SS.raf = requestAnimationFrame(loop);
  }
  function updateWeather() {
    const c = SS.wx; if (!c) return;
    if (SS.raf) { cancelAnimationFrame(SS.raf); SS.raf = 0; }
    if (SS.weather === 'off' || !SS.api.info) { c.style.display = 'none'; if (c.width) c.width = c.height = 0; SS.parts = []; return; }
    c.style.display = 'block'; resetParts(); SS.last = 0;
    // reduced motion: one still frame
    let rm = false; try { rm = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }
    if (rm) { sizeCanvas(c, SS.api.info); drawWeather(c.getContext('2d'), SS.api.info, SS.api.info.cp); return; }
    SS.raf = requestAnimationFrame(loop);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && SS.weather !== 'off') updateWeather(); });

  /* ------------------------------------------------------------------ public setters */
  SS.setSeason = (s, o) => { if (!SEASONS.includes(s)) return; SS.season = s; commit(); if (!(o && o.quiet) && isDM()) SS.api.toast(s === 'none' ? 'Season: none (original map)' : `Season: ${s[0].toUpperCase() + s.slice(1)}`); };
  SS.setWeather = (w, o) => { if (!WEATHERS.includes(w)) return; SS.weather = w; updateWeather(); if (isDM()) { SS.api.saveMap(); SS.api.publish(true); } updateUI(); if (!(o && o.quiet) && isDM()) SS.api.toast(w === 'off' ? 'Weather off' : `Weather: ${w}`); };
  const encode = () => ({ s: SS.season, w: SS.weather, p: encodePaint() });
  function applyData(d, map) {
    if (!d || typeof d !== 'object') { SS.season = 'none'; SS.weather = 'off'; SS.paint = map ? new Uint8Array(map.w * map.h) : null; return; }
    SS.season = SEASONS.includes(d.s) ? d.s : 'none'; SS.weather = WEATHERS.includes(d.w) ? d.w : 'off'; SS.paint = map ? decodePaint(d.p, map) : null;
  }
  SS.state = () => ({ season: SS.season, weather: SS.weather, painted: paintCount(), frames: SS.frames });

  /* ------------------------------------------------------------------ UI (DM) */
  function buildPanel() {
    const anchor = $('drawSection') || $('decorSection'); if (!anchor) return;
    const sec = document.createElement('div'); sec.id = 'seasonSection';
    const seg = (id, label, opts) => `<div class="ss-lbl">${label}</div><div class="row seg ss-seg" id="${id}" role="group" aria-label="${label}">${opts.map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}</div>`;
    sec.innerHTML = `<h3>Season <span class="sub">(season, weather &amp; seasonal paint)</span></h3>
      ${seg('segSeason', 'Season', [['none', 'None'], ['winter', '❄️ Winter'], ['autumn', '🍂 Autumn'], ['spring', '🌸 Spring']])}
      ${seg('segWeather', 'Weather', [['off', 'Off'], ['snow', '❄️ Snow'], ['blizzard', '🌨 Blizzard'], ['rain', '🌧 Rain'], ['leaves', '🍂 Leaves'], ['embers', '🔥 Embers']])}
      <div class="ss-lbl">Paint seasonal terrain</div>
      <div class="row tools ss-paint">
        <button data-sb="snow">❄️ Snow</button><button data-sb="ice">🧊 Ice</button><button data-sb="leaves">🍂 Leaves</button><button data-sb="serase">🧽 Erase paint</button>
      </div>
      <div class="row tools"><button id="btnSeasonClear">Clear season paint</button></div>
      <div class="note" id="seasonCount"></div>`;
    anchor.after(sec);
    $('segSeason').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) SS.setSeason(b.dataset.v); };
    $('segWeather').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) SS.setWeather(b.dataset.v); };
    sec.querySelector('.ss-paint').onclick = (e) => {
      const b = e.target.closest('[data-sb]'); if (!b || !DM.Draw) return;
      const on = DM.Draw.state.drawing && DM.Draw.state.brush === b.dataset.sb;
      if (on) { DM.Draw.stop(); return; }
      if (!DM.Draw.state.drawing) DM.Draw.start();
      DM.Draw.setBrush(b.dataset.sb); updateUI();
    };
    let arm = 0;
    $('btnSeasonClear').onclick = () => {
      if (!paintCount()) { SS.api.toast('No seasonal paint on this map'); return; }
      if (Date.now() - arm > 3000) { arm = Date.now(); $('btnSeasonClear').textContent = 'Tap again to clear'; setTimeout(() => { $('btnSeasonClear').textContent = 'Clear season paint'; }, 3000); return; }
      arm = 0; $('btnSeasonClear').textContent = 'Clear season paint';
      const before = SS.snapshot(); SS.clearPaint();
      if (DM.Draw && DM.Draw.pushSeasonUndo) DM.Draw.pushSeasonUndo(before);
      SS.api.toast('Season paint cleared' + (DM.Draw ? ' (Draw ↶ Undo brings it back)' : ''));
    };
    updateUI();
  }
  function updateUI() {
    if (!$('seasonSection')) return;
    $('segSeason').querySelectorAll('[data-v]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === SS.season)));
    $('segWeather').querySelectorAll('[data-v]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === SS.weather)));
    const D = DM.Draw && DM.Draw.state;
    document.querySelectorAll('#seasonSection [data-sb]').forEach((b) => b.setAttribute('aria-pressed', String(!!(D && D.drawing && D.brush === b.dataset.sb))));
    const n = paintCount(); $('seasonCount').textContent = `${n} square${n === 1 ? '' : 's'} of seasonal paint`;
  }
  SS.updateUI = updateUI;
  const CSS = `#cSeason,#cWeather{pointer-events:none}
#seasonSection .ss-lbl{font-size:12px;color:var(--dim);margin:6px 0 3px}
#seasonSection .ss-seg{flex-wrap:wrap;gap:4px}
#seasonSection .ss-seg button{flex:1 1 auto;min-height:40px;border-radius:10px!important;margin-left:0!important;padding:0 8px;white-space:nowrap}
#seasonSection .ss-paint{flex-wrap:wrap}
#seasonSection .ss-paint button{flex:1 1 40%;min-height:42px}
#seasonSection .ss-paint button[aria-pressed=true]{background:#5a4116;border-color:var(--accent2);color:var(--accent2);font-weight:700}`;

  /* ------------------------------------------------------------------ hooks */
  DM.ext = DM.ext || [];
  DM.ext.push({
    name: 'season',
    init(api) {
      SS.api = api;
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
      const c = (SS.canvas = document.createElement('canvas')); c.id = 'cSeason'; DM.soft(c); c.style.display = 'none'; c.setAttribute('aria-hidden', 'true');
      api.stage.insertBefore(c, api.tokLayer); // over map, paths, grid, props, shops, night, animation; under tokens, traps and fog
      const w = (SS.wx = document.createElement('canvas')); w.id = 'cWeather'; DM.soft(w); w.style.display = 'none'; w.setAttribute('aria-hidden', 'true');
      api.stage.insertBefore(w, $('cFog')); // above tokens and traps, below the fog of war
      if (api.ROLE === 'dm') buildPanel();
    },
    onMapLoad({ map, rec }) {
      applyData(rec && rec.season, map); SS.sig = '';
      renderSeason(); updateWeather(); if (isDM()) updateUI();
    },
    onRecover() { renderSeason(); if (SS.weather !== 'off' && SS.wx && SS.api.info) sizeCanvas(SS.wx, SS.api.info); },
    onSaveRecord(rec) { if (SS.season !== 'none' || SS.weather !== 'off' || paintCount()) rec.season = encode(); },
    keepRecord() { return SS.season !== 'none' || SS.weather !== 'off' || paintCount() > 0; },
    onBuildState(st) { st.season = encode(); },
    onRemoteState(m) {
      const sig = JSON.stringify(m.season || null); if (sig === SS.sig) return; SS.sig = sig;
      const pw = SS.weather; applyData(m.season, SS.api.map);
      renderSeason(); if (pw !== SS.weather) updateWeather();
    },
    onExport(x, info) {
      const c = SS.canvas; if (c && c.width && c.style.display !== 'none') x.drawImage(c, 0, 0, info.W, info.H);
    },
    onExportTop(x, info) { // weather: one still frame, under the fog (export draws fog afterwards)
      if (SS.weather === 'off' || !SS.parts.length) return;
      const t = document.createElement('canvas'); t.width = info.W; t.height = info.H; drawWeather(t.getContext('2d'), info, info.cp); x.drawImage(t, 0, 0);
    },
  });
})(window);
