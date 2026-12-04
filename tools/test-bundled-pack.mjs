// Bundled monster pack: monster tokens use art/monsters/*.webp by name, no key, works offline after SW cache.
import { chromium } from 'playwright-core';
const URL = process.env.URL || 'http://localhost:8799/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errs = [], fal = [];
p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.route(/fal\.run|api\.fal\.ai|fal\.media/, (r) => { fal.push(r.request().url()); r.abort(); });
const ok = []; const check = (n, c) => { ok.push(!!c); console.log(c ? 'PASS' : 'FAIL', n); };
const ready = () => p.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
await p.goto(URL + '#t=dungeon&s=medium&seed=PACK1'); await ready();
await p.evaluate(() => localStorage.clear()); await p.reload(); await ready();
const n = await p.evaluate(async () => (await DM.PortraitCache.loadBundled()).byName.size);
check('manifest lists 30 bundled monsters', n === 30);
for (const name of ['Goblin', 'Owlbear', 'Troll']) {
  await p.click('#btnAddMon'); await p.fill('#moName', name); await p.click('#sheetOk');
}
await p.click('#btnAddPc'); await p.fill('#pcName', 'Mira'); await p.click('#sheetOk');
await p.waitForTimeout(1500);
const res = await p.evaluate(() => {
  const lum = (t) => {
    const el = document.querySelector(`#tokLayer .tok[data-id="${t.id}"] canvas`);
    const d = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    let s = 0, c = 0;
    for (let i = 0; i < d.length; i += 4) { s += (d[i] + d[i + 1] + d[i + 2]) / 3; c++; }
    return s / c;
  };
  return __mf.S.tokens.map((t) => ({ name: t.name, kind: t.kind, art: t.art || null, lum: lum(t), bundled: !!DM.PortraitCache.bundledFor(t.name) }));
});
console.log(res);
check('goblin/owlbear/troll resolve to bundled art', res.filter((r) => r.kind === 'monster').every((r) => r.bundled));
check('no fal.ai requests made', fal.length === 0);
await p.screenshot({ path: '/workspace/dnd-map-app/screenshots-portraits/bundled-monsters.png' });

// pixel comparison: draw token with bundled vs. force icon by temporarily hiding pack
const cmp = await p.evaluate(async () => {
  const t = __mf.S.tokens.find((x) => x.name === 'Goblin');
  const draw = () => { const c = document.createElement('canvas'); c.width = c.height = 128; DM.drawToken(c.getContext('2d'), t, 0, 0, 128, {}); return c.getContext('2d').getImageData(0, 0, 128, 128).data; };
  const a = draw();
  const saved = t.name; t.name = 'Unlisted Beast';
  const b = draw(); t.name = saved;
  let diff = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 30) diff++;
  return diff;
});
check('bundled goblin portrait differs from icon fallback (' + cmp + ' px)', cmp > 500);

// offline after service worker installed
await p.evaluate(() => navigator.serviceWorker.ready);
await p.waitForTimeout(1500);
const cached = await p.evaluate(async () => { const ks = await caches.keys(); let n = 0; for (const k of ks) { const c = await caches.open(k); n += (await c.keys()).filter((r) => r.url.includes('art/monsters/')).length; } return { ks, n }; });
check('service worker cached bundled pack (' + cached.n + ' entries, ' + cached.ks.join(',') + ')', cached.n >= 31);
await ctx.setOffline(true);
await p.reload().catch(() => {});
await p.waitForTimeout(2500);
const off = await p.evaluate(async () => {
  const b = await DM.PortraitCache.loadBundled();
  const t = (__mf && __mf.S.tokens.find((x) => x.name === 'Owlbear'));
  if (!t) return { n: b.byName.size, drawn: false };
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  DM.drawToken(x, t, 0, 0, 128, {});
  await new Promise((r) => setTimeout(r, 800));
  DM.drawToken(x, t, 0, 0, 128, {});
  const d = x.getImageData(64, 50, 1, 1).data; return { n: b.byName.size, px: [d[0], d[1], d[2]] };
});
console.log('offline', off);
check('offline: bundled manifest available from SW cache', off.n === 30);
await ctx.setOffline(false);
check('no console errors', errs.length === 0); if (errs.length) console.log(errs);
await b.close();
console.log(`\n${ok.filter(Boolean).length}/${ok.length} passed`);
process.exit(ok.every(Boolean) ? 0 : 1);
