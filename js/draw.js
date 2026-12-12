/* MapForge – Draw tool (DM only): paint trees, rocks and winding paths with a finger, erase them, undo strokes.
 *
 *   Trees / Rocks  -> ordinary decor items (js/decor.js, art from decor-art.js) flagged `dr`, scattered along the stroke on grid squares
 *                     with a seeded per-square dice roll (density depends on brush size) so a redraw/reload looks identical.
 *                     They therefore share decor's save / sync / Save PNG / night-shading paths.
 *   Path           -> smooth strokes (arrays of points, in cells) rendered on their own canvas #cPath between the map and the grid:
 *                     dirt trail (forest, town) or worn flagstone (dungeon, cave). Stored in saved maps (rec.paths) and synced (state.paths).
 *   Eraser         -> removes trees/rocks/bushes and path under the brush.
 *   Phone friendly: one finger paints, a second finger turns it into pinch/pan (app.js hands both fingers back), strokes redraw on
 *   rAF, #cPath is only allocated while paths exist (and uses the capped cell size, CPU-backed on phones). */
(function (g) {
  'use strict';
  const DM = g.DM, D = DM.Decor;
  const $ = (id) => document.getElementById(id);
  const SIZES = [{ name: 'Small', r: 0.9, pw: 0.8 }, { name: 'Medium', r: 1.7, pw: 1.3 }, { name: 'Large', r: 2.8, pw: 2.1 }]; // brush radius (cells) / path width (cells)
  const DENS = { tree: [0.8, 0.55, 0.42], rock: [0.55, 0.34, 0.26] }; // per-square chance, by brush size
  const ERASES = new Set(['tree', 'rock', 'bush']);
  const MAX_PTS = 30000, MAX_UNDO = 40, STEP = 0.3;
  const B = { api: null, paths: [], canvas: null, drawing: false, brush: 'tree', size: 1, undo: [], collapsedByUs: false, clearArm: 0, st: null, sig: '', iconType: '', lastPub: 0 };
  let raf = 0;

  /* ------------------------------------------------------------------ helpers */
  const hash = (a, b, c) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const seedOf = (map) => { let h = 7; const s = String((map && map.seed) || ''); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h | 0; };
  const totalPts = () => B.paths.reduce((n, s) => n + s.p.length, 0);
  const encodePaths = () => B.paths.map((s) => [s.w, s.p.map((q) => [Math.round(q[0] * 10), Math.round(q[1] * 10)])]);
  function decodePaths(data, map) {
    const out = []; if (!Array.isArray(data)) return out; let n = 0;
    for (const r of data) {
      if (!Array.isArray(r) || !Array.isArray(r[1])) continue;
      const w = Math.max(0, Math.min(2, r[0] | 0)), p = [];
      for (const q of r[1]) { if (!Array.isArray(q) || !Number.isFinite(+q[0]) || !Number.isFinite(+q[1])) continue; const x = Math.max(0, Math.min(map ? map.w : 1e3, q[0] / 10)), y = Math.max(0, Math.min(map ? map.h : 1e3, q[1] / 10)); p.push([x, y]); if (++n > MAX_PTS) break; }
      if (p.length) out.push({ w, p });
      if (n > MAX_PTS) break;
    }
    return out;
  }

  /* ------------------------------------------------------------------ path rendering */
  // One pass: edge discs, fill discs, centre wear, then texture clipped to what is already painted ('source-atop').
  function paintPaths(x, paths, map, cp) {
    const under = map.type === 'dungeon' || map.type === 'cave', salt = seedOf(map);
    const PAL = under
      ? (map.type === 'cave' ? { edge: '#201a14', fill: '#7a7264', wear: 'rgba(235,225,200,.10)', seam: 'rgba(24,20,15,.6)', hi: 'rgba(255,245,225,.14)' } : { edge: '#241f19', fill: '#8a8272', wear: 'rgba(240,230,205,.11)', seam: 'rgba(24,20,15,.6)', hi: 'rgba(255,245,225,.15)' })
      : { edge: '#5a4129', fill: '#a98b5b', wear: 'rgba(240,222,170,.16)', seam: '', hi: '' };
    const edgeW = under ? 0.05 : 0.075, jit = under ? 0.035 : 0.12;
    const discs = [], cov = new Set(), W = map.w;
    for (const s of paths) {
      const r = SIZES[s.w].pw / 2, p = s.p;
      for (let i = 0; i < p.length; i++) {
        const a = i ? p[i - 1] : p[0], b = p[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = i ? Math.max(1, Math.ceil(d / 0.16)) : 1;
        for (let k = 1; k <= n; k++) {
          const t = i ? k / n : 1, px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t;
          const rr = r * (1 + (hash(Math.round(px * 7), Math.round(py * 7), salt) - 0.5) * 2 * jit);
          discs.push(px, py, rr);
          const x0 = Math.floor(px - rr), x1 = Math.floor(px + rr), y0 = Math.floor(py - rr), y1 = Math.floor(py + rr);
          for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) if (cx >= 0 && cy >= 0 && cx < W && cy < map.h) cov.add(cy * W + cx);
        }
      }
    }
    if (!discs.length) return;
    const disc = (color, grow) => { x.fillStyle = color; x.beginPath(); for (let i = 0; i < discs.length; i += 3) { const R = (discs[i + 2] + grow) * cp; x.moveTo(discs[i] * cp + R, discs[i + 1] * cp); x.arc(discs[i] * cp, discs[i + 1] * cp, R, 0, 6.2832); } x.fill(); };
    x.save();
    disc(PAL.edge, edgeW); disc(PAL.fill, 0);
    // centre wear: one polyline stroke per path (single coverage, so no alpha build-up)
    x.strokeStyle = PAL.wear; x.lineCap = x.lineJoin = 'round';
    for (const s of paths) { x.lineWidth = SIZES[s.w].pw * cp * 0.55; x.beginPath(); s.p.forEach((q, i) => (i ? x.lineTo(q[0] * cp, q[1] * cp) : x.moveTo(q[0] * cp, q[1] * cp))); if (s.p.length === 1) x.lineTo(s.p[0][0] * cp + 0.01, s.p[0][1] * cp); x.stroke(); }
    x.globalCompositeOperation = 'source-atop';
    const lw = Math.max(1, cp * 0.035);
    for (const k of cov) {
      const cx = k % W, cy = (k / W) | 0, ox = cx * cp, oy = cy * cp, h = (n) => hash(cx * 31 + n, cy * 17 - n, salt + n);
      if (under) { // worn flagstones: jittered seams + per-stone tint + the odd crack
        const hy = 0.38 + h(1) * 0.28, vx1 = 0.2 + h(2) * 0.55, vx2 = 0.2 + h(3) * 0.55;
        const tint = (rx, ry, rw, rh, n) => { const t = h(n) - 0.5; x.fillStyle = t > 0 ? `rgba(255,245,220,${(t * 0.22).toFixed(3)})` : `rgba(0,0,0,${(-t * 0.26).toFixed(3)})`; x.fillRect(ox + rx * cp, oy + ry * cp, rw * cp, rh * cp); };
        tint(0, 0, vx1, hy, 4); tint(vx1, 0, 1 - vx1, hy, 5); tint(0, hy, vx2, 1 - hy, 6); tint(vx2, hy, 1 - vx2, 1 - hy, 7);
        x.lineWidth = lw; x.strokeStyle = PAL.seam; x.beginPath();
        x.moveTo(ox, oy); x.lineTo(ox + cp, oy); x.moveTo(ox, oy); x.lineTo(ox, oy + cp);
        x.moveTo(ox, oy + hy * cp); x.lineTo(ox + cp, oy + (hy + (h(8) - 0.5) * 0.06) * cp);
        x.moveTo(ox + vx1 * cp, oy); x.lineTo(ox + vx1 * cp, oy + hy * cp); x.moveTo(ox + vx2 * cp, oy + hy * cp); x.lineTo(ox + vx2 * cp, oy + cp);
        x.stroke();
        x.strokeStyle = PAL.hi; x.beginPath(); x.moveTo(ox + lw, oy + hy * cp + lw); x.lineTo(ox + cp - lw, oy + hy * cp + lw); x.stroke();
        if (h(9) < 0.16) { x.strokeStyle = PAL.seam; x.lineWidth = lw * 0.7; x.beginPath(); const sx = ox + (0.15 + h(10) * 0.5) * cp, sy = oy + (0.1 + h(11) * 0.4) * cp; x.moveTo(sx, sy); x.lineTo(sx + (h(12) - 0.4) * cp * 0.25, sy + cp * 0.14); x.lineTo(sx + (h(13) - 0.3) * cp * 0.3, sy + cp * 0.3); x.stroke(); }
      } else { // dirt: mottling, grit and the odd pebble
        for (let i = 0; i < 2; i++) { x.fillStyle = h(20 + i) > 0.5 ? 'rgba(235,215,165,.10)' : 'rgba(70,48,26,.10)'; x.beginPath(); x.arc(ox + h(22 + i) * cp, oy + h(24 + i) * cp, cp * (0.35 + h(26 + i) * 0.3), 0, 6.2832); x.fill(); }
        for (let i = 0; i < 5; i++) { x.fillStyle = h(30 + i) > 0.45 ? 'rgba(236,218,172,.55)' : 'rgba(60,42,24,.40)'; x.beginPath(); x.arc(ox + h(40 + i) * cp, oy + h(50 + i) * cp, Math.max(0.7, cp * (0.018 + h(60 + i) * 0.03)), 0, 6.2832); x.fill(); }
        if (h(70) < 0.22) { const px = ox + (0.15 + h(71) * 0.7) * cp, py = oy + (0.15 + h(72) * 0.7) * cp, pr = cp * (0.045 + h(73) * 0.04); x.fillStyle = 'rgba(70,56,40,.55)'; x.beginPath(); x.ellipse(px + pr * 0.25, py + pr * 0.3, pr, pr * 0.8, 0, 0, 6.2832); x.fill(); x.fillStyle = 'rgba(150,138,118,.95)'; x.beginPath(); x.ellipse(px, py, pr, pr * 0.8, 0, 0, 6.2832); x.fill(); x.fillStyle = 'rgba(225,215,195,.6)'; x.beginPath(); x.arc(px - pr * 0.3, py - pr * 0.3, pr * 0.3, 0, 6.2832); x.fill(); }
      }
    }
    x.restore();
  }
  function drawPaths() {
    const api = B.api, c = B.canvas, info = api && api.info, map = api && api.map; if (!c || !info || !map) return;
    if (!B.paths.length) { if (c.width) c.width = c.height = 0; c.style.display = 'none'; syncGrid(); return; }
    c.style.display = 'block';
    if (c.width !== info.W || c.height !== info.H) { c.width = info.W; c.height = info.H; }
    c.style.width = info.W + 'px'; c.style.height = info.H + 'px';
    const x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
    const t0 = performance.now(); paintPaths(x, B.paths, map, info.cp); B.lastMs = performance.now() - t0;
    syncGrid();
  }
  /* Grid over drawn paths: squares the path actually covers (disc overlaps the square) get grid lines, even on rock/void/trees.
     Re-strokes only the grid layer, and only when the covered set changed. */
  function pathMask(map) {
    const W = map.w, H = map.h, m = new Uint8Array(W * H), salt = seedOf(map), under = map.type === 'dungeon' || map.type === 'cave';
    const edgeW = under ? 0.05 : 0.075, jit = under ? 0.035 : 0.12;
    for (const s of B.paths) {
      const r = SIZES[s.w].pw / 2, p = s.p;
      for (let i = 0; i < p.length; i++) {
        const a = i ? p[i - 1] : p[0], b = p[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = i ? Math.max(1, Math.ceil(d / 0.16)) : 1;
        for (let k = 1; k <= n; k++) {
          const t = i ? k / n : 1, px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t;
          const rr = r * (1 + (hash(Math.round(px * 7), Math.round(py * 7), salt) - 0.5) * 2 * jit) + edgeW;
          for (let cy = Math.max(0, Math.floor(py - rr)); cy <= Math.min(H - 1, Math.floor(py + rr)); cy++) for (let cx = Math.max(0, Math.floor(px - rr)); cx <= Math.min(W - 1, Math.floor(px + rr)); cx++) {
            const qx = Math.max(cx, Math.min(px, cx + 1)), qy = Math.max(cy, Math.min(py, cy + 1));
            if ((qx - px) * (qx - px) + (qy - py) * (qy - py) <= rr * rr) m[cy * W + cx] = 1;
          }
        }
      }
    }
    return m;
  }
  let gridSig = '';
  function syncGrid() {
    const api = B.api, map = api && api.map, info = api && api.info; if (!map || !info) return;
    const m = B.paths.length ? pathMask(map) : null;
    let sig = map.seed + '|' + map.type + '|' + map.w + 'x' + map.h + ':'; if (m) { for (let i = 0; i < m.length; i++) if (m[i]) sig += i + ','; } else sig += '-';
    DM.gridPath = m ? { w: map.w, h: map.h, mask: m } : null;
    B.gridCells = m ? m.reduce((n, v) => n + v, 0) : 0;
    if (sig === gridSig) return; gridSig = sig;
    try { if (DM.redrawGridOnly) DM.redrawGridOnly(map, document.getElementById('cGrid'), info.cp); } catch (e) { console.warn(e); }
  }
  function schedule() { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; drawPaths(); syncGrid(); if (DM.DecorUI) DM.DecorUI.redraw(); }); }

  /* ------------------------------------------------------------------ painting */
  const cellsOf = (list) => { const s = new Set(); for (const it of list) if (D.layerOf(it.kind) === 'obj') for (const [x, y] of D.cells(it)) s.add(y * 1e4 + x); return s; };
  function beginStroke() {
    const U = DM.DecorUI.state, map = B.api.map, items = U.items;
    let n = 0; for (const it of items) { const m = /^d(\d+)$/.exec(it.id || ''); if (m) n = Math.max(n, +m[1]); }
    B.st = { brush: B.brush, size: B.size, added: [], removed: [], genCut: [], pathsBefore: B.paths.slice(), occ: cellsOf(items), nid: n + 1, seen: new Set(), last: null, sm: null, ps: null, salt: seedOf(map), blocked: 0, changed: false };
    return B.st;
  }
  function tryPlace(st, x, y, force) {
    const map = B.api.map, U = DM.DecorUI.state; if (x < 0 || y < 0 || x >= map.w || y >= map.h) return 'out-of-bounds';
    const k = y * 1e4 + x; if (st.occ.has(k)) return 'occupied';
    if (!force) { const roll = hash(x, y, st.salt + (st.brush === 'tree' ? 11 : 23)); if (roll >= DENS[st.brush][st.size]) return 'skip'; }
    const kind = st.brush, it = { id: 'd' + st.nid, kind, x, y, rot: 0, s: Math.floor(hash(x, y, st.salt + 5) * 1000), dr: 1 };
    const err = D.placementError(map, [], it); if (err) { st.blocked++; return err; }
    st.nid++; st.occ.add(k); U.items.push(it); st.added.push(it); st.changed = true; return null;
  }
  function paintDisc(st, cx, cy, force) {
    const map = B.api.map, R = SIZES[st.size].r;
    for (let y = Math.floor(cy - R); y <= Math.floor(cy + R); y++) for (let x = Math.floor(cx - R); x <= Math.floor(cx + R); x++) {
      if (x < 0 || y < 0 || x >= map.w || y >= map.h || Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > R) continue;
      const k = y * 1e4 + x; if (st.seen.has(k)) continue; st.seen.add(k);
      tryPlace(st, x, y, force);
    }
  }
  function eraseDisc(st, cx, cy) {
    const U = DM.DecorUI.state, R = SIZES[st.size].r + 0.15;
    for (let i = U.items.length - 1; i >= 0; i--) {
      const it = U.items[i]; if (!ERASES.has(it.kind)) continue;
      if (Math.hypot(it.x + 0.5 - cx, it.y + 0.5 - cy) <= R) { st.removed.push(it); U.items.splice(i, 1); st.occ.delete(it.y * 1e4 + it.x); st.changed = true; }
    }
    // path: drop the points under the brush, splitting strokes where they were cut
    let touched = false; const out = [];
    for (const s of B.paths) {
      if (!s.p.some((q) => Math.hypot(q[0] - cx, q[1] - cy) <= R)) { out.push(s); continue; }
      touched = true; let cur = [];
      for (const q of s.p) { if (Math.hypot(q[0] - cx, q[1] - cy) <= R) { if (cur.length) out.push({ w: s.w, p: cur }); cur = []; } else cur.push(q); }
      if (cur.length) out.push({ w: s.w, p: cur });
    }
    if (touched) { B.paths = out; st.changed = true; }
    // generated trees / bushes / boulders (js/trees.js) can be erased too; remember which so undo can restore them
    const GT = DM.Trees;
    if (GT && GT.active) {
      const hit = GT.items().filter((it) => Math.hypot(it.x + 0.5 - cx, it.y + 0.5 - cy) <= R + (it.kind === 'tree' ? 0.2 : 0));
      if (hit.length) { for (const it of hit) st.genCut.push(it.y * 4096 + it.x); GT.cutItems(hit); st.changed = true; }
    }
  }
  function applyAt(st, cx, cy) {
    if (st.brush === 'erase') return eraseDisc(st, cx, cy);
    if (st.brush === 'path') {
      if (totalPts() >= MAX_PTS) { if (!st.full) { st.full = true; B.api.toast('That is a lot of path - undo or clear some first'); } return; }
      if (!st.ps) { st.ps = { w: st.size, p: [] }; B.paths.push(st.ps); }
      const l = st.ps.p[st.ps.p.length - 1];
      if (!l || Math.hypot(cx - l[0], cy - l[1]) >= 0.05) st.ps.p.push([Math.round(cx * 100) / 100, Math.round(cy * 100) / 100]);
      st.changed = true; return;
    }
    paintDisc(st, cx, cy, false);
  }
  function advance(st, cx, cy, raw) {
    const map = B.api.map; cx = Math.max(0, Math.min(map.w, cx)); cy = Math.max(0, Math.min(map.h, cy));
    let tx = cx, ty = cy;
    if (st.brush === 'path' && !raw) { // light smoothing of finger jitter
      if (st.sm) { tx = st.sm[0] + (cx - st.sm[0]) * 0.5; ty = st.sm[1] + (cy - st.sm[1]) * 0.5; }
      st.sm = [tx, ty];
    }
    if (!st.last) applyAt(st, tx, ty);
    else {
      const d = Math.hypot(tx - st.last[0], ty - st.last[1]), step = st.brush === 'path' ? STEP : 0.4, n = Math.max(1, Math.ceil(d / step));
      for (let i = 1; i <= n; i++) applyAt(st, st.last[0] + (tx - st.last[0]) * i / n, st.last[1] + (ty - st.last[1]) * i / n);
    }
    st.last = [tx, ty];
    schedule();
    const now = performance.now(); if (st.changed && now - B.lastPub > 220) { B.lastPub = now; B.api.publish(true); } // live to the TV while you paint
  }
  function endStroke(st) {
    if (!st) return;
    B.st = null;
    if (!st.changed) { if (st.brush !== 'erase' && st.blocked) B.api.toast('Props go on open floor - not on walls, rock, water or doors'); return; }
    B.undo.push({ added: st.added.map((i) => i.id), removed: st.removed, genCut: st.genCut, pathsBefore: st.brush === 'tree' || st.brush === 'rock' ? null : st.pathsBefore });
    if (B.undo.length > MAX_UNDO) B.undo.shift();
    finishChange();
  }
  function finishChange() {
    drawPaths();
    DM.DecorUI.commit(); // saves the record, publishes the state, redraws props + counters
    updateUI();
  }
  function undo() {
    const e = B.undo.pop(); if (!e) return;
    const U = DM.DecorUI.state, ids = new Set(e.added);
    U.items = U.items.filter((i) => !ids.has(i.id)); for (const it of e.removed) U.items.push(it);
    if (e.pathsBefore) B.paths = e.pathsBefore;
    if (e.genCut && e.genCut.length && DM.Trees) DM.Trees.restore(e.genCut);
    if (e.genBack && DM.Trees) DM.Trees.cutItems(e.genBack.map((k) => ({ x: k % 4096, y: (k / 4096) | 0 })));
    finishChange();
  }
  function clearDrawings() {
    const b = $('drClear'), U = DM.DecorUI.state;
    if (Date.now() - B.clearArm > 3000) { B.clearArm = Date.now(); b.textContent = 'Tap again'; setTimeout(() => { if (b) { b.textContent = '🗑'; } }, 3000); return; }
    B.clearArm = 0; b.textContent = '🗑';
    const drawn = U.items.filter((i) => i.dr), GT = DM.Trees && DM.Trees.active ? DM.Trees : null, cutBefore = GT ? GT.cutKeys() : [];
    if (!drawn.length && !B.paths.length && !cutBefore.length) { B.api.toast('Nothing drawn on this map'); return; }
    B.undo.push({ added: [], removed: drawn, genBack: cutBefore, pathsBefore: B.paths.slice() });
    if (GT && cutBefore.length) GT.setCut(new Set()); if (B.undo.length > MAX_UNDO) B.undo.shift();
    U.items = U.items.filter((i) => !i.dr); B.paths = [];
    B.api.toast(`Cleared ${drawn.length} drawn prop${drawn.length === 1 ? '' : 's'} and all paths${cutBefore.length ? `, restored ${cutBefore.length} erased map tree${cutBefore.length === 1 ? '' : 's'}/bush${cutBefore.length === 1 ? '' : 'es'}` : ''} (Undo brings them back)`);
    finishChange();
  }

  /* ------------------------------------------------------------------ UI */
  const HINT = { tree: 'Trees · drag to paint a stand of trees, tap for one', rock: 'Rocks · drag to scatter rocks, tap for one', path: 'Path · drag to draw a trail', erase: 'Eraser · drag over trees, rocks and path to remove them' };
  function pathIcon() {
    const c = document.createElement('canvas'); c.width = c.height = 80; const x = c.getContext('2d'), map = B.api.map || { type: 'forest', seed: 'x', w: 3, h: 3 };
    x.save(); x.beginPath(); x.rect(0, 0, 80, 80); x.clip();
    const fake = { type: map.type, seed: 'icon', w: 4, h: 4 }, p = []; for (let i = 0; i <= 16; i++) { const t = i / 16; p.push([0.1 + t * 3.8, 2 + Math.sin(t * 5) * 0.7]); }
    x.scale(1, 1); paintPaths(x, [{ w: 1, p }], fake, 20); x.restore(); return c;
  }
  function buildBrushes() {
    const box = $('drStrip'); if (!box || !B.api.map) return; B.iconType = B.api.map.type; box.innerHTML = '';
    const add = (key, label, icon) => {
      const b = document.createElement('button'); b.className = 'dt-item'; b.dataset.brush = key; b.setAttribute('aria-label', label);
      if (typeof icon === 'string') b.innerHTML = `<span class="dt-glyph">${icon}</span>`; else b.appendChild(icon);
      const l = document.createElement('span'); l.className = 'dt-lbl'; l.textContent = label; b.appendChild(l); box.appendChild(b);
    };
    const ic = (kind) => { const c = document.createElement('canvas'); c.width = c.height = 80; D.drawIcon(c.getContext('2d'), kind, 80, 0); return c; };
    add('tree', 'Trees', ic('tree')); add('rock', 'Rocks', ic('rock')); add('path', 'Path', pathIcon()); add('erase', 'Eraser', '⌫');
    updateUI();
  }
  function updateUI() {
    const tray = $('drawTray'); if (!tray) return;
    tray.hidden = !B.drawing;
    const btn = $('btnDraw'); btn.setAttribute('aria-pressed', String(B.drawing)); btn.textContent = B.drawing ? '✓ Done drawing' : '✏️ Draw';
    const n = DM.DecorUI.state.items.filter((i) => i.dr).length;
    $('drawCount').textContent = `${n} drawn prop${n === 1 ? '' : 's'} · ${B.paths.length} path stroke${B.paths.length === 1 ? '' : 's'}`;
    if (!B.drawing) return;
    tray.querySelectorAll('[data-brush]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.brush === B.brush)));
    tray.querySelectorAll('[data-size]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.size === B.size)));
    $('drUndo').disabled = !B.undo.length;
    $('drHint').textContent = HINT[B.brush];
  }
  function startDraw() {
    const api = B.api; if (!api.map || api.pv() || B.drawing) return;
    if (DM.DecorUI.state.editing) DM.DecorUI.stopEdit();
    api.S.brush = 'off'; api.S.sel = null; api.renderTokens(); api.updateUI();
    B.drawing = true; document.body.classList.add('draw-edit');
    const panel = $('panel');
    if (g.matchMedia && g.matchMedia('(orientation: portrait)').matches && panel && !panel.classList.contains('collapsed') && !g.matchMedia('(min-width:900px)').matches) { $('panelToggle').click(); B.collapsedByUs = true; }
    if (B.iconType !== api.map.type) buildBrushes();
    updateUI();
  }
  function stopDraw() {
    if (!B.drawing) return; if (B.st) endStroke(B.st);
    B.drawing = false; document.body.classList.remove('draw-edit');
    if (B.collapsedByUs && $('panel').classList.contains('collapsed')) $('panelToggle').click();
    B.collapsedByUs = false; updateUI();
  }
  function buildPanel() {
    const anchor = $('decorSection') || $('tokList'); if (!anchor) return;
    const sec = document.createElement('div'); sec.id = 'drawSection';
    sec.innerHTML = `<h3>Draw <span class="sub">(trees, rocks &amp; paths)</span></h3>
      <div class="row tools"><button id="btnDraw" class="accent toggle">✏️ Draw</button></div>
      <div class="note" id="drawCount"></div>`;
    anchor.after(sec);
    const tray = document.createElement('div'); tray.id = 'drawTray'; tray.hidden = true; tray.setAttribute('role', 'toolbar'); tray.setAttribute('aria-label', 'Draw tools');
    tray.innerHTML = `
      <div class="dt-head">
        <div class="dt-hint" id="drHint" aria-live="polite"></div>
        <button id="drUndo" aria-label="Undo last stroke">↶</button>
        <button id="drClear" aria-label="Clear drawings" title="Clear all drawn trees, rocks and paths">🗑</button>
        <button id="drDone" class="primary">Done</button>
      </div>
      <div class="dr-row">
        <div class="dt-strip" id="drStrip"></div>
        <div class="dr-sizes" id="drSizes" role="group" aria-label="Brush size">
          <button data-size="0" aria-label="Small brush">S</button><button data-size="1" aria-label="Medium brush">M</button><button data-size="2" aria-label="Large brush">L</button>
        </div>
      </div>`;
    $('viewport').appendChild(tray);
    tray.addEventListener('pointerdown', (e) => e.stopPropagation());
    $('btnDraw').onclick = () => (B.drawing ? stopDraw() : startDraw());
    $('drDone').onclick = stopDraw; $('drUndo').onclick = undo; $('drClear').onclick = clearDrawings;
    $('drStrip').onclick = (e) => { const b = e.target.closest('[data-brush]'); if (!b) return; B.brush = b.dataset.brush; updateUI(); };
    $('drSizes').onclick = (e) => { const b = e.target.closest('[data-size]'); if (!b) return; B.size = +b.dataset.size; updateUI(); };
    // starting the decor editor (or fog brush) while drawing hands the screen over to it
    new MutationObserver(() => { if (B.drawing && document.body.classList.contains('decor-edit')) stopDraw(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  /* ------------------------------------------------------------------ extension hooks */
  const cellOf = (p) => B.api.toCell(p.x, p.y);
  DM.ext = DM.ext || [];
  DM.ext.push({
    name: 'draw',
    init(api) {
      B.api = api;
      const c = (B.canvas = document.createElement('canvas')); c.id = 'cPath'; DM.soft(c); c.style.display = 'none'; c.setAttribute('aria-hidden', 'true');
      api.stage.insertBefore(c, $('cGrid')); // above the map floor, below the grid, props, night and tokens
      if (api.ROLE === 'dm') buildPanel();
    },
    onMapLoad({ map, rec }) {
      if (B.st) B.st = null;
      B.paths = rec && rec.paths ? decodePaths(rec.paths, map) : []; B.undo = []; B.sig = '';
      drawPaths(); if (B.api.ROLE === 'dm') { if (B.iconType !== map.type) buildBrushes(); updateUI(); }
    },
    onRecover() { gridSig = ''; drawPaths(); },
    onSaveRecord(rec) { if (B.paths.length) rec.paths = encodePaths(); },
    keepRecord() { return B.paths.length > 0; },
    onBuildState(st) { st.paths = encodePaths(); },
    onRemoteState(m) {
      const sig = JSON.stringify(m.paths || []); if (sig === B.sig) return; B.sig = sig;
      B.paths = decodePaths(m.paths, B.api.map); drawPaths();
    },
    onExportBase(x, info) { const c = B.canvas; if (c && c.width && B.paths.length) x.drawImage(c, 0, 0, info.W, info.H); },
    onModeChange({ pv, mirror }) { if ((pv || mirror) && B.drawing) stopDraw(); },
    onKey(e) { if (B.drawing && e.key === 'Escape') { stopDraw(); return true; } return false; },
    onPointerDown(p) { if (!B.drawing) return false; p.draw = { started: false }; return true; },
    onPointerMove(p) {
      if (!p.draw || !p.moved) return;
      if (!p.draw.started) { p.draw.started = true; const st = beginStroke(), [sx, sy] = B.api.toCell(p.sx, p.sy); advance(st, sx, sy, true); }
      const [cx, cy] = cellOf(p); if (B.st) advance(B.st, cx, cy, false);
    },
    onPointerUp(p) {
      if (!p.draw) return;
      if (!p.draw.started) { // tap: exactly one prop / a path dot / one eraser dab
        const st = beginStroke(), [cx, cy] = cellOf(p);
        if (st.brush === 'tree' || st.brush === 'rock') { const x = Math.floor(cx), y = Math.floor(cy), err = tryPlace(st, x, y, true); if (err === 'occupied') B.api.toast('Something is already there'); }
        else applyAt(st, cx, cy);
        endStroke(st); return;
      }
      if (B.st) { const [cx, cy] = cellOf(p); advance(B.st, cx, cy, true); endStroke(B.st); }
    },
    onPointerCancel(p) { if (p.draw && p.draw.started && B.st) endStroke(B.st); },
  });
  DM.Draw = { state: B, start: startDraw, stop: stopDraw, undo, clear: clearDrawings, paintPaths, drawPaths, encodePaths, setBrush: (b) => { B.brush = b; updateUI(); }, setSize: (s) => { B.size = s; updateUI(); } };
})(window);
