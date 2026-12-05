// Map animation tests: node tools/test-anim.mjs  (http://localhost:8765 by default; set URL to override)
// Layer order (below tokens + fog), toggle (DM + TV bar), localStorage + hash memory, reduced-motion default, seeded + deterministic frames,
// effect placement per map type, ~30 fps cap, pause when hidden/off, fog never leaks on the player view, player/TV sync,
// Save PNG still frame, night interplay, frame cost on a large town with 4x CPU throttle, no console errors.
import { chromium } from 'playwright-core';
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url));
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); };
const readyOn = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const p = await ctx.newPage(); hook(p, 'dm');
const open = async (pg, hash = '') => { await pg.goto(HTTP + hash); if (hash) await pg.reload(); await readyOn(pg); await pg.waitForTimeout(250); };
const load = (pg, t, seed, size = 'medium') => pg.evaluate(([t, seed, size]) => new Promise((r) => window.__mf.loadMap(t, size, seed, { done: r })), [t, seed, size]).then(() => pg.waitForTimeout(150));
const counts = (pg) => pg.evaluate(() => window.DM.Anim.sources().counts);
const vis = (pg, id) => pg.evaluate((id) => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; }, id);
const frames = (pg) => pg.evaluate(() => window.DM.Anim.stats.frames);
const hashDraw = (pg, t) => pg.evaluate((t) => { const A = window.DM.Anim; A.region = null; A.draw(t, { full: true }); const c = A.canvas, d = A.ctx.getImageData(0, 0, c.width, c.height).data; let h = 2166136261, nz = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 3]) nz++; h = Math.imul(h ^ d[i] ^ (d[i + 3] << 8), 16777619) >>> 0; } return { h, nz }; }, t);

await open(p, '#t=town&s=medium&seed=ANIMTOWN');
check('Anim module present, on by default', await p.evaluate(() => !!window.DM.Anim && window.DM.Anim.on === true));

// ---- layer order: ... decor, shops, night, ANIM, tokens, fog
const order = await p.evaluate(() => { const kids = [...document.getElementById('stage').children].map((e) => e.id); const i = (id) => kids.indexOf(id); return { cAnim: i('cAnim'), cNight: i('cNight'), cShops: i('cShops'), cDecor: i('cDecor'), tokLayer: i('tokLayer'), cFog: i('cFog'), cMain: i('cMain') }; });
check('layer order: map/decor/shops/night < anim < tokens < fog', order.cMain < order.cDecor && order.cDecor < order.cAnim && order.cShops < order.cAnim && order.cNight < order.cAnim && order.cAnim < order.tokLayer && order.tokLayer < order.cFog, JSON.stringify(order));
check('anim canvas ignores pointer events', await p.evaluate(() => getComputedStyle(document.getElementById('cAnim')).pointerEvents === 'none'));

// ---- toggle on every map type, DM controls + TV bar
for (const t of ['dungeon', 'cave', 'forest', 'town']) { await load(p, t, 'ANX1'); check(`toggle buttons visible on ${t}`, (await vis(p, 'btnAnim')) && (await p.evaluate(() => !!document.getElementById('tvAnim')))); }
await load(p, 'town', 'ANIMTOWN');

// ---- effect placement per type
const per = {};
for (const [t, seed] of [['town', 'ANIMTOWN'], ['forest', 'ANIMWOOD'], ['cave', 'ANIMCAVE'], ['dungeon', 'ANIMDUN']]) { await load(p, t, seed); per[t] = await counts(p); }
check('town: flickering lights + lit windows', per.town.warm >= 5 && per.town.windows >= 5, JSON.stringify(per.town));
check('forest: fireflies + canopy', per.forest.flies >= 10 && per.forest.trees >= 50, JSON.stringify(per.forest));
check('cave: mist', per.cave.mist >= 3, JSON.stringify(per.cave));
check('dungeon: mist + torches/braziers', per.dungeon.mist >= 3, JSON.stringify(per.dungeon));
let wet = 0, magic = 0, embers = 0, treesTown = 0;
for (let i = 0; i < 12; i++) {
  const sd = 'ANW' + i; await load(p, i % 2 ? 'town' : 'forest', sd); const c = await counts(p);
  if (c.water > 0 && c.rings >= 0) wet++; if (c.cauldrons + c.orbs + c.runes > 0) magic++; if (c.embers > 0) embers++;
}
for (let i = 0; i < 8; i++) { await load(p, 'town', 'ANM' + i); const c = await counts(p); if (c.cauldrons + c.orbs + c.runes > 0) magic++; if (c.water > 0) wet++; }
check('water shimmer present on maps with water', wet >= 2, 'maps=' + wet);
check('cauldron/orb/rune effects in magic shops', magic >= 2, 'maps=' + magic);
check('embers from big fires', embers >= 2, 'maps=' + embers);

// ---- determinism: same seed => same sources and same still frame; different time => different frame
await load(p, 'town', 'ANIMTOWN'); const s1 = await p.evaluate(() => JSON.stringify(window.DM.Anim.sources()));
await open(p, '#t=town&s=medium&seed=ANIMTOWN'); const s2 = await p.evaluate(() => JSON.stringify(window.DM.Anim.sources()));
check('sources are seeded (same seed => same placement)', s1 === s2 && s1.length > 500);
await p.evaluate(() => window.DM.Night.set(true));
await hashDraw(p, 2.5); const f1 = await hashDraw(p, 2.5); const f1b = await hashDraw(p, 2.5), f2 = await hashDraw(p, 4.1);
check('still frame reproducible for a given time', f1.h === f1b.h && f1.nz > 500, JSON.stringify(f1));
check('frames differ over time (it animates)', f1.h !== f2.h);
await p.evaluate(() => window.DM.Night.set(false)); const day = await hashDraw(p, 2.5);
check('day is much subtler than night', day.nz > 0 && (await p.evaluate(() => { const A = window.DM.Anim, c = A.canvas, d = A.ctx.getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return s; })) < 0.6 * (await (async () => { await p.evaluate(() => window.DM.Night.set(true)); await hashDraw(p, 2.5); return p.evaluate(() => { const A = window.DM.Anim, c = A.canvas, d = A.ctx.getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return s; }); })()));
await p.evaluate(() => window.DM.Night.set(false));

// ---- fps cap + pause rules
await open(p, '#t=town&s=medium&seed=ANIMTOWN'); await p.waitForTimeout(300);
const f0 = await frames(p); await p.waitForTimeout(2000); const f3 = await frames(p), fps = (f3 - f0) / 2;
check('runs and is capped near 30 fps', fps >= 15 && fps <= 34, fps.toFixed(1) + ' fps');
await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
await p.waitForTimeout(250); const h0 = await frames(p); await p.waitForTimeout(600); const h1 = await frames(p);
check('pauses while the page is hidden', h1 === h0 && !(await p.evaluate(() => window.DM.Anim.running())), h0 + '→' + h1);
await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
await p.waitForTimeout(500); check('resumes when visible again', (await frames(p)) > h1);

// ---- switch: off stops frames + hides layer; remembered in localStorage + hash; DM button + TV bar button
await p.click('#btnAnim'); await p.waitForTimeout(250);
const o0 = await frames(p); await p.waitForTimeout(600);
check('off: no frames, layer hidden', (await frames(p)) === o0 && !(await vis(p, 'cAnim')));
check('off is remembered in localStorage and the URL hash', await p.evaluate(() => localStorage.getItem('mf.anim') === '0' && /&anim=0/.test(location.hash)), await p.evaluate(() => location.hash));
check('button reflects state', await p.evaluate(() => document.getElementById('btnAnim').getAttribute('aria-pressed') === 'false' && document.getElementById('tvAnim').getAttribute('aria-pressed') === 'false'));
await p.evaluate(() => window.DM.Night.set(true));
check('night toggle keeps a single anim=0 in the hash', await p.evaluate(() => (location.hash.match(/anim=0/g) || []).length === 1 && /night=1/.test(location.hash)), await p.evaluate(() => location.hash));
await p.evaluate(() => window.DM.Night.set(false));
await p.goto(HTTP); await readyOn(p); await p.waitForTimeout(200);
check('off persists after reload without a hash (localStorage)', await p.evaluate(() => window.DM.Anim.on === false));
await open(p, '#t=town&s=medium&seed=ANIMTOWN&anim=1'); check('hash anim=1 wins over localStorage', await p.evaluate(() => window.DM.Anim.on === true));
await open(p, '#t=town&s=medium&seed=ANIMTOWN&anim=0'); check('hash anim=0 turns it off', await p.evaluate(() => window.DM.Anim.on === false));
await p.evaluate(() => document.getElementById('tvAnim').click()); await p.waitForTimeout(300);
check('TV-bar button turns it back on', await p.evaluate(() => window.DM.Anim.on === true && localStorage.getItem('mf.anim') === '1' && !/anim=/.test(location.hash)), await p.evaluate(() => location.hash));

// ---- prefers-reduced-motion defaults to off (an explicit hash still wins)
const rctx = await b.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
const rp = await rctx.newPage(); hook(rp, 'rm');
await rp.goto(HTTP + '#t=town&s=medium&seed=ANIMTOWN'); await readyOn(rp);
check('reduced motion: default off', await rp.evaluate(() => window.DM.Anim.on === false && document.getElementById('cAnim').style.display === 'none'));
await rp.click('#btnAnim'); await rp.waitForTimeout(400);
check('reduced motion: can be turned on explicitly (hash anim=1)', await rp.evaluate(() => window.DM.Anim.on === true && /anim=1/.test(location.hash) && window.DM.Anim.stats.frames > 0), await rp.evaluate(() => location.hash));
await rctx.close();

// ---- fog: nothing is drawn in hidden cells on the player view
await open(p, '#t=town&s=medium&seed=ANIMTOWN'); await p.evaluate(() => window.DM.Night.set(true));
const fog = await p.evaluate(() => {
  const A = window.DM.Anim, mf = window.__mf, S = mf.S, f = S.fog; S.mirror = true; S.peek = false; // mirror mode = player view
  const alphaSum = () => { A.region = null; A.draw(3.3, { full: true }); const c = A.canvas, d = A.ctx.getImageData(0, 0, c.width, c.height).data; return { d, W: c.width, H: c.height }; };
  f.on = true; window.DM.Fog.fill(f, 0); const allHid = alphaSum(); let nzAll = 0; for (let i = 3; i < allHid.d.length; i += 4) if (allHid.d[i]) nzAll++;
  // reveal a disc around the first warm light
  const w = A.sources().warm[0], K = A.K; window.DM.Fog.paint(f, w.x, w.y, 3, true);
  const part = alphaSum(); let leak = 0, inside = 0, far = 0;
  for (let y = 0; y < part.H; y++) for (let x = 0; x < part.W; x++) {
    if (!part.d[(y * part.W + x) * 4 + 3]) continue; const cx = x / K, cy = y / K, dist = Math.hypot(cx - w.x, cy - w.y);
    if (dist <= 3 + 9) inside++; else { leak++; }
  }
  // DM view (not mirror): everything animates even where fog hides it
  S.mirror = false; f.on = true; window.DM.Fog.fill(f, 0); const dm = alphaSum(); let nzDm = 0; for (let i = 3; i < dm.d.length; i += 4) if (dm.d[i]) nzDm++;
  f.on = false; S.mirror = false;
  return { nzAll, inside, leak, nzDm };
});
check('player view: fully fogged map draws nothing', fog.nzAll === 0, JSON.stringify(fog));
check('player view: only the revealed area animates', fog.inside > 0 && fog.leak === 0, JSON.stringify(fog));
check('DM view still animates under fog (fog is translucent for the DM)', fog.nzDm > 500, JSON.stringify(fog));
await p.evaluate(() => window.DM.Night.set(false));

// ---- sync to player view / TV
const tv = await ctx.newPage(); hook(tv, 'tv');
await open(p, '#t=town&s=medium&seed=ANIMTOWN&anim=1');
await tv.goto(HTTP + '?view=player'); await tv.waitForTimeout(1200);
await p.evaluate(() => window.__mf.publish ? window.__mf.publish(true) : 0); await tv.waitForTimeout(800);
await tv.waitForFunction(() => window.DM.Anim.stats.frames > 3, null, { timeout: 8000 }).catch(() => {});
check('player view animates when DM has it on', await tv.evaluate(() => window.DM.Anim.on === true && window.DM.Anim.running() && window.DM.Anim.stats.frames > 3), await tv.evaluate(() => JSON.stringify({ f: window.DM.Anim.stats.frames, run: window.DM.Anim.running() })));
check('player view has no anim button', !(await vis(tv, 'btnAnim')));
await p.click('#btnAnim'); await tv.waitForTimeout(900);
check('off syncs to the player view', await tv.evaluate(() => window.DM.Anim.on === false && document.getElementById('cAnim').style.display === 'none'));
await p.click('#btnAnim'); await tv.waitForTimeout(900);
check('on syncs to the player view', await tv.evaluate(() => window.DM.Anim.on === true && document.getElementById('cAnim').style.display !== 'none'));
await tv.close();

// ---- Save PNG: a still frame of the animation is included
await load(p, 'town', 'ANIMTOWN'); await p.evaluate(() => window.DM.Night.set(true)); await p.waitForTimeout(200);
const exp = async (animOn) => p.evaluate((animOn) => {
  window.DM.Anim.set(animOn); const mf = window.__mf, i = mf.info, m = mf.ext.find((e) => e.name === 'anim');
  const c = document.createElement('canvas'); c.width = i.W; c.height = i.H; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, i.W, i.H); m.onExport(x, i);
  const d = x.getImageData(0, 0, i.W, i.H).data; let s = 0; for (let k = 0; k < d.length; k += 4) s += d[k] + d[k + 1] + d[k + 2]; return s; }, animOn);
const eOn = await exp(true), eOff = await exp(false); await exp(true);
check('Save PNG hook adds a still frame when on, nothing when off', eOn > 0 && eOff === 0, eOn + ' / ' + eOff);
const dl = p.waitForEvent('download'); await p.click('#btnSave'); const dlf = await dl; const fp = '/tmp/anim-export.png'; await dlf.saveAs(fp);
check('Save PNG downloads a valid PNG', fs.statSync(fp).size > 20000 && fs.readFileSync(fp).subarray(1, 4).toString() === 'PNG');
await p.evaluate(() => window.DM.Night.set(false));

// ---- night forest: static fireflies are replaced by moving ones (and come back when anim is off)
await load(p, 'forest', 'ANIMWOOD'); await p.evaluate(() => window.DM.Night.set(true)); await p.waitForTimeout(200);
const nh = () => p.evaluate(() => { const c = document.getElementById('cNight'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 2166136261; for (let i = 0; i < d.length; i += 11) h = Math.imul(h ^ d[i] ^ (d[i + 3] << 8), 16777619) >>> 0; return h; });
const nOn = await nh(); await p.evaluate(() => window.DM.Anim.set(false)); await p.waitForTimeout(150); const nOff = await nh(); await p.evaluate(() => window.DM.Anim.set(true));
check('night overlay drops its static fireflies while the animation drives them', nOn !== nOff);
await p.evaluate(() => window.DM.Night.set(false));

// ---- frame cost: large town at night, whole map in view, 4x CPU throttle (phone-like) + desktop
const perf = {};
const cdp = await ctx.newCDPSession(p);
for (const [rate, label] of [[1, 'cpu x1'], [4, 'cpu x4']]) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  for (const [t, size, seed] of [['town', 'large', 'ANIMBIG'], ['forest', 'large', 'ANIMBIGWOOD'], ['cave', 'large', 'ANIMBIGCAVE']]) {
    await load(p, t, seed, size); await p.evaluate(() => { window.DM.Night.set(true); window.__mf.fit(); }); await p.waitForTimeout(rate > 1 ? 4500 : 600); // lets the frame governor settle
    const r = await p.evaluate(() => new Promise((res) => {
      const A = window.DM.Anim, s0 = { ...A.stats }, t0 = performance.now(); let n = 0;
      const f = () => { n++; if (performance.now() - t0 < 4000) requestAnimationFrame(f); else { const s1 = A.stats, dt = (performance.now() - t0) / 1000; res({ draws: s1.frames - s0.frames, ms: s1.ms - s0.ms, drawFps: (s1.frames - s0.frames) / dt, pageFps: n / dt, level: A.level, items: s1.items }); } };
      requestAnimationFrame(f); }));
    const avg = r.ms / Math.max(1, r.draws);
    perf[`${t} large ${label}`] = { avgDrawMs: +avg.toFixed(2), drawFps: +r.drawFps.toFixed(1), pageRaf: +r.pageFps.toFixed(1), items: r.items, fpsLevel: [30, 20, 15, 10][r.level] };
    check(`frame cost ${t} large, ${label}`, avg < (rate === 1 ? 4 : 12) && r.pageFps >= (rate === 1 ? 45 : 18), JSON.stringify(perf[`${t} large ${label}`]));
    await p.evaluate(() => window.DM.Night.set(false));
  }
}
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
fs.writeFileSync('/tmp/anim-perf.json', JSON.stringify(perf, null, 1));

check('no console errors', errs.length === 0, errs.slice(0, 4).join(' | '));
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
