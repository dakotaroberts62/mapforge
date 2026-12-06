// Map animation tests (v2: Off / Subtle / Strong): node tools/test-anim.mjs  (http://localhost:8765 by default; set URL to override)
// Layer order (below tokens + fog), 3-way cycle button (DM + TV bar), localStorage + hash memory, reduced-motion default, seeded + reproducible frames,
// effect placement per map type, ~30 fps cap, pause when hidden/off, drag-light mode, fog never leaks on the player view (pixel-exact),
// player/TV sync, Save PNG still frame, night interplay, visibility (mean frame-to-frame pixel change vs the old v1 and vs Subtle),
// frame cost on large maps with 4x CPU throttle, no console errors.
import { chromium } from 'playwright-core';
import fs from 'fs';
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
const mode = (pg) => pg.evaluate(() => window.DM.Anim.mode);
const hashDraw = (pg, t, m) => pg.evaluate(([t, m]) => { const A = window.DM.Anim; A.region = null; A.draw(t, { full: true, mode: m }); const c = A.canvas, d = A.ctx.getImageData(0, 0, c.width, c.height).data; let h = 2166136261, nz = 0, sa = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 3]) nz++; sa += d[i + 3]; h = Math.imul(h ^ d[i] ^ (d[i + 3] << 8), 16777619) >>> 0; } return { h, nz, sa }; }, [t, m]);

await open(p, '#t=town&s=medium&seed=ANIMTOWN');
check('Anim module present; default is Strong', await p.evaluate(() => !!window.DM.Anim && window.DM.Anim.mode === 2));

// ---- layer order: ... decor, shops, night, ANIM, tokens, fog
const order = await p.evaluate(() => { const kids = [...document.getElementById('stage').children].map((e) => e.id); const i = (id) => kids.indexOf(id); return { cAnim: i('cAnim'), cNight: i('cNight'), cShops: i('cShops'), cDecor: i('cDecor'), tokLayer: i('tokLayer'), cFog: i('cFog'), cMain: i('cMain') }; });
check('layer order: map/decor/shops/night < anim < tokens < fog', order.cMain < order.cDecor && order.cDecor < order.cAnim && order.cShops < order.cAnim && order.cNight < order.cAnim && order.cAnim < order.tokLayer && order.tokLayer < order.cFog, JSON.stringify(order));
check('anim canvas ignores pointer events', await p.evaluate(() => getComputedStyle(document.getElementById('cAnim')).pointerEvents === 'none'));

// ---- the button on every map type, DM controls + TV bar
for (const t of ['dungeon', 'cave', 'forest', 'town']) { await load(p, t, 'ANX1'); check(`anim buttons present on ${t}`, (await vis(p, 'btnAnim')) && (await p.evaluate(() => !!document.getElementById('tvAnim')))); }
await load(p, 'town', 'ANIMTOWN');

// ---- effect placement per type
const per = {};
for (const [t, seed] of [['town', 'ANIMTOWN'], ['forest', 'ANIMWOOD'], ['cave', 'ANIMCAVE'], ['dungeon', 'ANIMDUN']]) { await load(p, t, seed); per[t] = await counts(p); }
check('town: lights, windows, smoke, clouds', per.town.warm >= 5 && per.town.windows >= 5 && per.town.clouds >= 3 && per.town.smokes >= 1, JSON.stringify(per.town));
check('forest: fireflies, canopy, clouds', per.forest.flies >= 30 && per.forest.trees >= 50 && per.forest.clouds >= 3, JSON.stringify(per.forest));
check('cave: mist + dust motes', per.cave.mist >= 5 && per.cave.dust >= 20, JSON.stringify(per.cave));
check('dungeon: mist + dust motes', per.dungeon.mist >= 3 && per.dungeon.dust >= 20, JSON.stringify(per.dungeon));
let wet = 0, magic = 0, embers = 0, foam = 0, smoke = 0;
for (let i = 0; i < 12; i++) { await load(p, i % 2 ? 'town' : 'forest', 'ANW' + i); const c = await counts(p); if (c.water > 0) wet++; if (c.foam > 0) foam++; if (c.embers > 0) embers++; if (c.smokes > 0) smoke++; }
for (let i = 0; i < 8; i++) { await load(p, 'town', 'ANM' + i); const c = await counts(p); if (c.cauldrons + c.orbs + c.runes > 0) magic++; if (c.water > 0) wet++; if (c.smokes > 0) smoke++; }
check('flowing water + glints + ripples on maps with water', wet >= 2, 'maps=' + wet);
check('edge foam on maps with water', foam >= 2, 'maps=' + foam);
check('cauldron/orb/rune effects in magic shops', magic >= 2, 'maps=' + magic);

check('embers + smoke from big fires/forges/hearths', embers >= 2 && smoke >= 2, `embers maps=${embers} smoke maps=${smoke}`);

// ---- regression: flames/embers only on real fire props; no fireflies by day; no flames on lamps/windows/signs
const FIREK = { campfire: 1, torch: 1, brazier: 1, forge: 1, hearth: 1, oven: 1, candles: 1 };
const BADK = { lantern: 1, lamp: 1, sign: 1, stall: 1, well: 1, window: 1, altar: 1, coal: 1, displayCase: 1 };
const sceneFires = (map) => {
  const list = [];
  for (const o of map.objs || []) if (o.t === 'campfire') list.push({ k: 'campfire', x: o.x, y: o.y, fw: 1, fh: 1 });
  const dec = (typeof window.DM.decorItems === 'function' && window.DM.decorItems()) || [];
  for (const d of dec) if (d.kind === 'torch' || d.kind === 'brazier') list.push({ k: d.kind, x: d.x, y: d.y, fw: d.w || 1, fh: d.h || 1 });
  for (const q of map.shopProps || []) { const k = q.k || q.d; if (FIREK[k]) list.push({ k, x: q.x, y: q.y, fw: q.fw || q.w || 1, fh: q.fh || q.h || 1 }); }
  return list;
};
const onProp = (e, props) => props.some((p) => p.k === e.k && e.x >= p.x - 0.05 && e.x <= p.x + p.fw + 0.05 && e.y >= p.y - 0.05 && e.y <= p.y + p.fh + 0.05);
let badFire = 0, badKind = 0, dayFlies = 0, dayGlow = 0, nCheck = 0, wetBodies = 0, badDir = 0, dirSamples = 0;
const types = [['town', 16], ['forest', 12], ['cave', 10], ['dungeon', 8]];
for (const [t, n] of types) for (let i = 0; i < n; i++) {
  await load(p, t, 'FIX' + t[0].toUpperCase() + i);
  for (const night of [false, true]) {
    await p.evaluate((n) => window.DM.Night.set(n), night);
    const r = await p.evaluate((night) => {
      const A = window.DM.Anim; A.region = null; A.draw(4.2, { full: true, mode: 2 });
      const map = window.__mf.map, S = A.sources(), L = A.lastDraw, fires = [];
      for (const o of map.objs || []) if (o.t === 'campfire') fires.push({ k: 'campfire', x: o.x, y: o.y, fw: 1, fh: 1 });
      const dec = (typeof DM.decorItems === 'function' && DM.decorItems()) || [];
      for (const d of dec) if (d.kind === 'torch' || d.kind === 'brazier') fires.push({ k: d.kind, x: d.x, y: d.y, fw: d.w || 1, fh: d.h || 1 });
      for (const q of map.shopProps || []) { const k = q.k || q.d; if (['campfire','torch','brazier','forge','hearth','oven','candles'].includes(k)) fires.push({ k, x: q.x, y: q.y, fw: q.fw || q.w || 1, fh: q.fh || q.h || 1 }); }
      const FIREK = { campfire: 1, torch: 1, brazier: 1, forge: 1, hearth: 1, oven: 1, candles: 1 };
      const BADK = { lantern: 1, lamp: 1, sign: 1, stall: 1, well: 1, window: 1, altar: 1, coal: 1, displayCase: 1 };
      const hit = (e) => fires.some((p) => p.k === e.k && e.x >= p.x - 0.05 && e.x <= p.x + p.fw + 0.05 && e.y >= p.y - 0.05 && e.y <= p.y + p.fh + 0.05);
      const emit = [...S.warm, ...S.embers, ...S.smokes, ...(L.flames || []), ...(L.embers || [])];
      const miss = emit.filter((e) => e.k && (!FIREK[e.k] || !hit(e)));
      const badK = emit.filter((e) => e.k && BADK[e.k]);
      // water: sparks in a body share direction
      const by = {}; for (const q of S.spark) (by[q.body] || (by[q.body] = [])).push(q);
      let badD = 0, nB = 0;
      for (const arr of Object.values(by)) {
        if (arr.length < 2) continue; nB++;
        const ax = arr[0].fx, ay = arr[0].fy;
        for (const q of arr) { const dot = q.fx * ax + q.fy * ay, n1 = Math.hypot(q.fx, q.fy), n2 = Math.hypot(ax, ay); const ang = Math.acos(Math.max(-1, Math.min(1, dot / (n1 * n2 || 1)))); if (ang > 8 * Math.PI / 180) badD++; }
      }
      return { miss: miss.length, missK: miss.slice(0, 3).map((e) => e.k), badK: badK.length, flies: L.flies, glowDrawn: L.glows, winDrawn: L.windows, night, badD, nB };
    }, night);
    nCheck++;
    if (r.miss) badFire++; if (r.badK) badKind++;
    if (!night && r.flies) dayFlies++;
    if (!night && (r.glowDrawn || r.winDrawn)) dayGlow++;
    if (r.nB) { wetBodies += r.nB; dirSamples++; if (r.badD) badDir++; }
  }
}
check('flames/embers only sit on real fire props (many seeds, day+night)', badFire === 0, `bad maps=${badFire} of ${nCheck}`);
check('no flames on window/lamp/sign/stall/well kinds', badKind === 0, `bad maps=${badKind}`);
check('zero fireflies/pollen drawn by day', dayFlies === 0, `day-fly maps=${dayFlies}`);
check('windows/lanterns/signs/stalls emit no glow by day', dayGlow === 0, `day-glow maps=${dayGlow}`);
check('water highlight streaks in a body share one direction (≤8°)', badDir === 0 && wetBodies >= 4, `bad bodies=${badDir}, checked ${wetBodies}`);


// ---- determinism
await load(p, 'town', 'ANIMTOWN'); const s1 = await p.evaluate(() => JSON.stringify(window.DM.Anim.sources()));
await open(p, '#t=town&s=medium&seed=ANIMTOWN'); const s2 = await p.evaluate(() => JSON.stringify(window.DM.Anim.sources()));
check('sources are seeded (same seed => same placement)', s1 === s2 && s1.length > 1000);
await p.evaluate(() => window.DM.Night.set(true));
const f1 = await hashDraw(p, 2.5, 2), f1b = await hashDraw(p, 2.5, 2), f2 = await hashDraw(p, 4.1, 2);
check('still frame reproducible for a given time', f1.h === f1b.h && f1.nz > 5000, JSON.stringify(f1));
check('frames differ over time (it animates)', f1.h !== f2.h);
const sub = await hashDraw(p, 2.5, 1);
check('Subtle is lighter than Strong', sub.sa > 0 && sub.sa < f1.sa * 0.85, `subtle ${sub.sa} strong ${f1.sa}`);
await p.evaluate(() => window.DM.Night.set(false));
const dayF = await hashDraw(p, 2.5, 2);
check('by day the light pools are still clearly drawn (not just at night)', dayF.nz > 5000 && dayF.sa > f1.sa * 0.4, `day ${dayF.sa} night ${f1.sa}`);

// ---- fps cap + pause rules
await open(p, '#t=town&s=medium&seed=ANIMTOWN'); await p.waitForTimeout(300);
const f0 = await frames(p); await p.waitForTimeout(2000); const f3 = await frames(p), fps = (f3 - f0) / 2;
check('runs and is capped near 30 fps', fps >= 20 && fps <= 34, fps.toFixed(1) + ' fps');
await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
await p.waitForTimeout(250); const h0 = await frames(p); await p.waitForTimeout(600); const h1 = await frames(p);
check('pauses while the page is hidden', h1 === h0 && !(await p.evaluate(() => window.DM.Anim.running())), h0 + '→' + h1);
await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
await p.waitForTimeout(500); check('resumes when visible again', (await frames(p)) > h1);

// ---- dragging / panning runs light (token drag stays smooth)
await p.evaluate(() => { const r = document.getElementById('viewport').getBoundingClientRect(); window.__vp = [r.left + r.width / 2, r.top + r.height / 2]; });
const vp = await p.evaluate(() => window.__vp); await p.mouse.move(vp[0], vp[1]); await p.mouse.down(); await p.waitForTimeout(250);
const busy = await p.evaluate(() => ({ busy: window.DM.Anim.busy, fps: window.DM.Anim.fps() }));
await p.mouse.up(); await p.waitForTimeout(800);
const rest = await p.evaluate(() => ({ busy: window.DM.Anim.busy, fps: window.DM.Anim.fps() }));
check('while dragging/panning it runs light (15 fps, thin particles) and then recovers', busy.busy === 1 && busy.fps === 15 && rest.busy === 0 && rest.fps >= 20, JSON.stringify({ busy, rest }));

// ---- cycle button: Strong -> Off -> Subtle -> Strong; remembered in localStorage + hash; DM button + TV bar button
await p.click('#btnAnim'); await p.waitForTimeout(250);
const o0 = await frames(p); await p.waitForTimeout(600);
check('Off: no frames, layer hidden', (await mode(p)) === 0 && (await frames(p)) === o0 && !(await vis(p, 'cAnim')));
check('Off is remembered in localStorage and the URL hash', await p.evaluate(() => localStorage.getItem('mf.anim2') === '0' && /&anim=0/.test(location.hash)), await p.evaluate(() => location.hash));
check('button label shows the setting', await p.evaluate(() => /Off/.test(document.getElementById('btnAnim').textContent) && /Off/.test(document.getElementById('tvAnim').textContent)));
await p.evaluate(() => window.DM.Night.set(true));
check('night toggle keeps a single anim=0 in the hash', await p.evaluate(() => (location.hash.match(/anim=/g) || []).length === 1 && /night=1/.test(location.hash)), await p.evaluate(() => location.hash));
await p.evaluate(() => window.DM.Night.set(false));
await p.goto(HTTP); await readyOn(p); await p.waitForTimeout(200);
check('Off persists after reload without a hash (localStorage)', (await mode(p)) === 0);
await p.click('#btnAnim'); await p.waitForTimeout(300);
check('next tap → Subtle (hash anim=1, drawing)', (await mode(p)) === 1 && (await p.evaluate(() => /anim=1/.test(location.hash) && localStorage.getItem('mf.anim2') === '1')) && (await frames(p)) > 0);
await p.evaluate(() => document.getElementById('tvAnim').click()); await p.waitForTimeout(300);
check('TV-bar button → Strong (default, so no hash entry)', (await mode(p)) === 2 && (await p.evaluate(() => !/anim=/.test(location.hash) && localStorage.getItem('mf.anim2') === '2')), await p.evaluate(() => location.hash));
await open(p, '#t=town&s=medium&seed=ANIMTOWN&anim=1'); check('hash anim=1 → Subtle (wins over localStorage)', (await mode(p)) === 1);
await open(p, '#t=town&s=medium&seed=ANIMTOWN&anim=2'); check('hash anim=2 → Strong', (await mode(p)) === 2);
await open(p, '#t=town&s=medium&seed=ANIMTOWN&anim=0'); check('hash anim=0 → Off', (await mode(p)) === 0);
await p.evaluate(() => window.DM.Anim.set(2));

// ---- prefers-reduced-motion defaults to Off (an explicit choice still works)
const rctx = await b.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
const rp = await rctx.newPage(); hook(rp, 'rm');
await rp.goto(HTTP + '#t=town&s=medium&seed=ANIMTOWN'); await readyOn(rp);
check('reduced motion: default Off', await rp.evaluate(() => window.DM.Anim.mode === 0 && document.getElementById('cAnim').style.display === 'none'));
await rp.click('#btnAnim'); await rp.waitForTimeout(400);
check('reduced motion: can be turned on (Subtle, hash anim=1)', await rp.evaluate(() => window.DM.Anim.mode === 1 && /anim=1/.test(location.hash) && window.DM.Anim.stats.frames > 0), await rp.evaluate(() => location.hash));
await rctx.close();

// ---- fog: pixel-exact — on the player view nothing is drawn in a hidden cell
await open(p, '#t=town&s=medium&seed=ANIMTOWN');
for (const night of [true, false]) {
  await p.evaluate((n) => window.DM.Night.set(n), night);
  const fog = await p.evaluate(() => {
    const A = window.DM.Anim, S = window.__mf.S, f = S.fog, K = A.K; S.mirror = true; S.peek = false; // mirror mode = player view
    const grab = () => { A.region = null; A.draw(3.3, { full: true }); const c = A.canvas; return { d: A.ctx.getImageData(0, 0, c.width, c.height).data, W: c.width, H: c.height }; };
    f.on = true; window.DM.Fog.fill(f, 0); const all = grab(); let nzAll = 0; for (let i = 3; i < all.d.length; i += 4) if (all.d[i]) nzAll++;
    const w = A.sources().warm[0]; window.DM.Fog.paint(f, w.x, w.y, 3, true); window.DM.Fog.paint(f, w.x + 6, w.y + 1, 2, true);
    const part = grab(); let leak = 0, drawn = 0;
    for (let y = 0; y < part.H; y++) for (let x = 0; x < part.W; x++) if (part.d[(y * part.W + x) * 4 + 3]) { drawn++; if (f.cells[Math.floor(y / K) * f.w + Math.floor(x / K)] !== 1) leak++; }
    S.mirror = false; window.DM.Fog.fill(f, 0); const dm = grab(); let nzDm = 0; for (let i = 3; i < dm.d.length; i += 4) if (dm.d[i]) nzDm++;
    f.on = false; return { nzAll, drawn, leak, nzDm };
  });
  check(`player view (${night ? 'night' : 'day'}): fully fogged map draws nothing`, fog.nzAll === 0, JSON.stringify(fog));
  check(`player view (${night ? 'night' : 'day'}): effects only inside revealed cells (pixel-exact)`, fog.drawn > 500 && fog.leak === 0, JSON.stringify(fog));
  check(`DM view (${night ? 'night' : 'day'}): still animates under the translucent fog`, fog.nzDm > 5000, JSON.stringify(fog));
}
await p.evaluate(() => window.DM.Night.set(false));

// ---- sync to player view / TV (all three settings)
const tv = await ctx.newPage(); hook(tv, 'tv');
await open(p, '#t=town&s=medium&seed=ANIMTOWN&anim=2');
await tv.goto(HTTP + '?view=player'); await tv.waitForTimeout(1200);
await p.evaluate(() => window.__mf.publish ? window.__mf.publish(true) : 0);
await tv.waitForFunction(() => window.DM.Anim.stats.frames > 3, null, { timeout: 8000 }).catch(() => {});
check('player view animates (Strong) when the DM has Strong', await tv.evaluate(() => window.DM.Anim.mode === 2 && window.DM.Anim.running() && window.DM.Anim.stats.frames > 3));
check('player view has no anim button', !(await vis(tv, 'btnAnim')));
for (const [want, label] of [[0, 'Off'], [1, 'Subtle'], [2, 'Strong']]) {
  await p.click('#btnAnim'); await tv.waitForTimeout(900); // Strong → Off → Subtle → Strong
  check(`${label} syncs to the player view`, await tv.evaluate((w) => window.DM.Anim.mode === w && (w === 0 ? document.getElementById('cAnim').style.display === 'none' : document.getElementById('cAnim').style.display !== 'none'), want));
}
await tv.close();

// ---- Save PNG: a still frame of the animation is included
await load(p, 'town', 'ANIMTOWN'); await p.evaluate(() => window.DM.Night.set(true)); await p.waitForTimeout(200);
const exp = async (m) => p.evaluate((m) => {
  window.DM.Anim.set(m); const mf = window.__mf, i = mf.info, e = mf.ext.find((q) => q.name === 'anim');
  const c = document.createElement('canvas'); c.width = i.W; c.height = i.H; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, i.W, i.H); e.onExport(x, i);
  const d = x.getImageData(0, 0, i.W, i.H).data; let s = 0; for (let k = 0; k < d.length; k += 4) s += d[k] + d[k + 1] + d[k + 2]; return s; }, m);
const eOn = await exp(2), eOff = await exp(0); await exp(2);
check('Save PNG hook adds a still frame when on, nothing when Off', eOn > 0 && eOff === 0, eOn + ' / ' + eOff);
const dl = p.waitForEvent('download'); await p.click('#btnSave'); const dlf = await dl; const fp = '/tmp/anim-export.png'; await dlf.saveAs(fp);
check('Save PNG downloads a valid PNG', fs.statSync(fp).size > 20000 && fs.readFileSync(fp).subarray(1, 4).toString() === 'PNG');
await p.evaluate(() => window.DM.Night.set(false));

// ---- night forest: static fireflies are replaced by moving ones with trails
await load(p, 'forest', 'ANIMWOOD'); await p.evaluate(() => window.DM.Night.set(true)); await p.waitForTimeout(200);
const nh = () => p.evaluate(() => { const c = document.getElementById('cNight'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 2166136261; for (let i = 0; i < d.length; i += 11) h = Math.imul(h ^ d[i] ^ (d[i + 3] << 8), 16777619) >>> 0; return h; });
const nOn = await nh(); await p.evaluate(() => window.DM.Anim.set(0)); await p.waitForTimeout(150); const nOff = await nh(); await p.evaluate(() => window.DM.Anim.set(2));
check('night overlay drops its static fireflies while the animation drives them', nOn !== nOff);
await p.evaluate(() => window.DM.Night.set(false));

// ---- no blank frames across zoom, pan, governor step, night toggle, mode change
await p.setViewportSize({ width: 390, height: 844 }); await p.evaluate(() => window.dispatchEvent(new Event('resize')));
await load(p, 'town', 'ANIMTOWN'); await p.evaluate(() => { window.DM.Night.set(true); window.DM.Anim.set(2, { quiet: true }); window.__mf.fit(); });
await p.waitForTimeout(400);
const blanks = await p.evaluate(async () => {
  const A = window.DM.Anim, v = window.__mf.view, apply = () => { document.getElementById('stage').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`; };
  const snap = () => {
    const c = A.canvas, x = A.ctx; if (!c || !c.width || !x) return { nz: 0, frac: 0, w: 0, k: A.K, q: A.q };
    const d = x.getImageData(0, 0, c.width, c.height).data; let nz = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 8) nz++;
    return { nz, frac: nz / (c.width * c.height), w: c.width, k: A.K, q: A.q, night: !!window.DM.Night.on, mode: A.mode };
  };
  const readings = [];
  const act = (fn) => { fn(); A.update({ redraw: true }); readings.push(snap()); };
  await new Promise((res) => {
    let n = 0;
    const f = (t) => {
      readings.push(snap()); n++;
      if (n === 8) act(() => { v.s *= 2.2; apply(); });
      if (n === 16) act(() => { v.s *= 0.35; apply(); });
      if (n === 24) act(() => { A.q = 2; });
      if (n === 32) act(() => { v.x -= 70; v.y -= 30; apply(); });
      if (n === 40) act(() => window.DM.Night.set(false));
      if (n === 50) act(() => window.DM.Night.set(true));
      if (n === 58) act(() => A.set(1, { quiet: true }));
      if (n === 66) act(() => A.set(2, { quiet: true }));
      if (n < 80) requestAnimationFrame(f); else res();
    };
    requestAnimationFrame(f);
  });
  const drops = [];
  for (let i = 1; i < readings.length; i++) {
    const a = readings[i - 1], b = readings[i];
    if (a.frac > 0.008 && b.frac < 0.0004) drops.push({ i, from: a, to: b });
  }
  return { n: readings.length, drops: drops.length, sample: drops.slice(0, 3), minFrac: Math.min(...readings.map((r) => r.frac)), maxFrac: Math.max(...readings.map((r) => r.frac)) };
});
check('no blank animation frames across zoom/pan/governor/night/mode changes', blanks.drops === 0 && blanks.minFrac > 0, JSON.stringify(blanks));

// ---- visibility: mean frame-to-frame pixel change of the composited map (what you actually see), 0.1 s apart.
// BASE_V1 = the same measurement on the old v1 animation (commit 7781f0f, "not really noticeable"); Strong must beat it by a wide margin.
const BASE_V1 = { 'town day phone': 0.012, 'town night TV': 0.095, 'forest night TV': 0.107, 'cave TV': 0.019, 'forest day phone': 0.017 };
const diffs = {};
const measure = (m) => p.evaluate(async (m) => {
  const A = window.DM.Anim, mf = window.__mf, i = mf.info, v = mf.view, layers = ['cMain', 'cDecor', 'cShops', 'cNight', 'cAnim'].map((id) => document.getElementById(id));
  const run0 = A.running; A.running = () => false; A.set(m, { quiet: true });
  const W = Math.round(i.W * v.s), H = Math.round(i.H * v.s), cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d');
  const comp = (t) => { A.region = null; A.draw(t); x.clearRect(0, 0, W, H); for (const l of layers) if (l && l.style.display !== 'none' && l.width) x.drawImage(l, 0, 0, W, H); return x.getImageData(0, 0, W, H).data; };
  let sum = 0, n = 0; for (const t0 of [2, 5.3, 8.9, 13.1, 17.7, 21.4]) { const a = comp(t0), c2 = comp(t0 + 0.1); let s = 0; for (let k = 0; k < a.length; k += 4) s += (Math.abs(a[k] - c2[k]) + Math.abs(a[k + 1] - c2[k + 1]) + Math.abs(a[k + 2] - c2[k + 2])) / 3; sum += s / (a.length / 4); n++; }
  A.running = run0; return sum / n; }, m);
const scenes = [['town day phone', 'town', 'REAL78', false, [390, 844]], ['town night TV', 'town', 'REAL78', true, [1920, 1080]], ['forest night TV', 'forest', 'FOREST1', true, [1920, 1080]], ['forest day phone', 'forest', 'FOREST1', false, [390, 844]], ['cave TV', 'cave', 'ANIMCAVE', false, [1920, 1080]]];
for (const [name, t, seed, night, vpz] of scenes) {
  await p.setViewportSize({ width: vpz[0], height: vpz[1] }); await p.evaluate(() => window.dispatchEvent(new Event('resize')));
  await load(p, t, seed); await p.evaluate((n) => { window.DM.Night.set(n); window.__mf.fit(); }, night); await p.waitForTimeout(300);
  const off = await measure(0), subtle = await measure(1), strong = await measure(2);
  diffs[name] = { off: +off.toFixed(3), subtle: +subtle.toFixed(3), strong: +strong.toFixed(3), v1: BASE_V1[name] };
  check(`visibility ${name}: Off still, Subtle visible, Strong strongest`, off === 0 && subtle > off && strong > subtle * 1.3, JSON.stringify(diffs[name]));
  check(`visibility ${name}: Strong changes ≥ 6x more pixels than the old v1`, strong >= BASE_V1[name] * 6 && strong >= 0.1, `strong ${strong.toFixed(3)} vs v1 ${BASE_V1[name]} (${(strong / BASE_V1[name]).toFixed(0)}x)`);
  await p.evaluate(() => window.DM.Anim.set(2, { quiet: true })); await p.evaluate(() => window.DM.Night.set(false));
}
await p.setViewportSize({ width: 390, height: 844 }); await p.evaluate(() => window.dispatchEvent(new Event('resize')));
fs.writeFileSync('/tmp/anim-diffs.json', JSON.stringify(diffs, null, 1));

// ---- frame cost: large maps at night, whole map in view; normal CPU and 4x throttle (phone-like)
const perf = {};
const cdp = await ctx.newCDPSession(p);
for (const [rate, label] of [[1, 'cpu x1'], [4, 'cpu x4']]) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  for (const [t, size, seed] of [['town', 'large', 'ANIMBIG'], ['forest', 'large', 'ANIMBIGWOOD'], ['cave', 'large', 'ANIMBIGCAVE']]) {
    await load(p, t, seed, size); await p.evaluate(() => { window.DM.Night.set(true); window.__mf.fit(); }); await p.waitForTimeout(rate > 1 ? 4500 : 600); // lets the governor settle
    const r = await p.evaluate(() => new Promise((res) => {
      const A = window.DM.Anim, s0 = { ...A.stats }, t0 = performance.now(); let n = 0;
      const f = () => { n++; if (performance.now() - t0 < 4000) requestAnimationFrame(f); else { const s1 = A.stats, dt = (performance.now() - t0) / 1000; res({ draws: s1.frames - s0.frames, ms: s1.ms - s0.ms, drawFps: (s1.frames - s0.frames) / dt, pageFps: n / dt, q: A.q, fpsCap: A.fps(), items: s1.items }); } };
      requestAnimationFrame(f); }));
    const avg = r.ms / Math.max(1, r.draws);
    perf[`${t} large ${label}`] = { avgDrawMs: +avg.toFixed(2), drawFps: +r.drawFps.toFixed(1), pageRaf: +r.pageFps.toFixed(1), quality: r.q, fpsCap: r.fpsCap, items: r.items };
    check(`frame cost ${t} large, ${label}`, avg < (rate === 1 ? 6 : 20) && r.fpsCap >= 20 && r.drawFps >= (rate === 1 ? 25 : 8), JSON.stringify(perf[`${t} large ${label}`]));
    await p.evaluate(() => window.DM.Night.set(false));
  }
}
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
fs.writeFileSync('/tmp/anim-perf.json', JSON.stringify(perf, null, 1));

check('no console errors', errs.length === 0, errs.slice(0, 4).join(' | '));
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
