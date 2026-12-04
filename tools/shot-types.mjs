// node tools/shot-types.mjs <outdir> [size] [seed]  – one PNG per map type, demo party on
import { chromium } from 'playwright-core';
import fs from 'fs';
const [out = '/tmp/shots', size = 'medium', seed = 'ABC123'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await (await b.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 })).newPage();
const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await p.goto('http://localhost:8765/'); await p.waitForFunction(() => !document.getElementById('loading').classList.contains('on'));
await p.evaluate(() => localStorage.clear());
for (const t of ['dungeon', 'cave', 'forest', 'town']) {
  await p.evaluate(([t, s, seed]) => __mf.loadMap(t, s, seed), [t, size, seed]);
  await p.waitForFunction(() => !document.getElementById('loading').classList.contains('on')); await p.waitForTimeout(300);
  await p.evaluate(() => { __mf.S.tokens.length = 0; }); await p.click('#btnDemoParty', { force: true }); await p.waitForTimeout(200);
  await p.screenshot({ path: `${out}/${t}-${size}.png` });
}
console.log('errors', errs); await b.close();
