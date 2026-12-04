/* MapForge – outdoor/wilderness generator: noise terrain, a road west->east through an encounter clearing */
(function (g) {
  'use strict';
  const DM = (g.DM = g.DM || {});
  const GEN = (DM.GENERATORS = DM.GENERATORS || {});
  const T = DM.TILE;
  const fbm = (n, x, y) => (n(x, y) + 0.5 * n(x * 2, y * 2) + 0.25 * n(x * 4, y * 4)) / 1.75;
  const STEP = { [T.GRASS]: 1, [T.ROAD]: 0.5, [T.SHALLOW]: 3, [T.TREE]: 5, [T.ROCK]: 12, [T.WATER]: 10 };

  GEN.outdoor = function (map, rng, o) {
    const W = map.width, H = map.height, df = o.densityF;
    const elev = DM.makeNoise(rng), moist = DM.makeNoise(rng);
    const ox = rng.float(0, 40), oy = rng.float(0, 40), f = 0.13, forest = 0.57 - (df - 1) * 0.15;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const e = fbm(elev, x * f + ox, y * f + oy), m = fbm(moist, x * f + oy, y * f + ox);
      let t = T.GRASS;
      if (e < 0.32) t = T.WATER;
      else if (e < 0.36) t = T.SHALLOW;
      else if (e > 0.68) t = T.ROCK;
      else if (m > forest) t = T.TREE;
      else if (rng.chance(0.04 * df)) t = T.TREE;
      else if (rng.chance(0.015)) t = T.ROCK;
      map.tiles[y * W + x] = t;
    }

    // encounter clearing
    const rx = 3 + (o.size === 'small' ? 0 : o.size === 'medium' ? 1 : 2), ry = Math.max(3, rx - 1);
    const cx = Math.round(W / 2 + rng.int(-4, 4)), cy = Math.round(H / 2 + rng.int(-2, 2));
    for (let y = cy - ry; y <= cy + ry; y++) for (let x = cx - rx; x <= cx + rx; x++) {
      const nx = (x - cx) / (rx + 0.5), ny = (y - cy) / (ry + 0.5);
      if (nx * nx + ny * ny <= 1) DM.setTile(map, x, y, T.GRASS);
    }
    const clearing = DM.addRoom(map, { kind: 'clearing', x: cx - rx, y: cy - ry, w: 2 * rx + 1, h: 2 * ry + 1, cx, cy });

    // road: west edge -> clearing -> east edge, cheapest over terrain (water becomes bridge)
    const y0 = rng.int(Math.floor(H * 0.25), Math.floor(H * 0.75)), y1 = rng.int(Math.floor(H * 0.25), Math.floor(H * 0.75));
    const cost = (x, y) => STEP[map.tiles[y * W + x]];
    const bridges = [];
    for (const [a, b, c, d] of [[0, y0, cx, cy], [cx, cy, W - 1, y1]]) {
      const path = DM.findPath(map, a, b, c, d, { cost, turn: 0.6 });
      if (!path) return false;
      for (const [x, y] of path) {
        const t = map.tiles[y * W + x];
        if ((t === T.WATER || t === T.SHALLOW) && !bridges.includes(y * W + x)) bridges.push(y * W + x);
        map.tiles[y * W + x] = T.ROAD;
      }
    }
    map.tiles[y0 * W] = T.ROAD; map.tiles[y1 * W + W - 1] = T.ROAD;
    DM.keepLargestRegion(map, T.TREE);

    map.startPos = { x: 1, y: y0 };
    DM.addFeature(map, { kind: 'exit', variant: 'west', x: 0, y: y0 });
    DM.addFeature(map, { kind: 'exit', variant: 'east', x: W - 1, y: y1 });
    for (const i of bridges) DM.addFeature(map, { kind: 'bridge', x: i % W, y: (i / W) | 0 });

    // encounter dressing
    const cc = DM.rectCells(map, clearing, (c) => c === T.GRASS);
    DM.placeFeatures(map, rng, [cy * W + cx], rng.pick(['campfire', 'campfire', 'ruins']), 1, { lit: true });
    DM.placeFeatures(map, rng, DM.rectCells(map, clearing, (c) => c === T.GRASS, true), 'standing stone', rng.int(2, 5));
    DM.placeFeatures(map, rng, cc, 'bones', rng.int(0, 2));
    if (rng.chance(0.5)) DM.placeFeatures(map, rng, cc, 'chest', 1, { locked: rng.chance(0.3) });

    const grass = [];
    for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] === T.GRASS) grass.push(i);
    DM.placeFeatures(map, rng, grass, 'stump', Math.round(grass.length * 0.015 * df));
    DM.placeFeatures(map, rng, grass, 'bones', Math.round(grass.length * 0.004 * df));
    DM.sampleAreas(map, rng, { small: 2, medium: 3, large: 4 }[o.size], 3, 'wild', grass);
    return true;
  };
})(typeof window !== 'undefined' ? window : globalThis);
