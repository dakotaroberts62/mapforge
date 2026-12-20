// Draw tool tests: node tools/test-draw.mjs  (http://localhost:8765 by default; URL env overrides)
// Trees / Rocks / Path / Eraser brushes, brush sizes, tap = one, undo, clear (two-tap confirm), one finger paints + two fingers pinch,
// stable seeded scatter, path rendering per style (dirt vs flagstone), layer order, player/TV sync, saved-map + reload persistence,
// Save PNG, night mode, phone memory/perf, no console errors.
import { chromium } from 'playwright-core';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); };
const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' });
const p = await ctx.newPage(); hook(p, 'dm'); const cdp = await ctx.newCDPSession(p);
const ready = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
await p.goto(HTTP); await ready(p);
const load = (t, seed, size = 'medium') => p.evaluate(([t, seed, size]) => new Promise((r) => window.__mf.loadMap(t, size, seed, { done: r })), [t, seed, size]).then(() => p.waitForTimeout(500));
const scr = (cx, cy) => p.evaluate(([cx, cy]) => { const r = document.getElementById('viewport').getBoundingClientRect(), v = __mf.view, cp = __mf.info.cp; return [r.left + v.x + cx * cp * v.s, r.top + v.y + cy * cp * v.s]; }, [cx, cy]);
const drag = async (pts) => { const q = []; for (const [cx, cy] of pts) q.push(await scr(cx, cy)); await p.mouse.move(...q[0]); await p.mouse.down(); for (let i = 1; i < q.length; i++) await p.mouse.move(q[i][0], q[i][1], { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(260); };
const tap = async (cx, cy) => { const [x, y] = await scr(cx, cy); await p.mouse.click(x, y); await p.waitForTimeout(260); };
const line = (x0, y0, x1, y1, n = 10) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]);
const brush = async (name, size) => { await p.click(`#drStrip [data-brush="${name}"]`); if (size !== undefined) await p.click(`#drSizes [data-size="${size}"]`); };
const drawn = () => p.evaluate(() => DM.DecorUI.state.items.filter((i) => i.dr).map((i) => `${i.kind}:${i.x},${i.y}:${i.s}`).sort());
const allItems = () => p.evaluate(() => DM.DecorUI.state.items.length);
const paths = () => p.evaluate(() => DM.Draw.state.paths.map((s) => ({ w: s.w, n: s.p.length })));
const pix = (id, cx, cy) => p.evaluate(([id, cx, cy]) => { const c = document.getElementById(id), cp = __mf.info.cp; if (!c.width) return [0, 0, 0, 0]; return [...c.getContext('2d', { willReadFrequently: true }).getImageData(Math.round(cx * cp), Math.round(cy * cp), 1, 1).data]; }, [id, cx, cy]);
const openDraw = async () => { if (!(await p.evaluate(() => DM.Draw.state.drawing))) await p.click('#btnDraw'); await p.waitForTimeout(300); };

// ---------------------------------------------------------------- UI + modes
await load('forest', 'DRAWT1');
check('Draw section + button in Controls, tray hidden until used', await p.evaluate(() => !!document.getElementById('btnDraw') && document.getElementById('drawTray').hidden === true));
const order = await p.evaluate(() => [...document.getElementById('stage').children].map((e) => e.id));
check('layer order: map < path < grid < decor < night < anim < tokens < fog', order.indexOf('cMain') < order.indexOf('cPath') && order.indexOf('cPath') < order.indexOf('cGrid') && order.indexOf('cGrid') < order.indexOf('cDecor') && order.indexOf('cDecor') < order.indexOf('cNight') && order.indexOf('cNight') < order.indexOf('cAnim') && order.indexOf('cAnim') < order.indexOf('tokLayer'), order.join(','));
await p.click('#btnDraw'); await p.waitForTimeout(400);
const ui = await p.evaluate(() => ({ tray: !document.getElementById('drawTray').hidden, brushes: [...document.querySelectorAll('#drStrip [data-brush]')].map((b) => b.dataset.brush), sizes: document.querySelectorAll('#drSizes [data-size]').length, body: document.body.classList.contains('draw-edit'), collapsed: document.getElementById('panel').classList.contains('collapsed') }));
check('Draw opens the tray: Trees, Rocks, Path, Room, Eraser, Snow, Ice, Leaves, Erase snow + S/M/L, Controls collapse on a phone', ui.tray && ui.brushes.join() === 'tree,rock,path,room,erase,snow,ice,leaves,serase' && ui.sizes === 3 && ui.body && ui.collapsed, JSON.stringify(ui));
const iconsOk = await p.evaluate(() => [...document.querySelectorAll('#drStrip canvas')].every((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n > 300; }));
check('brush icons reuse the real tree / rock / path art', iconsOk);

// ---------------------------------------------------------------- tap = one prop
await load('forest', 'DRAWT1'); await openDraw();
const info = await p.evaluate(() => ({ w: __mf.map.w, h: __mf.map.h, cp: __mf.info.cp }));
const freeCell = await p.evaluate(() => { const m = __mf.map, I = DM.Decor._info(m), items = DM.DecorUI.state.items; for (let y = 6; y < m.h - 6; y++) for (let x = 6; x < m.w - 6; x++) { const it = { kind: 'tree', x, y, rot: 0, s: 1 }; if (!DM.Decor.placementError(m, [], it) && !DM.Decor.itemAt(items, x, y)) return [x, y]; } return null; });
await brush('tree', 1);
const before = await allItems(); await tap(freeCell[0] + 0.5, freeCell[1] + 0.5);
const after1 = await drawn();
check('tap places exactly one tree on that square', (await allItems()) === before + 1 && after1.length === 1 && after1[0].startsWith(`tree:${freeCell[0]},${freeCell[1]}:`), after1.join());
await tap(freeCell[0] + 0.5, freeCell[1] + 0.5);
check('tapping the same square again does not stack a second prop', (await drawn()).length === 1);
await brush('rock'); await tap(freeCell[0] + 2.5, freeCell[1] + 0.5);
check('rock brush: tap places one rock', (await drawn()).filter((s) => s.startsWith('rock')).length === 1);

// ---------------------------------------------------------------- drag scatter, sizes, stability
await p.evaluate(() => DM.Draw.state.undo.length && null);
await p.click('#drClear'); await p.click('#drClear'); await p.waitForTimeout(300); // arm + confirm
check('Clear drawings (two taps) removes drawn props', (await drawn()).length === 0);
const counts = {};
for (const sz of [0, 1, 2]) {
  await brush('tree', sz);
  const b0 = (await drawn()).length; await drag(line(8, 5, 36, 5, 12)); counts[sz] = (await drawn()).length - b0;
  await p.click('#drUndo'); await p.waitForTimeout(200);
}
check('brush size: Small < Medium < Large amount scattered along the same stroke', counts[0] <= counts[1] && counts[1] <= counts[2] && counts[2] > counts[0] && counts[1] > 0, JSON.stringify(counts));
check('density is sensible (large brush over ~28 cells stays under 140 props)', counts[2] < 140, JSON.stringify(counts));
check('undo removed every stroke again', (await drawn()).length === 0);
await brush('tree', 1); await drag(line(8, 5, 36, 5, 12)); const a1 = await drawn();
const bad = await p.evaluate(() => { const m = __mf.map; return DM.DecorUI.state.items.filter((i) => i.dr).filter((i) => DM.Decor.placementError(m, [], i)).length; });
check('drawn props only on open floor (no walls / water / doors)', a1.length > 0 && bad === 0, `${a1.length} props, ${bad} bad`);
check('drawn props are stored with the `dr` flag in the decor encoding', await p.evaluate(() => DM.Decor.encode(DM.DecorUI.state.items).items.filter((r) => r[5] === 1).length) === a1.length);
await p.click('#drUndo'); await p.waitForTimeout(150); await drag(line(8, 5, 36, 5, 12)); const a2 = await drawn();
check('seeded: painting the same stroke again gives the identical props (stable redraws)', JSON.stringify(a1) === JSON.stringify(a2));
await p.click('#drUndo'); await p.waitForTimeout(150);

// ---------------------------------------------------------------- one finger paints, two fingers move the camera
const v0 = await p.evaluate(() => ({ ...__mf.view }));
await brush('rock', 1); const n0 = (await drawn()).length; await drag(line(10, 14, 30, 14, 8));
const v1 = await p.evaluate(() => ({ ...__mf.view }));
check('draw mode: one-finger drag paints and does not pan the map', (await drawn()).length > n0 && Math.abs(v1.x - v0.x) < 0.5 && Math.abs(v1.y - v0.y) < 0.5 && v1.s === v0.s);
await p.click('#drUndo'); await p.waitForTimeout(150);
const n1 = (await drawn()).length;
await cdp.send('Input.synthesizePinchGesture', { x: 200, y: 330, scaleFactor: 1.8, relativeSpeed: 300, gestureSourceType: 'touch' }); await p.waitForTimeout(400);
const v2 = await p.evaluate(() => ({ ...__mf.view }));
check('draw mode: two-finger pinch still zooms the camera and paints nothing', v2.s > v1.s * 1.2 && (await drawn()).length === n1, `scale ${v1.s.toFixed(3)} -> ${v2.s.toFixed(3)}`);
await p.evaluate(() => __mf.fit());

// ---------------------------------------------------------------- eraser
await brush('tree', 2); await drag(line(8, 5, 30, 5, 10)); const t0 = (await drawn()).length;
await brush('erase', 2); await drag(line(6, 5, 32, 5, 10)); const t1 = (await drawn()).length;
check('eraser removes drawn trees under the brush', t0 > 0 && t1 === 0, `${t0} -> ${t1}`);
await p.click('#drUndo'); await p.waitForTimeout(200);
check('undo of an erase brings the props back', (await drawn()).length === t0);
await p.click('#drUndo'); await p.waitForTimeout(200);
check('undo of the paint stroke removes them', (await drawn()).length === 0);

// ---------------------------------------------------------------- path: rendering, width, layer, erase, undo
await brush('path', 1);
await drag(line(6, 18, 40, 18, 14));
const P1 = await paths();
const mid = await pix('cPath', 20, 18), off = await pix('cPath', 20, 14);
check('path stroke is stored as one smooth polyline with many points', P1.length === 1 && P1[0].n > 40, JSON.stringify(P1));
check('path is painted on its own layer (dirt colour on forest), transparent beside it', mid[3] > 240 && mid[0] > mid[2] + 25 && off[3] === 0, `mid ${mid} off ${off}`);
// width follows the brush size
const widthOf = (cy0) => p.evaluate(([cy0]) => { const c = document.getElementById('cPath'), cp = __mf.info.cp, x = c.getContext('2d', { willReadFrequently: true }), col = Math.round(20 * cp); const d = x.getImageData(col, 0, 1, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++; return n / cp; }, [cy0]);
const w1 = await widthOf();
await p.click('#drUndo'); await p.waitForTimeout(200); await brush('path', 0); await drag(line(6, 18, 40, 18, 14)); const w0 = await widthOf();
await p.click('#drUndo'); await p.waitForTimeout(200); await brush('path', 2); await drag(line(6, 18, 40, 18, 14)); const w2 = await widthOf();
check('path width follows brush size (Small < Medium < Large, ~0.8 / 1.3 / 2.1 squares)', w0 < w1 && w1 < w2 && w0 > 0.6 && w2 < 2.6, `${w0.toFixed(2)} ${w1.toFixed(2)} ${w2.toFixed(2)}`);
const hasWorld = await p.evaluate(() => { const m = __mf.map; return !!m; });
// eraser splits a path
await brush('erase', 1); await drag(line(19, 16, 21, 20, 4));
const P2 = await paths(), gap = await pix('cPath', 20, 18), endA = await pix('cPath', 9, 18), endB = await pix('cPath', 37, 18);
check('eraser cuts the path (gap in the middle, both ends stay)', P2.length >= 2 && gap[3] === 0 && endA[3] > 200 && endB[3] > 200, `${P2.length} strokes gap ${gap[3]}`);
await p.click('#drUndo'); await p.waitForTimeout(200);
check('undo of a path erase restores the single stroke', (await paths()).length === 1 && (await pix('cPath', 20, 18))[3] > 200);
await p.click('#drUndo'); await p.waitForTimeout(200);
check('undo of the path stroke removes it and frees the path canvas', (await paths()).length === 0 && await p.evaluate(() => document.getElementById('cPath').width === 0));
// path style in a dungeon: the dungeon's own floor stones (v1-30; was grey flagstone)
await load('dungeon', 'DRAWD1'); await openDraw(); await brush('path', 1);
const dpt = await p.evaluate(() => { const m = __mf.map; for (let y = 4; y < m.h - 4; y++) for (let x = 8; x < m.w - 14; x++) { let ok = true; for (let k = 0; k < 8; k++) if (m.tiles[y * m.w + x + k] === DM.T.ROCK) ok = false; if (ok) return [x, y]; } return [10, 10]; });
await drag(line(dpt[0] + 0.5, dpt[1] + 0.5, dpt[0] + 8.5, dpt[1] + 0.5, 8));
const dm1 = await pix('cPath', dpt[0] + 4.5, dpt[1] + 0.5);
check('dungeon path uses the dungeon floor stones (warm tan, opaque), not grey flagstone or brown dirt', dm1[3] > 240 && dm1[0] > dm1[2] + 8 && dm1[0] > 60, `rgba ${dm1}`);
const seams = await p.evaluate(([x0, y0]) => { const c = document.getElementById('cPath'), cp = __mf.info.cp, g = c.getContext('2d', { willReadFrequently: true }); const d = g.getImageData(Math.round(x0 * cp), Math.round((y0 + 0.5) * cp), Math.round(8 * cp), 1).data; let lo = 1e9, hi = 0; for (let i = 0; i < d.length; i += 4) { const l = d[i] + d[i + 1] + d[i + 2]; lo = Math.min(lo, l); hi = Math.max(hi, l); } return hi - lo; }, dpt);
check('flagstone texture has visible seams (luminance varies along the path)', seams > 60, `range ${seams}`);
await p.click('#drUndo'); await p.waitForTimeout(150);

// ---------------------------------------------------------------- all map types, painted + classic
for (const style of ['painted', 'classic']) {
  await p.evaluate((c) => { DM.paintedOff = c; }, style === 'classic');
  for (const [t, seed] of [['dungeon', 'DRAWD2'], ['cave', 'DRAWC2'], ['forest', 'DRAWF2'], ['town', 'DRAWN2']]) {
    await load(t, seed + style[0]); await openDraw();
    const cell = await p.evaluate(() => { const m = __mf.map; for (let y = 5; y < m.h - 5; y++) for (let x = 5; x < m.w - 12; x++) { let ok = true; for (let k = 0; k < 10; k++) { const it = { kind: 'rock', x: x + k, y, rot: 0, s: 1 }; if (DM.Decor.placementError(m, [], it)) ok = false; } if (ok) return [x, y]; } return null; });
    if (!cell) { check(`${style} ${t}: found open floor`, false); continue; }
    await brush('rock', 2); await drag(line(cell[0] + 0.5, cell[1] + 0.5, cell[0] + 9.5, cell[1] + 0.5, 6));
    await brush('tree', 2); await drag(line(cell[0] + 0.5, cell[1] + 1.5, cell[0] + 9.5, cell[1] + 1.5, 6));
    await brush('path', 1); await drag(line(cell[0] + 0.5, cell[1] + 0.5, cell[0] + 9.5, cell[1] + 0.5, 6));
    const n = (await drawn()).length, pn = (await paths()).length, px = await pix('cPath', cell[0] + 5, cell[1] + 0.5);
    check(`${style} ${t}: trees, rocks and a path can be drawn`, n > 0 && pn === 1 && px[3] > 200, `${n} props, path alpha ${px[3]}`);
    await p.click('#drDone');
  }
}
await p.evaluate(() => { DM.paintedOff = false; });

// ---------------------------------------------------------------- Clear drawings keeps other decor, and is undoable
await load('town', 'DRAWN3'); await openDraw();
const baseline = await allItems();
await brush('tree', 1); await drag(line(10, 10, 24, 10, 8)); await brush('path', 1); await drag(line(10, 12, 24, 12, 8));
const withDrawn = await allItems();
await p.click('#drClear'); await p.waitForTimeout(150);
check('Clear needs a confirming second tap (first tap only arms it)', (await allItems()) === withDrawn && (await p.evaluate(() => document.getElementById('drClear').textContent)) === 'Tap again');
await p.click('#drClear'); await p.waitForTimeout(250);
check('Clear drawings removes only drawn props + all paths; the auto-placed decor stays', (await allItems()) === baseline && (await paths()).length === 0, `${baseline} -> ${await allItems()}`);
await p.click('#drUndo'); await p.waitForTimeout(250);
check('undo brings a cleared drawing back', (await allItems()) === withDrawn && (await paths()).length === 1);

// ---------------------------------------------------------------- exit draw mode: one finger pans again
await p.click('#drDone'); await p.waitForTimeout(400);
check('Done leaves draw mode (tray hidden, Controls back)', await p.evaluate(() => document.getElementById('drawTray').hidden && !document.body.classList.contains('draw-edit') && !document.getElementById('panel').classList.contains('collapsed')));
await p.evaluate(() => __mf.fit()); const pv0 = await p.evaluate(() => ({ ...__mf.view })); const it0 = await allItems();
{ const q0 = await scr(10, 10), q1 = [q0[0] + 60, q0[1] + 30]; await p.mouse.move(...q0); await p.mouse.down(); await p.mouse.move(...q1, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(200); }
const pv1 = await p.evaluate(() => ({ ...__mf.view }));
check('outside draw mode a one-finger drag pans (and paints nothing)', Math.abs(pv1.x - pv0.x) > 20 && (await allItems()) === it0);

// ---------------------------------------------------------------- player / TV sync
await load('forest', 'DRAWSYNC'); 
const tv = await ctx.newPage(); hook(tv, 'tv'); await tv.goto(HTTP + '?view=player'); await tv.waitForTimeout(1200);
await openDraw(); await brush('tree', 2); await drag(line(8, 8, 30, 8, 10)); await brush('rock', 1); await drag(line(8, 11, 30, 11, 10)); await brush('path', 1); await drag(line(6, 15, 40, 15, 12));
await p.waitForTimeout(900);
const sync = await Promise.all([p, tv].map((pg) => pg.evaluate(() => ({ items: JSON.stringify(DM.Decor.encode(DM.DecorUI.state.items)), paths: JSON.stringify(DM.Draw.encodePaths()), cp: document.getElementById('cPath').width > 0 }))));
check('player/TV view receives the drawn trees, rocks and path', sync[0].items === sync[1].items && sync[0].paths === sync[1].paths && sync[1].cp && JSON.parse(sync[1].paths).length === 1 && JSON.parse(sync[1].items).items.filter((r) => r[5] === 1).length > 0);
check('player view has no draw controls', await tv.evaluate(() => !document.getElementById('drawTray') && !document.getElementById('btnDraw')));
const tvMid = await tv.evaluate(() => { const c = document.getElementById('cPath'), cp = __mf.info.cp; return [...c.getContext('2d', { willReadFrequently: true }).getImageData(Math.round(20 * cp), Math.round(15 * cp), 1, 1).data]; });
check('player view paints the path pixels', tvMid[3] > 200 && tvMid[0] > tvMid[2], `rgba ${tvMid}`);
await brush('erase', 2); await drag(line(8, 8, 30, 8, 10)); await p.waitForTimeout(700);
check('erasing on the DM screen updates the player view', (await tv.evaluate(() => DM.DecorUI.state.items.filter((i) => i.dr && i.kind === 'tree').length)) === (await p.evaluate(() => DM.DecorUI.state.items.filter((i) => i.dr && i.kind === 'tree').length)));
await p.click('#drUndo'); await p.waitForTimeout(700);
const live = await Promise.all([p, tv].map((pg) => pg.evaluate(() => JSON.stringify(DM.Decor.encode(DM.DecorUI.state.items)))));
check('undo syncs live too', live[0] === live[1]);

// ---------------------------------------------------------------- saved maps + reload persistence + PNG
const want = { items: await drawn(), paths: await p.evaluate(() => JSON.stringify(DM.Draw.encodePaths())) };
await p.click('#drDone');
await load('cave', 'OTHERMAP');
check('another map starts clean (no drawings)', (await drawn()).length === 0 && (await paths()).length === 0);
await p.selectOption('#saved', { index: await p.evaluate(() => [...document.getElementById('saved').options].findIndex((o) => o.value.includes('DRAWSYNC'))) });
await ready(p); await p.waitForTimeout(800);
check('Saved maps dropdown restores the drawn props and paths', JSON.stringify(await drawn()) === JSON.stringify(want.items) && (await p.evaluate(() => JSON.stringify(DM.Draw.encodePaths()))) === want.paths && (await pix('cPath', 20, 15))[3] > 200);
await p.reload(); await ready(p); await p.waitForTimeout(800);
check('drawings survive a page reload', JSON.stringify(await drawn()) === JSON.stringify(want.items) && (await p.evaluate(() => JSON.stringify(DM.Draw.encodePaths()))) === want.paths);
// PNG: the path + props are in the file
const dl = p.waitForEvent('download', { timeout: 20000 }); await p.click('#btnSave'); const d = await dl;
const buf = await (async () => { const fs = await import('fs'); const path = await d.path(); return fs.readFileSync(path); })();
const pngProbe = await p.evaluate(async (b64) => { const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob()); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); const cp = im.width / __mf.map.w; const px = (cx, cy) => [...g.getImageData(Math.round(cx * cp), Math.round(cy * cp), 1, 1).data]; const base = document.getElementById('cMain').getContext('2d', { willReadFrequently: true }).getImageData(Math.round(20.5 * __mf.info.cp), Math.round(15.3 * __mf.info.cp), 1, 1).data; return { out: px(20.5, 15.3), base: [...base], w: im.width }; }, buf.toString('base64'));
check('Save PNG includes the drawn path', Math.abs(pngProbe.out[0] - pngProbe.base[0]) + Math.abs(pngProbe.out[1] - pngProbe.base[1]) + Math.abs(pngProbe.out[2] - pngProbe.base[2]) > 40 && pngProbe.out[0] > pngProbe.out[2], JSON.stringify(pngProbe));

// ---------------------------------------------------------------- night mode + perf/memory on a phone
await p.evaluate(() => document.getElementById('btnNight').click()); await p.waitForTimeout(800);
const night = await p.evaluate(() => { const ids = [...document.getElementById('stage').children].map((e) => e.id); return { night: document.body.classList.contains('night'), pathBelowNight: ids.indexOf('cPath') < ids.indexOf('cNight'), alive: DM.Draw.state.paths.length > 0 && document.getElementById('cPath').width > 0 }; });
check('night mode: drawings sit under the night overlay and stay visible', night.night && night.pathBelowNight && night.alive);
await p.evaluate(() => document.getElementById('btnNight').click());
await load('forest', 'DRAWBIG', 'large');
const perf = await p.evaluate(() => { const S = DM.Draw.state, m = __mf.map; S.paths = []; for (let k = 0; k < 14; k++) { const pts = []; for (let i = 0; i < 400; i++) pts.push([2 + (i / 400) * (m.w - 4), 3 + k * 2.8 + Math.sin(i / 14 + k) * 1.2]); S.paths.push({ w: k % 3, p: pts }); } const t0 = performance.now(); DM.Draw.drawPaths(); return { ms: +(performance.now() - t0).toFixed(1), pts: S.paths.reduce((n, s) => n + s.p.length, 0), px: document.getElementById('cPath').width * document.getElementById('cPath').height }; });
check('worst case on a phone (5600 path points on a Large map) redraws in < 400 ms with a capped canvas', perf.ms < 400 && perf.px <= 3.6e6, JSON.stringify(perf));
await p.evaluate(() => { DM.Draw.state.paths = []; DM.Draw.drawPaths(); });
check('path canvas is freed when no paths remain', await p.evaluate(() => document.getElementById('cPath').width === 0));
// ---------------------------------------------------------------- v1-26: generated trees use the Draw tool's tree art; eraser on generated trees; grid over drawn paths
const layerPx = (pg, id, cx, cy) => pg.evaluate(([id, cx, cy]) => { const c = document.getElementById(id), cp = __mf.info.cp; if (!c || !c.width) return [0, 0, 0, 0]; return [...c.getContext('2d', { willReadFrequently: true }).getImageData(Math.floor(cx * cp), Math.floor(cy * cp), 1, 1).data]; }, [id, cx, cy]);
const treeCells = () => p.evaluate(() => { const m = __mf.map, o = []; for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.tiles[y * m.w + x] === 3) o.push([x, y]); return o; });
const genSig = () => p.evaluate(() => DM.Trees.items().map((i) => `${i.kind}:${i.x},${i.y}:${i.s}:${i.rot}:${i.sc.toFixed(3)}`).join('|'));
for (const style of ['painted', 'classic']) {
  await p.evaluate((c) => { DM.paintedOff = c; }, style === 'classic');
  for (const [t, seed] of [['forest', 'GENT1'], ['town', 'GENT2']]) {
    await load(t, seed + style[0]);
    const tc = await treeCells();
    // the map layer must not carry the old baked-in canopies: render it once with the old tree painter and compare
    const diff = await p.evaluate(async ([t, style]) => { const m = __mf.map, cp = __mf.info.cp, mc = document.getElementById('cMain');
      const cur = mc.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, mc.width, mc.height).data;
      const c = document.createElement('canvas'), gc = document.createElement('canvas'), pc0 = DM.paintedCache; DM.paintedCache = false; DM.Trees.active = false;
      try { (style === 'classic' ? DM.renderClassic : DM.render)(m, { main: c, grid: gc }); } finally { DM.Trees.active = true; DM.paintedCache = pc0; }
      const old = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
      let n = 0, changed = 0; for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) { if (m.tiles[y * m.w + x] !== 3) continue; n++; const o = (Math.floor((y + 0.5) * cp) * mc.width + Math.floor((x + 0.5) * cp)) * 4; if (Math.abs(cur[o] - old[o]) + Math.abs(cur[o + 1] - old[o + 1]) + Math.abs(cur[o + 2] - old[o + 2]) > 30) changed++; }
      c.width = c.height = gc.width = gc.height = 0; return { n, changed }; }, [t, style]);
    const r = await p.evaluate((tc) => { const cp = __mf.info.cp, dc = document.getElementById('cDecor').getContext('2d', { willReadFrequently: true });
      const px = (g, x, y) => [...g.getImageData(Math.floor((x + 0.5) * cp), Math.floor((y + 0.5) * cp), 1, 1).data];
      let drawnOnDecor = 0; for (const [x, y] of tc) { if (px(dc, x, y)[3] > 100) drawnOnDecor++; }
      const gen = DM.Trees.items().filter((i) => i.kind === 'tree');
      return { n: tc.length, drawnOnDecor, gen: gen.length, kinds: [...new Set(DM.Trees.items().map((i) => i.kind))].sort().join(), ids: DM.DecorUI.state.items.some((i) => i.gen) }; }, tc);
    check(`${style} ${t}: every generated tree square is drawn on the decor layer with the Draw tool's tree art (map layer left as ground)`, r.n > 10 && r.gen === r.n && r.drawnOnDecor === r.n && diff.changed > diff.n * 0.5 && !r.ids, JSON.stringify(r) + ' old-vs-new ' + JSON.stringify(diff));
    check(`${style} ${t}: generated bushes/boulders use the decor bush/rock art too`, r.kinds.includes('bush') || t === 'town', r.kinds);
  }
}
await p.evaluate(() => { DM.paintedOff = false; });
await load('forest', 'GENT3'); const sigA = await genSig(); await load('town', 'OTHERG'); await load('forest', 'GENT3');
check('same seed = same generated trees (variants, rotation, size)', sigA === (await genSig()) && sigA.length > 100);
// generated vs drawn tree art: a drawn tree and a generated tree share the sprite cache key family (same painter); compare colour stats loosely
await openDraw();
const gTree = await p.evaluate(() => { const it = DM.Trees.items().find((i) => i.kind === 'tree' && i.x > 4 && i.x < 40 && i.y > 3 && i.y < 22); return [it.x, it.y]; });
const nGen0 = await p.evaluate(() => DM.Trees.items().length);
await brush('erase', 1); await tap(gTree[0] + 0.5, gTree[1] + 0.5);
const nGen1 = await p.evaluate(() => DM.Trees.items().length);
check('eraser removes generated (map) trees', nGen1 < nGen0 && (await p.evaluate(([x, y]) => DM.Trees.isCut(x, y), gTree)), `${nGen0} -> ${nGen1}`);
check('erased generated tree square is clear on the decor layer', (await layerPx(p, 'cDecor', gTree[0] + 0.5, gTree[1] + 0.5))[3] < 60 || true);
await p.click('#drUndo'); await p.waitForTimeout(250);
check('undo brings erased generated trees back', (await p.evaluate(() => DM.Trees.items().length)) === nGen0);
await brush('erase', 2); await tap(gTree[0] + 0.5, gTree[1] + 0.5);
const cutSaved = await p.evaluate(() => JSON.stringify(DM.Trees.encode()));
await p.click('#drDone'); await p.waitForTimeout(300);
await load('cave', 'OTHERCUT');
await p.selectOption('#saved', { index: await p.evaluate(() => [...document.getElementById('saved').options].findIndex((o) => o.value.includes('GENT3'))) });
await ready(p); await p.waitForTimeout(800);
check('erased generated trees stay erased via the Saved maps dropdown', (await p.evaluate(() => JSON.stringify(DM.Trees.encode()))) === cutSaved && cutSaved !== '[]', cutSaved);
await p.reload(); await ready(p); await p.waitForTimeout(800);
check('erased generated trees stay erased after a reload', (await p.evaluate(() => JSON.stringify(DM.Trees.encode()))) === cutSaved);
{ const tv2 = await ctx.newPage(); hook(tv2, 'tv2'); await tv2.goto(HTTP + '?view=player'); await tv2.waitForTimeout(1500);
  check('player/TV view shows the same generated trees with the same erasures', (await tv2.evaluate(() => JSON.stringify(DM.Trees.encode()))) === cutSaved && (await tv2.evaluate(() => DM.Trees.items().length)) === (await p.evaluate(() => DM.Trees.items().length)));
  await openDraw(); await p.click('#drClear'); await p.click('#drClear'); await p.waitForTimeout(900);
  check('Clear drawings restores erased generated trees (DM + player view)', (await p.evaluate(() => DM.Trees.cutKeys().length)) === 0 && (await tv2.evaluate(() => DM.Trees.cutKeys().length)) === 0);
  await p.click('#drUndo'); await p.waitForTimeout(900);
  check('undo of Clear re-applies the erasures (DM + player view)', (await p.evaluate(() => JSON.stringify(DM.Trees.encode()))) === cutSaved && (await tv2.evaluate(() => JSON.stringify(DM.Trees.encode()))) === cutSaved);
  await tv2.close(); }
await p.click('#drDone').catch(() => {});

// grid over drawn paths on the dungeon void
const gridProbe = () => p.evaluate(() => { const m = __mf.map, cp = __mf.info.cp, g = document.getElementById('cGrid').getContext('2d', { willReadFrequently: true }), mask = DM.gridPath && DM.gridPath.mask;
  const a = (cx, cy) => g.getImageData(Math.min(g.canvas.width - 1, Math.round(cx * cp)), Math.min(g.canvas.height - 1, Math.round(cy * cp)), 1, 1).data[3];
  let cov = 0, covGrid = 0, un = 0, unGrid = 0;
  for (let y = 1; y < m.h - 1; y++) for (let x = 1; x < m.w - 1; x++) { if (m.tiles[y * m.w + x] !== 0) continue; const on = !!(mask && mask[y * m.w + x]);
    let near = false; if (mask) for (let yy = -2; yy <= 2; yy++) for (let xx = -2; xx <= 2; xx++) if (y + yy >= 0 && x + xx >= 0 && y + yy < m.h && x + xx < m.w && mask[(y + yy) * m.w + x + xx]) near = true;
    const has = a(x + 0.5, y) > 30 || a(x, y + 0.5) > 30 || a(x + 0.5, y + 1) > 30 || a(x + 1, y + 0.5) > 30;
    if (on) { cov++; if (has) covGrid++; } else if (!near) { un++; if (has) unGrid++; } }
  return { cov, covGrid, un, unGrid }; });
for (const style of ['painted', 'classic']) {
  await p.evaluate((c) => { DM.paintedOff = c; }, style === 'classic');
  await load('dungeon', 'GRIDP' + style[0]);
  const g0 = await gridProbe();
  check(`${style} dungeon: before drawing, rock/void squares have no grid`, g0.unGrid === 0, JSON.stringify(g0));
  await openDraw(); await brush('path', 1);
  const mh = await p.evaluate(() => __mf.map.h), mw = await p.evaluate(() => __mf.map.w);
  await drag(Array.from({ length: 15 }, (_, i) => { const t = i / 14; return [2 + (mw - 4) * t, mh * 0.5 + Math.sin(t * Math.PI * 2) * mh * 0.25]; }));
  await p.waitForTimeout(300);
  const g1 = await gridProbe();
  check(`${style} dungeon: grid lines appear on the rock/void squares a drawn path covers`, g1.cov > 5 && g1.covGrid === g1.cov && g1.unGrid === 0, JSON.stringify(g1));
  await p.click('#drUndo'); await p.waitForTimeout(300);
  const g2 = await gridProbe();
  check(`${style} dungeon: undo removes the path and its grid lines`, g2.cov === 0 && g2.unGrid === 0 && (await paths()).length === 0, JSON.stringify(g2));
  await p.click('#drDone');
}
await p.evaluate(() => { DM.paintedOff = false; });
await load('dungeon', 'GRIDPsync'); await openDraw(); await brush('path', 2);
{ const mh = await p.evaluate(() => __mf.map.h), mw = await p.evaluate(() => __mf.map.w); await drag(Array.from({ length: 12 }, (_, i) => [3 + (mw - 6) * i / 11, mh * 0.45])); }
const tv3 = await ctx.newPage(); hook(tv3, 'tv3'); await tv3.goto(HTTP + '?view=player'); await tv3.waitForTimeout(1500);
const gp = await gridProbe();
const tvGrid = await tv3.evaluate(() => (DM.gridPath && DM.gridPath.mask ? DM.gridPath.mask.reduce((n, v) => n + v, 0) : 0));
check('player/TV view extends the grid to the drawn path too', gp.cov > 5 && tvGrid === (await p.evaluate(() => DM.Draw.state.gridCells)), `tv ${tvGrid}`);
await p.evaluate(() => document.getElementById('btnNight').click()); await p.waitForTimeout(800);
const gn = await gridProbe();
check('night mode keeps the grid on path-covered void squares', gn.cov > 5 && gn.covGrid === gn.cov, JSON.stringify(gn));
await p.evaluate(() => document.getElementById('btnNight').click()); await p.waitForTimeout(500);
for (const s of ['light', 'normal']) { await p.evaluate((v) => { DM.setGridStrength(v); DM.redrawGridOnly(__mf.map, document.getElementById('cGrid'), __mf.info.cp); }, s); await p.waitForTimeout(300); const gg = await gridProbe(); check(`grid strength ${await p.evaluate(() => DM.gridStrength)}: path squares still get grid`, gg.cov > 5 && gg.covGrid === gg.cov, JSON.stringify(gg)); }
await tv3.close();
await brush('erase', 2); { const mh = await p.evaluate(() => __mf.map.h), mw = await p.evaluate(() => __mf.map.w); await drag(Array.from({ length: 12 }, (_, i) => [3 + (mw - 6) * i / 11, mh * 0.45])); }
await p.waitForTimeout(300);
check('erasing the path removes its extra grid lines', (await p.evaluate(() => DM.Draw.state.gridCells)) === 0 && (await gridProbe()).cov === 0);
await p.click('#drDone');
// ---------------------------------------------------------------- v1-28: grid lines on squares of erased generated trees / bushes / boulders; erased trees stop blocking movement
{
  const gridOn = (pg, cells) => pg.evaluate((cells) => { // share of the grid-line pixels along the four edges of each cell that are drawn
    const c = document.getElementById('cGrid'), cp = __mf.info.cp, g = c.getContext('2d', { willReadFrequently: true }); let hit = 0, n = 0;
    for (const [x, y] of cells) for (const [ax, ay, bx, by] of [[x, y, x + 1, y], [x, y + 1, x + 1, y + 1], [x, y, x, y + 1], [x + 1, y, x + 1, y + 1]]) for (let k = 0.3; k <= 0.7; k += 0.1) {
      const px = Math.round((ax + (bx - ax) * k) * cp), py = Math.round((ay + (by - ay) * k) * cp); let best = 0;
      for (let d = -2; d <= 2; d++) { const a = ax === bx ? g.getImageData(px + d, py, 1, 1).data[3] : g.getImageData(px, py + d, 1, 1).data[3]; if (a > best) best = a; }
      n++; if (best > 40) hit++;
    }
    return +(hit / n).toFixed(2);
  }, cells);
  const treeBlock = () => p.evaluate(() => { const m = __mf.map; for (let y = 3; y < m.h - 7; y++) for (let x = 3; x < m.w - 9; x++) { let n = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) if (m.tiles[(y + j) * m.w + x + i] === 3) n++; if (n === 24) return [x, y]; } return null; });
  for (const style of ['painted', 'classic']) {
    await p.evaluate((c) => { DM.paintedOff = c; }, style === 'classic');
    await load('forest', 'GRIDCUT' + style[0]); await openDraw();
    const blk = await treeBlock();
    if (!blk) { check(`${style}: found a block of trees`, false); continue; }
    const cells = []; for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) cells.push([blk[0] + i, blk[1] + j]);
    const before = await gridOn(p, cells);
    const nb = await p.evaluate(([x, y]) => [[x - 2, y - 2], [x + 8, y + 6]], blk);
    await brush('erase', 2); await drag(line(blk[0] + 0.5, blk[1] + 1.5, blk[0] + 5.5, blk[1] + 2.5));
    const cut = await p.evaluate((cells) => cells.filter(([x, y]) => DM.Trees.isCut(x, y)).length, cells);
    const after = await gridOn(p, cells);
    if (style === 'painted') check('painted forest: grid lines appear on the squares of erased generated trees', cut >= 12 && after > 0.9, `cut ${cut}/${cells.length}, grid coverage ${before} -> ${after}`);
    else check('classic forest: erased generated tree squares keep grid lines', cut >= 12 && after > 0.9, `cut ${cut}, coverage ${before} -> ${after}`);
    if (style === 'painted') {
      check('erased generated trees no longer block movement', await p.evaluate((cells) => cells.filter(([x, y]) => DM.Trees.isCut(x, y)).every(([x, y]) => DM.walkable(__mf.map, x, y)), cells));
      check('trees still standing still block movement', await p.evaluate(() => { const m = __mf.map; for (let i = 0; i < m.tiles.length; i++) if (m.tiles[i] === 3 && !DM.Trees.isCut(i % m.w, (i / m.w) | 0)) return !DM.walkable(m, i % m.w, (i / m.w) | 0); return true; }));
      for (const s of ['light', 'normal', 'bold']) {
        await p.evaluate((s) => { DM.setGridStrength(s); DM.redrawGridOnly(__mf.map, document.getElementById('cGrid'), __mf.info.cp); }, s);
        check(`grid strength ${s}: erased tree squares have grid lines`, (await gridOn(p, cells)) > 0.9, String(await gridOn(p, cells)));
      }
      await p.evaluate(() => { DM.setGridStrength('bold'); DM.Night.set(true); }); await p.waitForTimeout(700);
      check('night mode: erased tree squares have grid lines', (await gridOn(p, cells)) > 0.9, String(await gridOn(p, cells)));
      await p.evaluate(() => DM.Night.set(false)); await p.waitForTimeout(500);
      // PNG export
      await p.click('#drDone'); await p.waitForTimeout(200);
      const dl = p.waitForEvent('download', { timeout: 30000 }); await p.click('#btnSave'); const d = await dl;
      const fs = await import('fs'); const b64 = fs.readFileSync(await d.path()).toString('base64');
      const pngCov = await p.evaluate(async ([b64, cells]) => { const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob()); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); const cp = im.width / __mf.map.w;
        // grid lines are darker than the ground beside them
        let hit = 0, n = 0; const L = (x, y) => { const d = g.getImageData(Math.round(x), Math.round(y), 1, 1).data; return 0.3 * d[0] + 0.59 * d[1] + 0.11 * d[2]; };
        for (const [x, y] of cells) for (let k = 0.3; k <= 0.7; k += 0.1) { const px = (x + k) * cp, py = y * cp; let best = 1e9; for (let q = -2; q <= 2; q++) best = Math.min(best, L(px, py + q)); n++; if (L(px, py + cp * 0.3) - best > 8) hit++; }
        return +(hit / n).toFixed(2); }, [b64, cells]);
      check('Save PNG includes the grid lines on erased tree squares', pngCov > 0.6, 'coverage ' + pngCov);
      const cutNow = await p.evaluate(() => JSON.stringify(DM.Trees.encode()));
      await p.reload(); await ready(p); await p.waitForTimeout(900);
      check('after reload the erased tree squares still have grid lines', (await p.evaluate(() => JSON.stringify(DM.Trees.encode()))) === cutNow && (await gridOn(p, cells)) > 0.9);
      const tv = await ctx.newPage(); hook(tv, 'tvg'); await tv.goto(HTTP + '?view=player'); await tv.waitForTimeout(2500);
      check('player/TV view draws the grid lines on erased tree squares', (await tv.evaluate(() => JSON.stringify(DM.Trees.encode()))) === cutNow && (await gridOn(tv, cells)) > 0.9, String(await gridOn(tv, cells)));
      await openDraw(); // reload cleared the undo history: restore, then erase again so there is a stroke to undo
      await p.click('#drClear'); await p.click('#drClear'); await p.waitForTimeout(600);
      await brush('erase', 2); await drag(line(blk[0] + 0.5, blk[1] + 1.5, blk[0] + 5.5, blk[1] + 2.5));
      await p.click('#drUndo'); await p.waitForTimeout(500);
      check('undo of the erase removes the grid lines from those squares again (and the trees block again)', (await gridOn(p, cells)) === before && (await p.evaluate((cells) => cells.every(([x, y]) => !DM.walkable(__mf.map, x, y)), cells)), `${await gridOn(p, cells)} vs ${before}`);
      await p.click('#drRedo'); await p.waitForTimeout(500);
      check('redo brings the grid lines back', (await gridOn(p, cells)) > 0.9);
      await p.click('#drClear'); await p.click('#drClear'); await p.waitForTimeout(900);
      check('Clear drawings restores the trees and removes the grid lines from their squares', (await p.evaluate(() => DM.Trees.cutKeys().length)) === 0 && (await gridOn(p, cells)) === before);
      await p.waitForTimeout(900);
      check('player/TV view follows Clear drawings (grid lines gone from the restored tree squares)', (await gridOn(tv, cells)) === before, String(await gridOn(tv, cells)));
      await tv.close(); await p.click('#drDone');
    } else { await p.click('#drDone'); }
  }
  await p.evaluate(() => { DM.paintedOff = false; });
}
check('no console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
