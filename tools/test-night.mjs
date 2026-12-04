// Night mode tests: node tools/test-night.mjs  (http://localhost:8765 by default; set URL to override)
// Toggle only on forest/town, URL hash, reproducible per seed, painted + classic, layer order (tokens/fog above),
// player-view sync over BroadcastChannel, PNG export includes night, no console errors. Saves shots to screenshots-night/.
import { chromium } from 'playwright-core';
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(here, '..', 'screenshots-night'); fs.mkdirSync(SHOTS, { recursive: true });
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); };
const readyOn = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const p = await ctx.newPage(); hook(p, 'dm');
const load = async (pg, t, seed, extra = '') => { await pg.goto(HTTP + `#t=${t}&s=medium&seed=${seed}${extra}`); await pg.reload(); await readyOn(pg); await pg.waitForTimeout(300); };
// composite stats of main map + night overlay (avg rgb)
const stats = (pg) => pg.evaluate(() => {
  const m = document.getElementById('cMain'), n = document.getElementById('cNight');
  const c = document.createElement('canvas'); c.width = 400; c.height = Math.round(400 * m.height / m.width);
  const x = c.getContext('2d'); x.drawImage(m, 0, 0, c.width, c.height);
  if (n.style.display !== 'none') x.drawImage(n, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data; let r = 0, g = 0, bl = 0, mx = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; bl += d[i + 2]; const l = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; if (l > mx) mx = l; }
  const k = d.length / 4; return { r: r / k, g: g / k, b: bl / k, lum: (0.3 * r + 0.59 * g + 0.11 * bl) / k, max: mx };
});
const vis = (pg, id) => pg.evaluate((id) => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; }, id);

for (const t of ['dungeon', 'cave']) { await load(p, t, 'NX1'); check(`toggle hidden on ${t}`, !(await vis(p, 'btnNight'))); }

for (const style of ['painted', 'classic']) {
  for (const t of ['forest', 'town']) {
    const seed = t === 'town' ? 'NIGHTTOWN' : 'NIGHTWOOD';
    await p.goto(HTTP); await readyOn(p);
    await p.evaluate((c) => { window.DM.paintedOff = c; }, style === 'classic');
    await p.evaluate(([t, seed]) => new Promise((r) => window.__mf.loadMap(t, 'medium', seed, { done: r })), [t, seed]);
    await p.waitForTimeout(300);
    if (await p.evaluate(() => window.DM.Night.on)) await p.click('#btnNight');
    check(`${style} ${t}: toggle visible`, await vis(p, 'btnNight'));
    const day = await stats(p);
    await p.evaluate(() => window.__mf.fit && window.__mf.fit());
    await p.screenshot({ path: path.join(SHOTS, `${t}-${style}-day.png`) });
    await p.click('#btnNight'); await p.waitForTimeout(200);
    const night = await stats(p);
    await p.screenshot({ path: path.join(SHOTS, `${t}-${style}-night.png`) });
    const L = await p.evaluate(() => window.DM.Night.last);
    check(`${style} ${t}: night is darker`, night.lum < day.lum * 0.6, `${day.lum.toFixed(0)} -> ${night.lum.toFixed(0)}`);
    check(`${style} ${t}: night is moonlit blue`, night.b > night.r, JSON.stringify(night));
    check(`${style} ${t}: warm lights present and bright`, L.warm > 0 && night.max > 150, JSON.stringify(L));
    if (t === 'town') check(`${style} town: lit windows`, L.windows > 10, L.windows);
    else check(`${style} forest: fireflies, mushrooms, clearings`, L.flies > 10 && L.shrooms > 0 && L.moon > 0, JSON.stringify(L));
    check(`${style} ${t}: hash has night=1`, (await p.evaluate(() => location.hash)).includes('night=1'));
  }
}
// TV-sized shots (painted)
await p.setViewportSize({ width: 1280, height: 720 });
for (const t of ['forest', 'town']) {
  await load(p, t, t === 'town' ? 'NIGHTTOWN' : 'NIGHTWOOD', '&night=1');
  await p.evaluate(() => { window.DM.paintedOff = false; });
  await p.screenshot({ path: path.join(SHOTS, `${t}-wide-night.png`) });
}
await p.setViewportSize({ width: 390, height: 844 });

// hash restore + reproducible
await load(p, 'town', 'REPRO7', '&night=1');
check('night=1 in hash turns night on at load', await p.evaluate(() => window.DM.Night.on && document.body.classList.contains('night')));
const a1 = await p.evaluate(() => document.getElementById('cNight').toDataURL());
await load(p, 'town', 'REPRO7', '&night=1');
const a2 = await p.evaluate(() => document.getElementById('cNight').toDataURL());
check('same seed gives the same night overlay', a1 === a2 && a1.length > 1000);
await load(p, 'town', 'REPRO7');
check('no night param -> day', await p.evaluate(() => !window.DM.Night.on && document.getElementById('cNight').style.display === 'none'));

// switching to dungeon hides overlay even if night is on
await load(p, 'forest', 'SW1', '&night=1');
await p.evaluate(() => new Promise((r) => window.__mf.loadMap('dungeon', 'medium', 'SW1', { done: r })));
check('dungeon hides overlay and toggle', await p.evaluate(() => document.getElementById('cNight').style.display === 'none' && !document.body.classList.contains('night') && !location.hash.includes('night')));
await p.evaluate(() => new Promise((r) => window.__mf.loadMap('forest', 'medium', 'SW1', { done: r })));
check('back to forest: night returns', await p.evaluate(() => document.body.classList.contains('night') && location.hash.includes('night=1')));

// layer order: decor < night < tokens < fog
const order = await p.evaluate(() => [...document.getElementById('stage').children].map((e) => e.id));
const ix = (id) => order.indexOf(id);
check('layer order main/grid/decor < night < tokens < fog', ix('cMain') < ix('cNight') && ix('cDecor') < ix('cNight') && ix('cNight') < ix('tokLayer') && ix('tokLayer') < ix('cFog'), order.join(','));
await p.evaluate(() => { const i = window.__mf.info; window.__mf.addToken && window.__mf.addToken({ kind: 'pc', x: 5, y: 5 }); });
check('tokens are not filtered/darkened', await p.evaluate(() => getComputedStyle(document.getElementById('tokLayer')).filter === 'none'));

// export includes night
const ex = await p.evaluate(() => {
  const m = window.__mf.ext && (window.DM.ext.find((e) => e.name === 'night'));
  const i = window.__mf.info, c = document.createElement('canvas'); c.width = i.W; c.height = i.H;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, i.W, i.H); m.onExport(x, i);
  const d = x.getImageData(0, 0, i.W, i.H).data; let s = 0; for (let k = 0; k < d.length; k += 4) s += d[k]; return s / (d.length / 4);
});
check('PNG export includes the night layer', ex < 200, ex.toFixed(0));

// player sync
const tv = await ctx.newPage(); hook(tv, 'tv');
await tv.goto(HTTP + '?view=player'); await tv.waitForTimeout(1200);
await p.evaluate(() => window.__mf.publish ? window.__mf.publish(true) : window.DM.Night.set(true));
await tv.waitForTimeout(800);
check('player view gets night', await tv.evaluate(() => window.DM.Night.on && document.body.classList.contains('night') && document.getElementById('cNight').style.display !== 'none'));
check('player view has no night button', !(await vis(tv, 'btnNight')));
check('player fog stays opaque at night', await tv.evaluate(() => getComputedStyle(document.getElementById('cFog')).opacity === '1'));
await p.click('#btnNight'); await tv.waitForTimeout(800);
check('day syncs to player view', await tv.evaluate(() => !window.DM.Night.on && document.getElementById('cNight').style.display === 'none'));
await p.click('#btnNight'); await tv.waitForTimeout(800);
await tv.setViewportSize({ width: 1280, height: 720 }); await tv.waitForTimeout(500);
await tv.screenshot({ path: path.join(SHOTS, 'player-tv-night.png') });

check('no console errors', errs.length === 0, errs.slice(0, 5).join(' | '));
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
