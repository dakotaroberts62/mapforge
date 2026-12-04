/* MapForge – town generator: wobbly/straight street grid, plaza with well + stalls, street-facing buildings */
(function (g) {
  'use strict';
  const DM = (g.DM = g.DM || {});
  const GEN = (DM.GENERATORS = DM.GENERATORS || {});
  const T = DM.TILE;
  const NAMES = ['The Prancing Pony', 'The Rusty Flagon', 'The Gilded Goose', 'The Drowsy Dragon', 'The Hanged Man'];
  const STALLS = ['produce', 'weapons', 'cloth', 'potions', 'fish'];
  const COUNTS = { small: [2, 1, 8], medium: [3, 2, 16], large: [4, 3, 28] }; // vertical roads, horizontal roads, max buildings

  function road(map, horizontal, pos, width, wobble, rng, noise) {
    const len = horizontal ? map.width : map.height, o = rng.float(0, 30);
    let prev = null;
    for (let i = 0; i < len; i++) {
      const p = pos + (wobble ? Math.round((noise(i * 0.12 + o, pos) - 0.5) * 2 * wobble) : 0);
      const lo = prev === null ? p : Math.min(p, prev), hi = prev === null ? p : Math.max(p, prev);
      for (let q = lo; q <= hi + width - 1; q++) DM.setTile(map, horizontal ? i : q, horizontal ? q : i, T.ROAD);
      prev = p;
    }
  }

  GEN.town = function (map, rng, o) {
    const W = map.width, H = map.height, df = o.densityF;
    const [nv, nh, maxB] = COUNTS[o.size];
    const layout = o.layout === 'grid' || o.layout === 'organic' ? o.layout : rng.chance(0.5) ? 'grid' : 'organic';
    map.options.layoutUsed = layout;
    const noise = DM.makeNoise(rng), wobble = layout === 'organic' ? 1.5 : 0;
    map.tiles.fill(T.GRASS);

    const mainY = Math.round(H / 2) - 1, midX = Math.round(W / 2) + rng.int(-2, 2);
    const hy = [mainY];
    if (nh > 1) { hy.length = 0; hy.push(Math.round(H / 3) - 1 + rng.int(-1, 1), Math.round((2 * H) / 3) - 1 + rng.int(-1, 1)); if (nh > 2) hy.push(mainY); }
    // horizontal roads: the one nearest the middle is the 2-wide main street
    const mainIdx = hy.reduce((b, y, i) => (Math.abs(y - mainY) < Math.abs(hy[b] - mainY) ? i : b), 0);
    const vx = [];
    for (let i = 0; i < nv; i++) vx.push(Math.round(((i + 1) * W) / (nv + 1)) + rng.int(-1, 1));
    vx[Math.floor(nv / 2)] = midX;
    hy.forEach((y, i) => road(map, true, y, i === mainIdx ? 2 : 1, wobble, rng, noise));
    vx.forEach((x, i) => road(map, false, x, i === Math.floor(nv / 2) ? 2 : 1, wobble, rng, noise));

    // plaza (centred on the main street / middle road crossing) with a well and market stalls
    const pr = o.size === 'small' ? 2 : 3;
    const px = Math.max(pr + 1, Math.min(W - pr - 2, midX)), py = Math.max(pr + 1, Math.min(H - pr - 2, hy[mainIdx]));
    for (let y = py - pr; y <= py + pr; y++) for (let x = px - pr; x <= px + pr; x++) DM.setTile(map, x, y, T.ROAD);
    DM.setTile(map, px, py, T.WELL);
    DM.addFeature(map, { kind: 'well', x: px, y: py });
    const plaza = DM.addRoom(map, { kind: 'plaza', x: px - pr, y: py - pr, w: 2 * pr + 1, h: 2 * pr + 1, cx: px, cy: py + 1 });
    const stallSpots = [[px - pr, py - pr], [px + pr - 1, py - pr], [px - pr, py + pr], [px + pr - 1, py + pr]];
    rng.shuffle(stallSpots).slice(0, rng.int(2, 4)).forEach(([sx, sy], i) => {
      DM.setTile(map, sx, sy, T.STALL); DM.setTile(map, sx + 1, sy, T.STALL);
      DM.addFeature(map, { kind: 'stall', variant: STALLS[(i + rng.int(0, 4)) % STALLS.length], x: sx, y: sy, w: 2, h: 1 });
    });

    // buildings: random rectangles on grass that touch a road, door on the road-facing side
    const target = Math.round(maxB * df);
    let placed = 0, tavern = false;
    const SIDES = [['n', 0, -1, 'h'], ['s', 0, 1, 'h'], ['w', -1, 0, 'v'], ['e', 1, 0, 'v']];
    for (let t = 0; t < 900 && placed < target; t++) {
      const w = rng.int(3, 6), h = rng.int(3, 5), x = rng.int(1, W - 1 - w), y = rng.int(1, H - 1 - h);
      const rect = { x: x - 1, y: y - 1, w: w + 2, h: h + 2 };
      if (DM.rectCells(map, { x, y, w, h }, (c) => c === T.GRASS).length !== w * h) continue;
      if (DM.rectCells(map, rect, (c) => c === T.BUILDING || c === T.DOOR).length) continue;
      const cands = [];
      for (const [face, dx, dy, orient] of SIDES) {
        const xs = [], ys = [];
        if (dx) { for (let j = y + 1; j < y + h - 1; j++) { xs.push(dx < 0 ? x : x + w - 1); ys.push(j); } }
        else { for (let i = x + 1; i < x + w - 1; i++) { xs.push(i); ys.push(dy < 0 ? y : y + h - 1); } }
        xs.forEach((cx, k) => { if (DM.getTile(map, cx + dx, ys[k] + dy) === T.ROAD) cands.push({ x: cx, y: ys[k], face, orient }); });
      }
      if (!cands.length) continue;
      const d = rng.pick(cands), big = w >= 5 && h >= 4;
      let kind = rng.pick(['house', 'house', 'house', 'shop', 'smithy', 'house']), label = null;
      if (big && !tavern) { kind = 'tavern'; label = rng.pick(NAMES); tavern = true; }
      else if (big && rng.chance(0.15)) kind = 'temple';
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) map.tiles[yy * W + xx] = T.BUILDING;
      map.tiles[d.y * W + d.x] = T.DOOR;
      DM.addRoom(map, { kind: 'building', variant: kind, label, x, y, w, h, cx: d.x, cy: d.y });
      DM.addFeature(map, { kind: 'door', x: d.x, y: d.y, orient: d.orient, facing: d.face, open: false, locked: kind !== 'tavern' && kind !== 'shop' && rng.chance(0.2), secret: false });
      placed++;
    }

    // ground dressing; pockets of grass cut off between buildings become garden trees
    for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] === T.GRASS && rng.chance(0.04 * df)) map.tiles[i] = T.TREE;
    DM.keepLargestRegion(map, T.TREE);

    // exits on the main street's west/east ends (pick the walkable cell nearest the main street in that column)
    const edgeY = (x) => {
      for (let d = 0; d < 6; d++) for (const y of [hy[mainIdx] + d, hy[mainIdx] - d]) if (DM.isWalkable(map, x, y)) return y;
      return hy[mainIdx];
    };
    map.startPos = { x: 1, y: edgeY(1) };
    DM.addFeature(map, { kind: 'exit', variant: 'west', x: 0, y: edgeY(0) });
    DM.addFeature(map, { kind: 'exit', variant: 'east', x: W - 1, y: edgeY(W - 1) });
    const roads = [];
    for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] === T.ROAD) roads.push(i);
    DM.sampleAreas(map, rng, { small: 2, medium: 3, large: 4 }[o.size], 2, 'street', roads);
    return placed >= 2;
  };
})(typeof window !== 'undefined' ? window : globalThis);
