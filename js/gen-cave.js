/* MapForge – cave generator: cellular automata, tunnels between pockets, water pools, rubble */
(function (g) {
  'use strict';
  const DM = (g.DM = g.DM || {});
  const GEN = (DM.GENERATORS = DM.GENERATORS || {});
  const T = DM.TILE;
  const fbm = (n, x, y) => (n(x, y) + 0.5 * n(x * 2, y * 2)) / 1.5;

  function automata(map, rng) {
    const W = map.width, H = map.height;
    let cur = new Uint8Array(W * H); // 1 = rock
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      cur[y * W + x] = x === 0 || y === 0 || x === W - 1 || y === H - 1 || rng.chance(0.45) ? 1 : 0;
    }
    for (let it = 0; it < 5; it++) {
      const nxt = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          n += nx < 0 || ny < 0 || nx >= W || ny >= H ? 1 : cur[ny * W + nx];
        }
        nxt[y * W + x] = n >= 5 ? 1 : 0;
      }
      cur = nxt;
    }
    for (let i = 0; i < cur.length; i++) map.tiles[i] = cur[i] ? T.ROCK : T.FLOOR;
  }

  // Dig L-shaped tunnels linking every sizeable pocket to the main cave; drop the rest.
  function connect(map, rng) {
    const W = map.width, rs = DM.regions(map);
    const main = rs[0].slice();
    for (let k = 1; k < rs.length; k++) {
      if (rs[k].length < 10) continue;
      let best = null;
      for (const a of rs[k]) for (const b of main) {
        const d = Math.abs((a % W) - (b % W)) + Math.abs(((a / W) | 0) - ((b / W) | 0));
        if (!best || d < best.d) best = { a, b, d };
      }
      let x = best.a % W, y = (best.a / W) | 0;
      const tx = best.b % W, ty = (best.b / W) | 0, horizFirst = rng.chance(0.5);
      const carve = () => { if (x > 0 && y > 0 && x < W - 1 && y < map.height - 1) map.tiles[y * W + x] = T.FLOOR; };
      for (let leg = 0; leg < 2; leg++) {
        if ((leg === 0) === horizFirst) while (x !== tx) { x += Math.sign(tx - x); carve(); }
        else while (y !== ty) { y += Math.sign(ty - y); carve(); }
      }
      for (const i of rs[k]) main.push(i);
    }
    DM.keepLargestRegion(map, T.ROCK);
  }

  function pools(map, rng) {
    const n = DM.makeNoise(rng), ox = rng.float(0, 40), oy = rng.float(0, 40);
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
      if (map.tiles[y * map.width + x] !== T.FLOOR) continue;
      const v = fbm(n, x * 0.22 + ox, y * 0.22 + oy);
      if (v > 0.68) map.tiles[y * map.width + x] = T.WATER;
      else if (v > 0.6) map.tiles[y * map.width + x] = T.SHALLOW;
    }
    DM.keepLargestRegion(map, T.ROCK);
  }

  GEN.cave = function (map, rng, o) {
    const W = map.width, area = W * map.height;
    let ok = false;
    for (let attempt = 0; attempt < 10 && !ok; attempt++) {
      automata(map, rng); connect(map, rng); pools(map, rng);
      ok = DM.walkableCount(map) > area * 0.28;
    }
    if (!ok) return false;

    // start at one end of the cave, exit at the far end
    const seed = DM.regions(map)[0][0];
    const b = DM.farthestCell(map, seed % W, (seed / W) | 0), bx = b % W, by = (b / W) | 0;
    const c = DM.farthestCell(map, bx, by);
    const st = DM.neighbors(map, bx, by).find((p) => DM.isWalkable(map, p.x, p.y));
    DM.addFeature(map, { kind: 'stairs', variant: 'up', x: bx, y: by });
    DM.addFeature(map, { kind: 'stairs', variant: 'down', x: c % W, y: (c / W) | 0 });
    map.startPos = { x: st.x, y: st.y };

    const k = { small: 4, medium: 6, large: 8 }[o.size];
    DM.sampleAreas(map, rng, k, 3, 'cavern');

    const floor = [], nearRock = [];
    for (let i = 0; i < map.tiles.length; i++) {
      if (map.tiles[i] !== T.FLOOR) continue;
      floor.push(i);
      const x = i % W, y = (i / W) | 0;
      if (DM.neighbors(map, x, y, true).some((p) => DM.getTile(map, p.x, p.y) === T.ROCK)) nearRock.push(i);
    }
    const df = o.densityF;
    DM.placeFeatures(map, rng, nearRock, 'rubble', Math.round(floor.length * 0.025 * df));
    DM.placeFeatures(map, rng, nearRock, 'mushrooms', Math.round(floor.length * 0.012 * df));
    DM.placeFeatures(map, rng, floor, 'bones', Math.round(floor.length * 0.008 * df));
    DM.placeFeatures(map, rng, nearRock, 'chest', rng.int(1, 2), (q) => ({ locked: q.chance(0.4), trapped: q.chance(0.25) }));
    if (rng.chance(0.4)) {
      const far = map.rooms.filter((r) => Math.abs(r.cx - map.startPos.x) + Math.abs(r.cy - map.startPos.y) > 8);
      if (far.length) { const r = rng.pick(far); DM.placeFeatures(map, rng, [r.cy * W + r.cx], 'campfire', 1, { lit: rng.chance(0.5) }); }
    }
    return true;
  };
})(typeof window !== 'undefined' ? window : globalThis);
