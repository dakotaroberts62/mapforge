/* MapForge – generated token portraits (extension module).
   Provider: fal.ai – primary fal-ai/flux/dev ($0.025/image), fallback fal-ai/flux/schnell ($0.003/image). Direct browser fetch (CORS).
   Key: pasted by the DM in Settings › Portraits, stored only on this device (see portrait-cache.js). No key is ever bundled.
   Cache: 256 px WebP/PNG blobs in IndexedDB keyed by sha256(styleVersion, model, seed, prompt); tokens reference them as t.art = "idb:<hash>".
   Drawing: DM.Portraits.paintFace(c, t, cx, cy, innerR) is the ONE hook called from tokens.js – restyle T5 there / here. */
(function (g) {
  'use strict';
  const DM = g.DM;
  const PC = DM.PortraitCache;
  const TAU = Math.PI * 2;
  const FAL = {
    primary: 'fal-ai/flux/dev', fallback: 'fal-ai/flux/schnell',
    run: 'https://fal.run/', authCheck: 'https://api.fal.ai/v1/models?limit=1',
  };
  const TOKEN_PX = 256;
  let U = null; // app api from DM.ext init

  /* ============================================================ image memory (decoded bitmaps) */
  const imgs = new Map();     // hash -> { state: 'loading'|'ok'|'fail', img }
  let bundledWaitHooked = false;
  const listeners = new Set();
  const notify = () => listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } });

  function decodeBlob(blob) {
    if (g.createImageBitmap) return createImageBitmap(blob).catch(() => decodeViaImg(blob));
    return decodeViaImg(blob);
  }
  function decodeViaImg(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob), im = new Image();
      im.onload = () => { URL.revokeObjectURL(url); resolve(im); };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
      im.src = url;
    });
  }
  function decodeUrl(url) {
    return new Promise((resolve) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = url;
    });
  }
  function loadHash(hash) {
    let e = imgs.get(hash);
    if (e) return e;
    e = { state: 'loading', img: null }; imgs.set(hash, e);
    PC.get(hash).then((rec) => (rec && rec.blob ? decodeBlob(rec.blob) : null)).then((img) => {
      e.state = img ? 'ok' : 'fail'; e.img = img; if (img) notify();
    }).catch(() => { e.state = 'fail'; });
    return e;
  }
  function loadBundled(name) {
    const key = 'bundled:' + name.toLowerCase();
    let e = imgs.get(key);
    if (e) return e;
    const it = PC.bundledFor(name);
    if (!it) {
      // manifest may still be loading: retry once it arrives
      if (!bundledWaitHooked) { bundledWaitHooked = true; PC.loadBundled().then(() => notify()); }
      return null;
    }
    e = { state: 'loading', img: null }; imgs.set(key, e);
    // it.data (data: URI) is inlined by tools/make-single.mjs so the file:// build can export PNGs (file:// <img> taints canvases)
    decodeUrl(it.data || it.url).then((img) => {
      e.state = img ? 'ok' : 'fail'; e.img = img; if (img) notify();
    }).catch(() => { e.state = 'fail'; });
    return e;
  }

  /* ============================================================ DRAW HOOK (called from tokens.js, inside the rings, before badges) */
  function paintFace(c, t, cx, cy, innerR) {
    let e = null;
    if (t && typeof t.art === 'string' && t.art.startsWith('idb:')) e = loadHash(t.art.slice(4));
    if ((!e || e.state === 'fail') && t && t.kind === 'monster' && t.name) e = loadBundled(t.name) || e;
    if (!e || e.state !== 'ok' || !e.img) return false; // not loaded / missing → caller draws the icon or initials
    const img = e.img, iw = img.width || img.naturalWidth, ih = img.height || img.naturalHeight;
    const side = Math.min(iw, ih);
    c.save();
    c.beginPath(); c.arc(cx, cy, innerR, 0, TAU); c.clip();
    c.drawImage(img, (iw - side) / 2, (ih - side) / 2, side, side, cx - innerR, cy - innerR, innerR * 2, innerR * 2);
    c.restore();
    return true;
  }

  /* redraw token canvases that app.js may skip (its signature does not include t.art) */
  function refreshCanvases() {
    if (!U) return;
    const S = U.S;
    document.querySelectorAll('#tokLayer .tok').forEach((el) => {
      const t = S.tokens.find((x) => x.id === el.dataset.id); if (!t) return;
      const c = el.querySelector('canvas'); if (!c) return;
      const x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
      DM.drawToken(x, t, 0, 0, c.width, { num: DM.tokenNum(S.tokens, t), dmHidden: !!t.hidden });
    });
    const lis = [...document.querySelectorAll('#tokList li')].filter((li) => li.querySelector('canvas'));
    lis.forEach((li, i) => {
      const c = li.querySelector('canvas');
      const t = S.tokens[i]; if (!t) return;
      const x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
      DM.drawToken(x, t, 0, 0, c.width, { num: DM.tokenNum(S.tokens, t) });
    });
    if (sheet.open) drawSheetPreview();
  }

  /* ============================================================ fal.ai */
  const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
  async function falGenerate(model, prompt, seed, key) {
    const res = await fetch(FAL.run + model, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Key ' + key },
      body: JSON.stringify({ prompt, image_size: 'square_hd', num_images: 1, seed, output_format: 'jpeg' }),
    });
    if (!res.ok) {
      let msg = ''; try { const j = await res.json(); msg = (j.detail && (typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail))) || j.message || ''; } catch (e) { /* ignore */ }
      const err = new Error(`fal ${model}: HTTP ${res.status}${msg ? ' – ' + String(msg).slice(0, 160) : ''}`); err.status = res.status; throw err;
    }
    const j = await res.json();
    const im = j && j.images && j.images[0];
    if (!im || !im.url) throw new Error(`fal ${model}: no image in response`);
    if (im.url.startsWith('data:')) { const r = await fetch(im.url); return { blob: await r.blob(), seed: j.seed }; }
    const r2 = await fetch(im.url);
    if (!r2.ok) throw new Error(`fal ${model}: could not download image (HTTP ${r2.status})`);
    return { blob: await r2.blob(), seed: j.seed };
  }
  // primary → fallback on error (auth errors are not retried on the fallback: the same key would fail again)
  async function generateWithFallback(prompt, seed, key) {
    try { const r = await falGenerate(FAL.primary, prompt, seed, key); return Object.assign(r, { model: FAL.primary }); }
    catch (e1) {
      if (e1.status === 401 || e1.status === 403) throw e1;
      try { const r = await falGenerate(FAL.fallback, prompt, seed, key); return Object.assign(r, { model: FAL.fallback, fellBack: e1.message }); }
      catch (e2) { throw new Error(`${e1.message}; fallback: ${e2.message}`); }
    }
  }
  const FACE_CY = 0.45; // face centre as a fraction of source height (T5 §2.3)
  async function toTokenBlob(srcBlob) {
    const bmp = await decodeBlob(srcBlob);
    const c = document.createElement('canvas'); c.width = c.height = TOKEN_PX;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    const iw = bmp.width, ih = bmp.height, side = Math.min(iw, ih);
    // T5 P5: square sources → plain centre crop (unchanged). Non-square → centre the crop on the face:
    // face centre ≈ 45 % of source height (T5 §2.3: eyes 38–42 %, face centre ~45 %), horizontally centred.
    let sx = (iw - side) / 2, sy = (ih - side) / 2;
    if (ih > iw) sy = Math.max(0, Math.min(ih - side, FACE_CY * ih - side / 2));
    x.drawImage(bmp, sx, sy, side, side, 0, 0, TOKEN_PX, TOKEN_PX);
    const blob = (type, q) => new Promise((res) => { try { c.toBlob(res, type, q); } catch (e) { res(null); } });
    let out = await blob('image/webp', 0.86);
    if (!out || out.type !== 'image/webp') out = await blob('image/png');
    if (!out) throw new Error('Could not encode the portrait');
    return out;
  }

  /* ============================================================ portrait sheet (token edit UI for portraits) */
  const sheet = { open: false, tokId: null, busy: false };
  let els = {};
  function buildUI() {
    if (document.getElementById('ptSheet')) return;
    const wrap = document.createElement('div'); wrap.id = 'ptSheet'; wrap.hidden = true;
    wrap.innerHTML = `
      <div class="sheet-card pt-card" role="dialog" aria-modal="true" aria-labelledby="ptTitle">
        <div class="sheet-head"><h2 id="ptTitle">Portrait</h2><button id="ptClose" class="chip" aria-label="Close">✕</button></div>
        <div class="sheet-body">
          <div class="pt-top">
            <canvas id="ptPrev" width="192" height="192"></canvas>
            <div class="pt-meta">
              <div id="ptName" class="pt-name"></div>
              <div id="ptSeed" class="note"></div>
              <div id="ptModel" class="note"></div>
            </div>
          </div>
          <label><span id="ptDescLabel">Character description</span>
            <textarea id="ptDesc" rows="3" maxlength="600" placeholder="e.g. weathered dwarf fighter with a braided red beard, dented steel helm and a blue cloak"></textarea></label>
          <div class="row tools">
            <button id="ptGen" class="primary">✨ Generate portrait</button>
            <button id="ptRemove">Remove portrait</button>
          </div>
          <div id="ptStatus" class="note" role="status" aria-live="polite"></div>
        </div>
        <div class="sheet-foot"><button id="ptDone" class="primary">Done</button></div>
      </div>`;
    document.body.appendChild(wrap);
    els = {
      wrap, prev: wrap.querySelector('#ptPrev'), name: wrap.querySelector('#ptName'), seed: wrap.querySelector('#ptSeed'), model: wrap.querySelector('#ptModel'),
      desc: wrap.querySelector('#ptDesc'), descLabel: wrap.querySelector('#ptDescLabel'), gen: wrap.querySelector('#ptGen'), rm: wrap.querySelector('#ptRemove'),
      status: wrap.querySelector('#ptStatus'),
    };
    wrap.querySelector('#ptClose').onclick = closeSheet;
    wrap.querySelector('#ptDone').onclick = closeSheet;
    wrap.onclick = (e) => { if (e.target === wrap) closeSheet(); };
    els.gen.onclick = onGenerate;
    els.rm.onclick = () => {
      const t = curTok(); if (!t) return;
      delete t.art; t.desc = els.desc.value.trim();
      U.commit(); setStatus('Portrait removed – showing the icon.'); updateSheet(); refreshCanvases();
    };
    els.desc.addEventListener('change', () => { const t = curTok(); if (t) { t.desc = els.desc.value.trim(); U.commit(); } });
  }
  const curTok = () => U && U.S.tokens.find((t) => t.id === sheet.tokId);
  function setStatus(msg, kind) { els.status.textContent = msg || ''; els.status.className = 'note' + (kind ? ' pt-' + kind : ''); }
  function keyHint() {
    if (!PC.getKey()) return 'No fal.ai key on this phone – add one in Settings › Portraits to generate. Tokens keep their icon until then.';
    if (isOffline()) return 'Offline – saved portraits still show; generating needs a connection.';
    return '';
  }
  function drawSheetPreview() {
    const t = curTok(); if (!t || !els.prev) return;
    const x = els.prev.getContext('2d'); x.clearRect(0, 0, 192, 192);
    DM.drawToken(x, t, 8, 8, 176, {});
  }
  function updateSheet() {
    const t = curTok(); if (!t) return;
    els.name.textContent = DM.tokenTitle(U.S.tokens, t) + (t.cls ? ' · ' + t.cls : '');
    els.descLabel.textContent = t.kind === 'monster' ? 'Monster description (optional – name is used)' : 'Character description';
    els.seed.textContent = t.artSeed != null ? 'Seed ' + t.artSeed + (t.artN ? ' · variation ' + t.artN : '') : 'Seed: derived from the description';
    els.model.textContent = t.art ? (t.artModel ? 'Model ' + t.artModel : 'Saved portrait') : 'No portrait – icon token';
    const has = !!t.art;
    els.gen.textContent = sheet.busy ? '⏳ Generating…' : has ? '🔁 Regenerate (new variation)' : '✨ Generate portrait';
    els.gen.disabled = sheet.busy;
    els.rm.hidden = !has;
    const hint = keyHint();
    if (hint && !sheet.busy) setStatus(hint, 'warn');
  }
  function openSheet(tokId) {
    buildUI();
    const t = U.S.tokens.find((x) => x.id === tokId); if (!t) return;
    sheet.open = true; sheet.tokId = tokId;
    els.desc.value = t.desc || (t.kind === 'pc' && t.cls ? t.cls : '');
    els.wrap.hidden = false;
    setStatus('');
    updateSheet(); drawSheetPreview();
  }
  function closeSheet() { sheet.open = false; els.wrap.hidden = true; }

  async function onGenerate() {
    const t = curTok(); if (!t || sheet.busy) return;
    const key = PC.getKey();
    if (!key) { setStatus('A fal.ai key is needed to generate portraits. Add it in Settings › Portraits (it stays on this phone).', 'warn'); return; }
    if (isOffline()) { setStatus('You are offline – connect to generate a portrait. Saved portraits still show.', 'warn'); return; }
    const desc = els.desc.value.trim();
    t.desc = desc;
    const kind = t.kind === 'monster' ? 'monster' : 'pc';
    const prompt = PC.buildPrompt(kind, t.name, desc);
    // first generation uses the derived seed; regenerate = next variation
    const n = t.art ? (t.artN || 0) + 1 : 0;
    const seed = await PC.deriveSeed(kind, desc || t.name, n);
    sheet.busy = true; updateSheet(); setStatus('Generating with FLUX dev…');
    try {
      // cache hit? (same style, prompt, seed, model) – no API call
      const kDev = await PC.cacheKey(prompt, FAL.primary, seed), kSchn = await PC.cacheKey(prompt, FAL.fallback, seed);
      let rec = (await PC.get(kDev)) || (await PC.get(kSchn));
      const fromCache = !!rec; let fellBack = '';
      if (!rec) {
        const r = await generateWithFallback(prompt, seed, key);
        const blob = await toTokenBlob(r.blob);
        const hash = await PC.cacheKey(prompt, r.model, seed);
        rec = { hash, blob, mime: blob.type, width: TOKEN_PX, prompt, styleVersion: PC.STYLE_VERSION, model: r.model, seed, created: Date.now() };
        await PC.put(rec);
        if (r.fellBack) fellBack = ' (FLUX dev failed, used schnell)';
      }
      t.art = 'idb:' + rec.hash; t.artSeed = seed; t.artN = n; t.artModel = rec.model;
      U.commit();
      const img = await decodeBlob(rec.blob).catch(() => null);
      if (img) imgs.set(rec.hash, { state: 'ok', img });
      refreshCanvases();
      setStatus(fromCache ? 'Loaded from this phone’s cache (no API call).' : 'Portrait saved on this phone' + fellBack + '.', fromCache ? 'ok' : fellBack ? 'warn' : undefined);
    } catch (e) {
      setStatus('Could not generate: ' + (e && e.message ? e.message : e) + '. The token keeps its icon.', 'err');
    } finally {
      sheet.busy = false; updateSheetKeepStatus();
    }
  }
  function updateSheetKeepStatus() { const s = els.status.textContent, k = els.status.className; updateSheet(); els.status.textContent = s; els.status.className = k; drawSheetPreview(); }

  /* ============================================================ settings: key + session export/import */
  let st = {};
  function buildSettings() {
    const anchor = document.getElementById('castStatus'); if (!anchor || document.getElementById('ptSettings')) return;
    const box = document.createElement('div'); box.id = 'ptSettings';
    box.innerHTML = `
      <h3>Portraits <span class="sub">(fal.ai · generated art)</span></h3>
      <label class="pt-keylbl" for="ptKey">fal.ai API key</label>
      <div class="row pt-keyrow">
        <input id="ptKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="paste your fal.ai key">
        <button id="ptKeyShow" class="chip" aria-pressed="false">Show</button>
      </div>
      <div class="row tools">
        <button id="ptKeySave" class="accent">Save key</button>
        <button id="ptKeyTest">Test key</button>
        <button id="ptKeyClear" class="danger">Clear key</button>
      </div>
      <div id="ptKeyStatus" class="note" role="status" aria-live="polite"></div>
      <p class="note">The key is stored <b>only on this phone</b> (browser storage). It is never uploaded anywhere except fal.ai, and never included in session exports.</p>
      <h3>Session <span class="sub">(maps, tokens &amp; portraits)</span></h3>
      <div class="row tools">
        <button id="ptExport">⬆ Export session</button>
        <button id="ptImport">⬇ Import session</button>
        <input id="ptImportFile" type="file" accept="application/json,.json" hidden>
      </div>
      <div id="ptSessionStatus" class="note" role="status" aria-live="polite"></div>`;
    anchor.parentNode.insertBefore(box, anchor.nextSibling);
    st = {
      key: box.querySelector('#ptKey'), show: box.querySelector('#ptKeyShow'), save: box.querySelector('#ptKeySave'), test: box.querySelector('#ptKeyTest'),
      clear: box.querySelector('#ptKeyClear'), status: box.querySelector('#ptKeyStatus'), exp: box.querySelector('#ptExport'), imp: box.querySelector('#ptImport'),
      file: box.querySelector('#ptImportFile'), sstatus: box.querySelector('#ptSessionStatus'),
    };
    const saved = PC.getKey();
    if (saved) { st.key.value = saved; setKeyStatus('Key saved on this phone.', 'ok'); }
    else setKeyStatus('No key saved – tokens use the built-in icons.');
    st.show.onclick = () => {
      const on = st.key.type === 'password'; st.key.type = on ? 'text' : 'password';
      st.show.textContent = on ? 'Hide' : 'Show'; st.show.setAttribute('aria-pressed', String(on));
    };
    st.save.onclick = () => {
      const k = PC.setKey(st.key.value);
      st.key.value = k;
      setKeyStatus(k ? 'Key saved on this phone.' : 'No key saved – tokens use the built-in icons.', k ? 'ok' : undefined);
      if (sheet.open) updateSheet();
    };
    st.clear.onclick = () => { PC.setKey(''); st.key.value = ''; setKeyStatus('Key cleared from this phone.'); if (sheet.open) updateSheet(); };
    st.test.onclick = testKey;
    st.exp.onclick = exportSession;
    st.imp.onclick = () => st.file.click();
    st.file.onchange = async () => { const f = st.file.files && st.file.files[0]; if (f) await importSessionText(await f.text()); st.file.value = ''; };
  }
  function setKeyStatus(msg, kind) { st.status.textContent = msg; st.status.className = 'note' + (kind ? ' pt-' + kind : ''); }
  async function testKey() {
    const k = st.key.value.trim();
    if (!k) { setKeyStatus('Paste a key first.', 'warn'); return; }
    if (isOffline()) { setKeyStatus('Offline – cannot test the key now.', 'warn'); return; }
    setKeyStatus('Testing…');
    try {
      const res = await fetch(FAL.authCheck, { method: 'GET', headers: { Authorization: 'Key ' + k } });
      if (res.ok) setKeyStatus('Key works (checked with fal.ai’s model list – no image generated).', 'ok');
      else if (res.status === 401 || res.status === 403) setKeyStatus('fal.ai rejected this key (HTTP ' + res.status + ').', 'err');
      else setKeyStatus('Unexpected response from fal.ai (HTTP ' + res.status + ').', 'warn');
    } catch (e) { setKeyStatus('Could not reach fal.ai: ' + (e && e.message ? e.message : e), 'err'); }
  }

  /* ============================================================ session export / import (portraits as base64) */
  const DBK = 'mapforge.v1';
  async function buildSession() {
    let db = { maps: {}, settings: {} };
    try { db = JSON.parse(localStorage.getItem(DBK)) || db; } catch (e) { /* ignore */ }
    const portraits = [];
    for (const r of await PC.all()) {
      if (!r || !r.blob) continue;
      portraits.push({ hash: r.hash, mime: r.mime || r.blob.type, width: r.width || TOKEN_PX, prompt: r.prompt, styleVersion: r.styleVersion, model: r.model, seed: r.seed, created: r.created, data: await PC.blobToB64(r.blob) });
    }
    return { k: 'mapforge-session', v: 1, exported: new Date().toISOString(), db, portraits };
  }
  async function exportSession() {
    try {
      const s = await buildSession();
      const blob = new Blob([JSON.stringify(s)], { type: 'application/json' });
      const name = 'mapforge-session-' + new Date().toISOString().slice(0, 10) + '.json';
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      st.sstatus.textContent = `Exported ${Object.keys(s.db.maps || {}).length} map(s) and ${s.portraits.length} portrait(s) to ${name}. The fal key is not included.`;
    } catch (e) { st.sstatus.textContent = 'Export failed: ' + (e && e.message); }
  }
  // Accepts the session format above, or an old plain mapforge.v1 database ({maps, settings}) without portraits.
  async function importSessionText(text) {
    let j;
    try { j = JSON.parse(text); } catch (e) { st.sstatus.textContent = 'Import failed: not a JSON file.'; return { ok: false }; }
    const db = j && j.k === 'mapforge-session' ? j.db : j;
    if (!db || typeof db !== 'object' || typeof db.maps !== 'object') { st.sstatus.textContent = 'Import failed: no maps found.'; return { ok: false }; }
    let cur = { maps: {}, settings: {} };
    try { cur = JSON.parse(localStorage.getItem(DBK)) || cur; } catch (e) { /* ignore */ }
    const merged = { maps: Object.assign({}, cur.maps, db.maps), settings: cur.settings || {} };
    try { localStorage.setItem(DBK, JSON.stringify(merged)); } catch (e) { st.sstatus.textContent = 'Import failed: storage full.'; return { ok: false }; }
    let n = 0;
    for (const p of (j && Array.isArray(j.portraits) ? j.portraits : [])) {
      if (!p || !p.hash || !p.data) continue;
      try {
        await PC.put({ hash: p.hash, blob: PC.b64ToBlob(p.data, p.mime), mime: p.mime || 'image/webp', width: p.width || TOKEN_PX, prompt: p.prompt, styleVersion: p.styleVersion, model: p.model, seed: p.seed, created: p.created });
        imgs.delete(p.hash); n++;
      } catch (e) { /* skip bad portrait */ }
    }
    // reload the current map's tokens from storage (same record format as before) and refresh the saved-maps list
    if (U) {
      try {
        const rec = merged.maps[`${U.S.type}|${U.S.size}|${U.S.seed}`];
        if (rec && Array.isArray(rec.tokens)) { U.S.tokens = rec.tokens; U.S.sel = null; }
        const sel = document.getElementById('saved');
        if (sel) {
          const TN = DM.TYPES || {}, SN = { small: 'Small', medium: 'Medium', large: 'Large' };
          const keys = Object.keys(merged.maps).sort((a, b) => (merged.maps[b].t || 0) - (merged.maps[a].t || 0));
          sel.innerHTML = '<option value="">Saved maps (tokens &amp; fog kept)…</option>' + keys.map((k) => {
            const m = merged.maps[k];
            return `<option value="${k}">${TN[m.type] || m.type} · ${SN[m.size] || m.size} · ${m.seed} — ${(m.tokens || []).length} token(s)</option>`;
          }).join('');
        }
        U.renderTokens();
      } catch (e) { /* ignore */ }
    }
    setTimeout(refreshCanvases, 300);
    st.sstatus.textContent = `Imported ${Object.keys(db.maps || {}).length} map(s) and ${n} portrait(s). Tokens without portraits use icons.`;
    return { ok: true, portraits: n };
  }

  /* ============================================================ extension wiring */
  function addTokBarButton() {
    const bar = document.getElementById('tokBar'); if (!bar || document.getElementById('tbPortrait')) return;
    const b = document.createElement('button'); b.id = 'tbPortrait'; b.textContent = '🎨 Portrait'; b.title = 'Generate or change this token’s portrait';
    b.onclick = () => { if (U && U.S.sel) openSheet(U.S.sel); };
    const done = document.getElementById('tbDone');
    bar.insertBefore(b, done || null);
  }

  DM.Portraits = {
    paintFace, refreshCanvases, openSheet, closeSheet, buildSession, importSessionText, generateWithFallback, toTokenBlob, FAL,
    onChange(f) { listeners.add(f); },
  };
  listeners.add(() => refreshCanvases());

  DM.ext = DM.ext || [];
  DM.ext.push({
    init(api) {
      U = api;
      PC.loadBundled().then(() => { if (PC.bundledFor && document.querySelector('#tokLayer .tok')) refreshCanvases(); });
      if (api.ROLE !== 'dm') return;
      addTokBarButton();
      buildSettings();
    },
  });
})(window);
