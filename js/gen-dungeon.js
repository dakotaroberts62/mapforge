/* MapForge – dungeon generator: spaced rooms + A* corridors, doors on room walls */
(function (g) {
  'use strict';
  const DM = (g.DM = g.DM || {});
  const GEN = (DM.GENERATORS = DM.GENERATORS || {});
  const T = DM.TILE;
  const GAP = 4; // min empty cells between room rects -> corridors always have a 2-wide lane
  const ROOM_DIMS = { small: [3, 6, 3, 5, 5], medium: [4, 8, 3, 6, 8], large: [4, 10, 4, 7, 12] }; // minW,maxW,minH,maxH,maxRooms

  function separated(a, b) {
    return b.x >= a.x + a.w + GAP || a.x >= b.x + b.w + GAP || b.y >= a.y + a.h + GAP || a.y >= b.y + b.h + GAP;
  }

  function placeRooms(map, rng, o) {
    const [minW, maxW, minH, maxH, cap] = ROOM_DIMS[o.size];
    const max = Math.max(3, Math.round(cap * o.densityF)), rects = [];
    for (let t = 0; t < 300 && rects.length < max; t++) {
      const w = rng.int(minW, maxW), h = rng.int(minH, maxH);
      const xHi = map.width - 3 - w, yHi = map.height - 3 - h;
      if (xHi < 3 || yHi < 3) continue;
      const r = { x: rng.int(3, xHi), y: rng.int(3, yHi), w, h };
      if (rects.every((q) => separated(r, q))) rects.push(r);
    }
    return rects;
  }

  // Prim's MST over room centres (+ a few extra loop edges)
  function planEdges(rooms, rng, o) {
    const d = (a, b) => Math.abs(a.cx - b.cx) + Math.abs(a.cy - b.cy);
    const inTree = [0], edges = [], key = (a, b) => Math.min(a, b) + ':' + Math.max(a, b);
    const have = new Set();
    while (inTree.length < rooms.length) {
      let best = null;
      for (const a of inTree) for (let b = 0; b < rooms.length; b++) {
        if (inTree.includes(b)) continue;
        const c = d(rooms[a], rooms[b]);
        if (!best || c < best.c) best = { a, b, c };
      }
      inTree.push(best.b); edges.push([best.a, best.b]); have.add(key(best.a, best.b));
    }
    const loops = Math.round(rooms.length * 0.25 * o.densityF);
    for (let t = 0, n = 0; t < 30 && n < loops; t++) {
      const a = rng.int(0, rooms.length - 1), b = rng.int(0, rooms.length - 1);
      if (a === b || have.has(key(a, b)) || d(rooms[a], rooms[b]) > 22) continue;
      have.add(key(a, b)); edges.push([a, b]); n++;
    }
    return edges;
  }

  // A door sits on the 1-cell wall ring around a room, on the side facing `to`.
  function doorFor(room, to, rng) {
    const dx = to.cx - room.cx, dy = to.cy - room.cy;
    if (Math.abs(dx) > Math.abs(dy)) {
      const east = dx > 0, y = rng.int(room.y, room.y + room.h - 1), x = east ? room.x + room.w : room.x - 1;
      return { x, y, ox: x + (east ? 1 : -1), oy: y, orient: 'v' };
    }
    const south = dy > 0, x = rng.int(room.x, room.x + room.w - 1), y = south ? room.y + room.h : room.y - 1;
    return { x, y, ox: x, oy: y + (south ? 1 : -1), orient: 'h' };
  }

  function build(map, rng, o) {
    const W = map.width, H = map.height;
    const rects = placeRooms(map, rng, o);
    if (rects.length < (o.size === 'small' ? 3 : 4)) return false;
    const rooms = rects.map((r) => DM.addRoom(map, Object.assign(r, { kind: 'chamber', doors: [] })));
    const blocked = new Uint8Array(W * H), corridor = new Uint8Array(W * H);
    for (const r of rooms) for (let y = r.y - 1; y <= r.y + r.h; y++) for (let x = r.x - 1; x <= r.x + r.w; x++) blocked[y * W + x] = 1;
    for (const r of rooms) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) map.tiles[y * W + x] = T.FLOOR;

    const doors = new Map(); // idx -> door info
    for (const [a, b] of planEdges(rooms, rng, o)) {
      const da = doorFor(rooms[a], rooms[b], rng), db = doorFor(rooms[b], rooms[a], rng);
      const path = DM.findPath(map, da.ox, da.oy, db.ox, db.oy, {
        turn: 1.5,
        cost: (x, y) => (x < 1 || y < 1 || x > W - 2 || y > H - 2 || blocked[y * W + x] ? Infinity : corridor[y * W + x] ? 0.4 : 1),
      });
      if (!path) return false;
      for (const [x, y] of path) { corridor[y * W + x] = 1; map.tiles[y * W + x] = T.FLOOR; }
      for (const [d, r] of [[da, rooms[a]], [db, rooms[b]]]) {
        if (!doors.has(d.y * W + d.x)) { doors.set(d.y * W + d.x, d); r.doors.push({ x: d.x, y: d.y }); }
      }
    }
    for (const d of doors.values()) {
      map.tiles[d.y * W + d.x] = T.DOOR;
      DM.addFeature(map, { kind: 'door', x: d.x, y: d.y, orient: d.orient, open: false, locked: rng.chance(0.15), secret: rng.chance(0.06) });
    }
    // walls: any void cell touching walkable (8-dir)
    const walls = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (map.tiles[y * W + x] !== T.VOID) continue;
      for (const n of DM.neighbors(map, x, y, true)) if (DM.isWalkable(map, n.x, n.y)) { walls.push(y * W + x); break; }
    }
    for (const i of walls) map.tiles[i] = T.WALL;

    // entrance (left-most room) and exit (farthest room by walking distance)
    const entrance = rooms.reduce((b, r) => (r.cx < b.cx ? r : b), rooms[0]);
    entrance.kind = 'entrance';
    DM.addFeature(map, { kind: 'stairs', variant: 'up', x: entrance.x, y: entrance.y });
    const sx = entrance.x + 1, sy = entrance.y + 1;
    map.startPos = { x: sx, y: sy };
    const dist = DM.distanceMap(map, sx, sy);
    let exit = null;
    for (const r of rooms) if (r !== entrance && (!exit || dist[r.cy * W + r.cx] > dist[exit.cy * W + exit.cx])) exit = r;
    exit.kind = 'exit';
    DM.addFeature(map, { kind: 'stairs', variant: 'down', x: exit.x + exit.w - 1, y: exit.y + exit.h - 1 });

    furnish(map, rng, o, rooms);
    return true;
  }

  function furnish(map, rng, o, rooms) {
    const df = o.densityF, floor = (c) => c === T.FLOOR;
    for (const r of rooms) {
      const cells = DM.rectCells(map, r, floor), edge = DM.rectCells(map, r, floor, true);
      if (r.kind === 'entrance') continue;
      if (r.kind === 'exit') { if (rng.chance(0.4)) DM.placeFeatures(map, rng, cells, 'chest', 1, { locked: rng.chance(0.5) }); continue; }
      const roll = rng.next();
      if (roll < 0.2) {
        r.kind = 'treasure';
        DM.placeFeatures(map, rng, edge, 'chest', 1, (q) => ({ locked: q.chance(0.5), trapped: q.chance(0.3) }));
        if (rng.chance(0.5)) DM.placeFeatures(map, rng, edge, 'statue', 1);
      } else if (roll < 0.3 && r.w >= 5 && r.h >= 4) {
        r.kind = 'shrine';
        DM.placeFeatures(map, rng, [r.cy * map.width + r.cx], 'altar', 1);
        DM.placeFeatures(map, rng, edge, 'statue', 2);
      } else if (roll < 0.45) {
        r.kind = 'trap';
        DM.placeFeatures(map, rng, cells, 'trap', rng.int(1, 2), (q) => ({ variant: q.pick(['pit', 'darts', 'poison gas', 'alarm']), hidden: true, dc: q.int(10, 16) }));
      } else if (roll < 0.65) {
        r.kind = 'storage';
        DM.placeFeatures(map, rng, edge, 'barrel', rng.int(1, 3));
        DM.placeFeatures(map, rng, edge, 'crate', rng.int(0, 2));
      } else {
        if (r.w >= 7) r.kind = 'hall';
        if (rng.chance(0.3 * df)) DM.placeFeatures(map, rng, edge, 'statue', 1);
        if (rng.chance(0.3 * df)) DM.placeFeatures(map, rng, cells, 'bones', 1);
      }
    }
  }

  GEN.dungeon = function (map, rng, o) {
    for (let attempt = 0; attempt < 8; attempt++) {
      map.tiles.fill(T.VOID); map.rooms.length = 0; map.features.length = 0;
      if (build(map, rng, o)) return true;
    }
    return false;
  };
})(typeof window !== 'undefined' ? window : globalThis);
