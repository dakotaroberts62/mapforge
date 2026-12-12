// Drawn rooms tests: node tools/test-rooms.mjs  (http://localhost:8765 by default; URL env overrides)
// Room / Corridor / Floor / Door / Remove sub-modes of the Draw tool's Room brush: carving real tiles on dungeon, cave, forest, town
// (painted + classic), preview, undo/redo, Clear drawings, saved maps + reload, player/TV sync + fog, PNG, night, decor/tokens, phone perf.
import { chromium } from 'playwright-core';
import fs from 'fs';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); };
const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' });
const p = await ctx.newPage(); hook(p, 'dm'); const cdp = await ctx.newCDPSession(p);
const ready = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 60000 });
await p.goto(HTTP); await ready(p);
const idle = async (lazy) => { if (!lazy) await p.evaluate(() => new Promise((r) => DM.Rooms.flush(r))); await p.waitForFunction(() => !DM.Rooms.busy && !document.getElementById('loading').classList.contains('on'), null, { timeout: 90000 }); await p.waitForTimeout(250); };
const load = (t, seed, size = 'medium') => p.evaluate(([t, seed, size]) => new Promise((r) => window.__mf.loadMap(t, size, seed, { done: r })), [t, seed, size]).then(() => p.waitForTimeout(500));
const scr = (cx, cy) => p.evaluate(([cx, cy]) => { const r = document.getElementById('viewport').getBoundingClientRect(), v = __mf.view, cp = __mf.info.cp; return [r.left + v.x + cx * cp * v.s, r.top + v.y + cy * cp * v.s]; }, [cx, cy]);
const drag = async (a, c, hold, lazy) => { const A = await scr(...a), C = await scr(...c); await p.mouse.move(...A); await p.mouse.down(); await p.mouse.move(C[0], C[1], { steps: 8 }); if (hold) return; await p.mouse.up(); await idle(lazy); };
const tap = async (cx, cy) => { const [x, y] = await scr(cx, cy); await p.mouse.click(x, y); await idle(); };
const openDraw = async () => { if (!(await p.evaluate(() => DM.Draw.state.drawing))) await p.click('#btnDraw'); await p.waitForTimeout(300); };
const mode = async (m, size) => { await p.click('#drStrip [data-brush="room"]'); await p.click(`#drRoomModes [data-rm="${m}"]`); if (size !== undefined) await p.click(`#drSizes [data-size="${size}"]`); };
const edits = () => p.evaluate(() => JSON.stringify(DM.Rooms.edits));
const tsig = (pg = p) => pg.evaluate(() => DM.Rooms.tileSig(__mf.map));
const tileAt = (x, y) => p.evaluate(([x, y]) => __mf.map.tiles[y * __mf.map.w + x], [x, y]);
const count = (pred) => p.evaluate((src) => { const m = __mf.map, f = new Function('t', 'm', 'return ' + src); let n = 0; for (const t of m.tiles) if (f(t, m)) n++; return n; }, pred);
const px = (id, cx, cy) => p.evaluate(([id, cx, cy]) => { const c = document.getElementById(id), cp = __mf.info.cp; return [...c.getContext('2d', { willReadFrequently: true }).getImageData(Math.floor(cx * cp), Math.floor(cy * cp), 1, 1).data]; }, [id, cx, cy]);
const lum = (a) => 0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2];
// an area of solid rock/void big enough for a room, away from the border
const findRock = (w, h) => p.evaluate(([w, h]) => { const m = __mf.map; for (let y = m.h - h - 2; y > 2; y--) for (let x = 2; x < m.w - w - 2; x++) { let ok = true; for (let j = -1; j <= h && ok; j++) for (let i = -1; i <= w; i++) if (m.tiles[(y + j) * m.w + x + i] !== 0) { ok = false; break; } if (ok) return [x, y]; } return null; }, [w, h]);

// ---------------------------------------------------------------- UI
await load('dungeon', 'ROOMS1'); await openDraw();
const ui = await p.evaluate(() => ({ brushes: [...document.querySelectorAll('#drStrip [data-brush]')].map((b) => b.dataset.brush).join(), modesHidden: document.getElementById('drRoomModes').hidden, redo: !!document.getElementById('drRedo') }));
check('Room brush sits in the draw tray (with redo); sub-modes hidden until Room is picked', ui.brushes === 'tree,rock,path,room,erase' && ui.modesHidden && ui.redo, JSON.stringify(ui));
await p.click('#drStrip [data-brush="room"]'); await p.waitForTimeout(150);
const ui2 = await p.evaluate(() => ({ modes: [...document.querySelectorAll('#drRoomModes [data-rm]')].filter((b) => !b.hidden).map((b) => b.textContent).join(), hidden: document.getElementById('drRoomModes').hidden, hint: document.getElementById('drHint').textContent }));
check('Room shows Room / Corridor / Floor / Door / Remove', !ui2.hidden && ui2.modes === 'Room,Corridor,Floor,Door,Remove', JSON.stringify(ui2));
const tray = await p.evaluate(() => { const r = document.getElementById('drawTray').getBoundingClientRect(); return { r: r.right, w: innerWidth, b: r.bottom, h: innerHeight }; });
check('tray still fits the phone screen', tray.r <= tray.w && tray.b <= tray.h, JSON.stringify(tray));

// ---------------------------------------------------------------- room: preview, carve, walls, grid, render
const spot = await findRock(6, 4); const [sx, sy] = spot;
const sig0 = await tsig(), floors0 = await count('t===1'), rooms0 = await p.evaluate(() => __mf.map.rooms.length);
const mainBefore = await px('cMain', sx + 3, sy + 2);
await mode('room'); await drag([sx + 0.5, sy + 0.5], [sx + 5.5, sy + 3.5], true);
const prev = await p.evaluate(() => { const c = document.getElementById('cRoomPrev'); return { shown: !!c && c.style.display === 'block' && c.width > 0, hint: document.getElementById('drHint').textContent }; });
check('dragging shows a live preview outline and the size in squares (6 × 4)', prev.shown && /6 × 4/.test(prev.hint), JSON.stringify(prev));
check('nothing is carved until the finger lifts', (await tsig()) === sig0);
await p.mouse.up(); await idle(true);
const quick = await p.evaluate(([x, y]) => { const cp = __mf.info.cp, d = document.getElementById('cMain').getContext('2d', { willReadFrequently: true }).getImageData(Math.floor((x + 1) * cp), Math.floor((y + 1) * cp), Math.floor(4 * cp), Math.floor(2 * cp)).data; let s = 0, n = 0; for (let i = 0; i < d.length; i += 4 * 37) { s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n++; } return [s / n, 0, 0]; }, [sx, sy]), dirty = await p.evaluate(() => DM.Rooms.dirty);
check('instant feedback: the carved room is on screen right away (quick paint) while the full repaint is still pending', dirty === true && quick[0] > lum(mainBefore) + 15, `${mainBefore} -> ${quick[0]}`);
await idle();
check('Room: the rectangle becomes real floor tiles', (await count('t===1')) - floors0 === 24 && (await tileAt(sx, sy)) === 1 && (await tileAt(sx + 5, sy + 3)) === 1, `+${(await count('t===1')) - floors0}`);
check('walls stay around it (the squares just outside are still rock) and generated rooms list is untouched', (await tileAt(sx - 1, sy)) === 0 && (await tileAt(sx + 6, sy + 2)) === 0 && (await tileAt(sx + 2, sy + 4)) === 0 && (await p.evaluate(() => __mf.map.rooms.length)) === rooms0);
const mainAfter = await px('cMain', sx + 3, sy + 2);
check('the base layer was re-rendered: the new room is painted as floor (lighter than the rock it replaced)', lum(mainAfter) > lum(mainBefore) + 25, `${mainBefore} -> ${mainAfter}`);
const gridAlpha = await p.evaluate(([x, y]) => { const c = document.getElementById('cGrid'), cp = __mf.info.cp, g = c.getContext('2d', { willReadFrequently: true }); return g.getImageData(Math.round((x + 2) * cp), Math.round((y + 1.5) * cp), 1, 1).data[3] + g.getImageData(Math.round((x + 2.5) * cp), Math.round((y + 1) * cp), 1, 1).data[3]; }, [sx, sy]);
check('grid lines cover the new room', gridAlpha > 40, 'alpha ' + gridAlpha);
check('tokens can walk there, props can be placed there', await p.evaluate(([x, y]) => DM.walkable(__mf.map, x + 2, y + 1) && DM.Decor.placementError(__mf.map, [], { kind: 'barrel', x: x + 2, y: y + 1, rot: 0, s: 1 }) === null, [sx, sy]));
const decor0 = await p.evaluate(() => DM.DecorUI.state.items.length);

// ---------------------------------------------------------------- corridor to the nearest floor, auto door
const floorRow = await p.evaluate(([x, y]) => { const m = __mf.map; for (let yy = y - 2; yy > 2; yy--) for (let xx = 2; xx < m.w - 2; xx++) if (m.tiles[yy * m.w + xx] === 1 && m.tiles[(yy + 1) * m.w + xx] === 0 && m.tiles[(yy + 2) * m.w + xx] === 0) return [xx, yy]; return null; }, [sx, sy]);
await mode('corr', 0); await drag([sx + 2.5, sy + 0.5], [floorRow ? floorRow[0] + 0.5 : sx + 2.5, floorRow ? floorRow[1] + 1.5 : sy - 3.5]);
const e1 = JSON.parse(await edits());
check('Corridor: an L/straight corridor op is added and carves floor', e1.length === 2 && e1[1][0] === 'c', JSON.stringify(e1[1]));
check('the corridor connects the room to the old map (walkable path from the room to a generated floor)', await p.evaluate(([x, y, f]) => { const m = __mf.map, seen = new Set([y * m.w + x]), q = [[x, y]]; while (q.length) { const [cx, cy] = q.pop(); if (cx === f[0] && cy === f[1]) return true; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = cx + dx, ny = cy + dy, k = ny * m.w + nx; if (nx < 0 || ny < 0 || nx >= m.w || ny >= m.h || seen.has(k) || !DM.walkable(m, nx, ny)) continue; seen.add(k); q.push([nx, ny]); } } return false; }, [sx + 2, sy, floorRow || [sx + 2, sy]]));

// ---------------------------------------------------------------- door tool
const wall = await p.evaluate(() => { const m = __mf.map; for (let y = 2; y < m.h - 2; y++) for (let x = 2; x < m.w - 2; x++) if (m.tiles[y * m.w + x] === 0 && m.tiles[y * m.w + x - 1] === 1 && m.tiles[y * m.w + x + 1] === 1 && m.tiles[(y - 1) * m.w + x] === 0 && m.tiles[(y + 1) * m.w + x] === 0) return [x, y]; return null; });
if (wall) {
  const doors0 = await p.evaluate(() => __mf.map.doors.length);
  await mode('door'); await tap(wall[0] + 0.5, wall[1] + 0.5);
  check('Door tool: tapping a thin wall between two rooms opens it and hangs a door', (await tileAt(wall[0], wall[1])) === 1 && (await p.evaluate(() => __mf.map.doors.length)) === doors0 + 1, `doors ${doors0} -> ${await p.evaluate(() => __mf.map.doors.length)}`);
  await tap(wall[0] + 0.05, wall[1] + 0.5);
  check('tapping the door again changes it (door -> locked)', await p.evaluate(([x, y]) => __mf.map.doors.some((d) => d.kind === 'locked' && d.y === y && (d.x === x - 1 || d.x === x)), wall));
  await tap(wall[0] + 0.05, wall[1] + 0.5); await tap(wall[0] + 0.05, wall[1] + 0.5);
  check('and cycles on to arch, then removes it', await p.evaluate(([x, y]) => !__mf.map.doors.some((d) => d.y === y && (d.x === x - 1 || d.x === x) && d.dx === 1), wall));
} else check('found a wall to open', false);

// ---------------------------------------------------------------- floor + remove + undo/redo
const sigRoom = await tsig();
await mode('floor', 0); const fr = await findRock(3, 1);
await drag([fr[0] + 0.5, fr[1] + 0.5], [fr[0] + 2.5, fr[1] + 0.5]);
check('Floor: freeform squares are carved', (await tileAt(fr[0], fr[1])) === 1 && (await tileAt(fr[0] + 2, fr[1])) === 1);
await mode('remove', 1); await drag([fr[0] - 0.5, fr[1] + 0.5], [fr[0] + 3.5, fr[1] + 0.5]);
check('Remove: carved squares go back to the generated map (rock again)', (await tileAt(fr[0], fr[1])) === 0 && (await tileAt(fr[0] + 2, fr[1])) === 0);
const sigNow = await tsig(), nEd = JSON.parse(await edits()).length;
await p.click('#drUndo'); await idle();
check('Undo reverts one stroke (the Remove)', (await tileAt(fr[0], fr[1])) === 1 && JSON.parse(await edits()).length === nEd - 1);
await p.click('#drRedo'); await idle();
check('Redo re-applies it', (await tsig()) === sigNow && JSON.parse(await edits()).length === nEd);
await p.click('#drUndo'); await idle(); await p.click('#drUndo'); await idle();
check('Undo twice also takes the Floor stroke back', (await tileAt(fr[0], fr[1])) === 0);
await p.click('#drRedo'); await idle(); await p.click('#drRedo'); await idle();
check('redo stack restores both', (await tsig()) === sigNow);
check('props that were auto-placed did not reshuffle because of the edits', (await p.evaluate(() => DM.DecorUI.state.items.length)) === decor0);

// ---------------------------------------------------------------- Clear drawings includes rooms (with undo)
const sigDrawn = await tsig();
await p.click('#drClear'); await p.click('#drClear'); await idle();
check('Clear drawings removes drawn rooms too (map back to generated tiles)', (await tsig()) === sig0 && (await edits()) === '[]');
await p.click('#drUndo'); await idle();
check('undo of Clear brings the rooms back', (await tsig()) === sigDrawn);

// ---------------------------------------------------------------- saved maps, reload, PNG, night
const want = await edits();
await p.click('#drDone'); await p.waitForTimeout(300);
await load('cave', 'OTHERROOM');
check('another map starts without edits', (await edits()) === '[]');
await p.selectOption('#saved', { index: await p.evaluate(() => [...document.getElementById('saved').options].findIndex((o) => o.value.includes('ROOMS1'))) });
await ready(p); await p.waitForTimeout(900);
check('Saved maps dropdown restores the drawn rooms (stored as an edit list, not tiles)', (await edits()) === want && (await tsig()) === sigDrawn && (await p.evaluate(() => { const r = JSON.parse(localStorage.getItem('mapforge.v1')).maps; const k = Object.keys(r).find((x) => x.includes('ROOMS1')); return !!r[k].edits && !r[k].tiles && JSON.stringify(r[k].edits).length < 900; })));
await p.reload(); await ready(p); await p.waitForTimeout(900);
check('drawn rooms survive a reload', (await edits()) === want && (await tsig()) === sigDrawn && lum(await px('cMain', sx + 3, sy + 2)) > lum(mainBefore) + 25);
const dl = p.waitForEvent('download', { timeout: 30000 }); await p.click('#btnSave'); const d = await dl;
const png = fs.readFileSync(await d.path());
const pr = await p.evaluate(async ([b64, x, y]) => { const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob()); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); const cp = im.width / __mf.map.w; return [...g.getImageData(Math.floor((x + 2.5) * cp), Math.floor((y + 1.5) * cp), 1, 1).data]; }, [png.toString('base64'), sx, sy]);
check('Save PNG includes the new room', lum(pr) > lum(mainBefore) + 25, `png ${pr}`);
await p.evaluate(() => DM.Night.set(true)); await p.waitForTimeout(900);
check('night mode with a drawn room is fine (overlay + animation layers alive)', await p.evaluate(() => document.getElementById('cNight').width > 0 && document.getElementById('cAnim').width > 0));
await p.evaluate(() => DM.Night.set(false)); await p.waitForTimeout(300);

// ---------------------------------------------------------------- player / TV view: sync + fog
await load('dungeon', 'ROOMSTV');
const tv = await ctx.newPage(); hook(tv, 'tv'); await tv.goto(HTTP + '?view=player'); await tv.waitForTimeout(1500);
await p.evaluate(() => { __mf.S.fog.on = true; __mf.commit(); }); await p.waitForTimeout(500);
await openDraw(); const sp2 = await findRock(5, 4);
await mode('room'); await drag([sp2[0] + 0.5, sp2[1] + 0.5], [sp2[0] + 4.5, sp2[1] + 3.5]);
await tv.waitForFunction(() => !DM.Rooms.busy && DM.Rooms.edits.length === 1, null, { timeout: 60000 }); await tv.waitForTimeout(700);
check('player/TV view gets the same edited tiles', (await tsig(tv)) === (await tsig()) && (await tsig()) !== (await tsig(p).then(() => 0)));
const fogT = await tv.evaluate(([x, y]) => ({ on: __mf.S.fog.on, cell: __mf.S.fog.cells[(y + 1) * __mf.map.w + x + 2], vis: getComputedStyle(document.getElementById('cFog')).display }), sp2);
check('new rooms start fogged on the player view', fogT.on && fogT.cell === 0 && fogT.vis !== 'none', JSON.stringify(fogT));
await p.evaluate(([x, y]) => { DM.Fog.paint(__mf.S.fog, x + 2, y + 1.5, 4, true); __mf.commit(); }, sp2); await tv.waitForTimeout(800);
check('DM can reveal it (player fog cell opens)', (await tv.evaluate(([x, y]) => __mf.S.fog.cells[(y + 1) * __mf.map.w + x + 2], sp2)) === 1);
await p.click('#drUndo'); await idle(); await tv.waitForFunction(() => DM.Rooms.edits.length === 0, null, { timeout: 60000 });
check('undo on the DM screen reverts the player view too', (await tsig(tv)) === (await tsig()));
await tv.close();

// ---------------------------------------------------------------- every map type, painted + classic
for (const style of ['painted', 'classic']) {
  await p.evaluate((c) => { DM.paintedOff = c; }, style === 'classic');
  for (const [t, seed] of [['dungeon', 'ROOMD'], ['cave', 'ROOMC'], ['forest', 'ROOMF'], ['town', 'ROOMN']]) {
    let area = null;
    for (let k = 0; k < 6 && !area; k++) { await load(t, seed + style[0] + k); await openDraw();
    area = await p.evaluate(([t]) => { const m = __mf.map, want = (t === 'dungeon' || t === 'cave') ? 0 : -1; for (let y = m.h - 8; y > 2; y--) for (let x = 2; x < m.w - 9; x++) { let ok = true; for (let j = -1; j <= 4 && ok; j++) for (let i = -1; i <= 6; i++) { const v = m.tiles[(y + j) * m.w + x + i]; if (want === 0 ? v !== 0 : !(v === 4 || v === 3)) { ok = false; break; } } if (ok) return [x, y]; } return null; }, [t]); }
    if (!area) { check(`${style} ${t}: found a spot`, false); continue; }
    const before = await tsig(); await mode('room'); await drag([area[0] + 0.5, area[1] + 0.5], [area[0] + 5.5, area[1] + 3.5]);
    const v = await tileAt(area[0] + 2, area[1] + 1);
    const want = { dungeon: 1, cave: 1, forest: 4, town: 7 }[t];
    const bad = t === 'forest';
    const st = await p.evaluate(() => ({ eb: (__mf.map.extraBuildings || []).length, alive: document.getElementById('cMain').width > 0 }));
    check(`${style} ${t}: Room carves ${t === 'forest' ? 'a clearing' : t === 'town' ? 'a building' : 'a room'} (tile ${want})`, ((await tsig()) !== before || bad) && v === want && st.alive && (t !== 'town' || st.eb === 1), JSON.stringify({ v, st }));
    if (t === 'town' || t === 'forest') { await mode('corr', 0); await drag([area[0] + 6.5, area[1] + 1.5], [area[0] + 6.5, area[1] + 5.5]); check(`${style} ${t}: a trail/lane can be drawn too`, (await edits()).includes('"c"') && (await tileAt(area[0] + 6, area[1] + 3)) === 5); }
    await p.click('#drUndo'); await idle(); await p.click('#drDone');
  }
}
await p.evaluate(() => { DM.paintedOff = false; });
// forest clearing really removes trees
await load('forest', 'ROOMTREES'); await openDraw();
const tr0 = await count('t===3'), gen0 = await p.evaluate(() => DM.Trees.items().filter((i) => i.kind === 'tree').length);
const dense = await p.evaluate(() => { const m = __mf.map; let best = null, bn = 0; for (let y = 3; y < m.h - 8; y++) for (let x = 3; x < m.w - 9; x++) { let n = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) if (m.tiles[(y + j) * m.w + x + i] === 3) n++; if (n > bn) { bn = n; best = [x, y]; } } return best; });
await mode('room'); await drag([dense[0] + 0.5, dense[1] + 0.5], [dense[0] + 5.5, dense[1] + 3.5]);
check('forest clearing removes the trees inside it (map tiles and the drawn tree art)', (await count('t===3')) < tr0 && (await p.evaluate(() => DM.Trees.items().filter((i) => i.kind === 'tree').length)) < gen0, `${tr0} -> ${await count('t===3')}`);
await p.click('#drDone');

// ---------------------------------------------------------------- phone: Large map at 4x CPU throttle, memory
await load('dungeon', 'ROOMBIG', 'large'); await openDraw();
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
const big = await findRock(8, 5); await mode('room');
const t0 = Date.now(); await drag([big[0] + 0.5, big[1] + 0.5], [big[0] + 7.5, big[1] + 4.5], false, true); const qms = Date.now() - t0;
const t1 = Date.now(); await idle(); const ms = Date.now() - t1;
const mem = await p.evaluate(() => ({ px: __mf.info.W * __mf.info.H, alive: document.getElementById('cMain').width > 0 }));
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
check('Large dungeon at 4x CPU throttle: the carved room shows within 3 s (drag + commit) (full repaint follows)', qms < 3000 && mem.alive, `${qms} ms`);
check('and the full repaint finishes (< 25 s)', ms < 25000, `${ms} ms`);
check('base layer still within the phone pixel budget', mem.px <= 3.6e6, JSON.stringify(mem));
console.log('INFO large-map at 4x throttle: room visible after', qms, 'ms; full repaint', ms, 'ms');
await p.click('#drUndo'); await idle();
const cached = Date.now(); await p.click('#drRedo'); await idle(); console.log('INFO redo (cached paint):', Date.now() - cached, 'ms');
check('no console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
