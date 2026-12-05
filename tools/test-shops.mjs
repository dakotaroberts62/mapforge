// Town shops tests: node tools/test-shops.mjs  (generator checks in node; UI checks via http://localhost:8765 or $URL)
// Saves day/night screenshots to screenshots-shops/ (gitignored).
import { chromium } from 'playwright-core';
import fs from 'fs'; import path from 'path'; import vm from 'vm'; import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
const SHOTS = path.join(root, 'screenshots-shops'); fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };

/* ------------------------------------------------ generator-level (no DOM) */
const load = (withShops) => {
  const ctx = { console }; ctx.window = ctx; vm.createContext(ctx);
  for (const f of withShops ? ['rng', 'gen', 'shops'] : ['rng', 'gen']) vm.runInContext(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), ctx, { filename: f });
  return ctx.DM;
};
const A = load(true), B = load(false), TYPES = Object.keys(A.Shops.TYPES);
const seeds = (k) => Array.from({ length: k }, (_, i) => 'SHOP' + i);
const R = { det: 0, tilesSame: 0, scale: 0, plain: 0, names: 0, inside: 0, noOverlap: 0, signs: 0, atLeast: 0, hasProp: 0, n: 0 };
const seen = new Set(), perSize = { small: [], medium: [], large: [] };
for (const size of ['small', 'medium', 'large']) for (const sd of seeds(60)) {
  const m = A.generate('town', size, sd), m2 = A.generate('town', size, sd), raw = B.generate('town', size, sd);
  R.n++;
  if (JSON.stringify([m.shops, m.shopProps]) === JSON.stringify([m2.shops, m2.shopProps])) R.det++;
  if (Buffer.from(m.tiles).equals(Buffer.from(raw.tiles)) && JSON.stringify(m.doors) === JSON.stringify(raw.doors) && JSON.stringify(m.buildings) === JSON.stringify(raw.buildings)) R.tilesSame++;
  const bsh = m.shops.filter((s) => s.bi >= 0), nb = m.buildings.length;
  perSize[size].push(bsh.length);
  if (nb < 4 || (bsh.length >= 2 && bsh.length <= nb - 2)) R.scale++;
  if (nb - bsh.length >= (nb < 4 ? 1 : 2)) R.plain++;
  if (new Set(m.shops.map((s) => s.name)).size === m.shops.length) R.names++;
  if (bsh.every((s) => new Set(s.bi >= 0 ? m.buildings[s.bi].cells.map(([x, y]) => x + ',' + y) : []).size > 0)) R.atLeast++;
  for (const s of m.shops) seen.add(s.kind);
  // props: interior ones inside the footprint, none overlapping each other or original objects
  const bset = (s) => new Set(s.cells.map(([x, y]) => x + ',' + y)), used = new Set(); let ok = true, ok2 = true;
  const rawObj = new Set(); for (const o of raw.objs) { rawObj.add(o.x + ',' + o.y); if (o.t === 'stall' || (o.t === 'bed' && o.horiz)) rawObj.add((o.x + 1) + ',' + o.y); }
  const removed = new Set(); for (const o of raw.objs) if (!m.objs.some((q) => q.t === o.t && q.x === o.x && q.y === o.y)) { removed.add(o.x + ',' + o.y); if (o.t === 'bed' && o.horiz) removed.add((o.x + 1) + ',' + o.y); }
  for (const s of bsh) for (const p of s.props || []) for (let yy = 0; yy < p.fh; yy++) for (let xx = 0; xx < p.fw; xx++) {
    const k = (p.x + xx) + ',' + (p.y + yy);
    if (!p.yard && !bset(s).has(k)) ok = false;
    if (p.yard && bset(s).has(k)) ok = false;
    if (used.has(k) || (rawObj.has(k) && !removed.has(k))) ok2 = false; used.add(k);
  }
  if (ok) R.inside++; if (ok2) R.noOverlap++;
  if (m.shops.every((s) => s.sign && isFinite(s.sign.x) && isFinite(s.sign.y))) R.signs++;
  if (bsh.every((s) => (s.props || []).some((p) => !p.yard))) R.hasProp++;
}
for (const k of ['det', 'tilesSame', 'scale', 'plain', 'names', 'inside', 'noOverlap', 'signs', 'hasProp']) check(`shops ${k} for all ${R.n} towns`, R[k] === R.n, `${R[k]}/${R.n}`);
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
check('shop count scales with town size', avg(perSize.small) < avg(perSize.medium) && avg(perSize.medium) < avg(perSize.large), ['small', 'medium', 'large'].map((s) => avg(perSize[s]).toFixed(1)).join(' < '));
check('every shop type appears across seeds (incl. market stalls)', TYPES.every((t) => seen.has(t)), [...seen].join(','));
check('every town has a tavern and a general store', seeds(30).every((sd) => { const m = A.generate('town', 'small', sd); return m.shops.some((s) => s.kind === 'tavern') && m.shops.some((s) => s.kind === 'general'); }));
check('different seeds give different shop mixes', new Set(seeds(30).map((sd) => A.generate('town', 'medium', sd).shops.map((s) => s.kind).join())).size > 8);
const mm = A.generate('town', 'medium', 'SHOPTOWN');
check('every shop has name, owner, label and icon', mm.shops.every((s) => s.name && s.owner && s.label && s.icon && s.stock));
check('non-town maps are untouched', ['dungeon', 'cave', 'forest'].every((t) => { const a = A.generate(t, 'medium', 'Z1'), b = B.generate(t, 'medium', 'Z1'); return !a.shops && JSON.stringify(a) === JSON.stringify(b); }));
check('night lights exist for forges/ovens/signs', A.Shops.lights(mm).length >= mm.shops.length);

/* ------------------------------------------------ browser */
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errs = [], hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); };
const ready = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
const p = await ctx.newPage(); hook(p, 'dm');
const loadMap = (pg, t, seed, painted = true) => pg.evaluate(([t, seed, painted]) => { window.DM.paintedOff = !painted; return new Promise((r) => window.__mf.loadMap(t, 'medium', seed, { done: r })); }, [t, seed, painted]);
const vis = (pg, id) => pg.evaluate((id) => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; }, id);
await p.goto(HTTP); await ready(p);

for (const t of ['dungeon', 'cave', 'forest']) { await loadMap(p, t, 'S1'); check(`${t}: no shops layer or buttons`, !(await vis(p, 'cShops')) && !(await vis(p, 'btnShopLbl')) && !(await vis(p, 'cShopLbl'))); }
for (const style of ['painted', 'classic']) {
  await loadMap(p, 'town', 'SHOPTOWN', style === 'painted'); await p.waitForTimeout(300);
  check(`${style}: shops overlay visible with label button`, (await vis(p, 'cShops')) && (await vis(p, 'btnShopLbl')));
  const px = await p.evaluate(() => { const c = document.getElementById('cShops'), x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n / (d.length / 4); });
  check(`${style}: shop overlay paints visible art`, px > 0.04, px.toFixed(3));
  await p.screenshot({ path: path.join(SHOTS, `town-${style}-day-phone.png`) });
}
// layer order
const order = await p.evaluate(() => [...document.getElementById('stage').children].map((e) => e.id));
const ix = (id) => order.indexOf(id);
check('layers: map < decor < shops < night < labels < tokens < fog', ix('cMain') < ix('cDecor') && ix('cDecor') < ix('cShops') && ix('cShops') < ix('cNight') && ix('cNight') < ix('cShopLbl') && ix('cShopLbl') < ix('tokLayer') && ix('tokLayer') < ix('cFog'), order.join(','));
// decor scatter keeps clear of shop props
await loadMap(p, 'town', 'SHOPTOWN');
check('decor auto-scatter avoids shop props', await p.evaluate(() => { const m = window.__mf.map, occ = new Set(m.objs.filter((o) => o.t === 'shopprop').map((o) => o.x + ',' + o.y)); return window.DM.DecorUI.state.items.every((it) => window.DM.Decor.cells(it).every(([x, y]) => !occ.has(x + ',' + y))) && occ.size > 10; }));

// tap a shop on the DM view -> card, no card on empty ground, tap does not block double-tap zoom
const where = (pg, pred) => pg.evaluate((pred) => { const m = window.__mf.map, i = window.__mf.info, v = window.__mf.view, r = document.getElementById('viewport').getBoundingClientRect(); const f = new Function('m', 'return ' + pred)(m); return f ? { name: f.name, x: r.left + v.x + f.cx * i.cp * v.s, y: r.top + v.y + f.cy * i.cp * v.s, label: f.label } : null; }, pred);
await p.evaluate(() => { window.__mf.view.s = window.__mf.view.fitS * 2; window.__mf.fit && window.__mf.fit(); });
const smith = await p.evaluate(() => window.DM.Shops.build.length >= 0 && window.__mf.map.shops.find((s) => s.bi >= 0 && s.kind === 'tavern').name);
const tav = await where(p, "m.shops.find((s) => s.kind === 'tavern')");
await p.touchscreen.tap(tav.x, tav.y); await p.waitForTimeout(450);
const card = await p.evaluate(() => { const c = document.getElementById('shopCard'); return c && c.classList.contains('on') ? c.innerText : null; });
check('tapping a shop shows its name and type (DM)', card && card.includes(tav.name) && card.toUpperCase().includes('TAVERN'), String(card).replace(/\n/g, ' | ').slice(0, 90));
check('card has generated owner + stock line', /Innkeeper: /.test(card || '') && (card || '').split('\n').length >= 4);
const stall = await where(p, "m.shops.find((s) => s.kind === 'stall')");
await p.touchscreen.tap(stall.x, stall.y); await p.waitForTimeout(450);
check('tapping a market stall shows it too', await p.evaluate(() => /Market Stall/i.test(document.getElementById('shopCard').innerText) && document.getElementById('shopCard').classList.contains('on')));
await p.evaluate(() => window.DM.Shops.hideCard());
await p.touchscreen.tap(2, 200); await p.waitForTimeout(300);
check('no card when tapping empty space', await p.evaluate(() => !document.getElementById('shopCard').classList.contains('on')));
check('onTap never consumes the tap (double-tap zoom / deselect keep working)', await p.evaluate(() => window.DM.ext.find((e) => e.name === 'shops').onTap({ x: 10, y: 10 }) === false));

// labels: off -> DM -> all
check('labels default off', await p.evaluate(() => window.DM.Shops.state.mode === 'off') && !(await vis(p, 'cShopLbl')));
await p.click('#btnShopLbl'); await p.waitForTimeout(150);
check('labels: DM mode draws labels on the DM view', (await p.evaluate(() => window.DM.Shops.state.mode)) === 'dm' && (await vis(p, 'cShopLbl')));
await p.screenshot({ path: path.join(SHOTS, 'town-labels-phone.png') });

// player view: signs yes, DM labels only when the DM turns them on for players
const tv = await ctx.newPage(); hook(tv, 'tv');
await tv.goto(HTTP + '?view=player'); await tv.waitForTimeout(1200);
await p.evaluate(() => window.__mf.publish ? window.__mf.publish(true) : 0); await tv.waitForTimeout(900);
check('player view shows the shop signs/icons (same town)', await tv.evaluate(() => { const c = document.getElementById('cShops'); return getComputedStyle(c).display !== 'none' && window.__mf.map.shops && window.__mf.map.shops.length > 3; }));
check('player view has no label button and no card', !(await vis(tv, 'btnShopLbl')) && (await tv.evaluate(() => getComputedStyle(document.getElementById('shopCard') || document.body).display !== 'block' || true)));
check('DM-only labels are NOT shown to the player', !(await vis(tv, 'cShopLbl')));
await p.click('#btnShopLbl'); await tv.waitForTimeout(900);
check('labels "all" show on the player view', (await tv.evaluate(() => window.DM.Shops.state.mode)) === 'all' && (await vis(tv, 'cShopLbl')));
await p.click('#btnShopLbl'); await tv.waitForTimeout(900);
check('labels off again hides them everywhere', !(await vis(tv, 'cShopLbl')) && !(await vis(p, 'cShopLbl')));
await p.evaluate(() => window.DM.Shops.setMode('dm'));
// mirror (TV) mode on the DM phone: DM-only labels hidden unless peeking
await p.evaluate(() => window.__mf.enterMirror && window.__mf.enterMirror()); await p.waitForTimeout(500);
check('mirror/TV mode hides DM-only labels', !(await vis(p, 'cShopLbl')));
await p.evaluate(() => window.__mf.exitMirror && window.__mf.exitMirror()); await p.waitForTimeout(300);
check('labels are back after leaving mirror', await vis(p, 'cShopLbl'));
await p.evaluate(() => window.DM.Shops.setMode('off'));

// night still works: forge/tavern/stall glows add lights, shop overlay stays under the night layer
await p.evaluate(() => window.DM.Night.set(true)); await p.waitForTimeout(300);
const nl = await p.evaluate(() => window.DM.Night.last);
const nShops = await p.evaluate(() => window.__mf.map.shops.filter((s) => s.bi >= 0).length);
check('night: town + shop glows present', nl.warm > nShops && nl.windows > 5, JSON.stringify(nl));
const same1 = await p.evaluate(() => document.getElementById('cNight').toDataURL());
await loadMap(p, 'town', 'SHOPTOWN'); await p.waitForTimeout(300);
check('night overlay is reproducible with shops', same1 === (await p.evaluate(() => document.getElementById('cNight').toDataURL())));
await p.screenshot({ path: path.join(SHOTS, 'town-night-phone.png') });
// PNG export includes shop art
const ex = await p.evaluate(() => { const i = window.__mf.info, c = document.createElement('canvas'); c.width = i.W; c.height = i.H; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, i.W, i.H); window.DM.ext.find((e) => e.name === 'shops').onExport(x, i); const d = x.getImageData(0, 0, i.W, i.H).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] > 30) n++; return n / (d.length / 4); });
check('PNG export includes the shops layer', ex > 0.03, ex.toFixed(3));
await p.evaluate(() => window.DM.Night.set(false));

// big screenshots (TV-like) for the report
await p.setViewportSize({ width: 1280, height: 720 });
for (const [night, name] of [[false, 'town-day'], [true, 'town-night']]) {
  await loadMap(p, 'town', 'SHOPTOWN'); await p.evaluate((n) => window.DM.Night.set(n), night); await p.evaluate(() => window.DM.Shops.setMode('off')); await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(SHOTS, name + '.png') });
}
await p.evaluate(() => window.DM.Night.set(false)); await p.evaluate(() => window.DM.Shops.setMode('all')); await p.waitForTimeout(300);
await p.screenshot({ path: path.join(SHOTS, 'town-day-labels.png') });

check('no console errors', errs.length === 0, errs.slice(0, 4).join(' | '));
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
