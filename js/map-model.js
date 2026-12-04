/* MapForge – map data model, grid helpers, (de)serialization */
(function (g) {
  'use strict';
  const DM = (g.DM = g.DM || {});

  // ---- Tile enum + metadata -------------------------------------------------
  const TILE = (DM.TILE = Object.freeze({
    VOID: 0, FLOOR: 1, WALL: 2, DOOR: 3, WATER: 4, SHALLOW: 5, GRASS: 6,
    TREE: 7, ROAD: 8, BUILDING: 9, ROCK: 10, STALL: 11, WELL: 12,
  }));
  const META = (DM.TILE_META = []);
  (function () {
    const d = (code, name, label, walkable, blocksSight, difficult) =>
      (META[code] = Object.freeze({ code, name, label, walkable, blocksSight, difficult: !!difficult }));
    d(TILE.VOID, 'VOID', 'Void', false, true);
    d(TILE.FLOOR, 'FLOOR', 'Floor', true, false);
    d(TILE.WALL, 'WALL', 'Wall', false, true);
    d(TILE.DOOR, 'DOOR', 'Door', true, true); // walkable; sight blocked while closed (see door feature .open)
    d(TILE.WATER, 'WATER', 'Deep water', false, false);
    d(TILE.SHALLOW, 'SHALLOW', 'Shallow water', true, false, true);
    d(TILE.GRASS, 'GRASS', 'Grass', true, false);
    d(TILE.TREE, 'TREE', 'Trees', false, true);
    d(TILE.ROAD, 'ROAD', 'Road', true, false);
    d(TILE.BUILDING, 'BUILDING', 'Building', false, true);
    d(TILE.ROCK, 'ROCK', 'Rock', false, true);
    d(TILE.STALL, 'STALL', 'Market stall', false, false);
    d(TILE.WELL, 'WELL', 'Well', false, false);
  })();

  DM.MAP_VERSION = 1;
  DM.MAP_SIZES = Object.freeze({
    small: { w: 24, h: 16 }, medium: { w: 36, h: 24 }, large: { w: 48, h: 32 },
  });

  // ---- Construction & cell access ---------------------------------------------
  DM.createMap = function (o) {
    const width = o.width, height = o.height;
    const tiles = new Uint8Array(width * height);
    if (o.fill) tiles.fill(o.fill);
    return {
      version: DM.MAP_VERSION, type: o.type || 'dungeon', seed: o.seed || '',
      width, height, cellSize: o.cellSize || 5, options: o.options || {},
      tiles, rooms: [], features: [], startPos: null,
    };
  };
  DM.inBounds = (m, x, y) => x >= 0 && y >= 0 && x < m.width && y < m.height;
  DM.getTile = (m, x, y) => (DM.inBounds(m, x, y) ? m.tiles[y * m.width + x] : TILE.VOID);
  DM.setTile = function (m, x, y, code) {
    if (!DM.inBounds(m, x, y)) return false;
    m.tiles[y * m.width + x] = code;
    return true;
  };
  DM.isWalkable = (m, x, y) => DM.inBounds(m, x, y) && META[m.tiles[y * m.width + x]].walkable;
  DM.blocksSight = (m, x, y) => !DM.inBounds(m, x, y) || META[m.tiles[y * m.width + x]].blocksSight;

  const D4 = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const D8 = D4.concat([[1, -1], [1, 1], [-1, 1], [-1, -1]]);
  DM.neighbors = function (m, x, y, diag) {
    const out = [];
    for (const [dx, dy] of diag ? D8 : D4) {
      if (DM.inBounds(m, x + dx, y + dy)) out.push({ x: x + dx, y: y + dy });
    }
    return out;
  };

  // ---- Flood fill / regions / distance ----------------------------------------
  const walkCode = (c) => META[c].walkable;
  // Returns array of cell indices (y*width+x) reachable (4-dir) from (x,y) through cells where pred(code) is true.
  DM.floodFill = function (m, x, y, pred) {
    pred = pred || walkCode;
    const W = m.width, out = [];
    if (!DM.inBounds(m, x, y) || !pred(m.tiles[y * W + x])) return out;
    const seen = new Uint8Array(m.tiles.length), stack = [y * W + x];
    seen[stack[0]] = 1;
    while (stack.length) {
      const i = stack.pop(); out.push(i);
      const cx = i % W, cy = (i / W) | 0;
      for (const [dx, dy] of D4) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= m.height) continue;
        const j = ny * W + nx;
        if (!seen[j] && pred(m.tiles[j])) { seen[j] = 1; stack.push(j); }
      }
    }
    return out;
  };
  // All connected regions (arrays of indices), largest first.
  DM.regions = function (m, pred) {
    pred = pred || walkCode;
    const seen = new Uint8Array(m.tiles.length), res = [];
    for (let i = 0; i < m.tiles.length; i++) {
      if (seen[i] || !pred(m.tiles[i])) continue;
      const r = DM.floodFill(m, i % m.width, (i / m.width) | 0, pred);
      for (const j of r) seen[j] = 1;
      res.push(r);
    }
    return res.sort((a, b) => b.length - a.length || a[0] - b[0]);
  };
  DM.isConnected = (m) => DM.regions(m).length <= 1;
  DM.walkableCount = (m) => { let n = 0; for (const c of m.tiles) if (META[c].walkable) n++; return n; };
  // Turn every walkable cell outside the largest walkable region into fillCode. Returns #cells changed.
  DM.keepLargestRegion = function (m, fillCode) {
    const rs = DM.regions(m);
    let n = 0;
    for (let k = 1; k < rs.length; k++) for (const i of rs[k]) { m.tiles[i] = fillCode; n++; }
    return n;
  };
  // BFS step distance over walkable cells from (x,y); Int16Array, -1 = unreachable.
  DM.distanceMap = function (m, x, y) {
    const W = m.width, dist = new Int16Array(m.tiles.length).fill(-1);
    if (!DM.isWalkable(m, x, y)) return dist;
    let q = [y * W + x]; dist[q[0]] = 0;
    for (let h = 0; h < q.length; h++) {
      const i = q[h], cx = i % W, cy = (i / W) | 0;
      for (const [dx, dy] of D4) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= m.height) continue;
        const j = ny * W + nx;
        if (dist[j] < 0 && META[m.tiles[j]].walkable) { dist[j] = dist[i] + 1; q.push(j); }
      }
    }
    return dist;
  };
  // Farthest reachable walkable cell index from (x,y) (first in scan order on ties).
  DM.farthestCell = function (m, x, y) {
    const d = DM.distanceMap(m, x, y);
    let best = -1, bd = -1;
    for (let i = 0; i < d.length; i++) if (d[i] > bd) { bd = d[i]; best = i; }
    return best;
  };

  // ---- Path finding (Dijkstra, 4-dir, optional turn penalty) ----------------------
  function heapPush(h, p, v) {
    h.push([p, v]);
    let i = h.length - 1;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (h[par][0] <= h[i][0]) break;
      const t = h[par]; h[par] = h[i]; h[i] = t; i = par;
    }
  }
  function heapPop(h) {
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < h.length && h[l][0] < h[s][0]) s = l;
        if (r < h.length && h[r][0] < h[s][0]) s = r;
        if (s === i) break;
        const t = h[s]; h[s] = h[i]; h[i] = t; i = s;
      }
    }
    return top;
  }
  // opt.cost(x,y) -> step cost for entering the cell (Infinity = blocked). opt.turn = extra cost per turn.
  // Returns [[x,y],...] from start to goal inclusive, or null.
  DM.findPath = function (m, sx, sy, tx, ty, opt) {
    const W = m.width, N = W * m.height, cost = opt.cost, turn = opt.turn || 0;
    const dist = new Float64Array(N * 5).fill(Infinity), prev = new Int32Array(N * 5).fill(-1);
    const heap = [], s0 = (sy * W + sx) * 5 + 4, goal = ty * W + tx;
    dist[s0] = 0; heapPush(heap, 0, s0);
    while (heap.length) {
      const [d, s] = heapPop(heap);
      if (d > dist[s]) continue;
      const i = (s / 5) | 0, dir = s % 5;
      if (i === goal) {
        const path = [];
        for (let c = s; c >= 0; c = prev[c]) { const ci = (c / 5) | 0; path.push([ci % W, (ci / W) | 0]); }
        return path.reverse();
      }
      const cx = i % W, cy = (i / W) | 0;
      for (let k = 0; k < 4; k++) {
        const nx = cx + D4[k][0], ny = cy + D4[k][1];
        if (!DM.inBounds(m, nx, ny)) continue;
        const c = cost(nx, ny);
        if (c === Infinity) continue;
        const nd = d + c + (dir !== 4 && dir !== k ? turn : 0), ns = (ny * W + nx) * 5 + k;
        if (nd < dist[ns]) { dist[ns] = nd; prev[ns] = s; heapPush(heap, nd, ns); }
      }
    }
    return null;
  };

  // ---- Rooms / regions and features -----------------------------------------------
  // room: {id, kind, x, y, w, h, cx, cy, ...}; (x,y,w,h) bounding box, (cx,cy) anchor cell.
  DM.addRoom = function (m, r) {
    r.id = 'r' + (m.rooms.length + 1);
    if (r.cx == null) { r.cx = r.x + (r.w >> 1); r.cy = r.y + (r.h >> 1); }
    m.rooms.push(r);
    return r;
  };
  DM.addFeature = function (m, f) {
    let n = 0;
    for (const o of m.features) { const k = +String(o.id).slice(1); if (k > n) n = k; }
    f.id = 'f' + (n + 1);
    m.features.push(f);
    return f;
  };
  DM.featuresAt = (m, x, y) => m.features.filter((f) => f.x === x && f.y === y);
  DM.featureAt = (m, x, y) => m.features.find((f) => f.x === x && f.y === y) || null;
  DM.featuresOfKind = (m, kind) => m.features.filter((f) => f.kind === kind);

  // Indices of cells in rect r (clipped) where pred(code) holds (default: walkable). edge:true = border only.
  DM.rectCells = function (m, r, pred, edge) {
    pred = pred || walkCode;
    const out = [];
    for (let y = Math.max(0, r.y); y < Math.min(m.height, r.y + r.h); y++) {
      for (let x = Math.max(0, r.x); x < Math.min(m.width, r.x + r.w); x++) {
        if (edge && x > r.x && x < r.x + r.w - 1 && y > r.y && y < r.y + r.h - 1) continue;
        if (pred(m.tiles[y * m.width + x])) out.push(y * m.width + x);
      }
    }
    return out;
  };
  // Place up to `count` features of `kind` on distinct random cells (from idx array `cells`) that hold no feature and
  // aren't startPos. props: object or fn(rng)->object. Returns added features.
  DM.placeFeatures = function (m, rng, cells, kind, count, props) {
    const used = new Set(m.features.map((f) => f.y * m.width + f.x));
    if (m.startPos) used.add(m.startPos.y * m.width + m.startPos.x);
    const pool = rng.shuffle(cells.filter((i) => !used.has(i))), out = [];
    for (let k = 0; k < count && k < pool.length; k++) {
      const i = pool[k];
      const p = typeof props === 'function' ? props(rng) : props || {};
      out.push(DM.addFeature(m, Object.assign({ kind, x: i % m.width, y: (i / m.width) | 0 }, p)));
    }
    return out;
  };
  // Farthest-point sampling of k spread-out areas over `cells` (default: all walkable). Adds rooms of given kind.
  DM.sampleAreas = function (m, rng, k, radius, kind, cells) {
    if (!cells) { cells = []; for (let i = 0; i < m.tiles.length; i++) if (META[m.tiles[i]].walkable) cells.push(i); }
    if (!cells.length) return [];
    const W = m.width, picks = [rng.pick(cells)], md = new Float64Array(cells.length).fill(Infinity);
    while (picks.length < k) {
      const p = picks[picks.length - 1], px = p % W, py = (p / W) | 0;
      let best = -1, bd = -1;
      for (let j = 0; j < cells.length; j++) {
        const dx = (cells[j] % W) - px, dy = ((cells[j] / W) | 0) - py;
        md[j] = Math.min(md[j], dx * dx + dy * dy);
        if (md[j] > bd) { bd = md[j]; best = j; }
      }
      if (bd < radius * radius) break;
      picks.push(cells[best]);
    }
    return picks.map((i) => {
      const x = i % W, y = (i / W) | 0;
      return DM.addRoom(m, { kind, x: Math.max(0, x - radius), y: Math.max(0, y - radius), w: 2 * radius + 1, h: 2 * radius + 1, cx: x, cy: y });
    });
  };

  // ---- Serialization (tiles RLE-packed as flat [code,count,code,count,...]) -----------
  function rle(tiles) {
    const out = [];
    for (let i = 0; i < tiles.length;) {
      let j = i + 1;
      while (j < tiles.length && tiles[j] === tiles[i]) j++;
      out.push(tiles[i], j - i); i = j;
    }
    return out;
  }
  DM.packMap = (m) => ({
    version: m.version, type: m.type, seed: m.seed, width: m.width, height: m.height, cellSize: m.cellSize,
    options: m.options, tiles: rle(m.tiles), rooms: m.rooms, features: m.features, startPos: m.startPos,
  });
  DM.unpackMap = function (p) {
    if (!p || typeof p !== 'object' || !Array.isArray(p.tiles)) throw new Error('Invalid map data');
    if (p.version > DM.MAP_VERSION) throw new Error('Map was saved by a newer version');
    const m = DM.createMap({ type: p.type, seed: p.seed, width: p.width, height: p.height, cellSize: p.cellSize, options: p.options });
    let pos = 0;
    for (let i = 0; i + 1 < p.tiles.length; i += 2) {
      for (let k = 0; k < p.tiles[i + 1]; k++) m.tiles[pos++] = p.tiles[i];
    }
    if (pos !== m.tiles.length) throw new Error('Map tile data has wrong length');
    m.rooms = p.rooms || []; m.features = p.features || []; m.startPos = p.startPos || null;
    return m;
  };
  DM.serializeMap = (m) => JSON.stringify(DM.packMap(m));
  DM.deserializeMap = (s) => DM.unpackMap(typeof s === 'string' ? JSON.parse(s) : s);
  DM.cloneMap = (m) => DM.unpackMap(JSON.parse(DM.serializeMap(m)));
})(typeof window !== 'undefined' ? window : globalThis);
