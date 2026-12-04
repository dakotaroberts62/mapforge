// MapForge – pre-generate the bundled common-monster portrait pack (NOT run as part of the build).
// Needs a fal.ai key in the FAL_KEY env var. Without it, the script prints instructions and exits without any network call.
//
//   FAL_KEY=... node tools/generate-monster-pack.mjs            # primary fal-ai/flux/dev, falls back to fal-ai/flux/schnell
//   FAL_KEY=... node tools/generate-monster-pack.mjs --model schnell
//   node tools/generate-monster-pack.mjs --dry-run               # lists the 30 monsters + prompts, no network, no key needed
//
// Output: art/monsters/<slug>.webp (256 px) + art/monsters/manifest.json (items: [{name, file, hash, seed, model}]).
// Existing files are skipped (no re-billing). Downscaling uses headless Chrome (playwright-core, already in tools/).
import fs from 'fs'; import path from 'path'; import vm from 'vm'; import crypto from 'crypto';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'art', 'monsters');
const STYLE_VERSION = 'mapforge-portrait-v1'; // must match js/portrait-cache.js

// ~30 common monsters (generic descriptions, no official art/trade dress)
const PACK = [
  ['Goblin', 'small green-skinned humanoid with big pointed ears, sly grin, crude leather armour and a rusty scimitar'],
  ['Kobold', 'small reptilian humanoid with a dog-like snout, tiny horns and a spear'],
  ['Orc', 'muscular grey-green humanoid with jutting lower tusks, scarred face and a heavy axe'],
  ['Hobgoblin', 'disciplined orange-red goblinoid soldier in chainmail with a longsword'],
  ['Bugbear', 'hulking hairy goblinoid with a bear-like snout and a spiked morningstar'],
  ['Gnoll', 'hyena-headed humanoid with a spotted mane and a spear'],
  ['Bandit', 'scruffy masked outlaw in a hooded cloak with a dagger'],
  ['Cultist', 'hooded figure in dark robes with a curved dagger, face half in shadow'],
  ['Guard', 'town guard in a kettle helm and padded armour holding a spear'],
  ['Skeleton', 'animated human skeleton with empty eye sockets, rusty sword and battered shield'],
  ['Zombie', 'shambling rotting corpse with torn clothes and grey-green skin'],
  ['Ghoul', 'gaunt undead with long claws, sunken eyes and sharp teeth'],
  ['Wolf', 'snarling grey wolf with yellow eyes'],
  ['Dire Wolf', 'huge black wolf with bristling fur and bared fangs'],
  ['Spider', 'large hairy spider with many glinting eyes'],
  ['Giant Spider', 'enormous hairy spider with dripping fangs'],
  ['Giant Rat', 'big mangy rat with yellow teeth and a long tail'],
  ['Bat', 'large bat with spread leathery wings'],
  ['Brown Bear', 'roaring brown bear rearing up'],
  ['Ogre', 'huge brutish giant with a heavy club and ragged hides'],
  ['Troll', 'lanky green giant with long arms, big nose and claws'],
  ['Owlbear', 'bear with an owl head, hooked beak and huge claws'],
  ['Harpy', 'bird-woman with feathered wings for arms and taloned feet'],
  ['Minotaur', 'bull-headed humanoid with horns and a greataxe'],
  ['Mimic', 'wooden treasure chest with a gaping toothy mouth and a long tongue'],
  ['Gelatinous Cube', 'translucent green cube of jelly with bones floating inside'],
  ['Gargoyle', 'stone winged demon statue with horns, crouched'],
  ['Wyvern', 'two-legged dragon with bat wings and a barbed tail'],
  ['Imp', 'tiny red fiend with bat wings, horns and a barbed tail'],
  ['Specter', 'translucent ghostly figure with hollow eyes and wispy robes'],
];

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',').map((x) => x.trim().toLowerCase()) : [];
const modelArg = args.includes('--model') ? args[args.indexOf('--model') + 1] : 'dev';
const MODELS = { dev: 'fal-ai/flux/dev', schnell: 'fal-ai/flux/schnell' };
const primary = MODELS[modelArg] || MODELS.dev;
const fallback = primary === MODELS.dev ? MODELS.schnell : null;

// reuse the exact prompt builder from the app
const ctx = { window: { DM: {} } }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'js/portrait-cache.js'), 'utf8'), ctx);
const PC = ctx.window.DM.PortraitCache;
if (PC.STYLE_VERSION !== STYLE_VERSION) throw new Error('style version mismatch with portrait-cache.js');

const slug = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

if (dry) {
  for (const [name, desc] of PACK) console.log(`${name}: ${PC.buildPrompt('monster', name, desc).slice(PC.STYLE_PREFIX.length + 1, PC.STYLE_PREFIX.length + 120)}…`);
  console.log(`\n${PACK.length} monsters. Dry run – nothing generated.`);
  process.exit(0);
}
// --sheet-only: rebuild the contact sheet from the files on disk; no key needed, no network.
if (args.includes('--sheet-only')) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
  await contactSheet(browser, manifest);
  await browser.close();
  process.exit(0);
}
const KEY = process.env.FAL_KEY;
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => { const k = process.env.FAL_KEY; let m = String(e && e.stack ? e.stack : e); if (k) m = m.split(k).join('[redacted]'); console.error(m); process.exit(1); });
if (!KEY) {
  console.error('FAL_KEY is not set. Set it (export FAL_KEY=...) and re-run to generate the pack. Nothing was generated.');
  process.exit(1);
}

// ---- budget guard (Dakota: hard cap $2 on the fal.ai account) ----
const PRICE = { 'fal-ai/flux/dev': 0.025, 'fal-ai/flux/schnell': 0.003 }; // USD per 1 MP image (fal model pages, Dec 2026)
const BUDGET = 2.0, MAX_CALLS = 60;
let calls = 0, estCost = 0, actualCost = 0, sawActual = false;
const scrub = (msg) => { let m = String(msg && msg.message ? msg.message : msg); if (KEY) m = m.split(KEY).join('[redacted]'); return m; };
function canAfford(model) {
  const next = estCost + PRICE[model];
  return calls < MAX_CALLS && next <= BUDGET + 1e-9;
}

async function falGen(model, prompt, seed) {
  if (!canAfford(model)) { const e = new Error(`budget guard: stopping before ${model} (calls ${calls}, est $${estCost.toFixed(3)})`); e.budget = true; throw e; }
  calls++; estCost += PRICE[model];
  const res = await fetch('https://fal.run/' + model, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Key ' + KEY },
    body: JSON.stringify({ prompt, image_size: 'square_hd', num_images: 1, seed, output_format: 'jpeg' }),
  });
  // some platforms report billed units in headers; use them if present
  for (const h of ['x-fal-cost', 'x-fal-billed-units', 'x-billing-cost']) {
    const v = res.headers.get(h); if (v && !isNaN(+v) && h === 'x-fal-cost') { actualCost += +v; sawActual = true; }
  }
  if (!res.ok) throw new Error(`${model}: HTTP ${res.status}`);
  const j = await res.json(); const im = j.images && j.images[0];
  if (!im || !im.url) throw new Error(`${model}: no image`);
  if (im.url.startsWith('data:')) return Buffer.from(im.url.slice(im.url.indexOf(',') + 1), 'base64');
  const r = await fetch(im.url); if (!r.ok) throw new Error(`${model}: image download HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
async function toWebp256(buf) {
  return Buffer.from(await page.evaluate(async (b64) => {
    const img = new Image(); img.src = 'data:image/jpeg;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    const s = Math.min(img.width, img.height);
    x.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
    return c.toDataURL('image/webp', 0.86).split(',')[1];
  }, buf.toString('base64')), 'base64');
}

const failures = [];
fs.mkdirSync(OUT, { recursive: true });
const manPath = path.join(OUT, 'manifest.json');
const manifest = fs.existsSync(manPath) ? JSON.parse(fs.readFileSync(manPath, 'utf8')) : { styleVersion: STYLE_VERSION, items: [] };
manifest.items = manifest.items || [];

for (const [name, desc] of PACK) {
  const file = slug(name) + '.webp', fp = path.join(OUT, file);
  if (fs.existsSync(fp) && manifest.items.some((i) => i.name === name)) { console.log('skip (exists):', name); continue; }
  if (only.length && !only.includes(name.toLowerCase())) continue;
  const prompt = PC.buildPrompt('monster', name, desc);
  const vary = args.includes('--vary') ? '|' + args[args.indexOf('--vary') + 1] : '';
  const seed = parseInt(sha(`${STYLE_VERSION}|monster|${name.toLowerCase()}${vary}`).slice(0, 8), 16) >>> 0;
  let buf, model = primary;
  try { buf = await falGen(primary, prompt, seed); }
  catch (e) {
    if (e.budget) { console.warn(scrub(e)); break; }
    if (!fallback) { failures.push(`${name}: ${scrub(e)}`); continue; }
    console.warn(`${name}: ${scrub(e)}; trying ${fallback}`); model = fallback;
    try { buf = await falGen(fallback, prompt, seed); }
    catch (e2) { if (e2.budget) { console.warn(scrub(e2)); break; } failures.push(`${name}: ${scrub(e)} / fallback ${scrub(e2)}`); continue; }
  }
  fs.writeFileSync(fp, await toWebp256(buf));
  const hash = sha(`${STYLE_VERSION}\n${model}\n${seed}\n${prompt}`);
  manifest.items = manifest.items.filter((i) => i.name !== name).concat([{ name, file, hash, seed, model }]);
  console.log('ok:', name, '→', file);
}
manifest.generated = manifest.items.length > 0;
manifest.styleVersion = STYLE_VERSION;
fs.writeFileSync(manPath, JSON.stringify(manifest, null, 2) + '\n');
// embedded copy for the single-file build (file:// blocks fetch of the .json)
fs.writeFileSync(path.join(OUT, 'manifest.js'), '/* portraits: bundled monster pack manifest (generated copy of art/monsters/manifest.json; lets the single-file build work from file:// where fetch is blocked) */\nwindow.DM_BUNDLED_MONSTER_MANIFEST = ' + JSON.stringify(manifest, null, 2) + ';\n');
console.log(`manifest: ${manifest.items.length} items`);
console.log(`API calls: ${calls} · estimated cost: $${estCost.toFixed(3)}${sawActual ? ` · reported cost: $${actualCost.toFixed(3)}` : ' · no billing figure reported by fal'}`);
if (failures.length) console.log('failures:\n  ' + failures.join('\n  '));

async function contactSheet(browser, manifest) {
  const items = manifest.items.filter((it) => fs.existsSync(path.join(OUT, it.file)));
  const cols = 6, cell = 180, label = 28, rows = Math.ceil(items.length / cols) || 1;
  const sheet = await browser.newPage({ viewport: { width: cols * cell, height: rows * (cell + label) } });
  const data = items.map((it) => ({ name: it.name, b64: fs.readFileSync(path.join(OUT, it.file)).toString('base64') }));
  const png = await sheet.evaluate(async ({ data, cols, cell, label }) => {
    const rows = Math.ceil(data.length / cols) || 1;
    const c = document.createElement('canvas'); c.width = cols * cell; c.height = rows * (cell + label);
    const x = c.getContext('2d'); x.fillStyle = '#14100c'; x.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < data.length; i++) {
      const img = new Image(); img.src = 'data:image/webp;base64,' + data[i].b64; await img.decode();
      const cx = (i % cols) * cell, cy = Math.floor(i / cols) * (cell + label);
      const r = cell * 0.44, mx = cx + cell / 2, my = cy + cell / 2;
      x.save(); x.beginPath(); x.arc(mx, my, r, 0, Math.PI * 2); x.clip(); x.drawImage(img, mx - r, my - r, r * 2, r * 2); x.restore();
      x.lineWidth = 5; x.strokeStyle = '#1a0b0b'; x.beginPath(); x.arc(mx, my, r, 0, Math.PI * 2); x.stroke();
      x.lineWidth = 2.5; x.strokeStyle = '#ff5a4a'; x.beginPath(); x.arc(mx, my, r - 4, 0, Math.PI * 2); x.stroke();
      x.fillStyle = '#fff4d6'; x.font = '600 18px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(data[i].name, mx, cy + cell + label / 2 - 2);
    }
    return c.toDataURL('image/png').split(',')[1];
  }, { data, cols, cell, label });
  const sheetPath = path.resolve(root, '..', 'dnd-map-app-planning', 'monster-pack-contact-sheet.png');
  fs.writeFileSync(sheetPath, Buffer.from(png, 'base64'));
  console.log('contact sheet:', sheetPath);
}

if (!args.includes('--no-sheet')) await contactSheet(browser, manifest);
await browser.close();

