// Bookshelf screenshots -> ../screenshots-decor/v2/bookshelf/<tag>-*.png   usage: node tools/shots-bookshelf.mjs <tag>  (needs a server on 8765)
import { chromium } from 'playwright-core';
import fs from 'fs';
const TAG = process.argv[2] || 'after', OUT = '/workspace/dnd-map-app/screenshots-decor/v2/bookshelf';
fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errs = [];
const pg = await (await b.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })).newPage();
pg.on('pageerror', (e) => errs.push(e.message));
const ready = () => pg.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 60000 });
await pg.goto(URL + '#t=dungeon&s=large&seed=SHELF1'); await ready();
await pg.evaluate(() => localStorage.clear()); await pg.reload(); await ready();
await pg.evaluate(() => { DM.paintedCache = false; __mf.loadMap('dungeon', 'large', 'SHELF1'); }); await ready(); await pg.waitForTimeout(400);
// add bookshelves along north walls of the first rooms
const where = await pg.evaluate(() => {
  const D = DM.Decor, m = __mf.map, U = DM.DecorUI.state, out = [];
  for (const r of m.rooms) { for (let x = r.x; x < r.x + r.w - 1 && out.length < 6; x++) { const res = D.place(m, U.items, 'bookshelf', x, r.y, 0, 3); if (res.ok) { out.push([x, r.y]); break; } } }
  DM.DecorUI.redraw(); return { out, tv: 0 };
});
await pg.evaluate(() => __mf.enterMirror()); await pg.waitForTimeout(800);
await pg.screenshot({ path: `${OUT}/${TAG}-tv-1920x1080-dungeon-large.png` });
const tvcp = await pg.evaluate(() => __mf.info.cp * __mf.view.s);
// crop around the first shelf at TV size (true pixels) and a 3x nearest-neighbour blow-up for inspection
const crop = await pg.evaluate(([x, y]) => { const v = __mf.view, cp = __mf.info.cp, st = document.getElementById('stage').getBoundingClientRect(); return [st.left + x * cp * v.s, st.top + y * cp * v.s]; }, where.out[0]);
const cw = Math.round(tvcp * 6), ch = Math.round(tvcp * 3.5);
await pg.screenshot({ path: `${OUT}/${TAG}-tv-crop.png`, clip: { x: Math.max(0, crop[0] - tvcp * 2), y: Math.max(0, crop[1] - tvcp), width: cw, height: ch } });
// strip: bookshelf at 72/49/33/20 px on a lit and a dark real dungeon floor crop
const url = await pg.evaluate(() => {
  const D = DM.Decor, m = __mf.map, cp0 = __mf.info.cp, src = document.getElementById('cMain'), r = m.rooms.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0];
  const sizes = [72, 49, 33, 20], out = document.createElement('canvas'); out.width = 900; out.height = 300; const x = out.getContext('2d');
  x.fillStyle = '#16110c'; x.fillRect(0, 0, 900, 300); x.font = '12px sans-serif'; x.fillStyle = '#cbb'; 
  const rooms = [r, m.rooms.slice().sort((a, b) => a.w * a.h - b.w * b.h)[0]];
  rooms.forEach((rm, row) => { let X = 10; for (const cp of sizes) { const W = cp * 3, H = cp * 2;
    x.drawImage(src, rm.x * cp0, rm.y * cp0, 3 * cp0, 2 * cp0, X, 10 + row * 150, W, H);
    x.save(); x.translate(X + cp / 2, 10 + row * 150 + cp * 0.25); D.drawItem(x, cp, { kind: 'bookshelf', x: 0, y: 0, rot: 0, s: 3 }); x.restore();
    x.fillStyle = '#cbb'; x.fillText(cp + 'px', X, 10 + row * 150 + H + 14); X += W + 12; } });
  return out.toDataURL();
});
fs.writeFileSync(`${OUT}/${TAG}-strip.png`, Buffer.from(url.split(',')[1], 'base64'));
console.log(JSON.stringify({ where: where.out, tvcp, errs }));
await b.close();
