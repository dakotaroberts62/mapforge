// Stale-build regression: node tools/test-sw.mjs   (copies the app to a temp dir, serves it, and "ships" new builds into it)
// Proves: a new build is used on the very next load (network-first code, no 2nd-visit lag), a page that is already open picks the new
// service worker up and reloads itself, the build label matches sw.js CACHE, and Reset app clears the worker + caches.
import { chromium } from 'playwright-core';
import { spawn } from 'child_process';
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync('/tmp/mf-swtest-');
fs.cpSync(root, tmp, { recursive: true, filter: (f) => !/\/(node_modules|\.git|anim-clips)(\/|$)|\/screenshots[^/]*(\/|$)/.test(f) });
const PORT = 8871 + Math.floor(Math.random() * 100);
const srv = spawn('node', [path.join(tmp, 'tools/serve.mjs'), String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const URL = `http://localhost:${PORT}/`;
let fails = 0; const check = (n, ok, x = '') => { if (!ok) fails++; console.log(ok ? 'PASS' : 'FAIL', n, x); };
const ship = (v) => { // pretend a new release was deployed
  const d = path.join(tmp, 'js/diag.js'); fs.writeFileSync(d, fs.readFileSync(d, 'utf8').replace(/DM\.BUILD = '[^']+'/, `DM.BUILD = '${v}'`));
  const s = path.join(tmp, 'sw.js'); fs.writeFileSync(s, fs.readFileSync(s, 'utf8').replace(/const CACHE = 'mapforge-[^']+'/, `const CACHE = 'mapforge-${v}'`));
};
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true });
const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const ready = () => p.waitForFunction(() => window.__mf && window.__mf.info && !document.getElementById('loading').classList.contains('on'), null, { timeout: 30000 });
const build = () => p.evaluate(() => window.DM.BUILD);
const active = async (v) => p.waitForFunction(async (v) => { const k = await caches.keys(); return !!navigator.serviceWorker.controller && k.includes('mapforge-' + v) && k.length === 1; }, v, { timeout: 20000 });

ship('t-1'); await p.goto(URL); await ready(); await active('t-1');
check('build label shown next to Controls and equals the service-worker cache name', await p.evaluate(() => { const t = document.getElementById('buildTag'); return !!t && t.textContent === window.DM.BUILD && getComputedStyle(t).display !== 'none'; }) && (await build()) === 't-1');
const real = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/const CACHE = 'mapforge-([^']+)'/)[1], realB = fs.readFileSync(path.join(root, 'js/diag.js'), 'utf8').match(/DM\.BUILD = '([^']+)'/)[1];
check(`repo: DM.BUILD (${realB}) matches sw.js CACHE (mapforge-${real})`, real === realB);

// A. new release while the page is open: the new worker installs, takes over, the page reloads itself into the new build
ship('t-2');
await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
await p.waitForFunction(() => window.DM && window.DM.BUILD === 't-2', null, { timeout: 25000 }).catch(() => {});
await ready();
check('open page: new service worker takes over and the page reloads into the new build (no manual refresh)', (await build()) === 't-2', await build());
await active('t-2');

// B. the "second visit" lag: ship another build and just open the page once - the first load must already be the new code
ship('t-3');
await p.waitForTimeout(16000); // outside the reload-loop guard window
await p.goto(URL); await ready();
check('fresh navigation after a deploy runs the NEW code immediately (network-first, not stale-while-revalidate)', (await build()) === 't-3', await build());
await p.waitForFunction(async () => (await caches.keys()).join() === 'mapforge-t-3', null, { timeout: 25000 }).catch(() => {});
await ready();
check('old caches are deleted, only the current build cache remains', await p.evaluate(async () => (await caches.keys()).join()) === 'mapforge-t-3');

// C. offline still works from the cache
await ctx.setOffline(true); await p.goto(URL).catch(() => {}); await p.waitForTimeout(1500);
check('offline: app still opens from the cache', await p.evaluate(() => !!window.__mf && !!window.__mf.info).catch(() => false));
await ctx.setOffline(false);

// D. diagnostics + Reset app
await p.goto(URL); await ready();
const panelCollapsedBefore = await p.evaluate(() => document.getElementById('panel').classList.contains('collapsed'));
await p.evaluate(() => document.getElementById('buildTag').click()); await p.waitForTimeout(1200);
const txt = await p.evaluate(() => (document.getElementById('diagTxt') || {}).textContent || '');
check('tapping the build label opens diagnostics (build, service worker, view, every layer) without toggling the panel', /build t-3/.test(txt) && /service worker: controlled=true/.test(txt) && /view: s=/.test(txt) && /cMain/.test(txt) && /cAnim/.test(txt) && (await p.evaluate(() => document.getElementById('panel').classList.contains('collapsed'))) === panelCollapsedBefore, txt.slice(0, 120));
await p.evaluate(() => window.DM.resetApp()); await ready(); await p.waitForTimeout(1500);
check('Reset app: reloads cleanly, worker re-registers, one cache', await p.evaluate(async () => !!window.__mf.info && (await caches.keys()).length === 1));
check('no console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
await b.close(); srv.kill(); fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
