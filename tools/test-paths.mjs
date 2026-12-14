// Path erase + path look tests: node tools/test-paths.mjs  (http://localhost:8765 by default; URL env overrides)
// Eraser brush takes generated trails/lanes/roads/bridges/dungeon corridors off the map (undo/redo/save/reload/TV), Room Erase & Erase box clear drawn Path strokes,
// and drawn paths use the generated map's colours/texture.
import { chromium } from 'playwright-core';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); };
const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true });
const p = await ctx.newPage(); hook(p, 'dm');
const ready = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 60000 });
await p.goto(HTTP); await ready(p);
const idle = async () => { await p.evaluate(() => new Promise((r) => DM.Rooms.flush(r))); await p.waitForFunction(() => !DM.Rooms.busy && !document.getElementById('loading').classList.contains('on'), null, { timeout: 90000 }); await p.waitForTimeout(250); };
const load = (t, seed) => p.evaluate(([t, seed]) => new Promise((r) => window.__mf.loadMap(t, 'medium', seed, { done: r })), [t, seed]).then(() => p.waitForTimeout(500));
const scr = (cx, cy) => p.evaluate(([cx, cy]) => { const r = document.getElementById('viewport').getBoundingClientRect(), v = __mf.view, cp = __mf.info.cp; return [r.left + v.x + cx * cp * v.s, r.top + v.y + cy * cp * v.s]; }, [cx, cy]);
const drag = async (pts) => { const q = []; for (const [x, y] of pts) q.push(await scr(x, y)); await p.mouse.move(...q[0]); await p.mouse.down(); for (let i = 1; i < q.length; i++) await p.mouse.move(q[i][0], q[i][1], { steps: 8 }); await p.mouse.up(); await idle(); };
const openDraw = async () => { if (!(await p.evaluate(() => DM.Draw.state.drawing))) await p.click('#btnDraw'); await p.waitForTimeout(300); };
const brush = async (n, size) => { await p.click(`#drStrip [data-brush="${n}"]`); if (size !== undefined) await p.click(`#drSizes [data-size="${size}"]`); };
const mode = async (m) => { await p.click('#drStrip [data-brush="room"]'); await p.click(`#drRoomModes [data-rm="${m}"]`); };
const tiles = () => p.evaluate(() => Array.from(__mf.map.tiles));
const tsig = (pg = p) => pg.evaluate(() => DM.Rooms.tileSig(__mf.map));
const edits = () => p.evaluate(() => JSON.stringify(DM.Rooms.edits));
const nPaths = () => p.evaluate(() => DM.Draw.state.paths.length);
const diff = (a, c) => { const o = []; for (let i = 0; i < a.length; i++) if (a[i] !== c[i]) o.push(i); return o; };
const px = (id, cx, cy, r = 2) => p.evaluate(([id, cx, cy, r]) => { const c = document.getElementById(id), cp = __mf.info.cp, g = c.getContext('2d', { willReadFrequently: true }), s = 2 * r + 1, d = g.getImageData(Math.floor(cx * cp) - r, Math.floor(cy * cp) - r, s, s).data; let a = [0, 0, 0], n = 0; for (let i = 0; i < d.length; i += 4) { a[0] += d[i]; a[1] += d[i + 1]; a[2] += d[i + 2]; n++; } return a.map((v) => v / n); }, [id, cx, cy, r]);
// a visible horizontal run of tiles matching pred (2 rows if rows=2)
const findRun = (pred, len, rows = 1) => p.evaluate(([src, len, rows]) => { const m = __mf.map, f = new Function('t', 'x', 'y', 'm', 'return ' + src), vp = document.getElementById('viewport').getBoundingClientRect(), v = __mf.view, cp = __mf.info.cp; const on = (x, y) => { const sx = vp.left + v.x + x * cp * v.s, sy = vp.top + v.y + y * cp * v.s; return sx > 30 && sx < vp.right - 30 && sy > vp.top + 60 && sy < vp.bottom - 120; }; for (let y = 3; y < m.h - 8; y++) for (let x = 3; x < m.w - len - 3; x++) { let ok = true; for (let i = 0; i < len && ok; i++) for (let j = 0; j < rows && ok; j++) if (!f(m.tiles[(y + j) * m.w + x + i], x + i, y + j, m)) ok = false; if (ok && on(x, y) && on(x + len, y + rows)) return [x, y]; } return null; }, [pred, len, rows]);
const blocked = (xs) => p.evaluate((xs) => xs.map(([x, y]) => !DM.walkable(__mf.map, x, y)), xs);

// ---------------------------------------------------------------- forest trail: Eraser brush
await load('forest', 'GENT3'); await openDraw();
let t0 = await tiles(), s0 = await tsig();
let run = await findRun('t===5', 5, 2);
if (!run) run = await findRun('t===5', 5);
check('forest: found a generated trail on screen', !!run, JSON.stringify(run));
await brush('erase', 2); await drag([[run[0] - 0.5, run[1] + 0.5], [run[0] + 5.5, run[1] + 0.5]]);
let t1 = await tiles(), d1 = diff(t0, t1);
check('forest: Eraser takes the trail squares off the map', d1.length >= 4 && d1.every((i) => t0[i] === 5 && t1[i] !== 5), `${d1.length} squares`);
check('forest: erased trail becomes the surrounding terrain (grass/trees), not rock/floor', d1.every((i) => t1[i] === 4 || t1[i] === 3));
const trail1 = await p.evaluate(([x, y]) => __mf.map.tiles[y * __mf.map.w + x], [run[0] + 2, run[1]]);
check('forest: the middle of the stroke is no longer path', trail1 !== 5);
check('forest: edit list carries a path op', (await edits()).includes('"p"'));
const blockedNow = await p.evaluate((d) => d.map((i) => !DM.walkable(__mf.map, i % __mf.map.w, (i / __mf.map.w) | 0)), d1);
check('forest: erased squares block movement exactly when they became trees', d1.every((i, k) => blockedNow[k] === (t1[i] === 3)));
await p.click('#drUndo'); await idle();
check('forest: undo restores the trail', (await tsig()) === s0 && (await edits()) === '[]');
await p.click('#drRedo'); await idle();
check('forest: redo erases it again', (await tiles()).every((v, i) => v === t1[i]));
// saved map + reload
await p.click('#drDone'); await p.waitForTimeout(300);
const sNow = await tsig(), eNow = await edits();
await p.reload(); await ready(p); await p.waitForTimeout(900);
check('forest: erased trail survives a reload', (await edits()) === eNow && (await tsig()) === sNow);
// player / TV
const tv = await ctx.newPage(); hook(tv, 'tv'); await tv.goto(HTTP + '?view=player'); await tv.waitForTimeout(2000);
await openDraw(); const more = await findRun('t===5', 2); if (more) { await brush('erase', 2); await drag([[more[0] + 0.2, more[1] + 0.5], [more[0] + 1.8, more[1] + 0.5]]); } await p.waitForTimeout(2000);
check('forest: player/TV view gets the erased trail', (await tsig(tv)) === (await tsig()));
await tv.close();

// ---------------------------------------------------------------- dungeon corridor
await load('dungeon', 'GENT3'); await openDraw();
const corr = await p.evaluate(() => { const m = __mf.map, inR = (x, y) => m.rooms.some((r) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h); const vp = document.getElementById('viewport').getBoundingClientRect(), v = __mf.view, cp = __mf.info.cp; for (let y = 3; y < m.h - 3; y++) for (let x = 3; x < m.w - 6; x++) { let ok = true; for (let i = 0; i < 3; i++) if (m.tiles[y * m.w + x + i] !== 1 || inR(x + i, y)) ok = false; const sx = vp.left + v.x + x * cp * v.s, sy = vp.top + v.y + y * cp * v.s; if (ok && sx > 40 && sx < vp.right - 80 && sy > vp.top + 80 && sy < vp.bottom - 140) return [x, y]; } return null; });
check('dungeon: found corridor squares on screen', !!corr, JSON.stringify(corr));
t0 = await tiles(); s0 = await tsig();
await brush('erase', 1); await drag([[corr[0] + 0.5, corr[1] + 0.5], [corr[0] + 2.5, corr[1] + 0.5]]);
t1 = await tiles(); d1 = diff(t0, t1);
check('dungeon: Eraser turns corridor floor into rock', d1.length >= 3 && d1.every((i) => t0[i] === 1 && t1[i] === 0), `${d1.length}`);
check('dungeon: no room square was touched', await p.evaluate((d) => d.every((i) => !__mf.map.rooms.some((r) => (i % __mf.map.w) >= r.x && ((i / __mf.map.w) | 0) >= r.y && (i % __mf.map.w) < r.x + r.w && ((i / __mf.map.w) | 0) < r.y + r.h)), d1));
check('dungeon: erased corridor blocks movement', await p.evaluate((d) => d.every((i) => !DM.walkable(__mf.map, i % __mf.map.w, (i / __mf.map.w) | 0)), d1));
await p.click('#drUndo'); await idle();
check('dungeon: undo restores the corridor', (await tsig()) === s0);
await p.click('#drDone');

// ---------------------------------------------------------------- town: lanes, cobbles, bridge
let bridgeSeed = null;
for (const sd of ['BR1', 'BR2', 'BR3', 'BR4', 'BR5', 'BR6', 'BR7', 'BR8', 'BR9', 'GENT3']) {
  const has = await p.evaluate((sd) => { const m = DM.generate('town', 'medium', sd); return Array.from(m.tiles).filter((t) => t === 10).length; }, sd);
  if (has > 2) { bridgeSeed = sd; break; }
}
check('town: found a seed with a bridge', !!bridgeSeed, String(bridgeSeed));
await load('town', bridgeSeed || 'GENT3');
await p.evaluate(() => { const m = __mf.map; let best = null; for (let i = 0; i < m.tiles.length; i++) if (m.tiles[i] === 10) { best = [i % m.w, (i / m.w) | 0]; break; } if (best) { const v = __mf.view, cp = __mf.info.cp, vp = document.getElementById('viewport').getBoundingClientRect(); v.x = vp.width / 2 - best[0] * cp * v.s; v.y = vp.height / 2 - best[1] * cp * v.s; } });
await p.waitForTimeout(400); await openDraw();
const br = await p.evaluate(() => { const m = __mf.map; for (let i = 0; i < m.tiles.length; i++) if (m.tiles[i] === 10) return [i % m.w, (i / m.w) | 0]; return null; });
t0 = await tiles(); s0 = await tsig();
await brush('erase', 2); await drag([[br[0] + 0.5, br[1] - 0.5], [br[0] + 0.5, br[1] + 1.5]]);
t1 = await tiles(); d1 = diff(t0, t1);
check('town: Eraser takes lane / cobble squares off (and a bridge back to water)', d1.length >= 2 && d1.every((i) => [5, 6, 10].includes(t0[i]) && ![5, 6, 10].includes(t1[i])), `${d1.length}: ${d1.map((i) => t0[i] + '>' + t1[i]).join(' ')}`);
check('town: bridge squares become water', d1.filter((i) => t0[i] === 10).every((i) => t1[i] === 2) && d1.some((i) => t0[i] === 10), '');
check('town: lane/cobble squares become grass/trees/fields', d1.filter((i) => t0[i] !== 10).every((i) => [4, 3, 8, 9].includes(t1[i])));
await p.click('#drUndo'); await idle();
check('town: undo puts the bridge and lanes back', (await tsig()) === s0);
await p.click('#drDone');

// ---------------------------------------------------------------- cave: Eraser leaves cave floor alone (no corridor/room distinction)
await load('cave', 'GENT3'); await openDraw();
const cv = await findRun('t===1', 3, 3); s0 = await tsig();
await brush('erase', 2); await drag([[cv[0] + 0.5, cv[1] + 1.5], [cv[0] + 2.5, cv[1] + 1.5]]);
check('cave: Eraser does not carve cave floor (use Erase / Erase box)', (await tsig()) === s0);
await p.click('#drDone');

// ---------------------------------------------------------------- drawn Path strokes: Room Erase / Erase box remove them; undo/redo
for (const type of ['forest', 'dungeon']) {
  await load(type, 'GENT3'); await openDraw();
  const f = await findRun(type === 'dungeon' ? 't===1' : 't===4', 8, 3);
  await brush('path', 1); await drag([[f[0] + 0.5, f[1] + 1.5], [f[0] + 4, f[1] + 1.5], [f[0] + 7.5, f[1] + 1.5]]);
  check(`${type}: drew a path stroke`, (await nPaths()) === 1);
  const cut = await p.evaluate((f) => Math.floor(f[0]), f);
  // Erase brush over the middle squares
  s0 = await tsig();
  await mode('erase'); await p.click('#drSizes [data-size="1"]'); await drag([[f[0] + 3.5, f[1] + 1.5], [f[0] + 4.5, f[1] + 1.5]]);
  const pathsNow = await p.evaluate(() => DM.Draw.state.paths.map((s) => s.p.length));
  check(`${type}: Room Erase also removes the drawn path strokes under it (stroke is cut in two)`, pathsNow.length === 2 || (await nPaths()) >= 1 && (await p.evaluate(() => DM.Draw.state.paths.every((s) => s.p.every((q) => !(Math.floor(q[0]) === 0))))), JSON.stringify(pathsNow));
  const left = await p.evaluate(([x, y]) => DM.Draw.state.paths.some((s) => s.p.some((q) => Math.floor(q[0]) >= x + 3 && Math.floor(q[0]) <= x + 4 && Math.floor(q[1]) === y + 1)), f);
  check(`${type}: no drawn path points remain on the erased squares`, !left);
  await p.click('#drUndo'); await idle();
  check(`${type}: undo brings the drawn path back whole`, (await nPaths()) === 1 && (await tsig()) === s0);
  await p.click('#drRedo'); await idle();
  check(`${type}: redo cuts it again`, !(await p.evaluate(([x, y]) => DM.Draw.state.paths.some((s) => s.p.some((q) => Math.floor(q[0]) >= x + 3 && Math.floor(q[0]) <= x + 4 && Math.floor(q[1]) === y + 1)), f)));
  await p.click('#drUndo'); await idle();
  // Erase box over the whole stroke
  await mode('ebox'); await drag([[f[0] - 0.4, f[1] + 0.6], [f[0] + 8.4, f[1] + 2.4]]);
  check(`${type}: Erase box clears the whole drawn path`, (await nPaths()) === 0);
  await p.click('#drUndo'); await idle();
  check(`${type}: undo restores it`, (await nPaths()) === 1);
  // Eraser brush removes drawn paths as before
  await brush('erase', 2); await drag([[f[0] + 0.5, f[1] + 1.5], [f[0] + 7.5, f[1] + 1.5]]);
  check(`${type}: Eraser brush still removes drawn path`, (await nPaths()) === 0);
  await p.click('#drUndo'); await idle();
  await p.click('#drClear'); await p.click('#drClear'); await p.waitForTimeout(300);
  check(`${type}: Clear drawings still clears`, (await nPaths()) === 0);
  await p.click('#drDone');
}

// ---------------------------------------------------------------- look: drawn path vs generated path
const near = (a, c, tol) => Math.abs(a[0] - c[0]) < tol && Math.abs(a[1] - c[1]) < tol && Math.abs(a[2] - c[2]) < tol;
await load('forest', 'GENT3'); await openDraw();
const fr = await findRun('t===5', 6, 1); const fg = await findRun('t===4', 7, 2);
await brush('path', 1); await drag([[fg[0] + 0.5, fg[1] + 1], [fg[0] + 6.5, fg[1] + 1]]);
const gen = await px('cMain', fr[0] + 3, fr[1] + 0.5, 6), drw = await px('cPath', fg[0] + 3.5, fg[1] + 1, 6);
check('forest: drawn path colour matches the generated trail', near(gen, drw, 32), `generated ${gen.map(Math.round)} drawn ${drw.map(Math.round)}`);
await p.click('#drDone');
await load('dungeon', 'GENT3'); await openDraw();
const dr = await findRun('t===1', 7, 2);
await brush('path', 1); await drag([[dr[0] + 0.5, dr[1] + 1], [dr[0] + 6.5, dr[1] + 1]]);
const gen2 = await px('cMain', dr[0] + 3.5, dr[1] + 1, 6), drw2 = await px('cPath', dr[0] + 3.5, dr[1] + 1, 6);
const l1 = 0.299 * gen2[0] + 0.587 * gen2[1] + 0.114 * gen2[2], l2 = 0.299 * drw2[0] + 0.587 * drw2[1] + 0.114 * drw2[2];
check('dungeon: drawn path is the dungeon stone (warm tan like the floor, not grey flagstone)', drw2[0] > drw2[2] + 10 && l2 > l1 * 0.45 && l2 < l1 * 1.6, `generated ${gen2.map(Math.round)} drawn ${drw2.map(Math.round)}`);
await p.click('#drDone');
check('no console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
