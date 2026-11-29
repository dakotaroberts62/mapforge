import { chromium } from 'playwright-core';
import fs from 'fs';
const OUT = '/workspace/dnd-map-app/screenshots-v1';
fs.mkdirSync(OUT, { recursive: true });
const URL = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
const errs = [];
const hook = (pg, tag) => { pg.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); }); pg.on('pageerror', (e) => errs.push(tag + ' PAGEERR ' + e.message)); };
hook(p, 'dm');
const ok = [];
const check = (name, cond) => { ok.push([name, !!cond]); console.log(cond ? 'PASS' : 'FAIL', name); };
const ready = () => p.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
const load = async (t, s = 'medium', seed = 'ABC123') => { await p.evaluate(([t, s, seed]) => __mf.loadMap(t, s, seed), [t, s, seed]); await ready(); await p.waitForTimeout(250); };
await p.goto(URL + '#t=dungeon&s=medium&seed=ABC123'); await ready();
await p.evaluate(() => localStorage.clear());
await load('dungeon');

// ---- token UI flow (dungeon)
await p.click('#btnAddPc'); await p.waitForSelector('#sheet:not([hidden])');
await p.fill('#pcName', 'Thorin'); await p.fill('#pcClass', 'Dwarf Fighter');
await p.screenshot({ path: `${OUT}/phone-token-sheet-character.png` });
await p.click('#sheetOk');
await p.click('#btnAddPc'); await p.fill('#pcName', 'Elara'); await p.fill('#pcClass', 'Elf Wizard');
await p.click('#swatches button:nth-child(3)');
await p.click('#faces button:nth-child(3)');   // icon face
await p.click('#sheetOk');
await p.click('#btnAddMon'); await p.waitForSelector('#sheet:not([hidden])');
await p.selectOption('#moCount', '3');
await p.screenshot({ path: `${OUT}/phone-token-sheet-monster.png` });
await p.click('#sheetOk');
await p.click('#btnAddMon'); await p.fill('#moSearch', 'ogre'); await p.click('#moList button >> nth=0');
await p.click('#sheetOk');
await p.click('#btnAddMon'); await p.fill('#moName', 'Cave Goblin Boss'); await p.selectOption('#tkSize', 'huge'); await p.check('#moHidden'); await p.click('#sheetOk');
const toks = await p.evaluate(() => __mf.S.tokens.map((t) => ({ n: t.name, k: t.kind, s: t.size, seq: t.seq, x: t.x, y: t.y, h: t.hidden })));
console.log(JSON.stringify(toks));
check('6 tokens created', toks.length === 7);
check('goblins numbered 1..3', toks.filter((t) => t.n === 'Goblin').map((t) => t.seq).join() === '1,2,3');
const labels = await p.$$eval('.tok .tlabel', (e) => e.map((x) => x.textContent));
check('duplicate labels numbered', labels.includes('Goblin 1') && labels.includes('Goblin 3') && labels.includes('Ogre'));
check('tokens placed on walkable cells', await p.evaluate(() => __mf.S.tokens.every((t) => { const c = Math.max(1, Math.ceil(window.DM.sizeCells(t.size))); for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) if (!DM.walkable(__mf.map, t.x + x, t.y + y)) return false; return true; })));

// zoom on tokens for a nice phone view: pinch via CDP
const cdp = await ctx.newCDPSession(p);
const s0 = await p.evaluate(() => __mf.view.s);
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
const box = await p.$eval('#viewport', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
const t0 = await p.evaluate(() => { const t = __mf.S.tokens[0], c = __mf.info.cp, v = __mf.view; const r = document.getElementById('viewport').getBoundingClientRect(); return [r.left + v.x + (t.x + .5) * c * v.s, r.top + v.y + (t.y + .5) * c * v.s]; });
await touch('touchStart', [[t0[0] - 30, t0[1]], [t0[0] + 30, t0[1]]]);
for (let i = 1; i <= 12; i++) await touch('touchMove', [[t0[0] - 30 - i * 9, t0[1]], [t0[0] + 30 + i * 9, t0[1]]]);
await touch('touchEnd', []);
await p.waitForTimeout(200);
const s1 = await p.evaluate(() => __mf.view.s);
check('pinch zoom works', s1 > s0 * 1.5);

// ---- drag token with touch and check snapping
const before = await p.evaluate(() => { const t = __mf.S.tokens[0]; return { x: t.x, y: t.y }; });
const tp = await p.evaluate(() => { const t = __mf.S.tokens[0], c = __mf.info.cp, v = __mf.view; const r = document.getElementById('viewport').getBoundingClientRect(); return [r.left + v.x + (t.x + .5) * c * v.s, r.top + v.y + (t.y + .5) * c * v.s, c * v.s]; });
await touch('touchStart', [[tp[0], tp[1]]]);
for (let i = 1; i <= 8; i++) await touch('touchMove', [[tp[0] + i * tp[2] * 0.37, tp[1] + i * tp[2] * 0.11]]);
await touch('touchEnd', []);
await p.waitForTimeout(150);
const after = await p.evaluate(() => { const t = __mf.S.tokens[0]; return { x: t.x, y: t.y }; });
console.log('drag', before, after);
check('token dragged', after.x !== before.x || after.y !== before.y);
check('token snapped to grid', Number.isInteger(after.x) && Number.isInteger(after.y));
const persisted = await p.evaluate(() => { const db = JSON.parse(localStorage.getItem('mapforge.v1')); const k = Object.keys(db.maps)[0]; return db.maps[k].tokens[0]; });
check('token position saved with map', persisted.x === after.x && persisted.y === after.y);
// recenter for screenshot
await p.evaluate(() => { const v = __mf.view, c = __mf.info.cp; const vp = document.getElementById('viewport').getBoundingClientRect(); const ts = __mf.S.tokens.filter((t) => !t.hidden); const cx = ts.reduce((a, t) => a + t.x, 0) / ts.length, cy = ts.reduce((a, t) => a + t.y, 0) / ts.length; v.s = Math.max(v.fitS * 2.6, v.s); v.x = vp.width / 2 - (cx + .5) * c * v.s; v.y = vp.height / 2 - (cy + .5) * c * v.s; document.getElementById('stage').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`; });
await p.waitForTimeout(200);
await p.click('.tok >> nth=2', { force: true }).catch(() => {});
await p.screenshot({ path: `${OUT}/phone-dungeon.png` });
await p.evaluate(() => { __mf.S.sel = null; });

// persistence: reload map restores tokens
await load('cave'); check('new map starts without tokens', (await p.evaluate(() => __mf.S.tokens.length)) === 0);
await load('dungeon'); check('tokens restored for saved seed', (await p.evaluate(() => __mf.S.tokens.length)) === 7);

// ---- other map types with tokens
const spec = (name, kind, color, size, extra = {}) => ({ name, kind, color, size, ...extra });
for (const t of ['cave', 'forest', 'town']) {
  await load(t);
  await p.evaluate((spec) => { for (const s of spec) __mf.addToken(s); __mf.commit(); }, [
    spec('Thorin', 'pc', '#2f6fd0', 'medium', { cls: 'Dwarf Fighter', icon: 'shield' }), spec('Elara', 'pc', '#7b4bc4', 'medium', { cls: 'Elf Wizard', label: 'El' }),
    spec('Goblin', 'monster', '#b03a2e', 'small', { icon: 'sword' }), spec('Goblin', 'monster', '#b03a2e', 'small', { icon: 'sword' }), spec('Ogre', 'monster', '#c0702a', 'large', { label: 'Og' }),
  ]);
  await p.evaluate(() => { const v = __mf.view, c = __mf.info.cp; const vp = document.getElementById('viewport').getBoundingClientRect(); const ts = __mf.S.tokens; const cx = ts.reduce((a, t) => a + t.x, 0) / ts.length, cy = ts.reduce((a, t) => a + t.y, 0) / ts.length; v.s = v.fitS * 2.2; v.x = vp.width / 2 - (cx + .5) * c * v.s; v.y = vp.height / 2 - (cy + .5) * c * v.s; document.getElementById('stage').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`; });
  await p.waitForTimeout(250);
  await p.screenshot({ path: `${OUT}/phone-${t}.png` });
}

// ---- fog of war (DM view) + remove token
await load('dungeon');
await p.evaluate(() => __mf.fit());
await p.evaluate(() => { __mf.fogEnable(true); });
await p.waitForTimeout(300);
await p.screenshot({ path: `${OUT}/phone-fog-dm-view.png` });
// remove a token via the token bar
await p.evaluate(() => { __mf.S.sel = __mf.S.tokens.find((t) => t.name === 'Goblin' && t.seq === 2).id; __mf.commit(); });
await p.click('#tbRemove'); await p.waitForTimeout(100);
const gobs = await p.evaluate(() => __mf.S.tokens.filter((t) => t.name === 'Goblin').map((t) => t.seq));
check('remove token works, remaining keep numbers', gobs.join() === '1,3');

// ---- landscape mirror/TV mode on the phone (player view), peek
await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(300);
await p.evaluate(() => __mf.enterMirror()); await p.waitForTimeout(500);
check('mirror hides panel', await p.evaluate(() => getComputedStyle(document.getElementById('panel')).display === 'none'));
const hiddenTokVisible = async () => p.evaluate(() => [...document.querySelectorAll('.tok.hid')].some((e) => getComputedStyle(e).display !== 'none'));
check('player view hides hidden tokens', !(await hiddenTokVisible()));
check('player view fog is opaque', await p.evaluate(() => getComputedStyle(document.getElementById('cFog')).opacity === '1'));
await p.screenshot({ path: `${OUT}/phone-landscape-mirror-player-view.png` });
// peek: hold bottom edge
await touch('touchStart', [[422, 380]]); await p.waitForTimeout(250);
check('peek shows hidden tokens + translucent fog', (await hiddenTokVisible()) && (await p.evaluate(() => getComputedStyle(document.getElementById('cFog')).opacity < 1)));
await p.screenshot({ path: `${OUT}/phone-landscape-mirror-peek-dm-view.png` });
await touch('touchEnd', []); await p.waitForTimeout(250);
check('peek hides again on release', !(await hiddenTokVisible()));
// tap shows controls
await p.mouse.click(300, 150); await p.waitForTimeout(250);
check('tap shows control bar', await p.evaluate(() => !document.getElementById('tvbar').hidden));
await p.evaluate(() => __mf.exitMirror());

// ---- TV 1920x1080: second screen via sync (player window) + full-screen mirror
const tv = await ctx.newPage(); hook(tv, 'tv');
await tv.setViewportSize({ width: 1920, height: 1080 });
await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300);
await tv.goto(URL + '?view=player'); await tv.waitForTimeout(800);
await p.evaluate(() => { __mf.fit(); });
await p.evaluate(() => { __mf.S.fog.on = true; }); 
// reveal a patch around the PCs so TV shows something, then publish
await p.evaluate(() => { for (const t of __mf.S.tokens) if (t.kind === 'pc') { t.x = t.x; } __mf.commit(); });
await p.evaluate(() => { const f = __mf.S.fog; const m = __mf.map; for (const r of m.rooms.slice(0, 4)) for (let y = r.y - 1; y < r.y + r.h + 1; y++) for (let x = r.x - 1; x < r.x + r.w + 1; x++) f.cells[y * f.w + x] = 1; });
await p.evaluate(() => { document.getElementById('btnGrid').click(); document.getElementById('btnGrid').click(); }); // triggers publish
await tv.waitForFunction(() => !document.body.classList.contains('no-state') && !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
await tv.waitForTimeout(600);
const tvState = await tv.evaluate(() => ({ seed: __mf.S.seed, type: __mf.S.type, toks: __mf.S.tokens.length, fog: __mf.S.fog.on }));
console.log('tv state', tvState);
check('player window synced (map, tokens, fog)', tvState.seed === 'ABC123' && tvState.type === 'dungeon' && tvState.toks >= 6 && tvState.fog);
check('player window shows no DM UI', await tv.evaluate(() => getComputedStyle(document.getElementById('panel')).display === 'none' && getComputedStyle(document.getElementById('topbar')).display === 'none'));
check('TV hides hidden-token', await tv.evaluate(() => ![...document.querySelectorAll('.tok.hid')].some((e) => getComputedStyle(e).display !== 'none')));
await tv.screenshot({ path: `${OUT}/tv-1920x1080-player-view-second-screen.png` });
// drag on phone moves token on TV
await p.evaluate(() => { const t = __mf.S.tokens.find((t) => t.kind === 'pc'); t.x += 1; __mf.commit(); });
await tv.waitForTimeout(400);
const mv = await p.evaluate(() => { const t = __mf.S.tokens.find((t) => t.kind === 'pc'); return [t.id, t.x]; });
check('token move syncs to TV', await tv.evaluate((mv) => __mf.S.tokens.find((t) => t.id === mv[0]).x === mv[1], mv));
// follow view
await p.evaluate(() => { document.getElementById('chkFollow').click(); });
await p.evaluate(() => { const v = __mf.view; const vp = document.getElementById('viewport').getBoundingClientRect(); const c = __mf.info.cp; v.s = v.fitS * 2.5; v.x = -(__mf.map.rooms[0].cx) * c * v.s + vp.width / 2; v.y = -(__mf.map.rooms[0].cy) * c * v.s + vp.height / 2; document.getElementById('stage').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`; document.getElementById('btnFit').click; });
await p.evaluate(() => document.getElementById('chkFollow').dispatchEvent(new Event('change')));
await tv.waitForTimeout(500);
const tvScale = await tv.evaluate(() => ({ s: __mf.view.s, f: __mf.view.fitS }));
console.log('tv zoom', tvScale);

// ---- DM-only 1920x1080 mirror mode screenshot (single device)
const full = await ctx.newPage(); hook(full, 'full');
await full.setViewportSize({ width: 1920, height: 1080 });
await full.goto(URL + '#t=forest&s=large&seed=TVNIGHT'); await full.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
await full.evaluate(() => { for (const s of [
  { name: 'Thorin', kind: 'pc', color: '#2f6fd0', size: 'medium', cls: 'Dwarf Fighter', icon: 'shield' }, { name: 'Elara', kind: 'pc', color: '#7b4bc4', size: 'medium', cls: 'Elf Wizard', label: 'El' },
  { name: 'Brann', kind: 'pc', color: '#3e9b4f', size: 'medium', cls: 'Halfling Rogue' }, { name: 'Goblin', kind: 'monster', color: '#b03a2e', size: 'small', icon: 'sword' }, { name: 'Goblin', kind: 'monster', color: '#b03a2e', size: 'small', icon: 'sword' }, { name: 'Goblin', kind: 'monster', color: '#b03a2e', size: 'small', icon: 'sword' },
  { name: 'Troll', kind: 'monster', color: '#c0702a', size: 'large', label: 'Tr' }, { name: 'Young Dragon', kind: 'monster', color: '#b02a2a', size: 'huge', icon: 'flame' }]) __mf.addToken(s); __mf.commit(); });
await full.evaluate(() => __mf.enterMirror()); await full.waitForTimeout(600);
await full.screenshot({ path: `${OUT}/tv-1920x1080-mirror-mode-forest.png` });
await full.evaluate(() => __mf.exitMirror());
await full.evaluate(() => __mf.loadMap('town', 'large', 'TVNIGHT')); await full.waitForFunction(() => !document.getElementById('loading').classList.contains('on'));
await full.screenshot({ path: `${OUT}/desktop-1920x1080-dm-view-town.png` });

console.log('\nerrors:', errs);
const fails = ok.filter((x) => !x[1]);
console.log(fails.length ? 'FAILED: ' + fails.map((x) => x[0]).join('; ') : 'ALL CHECKS PASSED (' + ok.length + ')');
await b.close();
