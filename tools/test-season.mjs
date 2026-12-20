// Seasonal tools tests (v1-35): node tools/test-season.mjs   (URL env overrides http://localhost:8765/)
import { chromium } from 'playwright-core';
import fs from 'fs';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|mqtt|net::/i.test(m.text())) errs.push(tag + ': ' + m.text()); }); };
const until = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch (e) {} await new Promise((r) => setTimeout(r, 150)); } return false; };
const dmCtx = await b.newContext({ viewport: { width: 1100, height: 800 }, acceptDownloads: true });
const tvCtx = await b.newContext({ viewport: { width: 1280, height: 720 } }); // separate context: room-code sync only
const dm = await dmCtx.newPage(); hook(dm, 'dm');
const bc = await dmCtx.newPage(); hook(bc, 'bc');
const tv = await tvCtx.newPage(); hook(tv, 'tv');
const ready = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 60000 });
await dm.goto(HTTP); await ready(dm);
const load = (t, seed) => dm.evaluate(([t, seed]) => new Promise((r) => window.__mf.loadMap(t, 'medium', seed, { done: r })), [t, seed]).then(() => dm.waitForTimeout(600));
await load('town', 'SEASON35');
await dm.evaluate(() => document.getElementById('btnRoomStart').click());
await until(() => dm.evaluate(() => DM.Sync.room.connected), 20000);
const code = await dm.evaluate(() => DM.Sync.room.code);
await tv.goto(HTTP + '?view=player&room=' + code); await tv.waitForFunction(() => window.__mf, null, { timeout: 60000 });
await bc.goto(HTTP + '?view=player'); await bc.waitForTimeout(1500);
await until(() => tv.evaluate(() => __mf.map && __mf.map.seed === 'SEASON35' && !document.body.classList.contains('no-state')), 40000);
check('room-code player joined', await tv.evaluate(() => DM.Sync.room.gotState));
const st = (pg) => pg.evaluate(() => DM.Season.state());
const seasonShown = (pg) => pg.evaluate(() => { const c = document.getElementById('cSeason'); return !!c && c.style.display !== 'none' && c.width > 0; });
const both = async (fn) => (await fn(tv)) && (await fn(bc));

// UI present
check('Season panel has Season, Weather and paint controls', await dm.evaluate(() => document.querySelectorAll('#segSeason [data-v]').length === 4 && document.querySelectorAll('#segWeather [data-v]').length === 6 && document.querySelectorAll('#seasonSection [data-sb]').length === 4 && !!document.getElementById('btnSeasonClear')));

// season switching via UI, synced to both player views; None restores
const tilesBefore = await dm.evaluate(() => Array.from(__mf.map.tiles).join(','));
for (const s of ['winter', 'autumn', 'spring']) {
  await dm.click(`#segSeason [data-v="${s}"]`);
  const ok = await until(() => both(async (pg) => (await st(pg)).season === s && (await seasonShown(pg))));
  check(`Season ${s} shows on DM and syncs to player views (room code + BroadcastChannel)`, ok && (await seasonShown(dm)));
}
await dm.click('#segSeason [data-v="none"]');
check('Season None restores the original map on all views', await until(() => both(async (pg) => (await st(pg)).season === 'none' && !(await seasonShown(pg)))) && !(await seasonShown(dm)));
check('season switching never changes the generated tiles', (await dm.evaluate(() => Array.from(__mf.map.tiles).join(','))) === tilesBefore);

// weather
for (const w of ['snow', 'blizzard', 'rain', 'leaves', 'embers']) {
  await dm.click(`#segWeather [data-v="${w}"]`);
  const ok = await until(() => both(async (pg) => (await st(pg)).weather === w && (await pg.evaluate(() => { const c = document.getElementById('cWeather'); return c.style.display !== 'none' && c.width > 0; }))));
  await tv.waitForTimeout(400);
  const frames = await tv.evaluate(() => DM.Season.state().frames);
  const pix = await tv.evaluate(() => { const c = document.getElementById('cWeather'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++; return n; });
  check(`Weather ${w} animates on the player view with visible particles`, ok && frames > 0 && pix > 50, `frames=${frames} px=${pix}`);
}
await dm.click('#segWeather [data-v="off"]');
check('Weather Off hides particles on player views', await until(() => both((pg) => pg.evaluate(() => document.getElementById('cWeather').style.display === 'none'))));

// layering: season under tokens, weather above tokens/traps and below fog
check('layer order: cSeason under tokens, cWeather above tokens/traps and under fog', await tv.evaluate(() => { const ch = [...document.getElementById('stage').children]; const i = (id) => ch.indexOf(document.getElementById(id)); return i('cSeason') < i('tokLayer') && i('cWeather') > i('tokLayer') && i('cWeather') > i('trapLayer') && i('cWeather') < i('cFog'); }));

// painting with real pointer drags through the Draw tool
const scr = (cx, cy) => dm.evaluate(([cx, cy]) => { const rc = document.getElementById('viewport').getBoundingClientRect(), v = __mf.view, cp = __mf.info.cp; return [rc.left + v.x + cx * cp * v.s, rc.top + v.y + cy * cp * v.s]; }, [cx, cy]);
const drag = async (a, c) => { const A = await scr(...a), C = await scr(...c); await dm.mouse.move(...A); await dm.mouse.down(); await dm.mouse.move(C[0], C[1], { steps: 16 }); await dm.mouse.up(); await dm.waitForTimeout(300); };
const paintAt = (pg, x, y) => pg.evaluate(([x, y]) => { const p = DM.Season.paint; return p ? p[y * __mf.map.w + x] : -1; }, [x, y]);
const spot = await dm.evaluate(() => { const m = __mf.map; for (let y = 3; y < m.h - 6; y++) for (let x = 3; x < m.w - 12; x++) { let ok = true; for (let k = 0; k < 9; k++) if (!DM.walkable(m, x + k, y) || !DM.walkable(m, x + k, y + 3)) ok = false; if (ok) return [x, y]; } return [5, 5]; });
await dm.evaluate(() => __mf.fit()); await dm.waitForTimeout(300);
await dm.evaluate(() => { document.querySelector('#seasonSection [data-sb="snow"]').click(); });
await dm.waitForTimeout(300);
check('Season panel Snow paint button opens Draw with the Snow brush', await dm.evaluate(() => DM.Draw.state.drawing && DM.Draw.state.brush === 'snow'));
await drag([spot[0] + 0.5, spot[1] + 0.5], [spot[0] + 4.5, spot[1] + 0.5]);
const snowN = await dm.evaluate(() => DM.Season.state().painted);
check('Snow brush paints snow squares', snowN > 3 && (await paintAt(dm, spot[0] + 2, spot[1])) === 1, `painted=${snowN}`);
await dm.evaluate(() => DM.Draw.setBrush('ice'));
await drag([spot[0] + 0.5, spot[1] + 3.5], [spot[0] + 3.5, spot[1] + 3.5]);
check('Ice brush paints ice squares', (await paintAt(dm, spot[0] + 2, spot[1] + 3)) === 2);
await dm.evaluate(() => DM.Draw.setBrush('leaves'));
await drag([spot[0] + 5.5, spot[1] + 3.5], [spot[0] + 8.5, spot[1] + 3.5]);
check('Leaves brush paints leaf squares', (await paintAt(dm, spot[0] + 7, spot[1] + 3)) === 3);
const dmPaint = await dm.evaluate(() => Array.from(DM.Season.paint).join(''));
check('painted seasonal terrain syncs to player views', await until(() => both(async (pg) => (await pg.evaluate(() => DM.Season.paint ? Array.from(DM.Season.paint).join('') : '')) === dmPaint)));

// undo / redo
await dm.click('#drUndo'); await dm.waitForTimeout(200);
check('Undo removes the last seasonal stroke (leaves)', (await paintAt(dm, spot[0] + 7, spot[1] + 3)) === 0 && (await paintAt(dm, spot[0] + 2, spot[1] + 3)) === 2);
await dm.click('#drRedo'); await dm.waitForTimeout(200);
check('Redo restores the seasonal stroke', (await paintAt(dm, spot[0] + 7, spot[1] + 3)) === 3);
check('undo/redo syncs to player views', await until(() => both(async (pg) => (await paintAt(pg, spot[0] + 7, spot[1] + 3)) === 3)));

// erasers
await dm.evaluate(() => DM.Draw.setBrush('serase'));
await drag([spot[0] + 6.5, spot[1] + 3.5], [spot[0] + 8.5, spot[1] + 3.5]);
check('Erase paint brush removes seasonal paint', (await paintAt(dm, spot[0] + 7, spot[1] + 3)) === 0);
await dm.evaluate(() => DM.Draw.setBrush('erase'));
await drag([spot[0] + 0.5, spot[1] + 3.5], [spot[0] + 3.5, spot[1] + 3.5]);
check('Draw Eraser also removes seasonal paint', (await paintAt(dm, spot[0] + 2, spot[1] + 3)) === 0);
// Room Erase
await dm.evaluate(() => { DM.Draw.setBrush('room'); });
await dm.click('#drRoomModes [data-rm="erase"]').catch(() => {});
await dm.waitForTimeout(200);
const before = await paintAt(dm, spot[0] + 2, spot[1]);
await drag([spot[0] + 0.5, spot[1] + 0.5], [spot[0] + 4.5, spot[1] + 0.5]);
check('Room Erase removes seasonal paint on the erased squares', before === 1 && (await paintAt(dm, spot[0] + 2, spot[1])) === 0, `before=${before} after=${await paintAt(dm, spot[0] + 2, spot[1])}`);
await dm.click('#drUndo'); await dm.waitForTimeout(300);
check('Undo of Room Erase brings the seasonal paint back', (await paintAt(dm, spot[0] + 2, spot[1])) === 1);

// clear season paint + undo
await dm.evaluate(() => DM.Draw.stop());
const cnt = () => dm.evaluate(() => DM.Season.state().painted);
const c0 = await cnt();
await dm.click('#btnSeasonClear'); await dm.click('#btnSeasonClear'); await dm.waitForTimeout(300);
check('Clear season paint removes all seasonal paint', c0 > 0 && (await cnt()) === 0, `before=${c0}`);
await dm.evaluate(() => { DM.Draw.start(); DM.Draw.undo(); }); await dm.waitForTimeout(300);
check('Undo brings cleared season paint back', (await cnt()) === c0);
await dm.evaluate(() => DM.Draw.stop());

// save / reload
await dm.evaluate(() => { DM.Season.setSeason('winter', { quiet: true }); DM.Season.setWeather('blizzard', { quiet: true }); __mf.saveMap ? __mf.saveMap() : __mf.commit(); });
await dm.waitForTimeout(300);
await dm.reload(); await ready(dm); await dm.waitForTimeout(800);
const rs = await st(dm);
check('season, weather and seasonal paint persist across DM reload', rs.season === 'winter' && rs.weather === 'blizzard' && rs.painted === c0, JSON.stringify(rs));
check('reloaded state re-syncs to player views', await until(() => both(async (pg) => { const s = await st(pg); return s.season === 'winter' && s.weather === 'blizzard' && s.painted === c0; })));

// late joiner via room code
const late = await tvCtx.newPage(); hook(late, 'late');
await late.goto(HTTP + '?view=player&room=' + code); await late.waitForFunction(() => window.__mf, null, { timeout: 60000 });
check('late-joining player gets season, weather and paint', await until(async () => { const s = await st(late); return s.season === 'winter' && s.weather === 'blizzard' && s.painted === c0; }, 40000));

// fog: weather sits under the fog canvas, and fog hides it where unrevealed
await dm.evaluate(() => { __mf.fogEnable(true); DM.Fog.fill(__mf.S.fog, 0); __mf.fogDirty && __mf.fogDirty(); __mf.commit(); }); await dm.waitForTimeout(1200);
await tv.screenshot({ path: '/tmp/season-fog-tv.png' });
check('fog of war covers the weather layer on the player view', await tv.evaluate(() => { const f = document.getElementById('cFog'); const ch = [...document.getElementById('stage').children]; return getComputedStyle(f).display !== 'none' && ch.indexOf(f) > ch.indexOf(document.getElementById('cWeather')) && +getComputedStyle(f).opacity === 1; }));

// mirror
await dm.evaluate(() => { __mf.S.fog.on = false; __mf.commit(); document.getElementById('btnMirror').click(); }); await dm.waitForTimeout(800);
check('Mirror (player view) shows the season overlay', (await seasonShown(dm)) && (await dm.evaluate(() => document.body.classList.contains('mirror') || __mf.S.mirror)));
await dm.evaluate(() => document.getElementById('tvExit').click()); await dm.waitForTimeout(500);

// PNG export includes season + paint + a weather frame
const dl = dm.waitForEvent('download', { timeout: 30000 }); await dm.click('#btnSave'); const d = await dl;
const file = '/tmp/season-export.png'; await d.saveAs(file);
const png = fs.readFileSync(file);
const cmp = await dm.evaluate(async (b64) => {
  const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const px = (xx, yy) => Array.from(x.getImageData(Math.floor(xx), Math.floor(yy), 1, 1).data);
  return { w: img.width, h: img.height };
}, png.toString('base64'));
check('PNG export downloads', cmp.w > 100 && png.length > 10000, JSON.stringify(cmp));
// compare export with season off vs on: export pixels differ
const exportData = async () => { const dl2 = dm.waitForEvent('download', { timeout: 30000 }); await dm.click('#btnSave'); const d2 = await dl2; const f2 = '/tmp/season-export2.png'; await d2.saveAs(f2); return fs.readFileSync(f2); };
await dm.evaluate(() => { DM.Season.setSeason('none', { quiet: true }); DM.Season.setWeather('off', { quiet: true }); });
await dm.waitForTimeout(300);
const off = await exportData();
await dm.evaluate(() => { DM.Season.setSeason('winter', { quiet: true }); });
await dm.waitForTimeout(300);
const on = await exportData();
check('PNG export changes when the winter season is on', !off.equals(on));
await dm.evaluate(() => { DM.Season.setWeather('snow', { quiet: true }); }); await dm.waitForTimeout(500);
const onWx = await exportData();
check('PNG export includes a still weather frame', !on.equals(onWx));

check('no page errors', errs.length === 0, errs.slice(0, 5).join(' | '));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
