// Decorations screenshots -> ../screenshots-decor/  (needs `node tools/serve.mjs 8765` running)
import { chromium } from 'playwright-core';
import fs from 'fs';
const OUT = '/workspace/dnd-map-app/screenshots-decor';
fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
const errs = [];
const hook = (pg, tag) => { pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); pg.on('pageerror', (e) => errs.push(tag + ' PAGEERR ' + e.message)); };
hook(p, 'dm');
const readyOn = (pg) => pg.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
const ready = () => readyOn(p);
const load = async (pg, t, s, seed) => { await pg.evaluate(([t, s, seed]) => __mf.loadMap(t, s, seed), [t, s, seed]); await readyOn(pg); await pg.waitForTimeout(250); };
// centre the view on cell (cx,cy) at k × fit scale
const zoomTo = (pg, cx, cy, k) => pg.evaluate(([cx, cy, k]) => {
  const v = __mf.view, c = __mf.info.cp, r = document.getElementById('viewport').getBoundingClientRect();
  v.s = v.fitS * k; v.x = r.width / 2 - cx * c * v.s; v.y = r.height / 2 - cy * c * v.s; v.user = true;
  document.getElementById('stage').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`;
}, [cx, cy, k]);
// the busiest spot on the map (most props in a window) – a good place to look at
const busiest = (pg, win) => pg.evaluate((win) => {
  const it = DM.DecorUI.state.items, m = __mf.map; let best = [m.w / 2, m.h / 2], bn = -1;
  for (let y = 0; y < m.h; y += 2) for (let x = 0; x < m.w; x += 2) {
    const n = it.filter((i) => Math.abs(i.x - x) < win && Math.abs(i.y - y) < win * 0.8).reduce((a, i) => a + (i.kind === 'torch' ? 0.5 : 1), 0);
    if (n > bn) { bn = n; best = [x, y]; }
  }
  return best;
}, win);
const party = (cx, cy) => [
  { name: 'Thorin', kind: 'pc', color: '#2f6fd0', size: 'medium', cls: 'Dwarf Fighter', icon: 'shield' },
  { name: 'Elara', kind: 'pc', color: '#7b4bc4', size: 'medium', cls: 'Elf Wizard', label: 'El' },
  { name: 'Goblin', kind: 'monster', color: '#b03a2e', size: 'small', icon: 'sword' },
  { name: 'Ogre', kind: 'monster', color: '#c0702a', size: 'large', label: 'Og' },
];
const addParty = (pg, cx, cy) => pg.evaluate(([spec, cx, cy]) => {
  // place near (cx,cy): temporarily centre the view there so addToken's placement uses it
  for (const s of spec) __mf.addToken(s); __mf.commit();
}, [party(), cx, cy]);

await p.goto(URL + '#t=dungeon&s=medium&seed=ABC123'); await ready();
await p.evaluate(() => localStorage.clear());

// ---- 1. auto-scatter per theme (phone portrait, zoomed in, a few tokens on top)
const SEEDS = { dungeon: 'ABC123', cave: 'MOSSY7', forest: 'GREEN5', town: 'MARKET' };
for (const t of ['dungeon', 'cave', 'forest', 'town']) {
  await load(p, t, 'medium', SEEDS[t]);
  const [cx, cy] = await busiest(p, 6);
  await zoomTo(p, cx, cy, 2.6);
  await addParty(p, cx, cy);
  await zoomTo(p, cx, cy, 2.6); await p.waitForTimeout(200);
  await p.screenshot({ path: `${OUT}/phone-${t}-autoscatter.png` });
}

// ---- 2. palette open, place + rotate a prop (dungeon)
await load(p, 'dungeon', 'medium', 'ABC123');
await p.click('#btnDecor'); await p.waitForTimeout(300);
const room = await p.evaluate(() => { const r = __mf.map.rooms.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0]; return { x: r.x, y: r.y, w: r.w, h: r.h, cx: r.x + r.w / 2, cy: r.y + r.h / 2 }; });
await zoomTo(p, room.cx, room.cy + 1.2, 3.2); await p.waitForTimeout(150);
const cellPt = (x, y) => p.evaluate(([x, y]) => { const v = __mf.view, c = __mf.info.cp, r = document.getElementById('viewport').getBoundingClientRect(); return [r.left + v.x + (x + 0.5) * c * v.s, r.top + v.y + (y + 0.5) * c * v.s]; }, [x, y]);
const freeCell = (kind, room) => p.evaluate(([kind, room]) => { const its = DM.DecorUI.state.items; for (let y = room.y + 1; y < room.y + room.h - 1; y++) for (let x = room.x + 1; x < room.x + room.w - 1; x++) if (!DM.Decor.itemAt(its, x, y) && DM.Decor.canPlace(__mf.map, its, { kind, x, y, rot: 0 })) return [x, y]; return null; }, [kind, room]);
await p.click('.dt-item[data-tool="statue"]');
const sc = await freeCell('statue', room); const [sx, sy] = await cellPt(sc[0], sc[1]);
await p.mouse.click(sx, sy); await p.waitForTimeout(200);
await p.evaluate(() => { document.getElementById('dtStrip').scrollLeft = 0; });
await p.waitForTimeout(150);
await p.screenshot({ path: `${OUT}/phone-portrait-palette-open.png` });
// pick a free interior cell for a cart
const spot = await p.evaluate((room) => { for (let y = room.y + 1; y < room.y + room.h - 1; y++) for (let x = room.x + 1; x < room.x + room.w - 2; x++) { if (DM.Decor.canPlace(__mf.map, DM.DecorUI.state.items, { kind: 'cart', x, y, rot: 0 }) && DM.Decor.canPlace(__mf.map, DM.DecorUI.state.items, { kind: 'cart', x, y, rot: 1 })) return [x, y]; } return null; }, room);
await p.click('.dt-item[data-tool="cart"]');
const [px, py] = await cellPt(spot[0], spot[1]);
await p.mouse.click(px, py); await p.waitForTimeout(200);
await p.screenshot({ path: `${OUT}/phone-portrait-palette-placed.png` });
await p.click('#dtRot'); await p.waitForTimeout(200);
await p.screenshot({ path: `${OUT}/phone-portrait-palette-rotated.png` });
await p.evaluate(() => { document.getElementById('dtStrip').scrollLeft = 0; });

// ---- 3. landscape phone with palette
await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(400);
await zoomTo(p, room.cx, room.cy, 2.6); await p.waitForTimeout(150);
await p.screenshot({ path: `${OUT}/phone-landscape-palette.png` });
await p.click('#dtDone');
await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300);

// ---- 4. TV 1920x1080 mirror (fullscreen player view) for each theme + DM desktop view
const full = await ctx.newPage(); hook(full, 'tv');
await full.setViewportSize({ width: 1920, height: 1080 });
await full.goto(URL + '#t=dungeon&s=medium&seed=ABC123'); await readyOn(full);
for (const t of ['dungeon', 'town']) {
  await load(full, t, 'medium', 'TV' + SEEDS[t]);
  await full.evaluate((spec) => { for (const s of spec) __mf.addToken(s); __mf.commit(); }, party());
  await full.evaluate(() => __mf.enterMirror()); await full.waitForTimeout(600);
  await full.screenshot({ path: `${OUT}/tv-1920x1080-mirror-${t}.png` });
  await full.evaluate(() => __mf.exitMirror()); await full.waitForTimeout(300);
}
// zoomed TV: what players see when the DM zooms on an encounter
await load(full, 'dungeon', 'medium', SEEDS.dungeon);
await full.evaluate(() => __mf.enterMirror()); await full.waitForTimeout(600);
const [tx, ty] = await busiest(full, 6);
await zoomTo(full, tx, ty, 2.4); await full.waitForTimeout(250);
await full.screenshot({ path: `${OUT}/tv-1920x1080-mirror-dungeon-zoomed.png` });
await full.evaluate(() => __mf.exitMirror());
await load(full, 'forest', 'medium', SEEDS.forest);
await full.evaluate(() => DM.DecorUI.startEdit()); await full.waitForTimeout(300);
await full.screenshot({ path: `${OUT}/desktop-1920x1080-dm-forest-palette.png` });

// ---- prop catalog sheet (every prop at all 4 rotations on dungeon / grass / wood floors)
await full.setViewportSize({ width: 1500, height: 820 });
await full.evaluate(() => {
  const kinds = DM.Decor.ALL, cp = 72, cols = kinds.length, c = document.createElement('canvas');
  const floors = [['#d8c9a3', 'dungeon'], ['#5f8f3e', 'grass'], ['#9b6b3d', 'wood']];
  c.width = 20 + 4 * 3 * (cp * 2.2) ; c.height = 40 + kinds.length * cp * 0 + 10;
  const per = 7, rows = Math.ceil(kinds.length / per), cellW = cp * 2.6, cellH = cp * 2.9;
  c.width = per * cellW + 20; c.height = rows * cellH + 20;
  const x = c.getContext('2d'); x.fillStyle = '#14100c'; x.fillRect(0, 0, c.width, c.height);
  kinds.forEach((k, i) => {
    const X = 10 + (i % per) * cellW, Y = 10 + Math.floor(i / per) * cellH, f = floors[i % 3];
    x.fillStyle = f[0]; x.fillRect(X + 6, Y + 6, cellW - 12, cellH - 40);
    x.strokeStyle = 'rgba(0,0,0,.2)'; for (let gx = X + 6; gx < X + cellW - 6; gx += cp / 2) { x.beginPath(); x.moveTo(gx, Y + 6); x.lineTo(gx, Y + cellH - 34); x.stroke(); }
    x.save(); x.translate(X + (cellW - DM.Decor.KINDS[k].w * cp) / 2, Y + 14); DM.Decor.drawItem(x, cp, { kind: k, x: 0, y: 0, rot: 0, s: 7 }); x.restore();
    x.fillStyle = '#eadfc8'; x.font = '600 20px system-ui'; x.textAlign = 'center'; x.fillText(DM.Decor.KINDS[k].name, X + cellW / 2, Y + cellH - 10);
  });
  document.body.innerHTML = ''; document.body.style.cssText = 'margin:0;background:#14100c;position:static;overflow:auto';
  c.style.display = 'block'; document.body.appendChild(c); window.__sheet = [c.width, c.height];
});
const [sw, sh] = await full.evaluate(() => window.__sheet);
await full.setViewportSize({ width: sw, height: sh });
await full.screenshot({ path: `${OUT}/prop-catalog.png` });

console.log('errors:', errs);
await b.close();
