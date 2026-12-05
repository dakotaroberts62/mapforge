// Cave look screenshots -> ../screenshots-cave/<tag>/  usage: node tools/shots-cave.mjs after | CAVEOLD=1 node tools/shots-cave.mjs before  (needs `node tools/serve.mjs 8765`)
import { chromium } from 'playwright-core';
import fs from 'fs';
const TAG = process.argv[2] || 'after';
const OUT = `/workspace/dnd-map-app/screenshots-cave/${TAG}`;
fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errs = [];
const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const pg = await ctx.newPage();
pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); pg.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
const ready = () => pg.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 60000 });
await pg.goto(URL + '#t=cave&s=medium&seed=WARMUP'); await ready();
await pg.evaluate(() => localStorage.clear()); await pg.reload(); await ready();
if (process.env.CAVEOLD) await pg.evaluate(() => { DM.caveStone = false; DM.paintedClearCache(); }); // render caves with the pre-v1-16 flagstone painter on the SAME current maps
const party = [
  { name: 'Thorin', kind: 'pc', color: '#2f6fd0', size: 'medium', cls: 'Dwarf Fighter', icon: 'shield' },
  { name: 'Elara', kind: 'pc', color: '#7b4bc4', size: 'medium', cls: 'Elf Wizard', label: 'El' },
  { name: 'Goblin', kind: 'monster', color: '#b03a2e', size: 'small', icon: 'sword' },
  { name: 'Ogre', kind: 'monster', color: '#c0702a', size: 'large', label: 'Og' },
];
const jobs = [['cave', 'CAVE1'], ['cave', 'CAVE2'], ['cave', 'CAVE3'], ['dungeon', 'CAVECTRL']];
for (const [t, seed] of jobs) {
  await pg.evaluate(([t, seed]) => __mf.loadMap(t, 'medium', seed), [t, seed]); await ready(); await pg.waitForTimeout(300);
  // park the party on walkable cells near the start
  await pg.evaluate((spec) => {
    const m = __mf.map; let sp = m.startPos; if (!sp) { outer: for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (DM.walkable(m, x, y)) { sp = { x, y }; break outer; } } const cells = [];
    for (let r = 0; r < 12 && cells.length < 8; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; const x = sp.x + dx, y = sp.y + dy;
      if (DM.walkable(m, x, y)) cells.push([x, y]);
    }
        spec.forEach((s, i) => { const c = cells[i * 2] || cells[i]; const tk = __mf.addToken(Object.assign({ x: c[0], y: c[1] }, s)); if (i === 1) window.__sp = { x: tk.x, y: tk.y }; });
    __mf.commit();
  }, party);
  await pg.evaluate(() => __mf.enterMirror()); await pg.waitForTimeout(700);
  await pg.screenshot({ path: `${OUT}/tv-${t}-${seed}.png` });
  // close-up at ~49 TV px per cell around the party (still in mirror mode so the UI is hidden)
  await pg.evaluate(() => {
    const v = __mf.view, c = __mf.info.cp, r = document.getElementById('viewport').getBoundingClientRect(), tk = __mf.state ? null : null;
    const sp = window.__sp; v.s = 49 / c; v.x = r.width / 2 - (sp.x + 0.5) * c * v.s; v.y = r.height / 2 - (sp.y + 0.5) * c * v.s; v.user = true;
    document.getElementById('stage').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`;
  });
  await pg.waitForTimeout(400);
  if (process.env.DBG) console.log(await pg.evaluate(() => JSON.stringify({ sp: window.__sp, v: __mf.view, tr: document.getElementById('stage').style.transform, toks: __mf.S.tokens.map((t) => [t.x, t.y]) })));
  await pg.screenshot({ path: `${OUT}/zoom49-${t}-${seed}.png` });
  await pg.evaluate(() => __mf.exitMirror()); await pg.waitForTimeout(200);
}
console.log('errors:', errs);
await b.close();
