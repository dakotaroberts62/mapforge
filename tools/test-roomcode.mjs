// Room-code sync tests: node tools/test-roomcode.mjs  (http://localhost:8765 by default; URL env overrides)
// Two completely separate browser contexts (BroadcastChannel cannot cross them): DM starts a room, the player joins with the 4-character code.
import { chromium } from 'playwright-core';
const HTTP = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let fails = 0; const errs = [];
const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const hook = (pg, tag) => { pg.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|mqtt|net::/i.test(m.text())) errs.push(tag + ': ' + m.text()); }); };
const mk = async () => { const c = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); return c; };
const ready = (pg) => pg.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 90000 });
const c1 = await mk(), c2 = await mk();
const dm = await c1.newPage(); hook(dm, 'dm'); const tv = await c2.newPage(); hook(tv, 'tv');
await dm.goto(HTTP); await ready(dm);
const load = (t, seed, size = 'medium') => dm.evaluate(([t, seed, size]) => new Promise((r) => window.__mf.loadMap(t, size, seed, { done: r })), [t, seed, size]).then(() => dm.waitForTimeout(600));
const until = async (fn, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch (e) { /* ignore */ } await new Promise((r) => setTimeout(r, 300)); } return false; };
const tvMap = () => tv.evaluate(() => window.__mf && __mf.map ? { seed: __mf.map.seed, type: __mf.map.type, waiting: document.body.classList.contains('no-state') } : null);
const sig = (pg) => pg.evaluate(() => { const m = __mf.map; let h = 7; for (let i = 0; i < m.tiles.length; i++) h = (Math.imul(h, 31) + m.tiles[i]) | 0; return h + ':' + m.seed; });
const fogSig = (pg) => pg.evaluate(() => JSON.stringify(__mf.S.fog ? Array.from(__mf.S.fog.cells || []) : null));
const tokSig = (pg) => pg.evaluate(() => JSON.stringify(__mf.S.tokens.map((t) => [t.id, Math.round(t.x * 100), Math.round(t.y * 100)])));

await load('dungeon', 'ROOMCODE1');
// DM panel
await dm.click('#btnMenu').catch(() => {});
const panel = await dm.evaluate(() => { const b = document.getElementById('btnRoomStart'); return { has: !!b, cast: !!document.getElementById('btnCast'), win: !!document.getElementById('btnPlayerWin'), follow: !!document.getElementById('chkFollow'), mirror: !!document.getElementById('btnMirror2') }; });
check('DM view has the Room code block and keeps Cast / Player window / follow / Mirror', panel.has && panel.cast && panel.win && panel.follow && panel.mirror, JSON.stringify(panel));
await dm.evaluate(() => document.getElementById('btnRoomStart').click());
await until(async () => (await dm.evaluate(() => DM.Sync.room.connected)), 20000);
const code = await dm.evaluate(() => DM.Sync.room.code);
check('Start TV room makes a 4-character code from unambiguous characters', /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/.test(code), code);
check('DM connected to a broker', await dm.evaluate(() => DM.Sync.room.connected), await dm.evaluate(() => DM.Sync.room.status().text + ' broker ' + DM.Sync.room.broker));
check('status says waiting for TV', /waiting for TV/.test(await dm.evaluate(() => document.getElementById('roomStatus').textContent)), await dm.evaluate(() => document.getElementById('roomStatus').textContent));

// player waiting screen: type the code
await tv.goto(HTTP + '?view=player'); await tv.waitForFunction(() => window.__mf, null, { timeout: 60000 });
check('player waiting screen has the room-code input and Connect button', await tv.evaluate(() => !!document.getElementById('roomIn') && !!document.getElementById('btnRoomGo')));
await tv.fill('#roomIn', code.toLowerCase());
check('input uppercases the code', (await tv.inputValue('#roomIn')) === code);
await tv.press('#roomIn', 'Enter');
check('player joins with the code (Enter) and gets the DM map', await until(async () => { const m = await tvMap(); return m && !m.waiting && m.seed === 'ROOMCODE1'; }, 40000), JSON.stringify(await tvMap()));
check('DM status shows TV connected', await until(async () => /TV connected/.test(await dm.evaluate(() => DM.Sync.room.status().text)), 15000), await dm.evaluate(() => DM.Sync.room.status().text));
check('tiles identical on the TV', (await sig(dm)) === (await sig(tv)));

// fog reveal
const fog0 = await fogSig(tv);
await dm.evaluate(() => { const S = __mf.S; if (!S.fog.on) document.getElementById('btnFog').click(); DM.Fog.fill(S.fog, 0); for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) S.fog.cells[y * __mf.map.w + x] = 1; __mf.commit(); });
check('fog reveal syncs to the TV', await until(async () => (await fogSig(tv)) === (await fogSig(dm)) && (await fogSig(tv)) !== fog0, 20000));
await dm.evaluate(() => { DM.Fog.fill(__mf.S.fog, 1); __mf.commit(); });
await until(async () => (await fogSig(tv)) === (await fogSig(dm)));

// token move
await dm.evaluate(() => { __mf.addToken(__mf.map.rooms ? __mf.map.rooms[0].cx + 0.5 : 5.5, __mf.map.rooms ? __mf.map.rooms[0].cy + 0.5 : 5.5); });
await until(async () => (await tokSig(tv)) === (await tokSig(dm)) && (await dm.evaluate(() => __mf.S.tokens.length)) > 0);
const before = await tokSig(dm);
await dm.evaluate(() => { const t = __mf.S.tokens[0]; t.x += 2; t.y += 1; __mf.commit(); });
check('token placement + move sync to the TV', before !== (await tokSig(dm)) && await until(async () => (await tokSig(tv)) === (await tokSig(dm)), 20000), `${await tokSig(dm)} / ${await tokSig(tv)}`);

// room edits + drawn paths
await dm.evaluate(() => { DM.Rooms.addOps([['f', [3, 3, 4, 3]]]); DM.Rooms.refresh(); __mf.commit(); });
await dm.waitForTimeout(500);
check('room edits sync (edit list reaches the TV)', await until(async () => (await tv.evaluate(() => JSON.stringify(DM.Rooms ? DM.Rooms.edits : null))) === (await dm.evaluate(() => JSON.stringify(DM.Rooms.edits))) && (await sig(tv)) === (await sig(dm)), 25000), `${await dm.evaluate(() => JSON.stringify(DM.Rooms.edits))} / ${await tv.evaluate(() => JSON.stringify(DM.Rooms ? DM.Rooms.edits : null))}`);
await dm.evaluate(() => { if (DM.Draw && DM.Draw.state) { DM.Draw.state.paths.push({ w: 1, p: [[3.5, 5.5], [6.5, 5.5]] }); DM.DecorUI.commit(); } });
check('drawn paths sync to the TV', await until(async () => (await tv.evaluate(() => DM.Draw.state.paths.length)) === 1, 20000));

// night / grid
await dm.evaluate(() => { const b = document.getElementById('btnGrid'); if (b) b.click(); });
await dm.waitForTimeout(800);

// follow camera
await dm.evaluate(() => { const c = document.getElementById('chkFollow'); if (!c.checked) { c.checked = true; c.dispatchEvent(new Event('change')); } const v = __mf.view; v.s *= 1.8; v.x -= 120; v.y -= 60; v.user = true; window.dispatchEvent(new Event('resize')); __mf.S.tokens[0].x += 0.5; __mf.commit(); });
await dm.waitForTimeout(2500);
const cam = (pg) => pg.evaluate(() => { const v = __mf.view, r = document.getElementById('viewport').getBoundingClientRect(); return { w: r.width, h: r.height, s: v.s, x: v.x, y: v.y, W: __mf.info.W, H: __mf.info.H }; });
let A = await cam(dm), B = await cam(tv), okr = false, msg = '';
for (let i = 0; i < 30 && !okr; i++) {
  A = await cam(dm); B = await cam(tv);
  const r = { x0: Math.max(0, -A.x / A.s / A.W), y0: Math.max(0, -A.y / A.s / A.H), x1: Math.min(1, (A.w - A.x) / A.s / A.W), y1: Math.min(1, (A.h - A.y) / A.s / A.H) };
  const rw = (r.x1 - r.x0) * A.W, rh = (r.y1 - r.y0) * A.H, s = Math.min(B.w / rw, B.h / rh), x = (B.w - rw * s) / 2 - r.x0 * A.W * s, y = (B.h - rh * s) / 2 - r.y0 * A.H * s;
  okr = Math.abs(B.s - s) < s * 0.02 && Math.abs(B.x - x) < 4 && Math.abs(B.y - y) < 4;
  msg = `tv s/x/y ${B.s.toFixed(3)},${B.x.toFixed(0)},${B.y.toFixed(0)} expected ${s.toFixed(3)},${x.toFixed(0)},${y.toFixed(0)}`;
  if (!okr) await dm.waitForTimeout(400);
}
check('follow-camera zoom & pan reach the TV (TV shows the DM view)', okr, msg);

// new map
await load('forest', 'ROOMCODE2');
check('switching the map syncs the new biome/seed', await until(async () => { const m = await tvMap(); return m && m.seed === 'ROOMCODE2' && m.type === 'forest'; }, 40000), JSON.stringify(await tvMap()));

// reload DM: sessionStorage restores the room
await dm.reload(); await ready(dm);
check('DM reload keeps the same room code (sessionStorage)', await until(async () => (await dm.evaluate(() => DM.Sync.room.code)) === code && (await dm.evaluate(() => DM.Sync.room.connected)), 25000), await dm.evaluate(() => DM.Sync.room.code));
await load('town', 'ROOMCODE3');
check('after the DM reload, changes still reach the TV', await until(async () => { const m = await tvMap(); return m && m.seed === 'ROOMCODE3'; }, 40000), JSON.stringify(await tvMap()));

// TV reload with ?room= auto-joins
await tv.goto(HTTP + '?view=player&room=' + code.toLowerCase()); await tv.waitForFunction(() => window.__mf, null, { timeout: 60000 });
check('?view=player&room=CODE auto-joins and gets the current map', await until(async () => { const m = await tvMap(); return m && !m.waiting && m.seed === 'ROOMCODE3'; }, 40000), JSON.stringify(await tvMap()));

// reconnect: drop the TV's socket
await tv.evaluate(() => { DM.Sync.room._drop && DM.Sync.room._drop(); });
await load('cave', 'ROOMCODE4');
check('TV recovers after the DM changed map (state delivered on reconnect / retained)', await until(async () => { const m = await tvMap(); return m && m.seed === 'ROOMCODE4'; }, 40000), JSON.stringify(await tvMap()));
// force both sockets closed
await tv.evaluate(() => { DM.Sync.room._drop(); }); await dm.evaluate(() => { DM.Sync.room._drop(); });
await dm.waitForTimeout(1500);
await load('dungeon', 'ROOMCODE5');
check('both sides reconnect after a dropped connection and the TV catches up', await until(async () => { const m = await tvMap(); return m && m.seed === 'ROOMCODE5'; }, 60000), JSON.stringify(await tvMap()));
check('tiles identical after reconnect', (await sig(dm)) === (await sig(tv)));

// large payload (chunking): big token list
await dm.evaluate(() => { for (let i = 0; i < 900; i++) __mf.S.tokens.push({ id: 'big' + i, x: 1 + (i % 20), y: 1 + ((i / 20) | 0), name: 'Long token name ' + i + ' ................', kind: 'monster' }); __mf.commit(); });
const bigLen = await dm.evaluate(() => JSON.stringify(__mf.S.tokens).length);
check(`large state (${Math.round(bigLen / 1024)} KB of tokens) reaches the TV through chunking`, await until(async () => (await tv.evaluate(() => __mf.S.tokens.length)) === (await dm.evaluate(() => __mf.S.tokens.length)), 40000), `${await tv.evaluate(() => __mf.S.tokens.length)} / ${await dm.evaluate(() => __mf.S.tokens.length)}`);

// stop
await dm.evaluate(() => document.getElementById('btnRoomStop').click());
check('Stop ends the room', (await dm.evaluate(() => DM.Sync.room.role)) === null);

// BroadcastChannel still works (same context)
const tv2 = await c1.newPage(); hook(tv2, 'tv2');
await tv2.goto(HTTP + '?view=player'); await tv2.waitForFunction(() => window.__mf, null, { timeout: 60000 });
await load('forest', 'ROOMCODEBC');
check('existing BroadcastChannel sync still works between windows of the same browser', await until(async () => { const m = await tv2.evaluate(() => __mf.map ? __mf.map.seed : null); return m === 'ROOMCODEBC'; }, 30000), String(await tv2.evaluate(() => __mf.map ? __mf.map.seed : null)));
check('no page errors', errs.length === 0, errs.slice(0, 4).join(' | '));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
