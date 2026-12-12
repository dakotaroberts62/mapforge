/* MapForge – procedural map generators */
(function (g) {
  'use strict';
  const DM = g.DM;
  const T = (DM.T = { ROCK: 0, FLOOR: 1, WATER: 2, TREE: 3, GRASS: 4, PATH: 5, COBBLE: 6, WBLD: 7, FIELD: 8, GARDEN: 9, BRIDGE: 10, FENCE: 11 });
  // Tile metadata (index = tile code). walkable is used by DM.walkable.
  DM.TILE_META = [
    { name: 'ROCK', label: 'Rock / wall', walkable: false },
    { name: 'FLOOR', label: 'Floor', walkable: true },
    { name: 'WATER', label: 'Water', walkable: true },
    { name: 'TREE', label: 'Tree', walkable: false },
    { name: 'GRASS', label: 'Grass', walkable: true },
    { name: 'PATH', label: 'Dirt path', walkable: true },
    { name: 'COBBLE', label: 'Cobbled street', walkable: true },
    { name: 'WBLD', label: 'Building interior', walkable: true },
    { name: 'FIELD', label: 'Field', walkable: true },
    { name: 'GARDEN', label: 'Garden', walkable: true },
    { name: 'BRIDGE', label: 'Bridge', walkable: true },
    { name: 'FENCE', label: 'Fence / hedge', walkable: false },
  ];
  DM.SIZES = { small: [32, 18], medium: [48, 27], large: [80, 45] };
  DM.TYPES = { dungeon: 'Dungeon', cave: 'Cave', forest: 'Forest', town: 'Town' };

  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  function newMap(type, size, seed, fill) {
    const [w, h] = DM.SIZES[size];
    return { type, size, seed, w, h, tiles: new Uint8Array(w * h).fill(fill), doors: [], objs: [], buildings: [], rooms: [], stats: '' };
  }
  const tget = (m, x, y) => (x < 0 || y < 0 || x >= m.w || y >= m.h ? -1 : m.tiles[y * m.w + x]);
  const tset = (m, x, y, v) => { if (x >= 0 && y >= 0 && x < m.w && y < m.h) m.tiles[y * m.w + x] = v; };
  DM.tileAt = tget;
  DM.walkable = function (m, x, y) {
    const t = tget(m, x, y);
    if (t === -1) return false;
    if (t === T.TREE && DM.Trees && DM.Trees.active && DM.Trees.isCut(x, y)) return true; // a generated tree erased with the Draw tool's eraser no longer blocks movement
    const meta = DM.TILE_META[t];
    return meta ? meta.walkable : t !== T.ROCK && t !== T.TREE;
  };

  /* ------------------------------------------------------------------ dungeon */
  function genDungeon(m, rng) {
    const { w, h } = m;
    const rooms = m.rooms;
    const maxW = w < 40 ? 7 : 11, maxH = h < 24 ? 5 : 8;
    const target = Math.max(5, Math.round((w * h) / 80));
    for (let a = 0; a < target * 40 && rooms.length < target; a++) {
      const rw = rng.int(4, maxW), rh = rng.int(4, maxH);
      const rx = rng.int(2, w - rw - 2), ry = rng.int(2, h - rh - 2);
      const ok = rooms.every((r) => rx > r.x + r.w + 1 || rx + rw + 1 < r.x || ry > r.y + r.h + 1 || ry + rh + 1 < r.y);
      if (!ok) continue;
      rooms.push({ id: rooms.length, x: rx, y: ry, w: rw, h: rh, cx: rx + (rw >> 1), cy: ry + (rh >> 1) });
    }
    const roomIdx = new Int16Array(w * h).fill(-1);
    for (const r of rooms) {
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) { tset(m, x, y, T.FLOOR); roomIdx[y * w + x] = r.id; }
    }
    // connect with MST + a few loops
    const links = [];
    const linked = new Set();
    const dist = (a, b) => Math.abs(a.cx - b.cx) + Math.abs(a.cy - b.cy);
    const inTree = [rooms[0]];
    const rest = rooms.slice(1);
    while (rest.length) {
      let best = null;
      for (const a of inTree) for (const b of rest) { const d = dist(a, b); if (!best || d < best.d) best = { a, b, d }; }
      links.push([best.a, best.b]);
      linked.add(best.a.id + '-' + best.b.id); linked.add(best.b.id + '-' + best.a.id);
      inTree.push(best.b);
      rest.splice(rest.indexOf(best.b), 1);
    }
    const extra = Math.floor(rooms.length / 4);
    for (let i = 0; i < extra; i++) {
      const a = rng.pick(rooms);
      const near = rooms.filter((b) => b !== a && !linked.has(a.id + '-' + b.id)).sort((p, q) => dist(a, p) - dist(a, q));
      if (!near.length) continue;
      const b = near[Math.min(near.length - 1, rng.int(0, 2))];
      links.push([a, b]); linked.add(a.id + '-' + b.id); linked.add(b.id + '-' + a.id);
    }
    const paths = [];
    for (const [a, b] of links) {
      let x = a.cx, y = a.cy;
      const path = [[x, y]];
      const stepX = () => { while (x !== b.cx) { x += Math.sign(b.cx - x); path.push([x, y]); } };
      const stepY = () => { while (y !== b.cy) { y += Math.sign(b.cy - y); path.push([x, y]); } };
      if (rng.chance(0.5)) { stepX(); stepY(); } else { stepY(); stepX(); }
      for (const [px, py] of path) if (tget(m, px, py) === T.ROCK) tset(m, px, py, T.FLOOR);
      paths.push(path);
    }
    // doors
    const doorKeys = new Set();
    const cand = [];
    for (const path of paths) {
      for (let i = 1; i < path.length; i++) {
        const p = path[i - 1], c = path[i];
        const rp = roomIdx[p[1] * w + p[0]], rc = roomIdx[c[1] * w + c[0]];
        if (rp < 0 && rc >= 0) cand.push({ x: p[0], y: p[1], dx: c[0] - p[0], dy: c[1] - p[1] });
        else if (rp >= 0 && rc < 0) cand.push({ x: c[0], y: c[1], dx: p[0] - c[0], dy: p[1] - c[1] });
      }
    }
    for (const d of cand) {
      const k = d.x + ',' + d.y + ',' + d.dx + ',' + d.dy;
      if (doorKeys.has(k)) continue;
      doorKeys.add(k);
      if (tget(m, d.x + d.dy, d.y + d.dx) !== T.ROCK || tget(m, d.x - d.dy, d.y - d.dx) !== T.ROCK) continue;
      const r = rng.next();
      d.kind = r < 0.08 ? 'locked' : r < 0.75 ? 'door' : 'arch';
      m.doors.push(d);
    }
    // reserved cells around doors
    const occ = new Set();
    const reserved = new Set();
    for (const d of m.doors) {
      reserved.add(d.y * w + d.x);
      for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) reserved.add((d.y + d.dy + yy) * w + (d.x + d.dx + xx));
    }
    const free = (x, y) => !occ.has(y * w + x) && !reserved.has(y * w + x) && tget(m, x, y) === T.FLOOR;
    // stairs
    const cands = [];
    for (const r of rooms) {
      for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) {
          for (const [dx, dy] of DIRS) {
            if (tget(m, x - dx, y - dy) !== T.ROCK) continue;
            const x2 = x + dx, y2 = y + dy;
            if (roomIdx[y2 * w + x2] !== r.id && roomIdx[y2 * w + x2] < 0) continue;
            if (![[x, y], [x2, y2]].every(([cx, cy]) => free(cx, cy) && free(cx + dy, cy + dx) && free(cx - dy, cy - dx))) continue;
            cands.push({ x, y, dx, dy, room: r.id });
          }
        }
      }
    }
    let stairInfo = '';
    if (cands.length > 1) {
      const A = rng.pick(cands);
      let B = null, bd = -1;
      for (const c of cands) { const d = Math.abs(c.x - A.x) + Math.abs(c.y - A.y); if (d > bd) { bd = d; B = c; } }
      for (const [s, kind] of [[A, 'up'], [B, 'down']]) {
        m.objs.push({ t: 'stairs', x: s.x, y: s.y, dx: s.dx, dy: s.dy, kind });
        occ.add(s.y * w + s.x); occ.add((s.y + s.dy) * w + s.x + s.dx);
        occ.add((s.y + 2 * s.dy) * w + s.x + 2 * s.dx);
        occ.add((s.y + s.dy + s.dx) * w + s.x + s.dx + s.dy); occ.add((s.y + s.dy - s.dx) * w + s.x + s.dx - s.dy);
      }
      stairInfo = '2 stairs';
    }
    // pools
    // [water-optional] still consume the same rng draws so later pillars/chests stay put
    for (const r of rooms) {
      if (r.w >= 7 && r.h >= 7 && rng.chance(0.28)) {
        const cx = r.x + r.w / 2 - 0.5, cy = r.y + r.h / 2 - 0.5;
        const rx = ((r.w - 4) / 2) * rng.float(0.75, 1.1), ry = ((r.h - 4) / 2) * rng.float(0.75, 1.1);
        const cells = [];
        let ok = true;
        for (let y = r.y + 2; y <= r.y + r.h - 3; y++) for (let x = r.x + 2; x <= r.x + r.w - 3; x++) {
          const d = Math.pow((x - cx) / (rx + 0.5), 2) + Math.pow((y - cy) / (ry + 0.5), 2) + rng.float(-0.18, 0.18);
          if (d < 1) { if (!free(x, y)) ok = false; cells.push([x, y]); }
        }
        if (ok && cells.length > 2 && m.hasWater) for (const [x, y] of cells) { tset(m, x, y, T.WATER); occ.add(y * w + x); }
      }
    }
    // pillars
    for (const r of rooms) {
      if (r.w >= 6 && r.h >= 6 && rng.chance(0.5)) {
        const pts = [];
        if (r.w >= 9 && rng.chance(0.5)) {
          for (let x = r.x + 1; x <= r.x + r.w - 2; x += 2) { pts.push([x, r.y + 1]); pts.push([x, r.y + r.h - 2]); }
        } else {
          pts.push([r.x + 1, r.y + 1], [r.x + r.w - 2, r.y + 1], [r.x + 1, r.y + r.h - 2], [r.x + r.w - 2, r.y + r.h - 2]);
        }
        for (const [x, y] of pts) if (free(x, y)) { m.objs.push({ t: 'pillar', x, y }); occ.add(y * w + x); }
      }
    }
    // chests
    let chests = 0;
    for (const r of rooms) {
      if (!rng.chance(0.45)) continue;
      const edge = [];
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
        if ((x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1) && free(x, y)) {
          let rot = x === r.x ? 0 : x === r.x + r.w - 1 ? 2 : y === r.y ? 1 : 3;
          edge.push([x, y, rot]);
        }
      }
      if (!edge.length) continue;
      const [x, y, rot] = rng.pick(edge);
      m.objs.push({ t: 'chest', x, y, rot }); occ.add(y * w + x); chests++;
    }
    m.stats = `${rooms.length} rooms · ${m.doors.filter((d) => d.kind !== 'arch').length} doors · ${chests} chests` + (stairInfo ? ' · ' + stairInfo : '');
  }

  /* --------------------------------------------------------------------- cave */
  function genCave(m, rng) {
    const { w, h } = m;
    const idx = (x, y) => y * w + x;
    let wall;
    for (let attempt = 0; attempt < 12; attempt++) {
      wall = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) wall[idx(x, y)] = x === 0 || y === 0 || x === w - 1 || y === h - 1 || rng.next() < 0.46 ? 1 : 0;
      for (let it = 0; it < 5; it++) {
        const nw = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          let n = 0;
          for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) {
            const X = x + xx, Y = y + yy;
            n += X < 0 || Y < 0 || X >= w || Y >= h ? 1 : wall[idx(X, Y)];
          }
          nw[idx(x, y)] = n >= 5 ? 1 : 0;
        }
        wall = nw;
      }
      // largest region
      const seen = new Int32Array(w * h).fill(-1);
      let best = -1, bestN = 0, rid = 0;
      for (let s = 0; s < w * h; s++) {
        if (wall[s] || seen[s] >= 0) continue;
        const stack = [s]; seen[s] = rid; let n = 0;
        while (stack.length) {
          const c = stack.pop(); n++;
          const cx = c % w, cy = (c / w) | 0;
          for (const [dx, dy] of DIRS) {
            const X = cx + dx, Y = cy + dy;
            if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
            const q = idx(X, Y);
            if (!wall[q] && seen[q] < 0) { seen[q] = rid; stack.push(q); }
          }
        }
        if (n > bestN) { bestN = n; best = rid; }
        rid++;
      }
      for (let s = 0; s < w * h; s++) wall[s] = seen[s] === best ? 0 : 1;
      if (bestN / (w * h) > 0.36) break;
    }
    for (let s = 0; s < w * h; s++) m.tiles[s] = wall[s] ? T.ROCK : T.FLOOR;
    const floors = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (m.tiles[idx(x, y)] === T.FLOOR) floors.push([x, y]);
    const occ = new Set();
    const open = (x, y, r) => {
      for (let yy = -r; yy <= r; yy++) for (let xx = -r; xx <= r; xx++) if (tget(m, x + xx, y + yy) !== T.FLOOR) return false;
      return true;
    };
    const free = (x, y) => tget(m, x, y) === T.FLOOR && !occ.has(idx(x, y));
    // stairs
    const mk = (strict) => {
      const out = [];
      for (const [x, y] of floors) for (const [dx, dy] of DIRS) {
        if (tget(m, x - dx, y - dy) !== T.ROCK) continue;
        if (!free(x, y) || !free(x + dx, y + dy)) continue;
        if (strict && !(free(x + dy, y + dx) && free(x - dy, y - dx) && free(x + dx + dy, y + dy + dx) && free(x + dx - dy, y + dy - dx))) continue;
        out.push({ x, y, dx, dy });
      }
      return out;
    };
    let cands = mk(true);
    if (cands.length < 2) cands = mk(false);
    let stairInfo = '';
    if (cands.length > 1) {
      const A = rng.pick(cands);
      let B = null, bd = -1;
      for (const c of cands) { const d = Math.abs(c.x - A.x) + Math.abs(c.y - A.y); if (d > bd) { bd = d; B = c; } }
      for (const [s, kind] of [[A, 'up'], [B, 'down']]) {
        m.objs.push({ t: 'stairs', x: s.x, y: s.y, dx: s.dx, dy: s.dy, kind });
        occ.add(idx(s.x, s.y)); occ.add(idx(s.x + s.dx, s.y + s.dy)); occ.add(idx(s.x + 2 * s.dx, s.y + 2 * s.dy));
      }
      stairInfo = ' · 2 stairs';
    }
    // pools
    // [water-optional] always run the same rng draws; only paint water when hasWater
    const nPools = { small: 1, medium: 2, large: 4 }[m.size];
    const openCells = floors.filter(([x, y]) => open(x, y, 2) && !occ.has(idx(x, y)));
    let pools = 0;
    for (let i = 0; i < nPools && openCells.length; i++) {
      const [cx, cy] = rng.pick(openCells);
      const r = rng.float(1.6, 3.2);
      for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
        if (!free(x, y) || tget(m, x, y) !== T.FLOOR) continue;
        const d = Math.hypot(x - cx, y - cy) + rng.float(-0.5, 0.5);
        if (d < r && m.hasWater) { tset(m, x, y, T.WATER); occ.add(idx(x, y)); }
      }
      if (m.hasWater) pools++;
    }
    // stalagmites
    const stals = [];
    for (const [x, y] of floors) {
      if (m.tiles[idx(x, y)] !== T.FLOOR || occ.has(idx(x, y)) || !open(x, y, 1) || !rng.chance(0.03)) continue;
      if (stals.some(([a, b]) => Math.hypot(a - x, b - y) < 3.2)) continue;
      stals.push([x, y]); m.objs.push({ t: 'stal', x, y }); occ.add(idx(x, y));
    }
    // chests in nooks
    const nooks = floors.filter(([x, y]) => {
      if (!free(x, y)) return false;
      let n = 0;
      for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) if ((xx || yy) && tget(m, x + xx, y + yy) === T.ROCK) n++;
      return n >= 4;
    });
    rng.shuffle(nooks);
    const nCh = Math.min(nooks.length, { small: 2, medium: 3, large: 5 }[m.size]);
    for (let i = 0; i < nCh; i++) { const [x, y] = nooks[i]; m.objs.push({ t: 'chest', x, y, rot: rng.int(0, 3) }); occ.add(idx(x, y)); }
    m.stats = `${Math.round((bestN(m) / (w * h)) * 100)}% open · ${pools} pools · ${nCh} chests` + stairInfo;
  }
  function bestN(m) { let n = 0; for (let i = 0; i < m.tiles.length; i++) if (m.tiles[i] !== T.ROCK) n++; return n; }

  /* ------------------------------------------------------------------- forest */
  function blob(m, rng, cx, cy, rx, ry, fn) {
    for (let y = Math.floor(cy - ry - 2); y <= cy + ry + 2; y++) for (let x = Math.floor(cx - rx - 2); x <= cx + rx + 2; x++) {
      const d = Math.pow((x - cx) / rx, 2) + Math.pow((y - cy) / ry, 2) + rng.float(-0.25, 0.25);
      if (d < 1) fn(x, y);
    }
  }
  function genForest(m, rng) {
    const { w, h } = m;
    const noise = DM.makeNoise(rng);
    const sc = Math.max(0.8, w / 48);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let n = noise(x * 0.14 / sc * 1.2, y * 0.14 / sc * 1.2) * 0.65 + noise(x * 0.33 + 40, y * 0.33 + 17) * 0.35;
      const e = Math.min(x, y, w - 1 - x, h - 1 - y);
      n += e < 2 ? 0.18 - e * 0.08 : 0;
      m.tiles[y * w + x] = n > 0.57 ? T.TREE : T.GRASS;
    }
    // path
    const carve = (x, y) => { tset(m, x, y, T.PATH); };
    const pathCells = [];
    const y0 = rng.int(Math.floor(h * 0.3), Math.floor(h * 0.7));
    const amp = h * 0.16, f = rng.float(0.09, 0.17), ph = rng.float(0, 6.28);
    let prev = null;
    for (let x = 0; x < w; x++) {
      const yc = Math.max(2, Math.min(h - 4, Math.round(y0 + Math.sin(x * f + ph) * amp)));
      if (prev !== null && Math.abs(yc - prev) > 1) for (let yy = Math.min(yc, prev); yy <= Math.max(yc, prev); yy++) { carve(x, yy); carve(x, yy + 1); pathCells.push([x, yy], [x, yy + 1]); }
      carve(x, yc); carve(x, yc + 1); pathCells.push([x, yc], [x, yc + 1]);
      prev = yc;
    }
    if (m.size !== 'small') {
      const bx = rng.int(Math.floor(w * 0.25), Math.floor(w * 0.75));
      const up = rng.chance(0.5);
      const f2 = rng.float(0.2, 0.4), p2 = rng.float(0, 6.28);
      const start = pathCells.find(([px]) => px === bx);
      let yy = start ? start[1] : y0;
      while (yy > 0 && yy < h - 1) {
        yy += up ? -1 : 1;
        const xc = Math.max(1, Math.min(w - 3, bx + Math.round(Math.sin(yy * f2 + p2) * 2.2)));
        carve(xc, yy); carve(xc + 1, yy); pathCells.push([xc, yy], [xc + 1, yy]);
      }
    }
    // clear trees near path
    for (const [px, py] of pathCells) for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) if (tget(m, px + xx, py + yy) === T.TREE) tset(m, px + xx, py + yy, T.GRASS);
    // clearings
    const clearings = [];
    const nCl = { small: 2, medium: 3, large: 5 }[m.size];
    for (let i = 0; i < nCl; i++) {
      const [px, py] = rng.pick(pathCells);
      const cx = px + rng.float(-4, 4), cy = Math.max(3, Math.min(h - 4, py + rng.float(-5, 5)));
      const rx = rng.float(3, 5.5) * sc, ry = rng.float(2.5, 4) * Math.min(sc, 1.4);
      blob(m, rng, cx, cy, rx, ry, (x, y) => { if (tget(m, x, y) === T.TREE) tset(m, x, y, T.GRASS); });
      clearings.push({ cx, cy });
    }
    // ponds
    // [water-optional] always run blob() so the rng stays in sync; only paint water / clear trees when hasWater
    const nPond = { small: 1, medium: 2, large: 3 }[m.size];
    let ponds = 0;
    for (let a = 0; a < 60 && ponds < nPond; a++) {
      const r = rng.float(2.2, 3.8) * Math.min(sc, 1.4);
      const cx = rng.float(6, w - 6), cy = rng.float(5, h - 5);
      if (pathCells.some(([px, py]) => Math.hypot(px - cx, py - cy) < r + 2.5)) continue;
      blob(m, rng, cx, cy, r * 1.2, r * 0.9, (x, y) => { if (m.hasWater) tset(m, x, y, T.WATER); });
      if (m.hasWater) {
        for (let yy = -r - 2; yy <= r + 2; yy++) for (let xx = -r * 1.2 - 2; xx <= r * 1.2 + 2; xx++) {
          const X = Math.round(cx + xx), Y = Math.round(cy + yy);
          if (tget(m, X, Y) === T.TREE && Math.hypot((X - cx) / 1.4, Y - cy) < r + 1) tset(m, X, Y, T.GRASS);
        }
        ponds++;
      } else {
        ponds++; // keep the loop count (and later rng) identical; stats use 0 when !hasWater
      }
    }
    // objects
    const occ = new Set();
    const idx = (x, y) => y * w + x;
    const isG = (x, y) => tget(m, x, y) === T.GRASS && !occ.has(idx(x, y));
    if (clearings.length) {
      const c = clearings[0];
      const cx = Math.round(c.cx), cy = Math.round(c.cy);
      if (isG(cx, cy)) {
        m.objs.push({ t: 'campfire', x: cx, y: cy }); occ.add(idx(cx, cy));
        [[-1.4, 0.3, 0.2], [1.3, -0.4, 1.7], [0.1, 1.5, 0.1]].forEach(([ox, oy, a]) => m.objs.push({ t: 'log', fx: cx + 0.5 + ox, fy: cy + 0.5 + oy, a }));
      }
    }
    const nRocks = { small: 4, medium: 8, large: 14 }[m.size];
    for (let i = 0; i < nRocks; i++) {
      const x = rng.int(1, w - 2), y = rng.int(1, h - 2);
      if (!isG(x, y)) continue;
      m.objs.push({ t: 'boulder', x, y, s: rng.float(0.8, 1.5), seed: rng.int(0, 99999) }); occ.add(idx(x, y));
    }
    const nBush = { small: 8, medium: 18, large: 32 }[m.size];
    for (let i = 0; i < nBush; i++) {
      const x = rng.int(1, w - 2), y = rng.int(1, h - 2);
      if (!isG(x, y)) continue;
      m.objs.push({ t: 'bush', x, y, seed: rng.int(0, 99999) }); occ.add(idx(x, y));
    }
    const nooks = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      if (!isG(x, y)) continue;
      let n = 0;
      for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) if ((xx || yy) && tget(m, x + xx, y + yy) === T.TREE) n++;
      if (n >= 3) nooks.push([x, y]);
    }
    rng.shuffle(nooks);
    const nCh = Math.min(nooks.length, { small: 1, medium: 2, large: 4 }[m.size]);
    for (let i = 0; i < nCh; i++) { const [x, y] = nooks[i]; m.objs.push({ t: 'chest', x, y, rot: rng.int(0, 3) }); occ.add(idx(x, y)); }
    let trees = 0; for (let i = 0; i < m.tiles.length; i++) if (m.tiles[i] === T.TREE) trees++;
    m.stats = `${trees} trees · ${m.hasWater ? ponds : 0} ponds · ${clearings.length} clearings · ${nCh} chests`; // [water-optional]
  }

  /* --------------------------------------------------------------------- town */
  /* Organic town (reworked): winding noise-guided streets that branch from a central market square (with a few
     loops and dead-end alleys), a stream with bridges where streets cross it, varied building footprints
     (rectangles of different sizes + L-shapes, staggered setbacks), building density falling off from the centre
     into fields, gardens, fences/hedges and trees at the edge. Deterministic from the map rng. */
  function genTown(m, rng) {
    const { w, h } = m;
    const N = w * h;
    const idx = (x, y) => y * w + x;
    const inb = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
    const noiseA = DM.makeNoise(rng);
    const noiseB = DM.makeNoise(rng);
    const D4 = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const SZ = m.size;
    const street = new Uint8Array(N);   // street or plaza cobble
    const plazaM = new Uint8Array(N);
    const water = new Uint8Array(N);
    const bridge = new Uint8Array(N);
    const bld = new Int16Array(N).fill(-1); // building index per cell
    const pathM = new Uint8Array(N);    // door paths / alleys (PATH tiles)
    const gardenM = new Uint8Array(N);
    const fieldM = new Uint8Array(N);
    const fenceM = new Uint8Array(N);

    // ---------------------------------------------------------------- 1. central square
    const pcx = w / 2 + rng.float(-1.2, 1.2) * (w / 48), pcy = h / 2 + rng.float(-0.8, 0.8) * (w / 48);
    const prx = SZ === 'small' ? 2.7 : SZ === 'medium' ? 3.4 : 4.3, pry = prx * 0.8;
    const pph = rng.float(0, 6.28);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = (x + 0.5 - pcx) / prx, dy = (y + 0.5 - pcy) / pry;
      const a = Math.atan2(dy, dx);
      const wob = 1 + 0.12 * Math.sin(3 * a + pph) + (noiseA(x * 0.3, y * 0.3) - 0.5) * 0.25;
      if (Math.hypot(dx, dy) <= wob) { plazaM[idx(x, y)] = 1; street[idx(x, y)] = 1; }
    }
    let bx0 = w, by0 = h, bx1 = 0, by1 = 0;
    for (let i = 0; i < N; i++) if (plazaM[i]) { const x = i % w, y = (i / w) | 0; bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
    const plaza = { x: bx0, y: by0, w: bx1 - bx0 + 1, h: by1 - by0 + 1, cx: pcx, cy: pcy };

    // ---------------------------------------------------------------- 3. streets: noise-guided least-cost walks
    const segs = []; // {kind, width, center:[[x,y]..]}
    const field = (x, y) => noiseA(x * 0.085 + 7.1, y * 0.085 + 3.3);
    function route(sx, sy, isGoal, opt) {
      // Dijkstra on 4-connected grid; returns centreline from start to goal (inclusive) or null
      const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), pdir = new Int8Array(N).fill(-1);
      const done = new Uint8Array(N);
      const s0 = idx(sx, sy);
      dist[s0] = 0;
      const heap = [[0, s0]];
      const push = (d, i) => { heap.push([d, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
      const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let l = 2 * k + 1, r = l + 1, s = k; if (l < heap.length && heap[l][0] < heap[s][0]) s = l; if (r < heap.length && heap[r][0] < heap[s][0]) s = r; if (s === k) break; [heap[s], heap[k]] = [heap[k], heap[s]]; k = s; } } return top; };
      let goal = -1;
      while (heap.length) {
        const [d, i] = pop();
        if (done[i]) continue;
        done[i] = 1;
        const x = i % w, y = (i / w) | 0;
        if (i !== s0 && isGoal(x, y, i)) { goal = i; break; }
        for (let dd = 0; dd < 4; dd++) {
          const nx = x + D4[dd][0], ny = y + D4[dd][1];
          if (!inb(nx, ny)) continue;
          const j = idx(nx, ny);
          if (done[j]) continue;
          if (opt.avoid && opt.avoid(nx, ny, j)) continue;
          let c = 1 + field(nx, ny) * (opt.wind || 3.2);
          if (pdir[i] >= 0 && pdir[i] !== dd) c += opt.turn === undefined ? 1.1 : opt.turn; // straight-run bias
          if (water[j]) c += opt.waterCost === undefined ? 2.5 : opt.waterCost;
          if (opt.extra) c += opt.extra(nx, ny, j);
          const nd = d + c;
          if (nd < dist[j]) { dist[j] = nd; prev[j] = i; pdir[j] = dd; push(nd, j); }
        }
      }
      if (goal < 0) return null;
      const out = [];
      for (let i = goal; i >= 0; i = prev[i]) { out.push([i % w, (i / w) | 0]); if (i === s0) break; }
      return out.reverse();
    }
    // stamp a centreline with a width; returns stamped cells
    function stampStreet(center, width) {
      // Widen the centreline to `width` (2) by adding the cell on one consistent side. The side is chosen once per
      // segment (seeded), and corners are filled so bends stay fully connected and never wider than 2-3 tiles.
      const cells = [];
      const put = (cx, cy) => { if (inb(cx, cy)) { street[idx(cx, cy)] = 1; cells.push([cx, cy]); } };
      const sideSign = rng.chance(0.5) ? 1 : -1;
      // remove consecutive duplicates
      const cl = center.filter(([x, y], k) => k === 0 || x !== center[k - 1][0] || y !== center[k - 1][1]);
      for (let k = 0; k < cl.length; k++) {
        const [x, y] = cl[k];
        put(x, y);
        if (width < 2) continue;
        const p = cl[Math.max(0, k - 1)], n = cl[Math.min(cl.length - 1, k + 1)];
        const horiz = Math.abs(n[0] - p[0]) >= Math.abs(n[1] - p[1]);
        if (horiz) put(x, y + sideSign); else put(x + sideSign, y);
        // corner: direction changes between incoming and outgoing step
        if (k > 0 && k < cl.length - 1) {
          const inH = p[1] === y, outH = n[1] === y;
          if (inH !== outH) {
            put(x + sideSign, y + sideSign);
          }
        }
      }
      return cells;
    }
    const streetCellsList = () => { const o = []; for (let i = 0; i < N; i++) if (street[i]) o.push([i % w, (i / w) | 0]); return o; };
    // distance (chamfer) from streets
    function distFrom(mask) {
      const d = new Float32Array(N).fill(1e6);
      for (let i = 0; i < N; i++) if (mask[i]) d[i] = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = idx(x, y); let v = d[i];
        if (x > 0) v = Math.min(v, d[i - 1] + 1); if (y > 0) v = Math.min(v, d[i - w] + 1);
        if (x > 0 && y > 0) v = Math.min(v, d[i - w - 1] + 1.41); if (x < w - 1 && y > 0) v = Math.min(v, d[i - w + 1] + 1.41);
        d[i] = v;
      }
      for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
        const i = idx(x, y); let v = d[i];
        if (x < w - 1) v = Math.min(v, d[i + 1] + 1); if (y < h - 1) v = Math.min(v, d[i + w] + 1);
        if (x < w - 1 && y < h - 1) v = Math.min(v, d[i + w + 1] + 1.41); if (x > 0 && y < h - 1) v = Math.min(v, d[i + w - 1] + 1.41);
        d[i] = v;
      }
      return d;
    }
    // main roads: from the plaza rim to 3 or 4 map edges
    const edgeList = rng.shuffle([0, 1, 2, 3]);
    const nMain = SZ === 'small' ? 3 : rng.chance(0.5) ? 4 : 3;
    const mainEdges = edgeList.slice(0, nMain);
    const onEdge = (e) => (x, y) => (e === 0 ? x === w - 1 : e === 1 ? y === h - 1 : e === 2 ? x === 0 : y === 0);
    const plazaRimStart = (e) => {
      // plaza cell furthest toward edge e
      let best = null, bv = -1e9;
      for (let i = 0; i < N; i++) if (plazaM[i]) {
        const x = i % w, y = (i / w) | 0;
        const v = e === 0 ? x : e === 1 ? y : e === 2 ? -x : -y;
        if (v > bv) { bv = v; best = [x, y]; }
      }
      return best;
    };
    // Meandering walk along a main axis: advance toward the target edge one tile at a time; the lateral
    // position follows a sine + noise guide and shifts by at most one tile per step (grid-connected bends).
    function meander(sx, sy, axis, dir, stop, opt) {
      // axis 'h': moves in x by dir; axis 'v': moves in y by dir. stop(x,y,steps) ends the walk.
      const path = [[sx, sy]];
      let x = sx, y = sy, steps = 0;
      const lat0 = axis === 'h' ? sy : sx;
      const amp = opt.amp, fq = opt.fq, ph = opt.ph, total = opt.total || 20;
      const o = rng.float(0, 50);
      let lat = lat0;
      const latMax = (axis === 'h' ? h : w) - 3;
      while (steps < 400) {
        if (steps > 0 && stop(x, y, steps)) break;
        const na = (axis === 'h' ? x : y) + dir;
        if (axis === 'h' ? (na < 0 || na >= w) : (na < 0 || na >= h)) break;
        steps++;
        const t = Math.min(1, steps / total);
        const guide = lat0 + Math.sin(t * Math.PI * fq + ph) * amp + (noiseB(steps * 0.16 + o, o * 0.37) - 0.5) * (opt.jitter || 1.2);
        const want = Math.max(2, Math.min(latMax, Math.round(guide)));
        // decide whether to sidestep laterally before/while advancing
        let moved = false;
        if (want !== lat && (Math.abs(want - lat) >= 1) && rng.chance(opt.latP === undefined ? 0.85 : opt.latP)) {
          const nl = lat + Math.sign(want - lat);
          const nx = axis === 'h' ? x : nl, ny = axis === 'h' ? nl : y;
          if (opt.block && opt.block(nx, ny)) { /* skip lateral */ }
          else { lat = nl; x = nx; y = ny; path.push([x, y]); moved = true; }
        }
        if (!moved || rng.chance(0.8)) {
          const nx = axis === 'h' ? na : x, ny = axis === 'h' ? y : na;
          if (opt.block && opt.block(nx, ny)) break;
          x = nx; y = ny; path.push([x, y]);
        }
        if (stop(x, y, steps)) break;
      }
      return path;
    }
    for (const e of mainEdges) {
      const [sx, sy] = plazaRimStart(e);
      const horiz = e === 0 || e === 2;
      const dir = (e === 0 || e === 1) ? 1 : -1;
      const span = horiz ? Math.abs((e === 0 ? w - 1 : 0) - sx) : Math.abs((e === 1 ? h - 1 : 0) - sy);
      const amp = rng.float(1.8, 3.2) * (SZ === 'small' ? 0.75 : 1);
      const fq = rng.float(1.0, 2.0) * (span > 25 ? 1.5 : 1);
      const ph = rng.chance(0.5) ? rng.float(0.3, 1.2) : rng.float(Math.PI + 0.3, Math.PI + 1.2);
      const c = meander(sx, sy, horiz ? 'h' : 'v', dir, onEdge(e), { amp, fq, ph, total: span, jitter: 1.0 });
      const rw = SZ === 'small' ? 1 : 2; // [town-organic] small maps: 1-wide main roads so the centre doesn't become a cobble blob
      segs.push({ kind: 'road', width: rw, center: c, cells: stampStreet(c, rw) });
    }
    // secondary streets branching from existing streets, ending at another street (loop) or as a dead end
    const nSec = { small: 1, medium: 3, large: 6 }[SZ];
    const nLoop = { small: 1, medium: 2, large: 3 }[SZ];
    let loops = 0;
    for (let b = 0; b < nSec; b++) {
      const dS = distFrom(street);
      // candidate start points: street cells not in plaza, with room on one side
      const starts = [];
      for (let i = 0; i < N; i++) {
        if (!street[i] || plazaM[i]) continue;
        const x = i % w, y = (i / w) | 0;
        if (x < 2 || y < 2 || x > w - 3 || y > h - 3) continue;
        starts.push([x, y]);
      }
      if (!starts.length) break;
      let made = false;
      for (let a = 0; a < 25 && !made; a++) {
        const [sx, sy] = rng.pick(starts);
        const wantLoop = loops < nLoop && rng.chance(0.6);
        // choose a heading away from the local street direction: a neighbour that is far from streets after a few steps
        const dirs = rng.shuffle([0, 1, 2, 3]).filter((d) => { const nx = sx + D4[d][0], ny = sy + D4[d][1]; return inb(nx, ny) && !street[idx(nx, ny)]; });
        if (!dirs.length) continue;
        const hd = dirs[0];
        const width = rng.chance(SZ === 'small' ? 0 : 0.6) ? 2 : 1;
        const maxLen = rng.int(SZ === 'small' ? 5 : 7, SZ === 'large' ? 18 : 12);
        let stepsTaken = 0;
        const ownStart = new Set();
        for (let yy = -2; yy <= 2; yy++) for (let xx = -2; xx <= 2; xx++) if (inb(sx + xx, sy + yy)) ownStart.add(idx(sx + xx, sy + yy));
        const isGoal = (x, y, i) => {
          stepsTaken++;
          if (wantLoop && street[i] && !ownStart.has(i) && dS[i] === 0) return true;
          // distance along? use euclid from start
          const dd = Math.abs(x - sx) + Math.abs(y - sy);
          if (!wantLoop && dd >= maxLen) return true;
          if (wantLoop && dd >= maxLen * 1.6) return true;
          if (!wantLoop && (x === 0 || y === 0 || x === w - 1 || y === h - 1) && rng.chance(0.0)) return true;
          return false;
        };
        const c = route(sx, sy, isGoal, {
          wind: 3.0, turn: 1.0,
          extra: (x, y, j) => {
            let e = 0;
            // keep away from other streets unless near the start or when looping (goal handles join)
            if (!ownStart.has(j) && !street[j]) { const ds = dS[j]; if (ds < 4) e += (4 - ds) * 1.6; }
            if (street[j] && !ownStart.has(j) && !wantLoop) e += 6;
            // head outward in the chosen heading
            const [hx, hy] = D4[hd];
            const proj = (x - sx) * hx + (y - sy) * hy;
            if (proj < 0) e += 3;
            return e;
          },
        });
        if (!c || c.length < 4) continue;
        const joined = street[idx(c[c.length - 1][0], c[c.length - 1][1])] && !ownStart.has(idx(c[c.length - 1][0], c[c.length - 1][1]));
        if (wantLoop && joined) loops++;
        segs.push({ kind: joined ? 'loop' : 'street', width, center: c, cells: stampStreet(c, width) });
        made = true;
      }
    }
    // dead-end alleys: short narrow lanes off streets
    const nAlley = { small: 1, medium: 2, large: 4 }[SZ];
    let alleys = 0;
    for (let b = 0; b < nAlley * 4 && alleys < nAlley; b++) {
      const starts = [];
      for (let i = 0; i < N; i++) if (street[i] && !plazaM[i]) starts.push([i % w, (i / w) | 0]);
      const [sx, sy] = rng.pick(starts);
      const dirs = rng.shuffle([0, 1, 2, 3]).filter((d) => { const nx = sx + D4[d][0] * 2, ny = sy + D4[d][1] * 2; return inb(nx, ny) && !street[idx(nx, ny)] && !water[idx(nx, ny)]; });
      if (!dirs.length) continue;
      const [hx, hy] = D4[dirs[0]];
      const len = rng.int(3, 5);
      const run = [];
      let ok = true;
      for (let k = 1; k <= len; k++) {
        const x = sx + hx * k, y = sy + hy * k;
        if (!inb(x, y) || x < 1 || y < 1 || x > w - 2 || y > h - 2 || street[idx(x, y)] || water[idx(x, y)]) { ok = k >= 3; break; }
        run.push([x, y]);
      }
      if (!ok || run.length < 2) continue;
      // don't run beside a parallel street
      let nearPar = false;
      for (const [x, y] of run.slice(1)) for (const [dx, dy] of D4) if (inb(x + dx, y + dy) && street[idx(x + dx, y + dy)] && !(x + dx === sx && y + dy === sy)) nearPar = true;
      if (nearPar) continue;
      for (const [x, y] of run) pathM[idx(x, y)] = 1;
      segs.push({ kind: 'alley', width: 1, center: run, cells: run });
      alleys++;
    }
    // ---------------------------------------------------------------- stream crossing the town (after streets; bridges where streets cross)
    // [water-optional] no stream and no bridges when hasWater is false (forked stream rngs are unused, so the
    // main map rng is unchanged; buildings may occupy the former stream bed, which is the natural fill-in).
    if (m.hasWater) {
    // Try both orientations x both sides and keep the candidate whose water overlaps the fewest street cells
    // (so streets cross the stream rather than running along it). Deterministic: candidates use forked rngs.
    {
      const cands = [];
      for (const vertical of [true, false]) for (const side of [-1, 1]) {
        const r2 = DM.makeRng(`${m.seed}|town-stream|${vertical ? 'v' : 'h'}|${side}`);
        const len = vertical ? h : w, crossLen = vertical ? w : h;
        const centre = vertical ? pcx : pcy;
        const base = centre + side * r2.float(0.3, 0.43) * crossLen;
        const amp = r2.float(1.2, 2.4), f = r2.float(0.09, 0.17), ph = r2.float(0, 6.28), o = r2.float(0, 40);
        let cur = Math.round(base);
        const cells = [];
        for (let i = 0; i < len; i++) {
          const target = base + Math.sin(i * f + ph) * amp + (noiseB(i * 0.11 + o, 2.7) - 0.5) * 1.4;
          if (target > cur + 0.55) cur += 1; else if (target < cur - 0.55) cur -= 1;
          cur = Math.max(0, Math.min(crossLen - 2, cur)); // [town-organic] keep the 2-wide channel on the map so it never breaks
          for (let q = cur; q < cur + 2; q++) {
            const x = vertical ? q : i, y = vertical ? i : q;
            if (inb(x, y) && !plazaM[idx(x, y)]) cells.push([x, y]);
          }
        }
        let overlap = 0;
        for (const [x, y] of cells) if (street[idx(x, y)]) overlap++;
        // prefer a stream that crosses at least one street (a bridge) but doesn't run along streets
        // want a stream that crosses streets (bridges) 1-3 times, not one that runs along a street or misses the town
        let cross = 0; // distinct crossings: count transitions into overlap along the stream
        let inOv = false;
        for (let i = 0; i < len; i++) {
          const hit = cells.some(([x, y]) => (vertical ? y : x) === i && street[idx(x, y)]);
          if (hit && !inOv) cross++;
          inOv = hit;
        }
        let score = r2.next() * 0.5;
        if (cross === 0) score += 6;
        else if (cross > 3) score += (cross - 3) * 2;
        score += Math.max(0, overlap - cross * 3) * 2; // long overlaps = running alongside a street
        // keep away from the very edge: count water cells on the border
        let border = 0; for (const [x, y] of cells) if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border++;
        score += border * 0.15;
        cands.push({ score, cells });
      }
      cands.sort((p, q) => p.score - q.score);
      for (const [x, y] of cands[0].cells) water[idx(x, y)] = 1;
    }

    // bridges where streets cross the stream
    for (let i = 0; i < N; i++) if (street[i] && water[i]) { bridge[i] = 1; water[i] = 0; }
    } // [water-optional]

    // ---------------------------------------------------------------- 4. buildings
    const dStreet = distFrom(street);
    const townR = (x, y) => Math.hypot((x + 0.5 - pcx) / (w * 0.5), (y + 0.5 - pcy) / (h * 0.5));
    const densityAt = (x, y) => {
      const r = townR(x, y);
      const n = (noiseB(x * 0.08 + 20, y * 0.08 + 20) - 0.5) * 0.45;
      return Math.max(0, Math.min(1, 1.3 - r * 1.35 + n));
    };
    const occupiedNear = new Uint8Array(N); // buildings + 1 tile margin
    const footprints = [];
    const freeCell = (x, y) => {
      if (!inb(x, y) || x < 1 || y < 1 || x > w - 2 || y > h - 2) return false;
      const i = idx(x, y);
      return !street[i] && !water[i] && !bridge[i] && bld[i] < 0 && !pathM[i];
    };
    const rectDims = SZ === 'small' ? [[4, 3], [4, 4], [5, 3], [5, 4], [6, 4], [4, 5], [3, 4]]
      : [[4, 3], [4, 4], [5, 4], [6, 4], [5, 5], [6, 5], [7, 4], [7, 5], [5, 6], [4, 6], [8, 5], [6, 6]];
    // frontage candidates: cells at setback 1..2 from a street, with outward direction away from street
    const frontages = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      if (!freeCell(x, y)) continue;
      for (let d = 0; d < 4; d++) {
        const [dx, dy] = D4[d];
        // street lies opposite to d (behind the front cell)
        for (const gap of [1, 2]) {
          let ok = true;
          for (let k = 1; k < gap; k++) if (!freeCell(x - dx * k, y - dy * k)) ok = false;
          const bx = x - dx * gap, by = y - dy * gap;
          if (ok && inb(bx, by) && street[idx(bx, by)]) frontages.push({ x, y, d, gap });
        }
      }
    }
    rng.shuffle(frontages);
    const targetB = { small: 8, medium: 16, large: 34 }[SZ];
    let nL = 0;
    for (const fr of frontages) {
      if (m.buildings.length >= targetB) break;
      const { d } = fr;
      if (!freeCell(fr.x, fr.y)) continue;
      if (!rng.chance(0.25 + 0.75 * densityAt(fr.x, fr.y))) continue;
      const [dx, dy] = D4[d];
      const horizFront = dy !== 0;
      const dims = rng.pick(rectDims);
      const bw = horizFront ? Math.max(dims[0], dims[1]) : Math.min(dims[0], dims[1]);
      const bh = horizFront ? Math.min(dims[0], dims[1]) : Math.max(dims[0], dims[1]);
      const slide = rng.int(-(bw >> 1) + (horizFront ? 0 : 0), (bw >> 1)) * (horizFront ? 1 : 0) + (horizFront ? 0 : rng.int(-(bh >> 1), bh >> 1));
      let x0, y0;
      if (horizFront) { x0 = fr.x - (bw >> 1) + slide; y0 = dy > 0 ? fr.y : fr.y - bh + 1; }
      else { y0 = fr.y - (bh >> 1) + slide; x0 = dx > 0 ? fr.x : fr.x - bw + 1; }
      let cells = [];
      for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) cells.push([x, y]);
      // L-shape: remove a back corner
      let notch = null;
      if (bw >= 4 && bh >= 4 && rng.chance(0.5)) {
        const nw = rng.int(2, Math.max(2, bw - 2)), nh = rng.int(2, Math.max(2, bh - 2));
        const backCorners = [[0, 0], [1, 0], [0, 1], [1, 1]].filter(([cx, cy]) => (dy > 0 ? cy === 1 : dy < 0 ? cy === 0 : dx > 0 ? cx === 1 : cx === 0));
        const [cx, cy] = rng.pick(backCorners);
        const nx0 = cx ? x0 + bw - nw : x0, ny0 = cy ? y0 + bh - nh : y0;
        const cut = cells.filter(([x, y]) => !(x >= nx0 && x < nx0 + nw && y >= ny0 && y < ny0 + nh));
        if (cut.length >= 9) { cells = cut; notch = { x: nx0, y: ny0, w: nw, h: nh }; }
      }
      if (!cells.every(([x, y]) => freeCell(x, y))) continue;
      // 1-tile gap to other buildings
      let close = false;
      for (const [x, y] of cells) { for (const [xx, yy] of D4) { if (inb(x + xx, y + yy) && bld[idx(x + xx, y + yy)] >= 0) { close = true; break; } } if (close) break; }
      if (close) continue;
      // door on the front side: footprint boundary cell facing the street, line to street over free ground
      const set = new Set(cells.map(([x, y]) => idx(x, y)));
      const tryDoor = (ddx, ddy) => {
        const opts = [];
        for (const [x, y] of cells) {
          if (set.has(idx(x + ddx, y + ddy))) continue;
          const line = [];
          for (let k = 1; k <= 4; k++) {
            const tx = x + ddx * k, ty = y + ddy * k;
            if (!inb(tx, ty)) break;
            const i = idx(tx, ty);
            if (street[i]) { opts.push({ x, y, dx: ddx, dy: ddy, k, line }); break; }
            if (!freeCell(tx, ty) || water[i]) break;
            line.push([tx, ty]);
          }
        }
        return opts;
      };
      let doorOpts = tryDoor(dx, dy);
      if (!doorOpts.length) for (let d2 = 0; d2 < 4 && !doorOpts.length; d2++) if (d2 !== d) doorOpts = tryDoor(D4[d2][0], D4[d2][1]);
      if (!doorOpts.length) continue;
      // prefer doors not at the extreme corner of the wall
      const minK = Math.min(...doorOpts.map((o) => o.k));
      const door = rng.pick(doorOpts.filter((o) => o.k === minK));
      const bi = m.buildings.length;
      for (const [x, y] of cells) bld[idx(x, y)] = bi;
      for (const [x, y] of door.line) pathM[idx(x, y)] = 1;
      const dd = { x: door.x, y: door.y, dx: door.dx, dy: door.dy, kind: rng.chance(0.15) ? 'locked' : 'door' };
      let cx0 = w, cy0 = h, cx1 = 0, cy1 = 0;
      for (const [x, y] of cells) { cx0 = Math.min(cx0, x); cy0 = Math.min(cy0, y); cx1 = Math.max(cx1, x); cy1 = Math.max(cy1, y); }
      const b = { x: cx0, y: cy0, w: cx1 - cx0 + 1, h: cy1 - cy0 + 1, door: dd, cells: cells.map(([x, y]) => [x, y]) };
      if (notch) { b.shape = 'L'; b.notch = notch; nL++; } else b.shape = 'rect';
      m.buildings.push(b);
      m.doors.push(dd);
      footprints.push(cells);
    }

    // ---------------------------------------------------------------- 5. gardens beside/behind buildings, fields on outskirts
    let gardens = 0;
    const order = rng.shuffle(m.buildings.map((_, i) => i));
    for (const bi of order) {
      if (!rng.chance(0.5)) continue;
      const b = m.buildings[bi];
      const back = [-b.door.dx, -b.door.dy];
      const sides = rng.shuffle([back, [back[1], back[0]], [-back[1], -back[0]]]);
      let placed = false;
      for (const s of sides) {
        if (placed) break;
        const horiz = s[0] !== 0;
        const gw = horiz ? rng.int(2, 3) : rng.int(3, 5), gh = horiz ? rng.int(3, 5) : rng.int(2, 3);
        const gx = s[0] > 0 ? b.x + b.w : s[0] < 0 ? b.x - gw : b.x + Math.floor((b.w - gw) / 2);
        const gy = s[1] > 0 ? b.y + b.h : s[1] < 0 ? b.y - gh : b.y + Math.floor((b.h - gh) / 2);
        let ok = gx >= 0 && gy >= 0 && gx + gw <= w && gy + gh <= h;
        for (let y = gy; y < gy + gh && ok; y++) for (let x = gx; x < gx + gw; x++) { const i = idx(x, y); if (!freeCell(x, y) || gardenM[i]) { ok = false; break; } }
        if (!ok) continue;
        for (let y = gy; y < gy + gh; y++) for (let x = gx; x < gx + gw; x++) gardenM[idx(x, y)] = 1;
        gardens++; placed = true;
      }
    }
    let fields = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = idx(x, y);
      if (street[i] || water[i] || bld[i] >= 0 || pathM[i] || gardenM[i] || bridge[i]) continue;
      const r = townR(x, y);
      if (r < 0.68) continue;
      const n = noiseB(x * 0.075 + 31, y * 0.075 + 13) * 0.7 + noiseA(x * 0.2 + 3, y * 0.2 + 9) * 0.3;
      if (n > 0.6 - (r - 0.68) * 0.25) { fieldM[i] = 1; fields++; }
    }
    // fences / hedges: along the outer side of gardens and as short field boundaries
    let fences = 0;
    const groundFree = (x, y) => { if (!inb(x, y)) return false; const i = idx(x, y); return !street[i] && !water[i] && !bridge[i] && bld[i] < 0 && !pathM[i] && !gardenM[i] && !fenceM[i]; };
    for (const bi of order) {
      const b = m.buildings[bi];
      // fence around garden patches adjacent to building? simple: fence on garden edge opposite building
    }
    {
      // garden perimeter fences: for each garden cell, if neighbour is plain ground away from buildings, maybe fence
      const nFenceTarget = { small: 2, medium: 4, large: 7 }[SZ];
      const seedsF = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (gardenM[idx(x, y)]) seedsF.push([x, y]);
      rng.shuffle(seedsF);
      for (const [gx, gy] of seedsF) {
        if (fences >= nFenceTarget) break;
        for (let d = 0; d < 4; d++) {
          const [dx, dy] = D4[d];
          const fx = gx + dx, fy = gy + dy;
          if (!groundFree(fx, fy)) continue;
          // run perpendicular to d
          const horiz = dy !== 0;
          const len = rng.int(3, 5);
          const run = [];
          for (let k = 0; k < len; k++) {
            const x = fx + (horiz ? k - (len >> 1) : 0), y = fy + (horiz ? 0 : k - (len >> 1));
            if (!groundFree(x, y)) break;
            run.push([x, y]);
          }
          if (run.length >= 3) { for (const [x, y] of run) fenceM[idx(x, y)] = 1; fences++; break; }
        }
      }
      // field boundary fences on outskirts
      const nFieldF = { small: 1, medium: 2, large: 4 }[SZ];
      let ff = 0;
      const fc = [];
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (fieldM[idx(x, y)] && townR(x, y) > 0.75) fc.push([x, y]);
      rng.shuffle(fc);
      for (const [fx, fy] of fc) {
        if (ff >= nFieldF) break;
        const horiz = rng.chance(w >= h);
        const len = rng.int(4, 7);
        const run = [];
        for (let k = 0; k < len; k++) { const x = fx + (horiz ? k : 0), y = fy + (horiz ? 0 : k); if (!groundFree(x, y)) break; run.push([x, y]); }
        if (run.length >= 3) { for (const [x, y] of run) fenceM[idx(x, y)] = 1; ff++; }
      }
      fences += ff;
    }

    // [town-organic] If no street crosses the stream, run a short lane from the nearest street straight across
    // the stream (bridge on the water cells) so the stream always has at least one bridge.
    // [water-optional] only when a stream was generated
    if (m.hasWater && !bridge.some((b) => b)) {
      const crossable = (i) => !street[i] && bld[i] < 0 && !pathM[i];
      let bestLane = null;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!street[idx(x, y)]) continue;
        for (const [dx, dy] of D4) {
          const lane = []; let k = 1, crossed = 0, ok = false;
          for (; k < Math.max(w, h); k++) {
            const nx = x + dx * k, ny = y + dy * k;
            if (!inb(nx, ny)) { if (crossed) ok = true; break; } // [town-organic] stream on the map edge: the edge is the far bank
            const i = idx(nx, ny);
            if (water[i]) { crossed++; lane.push([nx, ny, true]); continue; }
            if (crossed) { ok = true; break; }            // reached the far bank
            if (!crossable(i)) break;
            lane.push([nx, ny, false]);
          }
          if (ok && crossed >= 1 && crossed <= 3 && (!bestLane || lane.length < bestLane.length)) bestLane = lane;
        }
      }
      if (bestLane) {
        for (const [x, y, isW] of bestLane) {
          const i = idx(x, y);
          if (isW) { bridge[i] = 1; water[i] = 0; } else { street[i] = 1; fenceM[i] = 0; }
        }
        segs.push({ kind: 'lane', width: 1, center: bestLane.map(([x, y]) => [x, y]), cells: bestLane.map(([x, y]) => [x, y]) });
      }
    }

    // ---------------------------------------------------------------- 6. write tiles
    for (let i = 0; i < N; i++) {
      let t = T.GRASS;
      if (fieldM[i]) t = T.FIELD;
      if (gardenM[i]) t = T.GARDEN;
      if (water[i]) t = T.WATER;
      if (pathM[i]) t = water[i] ? T.BRIDGE : T.PATH; // [town-organic] a lane crossing the stream gets a bridge
      if (street[i]) t = T.COBBLE;
      if (bridge[i]) t = T.BRIDGE;
      if (bld[i] >= 0) t = T.WBLD;
      if (fenceM[i]) t = T.FENCE;
      m.tiles[i] = t;
    }

    // ---------------------------------------------------------------- 7. objects: well + market stalls in the square, furniture
    const occObj = new Set();
    const mark = (x, y) => occObj.add(idx(x, y));
    const wellX = Math.round(pcx - 0.5), wellY = Math.round(pcy - 0.5);
    m.objs.push({ t: 'well', x: wellX, y: wellY });
    mark(wellX, wellY);
    let nStalls = 0;
    const plazaList = [];
    for (let i = 0; i < N; i++) if (plazaM[i]) plazaList.push([i % w, (i / w) | 0]);
    const stallSpots = rng.shuffle(plazaList.filter(([x, y]) => {
      const dd = Math.hypot(x + 0.5 - pcx, y + 0.5 - pcy);
      return dd > 1.9 && x + 1 < w && plazaM[idx(x + 1, y)] && !occObj.has(idx(x, y)) && !occObj.has(idx(x + 1, y));
    }));
    const wantStalls = { small: 2, medium: 3, large: 4 }[SZ];
    for (const [x, y] of stallSpots) {
      if (nStalls >= wantStalls) break;
      if (m.objs.some((o) => o.t === 'stall' && Math.abs(o.x - x) < 3 && Math.abs(o.y - y) < 2)) continue;
      if (occObj.has(idx(x, y)) || occObj.has(idx(x + 1, y))) continue;
      m.objs.push({ t: 'stall', x, y, hue: rng.int(0, 3) }); mark(x, y); mark(x + 1, y); nStalls++;
    }
    m.buildings.forEach((b, bi) => {
      const cells = footprints[bi];
      const set = new Set(cells.map(([x, y]) => idx(x, y)));
      const dcell = new Set();
      for (let k = 0; k <= 2; k++) dcell.add(idx(b.door.x - b.door.dx * k, b.door.y - b.door.dy * k));
      const f = (xx, yy) => inb(xx, yy) && set.has(idx(xx, yy)) && !occObj.has(idx(xx, yy)) && !dcell.has(idx(xx, yy));
      if (cells.length >= 24 && rng.chance(0.7)) {
        const inner = cells.filter(([x, y]) => D4.every(([ax, ay]) => set.has(idx(x + ax, y + ay))));
        if (inner.length) { const [tx, ty] = rng.pick(inner); if (f(tx, ty)) { m.objs.push({ t: 'table', x: tx, y: ty, round: rng.chance(0.5) }); mark(tx, ty); } }
      }
      const corners = rng.shuffle(cells.filter(([x, y]) => D4.filter(([ax, ay]) => !set.has(idx(x + ax, y + ay))).length >= 2 || D4.some(([ax, ay]) => !set.has(idx(x + ax, y + ay)) && !set.has(idx(x - ay, y + ax)))));
      const n = rng.int(1, 3);
      for (let i = 0; i < Math.min(n, corners.length); i++) {
        const [px, py] = corners[i];
        if (!f(px, py)) continue;
        const kind = rng.pick(['bed', 'barrel', 'chest', 'bed']);
        if (kind === 'bed') {
          if (f(px + 1, py)) { m.objs.push({ t: 'bed', x: px, y: py, horiz: true }); mark(px, py); mark(px + 1, py); }
          else if (f(px - 1, py)) { m.objs.push({ t: 'bed', x: px - 1, y: py, horiz: true }); mark(px, py); mark(px - 1, py); }
        } else if (kind === 'barrel') { m.objs.push({ t: 'barrel', x: px, y: py }); mark(px, py); }
        else { m.objs.push({ t: 'chest', x: px, y: py, rot: 0 }); mark(px, py); }
      }
    });

    // ---------------------------------------------------------------- 8. trees: scattered, clumped, denser toward edges
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const t = tget(m, xx, yy);
      if (t !== T.GRASS && t !== T.FIELD) continue;
      const edge = xx < 2 || yy < 2 || xx > w - 3 || yy > h - 3;
      let nearBuilt = false;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const tt = tget(m, xx + dx, yy + dy); if (tt === T.COBBLE || tt === T.WBLD || tt === T.PATH || tt === T.BRIDGE || tt === T.GARDEN || tt === T.WATER) nearBuilt = true; }
      const r = townR(xx, yy);
      const clump = noiseA(xx * 0.16 + 50, yy * 0.16 + 50);
      let p = edge ? 0.45 : nearBuilt ? 0.015 : 0.025 + Math.max(0, r - 0.5) * 0.22;
      if (clump > 0.63) p += edge ? 0.2 : 0.14;
      if (t === T.FIELD) p *= 0.2;
      if (rng.chance(p)) tset(m, xx, yy, T.TREE);
    }
    repairConnectivity(m);
    let trees = 0, nBridges = 0;
    for (let i = 0; i < N; i++) { if (m.tiles[i] === T.TREE) trees++; if (m.tiles[i] === T.BRIDGE) nBridges++; }
    const nBush = { small: 6, medium: 14, large: 26 }[SZ];
    for (let i = 0; i < nBush; i++) {
      const bx = rng.int(0, w - 1), by = rng.int(0, h - 1);
      const t = tget(m, bx, by);
      if (t === T.GRASS || t === T.FIELD) m.objs.push({ t: 'bush', x: bx, y: by, seed: rng.int(0, 99999) });
    }
    m.plaza = plaza;
    m.streets = segs.map((s) => ({ kind: s.kind, width: s.width, center: s.center }));
    addTownRenderData(m); // [town-organic] outline polygons, roof data, smoothed street centrelines, edge bushes (forked rng)
    m.stats = `${m.buildings.length} buildings (${nL} L-shaped) · ${segs.length} streets · ${nBridges ? 'stream · ' : ''}${nStalls} stalls · ${gardens} gardens · ${trees} trees`;
  }

  // Remove blocking tiles (trees, fences) that split the walkable area.
  function repairConnectivity(m) {
    const { w, h } = m;
    const N = w * h;
    const blocking = (t) => t === T.ROCK || t === T.TREE || t === T.FENCE;
    for (let iter = 0; iter < 400; iter++) {
      const comp = new Int32Array(N).fill(-1);
      let nc = 0; const sizes = [];
      for (let s = 0; s < N; s++) {
        if (comp[s] >= 0 || blocking(m.tiles[s])) continue;
        const st = [s]; comp[s] = nc; let sz = 0;
        while (st.length) {
          const i = st.pop(); sz++;
          const x = i % w, y = (i / w) | 0;
          for (const [dx, dy] of DIRS) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const j = ny * w + nx;
            if (comp[j] < 0 && !blocking(m.tiles[j])) { comp[j] = nc; st.push(j); }
          }
        }
        sizes.push(sz); nc++;
      }
      if (nc <= 1) return;
      let main = 0; for (let i = 1; i < nc; i++) if (sizes[i] > sizes[main]) main = i;
      let best = -1;
      for (let i = 0; i < N && best < 0; i++) {
        if (m.tiles[i] !== T.TREE && m.tiles[i] !== T.FENCE) continue;
        const x = i % w, y = (i / w) | 0;
        let tm = false, to = false;
        for (const [dx, dy] of DIRS) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const c = comp[ny * w + nx];
          if (c === main) tm = true; else if (c >= 0) to = true;
        }
        if (tm && to) best = i;
      }
      if (best < 0) {
        // pocket only touches blocking cells that don't touch the main area directly (e.g. a 2-tree corner):
        // open a blocking cell orthogonally adjacent to the pocket and continue.
        for (let i = 0; i < N && best < 0; i++) {
          if (m.tiles[i] !== T.TREE && m.tiles[i] !== T.FENCE) continue;
          const x = i % w, y = (i / w) | 0;
          for (const [dx, dy] of DIRS) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const c = comp[ny * w + nx];
            if (c >= 0 && c !== main) { best = i; break; }
          }
        }
        if (best < 0) return;
      }
      m.tiles[best] = T.GRASS;
    }
  }

  /* ------------------------------------------------------------------ [town-organic] town render data
   * Extra, derived data for the painted renderer (T2 v2 §4, questions E-T1..E-T5). It is computed AFTER the town
   * tiles are final, from a forked rng (`${seed}|town-data`), so it never changes tiles, doors or the other map types.
   *
   * m.buildings[i].outline : [[cx,cy],...] closed outline polygon of the footprint in CORNER coordinates
   *                         (cell (x,y) spans x..x+1, y..y+1). Clockwise in screen coords (y down). Axis-aligned;
   *                         rect = 4 corners, L = 6 corners. Collinear points removed. `cells` stays the grid truth.
   * m.buildings[i].roof   : { material:'clay'|'slate'|'thatch', color:'#rrggbb', ridge:'h'|'v',
   *                           ridges:[{x1,y1,x2,y2}] ridge line segments (cell-centre coords), chimney:{x,y} }
   * m.streets[i].points   : [[x+0.5,y+0.5],...] centreline through cell centres (fractional cell coords)
   * m.streets[i].smooth   : same centreline after 2 Chaikin corner-cutting iterations (for curved drawing)
   * m.objs bush with edge:'corner'|'fence-end'|'junction' : extra bushes biased to building corners, fence ends and
   *                         street junctions.
   * Doors: door {x,y,dx,dy,kind}; (x,y) is the footprint cell on the building edge, (dx,dy) points outward; the door
   *        leaf sits on the edge between cell (x,y) and cell (x+dx,y+dy).
   */
  function townOutline(cells) {
    const set = new Set(cells.map(([x, y]) => x + ',' + y));
    const has = (x, y) => set.has(x + ',' + y);
    const next = new Map();
    const add = (x1, y1, x2, y2) => next.set(x1 + ',' + y1, [x2, y2]);
    for (const [x, y] of cells) {
      if (!has(x, y - 1)) add(x, y, x + 1, y);
      if (!has(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!has(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!has(x - 1, y)) add(x, y + 1, x, y);
    }
    const startKey = [...next.keys()].sort()[0];
    const poly = [];
    let k = startKey, guard = 0;
    do {
      const [x, y] = k.split(',').map(Number);
      poly.push([x, y]);
      const n = next.get(k);
      if (!n) break;
      k = n[0] + ',' + n[1];
    } while (k !== startKey && guard++ < 10000);
    // drop collinear points
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[(i + poly.length - 1) % poly.length], c = poly[i], n = poly[(i + 1) % poly.length];
      if ((p[0] === c[0] && c[0] === n[0]) || (p[1] === c[1] && c[1] === n[1])) continue;
      out.push(c);
    }
    return out;
  }
  function chaikin(pts, iter) {
    let p = pts;
    for (let it = 0; it < iter && p.length > 2; it++) {
      const o = [p[0]];
      for (let i = 0; i < p.length - 1; i++) {
        const [x0, y0] = p[i], [x1, y1] = p[i + 1];
        o.push([0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1], [0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1]);
      }
      o.push(p[p.length - 1]);
      p = o;
    }
    return p.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
  }
  const ROOF_COLORS = { clay: ['#9c4a32', '#a8533a', '#8f4330'], slate: ['#4f5a68', '#56616f', '#48525f'], thatch: ['#b99a55', '#c2a45f', '#ad8f4c'] };
  function townRoof(b, rng) {
    const material = rng.pick(['clay', 'slate', 'thatch']);
    const color = rng.pick(ROOF_COLORS[material]);
    const ridge = b.w >= b.h ? 'h' : 'v';
    const ridges = [];
    if (b.shape === 'L' && b.notch) {
      // two ridges, one along each arm, meeting near the inner corner
      const n = b.notch;
      const horizArm = { x0: b.x, x1: b.x + b.w, y0: n.y === b.y ? b.y + n.h : b.y, y1: n.y === b.y ? b.y + b.h : b.y + b.h - n.h };
      const vertArm = { y0: b.y, y1: b.y + b.h, x0: n.x === b.x ? b.x + n.w : b.x, x1: n.x === b.x ? b.x + b.w : b.x + b.w - n.w };
      const hy = (horizArm.y0 + horizArm.y1) / 2, vx = (vertArm.x0 + vertArm.x1) / 2;
      // each arm spans the full bbox in its own direction (the notch is a corner), so run each ridge end to end
      ridges.push({ x1: b.x + 0.5, y1: hy, x2: b.x + b.w - 0.5, y2: hy });
      ridges.push({ x1: vx, y1: b.y + 0.5, x2: vx, y2: b.y + b.h - 0.5 });
    } else if (ridge === 'h') {
      ridges.push({ x1: b.x + 0.5, y1: b.y + b.h / 2, x2: b.x + b.w - 0.5, y2: b.y + b.h / 2 });
    } else {
      ridges.push({ x1: b.x + b.w / 2, y1: b.y + 0.5, x2: b.x + b.w / 2, y2: b.y + b.h - 0.5 });
    }
    // chimney: on the ridge, a third of the way along, offset slightly
    const r0 = ridges[0];
    const t = rng.chance(0.5) ? 0.33 : 0.67;
    const chimney = { x: Math.round((r0.x1 + (r0.x2 - r0.x1) * t) * 100) / 100, y: Math.round((r0.y1 + (r0.y2 - r0.y1) * t) * 100) / 100 };
    return { material, color, ridge, ridges, chimney };
  }
  function addTownRenderData(m) {
    const { w, h } = m;
    const rng = DM.makeRng(`${m.seed}|town-data`);
    for (const b of m.buildings) {
      b.outline = townOutline(b.cells || []);
      b.roof = townRoof(b, rng);
    }
    for (const s of m.streets || []) {
      const cl = s.center.filter(([x, y], k) => k === 0 || x !== s.center[k - 1][0] || y !== s.center[k - 1][1]);
      s.points = cl.map(([x, y]) => [x + 0.5, y + 0.5]);
      s.smooth = chaikin(s.points, 2);
    }
    // bushes at building corners, fence ends, street junctions
    const occ = new Set(m.objs.map((o) => (o.y | 0) * w + (o.x | 0)));
    const T = DM.T;
    const ground = (x, y) => x >= 0 && y >= 0 && x < w && y < h && (m.tiles[y * w + x] === T.GRASS || m.tiles[y * w + x] === T.FIELD) && !occ.has(y * w + x);
    const isB = (x, y) => tget(m, x, y) === T.WBLD;
    const cands = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!ground(x, y)) continue;
      const t = m.tiles[y * w + x];
      // building corner: diagonally touches a building, but neither orthogonal neighbour is building
      let corner = false;
      for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) if (isB(x + dx, y + dy) && !isB(x + dx, y) && !isB(x, y + dy)) corner = true;
      // fence end: orthogonally next to a fence cell that has no fence continuing past it
      let fenceEnd = false;
      for (const [dx, dy] of DIRS) if (tget(m, x + dx, y + dy) === T.FENCE && tget(m, x + 2 * dx, y + 2 * dy) !== T.FENCE) fenceEnd = true;
      // street junction: >= 3 orthogonal street neighbours (cobble)
      let sn = 0; for (const [dx, dy] of DIRS) if (tget(m, x + dx, y + dy) === T.COBBLE) sn++;
      const junction = sn >= 1 && (() => { // a grass cell beside a cobble junction
        for (const [dx, dy] of DIRS) {
          const nx = x + dx, ny = y + dy;
          if (tget(m, nx, ny) !== T.COBBLE) continue;
          let arms = 0; for (const [ex, ey] of DIRS) if (tget(m, nx + ex, ny + ey) === T.COBBLE) arms++;
          if (arms >= 3) return true;
        }
        return false;
      })();
      if (corner) cands.push([x, y, 'corner']);
      else if (fenceEnd) cands.push([x, y, 'fence-end']);
      else if (junction) cands.push([x, y, 'junction']);
    }
    rng.shuffle(cands);
    const want = { small: 5, medium: 10, large: 18 }[m.size];
    let placed = 0;
    for (const [x, y, edge] of cands) {
      if (placed >= want) break;
      if (occ.has(y * w + x)) continue;
      let near = false; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) if (occ.has((y + dy) * w + x + dx)) near = true;
      if (near && rng.chance(0.6)) continue;
      m.objs.push({ t: 'bush', x, y, seed: rng.int(0, 99999), edge });
      occ.add(y * w + x);
      placed++;
    }
  }

  // [water-optional] opts.water: 'auto' (default) | true | false.
  // The auto roll uses a derived rng (seed + ':water') so it never advances the map rng; a seed that rolls
  // hasWater=true is identical to the pre-optional layout.
  DM.generate = function (type, size, seed, opts) {
    seed = DM.normSeed(seed) || DM.randomSeed();
    opts = opts || {};
    let hasWater;
    if (opts.water === true) hasWater = true;
    else if (opts.water === false) hasWater = false;
    else hasWater = DM.makeRng(seed + ':water').chance(0.5);
    const m = newMap(type, size, seed, type === 'dungeon' || type === 'cave' ? T.ROCK : T.GRASS);
    m.hasWater = hasWater;
    const rng = DM.makeRng(`${seed}|${type}|${size}`);
    ({ dungeon: genDungeon, cave: genCave, forest: genForest, town: genTown })[type](m, rng);
    return m;
  };
})(window);
