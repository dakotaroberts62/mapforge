// Shop realism tests: node tools/test-realism.mjs  (browser via http://localhost:8765 or $URL)
// Checks: every shop-prop kind has a painter, painters never throw (all rotations), same seed => identical pixels,
// sprite cache hits, render timing (cold/warm, large town, 4x CPU throttle), night glows + token layer order, classic style.
import { chromium } from 'playwright-core';
let fails = 0;
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errs = [];
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
const p = await ctx.newPage();
p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(HTTP);
await p.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
const load = (size, seed, painted = true) => p.evaluate(([size, seed, painted]) => { window.DM.paintedOff = !painted; return new Promise((r) => window.__mf.loadMap('town', size, seed, { done: r })); }, [size, seed, painted]);
const hash = () => p.evaluate(() => { const c = document.getElementById('cShops'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 2166136261; for (let i = 0; i < d.length; i += 7) h = Math.imul(h ^ d[i], 16777619) >>> 0; return h; });

check('shops-art module loaded', await p.evaluate(() => !!(window.DM.ShopsArt && DM.ShopsArt.sprite && DM.ShopsArt.floor && DM.ShopsArt.decals)));

// every painter kind used by shop specs has art, and draws at every rotation without throwing
const kinds = await p.evaluate(() => { const o = []; for (const sd of ['KA', 'KB', 'KC', 'KD', 'KE', 'KF', 'KG', 'KH']) { const m = DM.generate('town', 'large', sd); for (const q of m.shopProps || []) if (q.k) o.push(q.k); } return [...new Set(o)].sort(); });
check('prop kinds found', kinds.length >= 18, kinds.length + ' kinds');
const miss = await p.evaluate((ks) => ks.filter((k) => !DM.ShopsArt.has(k)), kinds);
check('every prop kind has a realistic painter', miss.length === 0, miss.join(','));
const thrown = await p.evaluate((ks) => { const bad = []; const cv = document.createElement('canvas'); cv.width = cv.height = 800; const c = cv.getContext('2d');
  for (const k of ks) for (let r = 0; r < 4; r++) for (const [w, h] of [[1, 1], [2, 1], [1, 2], [2, 2], [3, 1]]) for (let v = 0; v < 3; v++) { try { DM.ShopsArt.drawProp(c, { k, w, h, r, fw: r % 2 ? h : w, fh: r % 2 ? w : h, x: 1, y: 1, s: v * 977 + 5, shop: 'x' }, 64, { wall: 'N', floor: '#8a6a45' }); } catch (e) { bad.push(k + ':' + e.message); } }
  return bad; }, kinds);
check('painters never throw (all rotations/sizes)', thrown.length === 0, thrown.slice(0, 3).join(' | '));

// determinism: same seed => identical overlay pixels; different seed => different
await load('medium', 'REAL1'); await hash(); // warm-up: the first getImageData flips Chrome's canvas to software raster (AA differs by a few px)
await load('medium', 'REAL1'); const h1 = await hash();
await load('medium', 'REAL2'); const h2 = await hash();
await p.evaluate(() => DM.ShopsArt.clear()); await load('medium', 'REAL1'); const h3 = await hash();
check('same seed => identical shop pixels (even with cold cache)', h1 === h3 && h1 !== 0, h1 + ' vs ' + h3);
check('different seed => different shop pixels', h1 !== h2);

// sprite cache: warm redraw builds nothing new and hits the cache
const cache = await p.evaluate(() => { const s = DM.ShopsArt.stats; const b0 = s.built; DM.Shops.redraw(); return { built: s.built - b0, hits: s.hits, props: DM.__mf ? 0 : window.__mf.map.shopProps.length }; });
check('warm redraw builds no new sprites', cache.built === 0, JSON.stringify(cache));
check('sprite cache reused', cache.hits > 10, 'hits=' + cache.hits);

// render timing (budgets are generous; real numbers are ~10x lower on a desktop)
const cdp = await ctx.newCDPSession(p);
for (const [rate, coldMax, warmMax] of [[1, 800, 250], [4, 2500, 800]]) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  for (const size of ['medium', 'large']) {
    await p.evaluate(() => DM.ShopsArt.clear()); await load(size, 'TIMING1');
    const cold = await p.evaluate(() => DM.Shops.state.lastMs), n = await p.evaluate(() => window.__mf.map.shopProps.length);
    await p.evaluate(() => DM.Shops.redraw()); const warm = await p.evaluate(() => DM.Shops.state.lastMs);
    check(`render ${size} town, cpu x${rate}`, cold < coldMax && warm < warmMax, `cold ${cold.toFixed(0)}ms warm ${warm.toFixed(0)}ms (${n} props)`);
  }
}
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

// the floor/wood is textured (not flat colour): sample a shop's floor area for variance
await load('medium', 'REAL1');
const varz = await p.evaluate(() => { const m = window.__mf.map, s = m.shops.find((q) => q.bi >= 0), cp = window.__mf.info.cp, c = document.getElementById('cShops'), g = c.getContext('2d');
  const [x, y] = s.cells[0]; const d = g.getImageData(x * cp, y * cp, cp, cp).data; let n = 0, mean = 0, a = []; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 20) { a.push(d[i] + d[i + 1] + d[i + 2]); }
  mean = a.reduce((u, v) => u + v, 0) / a.length; return { n: a.length, sd: Math.sqrt(a.reduce((u, v) => u + (v - mean) ** 2, 0) / a.length) }; });
check('shop floors carry texture (pixel variance)', varz.n > 100 && varz.sd > 4, JSON.stringify(varz));

// night glows still work, tokens stay above the shop overlay, classic style also draws the new art
await p.evaluate(() => DM.Night.set(true)); await p.waitForTimeout(300);
const night = await p.evaluate(() => ({ lights: DM.Shops.lights(window.__mf.map).length, order: ['cShops', 'cNight', 'tokLayer'].map((id) => [...document.getElementById('stage').children].indexOf(document.getElementById(id))) }));
check('night: shop lights still produced', night.lights >= 3, 'lights=' + night.lights);
check('layer order cShops < cNight < tokLayer (tokens readable)', night.order[0] < night.order[1] && night.order[1] < night.order[2], night.order.join('<'));
await p.evaluate(() => DM.Night.set(false));
await load('medium', 'REAL1', false); const hc = await hash();
check('classic style renders shops (art present)', hc !== 0 && await p.evaluate(() => DM.ShopsArt.stats.built + DM.ShopsArt.stats.hits > 0));

check('no console errors', errs.length === 0, errs.slice(0, 4).join(' | '));
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
