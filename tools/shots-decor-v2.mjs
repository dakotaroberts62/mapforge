// Painted decor screenshots -> ../screenshots-decor/v2/<tag>/   usage: node tools/shots-decor-v2.mjs <tag>   (needs `node tools/serve.mjs 8765`)
import { chromium } from 'playwright-core';
import fs from 'fs';
const TAG = process.argv[2] || 'after';
const OUT = `/workspace/dnd-map-app/screenshots-decor/v2/${TAG}`;
fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errs = [];
const hook = (pg, tag) => { pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); pg.on('pageerror', (e) => errs.push(tag + ' PAGEERR ' + e.message)); };
const readyOn = (pg) => pg.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 60000 });
const load = async (pg, t, s, seed) => { await pg.evaluate(([t, s, seed]) => __mf.loadMap(t, s, seed), [t, s, seed]); await readyOn(pg); await pg.waitForTimeout(300); };
const zoomTo = (pg, cx, cy, k) => pg.evaluate(([cx, cy, k]) => {
  const v = __mf.view, c = __mf.info.cp, r = document.getElementById('viewport').getBoundingClientRect();
  v.s = v.fitS * k; v.x = r.width / 2 - cx * c * v.s; v.y = r.height / 2 - cy * c * v.s; v.user = true;
  document.getElementById('stage').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`;
}, [cx, cy, k]);
const busiest = (pg, win) => pg.evaluate((win) => {
  const it = DM.DecorUI.state.items, m = __mf.map; let best = [m.w / 2, m.h / 2], bn = -1;
  for (let y = 0; y < m.h; y += 1) for (let x = 0; x < m.w; x += 1) {
    const n = it.filter((i) => Math.abs(i.x - x) < win && Math.abs(i.y - y) < win * 0.6).reduce((a, i) => a + (i.kind === 'torch' ? 0.5 : 1), 0);
    if (n > bn) { bn = n; best = [x, y]; }
  }
  return best;
}, win);
const party = [
  { name: 'Thorin', kind: 'pc', color: '#2f6fd0', size: 'medium', cls: 'Dwarf Fighter', icon: 'shield' },
  { name: 'Elara', kind: 'pc', color: '#7b4bc4', size: 'medium', cls: 'Elf Wizard', label: 'El' },
  { name: 'Goblin', kind: 'monster', color: '#b03a2e', size: 'small', icon: 'sword' },
  { name: 'Ogre', kind: 'monster', color: '#c0702a', size: 'large', label: 'Og' },
];

// ---------------- TV 1920x1080 (true TV pixels), mirror mode
const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const tv = await ctx.newPage(); hook(tv, 'tv');
await tv.goto(URL + '#t=dungeon&s=medium&seed=DECORV2'); await readyOn(tv);
await tv.evaluate(() => localStorage.clear()); await tv.reload(); await readyOn(tv);
for (const [t, seed] of [['dungeon', 'DECORV2'], ['town', 'DECORV2']]) {
  await load(tv, t, 'medium', seed);
  const [cx, cy] = await busiest(tv, 7);
  await tv.evaluate(([cx, cy]) => { const v = __mf.view, c = __mf.info.cp, r = document.getElementById('viewport').getBoundingClientRect(); v.x = r.width / 2 - cx * c * v.s; v.y = r.height / 2 - cy * c * v.s; }, [cx, cy]);
  await tv.evaluate((spec) => { for (const s of spec) __mf.addToken(s); __mf.commit(); }, party);
  await tv.evaluate(() => __mf.enterMirror()); await tv.waitForTimeout(700);
  await tv.screenshot({ path: `${OUT}/tv-1920x1080-${t}.png` });
  // zoomed to ~49 TV px per cell around the busiest spot
  const k = await tv.evaluate(() => 49 / (__mf.info.cp * __mf.view.fitS));
  await zoomTo(tv, cx, cy, k); await tv.waitForTimeout(300);
  await tv.screenshot({ path: `${OUT}/tv-1920x1080-${t}-49px.png` });
  await tv.evaluate(() => __mf.exitMirror()); await tv.waitForTimeout(300);
}

// ---------------- prop catalog on real painted floors, plus TV sizes 49 / 33 / 20 px per cell
await tv.setViewportSize({ width: 1600, height: 900 });
const sheet = await tv.evaluate(async () => {
  const D = DM.Decor, kinds = D.ALL;
  const grab = (type, seed, pick) => new Promise((res) => {
    __mf.loadMap(type, 'medium', seed, { done: () => {
      const m = __mf.map, c = document.getElementById('cMain'), cp = __mf.info.cp, [x, y] = pick(m);
      const t = document.createElement('canvas'); t.width = t.height = cp * 4; t.getContext('2d').drawImage(c, x * cp, y * cp, cp * 4, cp * 4, 0, 0, cp * 4, cp * 4);
      res({ c: t, cp });
    } });
  });
  const roomPick = (m) => { const r = m.rooms.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0]; return [r.x, r.y]; };
  const bldPick = (m) => { const bl = m.buildings.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0]; return [bl.x + 1, bl.y + 1]; };
  const grassPick = (m) => { for (let y = 2; y < m.h - 6; y++) for (let x = 2; x < m.w - 6; x++) { let ok = true; for (let yy = 0; yy < 4 && ok; yy++) for (let xx = 0; xx < 4; xx++) if (DM.tileAt(m, x + xx, y + yy) !== DM.T.GRASS) { ok = false; break; } if (ok) return [x, y]; } return [0, 0]; };
  const bgs = { dungeon: await grab('dungeon', 'CAT1', roomPick), wood: await grab('town', 'CAT1', bldPick), grass: await grab('forest', 'CAT1', grassPick) };
  const bgOf = { table: 'wood', chair: 'wood', bed: 'wood', bookshelf: 'wood', rug: 'wood', tree: 'grass', rock: 'grass', bush: 'grass', tent: 'grass', cart: 'grass', well: 'grass' };
  const BIG = 72, cellW = 3.2 * BIG + 20, per = 5, rows = Math.ceil(kinds.length / per), miniH = 3 * 49 + 8, cellH = 2.6 * BIG + miniH + 46;
  const c = document.createElement('canvas'); c.width = per * cellW + 20; c.height = rows * cellH + 20;
  const x = c.getContext('2d'); x.fillStyle = '#14100c'; x.fillRect(0, 0, c.width, c.height);
  kinds.forEach((k, i) => {
    const X = 10 + (i % per) * cellW, Y = 10 + Math.floor(i / per) * cellH, bg = bgs[bgOf[k] || 'dungeon'];
    const f = D.footprint(k, 0);
    // big preview at 72 px / cell on the matching painted floor
    const bw = cellW - 12, bh = 2.6 * BIG;
    x.save(); x.beginPath(); x.rect(X + 6, Y + 6, bw, bh); x.clip();
    for (let yy = 0; yy < bh; yy += bg.c.height * BIG / bg.cp) for (let xx = 0; xx < bw; xx += bg.c.width * BIG / bg.cp) x.drawImage(bg.c, X + 6 + xx, Y + 6 + yy, bg.c.width * BIG / bg.cp, bg.c.height * BIG / bg.cp);
    x.translate(X + 6 + (bw - f.w * BIG) / 2, Y + 6 + (bh - f.h * BIG) / 2);
    D.drawItem(x, BIG, { kind: k, x: 0, y: 0, rot: 0, s: 7 });
    x.restore();
    // TV sizes
    let mx = X + 6; const my = Y + 12 + bh;
    for (const px of [49, 33, 20]) {
      const w = Math.max(f.w, 1) * px + px * 0.6, h = 3 * 49;
      x.save(); x.beginPath(); x.rect(mx, my, w, h); x.clip();
      x.drawImage(bg.c, 0, 0, bg.c.width, bg.c.height, mx, my, bg.c.width * px / bg.cp, bg.c.height * px / bg.cp);
      x.drawImage(bg.c, 0, 0, bg.c.width, bg.c.height, mx, my + bg.c.height * px / bg.cp, bg.c.width * px / bg.cp, bg.c.height * px / bg.cp);
      x.translate(mx + px * 0.3, my + (h - f.h * px) / 2);
      D.drawItem(x, px, { kind: k, x: 0, y: 0, rot: 0, s: 7 });
      x.restore();
      x.fillStyle = '#a8997d'; x.font = '12px system-ui'; x.textAlign = 'left'; x.fillText(px + 'px', mx + 2, my + h - 3);
      mx += w + 8;
    }
    x.fillStyle = '#eadfc8'; x.font = '600 20px system-ui'; x.textAlign = 'left'; x.fillText(D.KINDS[k].name, X + 8, Y + cellH - 12);
  });
  document.body.innerHTML = ''; document.body.style.cssText = 'margin:0;background:#14100c;position:static;overflow:auto';
  c.style.display = 'block'; document.body.appendChild(c);
  return [c.width, c.height];
});
await tv.setViewportSize({ width: sheet[0], height: sheet[1] });
await tv.screenshot({ path: `${OUT}/prop-catalog.png` });

// ---------------- palette thumbnails close-up + phone landscape with the palette open
const ph = await b.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const p = await ph.newPage(); hook(p, 'phone');
await p.goto(URL + '#t=dungeon&s=medium&seed=DECORV2'); await readyOn(p);
await load(p, 'dungeon', 'medium', 'DECORV2');
await p.evaluate(() => DM.DecorUI.startEdit()); await p.waitForTimeout(300);
const [cx, cy] = await busiest(p, 5);
await zoomTo(p, cx, cy, 2.8); await p.waitForTimeout(300);
await p.screenshot({ path: `${OUT}/phone-landscape-palette-dungeon.png` });
await load(p, 'town', 'medium', 'DECORV2'); await p.waitForTimeout(200);
const [tx, ty] = await busiest(p, 5);
await zoomTo(p, tx, ty, 2.8); await p.waitForTimeout(300);
await p.evaluate(() => { const s = document.getElementById('dtStrip'); s.scrollLeft = 260; });
await p.waitForTimeout(150);
await p.screenshot({ path: `${OUT}/phone-landscape-palette-town.png` });

console.log('errors:', errs);
await b.close();
