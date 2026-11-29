/* MapForge – procedural map generators */
(function (g) {
  'use strict';
  const DM = g.DM;
  const T = (DM.T = { ROCK: 0, FLOOR: 1, WATER: 2, TREE: 3, GRASS: 4, PATH: 5, COBBLE: 6, WBLD: 7 });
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
    return t !== -1 && t !== T.ROCK && t !== T.TREE;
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
        if (ok && cells.length > 2) for (const [x, y] of cells) { tset(m, x, y, T.WATER); occ.add(y * w + x); }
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
    const nPools = { small: 1, medium: 2, large: 4 }[m.size];
    const openCells = floors.filter(([x, y]) => open(x, y, 2) && !occ.has(idx(x, y)));
    let pools = 0;
    for (let i = 0; i < nPools && openCells.length; i++) {
      const [cx, cy] = rng.pick(openCells);
      const r = rng.float(1.6, 3.2);
      for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
        if (!free(x, y) || tget(m, x, y) !== T.FLOOR) continue;
        const d = Math.hypot(x - cx, y - cy) + rng.float(-0.5, 0.5);
        if (d < r) { tset(m, x, y, T.WATER); occ.add(idx(x, y)); }
      }
      pools++;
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
    const nPond = { small: 1, medium: 2, large: 3 }[m.size];
    let ponds = 0;
    for (let a = 0; a < 60 && ponds < nPond; a++) {
      const r = rng.float(2.2, 3.8) * Math.min(sc, 1.4);
      const cx = rng.float(6, w - 6), cy = rng.float(5, h - 5);
      if (pathCells.some(([px, py]) => Math.hypot(px - cx, py - cy) < r + 2.5)) continue;
      blob(m, rng, cx, cy, r * 1.2, r * 0.9, (x, y) => tset(m, x, y, T.WATER));
      for (let yy = -r - 2; yy <= r + 2; yy++) for (let xx = -r * 1.2 - 2; xx <= r * 1.2 + 2; xx++) {
        const X = Math.round(cx + xx), Y = Math.round(cy + yy);
        if (tget(m, X, Y) === T.TREE && Math.hypot((X - cx) / 1.4, Y - cy) < r + 1) tset(m, X, Y, T.GRASS);
      }
      ponds++;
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
    m.stats = `${trees} trees · ${ponds} ponds · ${clearings.length} clearings · ${nCh} chests`;
  }

  /* --------------------------------------------------------------------- town */
  function genTown(m, rng) {
    const { w, h } = m;
    const idx = (x, y) => y * w + x;
    const vx = [], hy = [];
    let x = rng.int(5, 8);
    while (x < w - 6) { vx.push(x); x += rng.int(11, 15); }
    let y = rng.int(4, 6);
    while (y < h - 5) { hy.push(y); y += rng.int(9, 12); }
    if (!vx.length) vx.push(w >> 1);
    if (!hy.length) hy.push(h >> 1);
    for (const X of vx) for (let yy = 0; yy < h; yy++) { tset(m, X, yy, T.COBBLE); tset(m, X + 1, yy, T.COBBLE); }
    for (const Y of hy) for (let xx = 0; xx < w; xx++) { tset(m, xx, Y, T.COBBLE); tset(m, xx, Y + 1, T.COBBLE); }
    // plaza
    const nearest = (arr, v) => arr.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
    const cx = nearest(vx, w / 2), cy = nearest(hy, h / 2);
    const ps = w < 40 ? 6 : 8;
    const half = (ps - 2) / 2;
    const plaza = { x: Math.max(0, cx - half), y: Math.max(0, cy - half), w: ps, h: ps };
    for (let yy = plaza.y; yy < plaza.y + ps; yy++) for (let xx = plaza.x; xx < plaza.x + ps; xx++) tset(m, xx, yy, T.COBBLE);
    // blocks
    const intervals = (arr, len) => {
      const out = []; let s = 0;
      for (const v of arr) { out.push([s, v]); s = v + 2; }
      out.push([s, len]);
      return out;
    };
    const xi = intervals(vx, w), yi = intervals(hy, h);
    const leaves = [];
    const split = (r, depth) => {
      const tooW = r.w > 10, tooH = r.h > 9;
      if ((!tooW && !tooH) || depth > 4) { leaves.push(r); return; }
      const vertical = tooW && (!tooH || r.w >= r.h);
      if (vertical) {
        const s = rng.int(4, r.w - 5);
        split({ x: r.x, y: r.y, w: s, h: r.h }, depth + 1);
        split({ x: r.x + s + 1, y: r.y, w: r.w - s - 1, h: r.h }, depth + 1);
      } else {
        const s = rng.int(4, r.h - 5);
        split({ x: r.x, y: r.y, w: r.w, h: s }, depth + 1);
        split({ x: r.x, y: r.y + s + 1, w: r.w, h: r.h - s - 1 }, depth + 1);
      }
    };
    for (const [ax, bx] of xi) for (const [ay, by] of yi) {
      const mx0 = ax === 0 ? 2 : 1, mx1 = bx === w ? 2 : 1, my0 = ay === 0 ? 2 : 1, my1 = by === h ? 2 : 1;
      const r = { x: ax + mx0, y: ay + my0, w: bx - ax - mx0 - mx1, h: by - ay - my0 - my1 };
      if (r.w < 4 || r.h < 4) continue;
      split(r, 0);
    }
    rng.shuffle(leaves);
    const hitsPlaza = (r) => !(r.x > plaza.x + plaza.w || r.x + r.w < plaza.x - 1 || r.y > plaza.y + plaza.h || r.y + r.h < plaza.y - 1);
    for (let lf of leaves) {
      if (hitsPlaza(lf)) {
        const px0 = plaza.x - 1, px1 = plaza.x + plaza.w + 1, py0 = plaza.y - 1, py1 = plaza.y + plaza.h + 1;
        const parts = [
          { x: lf.x, y: lf.y, w: px0 - lf.x - 1, h: lf.h },
          { x: px1 + 1, y: lf.y, w: lf.x + lf.w - px1 - 1, h: lf.h },
          { x: lf.x, y: lf.y, w: lf.w, h: py0 - lf.y - 1 },
          { x: lf.x, y: py1 + 1, w: lf.w, h: lf.y + lf.h - py1 - 1 },
        ].filter((p) => p.w >= 4 && p.h >= 4).sort((a, b) => b.w * b.h - a.w * a.h);
        if (!parts.length) continue;
        lf = parts[0];
      }
      if (lf.w < 4 || lf.h < 4 || rng.chance(0.12)) continue;
      const b = { x: lf.x, y: lf.y, w: lf.w, h: lf.h };
      if (b.w > 5 && rng.chance(0.4)) { const t = rng.int(0, 1); b.w -= t; if (rng.chance(0.5)) b.x += t; }
      if (b.h > 5 && rng.chance(0.4)) { const t = rng.int(0, 1); b.h -= t; if (rng.chance(0.5)) b.y += t; }
      // doors
      const options = [];
      for (const [dx, dy] of DIRS) {
        const along = dx ? b.h : b.w;
        for (let i = 1; i < along - 1; i++) {
          const ix = dx > 0 ? b.x + b.w - 1 : dx < 0 ? b.x : b.x + i;
          const iy = dy > 0 ? b.y + b.h - 1 : dy < 0 ? b.y : b.y + i;
          const ixx = dx ? ix : ix, iyy = dx ? b.y + i : iy;
          let k = 1, found = -1;
          for (; k <= 5; k++) {
            const t = tget(m, ixx + dx * k, iyy + dy * k);
            if (t === T.COBBLE) { found = k; break; }
            if (t === -1 || t === T.WBLD) break;
          }
          if (found > 0) options.push({ x: ixx, y: iyy, dx, dy, k: found });
        }
      }
      if (!options.length) continue;
      const minK = Math.min(...options.map((o) => o.k));
      const d = rng.pick(options.filter((o) => o.k === minK));
      for (let yy = b.y; yy < b.y + b.h; yy++) for (let xx = b.x; xx < b.x + b.w; xx++) tset(m, xx, yy, T.WBLD);
      for (let k = 1; k < d.k; k++) tset(m, d.x + d.dx * k, d.y + d.dy * k, T.PATH);
      d.kind = rng.chance(0.15) ? 'locked' : 'door';
      b.door = d;
      m.buildings.push(b);
      m.doors.push(d);
    }
    // objects
    const occ = new Set();
    const mark = (x, y) => occ.add(idx(x, y));
    m.objs.push({ t: 'fountain', fx: plaza.x + ps / 2, fy: plaza.y + ps / 2, r: 1.7 });
    const stalls = ps === 8 ? [[0, 0], [6, 0], [0, 7], [6, 7]] : [[0, 0], [4, 0], [0, 5], [4, 5]];
    let nStalls = 0;
    for (const [sx, sy] of stalls) if (rng.chance(0.65)) { m.objs.push({ t: 'stall', x: plaza.x + sx, y: plaza.y + sy, hue: rng.int(0, 3) }); nStalls++; }
    // furniture
    let furn = 0;
    for (const b of m.buildings) {
      const dcell = new Set();
      for (let k = 0; k <= 2; k++) dcell.add(idx(b.door.x - b.door.dx * k, b.door.y - b.door.dy * k));
      const f = (xx, yy) => xx >= b.x && yy >= b.y && xx < b.x + b.w && yy < b.y + b.h && !occ.has(idx(xx, yy)) && !dcell.has(idx(xx, yy));
      if (b.w >= 6 && b.h >= 5 && rng.chance(0.7)) {
        const tx = b.x + (b.w >> 1), ty = b.y + (b.h >> 1);
        if (f(tx, ty)) { m.objs.push({ t: 'table', x: tx, y: ty, round: rng.chance(0.5) }); mark(tx, ty); furn++; }
      }
      const corners = rng.shuffle([[b.x, b.y], [b.x + b.w - 1, b.y], [b.x, b.y + b.h - 1], [b.x + b.w - 1, b.y + b.h - 1]]);
      const n = rng.int(1, 3);
      for (let i = 0; i < n; i++) {
        const [px, py] = corners[i];
        if (!f(px, py)) continue;
        const kind = rng.pick(['bed', 'barrel', 'chest', 'bed']);
        if (kind === 'bed') {
          const vert = py === b.y || py === b.y + b.h - 1 ? false : true;
          if (f(px + 1, py)) { m.objs.push({ t: 'bed', x: px, y: py, horiz: true }); mark(px, py); mark(px + 1, py); furn++; }
          else if (f(px - 1, py)) { m.objs.push({ t: 'bed', x: px - 1, y: py, horiz: true }); mark(px, py); mark(px - 1, py); furn++; }
        } else if (kind === 'barrel') { m.objs.push({ t: 'barrel', x: px, y: py }); mark(px, py); furn++; }
        else { m.objs.push({ t: 'chest', x: px, y: py, rot: px === b.x ? 0 : 2 }); mark(px, py); furn++; }
      }
    }
    // trees
    let trees = 0;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      if (tget(m, xx, yy) !== T.GRASS) continue;
      const edge = xx < 2 || yy < 2 || xx > w - 3 || yy > h - 3;
      let near = false;
      for (const [dx, dy] of DIRS) { const t = tget(m, xx + dx, yy + dy); if (t !== T.GRASS && t !== T.TREE && t !== -1) near = true; }
      if (edge ? rng.chance(0.55) : !near && rng.chance(0.07)) { tset(m, xx, yy, T.TREE); trees++; }
    }
    const nBush = { small: 6, medium: 14, large: 26 }[m.size];
    for (let i = 0; i < nBush; i++) {
      const bx = rng.int(0, w - 1), by = rng.int(0, h - 1);
      if (tget(m, bx, by) === T.GRASS) m.objs.push({ t: 'bush', x: bx, y: by, seed: rng.int(0, 99999) });
    }
    m.plaza = plaza;
    m.stats = `${m.buildings.length} buildings · ${vx.length + hy.length} streets · ${nStalls} stalls · ${trees} trees`;
  }

  DM.generate = function (type, size, seed) {
    seed = DM.normSeed(seed) || DM.randomSeed();
    const m = newMap(type, size, seed, type === 'dungeon' || type === 'cave' ? T.ROCK : T.GRASS);
    const rng = DM.makeRng(`${seed}|${type}|${size}`);
    ({ dungeon: genDungeon, cave: genCave, forest: genForest, town: genTown })[type](m, rng);
    return m;
  };
})(window);
