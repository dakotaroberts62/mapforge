/* MapForge – generated trees, bushes and boulders drawn with the Draw tool's art (decor-art.js), so the trees the map
 * generator makes look the same as the ones you paint with ✏️ Draw.
 *
 *   - The renderers (render.js classic, render-painted.js) skip their own baked-in tree canopies / bush / boulder objects
 *     while DM.Trees.active; the ground under tree squares is plain grass in both, so nothing else changes.
 *   - Each TREE square gets one decor 'tree' (seeded variant / rotation / slight size + offset jitter from the map seed),
 *     each map 'bush' / 'boulder' object one decor 'bush' / 'rock'. They are drawn on the decor layer (#cDecor), under the
 *     night overlay, so they share the drawn props' night shading, and the canopy animation still finds them (tiles unchanged).
 *   - The Draw tool's eraser can remove generated trees/bushes/boulders: the squares are kept per map (rec.cut / state.cut),
 *     saved with the map, synced to the player/TV view and included in undo. The squares themselves stay TREE tiles
 *     (blocked, same stats), so the map layout and seed behaviour are untouched. */
(function (g) {
  'use strict';
  const DM = g.DM, T = DM.T;
  const hash = (a, b, c) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const seedOf = (map) => { let h = 11; const s = String((map && map.seed) || '') + '|' + (map && map.type); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h | 0; };
  const G = { api: null, map: null, cut: new Set(), all: [], list: [], sig: '' };
  DM.Trees = {
    active: true,
    state: G,
    key: (x, y) => y * 4096 + x,
    // generated items still standing (after erasures)
    items() { return G.list; },
    // erased by the Draw eraser. Trees grown by the Room brush's Erase mode (tile was not a tree in the generated map) are fresh: never counted as erased
    isCut(x, y) { if (!G.cut.has(y * 4096 + x)) return false; const m = G.map; if (!m || !m._base) return true; const i = y * m.w + x; return m.tiles[i] !== T.TREE || m._base[i] === T.TREE; },
    regrow() { G.allMap = null; refresh(); },
    rebuild,
    encode: () => [...G.cut].sort((a, b) => a - b),
    decode(arr, map) { const s = new Set(); if (Array.isArray(arr)) for (const k of arr) if (Number.isInteger(k) && k >= 0 && (!map || ((k / 4096) | 0) < map.h && (k % 4096) < map.w)) s.add(k); return s; },
    // generated item centred on cell x,y (tree tile or bush/boulder object), or null
    at(x, y) { return G.list.find((it) => it.x === x && it.y === y) || null; },
    cutItems(items) { let n = 0; for (const it of items) { const k = it.y * 4096 + it.x; if (!G.cut.has(k)) { G.cut.add(k); n++; } } if (n) { rebuild(); refreshGrid(); } return n; },
    restore(keys) { let n = 0; for (const k of keys) if (G.cut.delete(k)) n++; if (n) { rebuild(); refreshGrid(); } return n; },
    cutKeys: () => [...G.cut],
    setCut(set) { G.cut = set; rebuild(); refreshGrid(); },
  };

  function buildAll(map) {
    const salt = seedOf(map), out = [], w = map.w;
    for (let y = 0; y < map.h; y++) for (let x = 0; x < w; x++) {
      if (map.tiles[y * w + x] !== T.TREE) continue;
      const r1 = hash(x, y, salt), r2 = hash(x + 101, y - 57, salt + 3), r3 = hash(x - 13, y + 29, salt + 7), r4 = hash(x + 7, y + 3, salt + 9);
      // edge trees (next to open ground) a touch smaller, inner woods full size: keeps the canopy clusters readable
      let edge = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= map.h || map.tiles[yy * w + xx] !== T.TREE) { edge = true; break; } }
      out.push({ id: 'g' + (y * w + x), kind: 'tree', fresh: !!(map._base && map._base[y * w + x] !== T.TREE), x, y, rot: Math.floor(r1 * 4), s: r3 < 0.3 ? 4 + Math.floor(r2 * 2) : Math.floor(r2 * 4), gen: 1,
        sc: (edge ? 0.9 : 0.97) + r4 * 0.14, dx: (hash(x, y, salt + 21) - 0.5) * 0.16, dy: (hash(x, y, salt + 22) - 0.5) * 0.16 });
    }
    for (const o of map.objs || []) {
      if (o.t !== 'bush' && o.t !== 'boulder') continue;
      const x = o.x, y = o.y; if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
      const sd = (o.seed | 0) || 1;
      out.push({ id: 'go' + x + '_' + y, kind: o.t === 'bush' ? 'bush' : 'rock', x, y, rot: Math.floor(hash(sd, x, salt) * 4), s: Math.floor(hash(sd, y, salt + 1) * 6), gen: 1,
        sc: o.t === 'boulder' ? 0.95 + Math.min(1.6, o.s || 1) * 0.2 : 0.95 + hash(sd, 3, salt) * 0.15, dx: 0, dy: 0 });
    }
    return out;
  }
  function rebuild() {
    const map = G.map; if (!map) { G.all = []; G.list = []; return; }
    if (G.allMap !== map) { G.all = buildAll(map); G.allMap = map; }
    G.list = G.cut.size ? G.all.filter((it) => !(G.cut.has(it.y * 4096 + it.x) && !it.fresh)) : G.all;
  }
  // squares of erased generated trees / bushes / boulders get grid lines (render.js / render-painted.js grid code asks Trees.isCut) and no longer block movement
  function refreshGrid() {
    try {
      const api = G.api, map = G.map, sig = map ? JSON.stringify([...G.cut]) : '';
      if (!api || !map || !api.info || sig === G.gridSig || !DM.redrawGridOnly) { if (!map) G.gridSig = ''; return; }
      G.gridSig = sig; DM.redrawGridOnly(map, document.getElementById('cGrid'), api.info.cp);
    } catch (e) { console.warn(e); }
  }
  function refresh() { rebuild(); refreshGrid(); if (DM.DecorUI) DM.DecorUI.redraw(); }

  DM.ext = DM.ext || [];
  DM.ext.push({
    name: 'trees',
    init(api) { G.api = api; },
    onMapGenerated({ map, rec, state }) { // saved / synced erasures are known before the first render, so the grid layer is right from the start
      const src = (rec && rec.cut) || (state && state.cut) || null;
      G.pre = { map, cut: src ? DM.Trees.decode(src, map) : new Set() };
    },
    onMapLoad({ map, rec, info }) {
      G.map = map; G.allMap = null;
      G.cut = rec && rec.cut ? DM.Trees.decode(rec.cut, map) : (G.pre && G.pre.map === map ? G.pre.cut : new Set()); G.sig = ''; G.gridSig = '';
      refresh();
    },
    onRecover() { G.allMap = null; refresh(); }, // tiles may have been edited (drawn rooms / clearings)
    onSaveRecord(rec) { if (G.cut.size) rec.cut = DM.Trees.encode(); },
    keepRecord() { return G.cut.size > 0; },
    onBuildState(st) { st.cut = DM.Trees.encode(); },
    onRemoteState(m) {
      const sig = JSON.stringify(m.cut || []); if (sig === G.sig) return; G.sig = sig;
      G.cut = DM.Trees.decode(m.cut, G.map); refresh();
    },
  });
})(window);
