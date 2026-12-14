/* MapForge – drawn rooms: carve new rooms / corridors / floor into the map, open doors, and remove them again.
 *
 *   The edits are stored as a short list of operations applied over the seeded map (never a tile dump):
 *     ['r',x,y,w,h]                 rectangle (dungeon/cave: room; forest: clearing; town: wooden building)
 *     ['c',x0,y0,x1,y1,width,v]     L-shaped corridor/trail (v 0: horizontal leg first, 1: vertical first), width 1 or 2
 *     ['f',[x,y,x,y,...]]           freeform floor squares
 *     ['e',[x,y,...]]               squares reverted to the generated map
 *     ['x',[x,y,...]]               squares erased from the map (freeform): dungeon/cave floor -> rock, forest clearings/trails -> trees, town lanes -> grass, yards -> thicket
 *     ['w',x,y,w,h]                 same, for a rectangle (Erase box)
 *     ['p',[x,y,...]]               generated path squares taken off the map (Eraser brush): trail/lane/road -> the terrain around it (grass, trees, fields), bridge -> water, dungeon corridor floor (outside every room) -> rock
 *     ['d',x,y,dx,dy,kind]          door on the edge between (x,y) and (x+dx,y+dy), dx,dy in {(1,0),(0,1)}; kind door|locked|arch|none
 *   apply() resets the map to its generated tiles/doors and replays the list, so undo/redo, saved maps, reload and the
 *   player/TV view all just carry the list. The base layer is re-rendered after a change (cached by tile hash). */
(function (g) {
  'use strict';
  const DM = g.DM, T = DM.T;
  const R = (DM.Rooms = { edits: [], map: null, api: null, busy: false, sigStr: '', cells: 0 });
  const MAX_OPS = 400, MAX_CELLS = 6000;
  const under = (m) => m.type === 'dungeon' || m.type === 'cave';
  const OUT = new Set([T.TREE, T.ROCK, T.FENCE]);

  /* ------------------------------------------------------------------ geometry */
  const clampI = (v, a, b) => Math.max(a, Math.min(b, v));
  function corridorCells(x0, y0, x1, y1, w, v) {
    const out = [], seen = new Set(), put = (x, y) => { const k = y * 4096 + x; if (!seen.has(k)) { seen.add(k); out.push([x, y]); } };
    const sx = Math.sign(x1 - x0) || 1, sy = Math.sign(y1 - y0) || 1, leg = [];
    if (!v) { for (let x = x0; x !== x1 + sx; x += sx) leg.push([x, y0, 1]); for (let y = y0 + sy; y !== y1 + sy; y += sy) leg.push([x1, y, 0]); }
    else { for (let y = y0; y !== y1 + sy; y += sy) leg.push([x0, y, 0]); for (let x = x0 + sx; x !== x1 + sx; x += sx) leg.push([x, y1, 1]); }
    if (x0 === x1 && y0 === y1) leg.length = 1;
    for (const [x, y, horiz] of leg) { put(x, y); if (w > 1) { if (horiz) put(x, y + 1); else put(x + 1, y); } }
    return { cells: out, path: leg };
  }
  R.corridorCells = corridorCells;
  R.canon = (x, y, dx, dy) => canon(x, y, dx, dy);
  const rectCells = (x, y, w, h) => { const o = []; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) o.push([x + i, y + j]); return o; };
  R.rectCells = rectCells;
  const discCells = (cx, cy, r) => { const o = []; for (let y = Math.floor(cy - r); y <= Math.floor(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.floor(cx + r); x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) o.push([x, y]); return o; };
  R.discCells = discCells;

  /* ------------------------------------------------------------------ applying */
  const canon = (x, y, dx, dy) => (dx < 0 || dy < 0 ? [x + dx, y + dy, -dx, -dy] : [x, y, dx, dy]);
  const sameEdge = (d, x, y, dx, dy) => (d.x === x && d.y === y && d.dx === dx && d.dy === dy) || (d.x + d.dx === x && d.y + d.dy === y && -d.dx === dx && -d.dy === dy)
    || (d.x === x + dx && d.y === y + dy && d.dx === -dx && d.dy === -dy);
  function ensureBase(map) {
    if (map._base && map._base.length === map.tiles.length) return;
    map._base = map.tiles.slice(); map._baseDoors = (map.doors || []).slice(); map._baseBuildings = (map.buildings || []).slice(); map._baseObjs = (map.objs || []).slice();
  }
  function valueFor(map, kind) { // tile written by an op of this kind (null = none)
    if (under(map)) return T.FLOOR;
    if (map.type === 'forest') return kind === 'c' ? T.PATH : T.GRASS;
    return kind === 'r' ? T.WBLD : kind === 'c' ? T.PATH : T.GRASS; // town
  }
  function carvable(map, t, kind) {
    if (under(map)) return t === T.ROCK;
    if (map.type === 'forest') return OUT.has(t) || (kind === 'c' && t === T.GRASS);
    if (kind === 'r') return OUT.has(t) || t === T.GRASS || t === T.FIELD || t === T.GARDEN || t === T.PATH;
    return OUT.has(t) || (kind === 'c' && (t === T.GRASS || t === T.FIELD || t === T.GARDEN));
  }
  // what an erased square turns into (null = left alone): solid rock underground, forest outdoors, grass for town lanes, thicket for town yards. Water, bridges, fences and buildings stay.
  function wipeTile(map, t) {
    if (under(map)) return t === T.FLOOR || t === T.WATER ? T.ROCK : null;
    if (t === T.BRIDGE) return T.WATER; // a bridge is cleared back to the stream
    if (map.type === 'forest') return t === T.GRASS || t === T.PATH || t === T.FIELD || t === T.GARDEN || t === T.FLOOR ? T.TREE : null;
    return t === T.PATH || t === T.COBBLE ? T.GRASS : t === T.GRASS || t === T.FIELD || t === T.GARDEN ? T.TREE : null; // town
  }
  // path squares the Eraser brush can take off: outdoor trail/lane/road/bridge tiles; in a dungeon the floor outside every room (corridors, incl. drawn ones). Caves have no
  // corridor/room distinction, so cave passages go with Erase / Erase box.
  const inRoom = (map, x, y) => { for (const r of map.rooms || []) if (x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h) return true; for (const r of map.newRooms || []) if (x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h) return true; return false; };
  function pathKind(map, t, x, y) {
    if (map.type === 'cave') return false;
    if (map.type === 'dungeon') return t === T.FLOOR && !inRoom(map, x, y);
    return t === T.PATH || t === T.COBBLE || t === T.BRIDGE;
  }
  R.isPathCell = (x, y) => { const m = R.map; if (!m || x < 1 || y < 1 || x > m.w - 2 || y > m.h - 2) return false; return pathKind(m, m.tiles[y * m.w + x], x, y); };
  // the terrain a removed outdoor path square becomes: the commonest of grass / trees / field / garden around it (nearest ring that has any)
  function around(map, snap, x, y) {
    const W = map.w, H = map.h, ORD = [T.GRASS, T.TREE, T.FIELD, T.GARDEN];
    for (let r = 1; r <= 6; r++) {
      const n = [0, 0, 0, 0];
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const k = ORD.indexOf(snap[yy * W + xx]); if (k >= 0) n[k]++;
      }
      let b = -1; for (let k = 0; k < 4; k++) if (n[k] && (b < 0 || n[k] > n[b])) b = k;
      if (b >= 0) return ORD[b];
    }
    return T.GRASS;
  }
  function applyOps(map, edits) {
    ensureBase(map);
    const W = map.w, H = map.h, tiles = map.tiles;
    tiles.set(map._base); map.objs = (map._baseObjs || map.objs || []).slice(); map.doors = map._baseDoors.slice(); map.buildings = map._baseBuildings.slice(); map.extraBuildings = []; map.newRooms = [];
    const walk = (x, y) => x >= 0 && y >= 0 && x < W && y < H && DM.walkable(map, x, y);
    const set = (x, y, kind) => {
      if (x < 1 || y < 1 || x > W - 2 || y > H - 2) return false;
      const i = y * W + x; if (!carvable(map, tiles[i], kind)) return false;
      tiles[i] = valueFor(map, kind); return true;
    };
    const setDoor = (x, y, dx, dy, kind) => {
      [x, y, dx, dy] = canon(x, y, dx, dy);
      map.doors = map.doors.filter((d) => !sameEdge(d, x, y, dx, dy));
      if (kind !== 'none') map.doors.push({ x, y, dx, dy, kind });
    };
    const wipe = (x, y) => { if (x < 1 || y < 1 || x > W - 2 || y > H - 2) return; const i = y * W + x, v = wipeTile(map, tiles[i]); if (v !== null) tiles[i] = v; };
    for (const op of edits) {
      const k = op[0];
      if (k === 'p') { // Eraser brush on generated paths
        const a = op[1], snap = tiles.slice();
        for (let i = 0; i < a.length; i += 2) {
          const x = a[i], y = a[i + 1]; if (x < 1 || y < 1 || x > W - 2 || y > H - 2) continue;
          const j = y * W + x, t = tiles[j]; if (!pathKind(map, t, x, y)) continue;
          tiles[j] = under(map) ? T.ROCK : t === T.BRIDGE ? T.WATER : around(map, snap, x, y);
        }
      }
      else if (k === 'x') { const a = op[1]; for (let i = 0; i < a.length; i += 2) wipe(a[i], a[i + 1]); }
      else if (k === 'w') { const [, x, y, w, h] = op; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) wipe(x + i, y + j); }
      else if (k === 'r') {
        const [, x, y, w, h] = op; for (const [cx, cy] of rectCells(x, y, w, h)) set(cx, cy, 'r');
        if (under(map) && w >= 3 && h >= 3) map.newRooms.push({ x, y, w, h });
      } else if (k === 'f') { const a = op[1]; for (let i = 0; i < a.length; i += 2) set(a[i], a[i + 1], 'f'); }
      else if (k === 'e') { const a = op[1]; for (let i = 0; i < a.length; i += 2) { const x = a[i], y = a[i + 1]; if (x >= 0 && y >= 0 && x < W && y < H) tiles[y * W + x] = map._base[y * W + x]; } }
      else if (k === 'c') {
        const [, x0, y0, x1, y1, w, v] = op, { cells, path } = corridorCells(x0, y0, x1, y1, w, v);
        for (const [cx, cy] of cells) set(cx, cy, 'c');
        if (path.length >= 2) { // open a way through a thin wall to the next floor, with a door where the corridor meets it
          const ends = [[path[path.length - 1], path[path.length - 1][2] ? [Math.sign(x1 - x0) || 1, 0] : [0, Math.sign(y1 - y0) || 1]], [path[0], null]];
          const first = path[0], second = path[1], dir0 = [first[0] - second[0], first[1] - second[1]];
          ends[1][1] = dir0;
          for (const [e, d] of ends) {
            if (!d || (!d[0] && !d[1])) continue;
            const ex = e[0], ey = e[1]; let hit = 0;
            for (let s = 1; s <= 3; s++) { const cx = ex + d[0] * s, cy = ey + d[1] * s; if (cx < 1 || cy < 1 || cx > W - 2 || cy > H - 2) break; if (walk(cx, cy) && DM.walkable(map, cx, cy)) { hit = s; break; } if (tiles[cy * W + cx] !== T.ROCK || !under(map)) break; }
            if (hit > 1 && under(map)) {
              for (let s = 1; s < hit; s++) set(ex + d[0] * s, ey + d[1] * s, 'c');
              if (map.type === 'dungeon') setDoor(ex, ey, d[0], d[1], 'door');
            }
          }
        }
      } else if (k === 'd') { const [, x, y, dx, dy, kind] = op; if (walk(x, y) && walk(x + dx, y + dy)) setDoor(x, y, dx, dy, kind); }
    }
    // town: every wooden room becomes a walled building (classic renderer draws them; the painted one derives walls from the tiles)
    if (map.type === 'town') {
      for (const op of edits) {
        if (op[0] !== 'r') continue;
        const [, x, y, w, h] = op; let ok = true;
        for (const [cx, cy] of rectCells(x, y, w, h)) if (tiles[cy * W + cx] !== T.WBLD) { ok = false; break; }
        if (!ok) continue;
        const sides = [[0, 1], [0, -1], [1, 0], [-1, 0]]; let door = null;
        for (const [dx, dy] of sides) {
          const cx = dx ? (dx > 0 ? x + w - 1 : x) : x + (w >> 1), cy = dy ? (dy > 0 ? y + h - 1 : y) : y + (h >> 1), ox = cx + dx, oy = cy + dy;
          if (walk(ox, oy) && tiles[oy * W + ox] !== T.WBLD) { door = { x: cx, y: cy, dx, dy, kind: 'door' }; break; }
        }
        if (!door) door = { x: x + (w >> 1), y: y + h - 1, dx: 0, dy: 1, kind: 'door' };
        map.doors.push(door); map.extraBuildings.push({ x, y, w, h, door, shape: 'rect', cells: rectCells(x, y, w, h) });
      }
    }
    // doors: one whose floor was erased goes away (underground: either side changed and no longer walkable)
    const chg = (x, y) => x >= 0 && y >= 0 && x < W && y < H && tiles[y * W + x] !== map._base[y * W + x];
    map.doors = map.doors.filter((d) => (walk(d.x, d.y) || map.type === 'town') && !(under(map) && (chg(d.x, d.y) || chg(d.x + d.dx, d.y + d.dy)) && !(walk(d.x, d.y) && walk(d.x + d.dx, d.y + d.dy))));
    // generated props (chests, torches, stairs, bushes...) standing on a square that was erased are taken off the map with it
    if (map.objs.length) map.objs = map.objs.filter((o) => { const x = Math.floor(o.x), y = Math.floor(o.y); return !(chg(x, y) && !walk(x, y)); });
    let n = 0; for (let i = 0; i < tiles.length; i++) if (tiles[i] !== map._base[i]) n++;
    R.cells = n;
    return n;
  }
  R.applyOps = applyOps;
  const tileSig = (map) => { let h = 2166136261; for (let i = 0; i < map.tiles.length; i++) { h ^= map.tiles[i]; h = Math.imul(h, 16777619); } for (const d of map.doors) { h ^= d.x * 31 + d.y * 17 + d.dx * 7 + d.dy * 3 + (d.kind || '').length; h = Math.imul(h, 16777619); } return h >>> 0; };
  R.tileSig = tileSig;
  R.sig = () => (R.edits.length ? R.edits.length + ':' + R.sigStr : '');

  /* ------------------------------------------------------------------ (de)serialise, validate */
  function decode(data, map) {
    const out = []; if (!Array.isArray(data)) return out; const W = map ? map.w : 1e3, H = map ? map.h : 1e3; let cells = 0;
    const I = (v, a, b) => (Number.isFinite(+v) ? clampI(Math.round(+v), a, b) : null);
    for (const r of data) {
      if (!Array.isArray(r) || out.length >= MAX_OPS) continue; const k = r[0];
      if (k === 'r') { const x = I(r[1], 0, W), y = I(r[2], 0, H), w = I(r[3], 1, W), h = I(r[4], 1, H); if ([x, y, w, h].includes(null)) continue; out.push(['r', x, y, w, h]); }
      else if (k === 'w') { const x = I(r[1], 0, W), y = I(r[2], 0, H), w = I(r[3], 1, W), h = I(r[4], 1, H); if ([x, y, w, h].includes(null)) continue; out.push(['w', x, y, w, h]); }
      else if (k === 'c') { const v = [1, 2, 3, 4].map((i) => I(r[i], 0, 4095)); const w = I(r[5], 1, 2), vv = I(r[6], 0, 1); if (v.includes(null) || w === null || vv === null) continue; out.push(['c', ...v, w, vv]); }
      else if (k === 'f' || k === 'e' || k === 'x' || k === 'p') { const a = Array.isArray(r[1]) ? r[1] : []; const c = []; for (let i = 0; i + 1 < a.length && cells < MAX_CELLS * 4; i += 2) { const x = I(a[i], 0, W - 1), y = I(a[i + 1], 0, H - 1); if (x === null || y === null) continue; c.push(x, y); cells++; } if (c.length) out.push([k, c]); }
      else if (k === 'd') { const x = I(r[1], 0, W), y = I(r[2], 0, H), dx = I(r[3], 0, 1), dy = I(r[4], 0, 1); if ([x, y, dx, dy].includes(null) || dx + dy !== 1 || !['door', 'locked', 'arch', 'none'].includes(r[5])) continue; out.push(['d', x, y, dx, dy, r[5]]); }
    }
    return out;
  }
  R.decode = decode;
  R.encode = () => R.edits.map((o) => o.slice());
  const copy = (edits) => edits.map((o) => o.slice());
  R.copy = () => copy(R.edits);

  /* ------------------------------------------------------------------ changing the map */
  function setEdits(edits) {
    const map = R.map; R.edits = edits; if (!map) return 0;
    const n = applyOps(map, edits);
    R.sigStr = String(tileSig(map));
    if (DM.Decor && DM.Decor.invalidate) DM.Decor.invalidate(map);
    return n;
  }
  R.setEdits = setEdits;
  // add ops (one stroke); returns false (and leaves everything as it was) when they change nothing
  R.addOps = function (ops) {
    const map = R.map; if (!map || !ops.length) return false;
    ensureBase(map); const before = R.edits, sigBefore = tileSig(map);
    if (before.length + ops.length > MAX_OPS) { R.api && R.api.toast('Too many room edits - undo or clear some first'); return false; }
    setEdits(before.concat(ops));
    if (tileSig(map) === sigBefore) { setEdits(before); return false; }
    return true;
  };
  // After a change the carved squares are shown at once (quickPaint: flat colour sampled from the same kind of square nearby, plus a wall line),
  // and the full base re-render (slow on a phone, 4-9 s on a Large map at 4x throttle) runs once the drawing pauses, on Done, before Save PNG, or
  // when R.flush() is called. R.dirty = quick-painted but not yet re-rendered.
  const LAZY_MS = 2500;
  let lazyT = 0;
  function quickPaint() {
    const map = R.map, api = R.api, cv = document.getElementById('cMain');
    if (!map || !api || !api.info || !cv || !R.shown || R.shown.length !== map.tiles.length) return false;
    const w = map.w, cp = api.info.cp, ch = [];
    for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] !== R.shown[i]) ch.push(i);
    if (!ch.length) return true;
    if (ch.length > 1500) return false;
    try {
      const g = cv.getContext('2d', { willReadFrequently: true }), chs = new Set(ch);
      let bx = 0, by = 0; for (const i of ch) { bx += i % w; by += (i / w) | 0; } bx /= ch.length; by /= ch.length;
      const src = {}, pick = (code) => { // the 12 nearest unchanged squares of this kind to the middle of the change: their art is copied over the new squares
        const near = [];
        for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] === code && !chs.has(i)) { const dx = (i % w) - bx, dy = ((i / w) | 0) - by; near.push([dx * dx + dy * dy, i]); }
        near.sort((p, q) => p[0] - q[0]);
        return near.slice(0, 12).map((n) => n[1]);
      };
      for (const i of ch) {
        const code = map.tiles[i]; if (!(code in src)) src[code] = pick(code);
        const list = src[code]; if (!list.length) continue;
        const j = list[(((i % w) * 7 + ((i / w) | 0) * 13) >>> 0) % list.length];
        g.drawImage(cv, (j % w) * cp, ((j / w) | 0) * cp, cp, cp, (i % w) * cp, ((i / w) | 0) * cp, cp, cp);
      }
      if (map.type === 'dungeon' || map.type === 'cave') { // wall line where the new floor meets rock
        g.strokeStyle = 'rgba(20,14,10,.8)'; g.lineWidth = Math.max(2, cp * 0.12); g.beginPath();
        for (const i of ch) {
          if (map.tiles[i] === 0) continue; const x = (i % w) * cp, y = ((i / w) | 0) * cp, X = i % w, Y = (i / w) | 0;
          const rock = (xx, yy) => xx < 0 || yy < 0 || xx >= w || yy >= map.h || map.tiles[yy * w + xx] === 0;
          if (rock(X - 1, Y)) { g.moveTo(x, y); g.lineTo(x, y + cp); } if (rock(X + 1, Y)) { g.moveTo(x + cp, y); g.lineTo(x + cp, y + cp); }
          if (rock(X, Y - 1)) { g.moveTo(x, y); g.lineTo(x + cp, y); } if (rock(X, Y + 1)) { g.moveTo(x, y + cp); g.lineTo(x + cp, y + cp); }
        }
        for (const i of ch) { // erased squares: wall line along the edge shared with floor that stayed
          if (map.tiles[i] !== 0) continue; const x = (i % w) * cp, y = ((i / w) | 0) * cp, X = i % w, Y = (i / w) | 0;
          const flo = (xx, yy) => xx >= 0 && yy >= 0 && xx < w && yy < map.h && map.tiles[yy * w + xx] !== 0 && !chs.has(yy * w + xx);
          if (flo(X - 1, Y)) { g.moveTo(x, y); g.lineTo(x, y + cp); } if (flo(X + 1, Y)) { g.moveTo(x + cp, y); g.lineTo(x + cp, y + cp); }
          if (flo(X, Y - 1)) { g.moveTo(x, y); g.lineTo(x + cp, y); } if (flo(X, Y + 1)) { g.moveTo(x, y + cp); g.lineTo(x + cp, y + cp); }
        }
        g.stroke();
      }
      try { if (DM.redrawGridOnly) DM.redrawGridOnly(map, document.getElementById('cGrid'), cp); } catch (e) { /* grid follows at the full repaint */ }
      return true;
    } catch (e) { return false; }
  }
  // tokens standing on a square that is now wall/forest are moved to the nearest free square (DM only; the move is published with the next state)
  function nudgeTokens() {
    const api = R.api, map = R.map; if (!api || !map || api.ROLE !== 'dm' || !api.S) return;
    let moved = 0;
    for (const t of api.S.tokens || []) {
      const f = Math.max(1, DM.sizeCells ? Math.ceil(DM.sizeCells(t.size)) : 1), fits = (x, y) => { for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) if (!DM.walkable(map, x + i, y + j)) return false; return true; };
      const x0 = Math.floor(t.x), y0 = Math.floor(t.y); if (fits(x0, y0)) continue;
      let best = null, bd = 1e9;
      for (let r = 1; r <= 30 && !best; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; const x = x0 + dx, y = y0 + dy; if (x < 0 || y < 0 || x + f > map.w || y + f > map.h || !fits(x, y)) continue; const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = [x, y]; } }
      if (best) { t.x = best[0]; t.y = best[1]; moved++; }
    }
    if (moved) { api.renderTokens && api.renderTokens(); api.toast && api.toast(`Moved ${moved} token${moved === 1 ? '' : 's'} off erased ground`); }
  }
  R.refresh = function (done) {
    const api = R.api; if (!api || !api.rerender) { done && done(); return; }
    clearTimeout(lazyT);
    nudgeTokens();
    if (DM.Trees && DM.Trees.regrow) DM.Trees.regrow(); // forest/town: erased ground grows trees right away; the grid follows
    if (!R.shown || !quickPaint()) { R.flush(done); return; }
    R.dirty = true; lazyT = setTimeout(() => R.flush(), LAZY_MS); done && done();
  };
  // full re-render now (no-op when nothing is pending); done() when finished
  R.flush = function (done) {
    clearTimeout(lazyT);
    const api = R.api; if (!api || !api.rerender || (!R.dirty && R.same())) { done && done(); return; }
    R.busy = true; R.dirty = false;
    api.rerender('rooms', () => { R.busy = false; R.shown = R.map ? R.map.tiles.slice() : null; done && done(); });
  };
  R.same = () => !!(R.shown && R.map && R.shown.length === R.map.tiles.length && R.map.tiles.every((t, i) => t === R.shown[i]));

  // the edge nearest to a tap inside cell (cx,cy): [x,y,dx,dy] canonical edge between two cells
  R.edgeAt = function (fx, fy) {
    const cx = Math.floor(fx), cy = Math.floor(fy), lx = fx - cx, ly = fy - cy;
    const d = [[lx, [cx, cy, 0, 1, -1, 0]], [1 - lx, [cx + 1, cy, 0, 1, 1, 0]], [ly, [cx, cy, 1, 0, 0, -1]], [1 - ly, [cx, cy + 1, 1, 0, 0, 1]]].sort((a, b) => a[0] - b[0])[0][1];
    return d; // [ex, ey, edx, edy, nx, ny]: edge starts at (ex,ey) running (edx,edy); neighbour offset (nx,ny)
  };
  // decor props (not trees/rocks/bushes) sitting on an erased square are hidden with it (and come back with Restore / undo)
  R.hidden = (it) => {
    const map = R.map; if (!map || !map._base || !R.edits.length || it.kind === 'tree' || it.kind === 'bush' || it.kind === 'rock') return false;
    const x = Math.floor(it.x), y = Math.floor(it.y); if (x < 0 || y < 0 || x >= map.w || y >= map.h) return false;
    const i = y * map.w + x; return map.tiles[i] !== map._base[i] && !DM.walkable(map, x, y);
  };
  R.doorAt = (x, y, dx, dy) => (R.map.doors || []).find((d) => sameEdge(d, x, y, dx, dy)) || null;

  /* ------------------------------------------------------------------ extension hooks */
  DM.ext = DM.ext || [];
  DM.ext.push({
    name: 'rooms',
    init(api) { R.api = api; },
    onMapGenerated({ map, rec, state }) { // before the first render
      R.map = map; ensureBase(map);
      const src = (rec && rec.edits) || (state && state.edits) || null;
      setEdits(src ? decode(src, map) : []);
    },
    onMapLoad({ map }) { R.map = map; R.dirty = false; R.shown = map.tiles.slice(); },
    onSaveRecord(rec) { if (R.edits.length) rec.edits = R.encode(); },
    keepRecord() { return R.edits.length > 0; },
    onBuildState(st) { st.edits = R.encode(); },
    onRemoteState(m) {
      const map = R.map; if (!map || R.busy) return;
      const incoming = decode(m.edits, map), sig = JSON.stringify(incoming);
      if (sig === JSON.stringify(R.edits)) return;
      setEdits(incoming); R.refresh();
    },
  });
})(window);
