/* MapForge — town shops.
 * Derived from the map seed AFTER generation (generator output for tiles/doors/buildings is untouched):
 *   DM.generate('town', …) is wrapped so every town gets `map.shops` (type, generated name, owner, sign spot),
 *   `map.shopProps` (interior + yard props) and marker objs {t:'shopprop'} so decor auto-scatter keeps clear.
 *   Same seed => same shops, on the DM phone, the player view and the TV.
 * Look (identical over the classic and painted renderers): an overlay canvas #cShops under the night layer with a
 *   floor tint, coloured wall trim, a striped door awning, a round hanging sign with an icon, and fitting props
 *   (anvil + glowing forge, potion shelves + cauldron, hay + horse pens, altar + pews, bar + tables, …).
 * DM-only: tap a shop for a card (name, type, owner, stock). Labels button: Off → DM only → DM + players.
 * Night: DM.Shops.lights(map) feeds night.js (forge/oven/hearth/cauldron/orb/altar glow, lantern signs). */
(function (g) {
  'use strict';
  const DM = g.DM; if (!DM || !DM.generate || !DM.T) return;
  const T = DM.T, TAU = Math.PI * 2, PI = Math.PI;
  const ORTH = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // N E S W == rot that puts a prop's back on that side
  const INK = '#1b120a', CREAM = '#fff3d0';

  /* ------------------------------------------------------------------ catalog */
  const TYPES = {
    tavern:     { label: 'Tavern & Inn',  col: '#c0762a', icon: 'mug',    stock: 'Ale, hot meals, rooms for the night and plenty of rumours.', owner: 'Innkeeper' },
    smith:      { label: 'Blacksmith',    col: '#c2402a', icon: 'anvil',  stock: 'Weapons, armor, tools and repairs. The forge never goes cold.', owner: 'Smith' },
    general:    { label: 'General Store', col: '#c9a227', icon: 'sack',   stock: 'Rope, torches, rations, packs and every adventurer\'s odds and ends.', owner: 'Shopkeeper' },
    apothecary: { label: 'Apothecary',    col: '#2f9e63', icon: 'flask',  stock: 'Healing draughts, antidotes, herbs and a few unlabeled bottles.', owner: 'Alchemist' },
    magic:      { label: 'Magic Shop',    col: '#7c4dd6', icon: 'star',   stock: 'Scrolls, wands, charms and curios (some of them are cursed).', owner: 'Enchanter' },
    temple:     { label: 'Temple',        col: '#e0cf82', icon: 'sun',    stock: 'Blessings, healing and a quiet place to rest. Donations welcome.', owner: 'Priest' },
    stables:    { label: 'Stables',       col: '#9a7440', icon: 'shoe',   stock: 'Horses and ponies to rent or buy, plus feed and tack.', owner: 'Stablemaster' },
    bakery:     { label: 'Bakery',        col: '#e0924a', icon: 'loaf',   stock: 'Fresh bread, honey cakes and pies. Smells wonderful.', owner: 'Baker' },
    tailor:     { label: 'Tailor',        col: '#d1478a', icon: 'spool',  stock: 'Cloaks, finery, travelling clothes and alterations.', owner: 'Tailor' },
    jeweler:    { label: 'Jeweler',       col: '#2fa7cf', icon: 'gem',    stock: 'Rings, gems and fine metalwork. Appraisals for a fee.', owner: 'Jeweler' },
    guard:      { label: 'Guard Post',    col: '#4d70b0', icon: 'shield', stock: 'The town watch: bounties, wanted notices and a holding cell.', owner: 'Captain' },
    stall:      { label: 'Market Stall',  col: '#d9a521', icon: 'coin',   stock: 'Fresh goods and small trinkets, haggling encouraged.', owner: 'Merchant' },
  };
  const FIRST = ['Bram', 'Maribel', 'Odo', 'Hilda', 'Tobin', 'Ysolde', 'Garrick', 'Pell', 'Wynn', 'Corra', 'Edric', 'Nessa', 'Darro', 'Lottie', 'Halvar', 'Mira', 'Fenn', 'Orla', 'Rurik', 'Sabine', 'Jory', 'Thea', 'Alder', 'Bess'];
  const LAST = ['Ironhand', 'Thatcher', 'Brewer', 'Applewood', 'Stonebridge', 'Fairweather', 'Hollis', 'Marsh', 'Ashby', 'Copperpot', 'Wickham', 'Greenhill', 'Dunmore', 'Tanner'];
  const NAMES = {
    tavern: [['The ', ['Gilded', 'Drunken', 'Laughing', 'Sleeping', 'Rusty', 'Crooked', 'Merry', 'Prancing', 'Silver', 'Weary'], ' ', ['Stag', 'Flagon', 'Goblin', 'Boar', 'Lantern', 'Dragon', 'Pilgrim', 'Barrel', 'Raven', 'Tankard']]],
    smith: [['The ', ['Rusty', 'Iron', 'Red', 'Broken', 'Hammered', 'Cinder', 'Black'], ' ', ['Anvil', 'Hammer', 'Forge', 'Tongs', 'Bellows']], ['@', "'s Forge"], ['@', ' & Sons, Smiths']],
    general: [['@', "'s General Goods"], ['The ', ['Copper', 'Well-Stocked', 'Wandering', 'Full'], ' ', ['Cart', 'Shelf', 'Basket', 'Satchel']], ['Odds & Ends']],
    apothecary: [['The ', ['Bubbling', 'Green', 'Gilded', 'Wilted', 'Honest'], ' ', ['Flask', 'Mortar', 'Vial', 'Rose', 'Herbwife']], ['@', "'s Remedies"]],
    magic: [[['Arcane', 'Mystic', 'Starlit', 'Twilight', 'Moonlit'], ' ', ['Emporium', 'Curios', 'Oddities', 'Grimoire']], ['The Whispering ', ['Orb', 'Lantern', 'Quill', 'Door']]],
    temple: [[['Shrine', 'Temple', 'Chapel'], ' of ', ['Dawn', 'Mercy', 'the Hearth', 'the Lantern', 'Quiet Waters', 'the Harvest', 'Morning Light']]],
    stables: [['@', "'s Stables"], ['The ', ['Gray', 'Dapple', 'Swift', 'Chestnut', 'Proud'], ' ', ['Mare', 'Stallion', 'Pony', 'Hoof']]],
    bakery: [['The ', ['Golden', 'Warm', 'Sweet', 'Floury', 'Crusty'], ' ', ['Loaf', 'Crumb', 'Oven', 'Rolling Pin', 'Wheatsheaf']]],
    tailor: [['@', ' & Daughters, Tailors'], ['The ', ['Silver', 'Golden', 'Merry', 'Nimble'], ' ', ['Needle', 'Thimble', 'Spool', 'Thread']]],
    jeweler: [['The ', ['Glittering', 'Gilded', 'Sapphire', 'Ruby', 'Diamond'], ' ', ['Setting', 'Gem', 'Facet', 'Crown']]],
    guard: [['Town Watch Post'], ['The ', ['North', 'South', 'East', 'West', 'Old', 'Stone'], ' Watchhouse'], ["Constable's Post"]],
    stall: [['@', "'s ", ['Fruit', 'Fish', 'Spice', 'Cheese', 'Trinket', 'Pottery', 'Herb', 'Ribbon'], ' Stall']],
  };
  // interior props: k painter (or d = decor-system kind), w×h at rot 0, wall = hugs a wall (back to the wall)
  const INDOOR = {
    tavern:     [{ k: 'bar', w: 3, h: 1, wall: 1 }, { k: 'hearth', w: 1, h: 1, wall: 1 }, { d: 'table', w: 2, h: 1 }, { d: 'table', w: 2, h: 1 }, { d: 'barrel', w: 1, h: 1, wall: 1 }, { d: 'barrel', w: 1, h: 1, wall: 1 }, { k: 'candles', w: 1, h: 1 }, { k: 'broom', w: 1, h: 1, wall: 1 }],
    smith:      [{ k: 'forge', w: 1, h: 1, wall: 1 }, { k: 'anvil', w: 1, h: 1 }, { k: 'weaponRack', w: 1, h: 1, wall: 1 }, { k: 'weaponRack', w: 1, h: 1, wall: 1 }, { d: 'barrel', w: 1, h: 1, wall: 1 }, { k: 'toolRack', w: 1, h: 1, wall: 1 }, { k: 'bucket', w: 1, h: 1 }],
    general:    [{ k: 'goodsShelf', w: 2, h: 1, wall: 1 }, { k: 'counter', w: 2, h: 1 }, { d: 'crate', w: 1, h: 1, wall: 1 }, { k: 'sack', w: 1, h: 1, wall: 1 }, { d: 'crate', w: 1, h: 1, wall: 1 }, { k: 'bucket', w: 1, h: 1 }, { k: 'broom', w: 1, h: 1, wall: 1 }],
    apothecary: [{ k: 'potionShelf', w: 2, h: 1, wall: 1 }, { k: 'cauldron', w: 1, h: 1 }, { k: 'counter', w: 2, h: 1 }, { k: 'potionShelf', w: 2, h: 1, wall: 1 }, { k: 'candles', w: 1, h: 1 }],
    magic:      [{ d: 'bookshelf', w: 2, h: 1, wall: 1 }, { k: 'orbTable', w: 1, h: 1 }, { d: 'bookshelf', w: 2, h: 1, wall: 1 }, { k: 'runes', w: 2, h: 2, floor: 1 }, { k: 'candles', w: 1, h: 1 }],
    temple:     [{ d: 'altar', w: 2, h: 1, wall: 1 }, { k: 'pew', w: 2, h: 1 }, { k: 'pew', w: 2, h: 1 }, { d: 'brazier', w: 1, h: 1, wall: 1 }, { d: 'brazier', w: 1, h: 1, wall: 1 }, { k: 'candles', w: 1, h: 1 }],
    stables:    [{ k: 'horse', w: 1, h: 2, wall: 1 }, { k: 'horse', w: 1, h: 2, wall: 1 }, { k: 'hay', w: 1, h: 1, wall: 1 }, { k: 'trough', w: 2, h: 1, wall: 1 }, { k: 'hay', w: 1, h: 1 }, { k: 'bucket', w: 1, h: 1 }],
    bakery:     [{ k: 'oven', w: 1, h: 1, wall: 1 }, { k: 'counter', w: 2, h: 1 }, { k: 'breadRack', w: 1, h: 1, wall: 1 }, { k: 'sack', w: 1, h: 1, wall: 1 }, { k: 'sack', w: 1, h: 1, wall: 1 }, { k: 'broom', w: 1, h: 1, wall: 1 }],
    tailor:     [{ k: 'clothRack', w: 2, h: 1, wall: 1 }, { k: 'mannequin', w: 1, h: 1 }, { d: 'table', w: 2, h: 1 }, { k: 'clothRack', w: 2, h: 1, wall: 1 }, { k: 'candles', w: 1, h: 1 }],
    jeweler:    [{ k: 'displayCase', w: 2, h: 1 }, { k: 'strongbox', w: 1, h: 1, wall: 1 }, { k: 'counter', w: 2, h: 1 }],
    guard:      [{ k: 'weaponRack', w: 1, h: 1, wall: 1 }, { k: 'weaponRack', w: 1, h: 1, wall: 1 }, { d: 'table', w: 2, h: 1 }, { d: 'brazier', w: 1, h: 1, wall: 1 }],
  };
  const YARD = {
    tavern: [{ d: 'barrel', w: 1, h: 1 }, { d: 'barrel', w: 1, h: 1 }, { k: 'bench', w: 2, h: 1, wall: 1 }, { k: 'logpile', w: 1, h: 1, wall: 1 }],
    smith: [{ k: 'coal', w: 1, h: 1 }, { d: 'barrel', w: 1, h: 1 }, { k: 'bucket', w: 1, h: 1 }],
    general: [{ d: 'crate', w: 1, h: 1 }, { d: 'crate', w: 1, h: 1 }, { d: 'barrel', w: 1, h: 1 }],
    apothecary: [{ k: 'planter', w: 1, h: 1 }, { k: 'planter', w: 1, h: 1 }],
    stables: [{ k: 'hay', w: 1, h: 1 }, { k: 'hay', w: 1, h: 1 }, { k: 'trough', w: 2, h: 1, wall: 1 }],
    bakery: [{ d: 'crate', w: 1, h: 1 }, { k: 'sack', w: 1, h: 1 }, { k: 'logpile', w: 1, h: 1, wall: 1 }],
    temple: [{ d: 'brazier', w: 1, h: 1 }, { d: 'brazier', w: 1, h: 1 }],
    magic: [{ d: 'statue', w: 1, h: 1 }],
    guard: [{ k: 'weaponRack', w: 1, h: 1, wall: 1 }, { d: 'brazier', w: 1, h: 1 }],
  };
  // night lights per prop (colour is r,g,b); r in cells
  const LIGHT = {
    forge: { col: '255,105,35', r: 4.2, a: 0.9, glow: 0.5, flame: 0.9 }, hearth: { col: '255,150,55', r: 4.4, a: 0.9, glow: 0.45, flame: 0.8 },
    oven: { col: '255,160,60', r: 3.2, a: 0.85, glow: 0.4, flame: 0.6 }, cauldron: { col: '110,255,160', r: 2.8, a: 0.8, glow: 0.42, flame: 0.5 },
    orbTable: { col: '165,125,255', r: 3.2, a: 0.85, glow: 0.45, flame: 0.5 }, runes: { col: '175,135,255', r: 2.8, a: 0.7, glow: 0.35, flame: 0.3 },
    displayCase: { col: '130,220,255', r: 2.2, a: 0.6, glow: 0.3, flame: 0.3 }, altar: { col: '255,228,150', r: 3.4, a: 0.85, glow: 0.4, flame: 0.6 },
    brazier: { col: '255,160,70', r: 3.2, a: 0.85, glow: 0.38, flame: 0.7 }, coal: { col: '255,110,40', r: 1.6, a: 0.6, glow: 0.3, flame: 0.4 }, candles: { col: '255,200,110', r: 2.0, a: 0.55, glow: 0.26, flame: 0.3 },
  };

  /* ------------------------------------------------------------------ small helpers */
  const key = (x, y) => x + ',' + y;
  const hsh = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const mix = (h, k) => { const a = hex(h), t = k < 0 ? 0 : 255, f = Math.abs(k); return 'rgb(' + a.map((v) => Math.round(v + (t - v) * f)).join(',') + ')'; };
  const rgba = (h, a) => { const v = hex(h); return `rgba(${v[0]},${v[1]},${v[2]},${a})`; };
  const pickName = (rng, type, used) => {
    for (let tries = 0; tries < 10; tries++) {
      const pat = rng.pick(NAMES[type]);
      const s = pat.map((p) => p === '@' ? rng.pick(LAST) : Array.isArray(p) ? rng.pick(p) : p).join('');
      if (!used.has(s)) { used.add(s); return s; }
    }
    let n = 2, base = rng.pick(NAMES[type]).map((p) => p === '@' ? rng.pick(LAST) : Array.isArray(p) ? p[0] : p).join('');
    while (used.has(base + ' ' + n)) n++; used.add(base + ' ' + n); return base + ' ' + n;
  };

  /* ------------------------------------------------------------------ assignment + furnishing (pure, seeded) */
  function build(map) {
    const rng = DM.makeRng(map.seed + '|shops'), bs = map.buildings || [], n = bs.length, shops = [], props = [];
    const w = map.w, h = map.h, at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : map.tiles[y * w + x]);
    // 1. how many, and which types (scales with the number of buildings; always leaves plain houses)
    const nShops = n < 4 ? Math.max(0, n - 1) : Math.min(19, n - 2, Math.round(n * 0.62));
    const rest = rng.shuffle(['smith', 'temple', 'apothecary', 'stables', 'bakery', 'magic', 'tailor', 'jeweler', 'guard']);
    const order = ['tavern', 'general'].concat(rest, rng.shuffle(['general', 'tavern', 'guard', 'bakery', 'apothecary', 'tailor', 'smith', 'stables'])).slice(0, nShops);
    // 2. which building (tavern/temple like big central buildings; smith/stables sit toward the edge; locked doors are avoided)
    const pl = map.plaza ? [map.plaza.cx, map.plaza.cy] : [w / 2, h / 2], half = Math.hypot(w, h) / 2;
    const bi = bs.map((b, i) => { let sx = 0, sy = 0; for (const [x, y] of b.cells) { sx += x + 0.5; sy += y + 0.5; } return { i, area: b.cells.length, cx: sx / b.cells.length, cy: sy / b.cells.length }; });
    const aMin = Math.min(...bi.map((q) => q.area)), aMax = Math.max(...bi.map((q) => q.area));
    const PREF = { tavern: [1, 0.7], general: [0.2, 1], smith: [0.5, -0.8], temple: [0.8, 0.5], stables: [0.7, -0.9], guard: [0.1, -0.4], bakery: [0.1, 0.4], apothecary: [0.2, 0.3], magic: [0.3, 0.2], tailor: [0.2, 0.3], jeweler: [0.2, 0.4] };
    const taken = new Set(), used = new Set();
    for (const type of order) {
      let best = null, bs0 = -1e9;
      for (const q of bi) {
        if (taken.has(q.i)) continue;
        const a = (q.area - aMin) / ((aMax - aMin) || 1), near = 1 - Math.min(1.2, Math.hypot(q.cx - pl[0], q.cy - pl[1]) / (half * 0.5));
        const lock = bs[q.i].door.kind === 'locked' ? (type === 'guard' ? 0.2 : -0.9) : 0;
        const sc = PREF[type][0] * a + PREF[type][1] * near + lock + rng.next() * 0.3;
        if (sc > bs0) { bs0 = sc; best = q; }
      }
      if (!best) break;
      taken.add(best.i);
      shops.push({ kind: type, bi: best.i });
    }
    // 3. names, owners, geometry
    const finish = (s) => {
      const T0 = TYPES[s.kind];
      s.id = 's' + shops.indexOf(s); s.label = T0.label; s.col = T0.col; s.icon = T0.icon; s.stock = T0.stock;
      s.owner = rng.pick(FIRST) + ' ' + rng.pick(LAST); s.ownerRole = T0.owner;
      s.name = pickName(rng, s.kind, used);
    };
    for (const s of shops) {
      const b = bs[s.bi]; s.cells = b.cells.map(([x, y]) => [x, y]); s.door = { x: b.door.x, y: b.door.y, dx: b.door.dx, dy: b.door.dy };
      s.bx = b.x; s.by = b.y; s.bw = b.w; s.bh = b.h;
      let sx = 0, sy = 0; for (const [x, y] of s.cells) { sx += x + 0.5; sy += y + 0.5; } s.cx = sx / s.cells.length; s.cy = sy / s.cells.length;
      finish(s);
    }
    for (const o of map.objs || []) if (o.t === 'stall') {
      const s = { kind: 'stall', bi: -1, cells: [[o.x, o.y], [o.x + 1, o.y]], stall: { x: o.x, y: o.y }, cx: o.x + 1, cy: o.y + 0.5, bx: o.x, by: o.y, bw: 2, bh: 1 };
      shops.push(s); finish(s);
      s.sign = { x: o.x + 1, y: o.y - 0.35, r: 0.4 };
    }
    // 4. occupancy: existing objects, doors and the cells in front of them
    const occ = new Set();
    for (const o of map.objs || []) if (o.x !== undefined) { occ.add(key(o.x, o.y)); if (o.t === 'stall' || (o.t === 'bed' && o.horiz)) occ.add(key(o.x + 1, o.y)); }
    const bldAt = new Map(); bs.forEach((b, i) => { for (const [x, y] of b.cells) bldAt.set(key(x, y), i); });
    const keepOut = new Set();
    for (const b of bs) {
      const d = b.door, px = -d.dy, py = d.dx;
      for (let k = 0; k <= 2; k++) keepOut.add(key(d.x - d.dx * k, d.y - d.dy * k)); // 3 cells inside
      for (let k = 1; k <= 2; k++) keepOut.add(key(d.x + d.dx * k, d.y + d.dy * k));  // 2 cells outside
      for (const s of [-2, -1, 1, 2]) keepOut.add(key(d.x + d.dx + px * s, d.y + d.dy + py * s)); // sign + awning space
    }
    // 5. keep the genre honest: no beds in forges/bakeries/etc. (taverns and guard posts keep theirs)
    const strip = { temple: ['bed', 'table', 'chest'], tavern: [], guard: [] };
    const dropAt = new Set();
    for (const s of shops) if (s.bi >= 0) {
      const gone = strip[s.kind] || ['bed'], cells = new Set(s.cells.map(([x, y]) => key(x, y)));
      for (const o of map.objs) if (gone.includes(o.t) && cells.has(key(o.x, o.y))) { dropAt.add(o); occ.delete(key(o.x, o.y)); if (o.t === 'bed' && o.horiz) occ.delete(key(o.x + 1, o.y)); }
    }
    if (dropAt.size) map.objs = map.objs.filter((o) => !dropAt.has(o));
    // 6. furnish
    const place = (spec, ctx) => {
      const rots = spec.wall ? [0, 1, 2, 3] : [0, 1], cands = [];
      for (const [ax, ay] of ctx.anchors) for (const r of rots) {
        const fw = r & 1 ? spec.h : spec.w, fh = r & 1 ? spec.w : spec.h; let ok = true, inner = 0;
        for (let yy = 0; yy < fh && ok; yy++) for (let xx = 0; xx < fw; xx++) {
          const x = ax + xx, y = ay + yy;
          if (!ctx.free(x, y)) { ok = false; break; }
          if (ORTH.every(([dx, dy]) => ctx.inB(x + dx, y + dy))) inner++;
          if (spec.wall) { const back = r === 0 ? yy === 0 : r === 1 ? xx === fw - 1 : r === 2 ? yy === fh - 1 : xx === 0; if (back && !ctx.back(x, y, r)) { ok = false; break; } }
        }
        if (ok) cands.push({ x: ax, y: ay, r, fw, fh, inner, t: rng.next() });
      }
      if (!cands.length) return null;
      cands.sort((p, q) => (spec.wall ? 0 : q.inner - p.inner) || p.t - q.t);
      return cands[0];
    };
    const commit = (s, spec, c, yard) => {
      const p = { shop: s.id, k: spec.k, d: spec.d, x: c.x, y: c.y, w: spec.w, h: spec.h, r: c.r, fw: c.fw, fh: c.fh, floor: !!spec.floor, wall: !!spec.wall, yard, s: hsh(s.id + spec.k + c.x + ',' + c.y) % 997 };
      for (let yy = 0; yy < c.fh; yy++) for (let xx = 0; xx < c.fw; xx++) occ.add(key(c.x + xx, c.y + yy));
      props.push(p); (s.props || (s.props = [])).push(p); return p;
    };
    for (const s of shops) {
      if (s.bi < 0) continue;
      const bset = new Set(s.cells.map(([x, y]) => key(x, y))), inB = (x, y) => bset.has(key(x, y)), d = s.door;
      const ictx = {
        anchors: s.cells, inB,
        free: (x, y) => inB(x, y) && !occ.has(key(x, y)) && !keepOut.has(key(x, y)),
        back: (x, y, r) => { const [dx, dy] = ORTH[r]; return !inB(x + dx, y + dy) && !(x === d.x && y === d.y && dx === d.dx && dy === d.dy); },
      };
      for (const spec of INDOOR[s.kind] || []) { const c = place(spec, ictx); if (c) commit(s, spec, c, false); }
      // yard: ground cells touching this building
      const ring = new Map();
      for (const [x, y] of s.cells) for (const [dx, dy] of ORTH) { const X = x + dx, Y = y + dy; if (!inB(X, Y)) ring.set(key(X, Y), [X, Y]); }
      const yardOK = (x, y) => { const t = at(x, y); return (t === T.GRASS || t === T.GARDEN || t === T.FIELD) && !occ.has(key(x, y)) && !keepOut.has(key(x, y)) && !bldAt.has(key(x, y)); };
      const yctx = { anchors: [...ring.values()], inB: (x, y) => bldAt.has(key(x, y)), free: yardOK, back: (x, y, r) => { const [dx, dy] = ORTH[r]; return inB(x + dx, y + dy); } };
      for (const spec of YARD[s.kind] || []) { const c = place(spec, yctx); if (c) commit(s, spec, c, true); }
      // sign: beside the door on the wall when there is room, else straight out from the door
      const px = -d.dy, py = d.dx, E = [d.x + 0.5 + d.dx * 0.5, d.y + 0.5 + d.dy * 0.5], R = 0.5;
      const sides = rng.next() < 0.5 ? [1, -1] : [-1, 1]; let sg = null;
      for (const sd of sides) { const nx = d.x + px * sd, ny = d.y + py * sd; if (inB(nx, ny) && !bldAt.has(key(nx + d.dx, ny + d.dy)) && inB(nx + px * sd, ny + py * sd) === true) { sg = sd; break; } }
      if (sg === null) for (const sd of sides) { const nx = d.x + px * sd, ny = d.y + py * sd; if (inB(nx, ny) && !bldAt.has(key(nx + d.dx, ny + d.dy))) { sg = sd; break; } }
      s.sign = sg === null ? { x: E[0] + d.dx * 1.25, y: E[1] + d.dy * 1.25, r: R, wallX: E[0] + d.dx * 0.05, wallY: E[1] + d.dy * 0.05 }
        : { x: E[0] + d.dx * 0.6 + px * sg * 1.05, y: E[1] + d.dy * 0.6 + py * sg * 1.05, r: R, wallX: E[0] + px * sg * 1.05, wallY: E[1] + py * sg * 1.05 };
    }
    return { shops, props };
  }

  /* ------------------------------------------------------------------ apply to a generated town */
  const gridOf = new WeakMap();
  function apply(map) {
    if (!map || map.type !== 'town' || !map.buildings || map.shops) return map;
    const r = build(map);
    map.shops = r.shops; map.shopProps = r.props;
    for (const p of r.props) for (let yy = 0; yy < p.fh; yy++) for (let xx = 0; xx < p.fw; xx++) map.objs.push({ t: 'shopprop', x: p.x + xx, y: p.y + yy });
    return map;
  }
  const gen0 = DM.generate;
  DM.generate = function (type, size, seed) { const m = gen0.apply(this, arguments); try { if (m && m.type === 'town') apply(m); } catch (e) { console.error('shops', e); } return m; };

  function grid(map) {
    let G = gridOf.get(map); if (G) return G;
    G = new Int16Array(map.w * map.h).fill(-1);
    (map.shops || []).forEach((s, i) => { for (const [x, y] of s.cells) if (x >= 0 && y >= 0 && x < map.w && y < map.h) G[y * map.w + x] = i; });
    gridOf.set(map, G); return G;
  }
  function shopAt(map, fx, fy) {
    if (!map || !map.shops) return null;
    const x = Math.floor(fx), y = Math.floor(fy);
    if (x >= 0 && y >= 0 && x < map.w && y < map.h) { const i = grid(map)[y * map.w + x]; if (i >= 0) return map.shops[i]; }
    let best = null, bd = 1e9;
    for (const s of map.shops) if (s.sign) { const d = Math.hypot(fx - s.sign.x, fy - s.sign.y); if (d < s.sign.r + 0.15 && d < bd) { bd = d; best = s; } }
    return best;
  }
  function lights(map) {
    const out = [];
    for (const s of map.shops || []) {
      for (const p of s.props || []) {
        const L = LIGHT[p.k || p.d]; if (!L) continue;
        out.push(Object.assign({ x: p.x + p.fw / 2, y: p.y + p.fh / 2, k: p.k || p.d }, L));
      }
      if (s.sign) out.push({ x: s.sign.x, y: s.sign.y, r: 1.7, a: 0.6, glow: 0.28, flame: 0, col: '255,190,110', k: 'sign' });
    }
    return out;
  }
  const kindSet = (map, kind) => { const set = new Set(); for (const s of map.shops || []) if (s.kind === kind && s.bi >= 0) set.add(s.bi); return set; };

  /* ------------------------------------------------------------------ prop painters (unit cells, back = north) */
  const rr = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  const paint = (c, fill, lw, stroke) => { if (fill) { c.fillStyle = fill; c.fill(); } if (lw !== 0) { c.strokeStyle = stroke || INK; c.lineWidth = lw || 0.04; c.stroke(); } };
  const box = (c, x, y, w, h, fill, r) => { rr(c, x, y, w, h, r == null ? 0.06 : r); paint(c, fill); };
  const disc = (c, x, y, r, fill, lw) => { c.beginPath(); c.arc(x, y, r, 0, TAU); paint(c, fill, lw); };
  const rad = (c, x, y, r, stops) => { const g1 = c.createRadialGradient(x, y, 0, x, y, r); stops.forEach(([o, col]) => g1.addColorStop(o, col)); return g1; };
  const vr = (p, i) => ((p.s * 9301 + i * 49297) % 233280) / 233280;
  const COL = ['#3fbf7f', '#c04dcf', '#4da3e0', '#e0b73a', '#d9473f', '#7dd3c0'];
  const PAINT = {
    anvil(c) { box(c, 0.3, 0.6, 0.4, 0.26, '#3a3a40', 0.04); c.beginPath(); c.moveTo(0.14, 0.3); c.lineTo(0.62, 0.3); c.lineTo(0.94, 0.42); c.lineTo(0.62, 0.52); c.lineTo(0.6, 0.62); c.lineTo(0.2, 0.62); c.lineTo(0.28, 0.5); c.lineTo(0.14, 0.46); c.closePath(); paint(c, '#6b6f78'); c.fillStyle = 'rgba(255,255,255,.35)'; c.fillRect(0.18, 0.32, 0.42, 0.05); },
    forge(c) { box(c, 0.04, 0.03, 0.92, 0.9, '#6f6a64', 0.08); box(c, 0.2, 0.18, 0.6, 0.6, '#2a1a14', 0.06); disc(c, 0.5, 0.48, 0.3, rad(c, 0.5, 0.48, 0.3, [[0, '#ffe08a'], [0.45, '#f08a2a'], [1, '#8a2410']]), 0.02); c.fillStyle = '#ffd36b'; for (let i = 0; i < 6; i++) c.fillRect(0.3 + vr({ s: i * 13 }, 1) * 0.4, 0.3 + vr({ s: i * 7 }, 2) * 0.35, 0.04, 0.04); box(c, 0.78, 0.55, 0.16, 0.3, '#a07d4a', 0.03); },
    hearth(c) { box(c, 0.04, 0.03, 0.92, 0.9, '#8a5a44', 0.06); box(c, 0.2, 0.2, 0.6, 0.58, '#2a1a14', 0.05); c.strokeStyle = '#4a2c1a'; c.lineWidth = 0.1; c.lineCap = 'round'; c.beginPath(); c.moveTo(0.3, 0.62); c.lineTo(0.7, 0.5); c.moveTo(0.3, 0.5); c.lineTo(0.7, 0.64); c.stroke(); disc(c, 0.5, 0.56, 0.2, rad(c, 0.5, 0.56, 0.2, [[0, '#fff0a0'], [0.5, '#f5902e'], [1, 'rgba(200,60,20,.2)']]), 0); },
    weaponRack(c) { box(c, 0.08, 0.04, 0.84, 0.26, '#7a4a22', 0.04); c.lineCap = 'round'; for (let i = 0; i < 3; i++) { const x = 0.24 + i * 0.26; c.strokeStyle = INK; c.lineWidth = 0.1; c.beginPath(); c.moveTo(x, 0.2); c.lineTo(x, 0.85); c.stroke(); c.strokeStyle = '#c9ced6'; c.lineWidth = 0.06; c.stroke(); c.strokeStyle = '#6b3a18'; c.lineWidth = 0.07; c.beginPath(); c.moveTo(x - 0.1, 0.26); c.lineTo(x + 0.1, 0.26); c.stroke(); } },
    bar(c, p) { const w = p.w; box(c, 0.04, 0.05, w - 0.08, 0.25, '#5b3518', 0.1); for (let i = 0; i < w; i++) disc(c, 0.5 + i, 0.17, 0.11, '#8a5a2a', 0.025); box(c, 0.02, 0.38, w - 0.04, 0.54, '#7a4a22', 0.08); c.fillStyle = '#a06e3a'; c.fillRect(0.08, 0.44, w - 0.16, 0.14); c.strokeStyle = 'rgba(40,20,5,.35)'; c.lineWidth = 0.02; for (let i = 1; i < w * 3; i++) { c.beginPath(); c.moveTo(i / 3, 0.38); c.lineTo(i / 3, 0.92); c.stroke(); } for (let i = 0; i < w; i++) { disc(c, 0.28 + i, 0.5, 0.07, '#d8d8d0', 0.02); disc(c, 0.7 + i, 0.52, 0.06, '#cfa24a', 0.02); } },
    goodsShelf(c, p) { const w = p.w; box(c, 0.04, 0.04, w - 0.08, 0.55, '#8a5a2c', 0.05); for (let i = 0; i < w * 3; i++) { const k = i % 3; if (k === 0) box(c, 0.1 + i / 3, 0.1, 0.24, 0.2, '#b98a4a', 0.03); else if (k === 1) disc(c, 0.22 + i / 3, 0.2, 0.1, COL[(i + p.s) % 6], 0.025); else box(c, 0.12 + i / 3, 0.12, 0.2, 0.16, '#d8c8a0', 0.02); box(c, 0.1 + i / 3, 0.38, 0.22, 0.14, i % 2 ? '#9a6a38' : '#c8a060', 0.03); } },
    counter(c, p) { const w = p.w; box(c, 0.05, 0.16, w - 0.1, 0.7, '#7a4a22', 0.08); c.fillStyle = '#a56f3a'; c.fillRect(0.12, 0.22, w - 0.24, 0.22); disc(c, 0.4, 0.62, 0.09, '#e0b73a', 0.025); disc(c, 0.52, 0.66, 0.09, '#e0b73a', 0.025); box(c, w - 0.55, 0.52, 0.34, 0.2, '#e8dcc0', 0.03); },
    potionShelf(c, p) { const w = p.w; box(c, 0.04, 0.04, w - 0.08, 0.5, '#4a2e1a', 0.05); c.fillStyle = '#6a4228'; c.fillRect(0.08, 0.28, w - 0.16, 0.05); for (let i = 0; i < w * 3; i++) { const col = COL[(i * 7 + p.s) % 6], x = 0.2 + i / 3.05; disc(c, x, 0.22, 0.085, col, 0.02); disc(c, x, 0.43, 0.085, COL[(i * 5 + p.s + 2) % 6], 0.02); c.fillStyle = 'rgba(255,255,255,.55)'; c.fillRect(x - 0.03, 0.18, 0.025, 0.04); } },
    cauldron(c) { disc(c, 0.52, 0.55, 0.4, 'rgba(0,0,0,.28)', 0); disc(c, 0.5, 0.5, 0.4, '#2a2a30', 0.04); disc(c, 0.5, 0.5, 0.31, rad(c, 0.5, 0.5, 0.31, [[0, '#d6ffd2'], [0.5, '#6fe08f'], [1, '#2f8a55']]), 0.02); for (const [x, y, r] of [[0.42, 0.44, 0.05], [0.58, 0.55, 0.04], [0.5, 0.6, 0.035], [0.55, 0.38, 0.03]]) disc(c, x, y, r, 'rgba(230,255,230,.8)', 0.012); },
    orbTable(c) { disc(c, 0.52, 0.56, 0.42, 'rgba(0,0,0,.28)', 0); disc(c, 0.5, 0.5, 0.42, '#3b2a66', 0.04); c.strokeStyle = '#d4af37'; c.lineWidth = 0.04; c.beginPath(); c.arc(0.5, 0.5, 0.36, 0, TAU); c.stroke(); disc(c, 0.5, 0.5, 0.2, rad(c, 0.44, 0.44, 0.22, [[0, '#ffffff'], [0.45, '#b9a0ff'], [1, '#5a38b0']]), 0.025); c.fillStyle = '#fff'; for (const [x, y] of [[0.22, 0.3], [0.8, 0.7], [0.74, 0.24]]) { c.fillRect(x - 0.02, y - 0.04, 0.04, 0.08); c.fillRect(x - 0.04, y - 0.02, 0.08, 0.04); } },
    runes(c, p) { const R = 0.92; c.strokeStyle = 'rgba(190,150,255,.9)'; c.lineWidth = 0.05; c.beginPath(); c.arc(1, 1, R, 0, TAU); c.stroke(); c.lineWidth = 0.025; c.beginPath(); c.arc(1, 1, R - 0.14, 0, TAU); c.stroke(); c.beginPath(); for (let i = 0; i < 5; i++) { const a = -PI / 2 + i * 2 * PI * 2 / 5; c[i ? 'lineTo' : 'moveTo'](1 + Math.cos(a) * (R - 0.14), 1 + Math.sin(a) * (R - 0.14)); } c.closePath(); c.stroke(); c.fillStyle = 'rgba(120,70,200,.18)'; c.beginPath(); c.arc(1, 1, R, 0, TAU); c.fill(); },
    pew(c, p) { const w = p.w; box(c, 0.06, 0.28, w - 0.12, 0.44, '#9a6a3a', 0.05); c.fillStyle = '#6b4424'; c.fillRect(0.1, 0.28, w - 0.2, 0.09); c.strokeStyle = 'rgba(40,20,5,.4)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(0.1, 0.55); c.lineTo(w - 0.1, 0.55); c.stroke(); },
    horse(c, p) { const hs = ['#8a4e26', '#3a2a20', '#c9a679', '#6b6b70', '#a0522d'][p.s % 5]; box(c, 0.03, 0.03, 0.94, 1.94, '#e0c878', 0.04); c.strokeStyle = 'rgba(150,110,40,.55)'; c.lineWidth = 0.02; for (let i = 1; i < 14; i++) { c.beginPath(); c.moveTo(0.1, i * 0.14); c.lineTo(0.5 + (i % 3) * 0.12, i * 0.14 + 0.05); c.stroke(); } c.strokeStyle = '#6b4424'; c.lineWidth = 0.07; c.strokeRect(0.04, 0.04, 0.92, 1.92); c.beginPath(); c.ellipse(0.5, 1.18, 0.19, 0.46, 0, 0, TAU); paint(c, hs); c.beginPath(); c.ellipse(0.5, 0.58, 0.11, 0.2, 0, 0, TAU); paint(c, hs); c.strokeStyle = INK; c.lineWidth = 0.06; c.lineCap = 'round'; c.beginPath(); c.moveTo(0.5, 0.66); c.lineTo(0.5, 1.0); c.stroke(); c.beginPath(); c.moveTo(0.5, 1.6); c.quadraticCurveTo(0.58, 1.8, 0.46, 1.9); c.stroke(); disc(c, 0.43, 0.42, 0.025, '#000', 0); disc(c, 0.57, 0.42, 0.025, '#000', 0); },
    hay(c, p) { c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(0.17, 0.24, 0.76, 0.64); box(c, 0.12, 0.18, 0.76, 0.64, '#d9b84a', 0.05); c.strokeStyle = 'rgba(120,85,20,.6)'; c.lineWidth = 0.025; for (let i = 0; i < 7; i++) { c.beginPath(); c.moveTo(0.16 + i * 0.1, 0.2); c.lineTo(0.22 + i * 0.1, 0.8); c.stroke(); } c.strokeStyle = '#7a5a20'; c.lineWidth = 0.05; for (const x of [0.34, 0.66]) { c.beginPath(); c.moveTo(x, 0.18); c.lineTo(x, 0.82); c.stroke(); } },
    trough(c, p) { const w = p.w; box(c, 0.05, 0.2, w - 0.1, 0.6, '#6b4a2a', 0.07); box(c, 0.14, 0.3, w - 0.28, 0.4, '#3d6f94', 0.05); c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(0.3, 0.45); c.lineTo(0.7, 0.45); c.stroke(); },
    oven(c) { box(c, 0.04, 0.03, 0.92, 0.9, '#a2543a', 0.08); c.strokeStyle = 'rgba(60,20,10,.45)'; c.lineWidth = 0.02; for (let i = 1; i < 6; i++) { c.beginPath(); c.moveTo(0.06, i * 0.15); c.lineTo(0.94, i * 0.15); c.stroke(); } c.beginPath(); c.arc(0.5, 0.62, 0.3, PI, 0); c.lineTo(0.8, 0.85); c.lineTo(0.2, 0.85); c.closePath(); paint(c, rad(c, 0.5, 0.7, 0.35, [[0, '#ffd070'], [0.55, '#e8742a'], [1, '#2a1208']]), 0.035); },
    breadRack(c, p) { box(c, 0.08, 0.05, 0.84, 0.62, '#8a5a2c', 0.05); for (let i = 0; i < 4; i++) { c.beginPath(); c.ellipse(0.24 + (i % 2) * 0.36, 0.2 + ((i / 2) | 0) * 0.28, 0.15, 0.09, 0.3, 0, TAU); paint(c, i % 3 ? '#d99a4e' : '#c07a38', 0.025); } },
    sack(c, p) { c.fillStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.ellipse(0.55, 0.62, 0.34, 0.3, 0, 0, TAU); c.fill(); c.beginPath(); c.ellipse(0.5, 0.58, 0.33, 0.3, 0, 0, TAU); paint(c, '#cdb98b'); c.beginPath(); c.moveTo(0.4, 0.3); c.lineTo(0.46, 0.18); c.lineTo(0.56, 0.18); c.lineTo(0.62, 0.3); paint(c, '#bba577', 0.03); c.strokeStyle = '#6b4a2a'; c.lineWidth = 0.04; c.beginPath(); c.moveTo(0.43, 0.27); c.lineTo(0.59, 0.27); c.stroke(); },
    clothRack(c, p) { const w = p.w; box(c, 0.04, 0.05, w - 0.08, 0.62, '#6b4a2a', 0.05); const cl = ['#d1478a', '#2f9aa8', '#e0b73a', '#a02a3c', '#5a58c0', '#3f9a5a']; for (let i = 0; i < w * 3; i++) box(c, 0.1 + i / 3.05, 0.1, 0.26, 0.5, cl[(i + p.s) % 6], 0.1); c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 0.02; for (let i = 0; i < w * 3; i++) { c.beginPath(); c.moveTo(0.2 + i / 3.05, 0.14); c.lineTo(0.2 + i / 3.05, 0.56); c.stroke(); } },
    mannequin(c, p) { disc(c, 0.52, 0.56, 0.3, 'rgba(0,0,0,.25)', 0); c.beginPath(); c.ellipse(0.5, 0.52, 0.4, 0.22, 0, 0, TAU); paint(c, ['#d1478a', '#2f9aa8', '#a02a3c'][p.s % 3]); disc(c, 0.5, 0.5, 0.12, '#d8b88a', 0.03); c.strokeStyle = '#fff'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(0.22, 0.52); c.lineTo(0.78, 0.52); c.stroke(); },
    displayCase(c, p) { const w = p.w; box(c, 0.04, 0.12, w - 0.08, 0.76, '#3a3a44', 0.06); box(c, 0.1, 0.18, w - 0.2, 0.64, 'rgba(160,220,240,.85)', 0.04); for (let i = 0; i < w * 2; i++) { const x = 0.28 + i * 0.5, col = ['#ff5a7a', '#5ac8ff', '#ffd45a', '#7affb0'][(i + p.s) % 4]; c.beginPath(); c.moveTo(x, 0.34); c.lineTo(x + 0.11, 0.46); c.lineTo(x, 0.62); c.lineTo(x - 0.11, 0.46); c.closePath(); paint(c, col, 0.025); } c.fillStyle = 'rgba(255,255,255,.6)'; c.fillRect(0.16, 0.2, w - 0.5, 0.05); },
    strongbox(c) { box(c, 0.14, 0.2, 0.72, 0.6, '#4a4a54', 0.06); c.fillStyle = '#d4af37'; c.fillRect(0.14, 0.45, 0.72, 0.08); disc(c, 0.5, 0.5, 0.07, '#d4af37', 0.025); },
    bench(c, p) { const w = p.w; box(c, 0.06, 0.3, w - 0.12, 0.4, '#8a5a2c', 0.05); c.strokeStyle = 'rgba(40,20,5,.4)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(0.1, 0.5); c.lineTo(w - 0.1, 0.5); c.stroke(); },
    coal(c, p) { c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); c.ellipse(0.52, 0.58, 0.38, 0.3, 0, 0, TAU); c.fill(); for (let i = 0; i < 9; i++) { const a = vr(p, i) * TAU, r = vr(p, i + 9) * 0.26; disc(c, 0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r * 0.8, 0.09 + vr(p, i + 3) * 0.04, i % 3 ? '#2b2b30' : '#4a4a52', 0.02); } disc(c, 0.52, 0.46, 0.04, '#e8742a', 0); },
    planter(c, p) { box(c, 0.1, 0.2, 0.8, 0.6, '#7a4a22', 0.06); for (let i = 0; i < 6; i++) disc(c, 0.22 + (i % 3) * 0.28, 0.35 + ((i / 3) | 0) * 0.28, 0.14, ['#3f9a4a', '#2f7a3a', '#58b560'][i % 3], 0.02); for (let i = 0; i < 4; i++) disc(c, 0.25 + vr(p, i) * 0.5, 0.3 + vr(p, i + 4) * 0.4, 0.04, ['#ff7aa8', '#ffe066', '#c58aff', '#fff'][i], 0); },
  };

  /* ------------------------------------------------------------------ sign icons (drawn in a -1..1 box) */
  const fillInk = (c, fill) => { c.fillStyle = fill; c.fill(); c.strokeStyle = INK; c.lineWidth = 0.11; c.lineJoin = 'round'; c.stroke(); };
  const ICON = {
    mug(c) { rr(c, -0.55, -0.45, 0.95, 1.15, 0.14); fillInk(c, CREAM); c.strokeStyle = INK; c.lineWidth = 0.28; c.beginPath(); c.arc(0.42, 0.1, 0.3, -1.3, 1.3); c.stroke(); c.strokeStyle = CREAM; c.lineWidth = 0.1; c.stroke(); c.fillStyle = '#e8a53a'; c.fillRect(-0.4, -0.15, 0.65, 0.7); for (const x of [-0.4, -0.05, 0.3]) { c.beginPath(); c.arc(x, -0.5, 0.2, 0, TAU); fillInk(c, '#fff'); } },
    anvil(c) { c.beginPath(); [[-0.85, -0.4], [0.5, -0.4], [0.95, -0.15], [0.5, 0], [0.38, 0], [0.45, 0.3], [0.75, 0.6], [-0.75, 0.6], [-0.45, 0.3], [-0.45, 0], [-0.85, 0]].forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x, y)); c.closePath(); fillInk(c, CREAM); },
    sack(c) { c.beginPath(); c.arc(0, 0.2, 0.68, 0, TAU); fillInk(c, CREAM); c.beginPath(); c.moveTo(-0.3, -0.35); c.lineTo(-0.38, -0.8); c.lineTo(0.38, -0.8); c.lineTo(0.3, -0.35); c.closePath(); fillInk(c, CREAM); c.strokeStyle = INK; c.lineWidth = 0.14; c.beginPath(); c.moveTo(-0.34, -0.42); c.lineTo(0.34, -0.42); c.stroke(); },
    flask(c) { c.beginPath(); c.arc(0, 0.28, 0.58, 0, TAU); fillInk(c, CREAM); rr(c, -0.2, -0.8, 0.4, 0.62, 0.05); fillInk(c, CREAM); c.fillStyle = '#58d07a'; c.beginPath(); c.arc(0, 0.28, 0.46, 0, PI); c.fill(); c.fillStyle = INK; c.fillRect(-0.23, -0.9, 0.46, 0.14); },
    star(c) { c.beginPath(); for (let i = 0; i < 10; i++) { const a = -PI / 2 + i * PI / 5, r = i % 2 ? 0.4 : 0.95; c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); fillInk(c, CREAM); },
    sun(c) { c.strokeStyle = INK; c.lineWidth = 0.34; c.lineCap = 'round'; for (let i = 0; i < 8; i++) { const a = i * PI / 4; c.beginPath(); c.moveTo(Math.cos(a) * 0.62, Math.sin(a) * 0.62); c.lineTo(Math.cos(a) * 0.92, Math.sin(a) * 0.92); c.stroke(); } c.strokeStyle = CREAM; c.lineWidth = 0.14; for (let i = 0; i < 8; i++) { const a = i * PI / 4; c.beginPath(); c.moveTo(Math.cos(a) * 0.62, Math.sin(a) * 0.62); c.lineTo(Math.cos(a) * 0.92, Math.sin(a) * 0.92); c.stroke(); } c.beginPath(); c.arc(0, 0, 0.5, 0, TAU); fillInk(c, CREAM); },
    shoe(c) { c.lineCap = 'butt'; c.strokeStyle = INK; c.lineWidth = 0.5; c.beginPath(); c.arc(0, 0.08, 0.58, 0.8 * PI, 2.2 * PI); c.stroke(); c.strokeStyle = CREAM; c.lineWidth = 0.3; c.stroke(); c.fillStyle = INK; for (const a of [0.95, 1.2, 1.5, 1.8, 2.05]) { c.beginPath(); c.arc(Math.cos(a * PI) * 0.58, 0.08 + Math.sin(a * PI) * 0.58, 0.05, 0, TAU); c.fill(); } },
    loaf(c) { c.beginPath(); c.ellipse(0, 0.1, 0.88, 0.52, 0, 0, TAU); fillInk(c, CREAM); c.strokeStyle = '#a05a20'; c.lineWidth = 0.12; c.lineCap = 'round'; for (const x of [-0.4, 0, 0.4]) { c.beginPath(); c.moveTo(x - 0.1, -0.12); c.lineTo(x + 0.1, 0.3); c.stroke(); } },
    spool(c) { rr(c, -0.4, -0.5, 0.8, 1.0, 0.04); fillInk(c, '#f06aa8'); rr(c, -0.6, -0.78, 1.2, 0.3, 0.08); fillInk(c, CREAM); rr(c, -0.6, 0.48, 1.2, 0.3, 0.08); fillInk(c, CREAM); c.strokeStyle = 'rgba(255,255,255,.6)'; c.lineWidth = 0.06; for (let i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(-0.4, i * 0.18); c.lineTo(0.4, i * 0.18 + 0.1); c.stroke(); } },
    gem(c) { c.beginPath(); [[-0.8, -0.25], [-0.42, -0.72], [0.42, -0.72], [0.8, -0.25], [0, 0.85]].forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](x, y)); c.closePath(); fillInk(c, CREAM); c.strokeStyle = INK; c.lineWidth = 0.07; c.beginPath(); c.moveTo(-0.8, -0.25); c.lineTo(0.8, -0.25); c.moveTo(-0.42, -0.72); c.lineTo(-0.2, -0.25); c.lineTo(0, 0.85); c.moveTo(0.42, -0.72); c.lineTo(0.2, -0.25); c.lineTo(0, 0.85); c.stroke(); },
    shield(c) { c.beginPath(); c.moveTo(-0.7, -0.72); c.lineTo(0.7, -0.72); c.lineTo(0.7, 0.05); c.quadraticCurveTo(0.7, 0.55, 0, 0.92); c.quadraticCurveTo(-0.7, 0.55, -0.7, 0.05); c.closePath(); fillInk(c, CREAM); c.strokeStyle = INK; c.lineWidth = 0.14; c.beginPath(); c.moveTo(0, -0.6); c.lineTo(0, 0.75); c.moveTo(-0.55, -0.12); c.lineTo(0.55, -0.12); c.stroke(); },
    coin(c) { c.beginPath(); c.arc(0, 0, 0.78, 0, TAU); fillInk(c, CREAM); c.strokeStyle = INK; c.lineWidth = 0.08; c.beginPath(); c.arc(0, 0, 0.55, 0, TAU); c.stroke(); c.lineWidth = 0.16; c.lineCap = 'round'; c.beginPath(); c.moveTo(0, -0.3); c.lineTo(0, 0.3); c.stroke(); },
  };
  function plaque(c, cx, cy, R, col, icon) {
    c.save(); c.translate(cx, cy);
    c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.arc(R * 0.1, R * 0.16, R, 0, TAU); c.fill();
    c.beginPath(); c.arc(0, 0, R, 0, TAU); c.fillStyle = mix(col, -0.2); c.fill(); c.lineWidth = R * 0.12; c.strokeStyle = INK; c.stroke();
    c.beginPath(); c.arc(0, 0, R * 0.86, 0, TAU); c.lineWidth = R * 0.07; c.strokeStyle = CREAM; c.stroke();
    c.save(); c.scale(R * 0.58, R * 0.58); if (ICON[icon]) ICON[icon](c); c.restore();
    c.restore();
  }

  /* ------------------------------------------------------------------ drawing the overlay */
  function drawShops(c, map, cp) {
    const shops = map.shops || []; if (!shops.length) return;
    // 1. floor tint, one union path per shop so seams don't double-blend
    const ART = DM.ShopsArt;
    for (const s of shops) if (s.bi >= 0) {
      let done = false;
      if (ART) { try { ART.floor(c, s, cp); ART.decals(c, s, cp); done = true; } catch (e) { console.error('shops-art floor', e); } }
      if (!done) { c.fillStyle = rgba(s.col, 0.3); c.beginPath(); for (const [x, y] of s.cells) c.rect(x * cp, y * cp, cp, cp); c.fill(); }
    }
    // 2. props: floor decals, painters, then decor-system props
    const items = [];
    const props = (map.shopProps || []).slice().sort((a, b) => (b.floor ? 1 : 0) - (a.floor ? 1 : 0) || a.y - b.y);
    for (const p of props.filter((q) => q.floor).concat(props.filter((q) => !q.floor))) {
      if (p.d) { items.push({ id: 'sp' + items.length, kind: p.d, x: p.x, y: p.y, rot: p.r, s: p.s }); continue; }
      if (ART && ART.has(p.k)) { try { if (ART.drawProp(c, cp, p)) continue; } catch (e) { console.error('shops-art prop', e); } }
      const f = PAINT[p.k]; if (!f) continue;
      c.save(); c.translate((p.x + p.fw / 2) * cp, (p.y + p.fh / 2) * cp); c.rotate(p.r * PI / 2); c.scale(cp, cp); c.translate(-p.w / 2, -p.h / 2); c.lineJoin = 'round';
      if (!p.floor) { c.fillStyle = 'rgba(0,0,0,.18)'; rr(c, 0.08, 0.1, p.w - 0.12, p.h - 0.12, 0.1); c.fill(); }
      try { f(c, p); } catch (e) { /* skip a broken prop */ }
      c.restore();
    }
    if (items.length && DM.Decor && DM.Decor.draw) { try { DM.Decor.draw(c, cp, items); } catch (e) { console.error(e); } }
    if (ART) for (const p of props) if (p.d === 'table') { try { ART.tableTop(c, cp, p); } catch (e) { console.error(e); } }
    // 3. coloured wall trim on the shop's outer edges (door edge left open)
    for (const s of shops) if (s.bi >= 0) {
      const set = new Set(s.cells.map(([x, y]) => key(x, y))), d = s.door, segs = [];
      for (const [x, y] of s.cells) for (const [dx, dy] of ORTH) {
        if (set.has(key(x + dx, y + dy)) || (x === d.x && y === d.y && dx === d.dx && dy === d.dy)) continue;
        segs.push(dx === 0 ? [x, y + (dy > 0 ? 1 : 0), x + 1, y + (dy > 0 ? 1 : 0)] : [x + (dx > 0 ? 1 : 0), y, x + (dx > 0 ? 1 : 0), y + 1]);
      }
      c.lineCap = 'butt'; c.beginPath(); for (const q of segs) { c.moveTo(q[0] * cp, q[1] * cp); c.lineTo(q[2] * cp, q[3] * cp); }
      c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = cp * 0.2; c.stroke();
      c.strokeStyle = s.col; c.lineWidth = cp * 0.13; c.stroke();
    }
    // 4. door awnings
    for (const s of shops) if (s.bi >= 0) {
      const d = s.door, px = -d.dy, py = d.dx, E = [d.x + 0.5 + d.dx * 0.5, d.y + 0.5 + d.dy * 0.5], N = 5;
      const P = (a, b) => [(E[0] + d.dx * b + px * a) * cp, (E[1] + d.dy * b + py * a) * cp];
      c.save(); c.translate(cp * 0.05, cp * 0.08); c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); [P(-0.55, 0), P(0.55, 0), P(0.46, 0.5), P(-0.46, 0.5)].forEach((q, i) => c[i ? 'lineTo' : 'moveTo'](q[0], q[1])); c.closePath(); c.fill(); c.restore();
      for (let i = 0; i < N; i++) {
        const a0 = -0.55 + i * 1.1 / N, a1 = a0 + 1.1 / N, k0 = a0 * 0.84 / 1, k1 = a1 * 0.84;
        c.beginPath(); [P(a0, 0), P(a1, 0), P(k1, 0.5), P(k0, 0.5)].forEach((q, j) => c[j ? 'lineTo' : 'moveTo'](q[0], q[1])); c.closePath();
        c.fillStyle = i % 2 ? '#f4ead0' : s.col; c.fill();
      }
      c.beginPath(); [P(-0.55, 0), P(0.55, 0), P(0.46, 0.5), P(-0.46, 0.5)].forEach((q, i) => c[i ? 'lineTo' : 'moveTo'](q[0], q[1])); c.closePath(); c.strokeStyle = INK; c.lineWidth = cp * 0.04; c.stroke();
    }
    // 5. signs (building signs hang from a bracket; stalls just get a badge)
    for (const s of shops) {
      if (!s.sign) continue; const R = s.sign.r * cp;
      if (s.sign.wallX !== undefined) { c.strokeStyle = INK; c.lineWidth = cp * 0.06; c.lineCap = 'round'; c.beginPath(); c.moveTo(s.sign.wallX * cp, s.sign.wallY * cp); c.lineTo(s.sign.x * cp, s.sign.y * cp); c.stroke(); }
      plaque(c, s.sign.x * cp, s.sign.y * cp, R, s.col, s.icon);
    }
  }
  function drawLabels(c, map, cp) {
    const fs0 = Math.max(cp * 0.5, 9);
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
    for (const s of map.shops || []) {
      const text = s.stall ? s.name.replace(/^.*?'s /, '') : s.name, words = text.split(' '), wide = (s.bw + 1) * cp; let lines = [text];
      c.font = `700 ${fs0}px system-ui, sans-serif`;
      if (c.measureText(text).width > wide && words.length > 1) { const m = Math.ceil(words.length / 2); lines = [words.slice(0, m).join(' '), words.slice(m).join(' ')]; }
      const lh = fs0 * 1.12, hh = lines.length * lh + fs0 * 0.5, ww = Math.max(...lines.map((l) => c.measureText(l).width)) + fs0 * 0.8;
      const x = s.cx * cp, y = (s.stall ? s.sign.y - 0.85 : s.cy) * cp;
      c.fillStyle = 'rgba(15,10,6,.82)'; rr(c, x - ww / 2, y - hh / 2, ww, hh, fs0 * 0.35); c.fill();
      c.strokeStyle = s.col; c.lineWidth = Math.max(1.5, cp * 0.06); c.stroke();
      c.fillStyle = '#fff3d0'; lines.forEach((l, i) => c.fillText(l, x, y + (i - (lines.length - 1) / 2) * lh));
    }
  }

  /* ------------------------------------------------------------------ UI: canvases, labels button, info card */
  const N = { api: null, canvas: null, lbl: null, mode: 'off', card: null, cardT: 0 };
  const MODES = ['off', 'dm', 'all'], MODE_TXT = { off: '🏪 Labels: off', dm: '🏪 Labels: DM', all: '🏪 Labels: all' };
  N.mode = 'off';
  const isTown = () => !!(N.api && N.api.map && N.api.map.type === 'town' && N.api.map.shops);
  const labelsVisible = () => isTown() && (N.mode === 'all' || (N.mode === 'dm' && N.api.ROLE === 'dm' && !N.api.pv()));
  function syncBtns() {
    for (const id of ['btnShopLbl', 'tvShopLbl']) {
      const b = document.getElementById(id); if (!b) continue;
      b.style.display = isTown() ? '' : 'none'; b.textContent = MODE_TXT[N.mode]; b.setAttribute('aria-pressed', String(N.mode !== 'off'));
      b.title = 'Shop name labels: off, DM view only, or DM + players/TV';
    }
  }
  function redraw() {
    const api = N.api, c = N.canvas; if (!api || !c) return;
    const map = api.map, info = api.info, on = isTown() && info;
    c.style.display = on ? '' : 'none';
    if (on) {
      if (c.width !== info.W || c.height !== info.H) { c.width = info.W; c.height = info.H; }
      c.style.width = info.W + 'px'; c.style.height = info.H + 'px';
      const x = c.getContext('2d'), t0 = performance.now(); x.clearRect(0, 0, c.width, c.height); drawShops(x, map, info.cp); N.lastMs = performance.now() - t0;
    }
    redrawLabels(); syncBtns();
  }
  function redrawLabels() {
    const api = N.api; if (!api) return;
    if (!N.lbl) { const l = (N.lbl = document.createElement('canvas')); l.id = 'cShopLbl'; l.setAttribute('aria-hidden', 'true'); api.stage.insertBefore(l, api.tokLayer); }
    const l = N.lbl, info = api.info, on = labelsVisible() && info;
    l.style.display = on ? '' : 'none';
    if (!on) return;
    if (l.width !== info.W || l.height !== info.H) { l.width = info.W; l.height = info.H; }
    l.style.width = info.W + 'px'; l.style.height = info.H + 'px';
    const x = l.getContext('2d'); x.clearRect(0, 0, l.width, l.height); drawLabels(x, api.map, info.cp);
  }
  function setMode(m) {
    N.mode = MODES.includes(m) ? m : 'off';
    try { localStorage.setItem('mf.shoplabels', N.mode); } catch (e) { /* private mode */ }
    redrawLabels(); syncBtns();
    if (N.api && N.api.ROLE === 'dm') N.api.publish(true);
  }
  function hideCard() { clearTimeout(N.cardT); if (N.card) N.card.classList.remove('on'); }
  function showCard(s) {
    if (!N.card) { const d = (N.card = document.createElement('div')); d.id = 'shopCard'; d.setAttribute('role', 'status'); N.api.vp.appendChild(d); d.addEventListener('pointerdown', (e) => { e.stopPropagation(); hideCard(); }); }
    const cv = document.createElement('canvas'); cv.width = cv.height = 96; plaque(cv.getContext('2d'), 48, 48, 44, s.col, s.icon);
    N.card.innerHTML = ''; const img = new Image(); img.src = cv.toDataURL(); img.alt = ''; img.width = img.height = 48;
    const t = document.createElement('div'); t.className = 'sc-t';
    const nm = document.createElement('b'); nm.textContent = s.name;
    const ty = document.createElement('span'); ty.textContent = s.label;
    const ow = document.createElement('i'); ow.textContent = `${s.ownerRole}: ${s.owner}`;
    const st = document.createElement('small'); st.textContent = s.stock;
    t.append(nm, ty, ow, st); N.card.append(img, t); N.card.classList.add('on');
    clearTimeout(N.cardT); N.cardT = setTimeout(hideCard, 9000);
  }

  DM.ext = DM.ext || [];
  DM.ext.push({
    name: 'shops',
    init(api) {
      N.api = api;
      const c = (N.canvas = document.createElement('canvas')); c.id = 'cShops'; DM.soft(c); c.setAttribute('aria-hidden', 'true'); c.style.display = 'none';
      api.stage.insertBefore(c, api.tokLayer);
      if (api.ROLE === 'dm') {
        try { N.mode = localStorage.getItem('mf.shoplabels') || 'off'; if (!MODES.includes(N.mode)) N.mode = 'off'; } catch (e) { N.mode = 'off'; }
        const mk = (id) => { const b = document.createElement('button'); b.id = id; b.className = 'toggle'; b.addEventListener('click', () => setMode(MODES[(MODES.indexOf(N.mode) + 1) % 3])); return b; };
        const a = document.getElementById('btnNames'); if (a && a.parentNode) a.parentNode.insertBefore(mk('btnShopLbl'), a.nextSibling);
        const t = document.getElementById('tvGrid'); if (t && t.parentNode) t.parentNode.insertBefore(mk('tvShopLbl'), t.nextSibling);
      }
      syncBtns();
    },
    onMapLoad() { hideCard(); redraw(); },
    onRecover() { redraw(); },
    onModeChange() { redrawLabels(); },
    onBuildState(st) { st.shopLabels = N.mode; },
    onRemoteState(m) { if (N.api && N.api.ROLE !== 'dm' && MODES.includes(m.shopLabels) && m.shopLabels !== N.mode) { N.mode = m.shopLabels; redrawLabels(); } },
    onTap(p) {
      const api = N.api;
      if (!api || api.ROLE !== 'dm' || !isTown()) return false;
      const [fx, fy] = api.toCell(p.x, p.y), s = shopAt(api.map, fx, fy);
      if (s) showCard(s); else hideCard();
      return false; // never consume: double-tap zoom and token deselect keep working
    },
    onExport(x, info) {
      if (!isTown()) return;
      if (N.canvas && N.canvas.width) x.drawImage(N.canvas, 0, 0, info.W, info.H);
      if (N.mode !== 'off' && N.api.ROLE === 'dm' && N.lbl && N.lbl.width) { const l = N.lbl; if (l.style.display !== 'none') x.drawImage(l, 0, 0, info.W, info.H); }
    },
  });
  DM.Shops = { TYPES, build, apply, shopAt, lights, kindSet, plaque, state: N, setMode, redraw, hideCard, showCard };
})(typeof window !== 'undefined' ? window : globalThis);
