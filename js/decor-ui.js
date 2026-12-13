/* MapForge – decorations UI: DM palette (place / rotate / move / remove), decor canvas layer, save + sync hooks.
 * Registers itself as an app extension (DM.ext); app.js calls the hooks. Engine: decor.js (DM.Decor). */
(function (g) {
  'use strict';
  const DM = g.DM, D = DM.Decor;
  const SKEY = 'mapforge.decor.v1';
  const REASON = {
    blocked: 'Props go on open floor – not on walls, rock, trees or water',
    door: 'Keep doorways clear',
    object: 'Something is already there',
    occupied: 'Something is already there',
    'out-of-bounds': 'That doesn’t fit on the map there',
  };
  const U = { api: null, items: [], edited: false, editing: false, tool: 'select', rot: 0, sel: null, canvas: null, auto: true, clearArm: 0, collapsedByUs: false };
  try { const s = JSON.parse(localStorage.getItem(SKEY) || '{}'); if (s.auto === false) U.auto = false; } catch (e) { /* no storage */ }
  const saveSetting = () => { try { localStorage.setItem(SKEY, JSON.stringify({ auto: U.auto })); } catch (e) { /* ignore */ } };
  const $ = (id) => document.getElementById(id);
  const selItem = () => U.items.find((i) => i.id === U.sel) || null;
  const cellOf = (p) => { const [x, y] = U.api.toCell(p.x, p.y); return [Math.floor(x), Math.floor(y)]; };

  /* ---------------------------------------------------------------- drawing */
  // light level per cell, sampled once per map from the painted map canvas (decor-art.js) so props share the floor's gloom
  function lightNow() {
    if (U.light === undefined) U.light = (DM.DecorArt && U.api && U.api.map && DM.DecorArt.lightSampler(U.api.map, document.getElementById('cMain'))) || null;
    return U.light;
  }
  // generated trees / bushes / boulders (js/trees.js) share this layer, drawn with the same decor art as drawn props
  const shown = (items) => (DM.Rooms && DM.Rooms.edits.length ? items.filter((it) => !DM.Rooms.hidden(it)) : items); // props on erased ground (js/rooms.js) are hidden
  const withGenerated = (items) => (DM.Trees && DM.Trees.active ? DM.Trees.items().concat(shown(items)) : shown(items));
  // the seeded auto layout is computed on the generated map (drawn rooms don't reshuffle it)
  const scatterBase = (m) => D.scatter(m && m._base ? Object.assign({}, m, { objs: m._baseObjs || m.objs, tiles: m._base, doors: m._baseDoors || m.doors, buildings: m._baseBuildings || m.buildings, newRooms: [], extraBuildings: [] }) : m);
  function redraw() {
    const info = U.api && U.api.info, c = U.canvas; if (!info || !c) return;
    if (c.width !== info.W || c.height !== info.H) { c.width = info.W; c.height = info.H; }
    c.style.width = info.W + 'px'; c.style.height = info.H + 'px';
    const x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
    D.draw(x, info.cp, withGenerated(U.items), { light: lightNow() });
    const it = U.editing && selItem();
    if (it) {
      const f = D.footprint(it.kind, it.rot), cp = info.cp, pad = cp * 0.06;
      x.save(); x.lineWidth = Math.max(2, cp * 0.09); x.strokeStyle = 'rgba(0,0,0,.75)';
      x.strokeRect(it.x * cp + pad, it.y * cp + pad, f.w * cp - pad * 2, f.h * cp - pad * 2);
      x.setLineDash([cp * 0.18, cp * 0.12]); x.lineWidth = Math.max(1.5, cp * 0.05); x.strokeStyle = '#ffd36b';
      x.strokeRect(it.x * cp + pad, it.y * cp + pad, f.w * cp - pad * 2, f.h * cp - pad * 2);
      x.restore();
    }
  }

  /* ---------------------------------------------------------------- state changes */
  function commit() { U.edited = true; U.api.saveMap(); U.api.publish(); redraw(); updateUI(); }
  function setItems(items, edited) { U.items = items; U.edited = edited; U.sel = null; redraw(); updateUI(); }
  function autoScatter() { const m = U.api.map; if (!m) return; U.items = scatterBase(m); U.sel = null; commit(); U.api.toast(`Scattered ${U.items.length} props (same seed = same layout)`); }
  function placeAt(kind, x, y) {
    const f = D.footprint(kind, U.rot);
    // centre multi-cell props on the tapped cell
    const r = D.place(U.api.map, U.items, kind, x - ((f.w - 1) >> 1), y - ((f.h - 1) >> 1), U.rot);
    if (!r.ok) { U.api.toast(REASON[r.reason] || 'Can’t place that there'); return; }
    U.sel = r.item.id; commit(); hint(`${D.KINDS[kind].name} placed · tap it again to rotate, drag to move`);
  }
  function rotateSel() {
    const it = selItem();
    if (!it) { U.rot = (U.rot + 1) % 4; updateUI(); hint(`New props face ${['north', 'east', 'south', 'west'][U.rot]}`); return; }
    const r = D.rotate(U.api.map, U.items, it, 1);
    if (!r.ok) { U.api.toast('No room to rotate it here'); return; }
    U.rot = it.rot; commit(); hint(`${D.KINDS[it.kind].name} rotated to ${it.rot * 90}°`);
  }
  function removeSel() { const it = selItem(); if (!it) return; D.remove(U.items, it); U.sel = null; commit(); }

  /* ---------------------------------------------------------------- edit mode */
  function startEdit() {
    const api = U.api; if (!api.map || api.pv()) return;
    U.editing = true; U.tool = U.tool === 'erase' ? 'select' : U.tool;
    api.S.brush = 'off'; api.S.sel = null; api.renderTokens(); api.updateUI();
    document.body.classList.add('decor-edit');
    const panel = $('panel');
    if (g.matchMedia && g.matchMedia('(orientation: portrait)').matches && panel && !panel.classList.contains('collapsed') && !g.matchMedia('(min-width:900px)').matches) { $('panelToggle').click(); U.collapsedByUs = true; }
    buildStrip(); updateUI(); redraw();
    hint(U.tool === 'select' ? 'Pick a prop below, then tap the map to place it' : null);
  }
  function stopEdit() {
    if (!U.editing) return;
    U.editing = false; U.sel = null;
    document.body.classList.remove('decor-edit');
    if (U.collapsedByUs && $('panel').classList.contains('collapsed')) $('panelToggle').click();
    U.collapsedByUs = false;
    updateUI(); redraw();
  }

  /* ---------------------------------------------------------------- UI */
  let hintUntil = 0, hintT = 0;
  function hint(msg) {
    const el = $('dtHint'); if (!el) return;
    clearTimeout(hintT);
    el.textContent = msg || toolHint();
    hintUntil = msg ? Date.now() + 3500 : 0;
    if (msg) hintT = setTimeout(() => { hintUntil = 0; el.textContent = toolHint(); }, 3500);
  }
  function toolHint() {
    if (U.tool === 'erase') return 'Eraser · tap props to remove them';
    if (U.tool === 'select') return selItem() ? `${D.KINDS[selItem().kind].name} selected · drag to move` : 'Pick a prop below, then tap the map';
    return `${D.KINDS[U.tool].name} · tap the map to place`;
  }
  function iconCanvas(kind, rot) {
    const c = document.createElement('canvas'); c.width = c.height = 80;
    D.drawIcon(c.getContext('2d'), kind, 80, rot); return c;
  }
  function buildStrip() {
    const box = $('dtStrip'), map = U.api.map; if (!box || !map) return;
    box.innerHTML = '';
    const tool = (key, label, glyph) => {
      const b = document.createElement('button'); b.className = 'dt-item dt-tool'; b.dataset.tool = key; b.setAttribute('aria-label', label);
      b.innerHTML = `<span class="dt-glyph">${glyph}</span><span class="dt-lbl">${label}</span>`; box.appendChild(b);
    };
    tool('select', 'Select', '✋'); tool('erase', 'Erase', '⌫');
    const theme = D.themeSet(map.type), order = D.themeOrder(map.type);
    const sep = (txt) => { const s = document.createElement('div'); s.className = 'dt-sep'; s.textContent = txt; box.appendChild(s); };
    sep(DM.TYPES[map.type] || 'Theme');
    order.forEach((k, i) => {
      if (i === theme.length) sep('All props');
      const b = document.createElement('button'); b.className = 'dt-item'; b.dataset.tool = k; b.setAttribute('aria-label', D.KINDS[k].name);
      b.appendChild(iconCanvas(k, 0));
      const l = document.createElement('span'); l.className = 'dt-lbl'; l.textContent = D.KINDS[k].name; b.appendChild(l);
      box.appendChild(b);
    });
    updateUI();
  }
  function updateUI() {
    const tray = $('decorTray'); if (!tray) return;
    tray.hidden = !U.editing;
    $('btnDecor').setAttribute('aria-pressed', String(U.editing));
    $('btnDecor').textContent = U.editing ? '✓ Done' : '🪑 Decorate';
    $('chkDecorAuto').checked = U.auto;
    $('decorCount').textContent = `${U.items.length} prop${U.items.length === 1 ? '' : 's'} on this map${U.edited ? ' · edited' : U.items.length ? ' · auto' : ''}`;
    if (!U.editing) return;
    tray.querySelectorAll('.dt-item').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === U.tool)));
    const it = selItem();
    $('dtDel').disabled = !it;
    $('dtRot').title = it ? 'Rotate selected prop 90°' : 'Rotate new props 90°';
    if (Date.now() > hintUntil) hint();
  }
  function buildPanel() {
    const list = $('tokList'); if (!list) return;
    const sec = document.createElement('div'); sec.id = 'decorSection';
    sec.innerHTML = `
      <h3>Decorations <span class="sub">(props sit under tokens)</span></h3>
      <div class="row tools">
        <button id="btnDecor" class="accent toggle">🪑 Decorate</button>
        <button id="btnDecorScatter" title="Replace props with the seeded auto layout">✨ Scatter</button>
        <button id="btnDecorClear">Clear</button>
      </div>
      <label class="check"><input type="checkbox" id="chkDecorAuto"> Auto-scatter props on new maps</label>
      <div class="note" id="decorCount"></div>`;
    list.after(sec);
    const tray = document.createElement('div'); tray.id = 'decorTray'; tray.hidden = true; tray.setAttribute('role', 'toolbar'); tray.setAttribute('aria-label', 'Decoration palette');
    tray.innerHTML = `
      <div class="dt-head">
        <div class="dt-hint" id="dtHint" aria-live="polite"></div>
        <button id="dtRot" aria-label="Rotate 90°"><span id="dtRotIco" class="dt-rot">⟳</span></button>
        <button id="dtDel" aria-label="Remove selected prop">🗑</button>
        <button id="dtDone" class="primary">Done</button>
      </div>
      <div class="dt-strip" id="dtStrip"></div>`;
    $('viewport').appendChild(tray);
    // keep taps on the tray from reaching the map
    tray.addEventListener('pointerdown', (e) => e.stopPropagation());
    $('btnDecor').onclick = () => (U.editing ? stopEdit() : startEdit());
    $('dtDone').onclick = stopEdit;
    $('dtRot').onclick = rotateSel;
    $('dtDel').onclick = removeSel;
    $('dtStrip').onclick = (e) => {
      const b = e.target.closest('.dt-item'); if (!b) return;
      U.tool = b.dataset.tool; if (U.tool === 'erase') U.sel = null;
      hint(); updateUI(); redraw();
    };
    $('btnDecorScatter').onclick = autoScatter;
    $('btnDecorClear').onclick = () => {
      const b = $('btnDecorClear');
      if (Date.now() - U.clearArm > 3000) { U.clearArm = Date.now(); b.textContent = 'Tap again'; setTimeout(() => { b.textContent = 'Clear'; }, 3000); return; }
      U.clearArm = 0; b.textContent = 'Clear'; U.items = []; U.sel = null; commit();
    };
    $('chkDecorAuto').onchange = (e) => {
      U.auto = e.target.checked; saveSetting();
      // an untouched map follows the setting right away; edited maps keep their props
      if (!U.edited && U.api.map) { U.items = U.auto ? scatterBase(U.api.map) : []; U.sel = null; redraw(); U.api.publish(); }
      updateUI();
    };
  }

  /* ---------------------------------------------------------------- app hooks */
  DM.ext = DM.ext || [];
  DM.ext.push({
    name: 'decor',
    init(api) {
      U.api = api;
      DM.decorItems = () => shown(U.items); // read-only access for night.js light sources
      const c = (U.canvas = document.createElement('canvas')); c.id = 'cDecor'; DM.soft(c);
      api.stage.insertBefore(c, api.tokLayer);
      if (api.ROLE === 'dm') buildPanel();
    },
    onMapLoad({ map, rec, role }) {
      U.sel = null; U.light = undefined;
      if (role !== 'dm') { U.items = []; U.edited = false; redraw(); return; }
      if (rec && rec.decor) setItems(D.decode(rec.decor), true);
      else setItems(U.auto ? scatterBase(map) : [], false);
      if (U.editing) buildStrip();
    },
    onRecover() { U.light = undefined; redraw(); },
    onModeChange({ pv, mirror }) { if ((pv || mirror) && U.editing) stopEdit(); },
    onSaveRecord(rec) { if (U.edited) rec.decor = D.encode(U.items); },
    keepRecord() { return U.edited; },
    onBuildState(st) { st.decor = D.encode(U.items); },
    onRemoteState(m) { U.items = D.decode(m.decor); redraw(); },
    onExport(ctx, info) { D.draw(ctx, info.cp, withGenerated(U.items), { light: lightNow() }); },
    onPointerDown(p) {
      if (!U.editing || U.tool === 'erase') return false;
      const it = selItem(); if (!it) return false;
      const [cx, cy] = U.api.toCell(p.x, p.y), f = D.footprint(it.kind, it.rot);
      if (cx < it.x || cy < it.y || cx >= it.x + f.w || cy >= it.y + f.h) return false;
      p.decor = { gx: cx - it.x, gy: cy - it.y, ox: it.x, oy: it.y };
      return true;
    },
    onPointerMove(p) {
      const it = selItem(); if (!it || !p.moved) return;
      const [cx, cy] = U.api.toCell(p.x, p.y);
      const nx = Math.round(cx - p.decor.gx), ny = Math.round(cy - p.decor.gy);
      if ((nx !== it.x || ny !== it.y) && D.move(U.api.map, U.items, it, nx, ny).ok) { redraw(); U.api.publish(); }
    },
    onPointerUp(p) {
      if (!p.moved) { rotateSel(); return; } // tap on the selected prop = rotate
      const it = selItem(); if (it && (it.x !== p.decor.ox || it.y !== p.decor.oy)) commit();
    },
    onTap(p) {
      if (!U.editing) return false;
      const [x, y] = cellOf(p), hit = D.itemAt(U.items, x, y);
      if (U.tool === 'erase') { if (hit) { D.remove(U.items, hit); commit(); } return true; }
      // a rug under the tap doesn't stop you placing a barrel on it
      if (U.tool === 'select' || (hit && !(D.layerOf(hit.kind) === 'floor' && D.layerOf(U.tool) === 'obj'))) {
        U.sel = hit ? hit.id : null; if (hit) U.rot = hit.rot;
        hint(hit ? `${D.KINDS[hit.kind].name} · tap again to rotate, drag to move` : null); updateUI(); redraw();
        return true;
      }
      placeAt(U.tool, x, y);
      return true;
    },
    onKey(e) {
      if (!U.editing) return false;
      if (e.key === 'Escape') { stopEdit(); return true; }
      if (e.key === 'r' || e.key === 'R') { rotateSel(); return true; }
      if (e.key === 'Delete' || e.key === 'Backspace') { removeSel(); return true; }
      return false;
    },
  });
  // small surface for tests / future modules
  DM.DecorUI = { state: U, commit, startEdit, stopEdit, autoScatter, redraw, rotateSel, removeSel, placeAt, setTool: (t) => { U.tool = t; updateUI(); } };
})(window);
