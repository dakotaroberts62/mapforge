// Grid line visibility tests: node tools/test-grid.mjs   (http://localhost:8765 by default; URL env overrides)
// Grid lines are darker/clearer (dark core + soft light halo; at night light lines + dark halo), strength Light (old look) / Normal / Bold (default),
// persisted per device, Grid on/off toggle unchanged, works in painted + classic style, DM + player/TV view, PNG export includes the grid.
import { chromium } from 'playwright-core';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true });
const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(HTTP); await p.waitForFunction(() => window.__mf && window.__mf.info);
const load = (t, seed, size = 'medium') => p.evaluate(([t, seed, size]) => new Promise((r) => window.__mf.loadMap(t, size, seed, { done: r })), [t, seed, size]).then(() => p.waitForTimeout(300));
// how much darker the composited grid line is than the floor beside it (positive = darker), averaged over sampled grid-line pixels
const contrast = () => p.evaluate(() => {
  const g = document.getElementById('cGrid'), m = document.getElementById('cMain'), cp = window.__mf.info.cp;
  const gx = g.getContext('2d', { willReadFrequently: true }), mx = m.getContext('2d', { willReadFrequently: true });
  let sum = 0, n = 0;
  for (let k = 2; k < window.__mf.map.w - 2; k += 2) for (let y = 3; y < g.height - 3; y += 7) {
    const a = gx.getImageData(k * cp, y, 1, 1).data; if (a[3] < 20) continue;
    const mb = mx.getImageData(k * cp, y, 1, 1).data, al = a[3] / 255;
    const l1 = ((a[0] * al + mb[0] * (1 - al)) + (a[1] * al + mb[1] * (1 - al)) + (a[2] * al + mb[2] * (1 - al))) / 3;
    const f = mx.getImageData(k * cp + (cp >> 1), y, 1, 1).data; const l2 = (f[0] + f[1] + f[2]) / 3;
    sum += l2 - l1; n++;
  }
  return +(sum / Math.max(1, n)).toFixed(1);
});
const strength = () => p.evaluate(() => window.DM.gridStrength);
const btnTxt = () => p.evaluate(() => document.getElementById('btnGridStr').textContent);

check('default grid strength is Bold', (await strength()) === 'bold' && (await btnTxt()) === 'Grid: Bold');
const types = [['town', 'HZXT6D'], ['forest', 'FGRID'], ['dungeon', 'DGRID'], ['cave', 'CGRID']];
for (const style of ['painted', 'classic']) {
  await p.evaluate((c) => { window.DM.paintedOff = c; }, style === 'classic');
  for (const [t, seed] of types) {
    await load(t, seed);
    const res = {};
    for (const s of ['light', 'normal', 'bold']) { await p.evaluate((s) => { window.DM.setGridStrength(s); window.DM.redrawGridOnly(window.__mf.map, document.getElementById('cGrid'), window.__mf.info.cp); }, s); res[s] = await contrast(); }
    check(`${style} ${t}: lines get darker light < normal < bold, bold clearly darker than the old look`, res.light <= res.normal + 1 && res.normal < res.bold && res.bold > res.light + 12, JSON.stringify(res));
  }
}
await p.evaluate(() => { window.DM.paintedOff = false; window.DM.setGridStrength('bold'); });

// button cycles Bold -> Light -> Normal -> Bold and persists
await load('town', 'HZXT6D');
const seq = [];
for (let i = 0; i < 3; i++) { await p.click('#btnGridStr'); seq.push(await btnTxt()); }
check('strength button cycles Bold -> Light -> Normal -> Bold', seq.join('|') === 'Grid: Light|Grid: Normal|Grid: Bold', seq.join('|'));
await p.click('#btnGridStr'); // light
await p.reload(); await p.waitForFunction(() => window.__mf && window.__mf.info);
check('strength choice survives a reload (localStorage)', (await strength()) === 'light' && (await btnTxt()) === 'Grid: Light');
await p.click('#btnGridStr'); await p.click('#btnGridStr'); // light -> normal -> bold
check('back to Bold', (await strength()) === 'bold');

// grid toggle still works and hides the strength button with it
await p.click('#btnGrid');
check('Grid toggle off hides the grid layer', await p.evaluate(() => getComputedStyle(document.getElementById('cGrid')).display === 'none' && document.getElementById('btnGridStr').style.display === 'none'));
await p.click('#btnGrid');
check('Grid toggle on shows it again', await p.evaluate(() => getComputedStyle(document.getElementById('cGrid')).display !== 'none'));

// night: the grid is re-stroked in light lines (no CSS invert at 45% opacity any more)
await load('town', 'HZXT6D');
await p.evaluate(() => document.getElementById('btnNight').click()); await p.waitForTimeout(700);
const nightState = () => p.evaluate(() => {
  const g = document.getElementById('cGrid'), gx = g.getContext('2d', { willReadFrequently: true }), cp = window.__mf.info.cp;
  let best = 0; for (let k = 3; k < window.__mf.map.w - 2; k++) for (let y = 5; y < g.height - 5; y += 3) { const a = gx.getImageData(k * cp, y, 1, 1).data; if (a[3] > 120) best = Math.max(best, (a[0] + a[1] + a[2]) / 3); }
  return { night: document.body.classList.contains('night'), gridNight: window.DM.gridNight, filter: getComputedStyle(g).filter, opacity: getComputedStyle(g).opacity, brightestLine: Math.round(best) };
});
const ns = await nightState();
check('night: grid uses light lines, no invert/opacity filter on the grid layer', ns.night && ns.gridNight && ns.filter === 'none' && +ns.opacity === 1 && ns.brightestLine > 180, JSON.stringify(ns));
await p.evaluate(() => document.getElementById('btnNight').click()); await p.waitForTimeout(700);
const ds = await nightState();
check('back to day: grid is dark again', !ds.night && !ds.gridNight && ds.brightestLine < 110, JSON.stringify(ds));

// player / TV view
const pc = await b.newContext({ viewport: { width: 1280, height: 720 } }); const pp = await pc.newPage(); pp.on('pageerror', (e) => errs.push('player: ' + e.message));
await pp.goto(HTTP + '?view=player'); await pp.waitForTimeout(1500);
const pv = await pp.evaluate(() => ({ s: window.DM.gridStrength, has: !!document.getElementById('cGrid') }));
check('player/TV view uses the Bold default grid', pv.s === 'bold' && pv.has, JSON.stringify(pv));

// PNG export includes grid
await load('town', 'HZXT6D');
const dl = p.waitForEvent('download', { timeout: 20000 }).catch(() => null);
await p.click('#btnSave'); const d = await dl;
check('Save PNG still works', !!d);

check('no console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
