/* MapForge build id + on-device diagnostics.
   - DM.BUILD is shown next to "Controls" so you can see which build a phone is really running (it must match sw.js CACHE).
   - Tap that label (or open the page with #debug) for a readout of layers / view / service worker / recent errors, plus
     "Redraw map" and "Reset app" (unregisters the service worker, clears its caches, reloads - the cure for a stuck old build). */
(function (g) {
  'use strict';
  const DM = (g.DM = g.DM || {});
  DM.BUILD = 'v1-23';
  const recent = (DM.recentLog = []);
  const keep = (k, a) => { try { recent.push(k + ' ' + [].map.call(a, (x) => (x && x.message) || (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ').slice(0, 200)); if (recent.length > 12) recent.shift(); } catch (e) { /* ignore */ } };
  for (const k of ['warn', 'error']) { const o = console[k].bind(console); console[k] = function () { keep(k, arguments); return o.apply(null, arguments); }; }
  g.addEventListener('error', (e) => keep('uncaught', [e.message]));
  g.addEventListener('unhandledrejection', (e) => keep('rejection', [e.reason]));

  const $ = (id) => document.getElementById(id);
  async function swInfo() {
    const out = { supported: 'serviceWorker' in navigator };
    if (!out.supported) return out;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      out.controlled = !!navigator.serviceWorker.controller;
      out.active = reg && reg.active ? reg.active.state : 'none'; out.waiting = !!(reg && reg.waiting); out.installing = !!(reg && reg.installing);
      out.caches = (await caches.keys()).join(',');
      const r = await fetch('sw.js', { cache: 'no-store' }); const m = /const CACHE = '([^']+)'/.exec(await r.text()); out.server = m ? m[1] : '?';
    } catch (e) { out.err = String(e.message || e); }
    return out;
  }
  function alphaOf(c) {
    try {
      if (!c || !c.width) return '-';
      const s = document.createElement('canvas'); s.width = 16; s.height = 9; const x = s.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, 16, 9);
      const d = x.getImageData(0, 0, 16, 9).data; let a = 0, l = 0; for (let i = 0; i < d.length; i += 4) { a += d[i + 3]; l += (d[i] + d[i + 1] + d[i + 2]) / 3; }
      return 'a' + (a / (144 * 255)).toFixed(2) + ' L' + Math.round(l / 144);
    } catch (e) { return 'err'; }
  }
  async function report() {
    const mf = g.__mf || {}, v = mf.view || {}, info = mf.info || {}, S = mf.S || {};
    const vp = $('viewport'), st = $('stage'), vr = vp && vp.getBoundingClientRect(), sr = st && st.getBoundingClientRect();
    const L = [];
    L.push(`build ${DM.BUILD}   page ${new Date().toLocaleTimeString()}`);
    const sw = await swInfo();
    L.push(`service worker: ${sw.supported ? `controlled=${sw.controlled} active=${sw.active} waiting=${sw.waiting} installing=${sw.installing}` : 'none'}`);
    L.push(`server build: ${sw.server || '?'}   cache: ${sw.caches || '-'}${sw.server && sw.server !== 'mapforge-' + DM.BUILD ? '   << OLD BUILD, tap Reset app' : '   (up to date)'}`);
    L.push(`device: ${innerWidth}x${innerHeight} @${devicePixelRatio} mem=${navigator.deviceMemory || '?'}GB lowMem=${DM.lowMem} budget=${DM.pxBudget} cap=${DM.pxCap}`);
    L.push(`UA: ${navigator.userAgent.slice(0, 120)}`);
    L.push(`map: ${S.type}/${S.size}/${S.seed}  ${info.W}x${info.H} cp=${info.cp}  fog=${S.fog ? S.fog.on : '?'}  night=${document.body.classList.contains('night')}  anim=${DM.Anim ? DM.Anim.mode : '-'}  grid=${S.grid}`);
    L.push(`view: s=${(+v.s).toFixed(3)} x=${Math.round(v.x)} y=${Math.round(v.y)} fitS=${(+v.fitS).toFixed(3)} user=${v.user}  transform=${st && st.style.transform}`);
    if (vr && sr) L.push(`viewport ${Math.round(vr.width)}x${Math.round(vr.height)}  stage on screen ${Math.round(sr.left)},${Math.round(sr.top)} ${Math.round(sr.width)}x${Math.round(sr.height)}`);
    L.push('layers (backing / css / display / pixels):');
    for (const c of document.querySelectorAll('#stage canvas')) {
      const cs = getComputedStyle(c);
      L.push(` ${c.id.padEnd(9)} ${c.width}x${c.height} / ${c.style.width || '-'} / ${cs.display} op${cs.opacity} / ${alphaOf(c)}`);
    }
    L.push('guard: ' + (DM.guardEvents || []).join(' | '));
    L.push('recent: ' + (recent.length ? '\n  ' + recent.join('\n  ') : 'none'));
    return L.join('\n');
  }
  async function show() {
    let box = $('diagBox');
    if (!box) {
      box = document.createElement('div'); box.id = 'diagBox';
      box.style.cssText = 'position:fixed;inset:8px;z-index:9999;background:rgba(8,6,4,.96);color:#e8dcc0;border:1px solid #c9a24a;border-radius:10px;padding:10px;font:11px/1.35 ui-monospace,Menlo,monospace;overflow:auto;white-space:pre-wrap;word-break:break-all';
      box.innerHTML = '<div id="diagBtns" style="position:sticky;top:0;display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px"></div><div id="diagTxt"></div>';
      document.body.appendChild(box);
      const add = (t, f) => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = 'padding:8px 10px;border-radius:8px;border:1px solid #c9a24a;background:#2a2012;color:#ffd36b;font:600 12px system-ui'; b.onclick = f; box.firstChild.appendChild(b); };
      add('Refresh', () => show());
      add('Redraw map', () => { try { DM.guard && DM.guard.recover('manual'); } catch (e) { /* ignore */ } setTimeout(show, 600); });
      add('Reset app', DM.resetApp);
      add('Close', () => box.remove());
    }
    box.querySelector('#diagTxt').textContent = 'Collecting…'; box.querySelector('#diagTxt').textContent = await report();
  }
  DM.resetApp = async () => {
    try { const rs = await navigator.serviceWorker.getRegistrations(); await Promise.all(rs.map((r) => r.unregister())); } catch (e) { /* ignore */ }
    try { const ks = await caches.keys(); await Promise.all(ks.map((k) => caches.delete(k))); } catch (e) { /* ignore */ }
    location.reload();
  };
  DM.diag = { show, report };

  (DM.ext = DM.ext || []).push({
    name: 'diag',
    init() {
      const t = $('panelTitle'); if (!t) return;
      const tag = document.createElement('span'); tag.id = 'buildTag'; tag.textContent = DM.BUILD; tag.setAttribute('role', 'button'); tag.title = 'Build version - tap for diagnostics';
      tag.style.cssText = 'margin-left:8px;padding:2px 7px;border-radius:9px;border:1px solid rgba(201,162,74,.5);color:#c9a24a;font:600 11px system-ui;opacity:.85';
      tag.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); show(); });
      t.appendChild(tag);
      if (/debug/.test(location.hash)) setTimeout(show, 800);
    },
  });
})(window);
