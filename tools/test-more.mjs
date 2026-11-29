import { chromium } from 'playwright-core';
import crypto from 'crypto';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, acceptDownloads: true });
const p = await ctx.newPage(); const errs = [];
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
const ready = () => p.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
const res = [];
const check = (n, c) => { res.push(c); console.log(c ? 'PASS' : 'FAIL', n); };
const hash = () => p.evaluate(() => { const c = document.getElementById('cMain'); return c.toDataURL().length + ':' + c.toDataURL().slice(-200); });
// single file via file://
await p.goto('file:///workspace/dnd-map-app/dnd-maps.html'); await ready();
check('single file loads from file://', (await p.evaluate(() => __mf.map && __mf.info.W > 0)));
// all combos
for (const t of ['dungeon', 'cave', 'forest', 'town']) for (const s of ['small', 'medium', 'large']) {
  await p.evaluate(([t, s]) => __mf.loadMap(t, s, 'Z' + t + s), [t, s]); await ready();
}
check('12 type/size combos render w/o errors', errs.length === 0);
// seed reproducibility via UI
await p.fill('#seed', 'dragon42'); await p.click('#btnLoad'); await ready();
const h1 = await hash(); const seedShown = await p.inputValue('#seed');
await p.click('#btnNew'); await ready(); const h2 = await hash(); const seed2 = await p.inputValue('#seed');
await p.fill('#seed', 'DRAGON42'); await p.press('#seed', 'Enter'); await ready(); const h3 = await hash();
check('seed shown uppercase', seedShown === 'DRAGON42');
check('new map changes seed + image', h1 !== h2 && seed2 !== 'DRAGON42');
check('same seed reproduces identical map', h1 === h3);
// size / type buttons change
await p.click('#segType button[data-type="cave"]'); await ready(); await p.click('#segSize button[data-size="small"]'); await ready();
check('type+size buttons', await p.evaluate(() => __mf.map.type === 'cave' && __mf.map.size === 'small' && __mf.map.w === 32));
// grid toggle
await p.click('#btnGrid'); check('grid toggles off', await p.evaluate(() => getComputedStyle(document.getElementById('cGrid')).display === 'none'));
await p.click('#btnGrid');
// PNG export
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btnSave')]);
const path = await dl.path(); const fs = await import('fs'); const sz = fs.statSync(path).size;
check('PNG export downloads (' + sz + ' bytes, ' + dl.suggestedFilename() + ')', sz > 20000 && dl.suggestedFilename().endsWith('.png'));
// PWA + offline over http
await p.goto('http://localhost:8765/'); await ready();
await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(800);
check('manifest linked + parsed', await p.evaluate(async () => { const r = await fetch(document.querySelector('link[rel=manifest]').href); const j = await r.json(); return j.icons.length >= 3 && j.display === 'standalone'; }));
await ctx.setOffline(true); await p.reload(); await ready();
check('works offline via service worker', await p.evaluate(() => !!__mf.map));
await ctx.setOffline(false);
// Presentation API presence (feature detect only)
console.log('PresentationRequest in this browser:', await p.evaluate(() => typeof PresentationRequest !== 'undefined'), '| castStatus:', await p.textContent('#castStatus'));
console.log('errors', errs);
console.log(res.every(Boolean) ? 'ALL PASSED' : 'SOME FAILED');
await b.close();
