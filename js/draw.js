/* MapForge – Draw tool (DM only): paint trees, rocks and winding paths with a finger, erase them, undo strokes.
 *
 *   Trees / Rocks  -> ordinary decor items (js/decor.js, art from decor-art.js) flagged `dr`, scattered along the stroke on grid squares
 *                     with a seeded per-square dice roll (density depends on brush size) so a redraw/reload looks identical.
 *                     They therefore share decor's save / sync / Save PNG / night-shading paths.
 *   Path           -> smooth strokes (arrays of points, in cells) rendered on their own canvas #cPath between the map and the grid:
 *                     dirt trail (forest, town) or worn flagstone (dungeon, cave). Stored in saved maps (rec.paths) and synced (state.paths).
 *   Eraser         -> removes trees/rocks/bushes, drawn path, and generated trails/lanes/bridges/corridors under the brush (as one undo step).
 *   Room           -> carve rooms, corridors and floor into the map itself (js/rooms.js keeps the edit list), plus a door tool and Remove.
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
  const SEASON_BRUSHES = new Set(['snow', 'ice', 'leaves', 'serase']);
  const B = { api: null, paths: [], canvas: null, drawing: false, brush: 'tree', size: 1, undo: [], redo: [], rm: 'room', rs: null, prev: null, collapsedByUs: false, clearArm: 0, st: null, sig: '', iconType: '', lastPub: 0 };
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
  // Look = the generated map's: outdoors the dirt path of the painted renderer (same fill, mottling, grit and edge colour), underground the floor's own
  // stones / packed earth (DM.paintedFloorTile) with the wall-colour outline and the ambient dimming. Same drawing in every biome.
  const PSTYLE = (map) => { const under = map.type === 'dungeon' || map.type === 'cave'; return { under, edgeW: under ? 0.05 : 0.06, jit: under ? 0.035 : 0.05 }; };
  function paintPaths(x, paths, map, cp) {
    const { under, edgeW, jit } = PSTYLE(map), salt = seedOf(map), TH = DM.PAINTED_THEME || {}, pal = TH[map.type] || TH.forest || {};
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
    if (under) {
      const tile = DM.paintedFloorTile && DM.paintedFloorTile(map, cp);
      disc('rgba(7,5,3,.5)', 0.06);
      disc(tile ? x.createPattern(tile, 'repeat') : (pal.floor || '#b9a884'), 0);
      x.globalCompositeOperation = 'source-atop'; x.fillStyle = pal.ambient || 'rgba(6,4,2,.30)'; x.fillRect(0, 0, x.canvas.width, x.canvas.height); // the map's ambient dimming
    } else {
      disc('rgba(60,45,20,.5)', edgeW); disc(pal.path || '#c8ad74', 0);
      x.globalCompositeOperation = 'source-atop';
      const BL = [[110, 85, 45], [225, 200, 145], [140, 110, 65]], sprite = DM.paintedBlobSprite;
      for (const k of cov) {
        const cx = k % W, cy = (k / W) | 0, ox = cx * cp, oy = cy * cp, h = (n) => hash(cx * 31 + n, cy * 17 - n, salt + n);
        if (sprite) { const c0 = BL[Math.floor(h(2) * 3) % 3], rr = cp * (0.6 + h(1)), sp = sprite(c0, 0.28); x.drawImage(sp, ox + h(3) * cp - rr, oy + h(4) * cp - rr, rr * 2, rr * 2); }
        for (let i = 0; i < 3; i++) { // grit: same specks as the generated dirt path
          const r = cp * (0.015 + h(10 + i) * 0.03); x.fillStyle = h(14 + i) > 0.5 ? 'rgba(240,225,190,.55)' : 'rgba(60,40,20,.5)';
          x.beginPath(); x.ellipse(ox + h(20 + i) * cp, oy + h(24 + i) * cp, r * 1.3, r, h(28 + i) * 3, 0, 6.2832); x.fill();
        }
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
    const { edgeW, jit } = PSTYLE(map);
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
    B.st = { seasonBefore: DM.Season ? DM.Season.snapshot() : null, brush: B.brush, size: B.size, added: [], removed: [], genCut: [], pset: new Set(), pflat: [], pathsBefore: B.paths.slice(), occ: cellsOf(items), nid: n + 1, seen: new Set(), last: null, sm: null, ps: null, salt: seedOf(map), blocked: 0, changed: false };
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
    // generated paths (trail / lane / road / bridge, dungeon corridor): the squares under the brush are marked now (red) and taken off when the stroke ends, as one undo step
    const RMo = DM.Rooms, map = B.api.map;
    if (RMo && RMo.isPathCell && map) {
      const rr = SIZES[st.size].r;
      for (let y = Math.floor(cy - rr); y <= Math.floor(cy + rr); y++) for (let x = Math.floor(cx - rr); x <= Math.floor(cx + rr); x++) {
        const nx = Math.max(x, Math.min(cx, x + 1)), ny = Math.max(y, Math.min(cy, y + 1)); if (Math.hypot(nx - cx, ny - cy) > rr || !RMo.isPathCell(x, y)) continue;
        const k = y * 4096 + x; if (st.pset.has(k)) continue; st.pset.add(k); st.pflat.push(x, y);
        const c = roomPreviewCanvas(), K = 8; if (c.width !== map.w * K) { c.width = map.w * K; c.height = map.h * K; c.style.width = B.api.info.W + 'px'; c.style.height = B.api.info.H + 'px'; }
        c.style.display = 'block'; const px = c.getContext('2d'); px.fillStyle = 'rgba(255,90,70,.38)'; px.fillRect(x * K, y * K, K, K);
      }
    }
    // generated trees / bushes / boulders (js/trees.js) can be erased too; remember which so undo can restore them
    const GT = DM.Trees;
    if (GT && GT.active) {
      const hit = GT.items().filter((it) => !it.fresh && Math.hypot(it.x + 0.5 - cx, it.y + 0.5 - cy) <= R + (it.kind === 'tree' ? 0.2 : 0));
      if (hit.length) { for (const it of hit) st.genCut.push(it.y * 4096 + it.x); GT.cutItems(hit); st.changed = true; }
    }
  }
  function applyAt(st, cx, cy) {
    if (SEASON_BRUSHES.has(st.brush)) { if (DM.Season && DM.Season.paintDisc(cx, cy, SIZES[st.size].r, st.brush)) st.changed = true; return; }
    if (st.brush === 'erase') { if (DM.Season && DM.Season.paintDisc(cx, cy, SIZES[st.size].r + 0.15, 'serase')) st.changed = true; return eraseDisc(st, cx, cy); }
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
  const seasonDiffers = (a, b) => { if (!a && !b) return false; if (!a || !b || a.length !== b.length) return true; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true; return false; };
  function endStroke(st) {
    if (!st) return;
    B.st = null;
    let edits = null;
    if (st.pflat && st.pflat.length) { hidePreview(); const RM = DM.Rooms, before = RM.copy(); if (RM.addOps([['p', st.pflat]])) edits = before; if (DM.Season && DM.Season.eraseOps([['p', st.pflat]])) st.changed = true; }
    if (!st.changed && !edits) { if (st.pflat && st.pflat.length) B.api.toast('Those path squares cannot be erased here'); else if (st.brush !== 'erase' && st.blocked) B.api.toast('Props go on open floor - not on walls, rock, water or doors'); return; }
    const seasonChanged = DM.Season && seasonDiffers(st.seasonBefore, DM.Season.snapshot());
    B.undo.push({ added: st.added.map((i) => i.id), removed: st.removed, genCut: st.genCut, pathsBefore: st.brush === 'tree' || st.brush === 'rock' ? null : st.pathsBefore, editsBefore: edits, seasonBefore: seasonChanged ? st.seasonBefore : undefined, season: !!seasonChanged });
    if (B.undo.length > MAX_UNDO) B.undo.shift();
    B.redo = [];
    finishChange(!!edits);
  }
  function finishChange(rooms) {
    drawPaths();
    if (rooms && DM.Rooms) DM.Rooms.refresh(); // the base layer is re-rendered with the edited tiles
    DM.DecorUI.commit(); // saves the record, publishes the state, redraws props + counters
    updateUI();
  }
  function undo() {
    const e = B.undo.pop(); if (!e) return;
    const U = DM.DecorUI.state, ids = new Set(e.added), RM = DM.Rooms;
    const seasonAfter = e.season && DM.Season ? DM.Season.snapshot() : undefined;
    if (e.season && DM.Season) DM.Season.restore(e.seasonBefore);
    B.redo.push({ seasonAfter, added: U.items.filter((i) => ids.has(i.id)), removed: e.removed, genCut: e.genCut, genBack: e.genBack, pathsAfter: e.pathsBefore ? B.paths : null, editsAfter: e.editsBefore && RM ? RM.copy() : null, orig: e });
    U.items = U.items.filter((i) => !ids.has(i.id)); for (const it of e.removed) U.items.push(it);
    if (e.pathsBefore) B.paths = e.pathsBefore;
    if (e.genCut && e.genCut.length && DM.Trees) DM.Trees.restore(e.genCut);
    if (e.genBack && DM.Trees) DM.Trees.cutItems(e.genBack.map((k) => ({ x: k % 4096, y: (k / 4096) | 0 })));
    if (e.editsBefore && RM) RM.setEdits(e.editsBefore.map((o) => o.slice()));
    finishChange(!!e.editsBefore);
  }
  function redo() {
    const r = B.redo.pop(); if (!r) return;
    if (r.seasonAfter !== undefined && DM.Season) DM.Season.restore(r.seasonAfter);
    const U = DM.DecorUI.state, rem = new Set(r.removed.map((i) => i.id)), RM = DM.Rooms;
    U.items = U.items.filter((i) => !rem.has(i.id)).concat(r.added);
    if (r.pathsAfter) B.paths = r.pathsAfter;
    if (r.genCut && r.genCut.length && DM.Trees) DM.Trees.cutItems(r.genCut.map((k) => ({ x: k % 4096, y: (k / 4096) | 0 })));
    if (r.genBack && DM.Trees) DM.Trees.setCut(new Set());
    if (r.editsAfter && RM) RM.setEdits(r.editsAfter.map((o) => o.slice()));
    B.undo.push(r.orig);
    finishChange(!!r.editsAfter);
  }
  function clearDrawings() {
    const b = $('drClear'), U = DM.DecorUI.state;
    if (Date.now() - B.clearArm > 3000) { B.clearArm = Date.now(); b.textContent = 'Tap again'; setTimeout(() => { if (b) { b.textContent = '🗑'; } }, 3000); return; }
    B.clearArm = 0; b.textContent = '🗑';
    const drawn = U.items.filter((i) => i.dr), GT = DM.Trees && DM.Trees.active ? DM.Trees : null, cutBefore = GT ? GT.cutKeys() : [];
    const RM = DM.Rooms, editsBefore = RM && RM.edits.length ? RM.copy() : null;
    if (!drawn.length && !B.paths.length && !cutBefore.length && !editsBefore) { B.api.toast('Nothing drawn on this map'); return; }
    B.undo.push({ added: [], removed: drawn, genBack: cutBefore, pathsBefore: B.paths.slice(), editsBefore }); B.redo = [];
    if (editsBefore) RM.setEdits([]);
    if (GT && cutBefore.length) GT.setCut(new Set()); if (B.undo.length > MAX_UNDO) B.undo.shift();
    U.items = U.items.filter((i) => !i.dr); B.paths = [];
    B.api.toast(`Cleared ${drawn.length} drawn prop${drawn.length === 1 ? '' : 's'}${editsBefore ? ', all room edits (drawn and erased)' : ''} and all paths${cutBefore.length ? `, restored ${cutBefore.length} erased map tree${cutBefore.length === 1 ? '' : 's'}/bush${cutBefore.length === 1 ? '' : 'es'}` : ''} (Undo brings them back)`);
    finishChange(!!editsBefore);
  }


  /* ------------------------------------------------------------------ rooms (js/rooms.js)
     Room / Corridor / Floor / Door / Remove sub-modes of the Room brush. A stroke becomes one or more edit ops on the map. */
  const RM_MODES = ['room', 'corr', 'floor', 'door', 'erase', 'ebox', 'remove'];
  const RM_LABEL = {
    dungeon: ['Room', 'Corridor', 'Floor', 'Door', 'Erase', 'Erase box', 'Restore'], cave: ['Room', 'Passage', 'Floor', 'Door', 'Erase', 'Erase box', 'Restore'],
    forest: ['Clearing', 'Trail', 'Grass', '', 'Regrow', 'Regrow box', 'Restore'], town: ['Building', 'Lane', 'Yard', '', 'Erase', 'Erase box', 'Restore'],
  };
  const RM_HINT = {
    room: (t) => (t === 'forest' ? 'Clearing · drag a rectangle to cut a clearing in the trees (tap = 3×3)' : t === 'town' ? 'Building · drag a rectangle for a new building (tap = 3×3)' : 'Room · drag a rectangle to carve a room (tap = 3×3)'),
    corr: (t) => (t === 'forest' || t === 'town' ? 'Trail · drag for a straight or L-shaped trail (S = 1 wide, M/L = 2)' : 'Corridor · drag for a straight or L-shaped corridor (S = 1 wide, M/L = 2)'),
    floor: () => 'Floor · paint single squares of floor',
    door: () => 'Door · tap a wall between two rooms, or the edge between two floor squares (tap again to change or remove)',
    erase: (t) => (t === 'forest' ? 'Regrow · drag over clearings and trails to turn them back into forest' : t === 'town' ? 'Erase · drag over lanes (become grass) and yards (become thicket); buildings stay' : 'Erase · drag over rooms and corridors to turn them into solid rock'),
    ebox: (t) => (t === 'forest' ? 'Regrow box · drag a rectangle to turn everything inside back into forest' : t === 'town' ? 'Erase box · drag a rectangle: lanes become grass, yards thicket; buildings stay' : 'Erase box · drag a rectangle to turn everything inside into solid rock'),
    remove: () => 'Restore · drag over squares you carved or erased to put the original map back',
  };
  const underMap = () => { const m = B.api && B.api.map; return !!m && (m.type === 'dungeon' || m.type === 'cave'); };
  const interior = (v, max) => Math.max(1, Math.min(max - 2, v));
  function roomPreviewCanvas() {
    if (B.prev) return B.prev;
    const c = document.createElement('canvas'); c.id = 'cRoomPrev'; c.setAttribute('aria-hidden', 'true');
    c.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;display:none;z-index:7;image-rendering:auto';
    B.api.stage.appendChild(c); return (B.prev = c);
  }
  function hidePreview() { const c = B.prev; if (c) { c.style.display = 'none'; c.width = c.height = 0; } }
  function stroke2ops(rs) {
    const map = B.api.map, W = map.w, H = map.h, [ax, ay] = rs.a, [bx, by] = rs.b;
    if (rs.mode === 'room' || rs.mode === 'ebox') { const x0 = interior(Math.min(ax, bx), W), x1 = interior(Math.max(ax, bx), W), y0 = interior(Math.min(ay, by), H), y1 = interior(Math.max(ay, by), H); return { ops: [[rs.mode === 'ebox' ? 'w' : 'r', x0, y0, x1 - x0 + 1, y1 - y0 + 1]], label: `${x1 - x0 + 1} × ${y1 - y0 + 1}`, cells: DM.Rooms.rectCells(x0, y0, x1 - x0 + 1, y1 - y0 + 1) }; }
    if (rs.mode === 'corr') {
      const x0 = interior(ax, W), y0 = interior(ay, H), x1 = interior(bx, W), y1 = interior(by, H), w = B.size === 0 ? 1 : 2, v = Math.abs(x1 - x0) >= Math.abs(y1 - y0) ? 0 : 1;
      const { cells } = DM.Rooms.corridorCells(x0, y0, x1, y1, w, v);
      return { ops: [['c', x0, y0, x1, y1, w, v]], label: `${Math.abs(x1 - x0) + Math.abs(y1 - y0) + 1} long · ${w} wide`, cells };
    }
    const flat = rs.flat; const cells = []; for (let i = 0; i < flat.length; i += 2) cells.push([flat[i], flat[i + 1]]);
    return { ops: flat.length ? [[rs.mode === 'remove' ? 'e' : rs.mode === 'erase' ? 'x' : 'f', flat.slice()]] : [], label: `${cells.length} square${cells.length === 1 ? '' : 's'}`, cells };
  }
  function drawPreview() {
    const rs = B.rs, map = B.api.map, info = B.api.info; if (!rs || !map || !info) return hidePreview();
    const K = 8, c = roomPreviewCanvas(); if (c.width !== map.w * K) { c.width = map.w * K; c.height = map.h * K; }
    c.style.width = info.W + 'px'; c.style.height = info.H + 'px'; c.style.display = 'block';
    const x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
    const { cells, label } = stroke2ops(rs), rm = rs.mode === 'remove' || rs.mode === 'erase' || rs.mode === 'ebox';
    x.fillStyle = rm ? 'rgba(255,90,70,.38)' : 'rgba(255,211,107,.34)';
    for (const [cx, cy] of cells) x.fillRect(cx * K, cy * K, K, K);
    if ((rs.mode === 'room' || rs.mode === 'ebox') && cells.length) { let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (const [cx, cy] of cells) { x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy); } x.lineWidth = 2; x.strokeStyle = rs.mode === 'ebox' ? '#ff7a66' : '#ffd36b'; x.setLineDash([5, 3]); x.strokeRect(x0 * K + 1, y0 * K + 1, (x1 - x0 + 1) * K - 2, (y1 - y0 + 1) * K - 2); }
    if (cells.length) { const [cx, cy] = rs.b; x.font = 'bold 9px sans-serif'; x.textBaseline = 'middle'; const w = x.measureText(label).width + 6, lx = Math.max(0, Math.min(c.width - w, cx * K - w / 2)), ly = Math.max(6, (cy - 1) * K); x.fillStyle = 'rgba(20,14,8,.85)'; x.fillRect(lx, ly - 7, w, 14); x.fillStyle = '#ffd36b'; x.fillText(label, lx + 3, ly); }
    B.hintExtra = label; $('drHint').textContent = RM_HINT[rs.mode](map.type).split(' · ')[0] + ' · ' + label;
  }
  function stampDisc(rs, fx, fy) {
    const map = B.api.map;
    for (const [cx, cy] of DM.Rooms.discCells(fx, fy, SIZES[B.size].r)) { if (cx < 0 || cy < 0 || cx >= map.w || cy >= map.h) continue; const k = cy * 4096 + cx; if (rs.set.has(k)) continue; rs.set.add(k); if (rs.flat.length < 8000) rs.flat.push(cx, cy); }
  }
  function roomMove(p) {
    const map = B.api.map; if (B.rm === 'door') return;
    if (!p.draw.started) {
      p.draw.started = true;
      const [sx, sy] = B.api.toCell(p.sx, p.sy), a = [Math.floor(sx), Math.floor(sy)];
      B.rs = { mode: B.rm, a, b: a.slice(), set: new Set(), flat: [], last: [sx, sy] };
      if (B.rm === 'floor' || B.rm === 'remove' || B.rm === 'erase') stampDisc(B.rs, sx, sy);
    }
    const rs = B.rs; if (!rs) return;
    const [fx, fy] = cellOf(p); rs.b = [Math.max(0, Math.min(map.w - 1, Math.floor(fx))), Math.max(0, Math.min(map.h - 1, Math.floor(fy)))];
    if (rs.mode === 'floor' || rs.mode === 'remove' || rs.mode === 'erase') { const d = Math.hypot(fx - rs.last[0], fy - rs.last[1]), n = Math.max(1, Math.ceil(d / 0.4)); for (let i = 1; i <= n; i++) stampDisc(rs, rs.last[0] + (fx - rs.last[0]) * i / n, rs.last[1] + (fy - rs.last[1]) * i / n); rs.last = [fx, fy]; }
    drawPreview();
  }
  // Erase / Erase box also take the drawn Path-brush strokes off the squares they wipe (points inside those squares go; strokes are split where cut)
  function cutDrawnPaths(ops) {
    const m = B.api.map, set = new Set(); let rects = [];
    for (const o of ops) { if (o[0] === 'x') for (let i = 0; i < o[1].length; i += 2) set.add(o[1][i + 1] * 4096 + o[1][i]); else if (o[0] === 'w') rects.push(o); }
    const hit = (q) => { const x = Math.floor(q[0]), y = Math.floor(q[1]); if (x < 1 || y < 1 || x > m.w - 2 || y > m.h - 2) return false; return set.has(y * 4096 + x) || rects.some((r) => x >= r[1] && y >= r[2] && x < r[1] + r[3] && y < r[2] + r[4]); };
    let touched = false; const out = [];
    for (const s of B.paths) {
      if (!s.p.some(hit)) { out.push(s); continue; }
      touched = true; let cur = [];
      for (const q of s.p) { if (hit(q)) { if (cur.length) out.push({ w: s.w, p: cur }); cur = []; } else cur.push(q); }
      if (cur.length) out.push({ w: s.w, p: cur });
    }
    if (touched) B.paths = out;
    return touched;
  }
  function commitRoomOps(ops, msg) {
    const RM = DM.Rooms, before = RM.copy(), pb = B.paths.slice(), wipes = ops.some((o) => o[0] === 'x' || o[0] === 'w');
    const ok = RM.addOps(ops), cut = wipes && B.paths.length ? cutDrawnPaths(ops) : false;
    const sb = DM.Season ? DM.Season.snapshot() : null, sc = !!(wipes && DM.Season && DM.Season.eraseOps(ops));
    if (!ok && !cut && !sc) { B.api.toast(msg || 'Nothing to change there'); return false; }
    B.undo.push({ added: [], removed: [], genCut: [], editsBefore: ok ? before : null, pathsBefore: cut ? pb : null, seasonBefore: sc ? sb : undefined, season: sc }); if (B.undo.length > MAX_UNDO) B.undo.shift();
    B.redo = []; finishChange(ok); return true;
  }
  function doorTap(fx, fy) {
    const RM = DM.Rooms, map = B.api.map, cx = Math.floor(fx), cy = Math.floor(fy), walk = (x, y) => DM.walkable(map, x, y);
    if (!underMap()) return;
    if (!walk(cx, cy)) { // a wall square between two floors: open it and hang a door
      const hz = walk(cx - 1, cy) && walk(cx + 1, cy), vt = walk(cx, cy - 1) && walk(cx, cy + 1);
      if (!hz && !vt) { B.api.toast('Tap a wall between two rooms, or the edge between two floor squares'); return; }
      const d = hz && (!vt || Math.abs(fy - cy - 0.5) <= Math.abs(fx - cx - 0.5)) ? [1, 0] : [0, 1];
      commitRoomOps([['f', [cx, cy]], ['d', cx - d[0], cy - d[1], d[0], d[1], 'door']]); return;
    }
    const [, , , , nx, ny] = RM.edgeAt(fx, fy), nxc = cx + nx, nyc = cy + ny;
    if (!walk(nxc, nyc)) { B.api.toast('Doors go on the edge between two floor squares, or tap a wall square'); return; }
    const [x, y, dx, dy] = RM.canon(cx, cy, nx, ny), cur = RM.doorAt(x, y, dx, dy), order = ['none', 'door', 'locked', 'arch'], next = order[(order.indexOf(cur ? cur.kind : 'none') + 1) % 4];
    commitRoomOps([['d', x, y, dx, dy, next]]);
  }
  function roomTap(p) {
    const [fx, fy] = cellOf(p), cx = Math.floor(fx), cy = Math.floor(fy);
    if (B.rm === 'door') return doorTap(fx, fy);
    if (B.rm === 'corr') { B.api.toast('Drag to lay a corridor'); return; }
    if (B.rm === 'room') { const m = B.api.map; commitRoomOps([['r', interior(cx - 1, m.w), interior(cy - 1, m.h), 3, 3]]); return; }
    if (B.rm === 'ebox') { const m = B.api.map; commitRoomOps([['w', interior(cx, m.w), interior(cy, m.h), 1, 1]], 'Nothing to erase there'); return; }
    const rs = { mode: B.rm, set: new Set(), flat: [] }; stampDisc(rs, fx, fy);
    commitRoomOps(rs.flat.length ? [[B.rm === 'remove' ? 'e' : B.rm === 'erase' ? 'x' : 'f', rs.flat]] : [], B.rm === 'erase' ? 'Nothing to erase there' : B.rm === 'remove' ? 'Nothing to restore there' : '');
  }
  function roomUp(p) {
    if (!p.draw.started) { roomTap(p); return; }
    const rs = B.rs; B.rs = null; hidePreview(); if (!rs) return;
    const { ops } = stroke2ops(rs); if (ops.length) commitRoomOps(ops, rs.mode === 'erase' || rs.mode === 'ebox' ? 'Nothing to erase there' : rs.mode === 'remove' ? 'Nothing to restore there' : '');
  }
  const roomCancel = () => { B.rs = null; hidePreview(); };

  /* ------------------------------------------------------------------ UI */
  const HINT = { snow: 'Snow · drag to paint snowdrifts (any map)', ice: 'Ice · drag to paint slippery cracked ice', leaves: 'Leaves · drag to scatter autumn leaves', serase: 'Erase snow · drag to remove painted snow, ice and leaves only',
    tree: 'Trees · drag to paint a stand of trees, tap for one', rock: 'Rocks · drag to scatter rocks, tap for one', path: 'Path · drag to draw a trail', erase: 'Eraser · drag over trees, rocks, drawn and generated paths to remove them', room: 'Room' };
  function pathIcon() {
    const c = document.createElement('canvas'); c.width = c.height = 80; const x = c.getContext('2d'), map = B.api.map || { type: 'forest', seed: 'x', w: 3, h: 3 };
    x.save(); x.beginPath(); x.rect(0, 0, 80, 80); x.clip();
    const fake = { type: map.type, seed: 'icon', w: 4, h: 4 }, p = []; for (let i = 0; i <= 16; i++) { const t = i / 16; p.push([0.1 + t * 3.8, 2 + Math.sin(t * 5) * 0.7]); }
    x.scale(1, 1); paintPaths(x, [{ w: 1, p }], fake, 20); x.restore(); return c;
  }
  function roomIcon() {
    const c = document.createElement('canvas'); c.width = c.height = 80; const x = c.getContext('2d'), t = (B.api.map || {}).type;
    const under = t !== 'forest' && t !== 'town';
    x.fillStyle = under ? '#1b1510' : '#587f3f'; x.fillRect(6, 10, 68, 60);
    x.fillStyle = under ? '#cdbd98' : t === 'town' ? '#a07646' : '#7fae55'; x.fillRect(16, 20, 40, 34); x.fillRect(48, 34, 26, 12);
    x.strokeStyle = 'rgba(40,28,14,.55)'; x.lineWidth = 1.5; for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo(16 + i * 10, 20); x.lineTo(16 + i * 10, 54); x.stroke(); } for (let j = 1; j < 3; j++) { x.beginPath(); x.moveTo(16, 20 + j * 11); x.lineTo(56, 20 + j * 11); x.stroke(); }
    x.strokeStyle = '#ffd36b'; x.lineWidth = 3; x.setLineDash([6, 4]); x.strokeRect(14, 18, 44, 38); return c;
  }
  function buildBrushes() {
    const box = $('drStrip'); if (!box || !B.api.map) return; B.iconType = B.api.map.type; box.innerHTML = '';
    const add = (key, label, icon) => {
      const b = document.createElement('button'); b.className = 'dt-item'; b.dataset.brush = key; b.setAttribute('aria-label', label);
      if (typeof icon === 'string') b.innerHTML = `<span class="dt-glyph">${icon}</span>`; else b.appendChild(icon);
      const l = document.createElement('span'); l.className = 'dt-lbl'; l.textContent = label; b.appendChild(l); box.appendChild(b);
    };
    const ic = (kind) => { const c = document.createElement('canvas'); c.width = c.height = 80; D.drawIcon(c.getContext('2d'), kind, 80, 0); return c; };
    add('tree', 'Trees', ic('tree')); add('rock', 'Rocks', ic('rock')); add('path', 'Path', pathIcon()); add('room', 'Room', roomIcon()); add('erase', 'Eraser', '⌫');
    add('snow', 'Snow', '❄️'); add('ice', 'Ice', '🧊'); add('leaves', 'Leaves', '🍂'); add('serase', 'Erase snow', '🧽');
    updateUI();
  }
  function updateUI() {
    if (DM.Season && DM.Season.updateUI) DM.Season.updateUI();
    const tray = $('drawTray'); if (!tray) return;
    tray.hidden = !B.drawing;
    const btn = $('btnDraw'); btn.setAttribute('aria-pressed', String(B.drawing)); btn.textContent = B.drawing ? '✓ Done drawing' : '✏️ Draw';
    const n = DM.DecorUI.state.items.filter((i) => i.dr).length;
    const ne = DM.Rooms ? DM.Rooms.edits.length : 0;
    $('drawCount').textContent = `${n} drawn prop${n === 1 ? '' : 's'} · ${B.paths.length} path stroke${B.paths.length === 1 ? '' : 's'}` + (ne ? ` · ${ne} room edit${ne === 1 ? '' : 's'}` : '');
    if (!B.drawing) return;
    tray.querySelectorAll('[data-brush]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.brush === B.brush)));
    const sb = tray.querySelector(`[data-brush="${B.brush}"]`); if (sb && SEASON_BRUSHES.has(B.brush) && sb.scrollIntoView) { try { sb.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* ignore */ } }
    tray.querySelectorAll('[data-size]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.size === B.size)));
    $('drUndo').disabled = !B.undo.length; $('drRedo').disabled = !B.redo.length;
    const modes = $('drRoomModes'), t = B.api.map ? B.api.map.type : 'dungeon', labels = RM_LABEL[t] || RM_LABEL.dungeon;
    modes.hidden = B.brush !== 'room';
    if (B.rm === 'door' && !underMap()) B.rm = 'room';
    modes.querySelectorAll('[data-rm]').forEach((b) => { const i = RM_MODES.indexOf(b.dataset.rm); b.textContent = labels[i]; b.hidden = !labels[i]; b.setAttribute('aria-pressed', String(b.dataset.rm === B.rm)); });
    $('drHint').textContent = B.brush === 'room' ? RM_HINT[B.rm](t) : HINT[B.brush];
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
    if (!B.drawing) return; if (B.st) endStroke(B.st); roomCancel();
    B.drawing = false; document.body.classList.remove('draw-edit');
    if (B.collapsedByUs && $('panel').classList.contains('collapsed')) $('panelToggle').click();
    B.collapsedByUs = false; updateUI();
    if (DM.Rooms) DM.Rooms.flush(); // finish the full repaint of any rooms drawn quickly
  }
  function buildPanel() {
    const anchor = $('decorSection') || $('tokList'); if (!anchor) return;
    const sec = document.createElement('div'); sec.id = 'drawSection';
    sec.innerHTML = `<h3>Draw <span class="sub">(trees, rocks, paths &amp; rooms)</span></h3>
      <div class="row tools"><button id="btnDraw" class="accent toggle">✏️ Draw</button></div>
      <div class="note" id="drawCount"></div>`;
    anchor.after(sec);
    const tray = document.createElement('div'); tray.id = 'drawTray'; tray.hidden = true; tray.setAttribute('role', 'toolbar'); tray.setAttribute('aria-label', 'Draw tools');
    tray.innerHTML = `
      <div class="dt-head">
        <div class="dt-hint" id="drHint" aria-live="polite"></div>
        <button id="drUndo" aria-label="Undo last stroke">↶</button>
        <button id="drRedo" aria-label="Redo stroke" disabled>↷</button>
        <button id="drClear" aria-label="Clear drawings" title="Clear all drawn trees, rocks and paths">🗑</button>
        <button id="drDone" class="primary">Done</button>
      </div>
      <div class="dr-modes" id="drRoomModes" role="group" aria-label="Room tool" hidden>
        <button data-rm="room">Room</button><button data-rm="corr">Corridor</button><button data-rm="floor">Floor</button><button data-rm="door">Door</button><button data-rm="erase">Erase</button><button data-rm="ebox">Erase box</button><button data-rm="remove">Restore</button>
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
    $('drDone').onclick = stopDraw; $('drUndo').onclick = undo; $('drRedo').onclick = redo; $('drRoomModes').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (!b) return; B.rm = b.dataset.rm; updateUI(); }; $('drClear').onclick = clearDrawings;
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
      B.paths = rec && rec.paths ? decodePaths(rec.paths, map) : []; B.undo = []; B.redo = []; B.rs = null; B.sig = '';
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
      if (B.brush === 'room') { roomMove(p); return; }
      if (!p.draw.started) { p.draw.started = true; const st = beginStroke(), [sx, sy] = B.api.toCell(p.sx, p.sy); advance(st, sx, sy, true); }
      const [cx, cy] = cellOf(p); if (B.st) advance(B.st, cx, cy, false);
    },
    onPointerUp(p) {
      if (!p.draw) return;
      if (B.brush === 'room') { roomUp(p); return; }
      if (!p.draw.started) { // tap: exactly one prop / a path dot / one eraser dab
        const st = beginStroke(), [cx, cy] = cellOf(p);
        if (st.brush === 'tree' || st.brush === 'rock') { const x = Math.floor(cx), y = Math.floor(cy), err = tryPlace(st, x, y, true); if (err === 'occupied') B.api.toast('Something is already there'); }
        else applyAt(st, cx, cy);
        endStroke(st); return;
      }
      if (B.st) { const [cx, cy] = cellOf(p); advance(B.st, cx, cy, true); endStroke(B.st); }
    },
    onPointerCancel(p) { if (B.brush === 'room') { roomCancel(); return; } if (p.draw && p.draw.started && B.st) endStroke(B.st); },
  });
  function pushSeasonUndo(before) { B.undo.push({ added: [], removed: [], genCut: [], pathsBefore: null, editsBefore: null, seasonBefore: before, season: true }); if (B.undo.length > MAX_UNDO) B.undo.shift(); B.redo = []; updateUI(); }
  DM.Draw = { pushSeasonUndo, state: B, start: startDraw, stop: stopDraw, undo, clear: clearDrawings, paintPaths, drawPaths, encodePaths, redo, setBrush: (b) => { B.brush = b; updateUI(); }, setSize: (s) => { B.size = s; updateUI(); } };
})(window);
