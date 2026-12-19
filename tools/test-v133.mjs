// v1-33 tests: LOS fog of war, monsters hidden in fog, player zoom & pan, triggered traps
// Run: node tools/test-v133.mjs  (http://localhost:8765 by default; URL env overrides)
import { chromium } from 'playwright-core';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|mqtt|net::/i.test(m.text())) errs.push(tag + ': ' + m.text()); }); };

const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const dm = await ctx.newPage(); hook(dm, 'dm');
const tv = await ctx.newPage(); hook(tv, 'tv');
await tv.setViewportSize({ width: 1280, height: 720 });

const ready = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 60000 });
const load = (t, seed, size = 'medium') => dm.evaluate(([t, seed, size]) => new Promise((r) => window.__mf.loadMap(t, size, seed, { done: r })), [t, seed, size]).then(() => dm.waitForTimeout(450));
const until = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch (e) { /* ignore */ } await new Promise((r) => setTimeout(r, 150)); } return false; };

await dm.goto(HTTP); await ready(dm);
await tv.goto(HTTP + '?view=player'); await tv.waitForFunction(() => window.__mf, null, { timeout: 60000 });

// =========================================================================
// 1. LINE-OF-SIGHT FOG OF WAR
// =========================================================================
await load('dungeon', 'LOS133');
await until(async () => tv.evaluate(() => __mf.map && __mf.map.seed === 'LOS133' && !document.body.classList.contains('no-state')));

// Find a solid vertical or horizontal wall segment (3 consecutive rock cells) separating floor on side A from floor on side B
const wallSpot = await dm.evaluate(() => {
  const m = __mf.map, T = DM.T, at = (x, y) => m.tiles[y * m.w + x];
  for (let y = 3; y < m.h - 3; y++) for (let x = 3; x < m.w - 3; x++) {
    // Vertical wall at x separating floor at x-1 from floor at x+1, with walls above and below so no sneak-around
    if (at(x, y) === T.ROCK && at(x, y - 1) === T.ROCK && at(x, y + 1) === T.ROCK &&
        at(x - 1, y) === T.FLOOR && at(x + 1, y) === T.FLOOR &&
        at(x - 1, y - 1) === T.FLOOR && at(x + 1, y - 1) === T.FLOOR) {
      // also check no open floor within 2 cells that wraps around vertically
      let solid = true;
      for (let dy = -3; dy <= 3; dy++) if (y + dy >= 0 && y + dy < m.h && at(x, y + dy) !== T.ROCK) { solid = false; break; }
      if (solid) return { px: x - 1, py: y, wx: x, wy: y, bx: x + 1, by: y };
    }
  }
  // Fallback: create a clean test wall scenario in rock/floor using Rooms if seed didn't have a 7-tall wall
  const r = m.rooms[0];
  return { px: r.x + r.w - 1, py: r.y + 1, wx: r.x + r.w, wy: r.y + 1, bx: r.x + r.w + 1, by: r.y + 1, fallback: true };
});
// Ensure we have a guaranteed floor-wall-floor test setup even on fallback
const losRes = await dm.evaluate((ws) => {
  const m = __mf.map, T = DM.T;
  if (ws.fallback) {
    // carve an isolated room 1 wall east of room 0 via DM.Rooms so wx is a solid wall separating px and bx
    DM.Rooms.addOps([['f', [ws.bx, ws.by - 1, ws.bx, ws.by, ws.bx, ws.by + 1]]]);
  }
  __mf.S.tokens = [];
  __mf.S.autoReveal = true;
  __mf.S.fog.on = true;
  DM.Fog.fill(__mf.S.fog, 0);
  const pc = { id: 'pc1', kind: 'pc', name: 'Hero', size: 'medium', color: '#2f6fd0', x: ws.px, y: ws.py, hidden: false };
  __mf.S.tokens.push(pc);
  DM.Fog.paintLOS(__mf.S.fog, m, pc.x + 0.5, pc.y + 0.5, 6.5);
  const c = (x, y) => __mf.S.fog.cells[y * m.w + x];
  const res1 = { pcCell: c(ws.px, ws.py), wallFace: c(ws.wx, ws.wy), behindWall: c(ws.bx, ws.by) };
  // Now carve a doorway through (ws.wx, ws.wy) via DM.Rooms and re-run LOS
  DM.Rooms.addOps([['f', [ws.wx, ws.wy]]]);
  DM.Fog.fill(__mf.S.fog, 0);
  DM.Fog.paintLOS(__mf.S.fog, m, pc.x + 0.5, pc.y + 0.5, 6.5);
  const res2 = { doorway: c(ws.wx, ws.wy), behindAfterDoor: c(ws.bx, ws.by) };
  // Restore room edits
  DM.Rooms.setEdits([]);
  return { res1, res2 };
}, wallSpot);
check('LOS dungeon: PC cell and facing wall cell are revealed', losRes.res1.pcCell === 1 && losRes.res1.wallFace === 1, JSON.stringify(losRes.res1));
check('LOS dungeon: floor behind solid wall stays hidden in fog', losRes.res1.behindWall === 0, JSON.stringify(losRes.res1));
check('LOS dungeon: opening a doorway through the wall lets LOS reveal the far side', losRes.res2.doorway === 1 && losRes.res2.behindAfterDoor === 1, JSON.stringify(losRes.res2));

// Town LOS: building blocks sight from outside to far side of building
await load('town', 'LOSTOWN1');
const townLos = await dm.evaluate(() => {
  const m = __mf.map, T = DM.T, at = (x, y) => m.tiles[y * m.w + x];
  for (let y = 3; y < m.h - 4; y++) for (let x = 3; x < m.w - 8; x++) {
    if (at(x, y) !== T.WBLD && DM.walkable(m, x, y) && at(x + 1, y) === T.WBLD && at(x + 2, y) === T.WBLD) {
      // find far side of building along +x
      let fx = x + 3; while (fx < m.w - 2 && at(fx, y) === T.WBLD) fx++;
      if (fx - x <= 6 && at(fx, y) !== T.WBLD && DM.walkable(m, fx, y)) {
        const f = DM.Fog.create(m);
        DM.Fog.paintLOS(f, m, x + 0.5, y + 0.5, 6.5);
        return { ok: true, pc: f.cells[y * m.w + x], bldFace: f.cells[y * m.w + x + 1], farSide: f.cells[y * m.w + fx] };
      }
    }
  }
  return { ok: false };
});
check('LOS town: building blocks sight to the far side while revealing building face', townLos.ok && townLos.pc === 1 && townLos.bldFace === 1 && townLos.farSide === 0, JSON.stringify(townLos));

// =========================================================================
// 2. MONSTERS HIDDEN IN FOG OF WAR
// =========================================================================
await load('dungeon', 'MONFOG1');
await until(async () => tv.evaluate(() => __mf.map && __mf.map.seed === 'MONFOG1'));

const monSetup = await dm.evaluate(() => {
  const m = __mf.map, r0 = m.rooms[0], r1 = m.rooms[m.rooms.length - 1];
  __mf.S.tokens = [];
  __mf.S.autoReveal = true;
  __mf.S.fog.on = true;
  DM.Fog.fill(__mf.S.fog, 0);
  const pc = { id: 'pcA', kind: 'pc', name: 'Aelric', size: 'medium', color: '#2f6fd0', x: r0.cx, y: r0.cy, hidden: false };
  const mon = { id: 'monFog', kind: 'monster', name: 'Goblin', seq: 1, size: 'medium', color: '#b03a2e', x: r1.cx, y: r1.cy, hidden: false };
  const monBig = { id: 'monBig', kind: 'monster', name: 'Ogre', seq: 1, size: 'large', color: '#c0702a', x: r1.x, y: r1.y, hidden: false };
  const monManHid = { id: 'monMan', kind: 'monster', name: 'Orc', seq: 1, size: 'medium', color: '#b03a2e', x: r0.cx + 1, y: r0.cy, hidden: true };
  __mf.S.tokens.push(pc, mon, monBig, monManHid);
  // Reveal only around PC in room 0 (ensure room r1 is completely unrevealed)
  DM.Fog.paintLOS(__mf.S.fog, m, pc.x + 0.5, pc.y + 0.5, 5.5);
  for (let y = r1.y; y < r1.y + r1.h; y++) for (let x = r1.x; x < r1.x + r1.w; x++) __mf.S.fog.cells[y * m.w + x] = 0;
  DM.Fog.draw(document.getElementById('cFog'), __mf.S.fog);
  __mf.commit();
  return { r0, r1 };
});
await until(async () => tv.evaluate(() => __mf.S.tokens.length === 4 && __mf.S.fog.on));
await tv.waitForTimeout(200);

const vis = (pg, id) => pg.evaluate((id) => { const e = document.querySelector(`.tok[data-id="${id}"]`); return e ? getComputedStyle(e).display !== 'none' : false; }, id);
check('DM view still sees monster in unrevealed fog', await vis(dm, 'monFog'));
check('Player view hides monster in unrevealed fog (even with hidden=false)', !(await vis(tv, 'monFog')));
check('Player view hides Large monster when all 4 of its cells are in fog', !(await vis(tv, 'monBig')));
check('Player view shows PC in revealed room', await vis(tv, 'pcA'));
check('Player view keeps manually hidden monster hidden even in revealed room', !(await vis(tv, 'monMan')));

// Mirror mode on DM also hides fogged monsters, and peek shows them
await dm.evaluate(() => __mf.enterMirror()); await dm.waitForTimeout(300);
check('Mirror mode hides monster in fog when not peeking', !(await vis(dm, 'monFog')));
await dm.evaluate(() => __mf.exitMirror()); await dm.waitForTimeout(200);

// Reveal monster's cell + 1 cell of Large monster
await dm.evaluate(({ r1 }) => {
  const m = __mf.map;
  __mf.S.fog.cells[r1.cy * m.w + r1.cx] = 1;
  __mf.S.fog.cells[r1.y * m.w + r1.x] = 1; // just 1 of 4 cells for Large Ogre
  DM.Fog.draw(document.getElementById('cFog'), __mf.S.fog);
  __mf.commit();
}, monSetup);
await until(async () => (await vis(tv, 'monFog')) && (await vis(tv, 'monBig')));
check('Player view reveals monster as soon as its fog cell is revealed', await vis(tv, 'monFog'));
check('Player view reveals Large monster as soon as ANY of its cells is revealed', await vis(tv, 'monBig'));
check('Manually hidden monster still stays hidden on Player view', !(await vis(tv, 'monMan')));

// Re-hide monster's cell
await dm.evaluate(({ r1 }) => {
  const m = __mf.map;
  __mf.S.fog.cells[r1.cy * m.w + r1.cx] = 0;
  DM.Fog.draw(document.getElementById('cFog'), __mf.S.fog);
  __mf.commit();
}, monSetup);
await until(async () => !(await vis(tv, 'monFog')));
check('Player view hides monster again when fog covers it again', !(await vis(tv, 'monFog')));

// =========================================================================
// 3. PLAYER-VIEW ZOOM & PAN
// =========================================================================
const pvUI = await tv.evaluate(() => ({
  bar: !!document.getElementById('pvControls'),
  zin: !!document.getElementById('pvZoomIn'),
  zout: !!document.getElementById('pvZoomOut'),
  fit: !!document.getElementById('pvFit'),
  fs: !!document.getElementById('pvFs'),
  pill: !!document.getElementById('roomPill'),
}));
check('Player view has compact zoom/fit/fullscreen controls alongside Room pill', pvUI.bar && pvUI.zin && pvUI.zout && pvUI.fit && pvUI.fs && pvUI.pill, JSON.stringify(pvUI));

const v0 = await tv.evaluate(() => ({ s: __mf.view.s, x: __mf.view.x, y: __mf.view.y, user: __mf.view.user }));
await tv.click('#pvZoomIn'); await tv.waitForTimeout(150);
const vIn = await tv.evaluate(() => ({ s: __mf.view.s, x: __mf.view.x, y: __mf.view.y, user: __mf.view.user }));
check('Player + button zooms in and sets view.user', vIn.s > v0.s * 1.15 && vIn.user, `${v0.s.toFixed(3)} -> ${vIn.s.toFixed(3)}`);

await tv.click('#pvZoomOut'); await tv.waitForTimeout(150);
const vOut = await tv.evaluate(() => ({ s: __mf.view.s }));
check('Player - button zooms out', vOut.s < vIn.s * 0.9, `${vIn.s.toFixed(3)} -> ${vOut.s.toFixed(3)}`);

// Wheel zoom + drag pan on player view
await tv.mouse.move(640, 360);
await tv.mouse.wheel(0, -300); await tv.waitForTimeout(150);
const vWh = await tv.evaluate(() => ({ s: __mf.view.s, x: __mf.view.x, y: __mf.view.y }));
check('Player wheel zooms in smoothly', vWh.s > vOut.s * 1.1, `${vOut.s.toFixed(3)} -> ${vWh.s.toFixed(3)}`);

await tv.mouse.move(640, 360); await tv.mouse.down(); await tv.mouse.move(500, 300, { steps: 6 }); await tv.mouse.up(); await tv.waitForTimeout(150);
const vPan = await tv.evaluate(() => ({ s: __mf.view.s, x: __mf.view.x, y: __mf.view.y, user: __mf.view.user }));
check('Player drag pans the map', Math.abs(vPan.x - vWh.x) > 40 && vPan.user, `${vWh.x.toFixed(0)} -> ${vPan.x.toFixed(0)}`);

// Incoming DM update while follow is OFF must NOT snap back player's zoom/pan
await dm.evaluate(() => {
  __mf.S.follow = false;
  __mf.S.tokens[0].x += 1;
  __mf.commit();
});
await tv.waitForTimeout(500);
const vAfterUpdate = await tv.evaluate(() => ({ s: __mf.view.s, x: __mf.view.x, y: __mf.view.y, user: __mf.view.user }));
check('Player custom zoom & pan persist across incoming DM updates when Follow is off',
  Math.abs(vAfterUpdate.s - vPan.s) < 0.001 && Math.abs(vAfterUpdate.x - vPan.x) < 1 && Math.abs(vAfterUpdate.y - vPan.y) < 1,
  `before ${JSON.stringify(vPan)} after ${JSON.stringify(vAfterUpdate)}`);

// Fit button resets view
await tv.click('#pvFit'); await tv.waitForTimeout(150);
const vFit = await tv.evaluate(() => ({ s: __mf.view.s, user: __mf.view.user }));
check('Player Fit button resets zoom to fit', Math.abs(vFit.s - v0.s) < 0.01 && !vFit.user, `${vFit.s.toFixed(3)} vs ${v0.s.toFixed(3)}`);

// Keyboard zoom/pan/reset on player view
await tv.keyboard.press('+'); await tv.waitForTimeout(100);
const vKeyIn = await tv.evaluate(() => __mf.view.s);
await tv.keyboard.press('0'); await tv.waitForTimeout(100);
const vKey0 = await tv.evaluate(() => __mf.view.s);
check('Player keyboard + zooms in and 0 resets to fit', vKeyIn > vFit.s * 1.15 && Math.abs(vKey0 - vFit.s) < 0.01);

// Room pill still opens overlay cleanly
await tv.click('#roomPill'); await tv.waitForTimeout(200);
check('Room pill still opens code overlay', await tv.evaluate(() => !document.getElementById('roomOverlay').hidden));
await tv.click('#btnRoomOvClose'); await tv.waitForTimeout(150);

// =========================================================================
// 4. TRIGGERED TRAPS
// =========================================================================
const trapSpot = await dm.evaluate(() => {
  const m = __mf.map, r0 = m.rooms[0];
  DM.Fog.fill(__mf.S.fog, 1); DM.Fog.draw(document.getElementById('cFog'), __mf.S.fog);
  __mf.S.tokens = [
    { id: 'pcT', kind: 'pc', name: 'Rogue', size: 'medium', color: '#2f6fd0', x: r0.x, y: r0.y, hidden: false },
    { id: 'monT', kind: 'monster', name: 'Goblin', seq: 1, size: 'medium', color: '#b03a2e', x: r0.x + 1, y: r0.y, hidden: false },
  ];
  const tx = r0.cx, ty = r0.cy;
  const tr = DM.Traps.add('pit', tx, ty, 'DC 14 Dex · 2d6');
  __mf.commit();
  return { id: tr.id, tx, ty };
});
await until(async () => tv.evaluate((id) => !!document.querySelector(`.trap[data-id="${id}"]`), trapSpot.id));

const trapVis = (pg, id) => pg.evaluate((id) => { const e = document.querySelector(`.trap[data-id="${id}"]`); return e ? getComputedStyle(e).display !== 'none' : false; }, id);
check('Armed trap is visible on DM view', await trapVis(dm, trapSpot.id));
check('Armed trap is completely invisible on Player view', !(await trapVis(tv, trapSpot.id)));

// Monster steps onto the armed trap -> must NOT trigger it!
await dm.evaluate(({ tx, ty }) => {
  const mon = __mf.S.tokens.find((t) => t.id === 'monT');
  mon.x = tx; mon.y = ty; __mf.commit();
}, trapSpot);
await tv.waitForTimeout(400);
check('Monster stepping on armed trap does NOT trigger it',
  (await dm.evaluate((id) => DM.Traps.state.traps.find((t) => t.id === id).triggered, trapSpot.id)) === false && !(await trapVis(tv, trapSpot.id)));

// PC steps onto the armed trap -> MUST auto-trigger & reveal on both DM and Player views!
await dm.evaluate(({ tx, ty }) => {
  const pc = __mf.S.tokens.find((t) => t.id === 'pcT');
  pc.x = tx; pc.y = ty; __mf.commit();
}, trapSpot);
await until(async () => await trapVis(tv, trapSpot.id));
check('PC stepping on armed trap auto-triggers and reveals it on both DM and Player views',
  (await dm.evaluate((id) => DM.Traps.state.traps.find((t) => t.id === id).triggered, trapSpot.id)) === true &&
  (await trapVis(dm, trapSpot.id)) && (await trapVis(tv, trapSpot.id)));

// Re-arm hides it again on Player view
await dm.evaluate((id) => DM.Traps.rearm(id), trapSpot.id);
await until(async () => !(await trapVis(tv, trapSpot.id)));
check('DM Re-arm hides trap again on Player view', !(await trapVis(tv, trapSpot.id)));

// Manual trigger reveals it and persists across DM reload
await dm.evaluate((id) => DM.Traps.trigger(id), trapSpot.id);
await until(async () => await trapVis(tv, trapSpot.id));
await dm.reload(); await ready(dm);
check('Trap state (kind, note, triggered) persists across DM reload',
  await dm.evaluate((id) => { const t = DM.Traps.state.traps.find((x) => x.id === id); return !!t && t.kind === 'pit' && t.triggered === true && t.note === 'DC 14 Dex · 2d6'; }, trapSpot.id));

// Remove trap removes it on both views
await dm.evaluate((id) => DM.Traps.remove(id), trapSpot.id);
await until(async () => tv.evaluate(() => DM.Traps.state.traps.length === 0));
check('DM Remove removes trap from both DM and Player views', (await dm.evaluate(() => DM.Traps.state.traps.length)) === 0 && (await tv.evaluate(() => DM.Traps.state.traps.length)) === 0);

check('no page errors', errs.length === 0, errs.slice(0, 4).join(' | '));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
