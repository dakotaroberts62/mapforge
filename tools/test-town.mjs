// Organic town generator test: 100 seeds x 3 sizes.
// Checks determinism, walkable connectivity, start (square centre) walkable, street-network connectivity,
// every building has a door on its footprint edge that faces and reaches a street/path, stream continuity and a
// bridge when hasWater (no water/bridge tiles otherwise), outline/roof/street render data sanity, and that
// dungeon/cave/forest match tools/nontown-hashes.json (updated for optional water).
import fs from 'fs'; import path from 'path'; import vm from 'vm'; import crypto from 'crypto';
import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
globalThis.window = globalThis;
for (const f of ['rng', 'gen']) vm.runInThisContext(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), { filename: f });
const DM = globalThis.DM, T = DM.T;
const D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', name, extra); };
const ser = (q) => Buffer.from(q.tiles).toString('hex') + JSON.stringify([q.doors, q.objs, q.buildings, q.streets, q.plaza, q.stats]);
const NSEED = 100;

for (const size of ['small', 'medium', 'large']) {
  const R = { det: 0, walkConn: 0, startOk: 0, streetConn: 0, doorOk: 0, bldOk: 0, streamOk: 0, bridgeOk: 0, dataOk: 0, blds: 0, Ls: 0 };
  for (let s = 0; s < NSEED; s++) {
    const seed = ['TOWN1', 'TOWN2'][s] || 'TT' + s;
    const m = DM.generate('town', size, seed), m2 = DM.generate('town', size, seed);
    if (ser(m) === ser(m2)) R.det++;
    const { w, h } = m, N = w * h;
    const walk = (x, y) => x >= 0 && y >= 0 && x < w && y < h && DM.walkable(m, x, y);
    // walkable connectivity
    const seen = new Uint8Array(N); let start = -1;
    for (let i = 0; i < N && start < 0; i++) if (DM.walkable(m, i % w, (i / w) | 0)) start = i;
    const st = [start]; seen[start] = 1;
    while (st.length) { const j = st.pop(); const x = j % w, y = (j / w) | 0; for (const [dx, dy] of D4) { const nx = x + dx, ny = y + dy; if (walk(nx, ny) && !seen[ny * w + nx]) { seen[ny * w + nx] = 1; st.push(ny * w + nx); } } }
    let conn = true; for (let i = 0; i < N; i++) if (DM.walkable(m, i % w, (i / w) | 0) && !seen[i]) conn = false;
    if (conn) R.walkConn++;
    // start: plaza centre (well) walkable, else nearest walkable to map centre
    const pc = m.plaza ? [Math.round(m.plaza.cx - 0.5), Math.round(m.plaza.cy - 0.5)] : [w >> 1, h >> 1];
    if (walk(pc[0], pc[1])) R.startOk++;
    // street network (cobble + bridge + dirt path/alley) connected
    const isS = (i) => m.tiles[i] === T.COBBLE || m.tiles[i] === T.BRIDGE || m.tiles[i] === T.PATH;
    const ss = new Uint8Array(N); let comps = 0;
    for (let i = 0; i < N; i++) {
      if (!isS(i) || ss[i]) continue;
      comps++; const q = [i]; ss[i] = 1;
      while (q.length) { const j = q.pop(); const x = j % w, y = (j / w) | 0; for (const [dx, dy] of D4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const k = ny * w + nx; if (isS(k) && !ss[k]) { ss[k] = 1; q.push(k); } } }
    }
    if (comps === 1) R.streetConn++;
    // doors: on footprint edge, facing a street along dx/dy, reachable from the street network
    let dOk = true, bOk = true, dataOk = true;
    for (const b of m.buildings) {
      R.blds++; if (b.shape === 'L') R.Ls++;
      const d = b.door;
      const cells = new Set((b.cells || []).map((c) => c.join(',')));
      if (!d || !cells.has(d.x + ',' + d.y) || cells.has((d.x + d.dx) + ',' + (d.y + d.dy))) { dOk = false; bOk = false; continue; }
      let facing = false;
      for (let k = 1; k <= 6; k++) {
        const x = d.x + d.dx * k, y = d.y + d.dy * k;
        if (x < 0 || y < 0 || x >= w || y >= h) break;
        if (isS(y * w + x)) { facing = true; break; }
        const t = m.tiles[y * w + x];
        if (t === T.TREE || t === T.FENCE || t === T.WBLD) break;
      }
      const ox = d.x + d.dx, oy = d.y + d.dy;
      const reach = walk(ox, oy) && ss[oy * w + ox] === 1;
      if (!facing || !reach) { dOk = false; bOk = false; }
      // render data
      if (!b.outline || !b.roof || !b.roof.material || !b.roof.ridges) dataOk = false;
      else {
        let a = 0; const o = b.outline;
        for (let i = 0; i < o.length; i++) { const [x1, y1] = o[i], [x2, y2] = o[(i + 1) % o.length]; a += x1 * y2 - x2 * y1; }
        if (Math.abs(a / 2) !== b.cells.length) dataOk = false;
      }
    }
    if (dOk) R.doorOk++;
    if (bOk) R.bldOk++;
    for (const s2 of m.streets || []) if (!s2.points || !s2.smooth) dataOk = false;
    if (dataOk) R.dataOk++;
    // stream: when hasWater, water+bridge is one connected component and there is a bridge;
    // [water-optional] when not, there are no water or bridge tiles
    const wat = (i) => m.tiles[i] === T.WATER || m.tiles[i] === T.BRIDGE;
    if (m.hasWater) {
      const wc = new Uint8Array(N); let wcomps = 0;
      for (let i = 0; i < N; i++) {
        if (!wat(i) || wc[i]) continue;
        wcomps++; const q = [i]; wc[i] = 1;
        while (q.length) { const j = q.pop(); const x = j % w, y = (j / w) | 0; for (const [dx, dy] of D4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const k = ny * w + nx; if (wat(k) && !wc[k]) { wc[k] = 1; q.push(k); } } }
      }
      if (wcomps === 1) R.streamOk++;
      if (m.tiles.includes(T.BRIDGE)) R.bridgeOk++;
    } else {
      let anyW = false; for (let i = 0; i < N; i++) if (wat(i)) anyW = true;
      if (!anyW) { R.streamOk++; R.bridgeOk++; }
    }
  }
  console.log(`-- town ${size}: buildings ${R.blds} (L ${R.Ls})`);
  check(`${size}: deterministic (${R.det}/${NSEED})`, R.det === NSEED);
  check(`${size}: all walkable areas connected (${R.walkConn}/${NSEED})`, R.walkConn === NSEED);
  check(`${size}: start (square centre) walkable (${R.startOk}/${NSEED})`, R.startOk === NSEED);
  check(`${size}: street network connected (${R.streetConn}/${NSEED})`, R.streetConn === NSEED);
  check(`${size}: every door on building edge, faces & reaches a street (${R.doorOk}/${NSEED})`, R.doorOk === NSEED);
  check(`${size}: no unreachable building (${R.bldOk}/${NSEED})`, R.bldOk === NSEED);
  check(`${size}: stream continuous when present, absent otherwise (${R.streamOk}/${NSEED})`, R.streamOk === NSEED);
  check(`${size}: bridge on watered towns, no water/bridge otherwise (${R.bridgeOk}/${NSEED})`, R.bridgeOk === NSEED);
  check(`${size}: outline / roof / street centreline data present & consistent (${R.dataOk}/${NSEED})`, R.dataOk === NSEED);
}
// non-town maps unchanged vs the pre-town-rework hashes (captured before any town change)
const base = path.join(here, 'nontown-hashes.json');
if (fs.existsSync(base)) {
  const before = JSON.parse(fs.readFileSync(base, 'utf8'));
  for (const type of ['dungeon', 'cave', 'forest']) for (const size of ['small', 'medium', 'large']) {
    const hsh = crypto.createHash('sha1');
    for (let i = 0; i < 60; i++) {
      const seed = ['TOWN1', 'TOWN2', 'ABC123', 'DECOR1'][i] || 'S' + i;
      const m = DM.generate(type, size, seed);
      hsh.update(Buffer.from(m.tiles)); hsh.update(JSON.stringify({ d: m.doors, o: m.objs, b: m.buildings, r: m.rooms, s: m.stats, p: m.plaza }));
    }
    const got = hsh.digest('hex').slice(0, 16);
    check(`${type}/${size} unchanged`, got === before[type + '/' + size], got);
  }
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
