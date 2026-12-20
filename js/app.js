/* MapForge – app shell: UI, pan/zoom, tokens, fog, TV/mirror/peek, sync */
(function (g) {
  'use strict';
  const DM = g.DM;
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const ROLE = qs.get('view') === 'player' || DM.Sync.isReceiver ? 'player' : 'dm';
  document.body.className = ROLE === 'player' ? 'role-player pv no-state' : 'role-dm';

  const vp = $('viewport'), stage = $('stage'), cMain = $('cMain'), cGrid = $('cGrid'), cFog = $('cFog'), tokLayer = $('tokLayer');
  DM.soft(cMain); DM.soft(cGrid); // phones: CPU-backed big layers (see render.js)
  const TYPE_NAMES = DM.TYPES;
  const SIZE_NAMES = { small: 'Small', medium: 'Medium', large: 'Large' };
  const PEEK_H = 64;

  const S = {
    type: 'dungeon', size: 'medium', seed: '', grid: true, names: true, autoReveal: true,
    tokens: [], fog: null, sel: null, brush: 'off', brushSize: 2, follow: false,
    mirror: false, peek: false,
  };
  let map = null, info = null, curKey = '';

  /* ------------------------------------------------------------ extensions (feature modules: decor, …)
     Modules push an object onto DM.ext before app.js loads. Optional hooks:
     init(api) · onMapLoad({map,info,rec,role}) · onModeChange({pv,mirror,peek}) · onSaveRecord(rec) · keepRecord()
     onBuildState(state) · onRemoteState(state) · onExport(ctx,info) · onPointerDown(p,e)→claim · onPointerMove(p,e)
     onPointerUp(p,e) · onTap(p,e)→consumed · onKey(e)→consumed */
  const EXT = DM.ext || (DM.ext = []);
  function ext(name, ...a) { for (const m of EXT) if (typeof m[name] === 'function') { try { m[name](...a); } catch (e) { console.error(e); } } }
  function extAny(name, ...a) { for (const m of EXT) if (typeof m[name] === 'function') { try { if (m[name](...a)) return m; } catch (e) { console.error(e); } } return null; }
  const view = { s: 1, x: 0, y: 0, user: false, fitS: 1, lock: false }; // lock = pan/zoom frozen (docked phone mirrored to a TV)
  let lastFollow = null;

  /* ------------------------------------------------------------ storage */
  const DBK = 'mapforge.v1';
  function dbGet() { try { return JSON.parse(localStorage.getItem(DBK)) || { maps: {}, settings: {} }; } catch (e) { return { maps: {}, settings: {} }; } }
  function dbSet(db) { try { localStorage.setItem(DBK, JSON.stringify(db)); } catch (e) { /* quota */ } }
  const keyOf = (t, s, seed) => `${t}|${s}|${seed}`;
  function saveSettings() {
    if (ROLE !== 'dm') return;
    const db = dbGet(); db.settings = { type: S.type, size: S.size, seed: S.seed, grid: S.grid, names: S.names, autoReveal: S.autoReveal }; dbSet(db);
  }
  function saveMap() {
    if (ROLE !== 'dm' || !map) return;
    const db = dbGet(), k = keyOf(S.type, S.size, S.seed);
    const hasFog = S.fog && (S.fog.on || DM.Fog.count(S.fog) > 0);
    if (!S.tokens.length && !hasFog && !extAny('keepRecord')) delete db.maps[k];
    else { const rec = db.maps[k] = { type: S.type, size: S.size, seed: S.seed, t: Date.now(), tokens: S.tokens, fog: { on: !!S.fog.on, rle: DM.Fog.encode(S.fog) } }; ext('onSaveRecord', rec); }
    const keys = Object.keys(db.maps).sort((a, b) => db.maps[b].t - db.maps[a].t);
    keys.slice(40).forEach((x) => delete db.maps[x]);
    dbSet(db); fillSaved();
  }
  function fillSaved() {
    const sel = $('saved'); if (!sel) return;
    const db = dbGet();
    const keys = Object.keys(db.maps).sort((a, b) => db.maps[b].t - db.maps[a].t);
    sel.innerHTML = '<option value="">Saved maps (tokens &amp; fog kept)…</option>' + keys.map((k) => {
      const m = db.maps[k];
      return `<option value="${k}">${TYPE_NAMES[m.type]} · ${SIZE_NAMES[m.size]} · ${m.seed} — ${m.tokens.length} token${m.tokens.length === 1 ? '' : 's'}</option>`;
    }).join('');
  }

  /* ------------------------------------------------------------ helpers */
  let toastT = 0;
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms || 2600);
  }
  const pv = () => ROLE === 'player' || (S.mirror && !S.peek);
  function updateModeClasses() {
    document.body.classList.toggle('pv', pv());
    document.body.classList.toggle('tv', S.mirror);
    document.body.classList.toggle('peeking', S.mirror && S.peek);
    $('peekBadge').hidden = !(S.mirror && S.peek);
    document.body.classList.toggle('nonames', !S.names);
    renderTokens();
    ext('onModeChange', { pv: pv(), mirror: S.mirror, peek: S.peek });
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const vpSize = () => { const r = vp.getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, t: r.top }; };

  /* ------------------------------------------------------------ view */
  function viewSane() { return Number.isFinite(view.s) && view.s > 0 && Number.isFinite(view.x) && Number.isFinite(view.y); }
  function applyView() {
    if (!viewSane() && info) { view.user = false; fit(); return; } // NaN / 0 / Infinity camera -> fit to screen
    stage.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.s})`;
  }
  function clampView() {
    if (!info) return;
    const { w, h } = vpSize(), m = 70;
    const mw = info.W * view.s, mh = info.H * view.s;
    view.x = Math.min(w - m, Math.max(m - mw, view.x));
    view.y = Math.min(h - m, Math.max(m - mh, view.y));
  }
  let fitRetry = 0;
  function fit(rect) {
    if (!info) return;
    const { w, h } = vpSize();
    if (w < 10 || h < 10) { if (fitRetry++ < 20) setTimeout(() => fit(rect), 120); return; } // viewport not laid out yet (Android toolbar / panel animation): try again, never leave a stale camera
    fitRetry = 0;
    let rx = 0, ry = 0, rw = info.W, rh = info.H;
    if (rect) { rx = rect.x0 * info.W; ry = rect.y0 * info.H; rw = (rect.x1 - rect.x0) * info.W; rh = (rect.y1 - rect.y0) * info.H; }
    const pad = ROLE === 'player' || S.mirror ? 1 : 0.97;
    view.fitS = Math.min(w / info.W, h / info.H) * pad;
    const s = Math.min(w / rw, h / rh) * pad;
    view.s = s; view.x = (w - rw * s) / 2 - rx * s; view.y = (h - rh * s) / 2 - ry * s;
    if (!rect) view.user = false;
    applyView();
  }
  function zoomAt(cx, cy, ns) {
    const min = view.fitS * 0.5, max = Math.max(view.fitS * 10, 1.5);
    ns = Math.min(max, Math.max(min, ns));
    const k = ns / view.s;
    view.x = cx - (cx - view.x) * k; view.y = cy - (cy - view.y) * k; view.s = ns; view.user = true;
    clampView(); applyView();
  }
  function followRect() {
    const { w, h } = vpSize();
    const x0 = Math.max(0, -view.x / view.s / info.W), y0 = Math.max(0, -view.y / view.s / info.H);
    const x1 = Math.min(1, (w - view.x) / view.s / info.W), y1 = Math.min(1, (h - view.y) / view.s / info.H);
    return { x0, y0, x1, y1 };
  }
  const LOCKK = 'mapforge.viewlock';
  function setViewLock(v, quiet) {
    view.lock = !!v; document.body.classList.toggle('viewlocked', view.lock);
    for (const id of ['btnLock', 'tvLock']) { const b = $(id); if (b) { b.setAttribute('aria-pressed', String(view.lock)); b.textContent = view.lock ? '🔒 View locked' : '🔓 Lock view'; } }
    try { localStorage.setItem(LOCKK, view.lock ? '1' : '0'); } catch (e) { /* ignore */ }
    if (!quiet) toast(view.lock ? 'View locked – pan & zoom frozen' : 'View unlocked');
  }
  function viewChanged() { applyView(); if (ROLE === 'dm' && S.follow) publish(); }
  function toCell(clientX, clientY) {
    const r = vp.getBoundingClientRect();
    return [(clientX - r.left - view.x) / view.s / info.cp, (clientY - r.top - view.y) / view.s / info.cp];
  }

  /* ------------------------------------------------------------ canvas guard (black-map protection)
     Android Chrome drops canvas backing stores once a page passes its canvas-memory limit: the map layers come back
     transparent and the dark stage shows through ("black map") while the tiny animation layer still draws.
     renderMap() renders with escalating fallbacks and checks the result; guardCheck() re-verifies after every load,
     when the tab comes back to the foreground, and on contextlost/contextrestored; recoverLayers() redraws everything. */
  const guardLog = [];
  function layerAlive(c) {
    try {
      if (!c || !c.width || !c.height) return false;
      const s = document.createElement('canvas'); s.width = 16; s.height = 9;
      const g = s.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, 16, 9);
      const d = g.getImageData(0, 0, 16, 9).data; let a = 0;
      for (let i = 3; i < d.length; i += 4) a += d[i];
      s.width = s.height = 0;
      return a / (16 * 9 * 255) > 0.5; // a drawn map is fully opaque; a dropped backing store is fully transparent
    } catch (e) { return true; } // can't tell -> assume fine
  }
  function freeCanvasMemory() {
    try { if (DM.paintedClearCache) DM.paintedClearCache(); if (DM.paintedReleasePool) DM.paintedReleasePool(); } catch (e) { /* ignore */ }
    try { if (DM.ShopsArt && DM.ShopsArt.clear) DM.ShopsArt.clear(); } catch (e) { /* ignore */ }
  }
  function lowerPxCap(f) {
    const cur = DM.pxCap || DM.pxBudget || (info ? info.W * info.H : 3.5e6);
    DM.pxCap = Math.max(0.8e6, Math.floor(cur * f));
    if (DM.lowMem) { try { localStorage.setItem('mapforge-pxcap', String(DM.pxCap)); } catch (e) { /* ignore */ } }
  }
  // attempt 0: normal render; 1: free all caches + smaller canvases; 2: classic renderer, smaller again. Never throws.
  function renderMap(m, first) {
    let inf = null;
    for (let attempt = first || 0; attempt < 3; attempt++) {
      try {
        if (attempt >= 1) { freeCanvasMemory(); lowerPxCap(attempt === 1 ? 0.6 : 0.6); console.warn('[mapforge] map layer was blank, redrawing smaller (attempt ' + attempt + ')'); }
        inf = (attempt === 2 && DM.renderClassic ? DM.renderClassic : DM.render)(m, { main: cMain, grid: cGrid });
        if (layerAlive(cMain)) return inf;
      } catch (e) { console.warn('[mapforge] render failed', e); }
    }
    if (inf) return inf;
    throw new Error('map could not be drawn');
  }
  // re-render the base layer after the map's tiles were edited (js/rooms.js): spinner, paint, refresh the layers that depend on it
  function rerender(why, cb) {
    if (!map) { cb && cb(); return; }
    $('loading').classList.add('on');
    setTimeout(() => {
      try { info = renderMap(map); layoutStage(); ext('onRecover', { map, info, role: ROLE, why: why || 'edit' }); drawFog(); renderTokens(); }
      catch (e) { console.error(e); toast('That change could not be drawn on this device'); }
      $('loading').classList.remove('on'); scheduleGuard(); cb && cb();
    }, 30);
  }
  function recoverLayers(why) {
    if (!map) return false;
    const now = Date.now(); while (guardLog.length && now - guardLog[0] > 15000) guardLog.shift();
    if (guardLog.length >= 3) return false; // don't thrash
    guardLog.push(now);
    try {
      note('recover: ' + why);
      freeCanvasMemory();
      info = renderMap(map, 1); layoutStage();
      ext('onRecover', { map, info, role: ROLE, why });
      drawFog(); renderTokens();
      toast('Map redrawn after the browser dropped it');
      return true;
    } catch (e) { console.error(e); return false; }
  }
  // the camera must leave the map on screen: not NaN/0, and the stage box must overlap the viewport
  function viewOk() {
    if (!viewSane()) return false;
    const v = vp.getBoundingClientRect(), r = stage.getBoundingClientRect();
    if (v.width < 10 || v.height < 10) return true;
    const ox = Math.min(v.right, r.right) - Math.max(v.left, r.left), oy = Math.min(v.bottom, r.bottom) - Math.max(v.top, r.top);
    return ox > 40 && oy > 40 && r.width > 40 && r.height > 20;
  }
  function note(m) { const a = DM.guardEvents || (DM.guardEvents = []); a.push(new Date().toLocaleTimeString() + ' ' + m); if (a.length > 8) a.shift(); }
  function guardCheck(why) {
    if (!map || !info || $('loading').classList.contains('on')) return true;
    attachGuard();
    if (!viewOk()) { note('camera off-screen/invalid (' + (why || '') + ') -> fit'); view.user = false; fit(); }
    if (layerAlive(cMain)) return true;
    note('map layer blank (' + (why || '') + ')');
    return recoverLayers(why || 'blank');
  }
  function attachGuard() {
    for (const c of document.querySelectorAll('#stage canvas')) {
      if (c.__guard) continue; c.__guard = true;
      c.addEventListener('contextlost', (ev) => { ev.preventDefault(); setTimeout(() => { if (c.width && !layerAlive(cMain)) recoverLayers('contextlost'); }, 400); });
      c.addEventListener('contextrestored', () => { setTimeout(() => guardCheck('contextrestored'), 50); if (c !== cMain) setTimeout(() => ext('onRecover', { map, info, role: ROLE, why: 'contextrestored' }), 60); });
    }
  }
  function scheduleGuard() { setTimeout(() => guardCheck('after-load'), 250); setTimeout(() => guardCheck('after-load'), 1800); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(() => guardCheck('visible'), 150); });
  window.addEventListener('pageshow', () => setTimeout(() => guardCheck('pageshow'), 150));
  DM.guard = { viewOk, alive: layerAlive, check: guardCheck, recover: recoverLayers, free: freeCanvasMemory };

  /* ------------------------------------------------------------ map load */
  let loadSeq = 0;
  function loadMap(type, size, seed, opts) {
    opts = opts || {};
    const mySeq = ++loadSeq;
    $('loading').classList.add('on');
    setTimeout(() => {
      if (mySeq !== loadSeq) return;
      try {
      map = DM.generate(type, size, seed);
      S.type = type; S.size = size; S.seed = map.seed; curKey = keyOf(type, size, map.seed);
      ext('onMapGenerated', { map, rec: ROLE === 'dm' ? dbGet().maps[curKey] || null : null, role: ROLE }); // drawn rooms are applied before the first render
      info = renderMap(map);
      layoutStage();
      S.fog = DM.Fog.create(map); S.tokens = []; S.sel = null;
      let rec = null;
      if (ROLE === 'dm') {
        rec = dbGet().maps[curKey] || null;
        if (rec) { S.tokens = rec.tokens || []; S.fog.on = !!(rec.fog && rec.fog.on); if (rec.fog) DM.Fog.decode(S.fog, rec.fog.rle); }
      }
      ext('onMapLoad', { map, info, rec, role: ROLE });
      drawFog(); renderTokens(); fit();
      $('loading').classList.remove('on');
      updateUI(); saveSettings();
      try { history.replaceState(null, '', `#t=${type}&s=${size}&seed=${encodeURIComponent(map.seed)}${DM.hashExtra ? DM.hashExtra() : ''}`); } catch (e) { /* file:// */ }
      publish(true);
      scheduleGuard();
      } catch (e) { console.error(e); $('loading').classList.remove('on'); toast('That map could not be drawn on this device - try a smaller size'); }
      if (opts.done) opts.done();
    }, 30);
  }
  function layoutStage() {
    const W = info.W, H = info.H;
    stage.style.width = W + 'px'; stage.style.height = H + 'px';
    for (const c of [cMain, cGrid, cFog]) { c.style.width = W + 'px'; c.style.height = H + 'px'; }
    cGrid.style.display = S.grid ? 'block' : 'none';
  }
  function drawFog() {
    if (!S.fog || !info) return;
    cFog.style.display = S.fog.on ? 'block' : 'none';
    if (S.fog.on) DM.Fog.draw(cFog, S.fog);
  }
  let fogRaf = 0;
  function fogDirty() { if (fogRaf) return; fogRaf = requestAnimationFrame(() => { fogRaf = 0; DM.Fog.draw(cFog, S.fog); renderTokens(); }); }

  /* ------------------------------------------------------------ tokens */
  const els = new Map();
  function tokenById(id) { return S.tokens.find((t) => t.id === id); }
  function monsterInFog(t) {
    if (!S.fog || !S.fog.on || t.kind === 'pc') return false;
    const cells = DM.sizeCells(t.size);
    const x0 = Math.floor(t.x), y0 = Math.floor(t.y);
    const x1 = Math.floor(t.x + Math.max(0.01, cells - 0.01)), y1 = Math.floor(t.y + Math.max(0.01, cells - 0.01));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (x >= 0 && y >= 0 && x < S.fog.w && y < S.fog.h && S.fog.cells[y * S.fog.w + x]) return false;
    }
    return true;
  }
  function renderTokens() {
    if (!info) return;
    const cp = info.cp, seen = new Set();
    S.tokens.forEach((t, i) => {
      seen.add(t.id);
      const cells = DM.sizeCells(t.size);
      let el = els.get(t.id);
      if (!el) {
        el = document.createElement('div'); el.className = 'tok'; el.dataset.id = t.id;
        el.appendChild(document.createElement('canvas'));
        const lb = document.createElement('div'); lb.className = 'tlabel'; el.appendChild(lb);
        tokLayer.appendChild(el); els.set(t.id, el);
      }
      const num = DM.tokenNum(S.tokens, t), title = DM.tokenTitle(S.tokens, t);
      const sig = [t.color, t.icon, t.label, t.size, num, t.hidden ? 1 : 0, t.kind, t.name, cp].join('|');
      if (el._sig !== sig) {
        el._sig = sig;
        const c = el.firstChild, px = Math.max(64, Math.round(cells * cp * 2));
        c.width = c.height = px;
        const x = c.getContext('2d'); x.clearRect(0, 0, px, px);
        DM.drawToken(x, t, 0, 0, px, { num, dmHidden: !!t.hidden });
        el.lastChild.textContent = title;
        el.lastChild.style.fontSize = Math.round(cp * 0.46) + 'px';
      }
      el.style.left = t.x * cp + 'px'; el.style.top = t.y * cp + 'px';
      el.style.width = el.style.height = cells * cp + 'px';
      el.style.zIndex = String(10 + (6 - Math.round(cells)) * 2 + (S.sel === t.id ? 30 : 0));
      el.classList.toggle('hid', !!t.hidden);
      el.classList.toggle('foghid', monsterInFog(t));
      el.classList.toggle('sel', S.sel === t.id && !pv());
    });
    for (const [id, el] of els) if (!seen.has(id)) { el.remove(); els.delete(id); }
    renderTokList(); renderTokBar();
  }
  function renderTokBar() {
    const t = tokenById(S.sel), bar = $('tokBar');
    if (!t || pv() || S.mirror) { bar.hidden = true; return; }
    bar.hidden = false;
    const szName = (DM.TOKEN_SIZES.find((x) => x[0] === t.size) || [])[1] || t.size;
    $('tokBarInfo').innerHTML = `<b></b> <span style="color:#a8997d"></span>`;
    $('tokBarInfo').firstChild.textContent = DM.tokenTitle(S.tokens, t);
    $('tokBarInfo').lastChild.textContent = ` ${t.cls ? t.cls + ' · ' : ''}${szName.split(' ')[0]}`;
    $('tbHide').textContent = t.hidden ? 'Reveal' : 'Hide';
    $('tbDup').style.display = t.kind === 'monster' ? '' : 'none';
  }
  function renderTokList() {
    const ul = $('tokList'); if (!ul) return;
    ul.innerHTML = '';
    if (!S.tokens.length) { ul.innerHTML = '<li class="empty">No tokens yet – add a character or monster</li>'; return; }
    for (const t of S.tokens) {
      const li = document.createElement('li');
      const c = document.createElement('canvas'); c.width = c.height = 72;
      DM.drawToken(c.getContext('2d'), t, 0, 0, 72, { num: DM.tokenNum(S.tokens, t) });
      const meta = document.createElement('div'); meta.className = 'meta';
      const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = DM.tokenTitle(S.tokens, t);
      const sb = document.createElement('div'); sb.className = 'sb';
      sb.textContent = `${t.kind === 'pc' ? 'Character' : 'Monster'}${t.cls ? ' · ' + t.cls : ''} · ${t.size}${t.hidden ? ' · hidden' : ''}`;
      meta.append(nm, sb);
      const eye = document.createElement('button'); eye.textContent = t.hidden ? '🙈' : '👁'; eye.title = t.hidden ? 'Reveal to players' : 'Hide from players'; eye.setAttribute('aria-label', eye.title);
      eye.onclick = (e) => { e.stopPropagation(); t.hidden = !t.hidden; commit(); };
      const rm = document.createElement('button'); rm.textContent = '✕'; rm.title = 'Remove'; rm.setAttribute('aria-label', 'Remove ' + nm.textContent);
      rm.onclick = (e) => { e.stopPropagation(); removeToken(t.id); };
      li.append(c, meta, eye, rm);
      li.onclick = () => { S.sel = t.id; renderTokens(); };
      ul.appendChild(li);
    }
  }
  function commit() { if (ROLE === 'dm') ext('onTokensCommit', S.tokens); saveMap(); renderTokens(); publish(); }
  function removeToken(id) {
    S.tokens = S.tokens.filter((t) => t.id !== id);
    if (S.sel === id) S.sel = null;
    commit();
  }
  function overlap(a, ac, b, bc) { return a.x < b.x + bc && a.x + ac > b.x && a.y < b.y + bc && a.y + ac > b.y; }
  function placeToken(tok) {
    const cells = DM.sizeCells(tok.size), foot = Math.max(1, Math.ceil(cells));
    const { w, h, l, t } = vpSize();
    const [cx0, cy0] = toCell(l + w / 2, t + h / 2);
    const bx = Math.round(cx0 - foot / 2), by = Math.round(cy0 - foot / 2);
    let best = null;
    for (const gap of [1, 0]) {
      for (let r = 0; r < 60 && !best; r++) {
        for (let dy = -r; dy <= r && !best; dy++) for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = bx + dx, y = by + dy;
          if (x < 0 || y < 0 || x + foot > map.w || y + foot > map.h) continue;
          let ok = true;
          for (let yy = 0; yy < foot && ok; yy++) for (let xx = 0; xx < foot; xx++) if (!DM.walkable(map, x + xx, y + yy)) { ok = false; break; }
          if (!ok) continue;
          if (S.tokens.some((o) => overlap({ x: x - gap, y: y - gap }, foot + gap * 2, o, Math.max(1, DM.sizeCells(o.size))))) continue;
          best = { x, y }; break;
        }
      }
      if (best) break;
    }
    if (!best) {
      const spot = nearestFreeSpot(tok, [Math.max(0, Math.min(map.w - foot, bx)), Math.max(0, Math.min(map.h - foot, by))], foot, 1);
      if (spot) best = { x: spot[0], y: spot[1] };
    }
    tok.x = best ? best.x : Math.max(0, Math.min(map.w - foot, bx)); tok.y = best ? best.y : Math.max(0, Math.min(map.h - foot, by));
  }
  function addToken(spec) {
    const tok = Object.assign({ id: uid(), hidden: false, label: '', icon: '', cls: '' }, spec);
    if (tok.kind === 'monster') tok.seq = DM.nextSeq(S.tokens, tok.name);
    placeToken(tok);
    S.tokens.push(tok);
    revealAround(tok);
    return tok;
  }
  function revealAround(t) {
    if (!S.fog || !S.fog.on || !S.autoReveal || t.kind !== 'pc' || t.hidden) return;
    const c = DM.sizeCells(t.size);
    let n = 0;
    if (c <= 1) n = DM.Fog.paintLOS(S.fog, map, t.x + c / 2, t.y + c / 2, 6 + c / 2);
    else {
      const f = Math.ceil(c), x0 = Math.floor(t.x), y0 = Math.floor(t.y);
      for (let yy = 0; yy < f; yy++) for (let xx = 0; xx < f; xx++) n += DM.Fog.paintLOS(S.fog, map, x0 + xx + 0.5, y0 + yy + 0.5, 6);
    }
    if (n) fogDirty();
  }
  const snapV = (v, step) => Math.round(v / step) * step;
  function footWalkable(x, y, cells) {
    const f = Math.max(1, Math.ceil(cells)), x0 = Math.floor(x), y0 = Math.floor(y);
    for (let yy = 0; yy < f; yy++) for (let xx = 0; xx < f; xx++) if (!DM.walkable(map, x0 + xx, y0 + yy)) return false;
    return true;
  }
  // ---- no stacking: footprints may touch edge to edge but never overlap ------------------------------
  const EPS = 1e-6;
  const tokFoot = (t) => Math.max(1, Math.ceil(DM.sizeCells(t.size)));
  function tokHits(t, x, y, cells) {
    for (const o of S.tokens) {
      if (o === t || o.id === t.id) continue;
      const of = tokFoot(o);
      if (x < o.x + of - EPS && x + cells > o.x + EPS && y < o.y + of - EPS && y + cells > o.y + EPS) return true;
    }
    return false;
  }
  const tokFree = (t, x, y, cells) => footWalkable(x, y, cells) && !tokHits(t, x, y, cells);
  // Nearest walkable, unoccupied top-left position (half-cell steps for tiny) to `want`, searching outward in rings.
  function nearestFreeSpot(t, want, cells, step) {
    const maxX = map.w - cells, maxY = map.h - cells, R = 12;
    if (tokFree(t, want[0], want[1], cells) && want[0] <= maxX && want[1] <= maxY) return want;
    const seen = new Set(), cands = [];
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const x = snapV(want[0] + i * step, step), y = snapV(want[1] + j * step, step);
      const k = x + ',' + y;
      if (seen.has(k) || x < 0 || y < 0 || x > maxX || y > maxY) continue;
      seen.add(k);
      if (tokFree(t, x, y, cells)) cands.push([Math.hypot(x - want[0], y - want[1]), y, x]);
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    return [cands[0][2], cands[0][1]];
  }

  // If the token ended up overlapping another token or on a non-walkable cell: back to where the drag started, else nearest free spot.
  function settleToken(t) {
    const cells = tokFoot(t);
    if (tokFree(t, t.x, t.y, cells)) return;
    if (t._ox != null && tokFree(t, t._ox, t._oy, cells)) { t.x = t._ox; t.y = t._oy; }
    else {
      const spot = nearestFreeSpot(t, [t.x, t.y], cells, DM.sizeCells(t.size) < 1 ? 0.5 : 1);
      if (spot) { t.x = spot[0]; t.y = spot[1]; }
    }
    const el = els.get(t.id); if (el) { el.style.left = t.x * info.cp + 'px'; el.style.top = t.y * info.cp + 'px'; }
  }

  /* ------------------------------------------------------------ fog UI */
  function fogEnable(on) {
    S.fog.on = on;
    if (on && DM.Fog.count(S.fog) === 0) {
      const up = map.objs.find((o) => o.t === 'stairs' && o.kind === 'up');
      const pc = S.tokens.find((t) => t.kind === 'pc');
      if (pc) revealAround(pc);
      else if (up) DM.Fog.paintLOS(S.fog, map, up.x + 0.5, up.y + 0.5, 5.5);
      else {
        for (let r = 0; r < 20; r++) { const x = (map.w >> 1) + r, y = map.h >> 1; if (DM.walkable(map, x, y)) { DM.Fog.paintLOS(S.fog, map, x + 0.5, y + 0.5, 5.5); break; } }
      }
      for (const t of S.tokens) revealAround(t);
    }
    drawFog(); renderTokens(); saveMap(); updateUI(); publish();
  }
  const brushRadius = () => (S.brushSize === 1 ? 0.7 : S.brushSize * 0.85);
  const brushActive = () => S.fog && S.fog.on && S.brush !== 'off' && !pv();
  function paintAtPtr(p) {
    const [cx, cy] = toCell(p.x, p.y);
    let changed = 0;
    const px = p.lcx === undefined ? cx : p.lcx, py = p.lcy === undefined ? cy : p.lcy;
    const dist = Math.hypot(cx - px, cy - py), steps = Math.max(1, Math.ceil(dist / 0.4));
    for (let i = 1; i <= steps; i++) changed += DM.Fog.paint(S.fog, px + ((cx - px) * i) / steps, py + ((cy - py) * i) / steps, brushRadius(), S.brush === 'reveal');
    p.lcx = cx; p.lcy = cy;
    if (changed) { fogDirty(); publish(); }
  }

  /* ------------------------------------------------------------ pointers */
  const ptrs = new Map();
  let pinch = null, lastTap = { t: 0, x: 0, y: 0 };
  vp.addEventListener('pointerdown', (e) => {
    if (ROLE === 'player') {
      if (document.body.classList.contains('no-state')) {
        if (!(e.target.closest && e.target.closest('#waitRoom, #roomPill, #roomOverlay, #pvControls'))) goFullscreen();
        return;
      }
      if (e.target.closest && e.target.closest('#roomPill, #roomOverlay, #pvControls, #toast')) return;
      if (!info) return;
      try { vp.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      const p = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), type: 'pan', moved: false };
      ptrs.set(e.pointerId, p);
      const pans = [...ptrs.values()].filter((q) => q.type === 'pan');
      if (pans.length === 2) startPinch(pans);
      return;
    }
    if (e.target.closest('#tokBar,#trapBar,#toast')) return;
    if (!info) return;
    try { vp.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), type: 'pan', moved: false };
    ptrs.set(e.pointerId, p);
    const r = vp.getBoundingClientRect();
    if (S.mirror && ![...ptrs.values()].some((q) => q !== p && q.type === 'peek') && e.clientY > r.bottom - PEEK_H) {
      p.type = 'peek'; S.peek = true; updateModeClasses(); return;
    }
    const tokEl = e.target.closest && e.target.closest('.tok');
    const tok = tokEl && tokenById(tokEl.dataset.id);
    // a second finger while an extension (Draw tool) owns the first one: hand both fingers to pinch/pan instead
    for (const q of ptrs.values()) if (q !== p && q.type === 'ext') { try { if (q.ext.onPointerCancel) q.ext.onPointerCancel(q); } catch (x) { console.error(x); } q.type = 'pan'; q.moved = true; q.lx = q.x; q.ly = q.y; }
    const claim = !pv() && ptrs.size === 1 ? extAny('onPointerDown', p, e) : null;
    if (claim) { p.type = 'ext'; p.ext = claim; }
    else if (tok && !(pv() && (tok.hidden || monsterInFog(tok)))) {
      const [cx, cy] = toCell(e.clientX, e.clientY);
      p.type = 'token'; p.tok = tok; p.gx = cx - tok.x; p.gy = cy - tok.y; p.ox = tok.x; p.oy = tok.y; tok._ox = tok.x; tok._oy = tok.y;
      tokEl.classList.add('dragging');
    } else if (brushActive() && ![...ptrs.values()].some((q) => q !== p && q.type === 'pan')) {
      p.type = 'brush'; paintAtPtr(p);
    }
    const pans = [...ptrs.values()].filter((q) => q.type === 'pan');
    if (pans.length === 2) startPinch(pans);
  });
  function startPinch(pans) {
    const [a, b] = pans;
    pinch = { a, b, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, s0: view.s, x0: view.x, y0: view.y };
    a.moved = b.moved = true;
  }
  vp.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (!p.moved && Math.hypot(p.x - p.sx, p.y - p.sy) > 7) p.moved = true;
    if (p.type === 'token') {
      if (!p.moved) return;
      const t = p.tok, cells = DM.sizeCells(t.size), step = cells < 1 ? 0.5 : 1;
      const [cx, cy] = toCell(e.clientX, e.clientY);
      const nx = Math.max(0, Math.min(map.w - cells, snapV(cx - p.gx, step)));
      const ny = Math.max(0, Math.min(map.h - cells, snapV(cy - p.gy, step)));
      // only walkable footprints (DM.walkable) and never over another token; if the exact cell is blocked, slide along one axis
      const to = [[nx, ny], [nx, t.y], [t.x, ny]].find(([x, y]) => tokFree(t, x, y, cells));
      if (to && (to[0] !== t.x || to[1] !== t.y)) {
        if (t.kind === 'pc') { const cs = DM.sizeCells(t.size); (p.path || (p.path = [])).push([t.x, t.y, cs], [to[0], to[1], cs]); } // squares crossed, so traps are checked along the whole drag
        t.x = to[0]; t.y = to[1];
        const el = els.get(t.id); el.style.left = t.x * info.cp + 'px'; el.style.top = t.y * info.cp + 'px';
        publish();
      }
    } else if (p.type === 'brush') paintAtPtr(p);
    else if (p.type === 'ext') p.ext.onPointerMove && p.ext.onPointerMove(p, e);
    else if (p.type === 'pan' && !view.lock) {
      if (pinch && ptrs.has(pinch.a.id) && ptrs.has(pinch.b.id) && (p === pinch.a || p === pinch.b)) {
        const { a, b } = pinch, d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const r = vp.getBoundingClientRect();
        const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
        const min = view.fitS * 0.5, max = Math.max(view.fitS * 10, 1.5);
        const ns = Math.min(max, Math.max(min, pinch.s0 * (d / pinch.d0)));
        const k = ns / pinch.s0, ox = pinch.mx - r.left, oy = pinch.my - r.top;
        view.s = ns; view.x = mx - (ox - pinch.x0) * k; view.y = my - (oy - pinch.y0) * k; view.user = true;
        clampView(); viewChanged();
      } else if (!pinch) {
        view.x += p.x - p.lx; view.y += p.y - p.ly; view.user = true; clampView(); viewChanged();
      }
    }
    p.lx = p.x; p.ly = p.y;
  });
  function endPtr(e) {
    const p = ptrs.get(e.pointerId); if (!p) return;
    ptrs.delete(e.pointerId);
    if (pinch && (p === pinch.a || p === pinch.b)) pinch = null;
    const quick = performance.now() - p.t < 400;
    if (p.type === 'peek') { S.peek = false; updateModeClasses(); }
    else if (p.type === 'token') {
      const el = els.get(p.tok.id); if (el) el.classList.remove('dragging');
      if (!p.moved) {
        if (S.mirror && S.peek) { p.tok.hidden = !p.tok.hidden; commit(); toast(p.tok.hidden ? 'Hidden from players' : 'Revealed to players'); }
        else if (!pv()) { S.sel = S.sel === p.tok.id ? null : p.tok.id; renderTokens(); }
      } else {
        settleToken(p.tok); // safety net: never leave a token overlapping another / on an unwalkable cell
        revealAround(p.tok);
        if (p.tok.kind === 'pc' && p.path && DM.Traps && DM.Traps.checkPath) DM.Traps.checkPath(p.tok, p.path);
        commit();
      }
    } else if (p.type === 'brush') saveMap();
    else if (p.type === 'ext') { if (p.ext.onPointerUp) p.ext.onPointerUp(p, e); }
    else if (p.type === 'pan' && !p.moved && quick && e.type === 'pointerup') {
      const now = performance.now();
      if (!S.mirror && !pv() && extAny('onTap', p, e)) lastTap.t = 0;
      else if (now - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30) {
        const r = vp.getBoundingClientRect();
        if (view.lock) { toast('View is locked'); }
        else { if (view.s < view.fitS * 1.8) zoomAt(p.x - r.left, p.y - r.top, view.fitS * 3.2); else fit(); viewChanged(); }
        lastTap.t = 0;
      } else {
        lastTap = { t: now, x: p.x, y: p.y };
        if (S.mirror) showTvBar(); else if (S.sel) { S.sel = null; renderTokens(); }
      }
    }
  }
  vp.addEventListener('pointerup', endPtr);
  vp.addEventListener('pointercancel', endPtr);
  vp.addEventListener('wheel', (e) => {
    if (!info || (ROLE === 'player' && document.body.classList.contains('no-state'))) return;
    e.preventDefault();
    if (view.lock) return;
    const r = vp.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, view.s * Math.exp(-e.deltaY * 0.0015)); viewChanged();
  }, { passive: false });
  vp.addEventListener('contextmenu', (e) => e.preventDefault());

  /* ------------------------------------------------------------ mirror / fullscreen / wake lock */
  let wl = null;
  async function wakeLock() { try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wl = await navigator.wakeLock.request('screen'); } catch (e) { /* unsupported / denied */ } }
  function wakeRelease() { try { if (wl) wl.release(); } catch (e) { /* ignore */ } wl = null; }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (S.mirror || ROLE === 'player' || DM.Sync.count() > 0)) wakeLock(); });
  function goFullscreen() {
    const el = document.documentElement;
    const f = el.requestFullscreen || el.webkitRequestFullscreen;
    if (f && !document.fullscreenElement) {
      try {
        const r = f.call(el, { navigationUI: 'hide' });
        if (r && r.then) r.then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* ignore */ } }).catch(() => {});
      } catch (e) { /* ignore */ }
    }
    wakeLock();
    $('fsHint').style.display = 'none';
  }
  let tvBarT = 0;
  function showTvBar() {
    $('tvbar').hidden = false; $('tvSeed').textContent = `${TYPE_NAMES[S.type]} · ${S.seed}`;
    clearTimeout(tvBarT); tvBarT = setTimeout(() => { $('tvbar').hidden = true; }, 6000);
  }
  function enterMirror() {
    S.mirror = true; S.peek = false; S.sel = null;
    updateModeClasses(); goFullscreen();
    setTimeout(() => { fit(); }, 120);
    toast('Player view · hold the bottom edge to peek at DM info · tap for controls', 3200);
    updateUI();
  }
  function exitMirror() {
    S.mirror = false; S.peek = false; $('tvbar').hidden = true;
    try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) { /* ignore */ }
    try { screen.orientation.unlock(); } catch (e) { /* ignore */ }
    if (DM.Sync.count() === 0) wakeRelease();
    updateModeClasses(); setTimeout(() => fit(), 120); updateUI();
  }
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && S.mirror && S.fsWas) exitMirror(); S.fsWas = !!document.fullscreenElement; });
  g.addEventListener('resize', () => { if (!info) return; if (ROLE === 'player') { if (lastFollow) fit(lastFollow); else if (!view.user) fit(); else { clampView(); applyView(); } } else if (!view.user) fit(); else { clampView(); applyView(); } });
  g.addEventListener('orientationchange', () => setTimeout(() => g.dispatchEvent(new Event('resize')), 250));

  /* ------------------------------------------------------------ sync */
  let pubT = 0;
  function buildState() {
    const st = {
      k: 'state', v: 1, type: S.type, size: S.size, seed: S.seed, grid: S.grid, names: S.names, tokens: S.tokens,
      fog: { on: !!(S.fog && S.fog.on), rle: S.fog ? DM.Fog.encode(S.fog) : '' }, follow: S.follow && info ? followRect() : null,
    };
    ext('onBuildState', st);
    return st;
  }
  function publish(now) {
    if (ROLE !== 'dm' || !map) return;
    clearTimeout(pubT);
    pubT = setTimeout(() => DM.Sync.send(buildState()), now ? 0 : 35);
  }
  let lastFollowSig = '';
  function applyRemote(m) {
    if (m.k !== 'state') return;
    document.body.classList.remove('no-state');
    S.grid = m.grid; S.names = m.names; cGrid.style.display = S.grid ? 'block' : 'none';
    document.body.classList.toggle('nonames', !S.names);
    const key = keyOf(m.type, m.size, m.seed);
    const finish = (isNew) => {
      S.tokens = m.tokens || [];
      S.fog.on = m.fog.on; DM.Fog.decode(S.fog, m.fog.rle);
      drawFog(); renderTokens(); ext('onRemoteState', m);
      const prevFollow = lastFollow;
      lastFollow = m.follow;
      if (m.follow) {
        const fsig = JSON.stringify(m.follow);
        if (isNew || fsig !== lastFollowSig || !view.user) { lastFollowSig = fsig; fit(m.follow); view.user = false; }
      } else {
        lastFollowSig = '';
        if (isNew || !view.user || prevFollow && !view.user) fit();
      }
    };
    if (key !== curKey || !map) {
      $('loading').classList.add('on');
      setTimeout(() => {
        map = DM.generate(m.type, m.size, m.seed); curKey = key; S.type = m.type; S.size = m.size; S.seed = map.seed;
        ext('onMapGenerated', { map, rec: null, role: ROLE, state: m });
        try { info = renderMap(map); } catch (e) { console.error(e); } layoutStage();
        S.fog = DM.Fog.create(map); els.forEach((el) => el.remove()); els.clear();
        ext('onMapLoad', { map, info, rec: null, role: ROLE });
        cGrid.style.display = S.grid ? 'block' : 'none';
        finish(true); $('loading').classList.remove('on'); scheduleGuard();
        if (pending) { const p = pending; pending = null; applyRemote(p); }
      }, 20);
    } else if (!$('loading').classList.contains('on')) finish(false);
    else pending = m;
  }
  let pending = null;

  /* ------------------------------------------------------------ export */
  function exportPNG() {
    if (!info) return;
    if (DM.Rooms && DM.Rooms.dirty) { DM.Rooms.flush(exportPNG); return; } // rooms drawn a moment ago: finish the real repaint first
    const c = document.createElement('canvas'); c.width = info.W; c.height = info.H;
    const x = c.getContext('2d'); x.drawImage(cMain, 0, 0);
    ext('onExportBase', x, info); // drawn paths sit between the floor and the grid
    if (S.grid) x.drawImage(cGrid, 0, 0);
    ext('onExport', x, info);
    for (const t of S.tokens) {
      if (t.hidden || monsterInFog(t)) continue;
      const f = DM.sizeCells(t.size) * info.cp;
      DM.drawToken(x, t, t.x * info.cp, t.y * info.cp, f, { num: DM.tokenNum(S.tokens, t), label: S.names, title: DM.tokenTitle(S.tokens, t), cp: info.cp });
    }
    ext('onExportTop', x, info); // weather particles: a still frame above tokens, under the fog
    if (S.fog && S.fog.on) x.drawImage(cFog, 0, 0, info.W, info.H);
    const name = `dnd-${S.type}-${S.size}-${S.seed}.png`;
    c.toBlob(async (blob) => {
      if (!blob) { toast('Could not create PNG'); return; }
      const file = new File([blob], name, { type: 'image/png' });
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
      if (ios && navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
      }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('Saved ' + name + ' (what players see: no hidden tokens)', 3500);
    }, 'image/png');
  }

  /* ------------------------------------------------------------ token sheet */
  const sheet = { kind: 'pc', color: DM.COLORS[0], icon: '', size: 'medium', initEdited: false, monPick: null };
  function sampleToken() {
    const name = sheet.kind === 'pc' ? $('pcName').value.trim() || 'Hero' : $('moName').value.trim() || 'Monster';
    return { kind: sheet.kind === 'pc' ? 'pc' : 'monster', name, cls: sheet.kind === 'pc' ? $('pcClass').value.trim() : '', color: sheet.color, icon: sheet.icon, label: $('tkInit').value.trim(), size: sheet.size, hidden: false };
  }
  function drawPreview() {
    const c = $('prev'), x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
    const t = sampleToken();
    DM.drawToken(x, t, 8, 8, 176, {});
    $('initWrap').style.display = sheet.icon ? 'none' : '';
  }
  function buildSwatches() {
    const box = $('swatches'); box.innerHTML = '';
    DM.COLORS.forEach((col) => {
      const b = document.createElement('button'); b.className = 'swatch'; b.style.background = col; b.setAttribute('aria-label', 'Color ' + col);
      b.setAttribute('aria-pressed', String(sheet.color === col));
      b.onclick = () => { sheet.color = col; buildSwatches(); drawPreview(); };
      box.appendChild(b);
    });
  }
  function buildFaces() {
    const box = $('faces'); box.innerHTML = '';
    const mk = (key, label) => {
      const b = document.createElement('button'); b.className = 'face'; b.setAttribute('aria-pressed', String(sheet.icon === key)); b.title = label;
      if (key) {
        const c = document.createElement('canvas'); c.width = c.height = 60; const x = c.getContext('2d');
        x.scale(60 / 24, 60 / 24); x.fillStyle = '#eadfc8'; x.fill(new Path2D(DM.ICONS[key]), 'evenodd'); b.appendChild(c);
      } else { b.textContent = 'Abc'; b.style.fontWeight = '700'; }
      b.onclick = () => { sheet.icon = key; buildFaces(); drawPreview(); };
      box.appendChild(b);
    };
    mk('', 'Initials'); Object.keys(DM.ICONS).forEach((k) => mk(k, k));
  }
  function buildMonsterList() {
    const q = $('moSearch').value.trim().toLowerCase(), box = $('moList'); box.innerHTML = '';
    DM.MONSTERS.filter((m) => !q || m.name.toLowerCase().includes(q) || m.group.includes(q) || m.size.includes(q)).forEach((m) => {
      const b = document.createElement('button'); b.setAttribute('role', 'option'); b.setAttribute('aria-pressed', String(sheet.monPick === m.name));
      b.innerHTML = '<span class="l"><span class="dot"></span><span class="n"></span></span><span class="sz"></span>';
      b.querySelector('.dot').style.background = m.color; b.querySelector('.n').textContent = m.name; b.querySelector('.sz').textContent = m.size;
      b.onclick = () => {
        sheet.monPick = m.name; $('moName').value = m.name; sheet.color = m.color; sheet.icon = m.icon; sheet.size = m.size; $('tkSize').value = m.size;
        sheet.initEdited = false; $('tkInit').value = DM.initials(m.name);
        buildMonsterList(); buildSwatches(); buildFaces(); drawPreview();
        const sel = $('moList').querySelector('[aria-pressed=true]'); if (sel) sel.scrollIntoView({ block: 'nearest' });
      };
      box.appendChild(b);
    });
    if (!box.children.length) box.innerHTML = '<div class="note" style="padding:10px">No match – type a custom name below.</div>';
  }
  function openSheet(kind) {
    sheet.kind = kind; sheet.icon = ''; sheet.size = 'medium'; sheet.initEdited = false; sheet.monPick = null;
    $('sheet').hidden = false;
    $('sheetTitle').textContent = kind === 'pc' ? 'New character token' : 'New monster token';
    $('fPc').hidden = kind !== 'pc'; $('fMon').hidden = kind !== 'monster';
    $('sheetOk').textContent = 'Add token';
    if (kind === 'pc') {
      const used = new Set(S.tokens.filter((t) => t.kind === 'pc').map((t) => t.color));
      sheet.color = DM.COLORS.find((c) => !used.has(c)) || DM.COLORS[0];
      $('pcName').value = ''; $('pcClass').value = ''; $('tkInit').value = '';
    } else {
      $('moSearch').value = ''; $('moName').value = ''; $('moCount').value = '1'; $('moHidden').checked = false;
      sheet.color = '#b03a2e'; $('tkInit').value = '';
      buildMonsterList();
      const gob = [...$('moList').querySelectorAll('button')].find((b) => b.querySelector('.n').textContent === 'Goblin');
      if (gob) gob.click();
    }
    $('tkSize').value = sheet.size;
    buildSwatches(); buildFaces(); drawPreview();
  }
  function closeSheet() { $('sheet').hidden = true; }
  function submitSheet() {
    const t = sampleToken();
    if (sheet.kind === 'pc') {
      t.name = $('pcName').value.trim() || `Hero ${S.tokens.filter((x) => x.kind === 'pc').length + 1}`;
      addToken(Object.assign(t, { kind: 'pc', label: sheet.icon ? '' : $('tkInit').value.trim() || DM.initials(t.name) }));
    } else {
      const name = $('moName').value.trim() || 'Monster', n = parseInt($('moCount').value, 10) || 1;
      for (let i = 0; i < n; i++) addToken(Object.assign({}, t, { kind: 'monster', name, hidden: $('moHidden').checked, label: sheet.icon ? '' : $('tkInit').value.trim() || DM.initials(name) }));
    }
    closeSheet(); commit();
    toast('Token added. Drag it on the map; it snaps to the grid.');
  }

  /* ------------------------------------------------------------ panel / UI wiring */
  function setPressed(root, attr, val) { root.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === String(val)))); }
  function updateUI() {
    setPressed($('segType'), 'type', S.type); setPressed($('segSize'), 'size', S.size);
    if (document.activeElement !== $('seed')) $('seed').value = S.seed;
    $('stats').textContent = map ? `${map.w}×${map.h} squares · ${map.stats}` : '';
    $('btnGrid').setAttribute('aria-pressed', String(S.grid)); $('btnNames').setAttribute('aria-pressed', String(S.names));
    $('btnFog').setAttribute('aria-pressed', String(!!(S.fog && S.fog.on)));
    setPressed($('segBrush'), 'brush', S.brush); setPressed($('segBrushSize'), 'bs', S.brushSize);
    $('chkAutoReveal').checked = S.autoReveal; $('chkFollow').checked = S.follow;
    $('tvBrush').textContent = 'Brush (peek): ' + S.brush;
    const n = DM.Sync.count();
    $('btnCast').textContent = n ? '⏹ Stop casting' : '📡 Cast to TV';
    let msg;
    if (n) msg = `● Player view is live on ${n} screen${n > 1 ? 's' : ''}. This phone stays your DM view.`;
    else if (location.protocol === 'file:') msg = 'Casting needs the hosted (https) version of the app.';
    else if (!DM.Sync.castSupported) msg = 'Casting isn’t supported in this browser. Use Mirror mode, or open a Player window on an extended display.';
    else msg = DM.Sync.castAvailable ? 'Display found. Tap Cast to put the player view on it.' : 'Looks for wired/extended displays & Cast devices. Tap Cast to choose one.';
    $('castStatus').textContent = msg;
  }
  function newSeedMap() { loadMap(S.type, S.size, DM.randomSeed()); }
  function bind() {
    $('segType').onclick = (e) => { const b = e.target.closest('button'); if (b) loadMap(b.dataset.type, S.size, S.seed); };
    $('segSize').onclick = (e) => { const b = e.target.closest('button'); if (b) loadMap(S.type, b.dataset.size, S.seed); };
    $('btnNew').onclick = newSeedMap; $('tvNew').onclick = () => { newSeedMap(); showTvBar(); };
    const loadSeed = () => { const s = DM.normSeed($('seed').value); if (s) { $('seed').blur(); loadMap(S.type, S.size, s); } else toast('Type a seed first'); };
    $('btnLoad').onclick = loadSeed; $('seed').onkeydown = (e) => { if (e.key === 'Enter') loadSeed(); };
    $('seed').oninput = () => { const i = $('seed'), p = i.selectionStart; i.value = i.value.toUpperCase(); try { i.setSelectionRange(p, p); } catch (e) { /* ignore */ } };
    $('saved').onchange = (e) => { const k = e.target.value; if (!k) return; const [t, s, seed] = k.split('|'); loadMap(t, s, seed); e.target.value = ''; };
    // grid line strength: Light (old look) / Normal / Bold (default). Stored on this device; the night overlay sits above the grid, so at night the grid
    // is re-stroked in light lines with a dark halo (DM.gridNight) instead of the old CSS invert.
    function redrawGridLayer() { try { if (map && info && DM.redrawGridOnly) DM.redrawGridOnly(map, cGrid, info.cp); } catch (e) { console.warn(e); } }
    function syncGridNight() { const n = document.body.classList.contains('night'); if (n !== !!DM.gridNight) { DM.gridNight = n; redrawGridLayer(); } }
    function syncGridStrBtn() { const b = $('btnGridStr'); if (!b) return; const v = DM.gridStrength; b.textContent = 'Grid: ' + v[0].toUpperCase() + v.slice(1); b.setAttribute('aria-pressed', String(v !== 'light')); b.style.display = S.grid ? '' : 'none'; }
    function setGridStrength(v) { DM.setGridStrength(v); redrawGridLayer(); syncGridStrBtn(); }
    if ($('btnGridStr')) $('btnGridStr').onclick = () => { const a = DM.GRID_STRENGTHS; setGridStrength(a[(a.indexOf(DM.gridStrength) + 1) % a.length]); };
    syncGridStrBtn(); syncGridNight();
    const setGrid = (v) => { S.grid = v; cGrid.style.display = v ? 'block' : 'none'; syncGridStrBtn(); saveSettings(); updateUI(); publish(); };
    $('btnGrid').onclick = () => setGrid(!S.grid); $('tvGrid').onclick = () => { setGrid(!S.grid); showTvBar(); };
    const setNames = (v) => { S.names = v; document.body.classList.toggle('nonames', !v); saveSettings(); updateUI(); publish(); };
    $('btnNames').onclick = () => setNames(!S.names); $('tvNames').onclick = () => { setNames(!S.names); showTvBar(); };
    $('btnSave').onclick = exportPNG; $('btnFit').onclick = () => { if (view.lock) return toast('View is locked – unlock to fit'); fit(); viewChanged(); };
    $('btnLock').onclick = () => setViewLock(!view.lock); $('tvLock').onclick = () => { setViewLock(!view.lock); showTvBar(); };
    $('btnAddPc').onclick = () => openSheet('pc'); $('btnAddMon').onclick = () => openSheet('monster');
    $('sheetClose').onclick = closeSheet; $('sheetCancel').onclick = closeSheet; $('sheetOk').onclick = submitSheet;
    $('sheet').onclick = (e) => { if (e.target === $('sheet')) closeSheet(); };
    ['pcName', 'pcClass', 'moName', 'tkInit'].forEach((id) => { $(id).oninput = () => {
      if (id === 'tkInit') sheet.initEdited = true;
      if ((id === 'pcName' || id === 'moName') && !sheet.initEdited) $('tkInit').value = $(id).value.trim() ? DM.initials($(id).value) : '';
      if (id === 'moName') { sheet.monPick = null; buildMonsterList(); }
      drawPreview();
    }; });
    $('moSearch').oninput = buildMonsterList;
    $('tkSize').innerHTML = DM.TOKEN_SIZES.map((s) => `<option value="${s[0]}">${s[1]}</option>`).join('');
    $('tkSize').onchange = () => { sheet.size = $('tkSize').value; drawPreview(); };
    $('moCount').innerHTML = [1, 2, 3, 4, 5, 6, 8, 10].map((n) => `<option>${n}</option>`).join('');
    $('classList').innerHTML = DM.CLASSES.map((c) => `<option value="${c}">`).join('');
    // token bar
    $('tbHide').onclick = () => { const t = tokenById(S.sel); if (t) { t.hidden = !t.hidden; commit(); } };
    $('tbRemove').onclick = () => { if (S.sel) removeToken(S.sel); };
    $('tbDone').onclick = () => { S.sel = null; renderTokens(); };
    $('tbDup').onclick = () => { const t = tokenById(S.sel); if (!t) return; const c = addToken(Object.assign({}, t, { id: undefined })); S.sel = c.id; commit(); };
    // fog
    $('btnFog').onclick = () => fogEnable(!S.fog.on);
    $('btnRevealAll').onclick = () => { DM.Fog.fill(S.fog, 1); if (!S.fog.on) S.fog.on = true; drawFog(); renderTokens(); saveMap(); updateUI(); publish(); };
    $('btnHideAll').onclick = () => { DM.Fog.fill(S.fog, 0); S.fog.on = true; for (const t of S.tokens) revealAround(t); drawFog(); renderTokens(); saveMap(); updateUI(); publish(); };
    $('segBrush').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.brush = b.dataset.brush; if (S.brush !== 'off' && !S.fog.on) fogEnable(true); updateUI(); };
    $('tvBrush').onclick = () => { S.brush = { off: 'reveal', reveal: 'hide', hide: 'off' }[S.brush]; if (S.brush !== 'off' && !S.fog.on) fogEnable(true); updateUI(); showTvBar(); };
    $('segBrushSize').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.brushSize = parseInt(b.dataset.bs, 10); updateUI(); } };
    $('chkAutoReveal').onchange = (e) => { S.autoReveal = e.target.checked; saveSettings(); };
    // second screen
    $('btnCast').onclick = () => {
      if (DM.Sync.count()) { DM.Sync.stopCast(); toast('Casting stopped'); updateUI(); return; }
      if (location.protocol === 'file:' || !DM.Sync.castSupported) { toast('Casting needs Chrome over https (the hosted link). Try Mirror mode instead.', 4200); return; }
      DM.Sync.startCast().then(() => { toast('Player view sent to the TV'); publish(true); }).catch((err) => {
        toast(err && err.name === 'NotFoundError' ? 'No TV or display found. Use Mirror mode if your phone just mirrors.' : err && err.name === 'AbortError' ? 'Cast cancelled' : 'Could not start casting', 4200);
      });
    };
    $('btnPlayerWin').onclick = () => {
      const u = new URL(location.href); u.hash = ''; u.search = '?view=player';
      const w = g.open(u.toString(), 'mapforge-player', 'popup,width=1280,height=720');
      if (!w) toast('Pop-up blocked – allow pop-ups to open the player window'); else setTimeout(() => publish(true), 1200);
    };
    $('chkFollow').onchange = (e) => { S.follow = e.target.checked; publish(true); };
    $('btnMirror').onclick = enterMirror; $('btnMirror2').onclick = enterMirror; $('tvExit').onclick = exitMirror;
    $('panelToggle').onclick = () => { const p = $('panel'), c = p.classList.toggle('collapsed'); $('panelToggle').setAttribute('aria-expanded', String(!c)); setTimeout(() => { if (!view.user) fit(); }, 50); };
    $('tvbar').addEventListener('pointerdown', () => showTvBar());
    g.addEventListener('keydown', (e) => {
      if (/INPUT|SELECT|TEXTAREA/.test((e.target.tagName || ''))) return;
      if (extAny('onKey', e)) return;
      if (e.key === 'n') newSeedMap(); else if (e.key === 'g') $('btnGrid').click(); else if (e.key === 'm') (S.mirror ? exitMirror() : enterMirror());
      else if (e.key === 'f') { fit(); viewChanged(); } else if (e.key === 'Escape') { if (!$('sheet').hidden) closeSheet(); else if (S.mirror) exitMirror(); else { S.sel = null; renderTokens(); } }
      else if (e.key === ' ' && S.mirror) { S.peek = !S.peek; updateModeClasses(); e.preventDefault(); }
    });
    // PWA install
    let deferred = null;
    g.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('btnInstall').hidden = false; });
    $('btnInstall').onclick = async () => { if (!deferred) return; deferred.prompt(); try { await deferred.userChoice; } catch (e) { /* ignore */ } deferred = null; $('btnInstall').hidden = true; };
    g.addEventListener('appinstalled', () => { $('btnInstall').hidden = true; });
    DM.Sync.on('status', () => { updateUI(); if (DM.Sync.count()) wakeLock(); });
    DM.Sync.on('hello', () => publish(true));
  }

  // night on/off (also on the player/TV view, which never runs bind()) re-strokes the grid layer in light lines
  new MutationObserver(() => { const n = document.body.classList.contains('night'); if (n !== !!DM.gridNight) { DM.gridNight = n; try { if (map && info && DM.redrawGridOnly) DM.redrawGridOnly(map, cGrid, info.cp); } catch (e) { console.warn(e); } } }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  /* ------------------------------------------------------------ boot */
  function boot() {
    ext('init', { DM, ROLE, S, view, $, addToken, commit, vp, stage, tokLayer, get map() { return map; }, get info() { return info; }, toCell, saveMap, publish, toast, updateUI, renderTokens, pv, fit, rerender, fogDirty });
    if (ROLE === 'player') {
      // compact bottom-right zoom / fit / fullscreen controls (Sync puts the Room pill right beside them)
      const bar = document.createElement('div'); bar.id = 'pvControls';
      bar.innerHTML = `<button id="pvZoomOut" class="pv-map-btn" type="button" title="Zoom out" aria-label="Zoom out">−</button>` +
        `<button id="pvZoomIn" class="pv-map-btn" type="button" title="Zoom in" aria-label="Zoom in">+</button>` +
        `<button id="pvFit" class="pv-map-btn" type="button" title="Fit map to screen">Fit</button>` +
        `<button id="pvFs" class="pv-map-btn" type="button" title="Toggle full screen" aria-label="Toggle full screen">⛶</button>`;
      document.body.appendChild(bar);
      const pill = $('roomPill'); if (pill) bar.appendChild(pill);
      for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click']) bar.addEventListener(ev, (e) => e.stopPropagation());
      const zCenter = (factor) => { if (!info) return; const { w, h } = vpSize(); zoomAt(w / 2, h / 2, view.s * factor); };
      $('pvZoomIn').onclick = () => zCenter(1.25);
      $('pvZoomOut').onclick = () => zCenter(0.8);
      $('pvFit').onclick = () => { if (info) fit(); };
      $('pvFs').onclick = () => { if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (e) { /* ignore */ } } else goFullscreen(); };
      g.addEventListener('keydown', (e) => {
        if (/INPUT|SELECT|TEXTAREA/.test((e.target.tagName || ''))) return;
        const ov = $('roomOverlay'); if (ov && !ov.hidden) return;
        if (!info || document.body.classList.contains('no-state')) return;
        if (e.key === '+' || e.key === '=') { zCenter(1.25); e.preventDefault(); }
        else if (e.key === '-' || e.key === '_') { zCenter(0.8); e.preventDefault(); }
        else if (e.key === '0' || e.key === 'f' || e.key === 'F') { fit(); e.preventDefault(); }
        else if (e.key === 'ArrowLeft') { view.x += 80; view.user = true; clampView(); applyView(); e.preventDefault(); }
        else if (e.key === 'ArrowRight') { view.x -= 80; view.user = true; clampView(); applyView(); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { view.y += 80; view.user = true; clampView(); applyView(); e.preventDefault(); }
        else if (e.key === 'ArrowDown') { view.y -= 80; view.user = true; clampView(); applyView(); e.preventDefault(); }
      });
      DM.Sync.on('message', applyRemote);
      DM.Sync.initPlayer();
      wakeLock();
      if (!DM.Sync.isReceiver) $('fsHint').style.display = '';
      else $('fsHint').style.display = 'none';
      return;
    }
    bind();
    DM.Sync.initDM();
    let lk = null; try { lk = localStorage.getItem(LOCKK); } catch (e) { /* ignore */ }
    setViewLock(lk === '1', true);
    const db = dbGet(); const st = db.settings || {};
    if (st.grid === false) S.grid = false; if (st.names === false) S.names = false; if (st.autoReveal === false) S.autoReveal = false;
    document.body.classList.toggle('nonames', !S.names);
    const h = new URLSearchParams(location.hash.slice(1));
    let type = DM.TYPES[h.get('t')] ? h.get('t') : DM.TYPES[st.type] ? st.type : 'dungeon';
    let size = DM.SIZES[h.get('s')] ? h.get('s') : DM.SIZES[st.size] ? st.size : 'medium';
    let seed = h.get('seed') || '';
    if (!seed) seed = DM.randomSeed();
    fillSaved();
    loadMap(type, size, seed);
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      // a new service worker (= new build) takes over -> reload ONCE so the page runs the new code instead of the old one it started with
      let changes = navigator.serviceWorker.controller ? 1 : 0; // the first take-over of a never-controlled page (clients.claim) is not an update
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (changes++ === 0 || window.__swReloaded) return; window.__swReloaded = true;
        let last = 0; try { last = +sessionStorage.getItem('mapforge-swreload') || 0; sessionStorage.setItem('mapforge-swreload', String(Date.now())); } catch (e) { /* ignore */ }
        if (Date.now() - last < 15000) return; // never loop
        note('new build took over -> reloading'); location.reload();
      });
      navigator.serviceWorker.register('sw.js', { scope: './' }).then((reg) => {
        const upd = () => { try { reg.update(); } catch (e) { /* ignore */ } };
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') upd(); });
        setInterval(upd, 30 * 60 * 1000);
      }).catch(() => {});
    }
  }
  g.__mf = { S, view, get map() { return map; }, get info() { return info; }, loadMap, addToken, commit, enterMirror, exitMirror, fit, applyRemote, buildState, fogEnable, tokenById, ext: EXT };
  boot();
})(window);
