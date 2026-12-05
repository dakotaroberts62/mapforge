// [water-optional] hasWater roll, tile presence, forced opts, and town connectivity with/without water.
import fs from 'fs'; import path from 'path'; import vm from 'vm';
import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
globalThis.window = globalThis;
for (const f of ['rng', 'gen']) vm.runInThisContext(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), { filename: f });
const DM = globalThis.DM, T = DM.T;
const D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const TYPES = ['dungeon', 'cave', 'forest', 'town'];
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', name, extra); };

const ser = (q) => Buffer.from(q.tiles).toString('hex') + JSON.stringify([q.hasWater, q.doors, q.objs, q.buildings, q.streets, q.plaza, q.stats]);
const hasWaterTile = (m) => { for (let i = 0; i < m.tiles.length; i++) if (m.tiles[i] === T.WATER || m.tiles[i] === T.BRIDGE) return true; return false; };

function walkConnected(m) {
  const { w, h } = m, N = w * h;
  const walk = (x, y) => x >= 0 && y >= 0 && x < w && y < h && DM.walkable(m, x, y);
  const seen = new Uint8Array(N); let start = -1;
  for (let i = 0; i < N && start < 0; i++) if (DM.walkable(m, i % w, (i / w) | 0)) start = i;
  if (start < 0) return false;
  const st = [start]; seen[start] = 1;
  while (st.length) {
    const j = st.pop(); const x = j % w, y = (j / w) | 0;
    for (const [dx, dy] of D4) { const nx = x + dx, ny = y + dy; if (walk(nx, ny) && !seen[ny * w + nx]) { seen[ny * w + nx] = 1; st.push(ny * w + nx); } }
  }
  for (let i = 0; i < N; i++) if (DM.walkable(m, i % w, (i / w) | 0) && !seen[i]) return false;
  return true;
}

function streetConnected(m) {
  const { w, h } = m, N = w * h;
  const isS = (i) => m.tiles[i] === T.COBBLE || m.tiles[i] === T.BRIDGE || m.tiles[i] === T.PATH;
  const ss = new Uint8Array(N); let comps = 0;
  for (let i = 0; i < N; i++) {
    if (!isS(i) || ss[i]) continue;
    comps++; const q = [i]; ss[i] = 1;
    while (q.length) {
      const j = q.pop(); const x = j % w, y = (j / w) | 0;
      for (const [dx, dy] of D4) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const k = ny * w + nx;
        if (isS(k) && !ss[k]) { ss[k] = 1; q.push(k); }
      }
    }
  }
  return comps === 1;
}

// determinism per seed (auto + forced)
for (const type of TYPES) {
  let det = 0, n = 40;
  for (let i = 0; i < n; i++) {
    const seed = 'WDET' + i + type;
    const a = DM.generate(type, 'medium', seed), b = DM.generate(type, 'medium', seed);
    if (ser(a) === ser(b) && a.hasWater === b.hasWater) det++;
    const on = DM.generate(type, 'medium', seed, { water: true });
    const on2 = DM.generate(type, 'medium', seed, { water: true });
    const off = DM.generate(type, 'medium', seed, { water: false });
    const off2 = DM.generate(type, 'medium', seed, { water: false });
    if (ser(on) !== ser(on2) || ser(off) !== ser(off2) || on.hasWater !== true || off.hasWater !== false) det--;
  }
  check(`${type}: deterministic per seed (auto + forced)`, det === n, `${det}/${n}`);
}

// same-seed auto result is stable and matches forced when the roll agrees
{
  let ok = 0, n = 30;
  for (let i = 0; i < n; i++) {
    const seed = 'WFORCE' + i;
    let good = true;
    for (const type of TYPES) {
      const auto = DM.generate(type, 'medium', seed);
      const forced = DM.generate(type, 'medium', seed, { water: auto.hasWater });
      if (ser(auto) !== ser(forced) || auto.hasWater !== forced.hasWater) good = false;
    }
    if (good) ok++;
  }
  check('auto result equals forced opts.water of the same roll', ok === n, `${ok}/${n}`);
}

// ~50% water rate over 100 seeds per type (independent seeds so types aren't identical)
for (const type of TYPES) {
  let nOn = 0;
  const N = 100;
  for (let i = 0; i < N; i++) {
    const m = DM.generate(type, 'medium', 'WRATE' + type + i);
    if (m.hasWater) nOn++;
  }
  const pct = nOn;
  check(`${type}: water rate 40–60% over ${N} seeds (${nOn} with water)`, nOn >= 40 && nOn <= 60, `${nOn}/${N}`);
}

// no water or bridge tiles when hasWater is false (auto roll and forced)
for (const type of TYPES) {
  let clean = 0, n = 40;
  for (let i = 0; i < n; i++) {
    const seed = 'WOFF' + type + i;
    const auto = DM.generate(type, 'medium', seed);
    const off = DM.generate(type, 'medium', seed, { water: false });
    const autoOk = auto.hasWater || !hasWaterTile(auto);
    const offOk = off.hasWater === false && !hasWaterTile(off);
    if (autoOk && offOk) clean++;
  }
  check(`${type}: no water/bridge tiles when hasWater is false`, clean === n, `${clean}/${n}`);
}

// forced true still sets hasWater; towns get a stream + bridge
{
  let townOk = 0, flagOk = 0, n = 40;
  for (let i = 0; i < n; i++) {
    const seed = 'WON' + i;
    for (const type of TYPES) {
      const m = DM.generate(type, 'medium', seed, { water: true });
      if (m.hasWater === true) flagOk++;
    }
    const t = DM.generate('town', 'medium', seed, { water: true });
    const hasW = [...t.tiles].some((v) => v === T.WATER);
    const hasB = [...t.tiles].some((v) => v === T.BRIDGE);
    if (hasW && hasB) townOk++;
  }
  check('opts.water:true sets hasWater on every type', flagOk === n * TYPES.length, `${flagOk}/${n * TYPES.length}`);
  check('opts.water:true towns have water and a bridge', townOk === n, `${townOk}/${n}`);
}

// town connectivity holds with and without water, all sizes
for (const size of ['small', 'medium', 'large']) {
  let walkOn = 0, walkOff = 0, streetOn = 0, streetOff = 0, n = 50;
  for (let i = 0; i < n; i++) {
    const seed = 'WCONN' + size + i;
    const on = DM.generate('town', size, seed, { water: true });
    const off = DM.generate('town', size, seed, { water: false });
    if (walkConnected(on)) walkOn++;
    if (walkConnected(off)) walkOff++;
    if (streetConnected(on)) streetOn++;
    if (streetConnected(off)) streetOff++;
  }
  check(`town ${size}: walkable connected with water (${walkOn}/${n})`, walkOn === n);
  check(`town ${size}: walkable connected without water (${walkOff}/${n})`, walkOff === n);
  check(`town ${size}: streets connected with water (${streetOn}/${n})`, streetOn === n);
  check(`town ${size}: streets connected without water (${streetOff}/${n})`, streetOff === n);
}

// layout preservation: auto hasWater=true matches forced-true (derived rng doesn't shift the map rng)
{
  let same = 0, n = 0;
  for (const type of TYPES) {
    for (let i = 0; i < 40; i++) {
      const seed = 'WPRES' + type + i;
      const auto = DM.generate(type, 'medium', seed);
      if (!auto.hasWater) continue;
      n++;
      const forced = DM.generate(type, 'medium', seed, { water: true });
      if (ser(auto) === ser(forced)) same++;
    }
  }
  check(`hasWater=true auto matches forced-true (layout preserved) (${same}/${n})`, n > 0 && same === n);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
