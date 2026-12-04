/* MapForge – generateMap dispatcher (deterministic: same options -> identical map) */
(function (g) {
  'use strict';
  const DM = (g.DM = g.DM || {});
  const DENSITY = { sparse: 0.65, normal: 1, dense: 1.4 };
  DM.MAP_TYPES = ['dungeon', 'cave', 'outdoor', 'town'];

  // Normalize user options. Result is stored on map.options so a map can be regenerated from {type,seed,...options}.
  DM.normalizeMapOptions = function (o) {
    o = o || {};
    const type = DM.MAP_TYPES.includes(o.type) ? o.type : 'dungeon';
    const size = DM.MAP_SIZES[o.size] ? o.size : 'medium';
    const density = DENSITY[o.density] ? o.density : 'normal';
    const out = { type, seed: DM.normSeed(o.seed) || DM.randomSeed(), size, density };
    if (type === 'town') out.layout = o.layout === 'grid' || o.layout === 'organic' ? o.layout : 'auto';
    return out;
  };

  function valid(map) {
    const s = map.startPos;
    return !!s && DM.isWalkable(map, s.x, s.y) && DM.isConnected(map) && DM.walkableCount(map) > 20;
  }

  DM.generateMap = function (opts) {
    const o = DM.normalizeMapOptions(opts);
    const gen = DM.GENERATORS && DM.GENERATORS[o.type];
    if (!gen) throw new Error('No generator loaded for type ' + o.type);
    const base = [o.seed, o.type, o.size, o.density, o.layout || ''].join('|');
    const dims = DM.MAP_SIZES[o.size];
    for (let attempt = 0; attempt < 12; attempt++) {
      const rng = DM.makeRng(attempt ? base + '#' + attempt : base);
      const map = DM.createMap({
        type: o.type, seed: o.seed, width: dims.w, height: dims.h, cellSize: 5,
        options: { size: o.size, density: o.density },
      });
      if (o.layout) map.options.layout = o.layout;
      const gopts = Object.assign({}, o, { densityF: DENSITY[o.density] });
      if (gen(map, rng, gopts) && valid(map)) return map;
    }
    throw new Error('Map generation failed for ' + JSON.stringify(o));
  };
})(typeof window !== 'undefined' ? window : globalThis);
