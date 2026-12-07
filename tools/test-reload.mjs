// "Black map after loading another map" regression tests: node tools/test-reload.mjs  (http://localhost:8765 by default; URL env overrides)
// Android Chrome drops canvas backing stores once a page holds too much canvas memory (the app kept ~400 MB of 3200x1800 canvases
// alive on a Large town). This cycles 30+ map loads in phone emulation (all types/sizes, day/night, anim Strong, painted + classic,
// seed box / New map / Saved maps) and asserts after EVERY load: the static map layer is opaque (not black/blank), the town shops +
// props layers are drawn, the night overlay is not opaque, live canvas memory stays under budget and does not grow, no console errors.
// Then fault-injects: render throws, render returns a blank canvas, canvas dropped later, contextlost/restored, total failure.
import { chromium } from 'playwright-core';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--js-flags=--expose-gc'] });
let fails = 0; const errs = []; let expectErr = false;
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => { if (!expectErr) errs.push(tag + ': ' + e.message); }); pg.on('console', (m) => { if (m.type() === 'error' && !expectErr) errs.push(tag + ': ' + m.text()); }); };
const PHONE = { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' };
const ctx = await b.newContext(PHONE);
await ctx.addInitScript(() => {
  window.__cv = []; const ce = document.createElement.bind(document);
  document.createElement = (t, o) => { const e = ce(t, o); if (String(t).toLowerCase() === 'canvas') window.__cv.push(new WeakRef(e)); return e; };
  window.__live = () => { let px = 0; const seen = new Set(); const add = (c) => { if (c && !seen.has(c)) { seen.add(c); px += c.width * c.height; } }; for (const w of window.__cv) add(w.deref()); document.querySelectorAll('canvas').forEach(add); return px; };
});
const p = await ctx.newPage(); hook(p, 'phone'); const cdp = await ctx.newCDPSession(p);
const ready = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
await p.goto(HTTP); await ready(p);
check('phone emulation is detected as low-memory (canvas budget active)', await p.evaluate(() => window.DM.lowMem === true && window.DM.pxBudget > 0));
const load = (t, s, seed) => p.evaluate(([t, s, seed]) => new Promise((r) => window.__mf.loadMap(t, s, seed, { done: r })), [t, s, seed]).then(() => p.waitForTimeout(350));
// mean alpha of a layer (0..1) sampled through a 64x36 downscale; fraction of opaque-ish (>0.97) samples
const probe = (id) => p.evaluate((id) => { const c = document.getElementById(id); if (!c || !c.width) return { w: 0, mean: 0, opaque: 0 }; const x = document.createElement('canvas'); x.width = 64; x.height = 36; const g = x.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, 64, 36); const d = g.getImageData(0, 0, 64, 36).data; let a = 0, o = 0; for (let i = 3; i < d.length; i += 4) { a += d[i]; if (d[i] > 247) o++; } return { w: c.width, mean: a / (64 * 36 * 255), opaque: o / (64 * 36) }; }, id);
const live = async () => { await cdp.send('HeapProfiler.collectGarbage'); return p.evaluate(() => window.__live()); };
const setNight = (on) => p.evaluate((on) => { const n = window.DM.Night; if (n && n.on !== on) document.getElementById('btnNight').click(); }, on);
// what is actually ON SCREEN (compositor output, not canvas contents): fraction of non-dark pixels in the map area of a real screenshot
const shown = async () => { const buf = await p.screenshot({ clip: { x: 0, y: 55, width: 412, height: 420 } }); return p.evaluate(async (b64) => { const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob()); const c = document.createElement('canvas'); c.width = 82; c.height = 84; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, 82, 84); const d = g.getImageData(0, 0, 82, 84).data; let n = 0; for (let i = 0; i < d.length; i += 4) if ((d[i] + d[i + 1] + d[i + 2]) / 3 > 40) n++; return n / (82 * 84); }, buf.toString('base64')); };
const MB = (px) => (px * 4 / 1048576).toFixed(0) + ' MB';

// ---- the user's exact case first: Town Large HZXT6D
await load('town', 'large', 'HZXT6D');
const first = await probe('cMain'); const info0 = await p.evaluate(() => ({ cp: window.__mf.info.cp, W: window.__mf.info.W, H: window.__mf.info.H, shops: (window.__mf.map.shops || []).length }));
check('phone: big static layers are CPU-backed (cannot be discarded with GPU memory), desktop is not', await p.evaluate(() => ['cMain', 'cGrid', 'cDecor', 'cShops'].every((id) => document.getElementById(id).__soft === true)));
check('HZXT6D large town: map layer is opaque on first load', first.opaque > 0.97, JSON.stringify(first));
check('phone canvas cap: a Large map layer is <= 3.6M px (was 5.76M)', info0.W * info0.H <= 3.6e6 && info0.cp >= 24, JSON.stringify(info0));
const base = await live();

// ---- 36 loads
const seq = [['town', 'large', 'HZXT6D'], ['forest', 'large', 'BLK1'], ['cave', 'large', 'BLK2'], ['dungeon', 'large', 'BLK3'], ['town', 'large', 'HZXT6D'], ['town', 'medium', 'BLK4'], ['forest', 'medium', 'BLK5'], ['town', 'large', 'BLK6'],
  ['cave', 'medium', 'BLK7'], ['dungeon', 'small', 'BLK8'], ['town', 'small', 'BLK9'], ['forest', 'small', 'BLK10'], ['cave', 'small', 'BLK11'], ['town', 'large', 'BLK12'], ['forest', 'large', 'BLK13'], ['dungeon', 'large', 'BLK14'],
  ['town', 'large', 'HZXT6D'], ['town', 'medium', 'BLK15'], ['dungeon', 'medium', 'BLK16'], ['town', 'large', 'BLK17']];
const rows = []; let i = 0, maxLive = 0, bad = [];
for (const night of [false, true]) {
  await setNight(night);
  if (night) { await p.evaluate(() => { window.DM.paintedOff = false; }); }
  for (const [t, s, seed] of seq) {
    i++;
    if (i % 6 === 0) await p.evaluate((a) => { window.DM.paintedOff = a; window.DM.paintedClearCache && window.DM.paintedClearCache(); }, i % 12 === 0); // alternate classic / painted style
    await load(t, s, seed);
    const m = await probe('cMain'), n = await probe('cNight'), sh = await probe('cShops'), L = await live(); maxLive = Math.max(maxLive, L);
    const inf = await p.evaluate(() => ({ night: document.body.classList.contains('night'), shops: (window.__mf.map.shops || []).length, anim: window.DM.Anim.mode }));
    const ok = m.opaque > 0.97 && L * 4 / 1048576 < 200 && (!inf.night || n.mean < 0.97) && (t !== 'town' || !inf.shops || sh.mean > 0.001) && inf.anim === 2;
    if (!ok) bad.push(`${t}/${s}/${seed} night=${night} main=${m.opaque.toFixed(2)} nightMean=${n.mean.toFixed(2)} shops=${sh.mean.toFixed(3)} live=${MB(L)}`);
    if (i % 4 === 0) { const sh = await shown(); if (sh < 0.12) bad.push(`${t}/${s}/${seed} night=${night} SCREEN looks black: lit fraction ${sh.toFixed(2)}`); }
    rows.push(`${t}/${s}`);
  }
}
await p.evaluate(() => { window.DM.paintedOff = false; });
check(`${i} map loads: static map layer opaque, shops drawn, night overlay translucent, anim Strong, every time`, i >= 36 && bad.length === 0, bad.slice(0, 4).join(' | '));
check(`live canvas memory stays small on a phone (peak ${MB(maxLive)}; first load ${MB(base)}; limit 200 MB, was ~400 MB)`, maxLive * 4 / 1048576 < 200 && maxLive < base * 1.6);
await setNight(false);

// ---- via the real UI: seed box + Load, New map, Saved maps dropdown (tokens + fog + decor restored)
await p.fill('#seed', 'HZXT6D'); await p.evaluate(() => document.querySelector('[data-type="town"]').click()); await p.waitForTimeout(500);
await p.evaluate(() => document.getElementById('btnLoad').click()); await ready(p); await p.waitForTimeout(500);
await load('town', 'large', 'HZXT6D');
await p.evaluate(() => { window.__mf.addToken({ kind: 'pc', name: 'Aria', color: '#3a7bd5', size: 'medium' }); window.__mf.commit(); });
await load('forest', 'large', 'BLK20');
await p.evaluate(() => document.getElementById('btnNew').click()); await p.waitForTimeout(900); await ready(p);
await p.waitForTimeout(400);
check('New map button: map layer opaque', (await probe('cMain')).opaque > 0.97);
const hasOpt = await p.evaluate(() => [...document.getElementById('saved').options].some((o) => o.value.includes('HZXT6D')));
await p.selectOption('#saved', { index: await p.evaluate(() => [...document.getElementById('saved').options].findIndex((o) => o.value.includes('HZXT6D'))) });
await ready(p); await p.waitForTimeout(700);
const sv = await p.evaluate(() => ({ seed: window.__mf.S.seed, toks: window.__mf.S.tokens.length }));
check('Saved maps dropdown loads HZXT6D with its token, map layer opaque', hasOpt && sv.seed === 'HZXT6D' && sv.toks === 1 && (await probe('cMain')).opaque > 0.97, JSON.stringify(sv));

// ---- camera / view transform: a bad camera (NaN, zero, off-screen, left over from another map) is fixed on load and by the watchdog
const onScreen = () => p.evaluate(() => window.DM.guard.viewOk());
for (const [label, bad] of [['NaN scale', { s: NaN }], ['zero scale', { s: 0 }], ['Infinity offset', { x: Infinity }], ['far off-screen', { x: 5e5, y: -5e5 }], ['tiny scale', { s: 0.0005 }]]) {
  await p.evaluate((bad) => { Object.assign(window.__mf.view, bad); window.__mf.view.user = true; document.getElementById('stage').style.transform = `translate(${window.__mf.view.x}px,${window.__mf.view.y}px) scale(${window.__mf.view.s})`; }, bad);
  const was = await onScreen();
  await p.evaluate(() => window.DM.guard.check('test')); await p.waitForTimeout(400);
  check(`bad camera (${label}) is detected and the map is fitted back on screen`, !was && await onScreen() && (await shown()) > 0.12);
}
// a pinch/pan'd camera from the previous map never survives loading another map
await p.evaluate(() => { Object.assign(window.__mf.view, { s: 3, x: -2000, y: -900, user: true }); });
await load('dungeon', 'small', 'CAM1');
check('loading a map resets the camera to fit-to-screen', await p.evaluate(() => { const v = window.__mf.view; return !v.user && Math.abs(v.s - v.fitS) < 1e-6; }) && (await shown()) > 0.12);

// ---- fault injection
const alive = () => p.evaluate(() => window.DM.guard.alive(document.getElementById('cMain')));
// 1. the painted renderer throws mid-render
await p.evaluate(() => { const r = window.DM.render; window.DM.render = function () { window.DM.render = r; throw new Error('boom'); }; });
await load('town', 'large', 'FAULT1');
check('render throws once -> map still drawn, loading overlay cleared', (await alive()) && (await p.evaluate(() => !document.getElementById('loading').classList.contains('on'))));
await p.evaluate(() => { window.DM.pxCap = 0; try { localStorage.removeItem('mapforge-pxcap'); } catch (e) {} });
// 2. the browser hands back a blank (dropped) canvas right after the render: re-render smaller, remember the cap
await p.evaluate(() => { window.__capBefore = window.DM.pxCap; const r = window.DM.render; window.DM.render = function (m, c) { window.DM.render = r; const o = r(m, c); c.main.width = c.main.width; return o; }; });
await load('town', 'large', 'FAULT2');
const capAfter = await p.evaluate(() => ({ cap: window.DM.pxCap, W: window.__mf.info.W * window.__mf.info.H }));
check('blank layer after render -> detected, redrawn smaller, map opaque', (await alive()) && capAfter.cap > 1.5e6 && capAfter.cap < 3.5e6, JSON.stringify(capAfter));
await p.evaluate(() => { window.DM.pxCap = 0; try { localStorage.removeItem('mapforge-pxcap'); } catch (e) {} });
await load('town', 'large', 'HZXT6D');
// 3. canvas dropped AFTER the map was drawn (tab backgrounded / memory pressure): watchdog redraws on visibilitychange
await p.evaluate(() => { const c = document.getElementById('cMain'); c.width = c.width; });
check('(setup) main canvas is blank now', !(await alive()));
await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(900);
check('dropped canvas -> redrawn when the tab becomes visible', await alive() && (await probe('cShops')).mean > 0.001);
await p.evaluate(() => { window.DM.pxCap = 0; try { localStorage.removeItem('mapforge-pxcap'); } catch (e) {} });
// 4. contextlost / contextrestored
await load('town', 'large', 'HZXT6D'); await p.waitForTimeout(1500);
await p.evaluate(() => { window.__mf.addToken({ kind: 'pc', name: 'Bram', color: '#d53a3a', size: 'medium' }); window.__mf.commit(); window.__tk0 = window.__mf.S.tokens.length; });
await p.evaluate(() => { const c = document.getElementById('cMain'); c.width = c.width; const e = new Event('contextlost', { cancelable: true }); c.dispatchEvent(e); window.__prevented = e.defaultPrevented; });
await p.waitForTimeout(900);
check('contextlost is cancelled (so the browser may restore) and the map is redrawn', (await p.evaluate(() => window.__prevented)) && await alive());
await p.evaluate(() => { window.DM.pxCap = 0; try { localStorage.removeItem('mapforge-pxcap'); } catch (e) {} });
await p.waitForTimeout(16000); // let the thrash guard window pass
await p.evaluate(() => { const c = document.getElementById('cMain'); c.width = c.width; c.dispatchEvent(new Event('contextrestored')); }); await p.waitForTimeout(900);
check('contextrestored on a blank canvas -> redraw', await alive());
// 5. tokens + fog survive a recovery redraw
await p.evaluate(() => { window.DM.pxCap = 0; });
check('recovery keeps tokens', await p.evaluate(() => window.__tk0 > 0 && window.__mf.S.tokens.length === window.__tk0 && document.querySelectorAll('#tokLayer .tok').length === window.__tk0));
// 6. total failure: both renderers throw -> no hang, app still usable
expectErr = true;
await p.evaluate(() => { window.__r1 = window.DM.render; window.__r2 = window.DM.renderClassic; window.DM.render = () => { throw new Error('dead'); }; window.DM.renderClassic = () => { throw new Error('dead2'); }; });
await load('forest', 'large', 'FAULT3'); await p.waitForTimeout(300);
const hung = await p.evaluate(() => document.getElementById('loading').classList.contains('on'));
expectErr = false;
await p.evaluate(() => { window.DM.render = window.__r1; window.DM.renderClassic = window.__r2; });
check('both renderers failing: loading overlay is cleared (no endless spinner)', !hung);
await load('town', 'large', 'HZXT6D');
check('app recovers on the next load', (await probe('cMain')).opaque > 0.97);

// ---- desktop keeps full quality
const dctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const d = await dctx.newPage(); hook(d, 'desktop');
await d.goto(HTTP); await ready(d);
await d.evaluate(() => new Promise((r) => window.__mf.loadMap('town', 'large', 'HZXT6D', { done: r }))); await d.waitForTimeout(300);
check('desktop: not low-memory, full 40 px/cell (3200x1800)', await d.evaluate(() => !window.DM.lowMem && window.__mf.info.cp === 40 && window.__mf.info.W === 3200));

check('no console errors / page errors', errs.length === 0, errs.slice(0, 4).join(' | '));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
