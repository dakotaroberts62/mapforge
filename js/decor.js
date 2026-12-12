/* MapForge – decorations engine: prop catalog, placement rules, seeded auto-scatter, (de)serialize, vector drawing.
 * No DOM access (drawing takes a 2D context), attaches DM.Decor. UI lives in decor-ui.js.
 *
 * Data model
 *   item  = { id:'d7', kind:'barrel', x, y, rot, s }
 *           x,y  top-left cell of the (rotated) footprint; rot 0..3 = 0/90/180/270° clockwise;
 *           s    0..999 shape variant (rubble/rock/bush look), kept so a prop looks the same after save/load.
 *   art convention: rot 0 = the prop's "back" (wall side, bed head, shelf back) faces north.
 *   saved = { v:1, items:[[kind,x,y,rot,s], ...] }   (DM.Decor.encode / decode)
 */
(function (g) {
  'use strict';
  const DM = g.DM;
  const T = DM.T;
  const TAU = Math.PI * 2;
  const VERSION = 1;

  /* ------------------------------------------------------------------ catalog */
  // w,h = footprint at rot 0; layer 'floor' (rugs) sits under everything and may overlap objects; wall = hugs a wall.
  const KINDS = {
    table:     { name: 'Table',     group: 'Furniture', w: 2, h: 1 },
    chair:     { name: 'Chair',     group: 'Furniture', w: 1, h: 1 },
    bed:       { name: 'Bed',       group: 'Furniture', w: 1, h: 2, wall: true },
    bookshelf: { name: 'Bookshelf', group: 'Furniture', w: 2, h: 1, wall: true },
    rug:       { name: 'Rug',       group: 'Furniture', w: 2, h: 2, layer: 'floor' },
    barrel:    { name: 'Barrel',    group: 'Storage',   w: 1, h: 1 },
    crate:     { name: 'Crate',     group: 'Storage',   w: 1, h: 1 },
    torch:     { name: 'Torch',     group: 'Light',     w: 1, h: 1, wall: true },
    brazier:   { name: 'Brazier',   group: 'Light',     w: 1, h: 1 },
    statue:    { name: 'Statue',    group: 'Stone',     w: 1, h: 1 },
    altar:     { name: 'Altar',     group: 'Stone',     w: 2, h: 1, wall: true },
    rubble:    { name: 'Rubble',    group: 'Debris',    w: 1, h: 1 },
    bones:     { name: 'Bones',     group: 'Debris',    w: 1, h: 1 },
    tree:      { name: 'Tree',      group: 'Nature',    w: 1, h: 1 },
    rock:      { name: 'Rock',      group: 'Nature',    w: 1, h: 1 },
    bush:      { name: 'Bush',      group: 'Nature',    w: 1, h: 1 },
    tent:      { name: 'Tent',      group: 'Camp',      w: 2, h: 2 },
    cart:      { name: 'Cart',      group: 'Camp',      w: 2, h: 1 },
    well:      { name: 'Well',      group: 'Camp',      w: 1, h: 1 },
  };
  const ALL = Object.keys(KINDS);
  // palette order per map type: themed props first; the rest of the catalog follows
  const THEMES = {
    dungeon: ['torch', 'brazier', 'barrel', 'crate', 'rubble', 'bones', 'statue', 'altar', 'table', 'chair', 'bookshelf', 'bed', 'rug'],
    cave:    ['rock', 'rubble', 'bones', 'torch', 'brazier', 'crate', 'barrel', 'tent', 'statue', 'altar'],
    forest:  ['tree', 'bush', 'rock', 'tent', 'cart', 'crate', 'barrel', 'brazier', 'rubble', 'statue', 'bones', 'well'],
    town:    ['barrel', 'crate', 'cart', 'well', 'table', 'chair', 'bed', 'bookshelf', 'rug', 'brazier', 'torch', 'statue', 'altar', 'tent', 'tree', 'bush'],
  };
  const themeSet = (type) => (THEMES[type] || ALL).slice();
  const themeOrder = (type) => { const t = themeSet(type); return t.concat(ALL.filter((k) => !t.includes(k))); };

  const footprint = (kind, rot) => { const k = KINDS[kind]; return rot & 1 ? { w: k.h, h: k.w } : { w: k.w, h: k.h }; };
  const layerOf = (kind) => KINDS[kind].layer || 'obj';
  function cells(it) {
    const f = footprint(it.kind, it.rot), out = [];
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) out.push([it.x + x, it.y + y]);
    return out;
  }
  const covers = (it, x, y) => { const f = footprint(it.kind, it.rot); return x >= it.x && y >= it.y && x < it.x + f.w && y < it.y + f.h; };
  function itemAt(items, x, y) { // object layer wins over rugs
    let floor = null;
    for (let i = items.length - 1; i >= 0; i--) { const it = items[i]; if (covers(it, x, y)) { if (layerOf(it.kind) === 'obj') return it; floor = floor || it; } }
    return floor;
  }
  function nextId(items) { let n = 0; for (const it of items) { const m = /^d(\d+)$/.exec(it.id || ''); if (m) n = Math.max(n, +m[1]); } return 'd' + (n + 1); }

  /* ------------------------------------------------------------------ map analysis (cached per map) */
  const FLOORISH = new Set([T.FLOOR, T.GRASS, T.PATH, T.COBBLE, T.WBLD, T.FIELD, T.GARDEN, T.BRIDGE].filter((t) => t !== undefined)); // [town-organic] new town ground tiles
  const RUG_OK_ON = new Set(['chest', 'table', 'bed', 'barrel']);
  const cache = new WeakMap();
  const invalidate = (map) => cache.delete(map); // map tiles/doors edited (js/rooms.js)
  function info(map) {
    let c = cache.get(map); if (c) return c;
    const { w, h } = map, N = w * h, idx = (x, y) => y * w + x;
    const door = new Uint8Array(N), obj = new Array(N).fill(null), zone = new Uint8Array(N);
    const mark = (a, x, y, v) => { if (x >= 0 && y >= 0 && x < w && y < h) a[idx(x, y)] = v; };
    const ring = (x, y) => { for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) mark(zone, x + xx, y + yy, 1); };
    for (const d of map.doors || []) {
      mark(door, d.x, d.y, 1);
      ring(d.x, d.y); ring(d.x + d.dx, d.y + d.dy); ring(d.x - d.dx, d.y - d.dy);
    }
    for (const o of map.objs || []) {
      if (o.t === 'stairs') {
        for (let k = 0; k <= 1; k++) obj[idx(o.x + o.dx * k, o.y + o.dy * k)] = 'stairs';
        for (let k = -1; k <= 3; k++) ring(o.x + o.dx * k, o.y + o.dy * k);
      } else if (o.t === 'fountain') {
        for (let y = Math.floor(o.fy - o.r - 1); y <= o.fy + o.r + 1; y++) for (let x = Math.floor(o.fx - o.r - 1); x <= o.fx + o.r + 1; x++) {
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const dd = Math.hypot(x + 0.5 - o.fx, y + 0.5 - o.fy);
          if (dd < o.r + 0.4) obj[idx(x, y)] = 'fountain'; else if (dd < o.r + 1.6) zone[idx(x, y)] = 1;
        }
      } else if (o.t === 'log') {
        const x = Math.floor(o.fx), y = Math.floor(o.fy); if (x >= 0 && y >= 0 && x < w && y < h) zone[idx(x, y)] = 1;
      } else if (o.x !== undefined) {
        const ww = o.t === 'stall' || (o.t === 'bed' && o.horiz) ? 2 : 1;
        for (let k = 0; k < ww; k++) if (o.x + k < w) obj[idx(o.x + k, o.y)] = o.t;
        if (o.t === 'campfire') ring(o.x, o.y);
        if (o.t === 'stall') for (let k = -1; k <= 2; k++) for (let yy = -1; yy <= 1; yy++) mark(zone, o.x + k, o.y + yy, 1);
      }
    }
    // rooms (dungeon) / buildings (town) index
    const room = new Int16Array(N).fill(-1);
    (map.type === 'town' ? map.buildings : map.rooms || []).forEach((r, i) => {
      // [town-organic] L-shaped town buildings list their footprint cells; use them instead of the bounding box
      if (map.type === 'town' && Array.isArray(r.cells)) {
        for (const [x, y] of r.cells) if (x >= 0 && y >= 0 && x < w && y < h) room[idx(x, y)] = i;
        return;
      }
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (x >= 0 && y >= 0 && x < w && y < h) room[idx(x, y)] = i;
    });
    c = { w, h, idx, door, obj, zone, room };
    cache.set(map, c);
    return c;
  }
  const tileAt = (map, x, y) => (x < 0 || y < 0 || x >= map.w || y >= map.h ? -1 : map.tiles[y * map.w + x]);

  /* ------------------------------------------------------------------ placement rules (hard rules = manual + auto) */
  // null | 'unknown-kind' | 'out-of-bounds' | 'blocked' (wall/rock/tree/water) | 'door' | 'object' | 'occupied'
  function placementError(map, items, it, ignoreId) {
    if (!KINDS[it.kind]) return 'unknown-kind';
    const I = info(map), f = footprint(it.kind, it.rot), layer = layerOf(it.kind);
    if (!Number.isInteger(it.x) || !Number.isInteger(it.y) || it.x < 0 || it.y < 0 || it.x + f.w > map.w || it.y + f.h > map.h) return 'out-of-bounds';
    for (let y = it.y; y < it.y + f.h; y++) for (let x = it.x; x < it.x + f.w; x++) {
      if (!FLOORISH.has(tileAt(map, x, y))) return 'blocked';
      const i = I.idx(x, y);
      if (I.door[i]) return 'door';
      const o = I.obj[i];
      if (o && !(layer === 'floor' && RUG_OK_ON.has(o))) return 'object';
    }
    for (const o of items) {
      if (o.id === ignoreId || layerOf(o.kind) !== layer) continue;
      const g2 = footprint(o.kind, o.rot);
      if (it.x < o.x + g2.w && it.x + f.w > o.x && it.y < o.y + g2.h && it.y + f.h > o.y) return 'occupied';
    }
    return null;
  }
  const canPlace = (map, items, it, ignoreId) => placementError(map, items, it, ignoreId) === null;
  const clampRot = (r) => (((r | 0) % 4) + 4) % 4;

  function place(map, items, kind, x, y, rot, s) {
    if (!KINDS[kind]) return { ok: false, reason: 'unknown-kind' };
    const it = { id: nextId(items), kind, x: x | 0, y: y | 0, rot: clampRot(rot), s: s === undefined ? ((x * 73856093) ^ (y * 19349663)) % 1000 : s | 0 };
    if (it.s < 0) it.s = -it.s;
    // tapping a cell = the footprint's anchor; nudge multi-cell props so the footprint fits the map
    const f = footprint(kind, it.rot);
    it.x = Math.max(0, Math.min(map.w - f.w, it.x)); it.y = Math.max(0, Math.min(map.h - f.h, it.y));
    const err = placementError(map, items, it);
    if (err) return { ok: false, reason: err };
    items.push(it);
    return { ok: true, item: it };
  }
  function find(items, idOrItem) { return typeof idOrItem === 'string' ? items.find((i) => i.id === idOrItem) : idOrItem; }
  function move(map, items, idOrItem, x, y) {
    const it = find(items, idOrItem); if (!it) return { ok: false, reason: 'missing' };
    const t = Object.assign({}, it, { x, y }), err = placementError(map, items, t, it.id);
    if (err) return { ok: false, reason: err };
    it.x = x; it.y = y; return { ok: true };
  }
  function rotate(map, items, idOrItem, dir) {
    const it = find(items, idOrItem); if (!it) return { ok: false, reason: 'missing' };
    const rot = clampRot(it.rot + (dir === -1 ? -1 : 1));
    const f0 = footprint(it.kind, it.rot), f1 = footprint(it.kind, rot);
    // keep the prop's centre where it was, then try nearby anchors
    const cx = it.x + f0.w / 2, cy = it.y + f0.h / 2;
    const bx = Math.round(cx - f1.w / 2), by = Math.round(cy - f1.h / 2);
    let firstErr = null;
    for (const [dx, dy] of [[0, 0], [it.x - bx, it.y - by], [-1, 0], [0, -1], [1, 0], [0, 1]]) {
      const t = Object.assign({}, it, { rot, x: bx + dx, y: by + dy }), err = placementError(map, items, t, it.id);
      if (!err) { it.rot = rot; it.x = t.x; it.y = t.y; return { ok: true }; }
      firstErr = firstErr || err;
    }
    return { ok: false, reason: firstErr };
  }
  function remove(items, idOrItem) {
    const it = find(items, idOrItem), i = items.indexOf(it);
    if (i < 0) return false; items.splice(i, 1); return true;
  }

  /* ------------------------------------------------------------------ save / load */
  function encode(items) { return { v: VERSION, items: (items || []).map((i) => (i.dr ? [i.kind, i.x, i.y, i.rot, i.s | 0, 1] : [i.kind, i.x, i.y, i.rot, i.s | 0])) }; }
  function decode(data) {
    if (!data) return [];
    const list = Array.isArray(data) ? data : Array.isArray(data.items) ? data.items : [];
    const out = [];
    for (const r of list) {
      const a = Array.isArray(r) ? r : r && [r.kind, r.x, r.y, r.rot, r.s];
      if (!a || !KINDS[a[0]] || !Number.isFinite(+a[1]) || !Number.isFinite(+a[2])) continue;
      const it = { id: 'd' + (out.length + 1), kind: a[0], x: Math.round(+a[1]), y: Math.round(+a[2]), rot: clampRot(+a[3] || 0), s: Math.abs(+a[4] | 0) % 1000 };
      if (a[5] === 1) it.dr = 1; // drawn with the Draw tool (js/draw.js): lets "Clear drawings" remove only those
      out.push(it);
    }
    return out;
  }

  /* ------------------------------------------------------------------ auto-scatter (deterministic from map seed) */
  const ORTH = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // N E S W  -> index == rot that puts the prop's back on that side
  const RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

  // [town-organic] indoor furniture never auto-scatters onto the new outdoor town tiles (L-shaped building bounding boxes reach them)
  const INDOOR_KINDS = new Set(['table', 'chair', 'bookshelf', 'statue', 'rug', 'bed', 'altar', 'brazier', 'torch']);
  const OUTDOOR_GROUND = new Set([T.FIELD, T.GARDEN, T.FENCE, T.BRIDGE].filter((t) => t !== undefined));
  function scatter(map, opts) {
    opts = opts || {};
    const rng = DM.makeRng(`${map.seed}|decor|${map.type}|${map.size}`);
    const I = info(map), { w, h, idx } = I;
    const items = [];
    const blockedByDecor = new Uint8Array(w * h); // object-layer decor placed so far
    const density = opts.density === undefined ? 1 : opts.density;
    const isPathish = (t) => t === T.PATH || t === T.COBBLE;
    // "walkable for connectivity" during scatter
    const walk = (x, y) => { const t = tileAt(map, x, y); return t !== -1 && t !== T.ROCK && t !== T.TREE && t !== T.WATER && !blockedByDecor[idx(x, y)]; };
    // soft rules for auto placement
    const autoCellOk = (x, y, kind) => {
      const t = tileAt(map, x, y), i = idx(x, y);
      if (I.zone[i]) return false;
      if (map.type === 'town' || map.type === 'forest') {
        if (isPathish(t)) return false;
        if (kind !== 'cart' && layerOf(kind) === 'obj') for (const [dx, dy] of ORTH) if (isPathish(tileAt(map, x + dx, y + dy))) return false;
      }
      if (map.type === 'dungeon' && I.room[i] < 0) return false; // never in corridors
      if (map.type === 'town' && t === T.WBLD && I.room[i] < 0) return false;
      if (INDOOR_KINDS.has(kind) && OUTDOOR_GROUND.has(t)) return false; // [town-organic] no furniture on fields/gardens/fences/bridges
      return true;
    };
    // a cell may be filled only if its walkable orthogonal neighbours stay connected around it (no corridor/choke blocking)
    function simple(x, y) {
      const ring = RING.map(([dx, dy]) => walk(x + dx, y + dy));
      const orth = [0, 2, 4, 6].filter((k) => ring[k]);
      if (orth.length === 0) return false;
      if (orth.length === 1) return true;
      // label connected runs around the ring (consecutive ring cells are 4-adjacent)
      const lab = new Array(8).fill(-1); let n = 0;
      for (let s = 0; s < 8; s++) {
        if (!ring[s] || lab[s] >= 0) continue;
        // corners connect only to their two orth neighbours, which are consecutive ring cells – flood along ring
        let k = s; lab[k] = n;
        while (ring[(k + 1) % 8] && lab[(k + 1) % 8] < 0) { k = (k + 1) % 8; lab[k] = n; }
        k = s;
        while (ring[(k + 7) % 8] && lab[(k + 7) % 8] < 0) { k = (k + 7) % 8; lab[k] = n; }
        n++;
      }
      return new Set(orth.map((k) => lab[k])).size === 1;
    }
    function tryPlace(kind, x, y, rot) {
      const it = { id: 'd' + (items.length + 1), kind, x, y, rot: clampRot(rot), s: rng.int(0, 999) };
      if (placementError(map, items, it)) return null;
      const cs = cells(it);
      for (const [cx, cy] of cs) if (!autoCellOk(cx, cy, kind)) return null;
      if (layerOf(kind) === 'obj') {
        const done = [];
        for (const [cx, cy] of cs) {
          if (!simple(cx, cy)) { for (const d of done) blockedByDecor[d] = 0; return null; }
          blockedByDecor[idx(cx, cy)] = 1; done.push(idx(cx, cy));
        }
      }
      items.push(it);
      return it;
    }
    // anchor a wall prop: (cx,cy) is the cell touching the wall, rot points the back at the wall
    function tryWall(kind, cx, cy, rot) {
      const f = footprint(kind, rot);
      const opts2 = rot === 0 ? [[cx, cy], [cx - f.w + 1, cy]] : rot === 2 ? [[cx, cy - f.h + 1], [cx - f.w + 1, cy - f.h + 1]]
        : rot === 1 ? [[cx - f.w + 1, cy], [cx - f.w + 1, cy - f.h + 1]] : [[cx, cy], [cx, cy - f.h + 1]];
      for (const [x, y] of opts2) {
        // every back-row cell must touch the wall on that side
        const t = { kind, x, y, rot };
        const back = cells(t).filter(([px, py]) => (rot === 0 ? py === y : rot === 2 ? py === y + f.h - 1 : rot === 1 ? px === x + f.w - 1 : px === x));
        if (!back.every(([px, py]) => isWallSide(px, py, rot))) continue;
        const r = tryPlace(kind, x, y, rot); if (r) return r;
      }
      return null;
    }
    const solid = (t) => t === -1 || t === T.ROCK || t === T.TREE || t === T.WATER;
    function isWallSide(x, y, rot) {
      const [dx, dy] = ORTH[rot];
      if (map.type === 'town' && tileAt(map, x, y) === T.WBLD) return I.room[idx(x + dx, y + dy)] !== I.room[idx(x, y)];
      const t = tileAt(map, x + dx, y + dy);
      return map.type === 'town' ? t === T.WBLD : solid(t);
    }
    const wallSides = (x, y) => [0, 1, 2, 3].filter((r) => isWallSide(x, y, r));
    const pickN = (arr, n) => rng.shuffle(arr.slice()).slice(0, n);
    const n = (v) => Math.max(0, Math.round(v * density));

    // --- area helpers
    function rectCells(r, inset) {
      const out = [];
      for (let y = r.y + inset; y < r.y + r.h - inset; y++) for (let x = r.x + inset; x < r.x + r.w - inset; x++) out.push([x, y]);
      return out;
    }
    function edgeSpots(r) { // [x,y,rot] for cells along a room/building wall
      const out = [];
      for (const [x, y] of rectCells(r, 0)) for (const rot of wallSides(x, y)) out.push([x, y, rot]);
      return out;
    }
    function cluster(kinds, spots, count) { // clumps of storage along walls
      let placed = 0;
      for (const [x, y, rot] of rng.shuffle(spots.slice())) {
        if (placed >= count) break;
        if (tryWall(rng.pick(kinds), x, y, rot)) placed++;
      }
      return placed;
    }
    function scatterIn(kinds, list, count) {
      let placed = 0;
      for (const [x, y] of rng.shuffle(list.slice())) { if (placed >= count) break; if (tryPlace(rng.pick(kinds), x, y, rng.int(0, 3))) placed++; }
      return placed;
    }
    function tableSet(r, withRug) {
      const inner = rectCells(r, 1).filter(([x, y]) => x + 1 < r.x + r.w - 1);
      for (const [x, y] of rng.shuffle(inner)) {
        if (withRug) tryPlace('rug', x, y - (y > r.y + 1 ? 1 : 0), 0);
        const tb = tryPlace('table', x, y, 0);
        if (!tb) continue;
        // chairs facing the table (back away from it)
        const seats = [[x, y - 1, 0], [x + 1, y + 1, 2], [x - 1, y, 3], [x + 2, y, 1]];
        let c = 0; for (const [sx, sy, rot] of rng.shuffle(seats)) if (c < rng.int(1, 3) && tryPlace('chair', sx, sy, rot)) c++;
        return tb;
      }
      return null;
    }

    if (map.type === 'dungeon') {
      const FLAV = ['storage', 'storage', 'shrine', 'library', 'barracks', 'ruin', 'ruin', 'hall', 'hall', 'lair', 'plain'];
      for (const r of map.rooms) {
        const area = r.w * r.h, flavor = rng.pick(FLAV), spots = edgeSpots(r);
        const torches = n(rng.int(0, area > 48 ? 2 : 1));
        cluster(['torch'], spots, torches);
        if (flavor === 'storage') cluster(['barrel', 'crate', 'crate'], spots, n(rng.int(3, 3 + (area >> 4))));
        else if (flavor === 'shrine') {
          const back = spots.filter((s) => s[2] === 0 && s[0] > r.x && s[0] < r.x + r.w - 2);
          const a = back.length ? tryWall('altar', back[back.length >> 1][0], back[back.length >> 1][1], 0) : null;
          if (a) { tryPlace('brazier', a.x - 1, a.y + 1, 0); tryPlace('brazier', a.x + 2, a.y + 1, 0); tryPlace('rug', a.x, a.y + 2, 0); }
          cluster(['statue'], spots.filter((s) => s[2] !== 0), n(rng.int(1, 2)));
        } else if (flavor === 'library') {
          cluster(['bookshelf'], spots, n(rng.int(2, 4)));
          if (r.w >= 5 && r.h >= 5) tableSet(r, rng.chance(0.6));
        } else if (flavor === 'barracks') {
          cluster(['bed'], spots.filter((s) => s[2] === 0 || s[2] === 2), n(rng.int(2, 4)));
          cluster(['crate', 'barrel'], spots, n(rng.int(0, 2)));
        } else if (flavor === 'ruin') {
          scatterIn(['rubble', 'rubble', 'rock'], rectCells(r, 0), n(rng.int(2, 2 + (area >> 4))));
          scatterIn(['bones'], rectCells(r, 1), n(rng.int(0, 2)));
          if (rng.chance(0.4)) cluster(['statue'], spots, 1);
        } else if (flavor === 'hall') {
          if (area >= 30) scatterIn(['brazier'], rectCells(r, 1), n(rng.int(1, 2)));
          if (r.w >= 5 && r.h >= 5 && rng.chance(0.6)) tableSet(r, rng.chance(0.5));
          cluster(['barrel', 'crate'], spots, n(rng.int(0, 2)));
        } else if (flavor === 'lair') {
          scatterIn(['bones', 'bones', 'rubble'], rectCells(r, 0), n(rng.int(2, 2 + (area >> 4))));
        } else scatterIn(['rubble', 'bones'], rectCells(r, 0), n(rng.int(0, 2)));
      }
    } else if (map.type === 'cave') {
      const floors = [];
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (tileAt(map, x, y) === T.FLOOR) floors.push([x, y]);
      const nearWall = floors.filter(([x, y]) => wallSides(x, y).length);
      const open = floors.filter(([x, y]) => RING.every(([dx, dy]) => tileAt(map, x + dx, y + dy) === T.FLOOR));
      scatterIn(['rubble', 'rock', 'rock'], nearWall, n(floors.length * 0.014));
      scatterIn(['bones', 'rubble'], open, n(floors.length * 0.005));
      // an abandoned camp in a roomy spot
      if (rng.chance(map.size === 'small' ? 0.5 : 0.85)) {
        const roomy = open.filter(([x, y]) => { for (let yy = -2; yy <= 3; yy++) for (let xx = -2; xx <= 3; xx++) if (tileAt(map, x + xx, y + yy) !== T.FLOOR) return false; return true; });
        for (const [x, y] of pickN(roomy, 6)) {
          if (!tryPlace('tent', x, y, rng.int(0, 3))) continue;
          tryPlace('brazier', x + 2, y + rng.int(0, 1), 0) || tryPlace('brazier', x - 1, y, 0);
          scatterIn(['crate', 'barrel'], [[x - 1, y + 1], [x + 2, y + 2], [x, y + 2], [x + 1, y - 1]], n(rng.int(1, 2)));
          break;
        }
      }
      const tspots = []; for (const [x, y] of nearWall) for (const r of wallSides(x, y)) tspots.push([x, y, r]);
      cluster(['torch'], tspots, n(rng.int(1, map.size === 'large' ? 5 : 3)));
    } else if (map.type === 'forest') {
      const grass = [];
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (tileAt(map, x, y) === T.GRASS) grass.push([x, y]);
      scatterIn(['rock', 'rock', 'bush'], grass, n(grass.length * 0.012));
      scatterIn(['bush', 'tree'], grass.filter(([x, y]) => wallSides(x, y).length), n(grass.length * 0.01));
      // camp next to the campfire
      const fire = map.objs.find((o) => o.t === 'campfire');
      if (fire) {
        const around = [];
        for (let yy = -4; yy <= 3; yy++) for (let xx = -4; xx <= 3; xx++) if (Math.max(Math.abs(xx + 0.5), Math.abs(yy + 0.5)) >= 2.5) around.push([fire.x + xx, fire.y + yy]);
        let tents = 0;
        for (const [x, y] of rng.shuffle(around)) { if (tents >= n(rng.int(1, 2))) break; if (tryPlace('tent', x, y, rng.int(0, 3))) { tents++; scatterIn(['crate', 'barrel'], [[x + 2, y], [x - 1, y + 1], [x, y + 2]], 1); } }
      }
      // carts parked beside the road, long side along it
      const roadSide = [];
      for (const [x, y] of grass) for (let r = 0; r < 4; r++) { const [dx, dy] = ORTH[r]; if (tileAt(map, x + dx, y + dy) === T.PATH) roadSide.push([x, y, r]); }
      let carts = 0;
      for (const [x, y, r] of rng.shuffle(roadSide)) { if (carts >= n(map.size === 'large' ? 2 : 1)) break; const rot = r & 1 ? 1 : 0; if (tryPlace('cart', x - (rot ? 0 : rng.int(0, 1)), y - (rot ? rng.int(0, 1) : 0), rot + (rng.chance(0.5) ? 2 : 0))) carts++; }
      // old ruins
      if (rng.chance(0.55)) {
        const open = grass.filter(([x, y]) => RING.every(([dx, dy]) => tileAt(map, x + dx, y + dy) === T.GRASS));
        for (const [x, y] of pickN(open, 8)) {
          if (!tryPlace('statue', x, y, rng.int(0, 3))) continue;
          scatterIn(['rubble', 'rubble', 'bones'], RING.map(([dx, dy]) => [x + dx * 2, y + dy * 2]).concat(RING.map(([dx, dy]) => [x + dx, y + dy])), n(rng.int(2, 4)));
          break;
        }
      }
      if (rng.chance(0.2)) scatterIn(['well'], grass, 1);
    } else if (map.type === 'town') {
      map.buildings.forEach((b, bi) => {
        const area = b.w * b.h, spots = edgeSpots(b);
        const roll = rng.next();
        const kind = area >= 36 && roll < 0.3 ? 'tavern' : roll < 0.4 ? 'temple' : roll < 0.7 ? 'shop' : 'house';
        if (kind === 'tavern') {
          for (let i = 0; i < n(rng.int(2, 3)); i++) tableSet(b, false);
          cluster(['barrel'], spots, n(rng.int(2, 3)));
          cluster(['torch'], spots, n(1));
        } else if (kind === 'temple') {
          const back = spots.filter((s) => s[2] === 0);
          if (back.length) { const s = back[back.length >> 1]; const a = tryWall('altar', s[0], s[1], 0); if (a) { tryPlace('brazier', a.x - 1, a.y, 0); tryPlace('brazier', a.x + 2, a.y, 0); tryPlace('rug', a.x, a.y + 1, 0); } }
          cluster(['statue'], spots, n(rng.int(0, 2)));
        } else if (kind === 'shop') {
          cluster(['crate', 'barrel', 'crate'], spots, n(rng.int(2, 4)));
          cluster(['bookshelf'], spots, n(rng.int(0, 1)));
          if (rng.chance(0.5)) tableSet(b, false);
        } else {
          if (rng.chance(0.7)) tryPlace('rug', b.x + (b.w >> 1) - 1, b.y + (b.h >> 1) - 1, 0);
          cluster(['bed'], spots.filter((s) => s[2] === 0 || s[2] === 2), n(rng.int(0, 1)));
          cluster(['bookshelf', 'chair'], spots, n(rng.int(1, 2)));
          if (rng.chance(0.5)) tableSet(b, false);
        }
        // outside: barrels/crates against the outer wall
        const out = [];
        for (let y = b.y - 1; y <= b.y + b.h; y++) for (let x = b.x - 1; x <= b.x + b.w; x++) {
          if (tileAt(map, x, y) !== T.GRASS) continue;
          for (const r of wallSides(x, y)) out.push([x, y, r]);
        }
        if (rng.chance(0.55)) cluster(['barrel', 'crate'], out, n(rng.int(1, 3)));
      });
      const grass = [];
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (tileAt(map, x, y) === T.GRASS) grass.push([x, y]);
      const open = grass.filter(([x, y]) => RING.every(([dx, dy]) => tileAt(map, x + dx, y + dy) === T.GRASS));
      scatterIn(['well'], open, n(map.size === 'large' ? 2 : 1));
      // carts parked along streets (on the grass verge, long side along the street)
      const verge = [];
      for (const [x, y] of grass) for (let r = 0; r < 4; r++) { const [dx, dy] = ORTH[r]; if (tileAt(map, x + dx, y + dy) === T.COBBLE) verge.push([x, y, r]); }
      let carts = 0;
      for (const [x, y, r] of rng.shuffle(verge)) { if (carts >= n(map.size === 'small' ? 1 : map.size === 'medium' ? 2 : 4)) break; if (tryPlace('cart', x, y, (r & 1 ? 1 : 0) + (rng.chance(0.5) ? 2 : 0))) carts++; }
      scatterIn(['statue', 'brazier'], open, n(rng.int(0, 2)));
    }
    return items;
  }

  /* ------------------------------------------------------------------ drawing (vector, unit = one cell) */
  const INK = '#1b120a';
  function hash(s) { let x = (s | 0) * 2654435761; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 10000) / 10000; }; }
  function rrp(c, x, y, w, h, r) { DM.roundRect ? DM.roundRect(c, x, y, w, h, r) : (c.beginPath(), c.rect(x, y, w, h)); }
  function shape(c, fill, lw) { c.fillStyle = fill; c.fill(); c.lineWidth = lw || 0.06; c.strokeStyle = INK; c.stroke(); }
  function shadow(c, fn) { c.save(); c.translate(0.06, 0.08); c.fillStyle = 'rgba(0,0,0,.38)'; fn(); c.fill(); c.restore(); }
  function blob(c, cx, cy, r, n, rnd, j, smooth) {
    const pts = [];
    for (let i = 0; i < n; i++) { const a = i / n * TAU, rr = r * (1 - j / 2 + rnd() * j); pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
    c.beginPath();
    if (!smooth) { pts.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py))); c.closePath(); return; }
    // rounded lumps: curve through edge midpoints, bulging out past each point
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let m0 = mid(pts[n - 1], pts[0]); c.moveTo(m0[0], m0[1]);
    for (let i = 0; i < n; i++) { const p0 = pts[i], m = mid(p0, pts[(i + 1) % n]); const bx = cx + (p0[0] - cx) * 1.12, by = cy + (p0[1] - cy) * 1.12; c.quadraticCurveTo(bx, by, m[0], m[1]); }
    c.closePath();
  }
  function glow(c, x, y, r, a) {
    const gr = c.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(255,190,80,${a})`); gr.addColorStop(1, 'rgba(255,150,40,0)');
    c.fillStyle = gr; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
  }
  function flame(c, x, y, r) {
    c.beginPath(); c.moveTo(x, y - r * 1.5); c.quadraticCurveTo(x + r, y - r * 0.2, x, y + r * 0.8); c.quadraticCurveTo(x - r, y - r * 0.2, x, y - r * 1.5);
    c.fillStyle = '#ff9d2e'; c.fill(); c.lineWidth = 0.035; c.strokeStyle = '#6a2a05'; c.stroke();
    c.beginPath(); c.arc(x, y + r * 0.1, r * 0.42, 0, TAU); c.fillStyle = '#ffe58a'; c.fill();
  }

  const PAINT = {
    table(c) {
      shadow(c, () => rrp(c, -0.86, -0.36, 1.72, 0.72, 0.08));
      rrp(c, -0.86, -0.36, 1.72, 0.72, 0.08); shape(c, '#8b5a2b');
      c.strokeStyle = 'rgba(40,20,5,.55)'; c.lineWidth = 0.025;
      for (const yy of [-0.12, 0.12]) { c.beginPath(); c.moveTo(-0.8, yy); c.lineTo(0.8, yy); c.stroke(); }
      c.fillStyle = 'rgba(255,220,160,.18)'; c.fillRect(-0.8, -0.32, 1.6, 0.12);
    },
    chair(c) {
      shadow(c, () => rrp(c, -0.26, -0.3, 0.52, 0.6, 0.06));
      rrp(c, -0.24, -0.16, 0.48, 0.44, 0.06); shape(c, '#9a6834');
      rrp(c, -0.3, -0.34, 0.6, 0.16, 0.05); shape(c, '#6b4220');
    },
    bed(c) {
      shadow(c, () => rrp(c, -0.4, -0.9, 0.8, 1.8, 0.08));
      rrp(c, -0.4, -0.9, 0.8, 1.8, 0.08); shape(c, '#6b4220');
      rrp(c, -0.32, -0.8, 0.64, 1.6, 0.06); shape(c, '#e7dcc2', 0.04);
      rrp(c, -0.32, -0.35, 0.64, 1.15, 0.06); shape(c, '#5f6f8a', 0.04);
      c.fillStyle = '#e7dcc2'; c.fillRect(-0.32, -0.35, 0.64, 0.1);
      rrp(c, -0.24, -0.74, 0.48, 0.24, 0.08); shape(c, '#fff8e6', 0.035);
    },
    bookshelf(c, it) {
      shadow(c, () => rrp(c, -0.94, -0.48, 1.88, 0.56, 0.05));
      rrp(c, -0.94, -0.48, 1.88, 0.56, 0.05); shape(c, '#5a3517');
      const r = hash(it.s + 7), cols = ['#7d2f2a', '#2f5a6e', '#6e5a2f', '#3f5e33', '#5d3a6b', '#9a7a4a'];
      let x = -0.86;
      while (x < 0.84) { const bw = 0.07 + r() * 0.07; c.fillStyle = cols[(r() * cols.length) | 0]; c.fillRect(x, -0.42, Math.min(bw, 0.86 - x), 0.4 - r() * 0.08); x += bw + 0.012; }
      c.lineWidth = 0.05; c.strokeStyle = INK; rrp(c, -0.94, -0.48, 1.88, 0.56, 0.05); c.stroke();
    },
    rug(c, it) {
      const cols = [['#7a2e2a', '#d9b45a'], ['#2e5a5a', '#d6c38a'], ['#4d3366', '#d9b45a']][it.s % 3];
      rrp(c, -0.88, -0.7, 1.76, 1.4, 0.04); c.fillStyle = cols[0]; c.fill(); c.lineWidth = 0.045; c.strokeStyle = 'rgba(27,18,10,.85)'; c.stroke();
      c.lineWidth = 0.06; c.strokeStyle = cols[1]; c.strokeRect(-0.74, -0.56, 1.48, 1.12);
      c.beginPath(); c.moveTo(0, -0.38); c.lineTo(0.34, 0); c.lineTo(0, 0.38); c.lineTo(-0.34, 0); c.closePath(); c.lineWidth = 0.05; c.stroke();
      c.strokeStyle = 'rgba(230,215,180,.8)'; c.lineWidth = 0.025;
      for (let x = -0.84; x <= 0.85; x += 0.12) { c.beginPath(); c.moveTo(x, -0.7); c.lineTo(x, -0.8); c.moveTo(x, 0.7); c.lineTo(x, 0.8); c.stroke(); }
    },
    barrel(c) {
      shadow(c, () => { c.beginPath(); c.arc(0, 0, 0.33, 0, TAU); });
      c.beginPath(); c.arc(0, 0, 0.33, 0, TAU); shape(c, '#8a5626');
      c.beginPath(); c.arc(0, 0, 0.24, 0, TAU); c.lineWidth = 0.05; c.strokeStyle = '#3b3b3b'; c.stroke();
      c.beginPath(); c.arc(0, 0, 0.15, 0, TAU); c.fillStyle = '#a36d36'; c.fill();
      c.strokeStyle = 'rgba(40,20,5,.6)'; c.lineWidth = 0.025; c.beginPath(); c.moveTo(-0.15, 0); c.lineTo(0.15, 0); c.stroke();
    },
    crate(c) {
      shadow(c, () => rrp(c, -0.33, -0.33, 0.66, 0.66, 0.04));
      rrp(c, -0.33, -0.33, 0.66, 0.66, 0.04); shape(c, '#a27440');
      c.strokeStyle = '#4a2c10'; c.lineWidth = 0.05; c.strokeRect(-0.25, -0.25, 0.5, 0.5);
      c.beginPath(); c.moveTo(-0.25, -0.25); c.lineTo(0.25, 0.25); c.moveTo(0.25, -0.25); c.lineTo(-0.25, 0.25); c.stroke();
    },
    torch(c) {
      glow(c, 0, -0.18, 0.55, 0.45);
      c.fillStyle = '#2b2b2b'; c.strokeStyle = INK; c.lineWidth = 0.04;
      c.fillRect(-0.16, -0.5, 0.32, 0.1); c.strokeRect(-0.16, -0.5, 0.32, 0.1);
      c.beginPath(); c.moveTo(-0.05, -0.42); c.lineTo(0.05, -0.42); c.lineTo(0.04, -0.12); c.lineTo(-0.04, -0.12); c.closePath(); shape(c, '#6b4220', 0.035);
      flame(c, 0, -0.08, 0.13);
    },
    brazier(c) {
      glow(c, 0, 0, 0.62, 0.5);
      c.strokeStyle = INK; c.lineWidth = 0.08; c.lineCap = 'round';
      for (let i = 0; i < 3; i++) { const a = -Math.PI / 2 + i * TAU / 3; c.beginPath(); c.moveTo(Math.cos(a) * 0.2, Math.sin(a) * 0.2); c.lineTo(Math.cos(a) * 0.42, Math.sin(a) * 0.42); c.stroke(); }
      c.beginPath(); c.arc(0, 0, 0.3, 0, TAU); shape(c, '#3a3a3a', 0.06);
      c.beginPath(); c.arc(0, 0, 0.21, 0, TAU); c.fillStyle = '#c4410f'; c.fill();
      flame(c, -0.06, 0.02, 0.1); flame(c, 0.08, 0.04, 0.08);
    },
    statue(c) {
      // square plinth + robed figure seen from above (hood, shoulders, staff) – reads as a figure, not a token
      shadow(c, () => rrp(c, -0.4, -0.4, 0.8, 0.8, 0.1));
      rrp(c, -0.4, -0.4, 0.8, 0.8, 0.1); shape(c, '#6f6c66');
      rrp(c, -0.31, -0.31, 0.62, 0.62, 0.06); c.fillStyle = '#86837c'; c.fill();
      c.beginPath(); c.moveTo(-0.24, 0.26); c.quadraticCurveTo(-0.28, -0.06, -0.12, -0.1); c.lineTo(0.12, -0.1); c.quadraticCurveTo(0.28, -0.06, 0.24, 0.26); c.closePath(); shape(c, '#cfcbc0', 0.05);
      c.lineCap = 'round'; c.strokeStyle = INK; c.lineWidth = 0.09; c.beginPath(); c.moveTo(0.22, -0.3); c.lineTo(0.22, 0.32); c.stroke();
      c.strokeStyle = '#a39d8e'; c.lineWidth = 0.045; c.stroke();
      c.beginPath(); c.arc(0, -0.13, 0.12, 0, TAU); shape(c, '#e6e2d8', 0.05);
    },
    altar(c) {
      shadow(c, () => rrp(c, -0.88, -0.4, 1.76, 0.8, 0.06));
      rrp(c, -0.88, -0.4, 1.76, 0.8, 0.06); shape(c, '#9a958a');
      c.fillStyle = '#5b2f6b'; c.fillRect(-0.22, -0.4, 0.44, 0.8); c.lineWidth = 0.04; c.strokeStyle = INK; c.strokeRect(-0.22, -0.4, 0.44, 0.8);
      c.fillStyle = '#d9b45a'; c.fillRect(-0.06, -0.12, 0.12, 0.24);
      for (const x of [-0.6, 0.6]) { glow(c, x, -0.14, 0.25, 0.5); c.beginPath(); c.arc(x, -0.14, 0.07, 0, TAU); shape(c, '#fff2c4', 0.03); }
    },
    rubble(c, it) {
      const r = hash(it.s + 3);
      const pts = [[-0.22, -0.12, 0.17], [0.16, -0.2, 0.13], [0.2, 0.16, 0.16], [-0.12, 0.22, 0.12], [0.02, 0.0, 0.1], [-0.3, 0.1, 0.08]];
      for (const [x, y, s] of pts) { const rnd = hash(it.s * 7 + x * 100 + 50); shadow(c, () => blob(c, x, y, s, 6, rnd, 0.5)); }
      for (const [x, y, s] of pts) { const rnd = hash(it.s * 7 + x * 100 + 50); blob(c, x + (r() - 0.5) * 0.06, y + (r() - 0.5) * 0.06, s, 6, rnd, 0.5); shape(c, r() < 0.5 ? '#8f8a80' : '#a9a397', 0.045); }
    },
    bones(c, it) {
      const bone = (x1, y1, x2, y2) => {
        c.lineCap = 'round';
        c.strokeStyle = INK; c.lineWidth = 0.13; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        c.strokeStyle = '#efe6cf'; c.lineWidth = 0.07; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        for (const [x, y] of [[x1, y1], [x2, y2]]) { c.beginPath(); c.arc(x, y, 0.06, 0, TAU); shape(c, '#efe6cf', 0.035); }
      };
      const s = it.s % 2 ? 1 : -1;
      c.scale(1.2, 1.2);
      bone(-0.3, 0.28 * s, 0.25, -0.05 * s); bone(-0.1, -0.3 * s, 0.3, 0.25 * s);
      c.beginPath(); c.arc(-0.12 * s, 0.02, 0.15, 0, TAU); shape(c, '#efe6cf', 0.045);
      c.fillStyle = INK; c.beginPath(); c.arc(-0.17 * s, 0.0, 0.035, 0, TAU); c.arc(-0.07 * s, 0.0, 0.035, 0, TAU); c.fill();
    },
    tree(c, it) {
      const r = hash(it.s + 11);
      c.save(); c.translate(0.1, 0.12); c.fillStyle = 'rgba(0,0,0,.4)'; c.beginPath(); c.arc(0, 0, 0.5, 0, TAU); c.fill(); c.restore();
      blob(c, 0, 0, 0.46, 9, r, 0.25, true); shape(c, '#2f5a26', 0.07);
      for (const [x, y, s] of [[-0.15, -0.12, 0.18], [0.14, -0.08, 0.15], [0.0, 0.16, 0.16]]) { blob(c, x, y, s, 6, r, 0.3, true); c.fillStyle = '#4b8236'; c.fill(); }
      c.beginPath(); c.arc(-0.08, -0.14, 0.07, 0, TAU); c.fillStyle = 'rgba(190,230,140,.5)'; c.fill();
    },
    rock(c, it) {
      const r = hash(it.s + 5);
      shadow(c, () => blob(c, 0, 0, 0.36, 7, r, 0.35));
      const r2 = hash(it.s + 5); blob(c, 0, 0, 0.36, 7, r2, 0.35); shape(c, '#7f7c74', 0.065);
      const r3 = hash(it.s + 9); blob(c, -0.07, -0.08, 0.17, 6, r3, 0.4); c.fillStyle = '#a8a49a'; c.fill();
    },
    bush(c, it) {
      const r = hash(it.s + 13);
      shadow(c, () => blob(c, 0, 0, 0.32, 7, r, 0.3, true));
      const r2 = hash(it.s + 13); blob(c, 0, 0, 0.32, 7, r2, 0.3, true); shape(c, '#3f7a2c', 0.065);
      for (const [x, y] of [[-0.1, -0.08], [0.1, 0.05], [-0.04, 0.12]]) { c.beginPath(); c.arc(x, y, 0.1, 0, TAU); c.fillStyle = '#5f9e3e'; c.fill(); }
    },
    tent(c) {
      shadow(c, () => rrp(c, -0.78, -0.82, 1.56, 1.64, 0.06));
      c.strokeStyle = 'rgba(40,25,10,.8)'; c.lineWidth = 0.03;
      for (const [x, y] of [[-0.92, -0.92], [0.92, -0.92], [-0.92, 0.92], [0.92, 0.92]]) { c.beginPath(); c.moveTo(Math.sign(x) * 0.7, Math.sign(y) * 0.72); c.lineTo(x, y); c.stroke(); }
      c.beginPath(); c.moveTo(-0.72, -0.78); c.lineTo(0, -0.78); c.lineTo(0, 0.78); c.lineTo(-0.72, 0.78); c.closePath(); shape(c, '#c9b183');
      c.beginPath(); c.moveTo(0.72, -0.78); c.lineTo(0, -0.78); c.lineTo(0, 0.78); c.lineTo(0.72, 0.78); c.closePath(); shape(c, '#a68f60');
      c.beginPath(); c.moveTo(-0.24, 0.78); c.lineTo(0, 0.42); c.lineTo(0.24, 0.78); c.closePath(); shape(c, '#3a2a18', 0.045);
      c.lineWidth = 0.07; c.strokeStyle = '#5a4428'; c.beginPath(); c.moveTo(0, -0.78); c.lineTo(0, 0.42); c.stroke();
    },
    cart(c) {
      shadow(c, () => rrp(c, -0.78, -0.4, 1.2, 0.8, 0.05));
      for (const y of [-0.42, 0.42]) { rrp(c, -0.38, y - 0.07, 0.42, 0.14, 0.05); shape(c, '#2e2e2e', 0.04); }
      rrp(c, -0.78, -0.34, 1.16, 0.68, 0.05); shape(c, '#8b5a2b');
      c.strokeStyle = 'rgba(40,20,5,.6)'; c.lineWidth = 0.025;
      for (const yy of [-0.12, 0.1]) { c.beginPath(); c.moveTo(-0.72, yy); c.lineTo(0.32, yy); c.stroke(); }
      c.lineCap = 'round';
      for (const y of [-0.2, 0.2]) { c.strokeStyle = INK; c.lineWidth = 0.1; c.beginPath(); c.moveTo(0.38, y); c.lineTo(0.94, y * 0.6); c.stroke(); c.strokeStyle = '#7a4d22'; c.lineWidth = 0.05; c.stroke(); }
      rrp(c, -0.6, -0.22, 0.34, 0.3, 0.04); shape(c, '#b08a4e', 0.035);
    },
    well(c) {
      shadow(c, () => { c.beginPath(); c.arc(0, 0, 0.42, 0, TAU); });
      c.beginPath(); c.arc(0, 0, 0.42, 0, TAU); shape(c, '#8e8a80');
      c.strokeStyle = 'rgba(30,25,20,.6)'; c.lineWidth = 0.025;
      for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; c.beginPath(); c.moveTo(Math.cos(a) * 0.26, Math.sin(a) * 0.26); c.lineTo(Math.cos(a) * 0.42, Math.sin(a) * 0.42); c.stroke(); }
      c.beginPath(); c.arc(0, 0, 0.25, 0, TAU); c.fillStyle = '#1d3346'; c.fill(); c.lineWidth = 0.045; c.strokeStyle = INK; c.stroke();
      c.lineCap = 'round'; c.strokeStyle = INK; c.lineWidth = 0.11; c.beginPath(); c.moveTo(-0.5, 0); c.lineTo(0.5, 0); c.stroke();
      c.strokeStyle = '#7a4d22'; c.lineWidth = 0.06; c.stroke();
      c.beginPath(); c.arc(0, 0, 0.07, 0, TAU); shape(c, '#6b4220', 0.03);
    },
  };

  function drawItem(c, cp, it) {
    const k = KINDS[it.kind]; if (!k) return;
    const f = footprint(it.kind, it.rot);
    c.save();
    c.translate((it.x + f.w / 2) * cp, (it.y + f.h / 2) * cp);
    c.rotate(it.rot * Math.PI / 2); c.scale(cp, cp);
    c.lineJoin = 'round';
    PAINT[it.kind](c, it);
    c.restore();
  }
  // floor layer first, then objects top-to-bottom so lower props overlap ones behind them
  function draw(c, cp, items) {
    const list = items.slice().sort((a, b) => (layerOf(a.kind) === 'floor' ? 0 : 1) - (layerOf(b.kind) === 'floor' ? 0 : 1) || a.y - b.y || a.x - b.x);
    for (const it of list) drawItem(c, cp, it);
  }
  function drawIcon(c, kind, px, rot) {
    const k = KINDS[kind]; if (!k) return;
    const f = footprint(kind, rot || 0), cp = px / (Math.max(f.w, f.h) + 0.25);
    c.save(); c.translate((px - f.w * cp) / 2, (px - f.h * cp) / 2);
    drawItem(c, cp, { kind, x: 0, y: 0, rot: rot || 0, s: 42 });
    c.restore();
  }

  DM.Decor = {
    VERSION, KINDS, THEMES, ALL, themeSet, themeOrder, footprint, cells, layerOf, itemAt, nextId,
    placementError, canPlace, place, move, rotate, remove, scatter, encode, decode, draw, drawItem, drawIcon,
    _info: info, invalidate,
  };
})(window);
