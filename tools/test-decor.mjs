// Decorations tests: node tools/test-decor.mjs  (single-file build via file:// + player sync over http://localhost:8765)
import { chromium } from 'playwright-core';
const FILE = 'file:///workspace/dnd-map-app/dnd-maps.html';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
const p = await ctx.newPage(); const errs = [];
const hook = (pg, tag) => { pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); pg.on('pageerror', (e) => errs.push(tag + ' PAGEERR ' + e.message)); };
hook(p, 'dm');
const readyOn = (pg) => pg.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
const ready = () => readyOn(p);
const res = [];
const check = (n, c) => { res.push(!!c); console.log(c ? 'PASS' : 'FAIL', n); };
const load = async (t, s = 'medium', seed = 'DECOR1') => { await p.evaluate(([t, s, seed]) => __mf.loadMap(t, s, seed), [t, s, seed]); await ready(); };
const items = () => p.evaluate(() => DM.DecorUI.state.items.map((i) => ({ ...i })));
const enc = () => p.evaluate(() => JSON.stringify(DM.Decor.encode(DM.DecorUI.state.items)));
const cellPt = (x, y, fx = 0.5, fy = 0.5) => p.evaluate(([x, y, fx, fy]) => { const v = __mf.view, c = __mf.info.cp, r = document.getElementById('viewport').getBoundingClientRect(); return [r.left + v.x + (x + fx) * c * v.s, r.top + v.y + (y + fy) * c * v.s]; }, [x, y, fx, fy]);
const zoomTo = (cx, cy, k) => p.evaluate(([cx, cy, k]) => { const v = __mf.view, c = __mf.info.cp, r = document.getElementById('viewport').getBoundingClientRect(); v.s = v.fitS * k; v.x = r.width / 2 - cx * c * v.s; v.y = r.height / 2 - cy * c * v.s; v.user = true; document.getElementById('stage').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`; }, [cx, cy, k]);
const tap = async (x, y, fx, fy) => { const [px, py] = await cellPt(x, y, fx, fy); await p.mouse.click(px, py); await p.waitForTimeout(60); };

await p.goto(FILE); await ready();
await p.evaluate(() => localStorage.clear());
await p.reload(); await ready();
check('single file has decor engine + UI', await p.evaluate(() => !!(DM.Decor && DM.DecorUI && document.getElementById('cDecor') && document.getElementById('decorTray'))));
check('decor layer sits below tokens and fog', await p.evaluate(() => { const ids = [...document.getElementById('stage').children].map((e) => e.id); return ids.indexOf('cDecor') > ids.indexOf('cMain') && ids.indexOf('cDecor') < ids.indexOf('tokLayer') && ids.indexOf('tokLayer') < ids.indexOf('cFog'); }));

// ---- auto-scatter: on by default, deterministic, sensible
const rules = await p.evaluate(() => {
  const D = DM.Decor, T = DM.T, out = { combos: 0, empty: [], badCell: 0, door: 0, corridor: 0, split: 0, nondet: 0 };
  const FLOOR = new Set([T.FLOOR, T.GRASS, T.PATH, T.COBBLE, T.WBLD, T.FIELD, T.GARDEN, T.BRIDGE]); // [town-organic] new walkable town tiles
  const INDOOR = new Set(['table', 'chair', 'bookshelf', 'statue', 'rug', 'bed', 'altar', 'brazier', 'torch']), OUTDOOR = new Set([T.FIELD, T.GARDEN, T.FENCE, T.BRIDGE]); // [town-organic]
  const regions = (m, blocked) => { const seen = new Uint8Array(m.w * m.h); let n = 0; const ok = (x, y) => { const t = DM.tileAt(m, x, y); return t !== -1 && t !== T.ROCK && t !== T.TREE && t !== T.WATER && !blocked.has(y * m.w + x); };
    for (let i = 0; i < m.w * m.h; i++) { const x0 = i % m.w, y0 = (i / m.w) | 0; if (seen[i] || !ok(x0, y0)) continue; n++; const st = [i]; seen[i] = 1;
      while (st.length) { const c = st.pop(), cx = c % m.w, cy = (c / m.w) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = cx + dx, Y = cy + dy, j = Y * m.w + X; if (X < 0 || Y < 0 || X >= m.w || Y >= m.h || seen[j] || !ok(X, Y)) continue; seen[j] = 1; st.push(j); } } } return n; };
  for (const t of ['dungeon', 'cave', 'forest', 'town']) for (const s of ['small', 'medium', 'large']) for (let k = 0; k < 6; k++) {
    const m = DM.generate(t, s, 'R' + k + t), its = D.scatter(m); out.combos++;
    if (!its.length) out.empty.push(t + s + k);
    if (JSON.stringify(D.encode(its)) !== JSON.stringify(D.encode(D.scatter(DM.generate(t, s, 'R' + k + t))))) out.nondet++;
    const doors = new Set(m.doors.map((d) => d.y * m.w + d.x)), blocked = new Set();
    const roomOf = (x, y) => m.rooms.some((r) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h);
    for (const it of its) for (const [x, y] of D.cells(it)) {
      if (!FLOOR.has(DM.tileAt(m, x, y))) out.badCell++;
      if (INDOOR.has(it.kind) && OUTDOOR.has(DM.tileAt(m, x, y))) out.badCell++; // [town-organic] no furniture on fields/gardens
      if (doors.has(y * m.w + x)) out.door++;
      if (t === 'dungeon' && !roomOf(x, y)) out.corridor++;
      if (D.layerOf(it.kind) === 'obj') blocked.add(y * m.w + x);
    }
    if (regions(m, blocked) !== regions(m, new Set())) out.split++;
  }
  return out;
});
console.log('scatter rules', JSON.stringify(rules));
check(`auto-scatter places props on every map type/size (${rules.combos} maps)`, rules.empty.length === 0);
check('auto-scatter is deterministic from the seed', rules.nondet === 0);
check('auto-scatter never on walls/rock/trees/water', rules.badCell === 0);
check('auto-scatter never on doors', rules.door === 0);
check('auto-scatter keeps dungeon corridors clear', rules.corridor === 0);
check('auto-scatter never cuts off part of the map', rules.split === 0);
await load('dungeon', 'medium', 'DECOR1'); const e1 = await enc();
await load('cave', 'medium', 'DECOR1'); await load('dungeon', 'medium', 'DECOR1'); const e2 = await enc();
await load('dungeon', 'medium', 'DECOR2'); const e3 = await enc();
check('auto-scatter on by default in the app', JSON.parse(e1).items.length > 5);
check('same seed -> same props in the app, other seed differs', e1 === e2 && e1 !== e3);
check('themed per map type', await p.evaluate(() => { const D = DM.Decor; const f = D.scatter(DM.generate('forest', 'medium', 'TH1')).map((i) => i.kind), d = D.scatter(DM.generate('dungeon', 'medium', 'TH1')).map((i) => i.kind); return f.includes('rock') && !f.includes('bookshelf') && !d.includes('tree') && (d.includes('torch') || d.includes('barrel') || d.includes('crate')); }));

// ---- engine rules: snapping, rotate, remove, walls/doors
const eng = await p.evaluate(() => {
  const D = DM.Decor, m = DM.generate('dungeon', 'medium', 'ENG1'), T = DM.T, its = [];
  const r = m.rooms[0], d = m.doors[0];
  let rock = null; for (let y = 0; y < m.h && !rock; y++) for (let x = 0; x < m.w; x++) if (DM.tileAt(m, x, y) === T.ROCK) { rock = [x, y]; break; }
  const out = {};
  out.wall = D.place(m, its, 'barrel', rock[0], rock[1], 0).reason;
  out.door = D.place(m, its, 'crate', d.x, d.y, 0).reason;
  out.unknown = D.place(m, its, 'dragon', r.x, r.y, 0).reason;
  // find a spot where a cart fits both ways
  let spot = null; for (let y = r.y; y < r.y + r.h && !spot; y++) for (let x = r.x; x < r.x + r.w; x++) if (D.canPlace(m, its, { kind: 'cart', x, y, rot: 0 }) && D.canPlace(m, its, { kind: 'cart', x, y, rot: 1 }) && D.canPlace(m, its, { kind: 'cart', x: x - 1, y: y - 1, rot: 0 })) { spot = [x, y]; break; }
  const pl = D.place(m, its, 'cart', spot[0], spot[1], 0); out.placed = pl.ok;
  const c = pl.item; out.f0 = D.footprint(c.kind, c.rot);
  out.rot1 = D.rotate(m, its, c.id).ok; out.f1 = D.footprint(c.kind, c.rot); out.r1 = c.rot;
  D.rotate(m, its, c.id); D.rotate(m, its, c.id); D.rotate(m, its, c.id); out.r4 = c.rot;
  out.occupied = D.place(m, its, 'crate', c.x, c.y, 0).reason;
  out.rugOver = D.place(m, its, 'rug', c.x, c.y, 0).ok; // floor layer may sit under props
  out.itemAtTop = D.itemAt(its, c.x, c.y).kind;
  out.moveWall = D.move(m, its, c.id, rock[0], rock[1]).ok;
  out.removed = D.remove(its, c.id) && !its.includes(c);
  out.decodeJunk = D.decode({ v: 1, items: [['dragon', 1, 1, 0], null, ['barrel', 'x', 2], ['barrel', 3.4, 4, 7, 5]] });
  out.decodeNull = D.decode(undefined).length + D.decode(null).length;
  return out;
});
console.log('engine', JSON.stringify(eng));
check('engine refuses walls/rock', eng.wall === 'blocked');
check('engine refuses doors', eng.door === 'door');
check('engine refuses unknown kinds', eng.unknown === 'unknown-kind');
check('rotate 90°: 2x1 cart becomes 1x2', eng.placed && eng.rot1 && eng.r1 === 1 && eng.f0.w === 2 && eng.f0.h === 1 && eng.f1.w === 1 && eng.f1.h === 2);
check('four rotations return to start', eng.r4 === 0);
check('props cannot stack, rugs can go under them', eng.occupied === 'occupied' && eng.rugOver && eng.itemAtTop === 'cart');
check('move onto a wall is refused', eng.moveWall === false);
check('remove works', eng.removed);
check('decode skips junk, rounds coords, clamps rotation', eng.decodeJunk.length === 1 && eng.decodeJunk[0].x === 3 && eng.decodeJunk[0].rot === 3 && eng.decodeNull === 0);

// ---- UI: palette, place with snapping, rotate, drag, erase
await load('dungeon', 'medium', 'UI1');
await p.click('#btnDecor'); await p.waitForTimeout(250);
check('palette opens', await p.evaluate(() => !document.getElementById('decorTray').hidden && document.body.classList.contains('decor-edit')));
const order = await p.$$eval('#dtStrip .dt-item[data-tool]', (e) => e.map((x) => x.dataset.tool));
check('palette lists themed props first and the full set', order[2] === 'torch' && ['tree', 'tent', 'well', 'cart'].every((k) => order.includes(k)) && order.length === 2 + Object.keys(await p.evaluate(() => DM.Decor.KINDS)).length);
const room = await p.evaluate(() => { const r = __mf.map.rooms.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0]; return { x: r.x, y: r.y, w: r.w, h: r.h }; });
await zoomTo(room.x + room.w / 2, room.y + room.h / 2, 3);
const free = await p.evaluate((r) => { const its = DM.DecorUI.state.items; for (let y = r.y + 1; y < r.y + r.h - 1; y++) for (let x = r.x + 1; x < r.x + r.w - 2; x++) if (![[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]].some(([dx, dy]) => DM.Decor.itemAt(its, x + dx, y + dy)) && DM.Decor.canPlace(__mf.map, its, { kind: 'table', x, y, rot: 1 }) && DM.Decor.canPlace(__mf.map, its, { kind: 'table', x, y, rot: 0 })) return [x, y]; return null; }, room);
await p.click('.dt-item[data-tool="barrel"]');
const n0 = (await items()).length;
await tap(free[0], free[1], 0.83, 0.21); // off-centre tap
const afterPlace = await items(); const placed = afterPlace.find((i) => i.kind === 'barrel' && i.x === free[0] && i.y === free[1]);
check('tap places a prop snapped to the tapped cell', afterPlace.length === n0 + 1 && !!placed && Number.isInteger(placed.x));
check('new prop is selected', await p.evaluate((id) => DM.DecorUI.state.sel === id, placed.id));
await tap(free[0], free[1]); // tap selected again -> rotate
check('tap on selected prop rotates it 90°', (await items()).find((i) => i.id === placed.id).rot === 1);
await p.click('#dtRot');
check('rotate button rotates selected prop', (await items()).find((i) => i.id === placed.id).rot === 2);
// drag it one cell right
const [ax, ay] = await cellPt(free[0], free[1]); const [bx, by] = await cellPt(free[0] + 1, free[1], 0.6, 0.45);
await p.mouse.move(ax, ay); await p.mouse.down(); for (let i = 1; i <= 6; i++) await p.mouse.move(ax + (bx - ax) * i / 6, ay + (by - ay) * i / 6); await p.mouse.up(); await p.waitForTimeout(80);
const dragged = (await items()).find((i) => i.id === placed.id);
check('drag moves the prop and it snaps to the grid', dragged.x === free[0] + 1 && dragged.y === free[1]);
// wall tap refused
const wallCell = await p.evaluate((r) => [r.x - 1, r.y + 1], room);
const n1 = (await items()).length;
await p.click('.dt-item[data-tool="crate"]');
await tap(wallCell[0], wallCell[1]);
check('tap on a wall places nothing (toast explains)', (await items()).length === n1 && /walls/.test(await p.textContent('#toast')));
// 2x1 table: footprint & rotation in UI
await p.click('.dt-item[data-tool="table"]'); await tap(free[0], free[1] + 2);
const tb = (await items()).slice(-1)[0];
check('2x1 prop placed with a 2x1 footprint', tb.kind === 'table' && await p.evaluate((t) => { const f = DM.Decor.footprint(t.kind, t.rot); return f.w * f.h === 2; }, tb));
// erase tool
await p.click('.dt-item[data-tool="erase"]');
await tap(dragged.x, dragged.y);
check('erase tool removes the tapped prop', !(await items()).some((i) => i.id === placed.id));
// select + trash button
await p.click('.dt-item[data-tool="select"]'); await tap(tb.x, tb.y);
check('select tool selects a prop', await p.evaluate((id) => DM.DecorUI.state.sel === id, tb.id));
await p.click('#dtDel');
check('trash button removes the selected prop', !(await items()).some((i) => i.id === tb.id));

// ---- touch targets + layouts
const tooSmall = async () => p.$$eval('#decorTray button', (bs) => bs.filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && (r.width < 44 || r.height < 44); }).map((x) => x.id || x.dataset.tool));
check('portrait: all palette buttons >= 44px', (await tooSmall()).length === 0);
check('portrait: palette inside the screen', await p.evaluate(() => { const r = document.getElementById('decorTray').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height < innerHeight * 0.3; }));
await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(250);
check('landscape: all palette buttons >= 44px', (await tooSmall()).length === 0);
check('landscape: palette inside the map area', await p.evaluate(() => { const r = document.getElementById('decorTray').getBoundingClientRect(), v = document.getElementById('viewport').getBoundingClientRect(); return r.left >= v.left && r.right <= v.right && r.bottom <= v.bottom && r.height <= v.height * 0.5; }));
await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(250);

// ---- TV / mirror hides editing
await p.evaluate(() => __mf.enterMirror()); await p.waitForTimeout(250);
check('mirror mode closes the palette', await p.evaluate(() => getComputedStyle(document.getElementById('decorTray')).display === 'none' && !DM.DecorUI.state.editing && !document.body.classList.contains('decor-edit')));
check('props still shown on the TV view', await p.evaluate(() => getComputedStyle(document.getElementById('cDecor')).display !== 'none' && DM.DecorUI.state.items.length > 0));
await p.evaluate(() => __mf.exitMirror()); await p.waitForTimeout(200);

// ---- save / load roundtrip
const edited = await enc();
const rec = await p.evaluate(() => { const db = JSON.parse(localStorage.getItem('mapforge.v1')); return db.maps['dungeon|medium|UI1']; });
check('edited props saved with the map (no tokens needed)', !!rec && rec.decor && rec.decor.v === 1 && JSON.stringify(rec.decor) === edited);
await load('town', 'small', 'ELSE'); await load('dungeon', 'medium', 'UI1');
check('props restored when the map is loaded again', (await enc()) === edited);
await p.reload(); await ready(); await load('dungeon', 'medium', 'UI1');
check('props restored after an app restart', (await enc()) === edited);
check('saved maps list includes the decorated map', await p.evaluate(() => [...document.querySelectorAll('#saved option')].some((o) => o.value === 'dungeon|medium|UI1')));
// legacy record (pre-decor) still loads
await p.evaluate(() => { const db = JSON.parse(localStorage.getItem('mapforge.v1')); db.maps['cave|small|OLD1'] = { type: 'cave', size: 'small', seed: 'OLD1', t: Date.now(), tokens: [{ id: 'x1', name: 'Thorin', kind: 'pc', color: '#2f6fd0', size: 'medium', x: 5, y: 5, hidden: false, label: 'Th', icon: '', cls: '' }], fog: { on: false, rle: '' } }; localStorage.setItem('mapforge.v1', JSON.stringify(db)); });
const errBefore = errs.length;
await load('cave', 'small', 'OLD1');
check('old saved map without decorations loads (tokens kept, props auto)', await p.evaluate(() => __mf.S.tokens.length === 1 && DM.DecorUI.state.items.length > 0 && !DM.DecorUI.state.edited) && errs.length === errBefore);
// auto toggle
await p.uncheck('#chkDecorAuto');
check('turning auto-scatter off clears an untouched map', (await items()).length === 0);
await load('forest', 'medium', 'NOAUTO');
check('auto-scatter off: new maps start without props', (await items()).length === 0);
await load('dungeon', 'medium', 'UI1');
check('auto-scatter off: edited map keeps its props', (await enc()) === edited);
await p.reload(); await ready();
check('auto-scatter setting persists', await p.evaluate(() => !document.getElementById('chkDecorAuto').checked && !DM.DecorUI.state.auto));
await p.check('#chkDecorAuto');
// clear (two taps) persists an empty edited map
await load('dungeon', 'medium', 'UI1');
await p.click('#btnDecorClear'); check('clear needs a second tap', (await items()).length > 0);
await p.click('#btnDecorClear'); check('second tap clears all props', (await items()).length === 0);
await load('cave', 'small', 'X'); await load('dungeon', 'medium', 'UI1');
check('cleared map stays empty after reload (even with auto-scatter on)', (await items()).length === 0);
await p.click('#btnDecorScatter');
check('Scatter button restores the seeded layout', JSON.parse(await enc()).items.length > 0);

// ---- player view sync over http (second screen)
const dm = await ctx.newPage(); hook(dm, 'dm-http');
await dm.goto(HTTP + '#t=town&s=small&seed=SYNC1'); await readyOn(dm);
const tv = await ctx.newPage(); hook(tv, 'tv');
await tv.setViewportSize({ width: 1280, height: 720 });
await tv.goto(HTTP + '?view=player'); await tv.waitForTimeout(800);
await dm.evaluate(() => document.getElementById('btnGrid').click()); await dm.evaluate(() => document.getElementById('btnGrid').click());
await tv.waitForFunction(() => !document.body.classList.contains('no-state') && !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
await tv.waitForTimeout(400);
const dmEnc = await dm.evaluate(() => JSON.stringify(DM.Decor.encode(DM.DecorUI.state.items)));
check('player view receives the props', (await tv.evaluate(() => JSON.stringify(DM.Decor.encode(DM.DecorUI.state.items)))) === dmEnc && JSON.parse(dmEnc).items.length > 0);
check('player view has no decor controls', await tv.evaluate(() => !document.getElementById('decorTray') && !document.getElementById('decorSection')));
await dm.evaluate(() => { const U = DM.DecorUI.state; U.items.splice(0, 1); DM.DecorUI.redraw(); __mf.commit(); });
await tv.waitForTimeout(400);
check('prop edits sync to the player view', (await tv.evaluate(() => DM.DecorUI.state.items.length)) === (await dm.evaluate(() => DM.DecorUI.state.items.length)));

console.log('errors', errs);
check('no console errors', errs.length === 0);
const failed = res.filter((x) => !x).length;
console.log(failed ? `SOME FAILED (${failed}/${res.length})` : `ALL PASSED (${res.length})`);
await b.close();
process.exit(failed ? 1 : 0);
