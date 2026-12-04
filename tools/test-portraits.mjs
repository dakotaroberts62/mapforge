// Portrait module tests – all fal.ai traffic is mocked with page.route (no real network, no key, no cost).
import { chromium } from 'playwright-core';
const URL = process.env.URL || 'http://localhost:8799/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 915, height: 412 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, acceptDownloads: true });
const p = await ctx.newPage();
const errs = [], falCalls = [];
p.on('console', (m) => {
  if (m.type() !== 'error') return;
  const u = (m.location() && m.location().url) || '';
  // Chrome logs every non-2xx response; the mocked fal 401/500 replies in the failure-path tests are expected.
  if (/Failed to load resource/.test(m.text()) && /fal\.run|api\.fal\.ai/.test(u)) return;
  errs.push(m.text() + ' ' + u);
});
p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
const ok = [];
const check = (name, cond) => { ok.push([name, !!cond]); console.log(cond ? 'PASS' : 'FAIL', name); };
const ready = () => p.waitForFunction(() => !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });

// --- mock fal: a 512px painted-looking jpeg generated inside the page's route handler via a data URL made here
const { } = {};
const mk = await b.newPage();
const imgB64 = await mk.evaluate(() => {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d');
  const gr = x.createRadialGradient(256, 200, 20, 256, 256, 300); gr.addColorStop(0, '#f2c38b'); gr.addColorStop(1, '#5a3a22');
  x.fillStyle = gr; x.fillRect(0, 0, 512, 512);
  x.fillStyle = '#e8b98a'; x.beginPath(); x.arc(256, 220, 110, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#3b2a1a'; x.beginPath(); x.ellipse(256, 430, 170, 90, 0, 0, Math.PI * 2); x.fill();
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
});
await mk.close();
const imgBuf = Buffer.from(imgB64, 'base64');
let mode = 'ok'; // ok | devFails | allFail | auth401
await p.route(/https:\/\/(fal\.run|api\.fal\.ai|v3b\.fal\.media)\//, async (route) => {
  const req = route.request(), url = req.url();
  const auth = req.headers()['authorization'] || '';
  falCalls.push({ url, method: req.method(), auth: auth ? 'set' : 'none', body: req.postData() });
  const cors = { 'access-control-allow-origin': '*' };
  if (url.startsWith('https://api.fal.ai/v1/models')) {
    if (auth === 'Key test-key-123') return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '{"models":[]}' });
    return route.fulfill({ status: 401, headers: cors, contentType: 'application/json', body: '{"error":{"type":"authorization_error"}}' });
  }
  if (url.startsWith('https://v3b.fal.media/')) return route.fulfill({ status: 200, headers: cors, contentType: 'image/jpeg', body: imgBuf });
  if (mode === 'auth401') return route.fulfill({ status: 401, headers: cors, contentType: 'application/json', body: '{"detail":"bad key"}' });
  if (mode === 'allFail' || (mode === 'devFails' && url.includes('flux/dev'))) return route.fulfill({ status: 500, headers: cors, contentType: 'application/json', body: '{"detail":"boom"}' });
  return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ images: [{ url: 'https://v3b.fal.media/files/mock.jpg', width: 512, height: 512 }], seed: 1 }) });
});

await p.goto(URL + '#t=dungeon&s=medium&seed=PORTRAIT1'); await ready();
await p.evaluate(() => localStorage.clear());
await p.evaluate(() => new Promise((res) => { const r = indexedDB.deleteDatabase('mapforge-portraits'); r.onsuccess = r.onerror = r.onblocked = () => res(); }));
await p.reload(); await ready();

check('portrait modules loaded', await p.evaluate(() => !!(window.DM.PortraitCache && window.DM.Portraits)));
check('bundled manifest loads (30-monster pack)', await p.evaluate(async () => { const b = await DM.PortraitCache.loadBundled(); return !!b.manifest && b.byName.size === 30; }));

// add a character + a monster
await p.click('#btnAddPc'); await p.fill('#pcName', 'Thorin'); await p.fill('#pcClass', 'Dwarf Fighter'); await p.click('#sheetOk');
await p.click('#btnAddMon'); await p.fill('#moName', 'Goblin'); await p.click('#sheetOk');
check('tokens added', (await p.evaluate(() => __mf.S.tokens.length)) === 2);

// --- settings: no key
check('settings section present', await p.evaluate(() => !!document.getElementById('ptSettings')));
check('portrait button in token bar', await p.evaluate(() => !!document.getElementById('tbPortrait')));
check('no-key status shown', /No key saved/.test(await p.textContent('#ptKeyStatus')));

// select hero, open portrait sheet, try generate without key
await p.evaluate(() => { __mf.S.sel = __mf.S.tokens[0].id; __mf.commit(); });
await p.click('#tbPortrait');
check('portrait sheet opens', await p.evaluate(() => !document.getElementById('ptSheet').hidden));
await p.fill('#ptDesc', 'weathered dwarf fighter with a braided red beard and blue cloak');
await p.click('#ptGen');
await p.waitForTimeout(200);
check('generate without key explains key needed', /key is needed/i.test(await p.textContent('#ptStatus')));
check('no fal call made without key', falCalls.filter((c) => c.url.includes('fal.run')).length === 0);
check('token still icon (no art)', await p.evaluate(() => !__mf.S.tokens[0].art));

// --- key save / show / test / clear
await p.click('#ptClose');
await p.fill('#ptKey', 'test-key-123');
check('key input masked by default', (await p.getAttribute('#ptKey', 'type')) === 'password');
await p.click('#ptKeyShow');
check('show reveals key', (await p.getAttribute('#ptKey', 'type')) === 'text');
await p.click('#ptKeyShow');
await p.click('#ptKeySave');
check('key saved to localStorage', (await p.evaluate(() => localStorage.getItem('mapforge.portrait.key.v1'))) === 'test-key-123');
const before = falCalls.length;
await p.click('#ptKeyTest');
await p.waitForFunction(() => /Key works|rejected|Unexpected|reach/.test(document.getElementById('ptKeyStatus').textContent), null, { timeout: 5000 });
check('test key: valid', /Key works/.test(await p.textContent('#ptKeyStatus')));
check('test used only the model-list endpoint', falCalls.slice(before).length === 1 && falCalls[before].url.startsWith('https://api.fal.ai/v1/models'));
await p.fill('#ptKey', 'wrong');
await p.click('#ptKeyTest');
await p.waitForFunction(() => /rejected|Key works/.test(document.getElementById('ptKeyStatus').textContent), null, { timeout: 5000 });
check('test key: invalid rejected', /rejected/.test(await p.textContent('#ptKeyStatus')));
await p.fill('#ptKey', 'test-key-123'); await p.click('#ptKeySave');
await p.click('#ptKeyClear');
check('clear removes key', (await p.evaluate(() => localStorage.getItem('mapforge.portrait.key.v1'))) === null && (await p.inputValue('#ptKey')) === '');
await p.fill('#ptKey', 'test-key-123'); await p.click('#ptKeySave');

// --- generate (mocked)
const genCount = () => falCalls.filter((c) => c.url.startsWith('https://fal.run/')).length;
await p.evaluate(() => { __mf.S.sel = __mf.S.tokens[0].id; __mf.commit(); });
await p.click('#tbPortrait');
await p.click('#ptGen');
await p.waitForFunction(() => /saved on this phone|Could not/.test(document.getElementById('ptStatus').textContent), null, { timeout: 10000 });
const t0 = await p.evaluate(() => { const t = __mf.S.tokens[0]; return { art: t.art, seed: t.artSeed, model: t.artModel, desc: t.desc }; });
check('generate: token references idb hash', /^idb:[0-9a-f]{64}$/.test(t0.art || ''));
check('generate: used flux/dev', t0.model === 'fal-ai/flux/dev' && genCount() === 1 && falCalls.find((c) => c.url.includes('fal.run')).url.endsWith('fal-ai/flux/dev'));
const reqBody = JSON.parse(falCalls.find((c) => c.url.includes('fal.run')).body);
check('prompt = style prefix + description', reqBody.prompt.startsWith('TABLETOP RPG battle-map token portrait, painted fantasy illustration') && reqBody.prompt.includes('Player character: weathered dwarf fighter'));
check('request sends seed + square_hd', reqBody.seed === t0.seed && reqBody.image_size === 'square_hd');
check('request carries the device key', falCalls.find((c) => c.url.includes('fal.run')).auth === 'set');
const stored = await p.evaluate(async (h) => { const r = await DM.PortraitCache.get(h); if (!r) return null; const bmp = await createImageBitmap(r.blob); return { mime: r.blob.type, w: bmp.width, h: bmp.height, size: r.blob.size }; }, t0.art.slice(4));
check('cached blob is 256px WebP/PNG', stored && stored.w === 256 && stored.h === 256 && /webp|png/.test(stored.mime));

// portrait drawn on map token canvas? sample centre pixel vs. an icon token
const centre = async (idx) => p.evaluate((i) => {
  const t = __mf.S.tokens[i]; const el = document.querySelector(`#tokLayer .tok[data-id="${t.id}"] canvas`);
  const d = el.getContext('2d').getImageData(Math.floor(el.width / 2), Math.floor(el.height / 2) - Math.floor(el.height * 0.05), 1, 1).data;
  return [d[0], d[1], d[2]];
}, idx);
await p.waitForTimeout(300);
const cHero = await centre(0);
check('portrait painted on map token (skin/warm centre)', cHero[0] > 150 && cHero[1] > 100 && cHero[0] > cHero[2] + 40);

// --- regenerate = new seed
await p.click('#ptGen');
await p.waitForFunction(() => /saved on this phone|cache|Could not/.test(document.getElementById('ptStatus').textContent), null, { timeout: 10000 });
const t1 = await p.evaluate(() => { const t = __mf.S.tokens[0]; return { art: t.art, seed: t.artSeed, n: t.artN }; });
check('regenerate uses a new seed/variation', t1.seed !== t0.seed && t1.n === 1 && t1.art !== t0.art);
check('regenerate made one more fal call', genCount() === 2);

// --- cache hit: remove portrait, set variation back by re-assigning? simulate by clearing art & resetting artN through removal, then generate → seed 0 → cached
await p.click('#ptRemove');
check('remove portrait clears art', await p.evaluate(() => !__mf.S.tokens[0].art));
await p.evaluate(() => { delete __mf.S.tokens[0].artN; });
await p.click('#ptGen');
await p.waitForFunction(() => /cache \(no API call\)|saved on this phone|Could not/.test(document.getElementById('ptStatus').textContent), null, { timeout: 10000 });
check('cache hit: no new fal call', genCount() === 2 && /cache \(no API call\)/.test(await p.textContent('#ptStatus')));
check('cache hit restores same hash', (await p.evaluate(() => __mf.S.tokens[0].art)) === t0.art);

// --- monster template + fallback dev→schnell
mode = 'devFails';
await p.click('#ptClose');
await p.evaluate(() => { __mf.S.sel = __mf.S.tokens[1].id; __mf.commit(); });
await p.click('#tbPortrait');
await p.fill('#ptDesc', 'small green-skinned humanoid with big pointed ears and a rusty scimitar');
await p.click('#ptGen');
await p.waitForFunction(() => /saved on this phone|Could not/.test(document.getElementById('ptStatus').textContent), null, { timeout: 10000 });
const tm = await p.evaluate(() => { const t = __mf.S.tokens[1]; return { art: t.art, model: t.artModel }; });
check('fallback: dev failed → schnell used', tm.model === 'fal-ai/flux/schnell' && /^idb:/.test(tm.art || ''));
const monReq = falCalls.filter((c) => c.url.includes('flux/schnell')).pop();
check('monster template used', /Creature token: a Goblin, small green-skinned/.test(JSON.parse(monReq.body).prompt));

// --- both fail → error, icon kept
mode = 'allFail';
await p.fill('#ptDesc', 'a different goblin');
await p.evaluate(() => { delete __mf.S.tokens[1].art; });
await p.click('#ptGen');
await p.waitForFunction(() => /Could not generate/.test(document.getElementById('ptStatus').textContent), null, { timeout: 10000 });
check('both models fail → error shown, icon kept', /Could not generate/.test(await p.textContent('#ptStatus')) && (await p.evaluate(() => !__mf.S.tokens[1].art)));
mode = 'ok';
await p.click('#ptClose');

// --- export / import roundtrip
await p.evaluate(() => { __mf.S.tokens[0].art = __mf.S.tokens[0].art; });
// give monster a portrait again from cache path (generate)
await p.evaluate(() => { __mf.S.sel = __mf.S.tokens[1].id; __mf.commit(); });
await p.click('#tbPortrait'); await p.click('#ptGen');
await p.waitForFunction(() => /saved on this phone|cache|Could not/.test(document.getElementById('ptStatus').textContent), null, { timeout: 10000 });
await p.click('#ptClose');
const session = await p.evaluate(async () => JSON.stringify(await DM.Portraits.buildSession()));
const sj = JSON.parse(session);
const artHashes = await p.evaluate(() => __mf.S.tokens.map((t) => t.art));
check('export: session has portraits as base64', sj.k === 'mapforge-session' && sj.portraits.length >= 2 && sj.portraits.every((x) => typeof x.data === 'string' && x.data.length > 100));
check('export: tokens carry art refs', artHashes.filter(Boolean).length === 2 && artHashes.every((a) => !a || sj.portraits.some((x) => 'idb:' + x.hash === a)));
check('export: no fal key in session', !session.includes('test-key-123') && !session.includes('mapforge.portrait.key'));

// wipe portraits + maps, then import
await p.evaluate(() => new Promise((res) => { const r = indexedDB.deleteDatabase('mapforge-portraits'); r.onsuccess = r.onerror = r.onblocked = () => res(); }));
await p.evaluate(() => { const db = JSON.parse(localStorage.getItem('mapforge.v1')); for (const k in db.maps) db.maps[k].tokens = []; localStorage.setItem('mapforge.v1', JSON.stringify(db)); });
await p.reload(); await ready();
check('after wipe: portraits gone from IDB', (await p.evaluate(async () => (await DM.PortraitCache.all()).length)) === 0);
const imp = await p.evaluate(async (s) => DM.Portraits.importSessionText(s), session);
await p.waitForTimeout(500);
check('import: portraits restored to IDB', imp.ok && imp.portraits === sj.portraits.length && (await p.evaluate(async () => (await DM.PortraitCache.all()).length)) === sj.portraits.length);
const restored = await p.evaluate(() => __mf.S.tokens.map((t) => t.art || null));
check('import: current map tokens restored with art refs', restored.filter(Boolean).length === 2);
await p.evaluate(() => localStorage.setItem('mapforge.portrait.key.v1', 'test-key-123'));

// old session without portraits (plain mapforge.v1 db)
const oldDb = JSON.stringify({ maps: { 'cave|small|OLD1': { type: 'cave', size: 'small', seed: 'OLD1', t: 1, tokens: [{ id: 'a', kind: 'pc', name: 'Old Hero', color: '#2f6fd0', icon: 'shield', size: 'medium', x: 2, y: 2 }] } }, settings: {} });
const imp2 = await p.evaluate(async (s) => DM.Portraits.importSessionText(s), oldDb);
check('old session without portraits imports', imp2.ok && imp2.portraits === 0);
check('old session map stored', await p.evaluate(() => !!JSON.parse(localStorage.getItem('mapforge.v1')).maps['cave|small|OLD1']));
const bad = await p.evaluate(async () => DM.Portraits.importSessionText('not json'));
check('bad import file handled', bad.ok === false);

// reload → portraits decode from IDB and draw
await p.reload(); await ready();
await p.waitForTimeout(800);
const cHero2 = await centre(0);
check('reload: portrait drawn from IndexedDB (offline-capable)', cHero2[0] > 150 && cHero2[1] > 100 && cHero2[0] > cHero2[2] + 40);

// --- offline with key: generate blocked politely
await ctx.setOffline(true);
await p.evaluate(() => { __mf.S.sel = __mf.S.tokens[0].id; __mf.commit(); });
await p.click('#tbPortrait');
const gBefore = genCount();
await p.click('#ptGen');
await p.waitForTimeout(300);
check('offline: generate explains offline', /offline/i.test(await p.textContent('#ptStatus')) && genCount() === gBefore);
await p.click('#ptClose');
const cHero3 = await centre(0);
check('offline: saved portrait still drawn', cHero3[0] > 150 && cHero3[0] > cHero3[2] + 40);
await ctx.setOffline(false);

// --- no key at all: nothing breaks
await p.evaluate(() => localStorage.removeItem('mapforge.portrait.key.v1'));
await p.reload(); await ready();
await p.evaluate(() => { __mf.S.sel = __mf.S.tokens[1].id; __mf.commit(); });
await p.click('#tbPortrait'); await p.click('#ptGen'); await p.waitForTimeout(200);
check('no key after reload: explains key needed', /key is needed/i.test(await p.textContent('#ptStatus')));
await p.screenshot({ path: '/workspace/dnd-map-app/screenshots-portraits/portrait-sheet.png' });
await p.click('#ptClose');
await p.evaluate(() => { __mf.S.sel = null; __mf.commit(); });
await p.screenshot({ path: '/workspace/dnd-map-app/screenshots-portraits/map-with-portraits.png' });

check('no console errors', errs.length === 0);
if (errs.length) console.log(errs);
await b.close();
const fails = ok.filter((x) => !x[1]).length;
console.log(`\n${ok.length - fails}/${ok.length} passed`);
process.exit(fails ? 1 : 0);
