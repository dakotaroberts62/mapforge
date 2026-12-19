// Trap regression tests (v1-34): node tools/test-traps.mjs  (URL env overrides http://localhost:8765/)
import { chromium } from 'playwright-core';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|mqtt|net::/i.test(m.text())) errs.push(tag + ': ' + m.text()); }); };
const until = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch (e) {} await new Promise((r) => setTimeout(r, 150)); } return false; };
const KINDS = ['pit', 'spike', 'bear', 'fire', 'dart', 'trip'];
const dmCtx = await b.newContext({ viewport: { width: 1100, height: 800 } });
const tvCtx = await b.newContext({ viewport: { width: 1280, height: 720 } }); // separate context: no BroadcastChannel, room-code sync only
const dm = await dmCtx.newPage(); hook(dm, 'dm');
const bc = await dmCtx.newPage(); hook(bc, 'bc');
const tv = await tvCtx.newPage(); hook(tv, 'tv');
const ready = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 60000 });
await dm.goto(HTTP); await ready(dm);
const load = (t, seed) => dm.evaluate(([t, seed]) => new Promise((r) => window.__mf.loadMap(t, 'medium', seed, { done: r })), [t, seed]).then(() => dm.waitForTimeout(500));
await load('dungeon', 'TRAP34');
await dm.evaluate(() => document.getElementById('btnRoomStart').click());
await until(() => dm.evaluate(() => DM.Sync.room.connected), 20000);
const code = await dm.evaluate(() => DM.Sync.room.code);
await tv.goto(HTTP + '?view=player&room=' + code); await tv.waitForFunction(() => window.__mf, null, { timeout: 60000 });
await bc.goto(HTTP + '?view=player'); await bc.waitForTimeout(1500);
await until(() => tv.evaluate(() => __mf.map && __mf.map.seed === 'TRAP34' && !document.body.classList.contains('no-state')), 40000);
check('room-code player joined', await tv.evaluate(() => DM.Sync.room.gotState));

const room = await dm.evaluate(() => { const m = __mf.map; for (const r of m.rooms) if (r.w >= 7 && r.h >= 4) return r; return m.rooms[0]; });
const trapState = (pg) => pg.evaluate(() => DM.Traps.state.traps.map((t) => [t.kind, t.x, t.y, !!t.triggered]));
const trapVisible = (pg, kind) => pg.evaluate((kind) => { const t = DM.Traps.state.traps.find((x) => x.kind === kind); if (!t) return 'missing'; const el = document.querySelector(`.trap[data-id="${t.id}"]`); if (!el) return 'noel'; if (getComputedStyle(el).display === 'none') return 'hidden'; const c = el.firstChild; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n > 50 ? 'shown' : 'blank'; }, kind);

// place all 6 kinds in a row, fog off
await dm.evaluate((r) => { __mf.S.tokens = []; __mf.S.fog.on = false; for (let i = 0; i < 6; i++) DM.Traps.add(['pit', 'spike', 'bear', 'fire', 'dart', 'trip'][i], r.x + i, r.y + 1, ''); __mf.fit(); __mf.commit(); }, room);
await until(async () => (await trapState(tv)).length === 6 && (await trapState(bc)).length === 6);
for (const pg of [tv, bc]) { const v = []; for (const k of KINDS) v.push(await trapVisible(pg, k)); check(`armed traps invisible on player (${pg === tv ? 'room code' : 'BroadcastChannel'})`, v.every((x) => x === 'hidden'), v.join(',')); }

// trigger each kind manually via DM, check visible with pixels on both player views
for (const k of KINDS) {
  await dm.evaluate((k) => { const t = DM.Traps.state.traps.find((x) => x.kind === k); DM.Traps.trigger(t.id); }, k);
  const okTv = await until(async () => (await trapVisible(tv, k)) === 'shown');
  const okBc = await until(async () => (await trapVisible(bc, k)) === 'shown');
  check(`manual DM trigger of ${k} shows on player views (room code + BroadcastChannel)`, okTv && okBc, `tv=${await trapVisible(tv, k)} bc=${await trapVisible(bc, k)}`);
}
// layer order: trap layer above token layer
check('trap layer sits above the token layer (and below fog)', await tv.evaluate(() => { const s = document.getElementById('stage'), ch = [...s.children]; return ch.indexOf(document.getElementById('trapLayer')) > ch.indexOf(document.getElementById('tokLayer')) && ch.indexOf(document.getElementById('trapLayer')) < ch.indexOf(document.getElementById('cFog')); }));

// re-arm + remove sync
await dm.evaluate(() => { const t = DM.Traps.state.traps.find((x) => x.kind === 'pit'); DM.Traps.rearm(t.id); });
check('re-arm hides the trap on player views again', await until(async () => (await trapVisible(tv, 'pit')) === 'hidden' && (await trapVisible(bc, 'pit')) === 'hidden'));
await dm.evaluate(() => { const t = DM.Traps.state.traps.find((x) => x.kind === 'trip'); DM.Traps.remove(t.id); });
check('remove syncs to player views', await until(async () => (await trapState(tv)).length === 5 && (await trapState(bc)).length === 5));

// PC landing on a trap triggers it, and it stays visible with the PC standing on it
await dm.evaluate((r) => { __mf.S.tokens = [{ id: 'pc1', kind: 'pc', name: 'Ae', size: 'medium', color: '#2f6fd0', x: r.x, y: r.y + 1, hidden: false }]; const t = DM.Traps.state.traps.find((x) => x.kind === 'pit'); __mf.S.tokens[0].x = t.x; __mf.S.tokens[0].y = t.y; __mf.commit(); }, room);
check('PC landing on armed trap triggers it', await until(async () => (await trapState(dm)).some((t) => t[0] === 'pit' && t[3])));
check('triggered trap visible on player view while the PC stands on it', await until(async () => (await trapVisible(tv, 'pit')) === 'shown' && (await trapVisible(bc, 'pit')) === 'shown'), `tv=${await trapVisible(tv, 'pit')}`);

// PC dragged across traps
const drag = async (id, from, to) => {
  const scr = (cx, cy) => dm.evaluate(([cx, cy]) => { const rc = document.getElementById('viewport').getBoundingClientRect(), v = __mf.view, cp = __mf.info.cp; return [rc.left + v.x + cx * cp * v.s, rc.top + v.y + cy * cp * v.s]; }, [cx, cy]);
  const A = await scr(from[0] + 0.5, from[1] + 0.5), B = await scr(to[0] + 0.5, to[1] + 0.5);
  await dm.mouse.move(...A); await dm.mouse.down(); await dm.mouse.move(B[0], B[1], { steps: 24 }); await dm.mouse.up(); await dm.waitForTimeout(400);
};
// reset: re-arm all, put PC left of row, drag across the whole row to the right end
await dm.evaluate((r) => { for (const t of DM.Traps.state.traps) DM.Traps.rearm(t.id); if (!DM.Traps.state.traps.some((t) => t.kind === 'trip')) DM.Traps.add('trip', r.x + 5, r.y + 1, ''); for (const t of DM.Traps.state.traps) DM.Traps.rearm(t.id); const pc = __mf.S.tokens[0]; pc.x = r.x; pc.y = r.y + 2; __mf.commit(); }, room);
// move traps to row y+1, pc starts at x of room, y+1 left? place pc at r.x, r.y+1 if free of trap (trap at r.x is pit)
await dm.evaluate((r) => { const pc = __mf.S.tokens[0]; pc.x = r.x; pc.y = r.y + 1; __mf.commit(); }, room);
await dm.waitForTimeout(300);
// ensure pit under start? pc starts on pit -> triggers. Use start left? room starts at r.x, trap at r.x. Move traps right by 0: start pc at r.x on row y+2 then drag? simpler: drag horizontally along row y+1 starting from r.x-? can't.
const before = await trapState(dm);
await drag('pc1', [room.x, room.y + 1], [room.x + 6, room.y + 1]);
const after = await trapState(dm);
const pcEnd = await dm.evaluate(() => { const p = __mf.S.tokens[0]; return [p.x, p.y]; });
const crossed = after.filter((t) => t[1] > room.x && t[1] < pcEnd[0]);
check('PC dragged across traps sets off every trap it passed over (not only where it stopped)', crossed.length >= 3 && crossed.every((t) => t[3]), JSON.stringify({ before, after, pcEnd }));
check('dragged-over traps show on the player view', await until(async () => { for (const t of crossed) if ((await trapVisible(tv, t[0])) !== 'shown') return false; return true; }));

// monster drag across does not trigger
await dm.evaluate((r) => { for (const t of DM.Traps.state.traps) DM.Traps.rearm(t.id); __mf.S.tokens = [{ id: 'm1', kind: 'monster', name: 'Goblin', seq: 1, size: 'medium', color: '#b03a2e', x: r.x, y: r.y + 1, hidden: false }]; __mf.commit(); }, room);
await dm.waitForTimeout(300);
await drag('m1', [room.x, room.y + 1], [room.x + 6, room.y + 1]);
check('monster dragged across traps does not trigger them', (await trapState(dm)).every((t) => !t[3]), JSON.stringify(await trapState(dm)));

// late joiner via room code sees already-triggered traps, not armed ones
await dm.evaluate(() => { const ts = DM.Traps.state.traps; DM.Traps.trigger(ts.find((t) => t.kind === 'spike').id); });
await dm.waitForTimeout(1500);
const late = await tvCtx.newPage(); hook(late, 'late');
await late.goto(HTTP + '?view=player&room=' + code); await late.waitForFunction(() => window.__mf, null, { timeout: 60000 });
await until(() => late.evaluate(() => DM.Traps && DM.Traps.state.traps.length === 6), 40000);
await late.waitForTimeout(800);
check('late-joining player sees already-triggered traps', (await trapVisible(late, 'spike')) === 'shown', await trapVisible(late, 'spike'));
check('late-joining player does not see armed traps', (await trapVisible(late, 'bear')) === 'hidden', await trapVisible(late, 'bear'));

// triggered trap under fog on a square next to a PC gets uncovered
await dm.evaluate((r) => { __mf.S.fog.on = true; DM.Fog.fill(__mf.S.fog, 0); __mf.S.autoReveal = false; __mf.S.tokens = [{ id: 'pc1', kind: 'pc', name: 'Ae', size: 'medium', color: '#2f6fd0', x: r.x + 1, y: r.y + 2, hidden: false }]; __mf.commit(); }, room);
await dm.evaluate(() => { const t = DM.Traps.state.traps.find((x) => x.kind === 'bear'); DM.Traps.trigger(t.id); });
check('manually triggered trap next to a PC is uncovered from fog', await dm.evaluate((r) => { const t = DM.Traps.state.traps.find((x) => x.kind === 'bear'); return __mf.S.fog.cells[t.y * __mf.map.w + t.x] === 1; }, room));
check('no page errors', errs.length === 0, errs.slice(0, 4).join(' | '));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
