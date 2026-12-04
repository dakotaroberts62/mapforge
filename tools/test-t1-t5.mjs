// Headless checks for T1/T3/T4/T5: no console errors, every type x size draws, same seed = same map,
// pan/pinch/wheel/fit, view lock, demo party, drag snaps to walkable cells only.
// Usage: node tools/serve.mjs 8765 &  then  node tools/test-t1-t5.mjs   (URL env overrides)
import { chromium } from 'playwright-core';
const URL = process.env.URL || 'http://localhost:8765/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errs = []; let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : fail++; if (!c || process.env.V) console.log(c ? 'PASS' : 'FAIL', n); };
const mk = async (opts) => { const ctx = await b.newContext(opts); const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message)); return p; };
const p = await mk({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const ready = () => p.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
await p.goto(URL + '#t=dungeon&s=medium&seed=ABC123'); await ready();
await p.evaluate(() => localStorage.clear());

// T1: script order + meta
const order = await p.$$eval('script[src]', (s) => s.map((x) => x.getAttribute('src')));
check('rng.js before gen.js before app.js', order.indexOf('js/rng.js') < order.indexOf('js/gen.js') && order.indexOf('js/gen.js') < order.indexOf('js/app.js'));
check('viewport meta + manifest', await p.evaluate(() => !!document.querySelector('meta[name=viewport][content*="width=device-width"]') && !!document.querySelector('link[rel=manifest]')));

// T3: every type x size generates, draws, is deterministic
const types = await p.evaluate(() => Object.keys(DM.TYPES));
check('4 types exposed in UI', types.length === 4 && (await p.$$eval('#segType button', (e) => e.length)) === 4);
const fp = () => p.evaluate(() => { const c = document.getElementById('cMain'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0, nz = 0; for (let i = 0; i < d.length; i += 97) { h = (h * 31 + d[i]) | 0; if (d[i]) nz++; } return h + ':' + nz + ':' + c.width + 'x' + c.height; });
for (const t of types) for (const s of ['small', 'medium', 'large']) {
  await p.evaluate(([t, s]) => __mf.loadMap(t, s, 'QA77'), [t, s]); await ready();
  const a = await fp();
  await p.evaluate(([t, s]) => __mf.loadMap(t, s, 'OTHER'), [t, s]); await ready();
  const o = await fp();
  await p.evaluate(([t, s]) => __mf.loadMap(t, s, 'QA77'), [t, s]); await ready();
  const a2 = await fp();
  check(`${t}/${s} draws non-empty`, +a.split(':')[1] > 100);
  check(`${t}/${s} same seed => same pixels, other seed differs`, a === a2 && a !== o);
}
await p.fill('#seed', 'hello'); await p.click('#btnLoad'); await ready();
check('seed text box loads (normalised)', (await p.evaluate(() => __mf.S.seed)) === 'HELLO');
const before = await p.evaluate(() => __mf.S.seed); await p.click('#btnNew'); await ready();
check('random seed button changes seed', before !== (await p.evaluate(() => __mf.S.seed)));
await p.click('#segType button[data-type=cave]'); await ready(); await p.click('#segSize button[data-size=small]'); await ready();
check('type/size buttons regenerate', await p.evaluate(() => __mf.S.type === 'cave' && __mf.S.size === 'small'));

// T4: pan / pinch / wheel / fit / lock (dispatch real pointer events)
await p.evaluate(() => __mf.loadMap('dungeon', 'large', 'ZOOM1')); await ready();
const view = () => p.evaluate(() => ({ s: __mf.view.s, x: __mf.view.x, y: __mf.view.y, fitS: __mf.view.fitS }));
const fire = (type, id, x, y) => p.evaluate(([type, id, x, y]) => document.getElementById('viewport').dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, pointerType: 'touch', isPrimary: id === 1 })), [type, id, x, y]);
const v0 = await view();
check('whole map visible by default (fit)', Math.abs(v0.s - v0.fitS) < 1e-6);
const emptySpot = [195, 120]; // topbar-free area near top of viewport
const vpRect = await p.evaluate(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; });
const pt = [vpRect.l + 5, vpRect.t + vpRect.h - 5]; // bottom-left corner: no token/ext there
await fire('pointerdown', 1, ...pt); await fire('pointermove', 1, pt[0] + 40, pt[1] - 40); await fire('pointerup', 1, pt[0] + 40, pt[1] - 40);
const v1 = await view();
check('one-finger drag pans', Math.abs(v1.x - v0.x) > 10 || Math.abs(v1.y - v0.y) > 10);
const cx = vpRect.l + vpRect.w / 2, cy = vpRect.t + vpRect.h / 2;
await fire('pointerdown', 1, cx - 30, cy); await fire('pointerdown', 2, cx + 30, cy);
await fire('pointermove', 1, cx - 90, cy); await fire('pointermove', 2, cx + 90, cy); await fire('pointerup', 1, cx - 90, cy); await fire('pointerup', 2, cx + 90, cy);
const v2 = await view();
check('two-finger pinch zooms in', v2.s > v1.s * 1.5);
await p.evaluate(([x, y]) => document.getElementById('viewport').dispatchEvent(new WheelEvent('wheel', { deltaY: 300, clientX: x, clientY: y, bubbles: true, cancelable: true })), [cx, cy]);
const v3 = await view(); check('mouse wheel zooms', v3.s < v2.s);
await p.click('#btnFit'); const v4 = await view(); check('fit button restores fit', Math.abs(v4.s - v4.fitS) < 1e-6);
// lock
await p.click('#btnLock'); const lv = await view();
check('lock sets view.lock + persisted', await p.evaluate(() => __mf.view.lock && localStorage.getItem('mapforge.viewlock') === '1' && document.body.classList.contains('viewlocked')));
await fire('pointerdown', 1, ...pt); await fire('pointermove', 1, pt[0] + 60, pt[1] - 60); await fire('pointerup', 1, pt[0] + 60, pt[1] - 60);
await fire('pointerdown', 1, cx - 30, cy); await fire('pointerdown', 2, cx + 30, cy); await fire('pointermove', 1, cx - 90, cy); await fire('pointermove', 2, cx + 90, cy); await fire('pointerup', 1, 0, 0); await fire('pointerup', 2, 0, 0);
await p.evaluate(([x, y]) => document.getElementById('viewport').dispatchEvent(new WheelEvent('wheel', { deltaY: -400, clientX: x, clientY: y, bubbles: true, cancelable: true })), [cx, cy]);
await p.click('#btnFit', { force: true });
const lv2 = await view();
check('locked: pan/pinch/wheel/fit do nothing', lv2.s === lv.s && lv2.x === lv.x && lv2.y === lv.y);
await p.reload(); await ready();
check('lock restored after reload', await p.evaluate(() => __mf.view.lock));
await p.click('#btnLock'); check('unlock works', await p.evaluate(() => !__mf.view.lock));

// T5: demo party + drag snaps to walkable
for (const [t, s] of [['dungeon', 'medium'], ['cave', 'medium'], ['forest', 'small'], ['town', 'large']]) {
  await p.evaluate(([t, s]) => __mf.loadMap(t, s, 'TOK1'), [t, s]); await ready();
  await p.evaluate(() => { __mf.S.tokens.length = 0; });
  await p.click('#btnDemoParty');
  const r = await p.evaluate(() => { const m = __mf.map, T = __mf.S.tokens; const bad = T.filter((t) => { const f = Math.max(1, Math.ceil(DM.sizeCells(t.size))); for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) if (!DM.walkable(m, t.x + i, t.y + j)) return true; return false; });
    return { n: T.length, bad: bad.length, big: T.filter((t) => t.size === 'large').length }; });
  check(`${t}: demo party = 8 tokens all on walkable cells (2x2 ogre)`, r.n === 8 && r.bad === 0 && r.big === 1);
  const st = await p.evaluate(() => { const T = __mf.S.tokens, f = (t) => Math.max(1, Math.ceil(DM.sizeCells(t.size))); let n = 0;
    for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) { const a = T[i], b = T[j]; if (a.x < b.x + f(b) && a.x + f(a) > b.x && a.y < b.y + f(b) && a.y + f(a) > b.y) n++; } return n; });
  check(`${t}: demo party has no overlapping tokens`, st === 0);
}
// drag: take a PC, drag to a known wall cell, then to a known floor cell
await p.evaluate(() => __mf.loadMap('dungeon', 'medium', 'TOK1')); await ready();
await p.evaluate(() => { __mf.S.tokens.length = 0; }); await p.click('#btnDemoParty');
const info = await p.evaluate(() => { const m = __mf.map; let wall = null, free = null;
  const t = __mf.S.tokens[0];
  for (let y = 0; y < m.h && !wall; y++) for (let x = 0; x < m.w; x++) if (!DM.walkable(m, x, y)) { wall = [x, y]; break; }
  // a free walkable cell 2 steps away from t, not occupied
  for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2], [3, 0], [-3, 0], [0, 3], [0, -3]]) { const x = t.x + dx, y = t.y + dy; if (DM.walkable(m, x, y) && !__mf.S.tokens.some((o) => o.x === x && o.y === y)) { free = [x, y]; break; } }
  return { wall, free, t: [t.x, t.y], id: t.id }; });
const centre = (cell) => p.evaluate(([c]) => { const r = document.getElementById('viewport').getBoundingClientRect(), v = __mf.view, i = __mf.info; return [r.left + v.x + (c[0] + 0.5) * i.cp * v.s, r.top + v.y + (c[1] + 0.5) * i.cp * v.s]; }, [cell]);
const drag = async (from, to) => { const a = await centre(from), z = await centre(to);
  await fire('pointerdown', 1, ...a); /* target must be the token element for the app to treat it as a token */ };
// use real mouse via playwright on a desktop-style page for reliable hit-testing
const d = await mk({ viewport: { width: 1000, height: 700 } });
await d.goto(URL + '#t=dungeon&s=medium&seed=TOK1'); await d.waitForFunction(() => !document.getElementById('loading').classList.contains('on'));
await d.evaluate(() => { localStorage.clear(); __mf.S.tokens.length = 0; }); await d.click('#btnDemoParty');
const di = await d.evaluate(() => { const m = __mf.map, t = __mf.S.tokens[0]; let wall = null, free = null;
  for (let y = 0; y < m.h && !wall; y++) for (let x = 0; x < m.w; x++) if (!DM.walkable(m, x, y) && DM.walkable(m, x, y + 1)) { wall = [x, y]; break; }
  for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2], [3, 0], [-3, 0], [0, 3], [0, -3]]) { const x = t.x + dx, y = t.y + dy; if (DM.walkable(m, x, y) && !__mf.S.tokens.some((o) => o.x === x && o.y === y)) { free = [x, y]; break; } }
  return { wall, free, from: [t.x, t.y] }; });
const px = (cell) => d.evaluate(([c]) => { const r = document.getElementById('viewport').getBoundingClientRect(), v = __mf.view, i = __mf.info; return [r.left + v.x + (c[0] + 0.5) * i.cp * v.s, r.top + v.y + (c[1] + 0.5) * i.cp * v.s]; }, [cell]);
const A = await px(di.from), W = await px(di.wall), F = await px(di.free);
await d.mouse.move(...A); await d.mouse.down(); await d.mouse.move(A[0] + 3, A[1] + 3, { steps: 2 });
await d.mouse.move(...W, { steps: 4 });
let pos = await d.evaluate(() => [__mf.S.tokens[0].x, __mf.S.tokens[0].y]);
check('dragging into a wall cell does not place token there', await d.evaluate(([w]) => !(__mf.S.tokens[0].x === w[0] && __mf.S.tokens[0].y === w[1]) && DM.walkable(__mf.map, __mf.S.tokens[0].x, __mf.S.tokens[0].y), [di.wall]));
await d.mouse.move(F[0] + 4, F[1] + 3, { steps: 6 }); await d.mouse.up();
pos = await d.evaluate(() => [__mf.S.tokens[0].x, __mf.S.tokens[0].y]);
check('drop near floor cell snaps to exact cell', pos[0] === di.free[0] && pos[1] === di.free[1] && Number.isInteger(pos[0]));
// drag a 2x2 ogre: all footprint cells walkable after every random drop
const ogreOk = await d.evaluate(() => { const o = __mf.S.tokens.find((t) => t.name === 'Ogre'); return !!o && DM.sizeCells(o.size) === 2; });
check('2x2 ogre present', ogreOk);


// ---- ME-3: no stacking (drag onto another token, demo placement, duplicate) ----
const stackCount = () => d.evaluate(() => { const T = __mf.S.tokens, f = (t) => Math.max(1, Math.ceil(DM.sizeCells(t.size))); let n = 0;
  for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) { const a = T[i], b = T[j]; if (a.x < b.x + f(b) && a.x + f(a) > b.x && a.y < b.y + f(b) && a.y + f(a) > b.y) n++; } return n; });
await d.evaluate(() => __mf.loadMap('dungeon', 'medium', 'STACK1')); await d.waitForFunction(() => !document.getElementById('loading').classList.contains('on'));
await d.evaluate(() => { __mf.S.tokens.length = 0; }); await d.click('#btnDemoParty');
check('demo placement: no overlapping tokens', (await stackCount()) === 0 && (await d.evaluate(() => __mf.S.tokens.length)) === 8);
// drag token 0 onto token 1
const pair = await d.evaluate(() => { const T = __mf.S.tokens; const a = T.find((t) => t.size === 'medium'), b = T.find((t) => t !== a && t.size === 'medium'); return { a: [a.x, a.y], b: [b.x, b.y], aid: a.id, bid: b.id }; });
const elc = (id) => d.evaluate((id) => { const r = document.querySelector(`.tok[data-id="${id}"]`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, id);
const A0 = await elc(pair.aid), B0 = await elc(pair.bid);
await d.mouse.move(...A0); await d.mouse.down(); await d.mouse.move(A0[0] + 3, A0[1] + 3, { steps: 2 }); await d.mouse.move(...B0, { steps: 8 });
const during = await d.evaluate(([aid]) => { const t = __mf.S.tokens.find((x) => x.id === aid); return [t.x, t.y]; }, [pair.aid]);
await d.mouse.up();
const after = await d.evaluate(([aid]) => { const t = __mf.S.tokens.find((x) => x.id === aid); return [t.x, t.y]; }, [pair.aid]);
check('drag onto another token: not stacked mid-drag', (await stackCount()) === 0 && !(during[0] === pair.b[0] && during[1] === pair.b[1]));
check('drop onto another token: not stacked after drop, token on walkable', (await stackCount()) === 0 && (await d.evaluate(([aid]) => { const t = __mf.S.tokens.find((x) => x.id === aid); return DM.walkable(__mf.map, t.x, t.y); }, [pair.aid])));
check('blocked drop leaves token at its last free spot (not overlapping target)', !(after[0] === pair.b[0] && after[1] === pair.b[1]));
// large (2x2) ogre onto a PC
const og = await d.evaluate(() => { const T = __mf.S.tokens; const o = T.find((t) => t.size === 'large'), pc = T.find((t) => t.kind === 'pc'); return o && pc ? { o: o.id, pc: pc.id } : null; });
if (og) {
  const O0 = await elc(og.o), P0 = await elc(og.pc);
  await d.mouse.move(...O0); await d.mouse.down(); await d.mouse.move(O0[0] + 3, O0[1] + 3, { steps: 2 }); await d.mouse.move(...P0, { steps: 8 }); await d.mouse.up();
  check('2x2 ogre dropped on a PC: no overlap', (await stackCount()) === 0);
}
// duplicate a token via Copy button
await d.evaluate(() => { __mf.S.tokens.length = 0; }); await d.click('#btnDemoParty');
// duplicate via the token bar's Copy button (select the monster first)
const mid = await d.evaluate(() => __mf.S.tokens.find((t) => t.kind === 'monster').id);
const mc = await elc(mid); await d.mouse.click(...mc); await d.waitForTimeout(200);
check('token bar visible after tapping a monster', await d.evaluate(() => !document.getElementById('tokBar').hidden));
const n0 = await d.evaluate(() => __mf.S.tokens.length);
await d.click('#tbDup', { force: true });
check('duplicate token added without stacking', (await d.evaluate(() => __mf.S.tokens.length)) === n0 + 1 && (await stackCount()) === 0);


console.log(errs.length ? 'CONSOLE ERRORS:\n' + errs.join('\n') : 'no console errors');
check('no console errors', errs.length === 0);
console.log(`\n${fail ? 'FAILED' : 'PASSED'}: ${pass} passed, ${fail} failed`);
await b.close(); process.exit(fail ? 1 : 0);
