/* MapForge – Triggered traps (v1-33)
 *   - DM places classic D&D traps (Pit, Spike, Bear, Fire Rune, Poison Dart, Tripwire) with an optional note / DC.
 *   - Armed traps are visible to the DM (and Mirror peek) with a dashed amber/red marker, and completely invisible on the Player view.
 *   - When a PC token steps onto (or overlaps) an armed trap's square, it automatically triggers & reveals on both DM and Player views
 *     with revealed trap artwork, a brief pulse animation, and a toast. Monster tokens do NOT auto-trigger traps.
 *   - DM can tap any trap to manually Trigger / Re-arm / Remove it. Synced live, saved with maps, and revealed traps appear in Save PNG. */
(function (g) {
  'use strict';
  const DM = g.DM;
  const KINDS = [
    { id: 'pit',   name: 'Pit Trap',    icon: '🕳️' },
    { id: 'spike', name: 'Spike Trap',  icon: '🗡️' },
    { id: 'bear',  name: 'Bear Trap',   icon: '🪤' },
    { id: 'fire',  name: 'Fire Rune',   icon: '🔥' },
    { id: 'dart',  name: 'Poison Dart', icon: '🎯' },
    { id: 'trip',  name: 'Tripwire',    icon: '〰️' },
  ];
  const KIND_MAP = Object.fromEntries(KINDS.map((k) => [k.id, k]));
  const uid = () => 'tr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const ST = {
    api: null,
    traps: [],       // [{ id, kind, x, y, triggered, note }]
    placing: false,
    kind: 'pit',
    sel: null,
    layer: null,
    els: new Map(),
    collapsedByUs: false,
  };

  /* ---- crisp canvas artwork for each trap kind ---- */
  function drawArt(ctx, tr, ox, oy, size, armedDM) {
    const cx = ox + size / 2, cy = oy + size / 2, r = size * 0.44;
    ctx.save();
    if (armedDM) {
      // DM-only armed marker: translucent amber/red dashed square + badge
      const pad = size * 0.08;
      ctx.fillStyle = 'rgba(215, 72, 42, 0.24)';
      ctx.fillRect(ox + pad, oy + pad, size - pad * 2, size - pad * 2);
      ctx.strokeStyle = '#ff9f43';
      ctx.lineWidth = Math.max(2, size * 0.06);
      ctx.setLineDash([Math.max(4, size * 0.14), Math.max(3, size * 0.1)]);
      ctx.strokeRect(ox + pad, oy + pad, size - pad * 2, size - pad * 2);
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffe5b4';
      ctx.font = `700 ${Math.round(size * 0.46)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText((KIND_MAP[tr.kind] || KINDS[0]).icon, cx, cy + size * 0.02);
      ctx.restore();
      return;
    }
    // Triggered / revealed trap artwork (visible to players & PNG export)
    const k = tr.kind;
    if (k === 'pit') {
      const pad = size * 0.1;
      ctx.fillStyle = '#090706';
      ctx.fillRect(ox + pad, oy + pad, size - pad * 2, size - pad * 2);
      const gr = ctx.createRadialGradient(cx, cy, size * 0.06, cx, cy, size * 0.44);
      gr.addColorStop(0, '#000000'); gr.addColorStop(0.65, '#1b140d'); gr.addColorStop(1, '#4b3b2a');
      ctx.fillStyle = gr; ctx.fillRect(ox + pad, oy + pad, size - pad * 2, size - pad * 2);
      ctx.strokeStyle = '#8b6d47'; ctx.lineWidth = Math.max(2, size * 0.06);
      ctx.strokeRect(ox + pad, oy + pad, size - pad * 2, size - pad * 2);
      // jagged broken-edge planks
      ctx.strokeStyle = '#c49a6c'; ctx.lineWidth = Math.max(1.5, size * 0.035);
      ctx.beginPath();
      ctx.moveTo(ox + pad, oy + pad + size * 0.18); ctx.lineTo(ox + pad + size * 0.22, oy + pad + size * 0.12);
      ctx.moveTo(ox + size - pad, oy + size - pad - size * 0.16); ctx.lineTo(ox + size - pad - size * 0.24, oy + size - pad - size * 0.1);
      ctx.stroke();
    } else if (k === 'spike') {
      ctx.fillStyle = 'rgba(20,16,14,0.68)';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#b43e2d'; ctx.lineWidth = Math.max(1.5, size * 0.045); ctx.stroke();
      const pts = [[-0.22, -0.2], [0.22, -0.2], [0, 0.02], [-0.22, 0.24], [0.22, 0.24]];
      for (const [dx, dy] of pts) {
        const sx = cx + dx * size, sy = cy + dy * size, w = size * 0.09, h = size * 0.16;
        ctx.fillStyle = '#d7dee6'; ctx.beginPath();
        ctx.moveTo(sx, sy - h * 0.7); ctx.lineTo(sx + w, sy + h * 0.5); ctx.lineTo(sx - w, sy + h * 0.5); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#c93424'; ctx.beginPath();
        ctx.moveTo(sx, sy - h * 0.7); ctx.lineTo(sx + w * 0.45, sy - h * 0.1); ctx.lineTo(sx - w * 0.45, sy - h * 0.1); ctx.closePath(); ctx.fill();
      }
    } else if (k === 'bear') {
      ctx.fillStyle = 'rgba(24,18,14,0.55)'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#c2ccd6'; ctx.lineWidth = Math.max(2, size * 0.07);
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.76, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.76, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
      // teeth
      ctx.fillStyle = '#edf2f7';
      for (let i = -2; i <= 2; i++) {
        const tx = cx + i * size * 0.12;
        ctx.beginPath(); ctx.moveTo(tx - size * 0.04, cy - size * 0.08); ctx.lineTo(tx, cy + size * 0.03); ctx.lineTo(tx + size * 0.04, cy - size * 0.08); ctx.fill();
        ctx.beginPath(); ctx.moveTo(tx - size * 0.04, cy + size * 0.08); ctx.lineTo(tx, cy - size * 0.03); ctx.lineTo(tx + size * 0.04, cy + size * 0.08); ctx.fill();
      }
      ctx.strokeStyle = '#c83e2b'; ctx.lineWidth = Math.max(1.5, size * 0.04); ctx.strokeRect(cx - size * 0.1, cy - size * 0.1, size * 0.2, size * 0.2);
    } else if (k === 'fire') {
      const gr = ctx.createRadialGradient(cx, cy, size * 0.04, cx, cy, r * 1.05);
      gr.addColorStop(0, 'rgba(255,240,140,0.95)'); gr.addColorStop(0.5, 'rgba(255,110,24,0.85)'); gr.addColorStop(1, 'rgba(180,24,10,0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(cx, cy, r * 1.05, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = Math.max(1.5, size * 0.045);
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 3 - Math.PI / 2;
        const x1 = cx + Math.cos(ang) * r * 0.7, y1 = cy + Math.sin(ang) * r * 0.7;
        const x2 = cx + Math.cos(ang + (2 * Math.PI) / 3) * r * 0.7, y2 = cy + Math.sin(ang + (2 * Math.PI) / 3) * r * 0.7;
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    } else if (k === 'dart') {
      ctx.fillStyle = 'rgba(26, 46, 24, 0.72)'; ctx.beginPath(); ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#6fe05a'; ctx.lineWidth = Math.max(1.5, size * 0.05); ctx.stroke();
      for (const ang of [-0.5, 0.35, 1.9]) {
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
        ctx.strokeStyle = '#d7c9a6'; ctx.lineWidth = Math.max(1.5, size * 0.045);
        ctx.beginPath(); ctx.moveTo(-r * 0.65, 0); ctx.lineTo(r * 0.45, 0); ctx.stroke();
        ctx.fillStyle = '#7dff63'; ctx.beginPath();
        ctx.moveTo(r * 0.68, 0); ctx.lineTo(r * 0.35, -size * 0.07); ctx.lineTo(r * 0.35, size * 0.07); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    } else { // tripwire
      ctx.fillStyle = 'rgba(30,22,14,0.5)'; ctx.beginPath(); ctx.arc(cx, cy, r * 0.85, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#f2c14e'; ctx.lineWidth = Math.max(2, size * 0.055);
      ctx.beginPath(); ctx.moveTo(ox + size * 0.14, oy + size * 0.82); ctx.lineTo(ox + size * 0.86, oy + size * 0.18); ctx.stroke();
      ctx.strokeStyle = '#e0533c'; ctx.lineWidth = Math.max(1.5, size * 0.045);
      ctx.beginPath(); ctx.moveTo(ox + size * 0.22, oy + size * 0.22); ctx.lineTo(ox + size * 0.78, oy + size * 0.78); ctx.stroke();
      ctx.fillStyle = '#b98b56';
      ctx.beginPath(); ctx.arc(ox + size * 0.16, oy + size * 0.8, size * 0.08, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(ox + size * 0.84, oy + size * 0.2, size * 0.08, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // v1-34: triggered traps get a bold high-contrast ring + corner badge drawn OVER the token layer, so they stay unmistakable
  // even while the PC that set them off stands on the same square.
  const RING = { pit: '#ffb15a', spike: '#ff6a55', bear: '#e3ecf5', fire: '#ffc23a', dart: '#8dff6a', trip: '#ffd85a' };
  function drawRing(ctx, tr, ox, oy, size) {
    const col = RING[tr.kind] || '#ffb15a', cx = ox + size / 2, cy = oy + size / 2;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(8,5,3,.85)'; ctx.lineWidth = Math.max(3, size * 0.13);
    ctx.strokeRect(ox + size * 0.06, oy + size * 0.06, size * 0.88, size * 0.88);
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(2, size * 0.065);
    ctx.strokeRect(ox + size * 0.06, oy + size * 0.06, size * 0.88, size * 0.88);
    // corner badge with the trap icon
    const bx = ox + size * 0.8, by = oy + size * 0.2, br = size * 0.19;
    ctx.fillStyle = 'rgba(12,8,5,.92)'; ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.5, size * 0.04); ctx.stroke();
    ctx.font = `${Math.round(br * 1.25)}px system-ui, "Segoe UI Emoji", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff'; ctx.fillText((KIND_MAP[tr.kind] || KINDS[0]).icon, bx, by + br * 0.06);
    ctx.restore();
  }

  /* ---- CSS ---- */
  const CSS = `
#trapLayer{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none}
.trap{position:absolute;pointer-events:none}
.trap canvas{width:100%;height:100%;display:block;position:static!important}
body.pv .trap.armed{display:none}
.trap.sel::after{content:"";position:absolute;inset:-4%;border:2.5px solid #ffd36b;border-radius:8px;box-shadow:0 0 12px #ffd36b}
.trap.flash{animation:trapFlash 1.1s ease-out 2}
@keyframes trapFlash{0%{transform:scale(1);filter:brightness(1)}30%{transform:scale(1.22);filter:brightness(1.8) drop-shadow(0 0 14px #ff5a36)}100%{transform:scale(1);filter:brightness(1)}}
#trapTray{position:absolute;left:8px;right:8px;bottom:8px;z-index:26;background:rgba(24,18,13,.96);border:1px solid var(--accent);border-radius:14px;padding:8px 10px;display:flex;flex-direction:column;gap:7px;box-shadow:0 8px 24px rgba(0,0,0,.6)}
#trapTray[hidden]{display:none}
#trapTray .tt-head{display:flex;align-items:center;gap:6px}
#trapTray .tt-hint{flex:1;font-size:12.5px;color:var(--dim)}
#trapTray .tt-kinds{display:flex;gap:6px;overflow-x:auto;padding-bottom:2px}
#trapTray .tt-kinds button{flex:0 0 auto;min-height:38px;padding:0 10px;font-size:13px;white-space:nowrap}
#trapTray .tt-kinds button[aria-pressed=true]{background:#4a3513;border-color:var(--accent);color:var(--accent2);font-weight:700}
#trapTray .tt-note{min-height:36px;font-size:13px;padding:0 10px}
#trapBar{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);z-index:27;background:rgba(24,18,13,.96);border:1px solid var(--accent);border-radius:14px;padding:8px 10px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:center;max-width:94%;box-shadow:0 8px 24px rgba(0,0,0,.6)}
#trapBar[hidden]{display:none}
#trapBarInfo{font-size:13px;padding:0 4px}
#trapBar button{min-height:36px;padding:0 10px;font-size:13px}`;

  function ensureLayer() {
    const api = ST.api; if (!api) return null;
    if (!ST.layer) {
      ST.layer = document.createElement('div'); ST.layer.id = 'trapLayer';
      api.stage.insertBefore(ST.layer, api.tokLayer.nextSibling); // above the tokens (a PC standing on a triggered trap must not hide it), below the fog
    }
    return ST.layer;
  }

  function render() {
    const api = ST.api, info = api && api.info; if (!info) return;
    const layer = ensureLayer(); if (!layer) return;
    const cp = info.cp, seen = new Set();
    for (const tr of ST.traps) {
      seen.add(tr.id);
      let el = ST.els.get(tr.id);
      if (!el) {
        el = document.createElement('div'); el.className = 'trap'; el.dataset.id = tr.id;
        el.appendChild(document.createElement('canvas'));
        layer.appendChild(el); ST.els.set(tr.id, el);
      }
      const armed = !tr.triggered;
      const sig = [tr.kind, armed ? 1 : 0, cp].join('|');
      if (el._sig !== sig) {
        el._sig = sig;
        const c = el.firstChild, px = Math.max(64, Math.round(cp * 2));
        c.width = c.height = px;
        const x = c.getContext('2d'); x.clearRect(0, 0, px, px);
        drawArt(x, tr, 0, 0, px, armed);
        if (!armed) drawRing(x, tr, 0, 0, px);
      }
      el.style.left = tr.x * cp + 'px'; el.style.top = tr.y * cp + 'px';
      el.style.width = el.style.height = cp + 'px';
      el.classList.toggle('armed', armed);
      el.classList.toggle('sel', ST.sel === tr.id && !api.pv());
      if (tr._flash) {
        tr._flash = false;
        el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      }
    }
    for (const [id, el] of ST.els) if (!seen.has(id)) { el.remove(); ST.els.delete(id); }
    renderUI();
  }

  function encode() {
    return ST.traps.map((t) => ({ id: t.id, kind: t.kind, x: t.x, y: t.y, triggered: !!t.triggered, note: t.note || '' }));
  }
  function decode(arr) {
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (const r of arr) {
      if (!r || !KIND_MAP[r.kind]) continue;
      const x = Number(r.x) | 0, y = Number(r.y) | 0;
      out.push({ id: String(r.id || uid()), kind: r.kind, x, y, triggered: !!r.triggered, note: String(r.note || '').slice(0, 80) });
    }
    return out;
  }

  function trapAt(x, y) { return ST.traps.find((t) => t.x === x && t.y === y) || null; }
  function trapById(id) { return ST.traps.find((t) => t.id === id) || null; }

  /* ---- auto-trigger when a PC steps on or overlaps an armed trap ---- */
  function checkTokens(tokens) {
    if (!ST.traps.length || !Array.isArray(tokens)) return 0;
    let triggeredCount = 0;
    const names = [];
    for (const tok of tokens) {
      if (!tok || tok.kind !== 'pc' || tok.hidden) continue;
      const cells = DM.sizeCells(tok.size);
      const x0 = Math.floor(tok.x), y0 = Math.floor(tok.y);
      const x1 = Math.floor(tok.x + Math.max(0.01, cells - 0.01)), y1 = Math.floor(tok.y + Math.max(0.01, cells - 0.01));
      for (const tr of ST.traps) {
        if (tr.triggered) continue;
        if (tr.x >= x0 && tr.x <= x1 && tr.y >= y0 && tr.y <= y1) {
          tr.triggered = true; tr._flash = true; uncover(tr); triggeredCount++;
          const kn = (KIND_MAP[tr.kind] || KINDS[0]).name;
          names.push(tr.note ? `${kn} (${tr.note})` : kn);
        }
      }
    }
    if (triggeredCount) {
      render();
      if (ST.api && ST.api.toast) ST.api.toast(`⚠️ ${names.join(', ')} triggered!`, 3600);
    }
    return triggeredCount;
  }

  // a trap that goes off on a square the players can see should be visible: if fog covers the trap square but a PC stands on/next to it, uncover that square
  function uncover(tr) {
    const api = ST.api, S = api && api.S; if (!S || !S.fog || !S.fog.on) return;
    const f = S.fog; if (tr.x < 0 || tr.y < 0 || tr.x >= f.w || tr.y >= f.h || f.cells[tr.y * f.w + tr.x]) return;
    const near = (S.tokens || []).some((t) => { if (t.kind !== 'pc' || t.hidden) return false; const c = DM.sizeCells(t.size); const x0 = Math.floor(t.x) - 1, y0 = Math.floor(t.y) - 1, x1 = Math.floor(t.x + Math.max(0.01, c - 0.01)) + 1, y1 = Math.floor(t.y + Math.max(0.01, c - 0.01)) + 1; return tr.x >= x0 && tr.x <= x1 && tr.y >= y0 && tr.y <= y1; });
    if (near) { f.cells[tr.y * f.w + tr.x] = 1; if (api.fogDirty) api.fogDirty(); } // redraw the DM fog too (commit() does not redraw fog)
  }
  // PC dragged across traps: every square its footprint passed over during the drag counts as stepped on
  function checkPath(tok, path) {
    if (!ST.traps.length || !tok || tok.kind !== 'pc' || tok.hidden || !Array.isArray(path)) return 0;
    let n = 0; const names = [];
    for (const [px, py, cs] of path) {
      const x0 = Math.floor(px), y0 = Math.floor(py);
      const x1 = Math.floor(px + Math.max(0.01, cs - 0.01)), y1 = Math.floor(py + Math.max(0.01, cs - 0.01));
      for (const tr of ST.traps) {
        if (tr.triggered) continue;
        if (tr.x >= x0 && tr.x <= x1 && tr.y >= y0 && tr.y <= y1) { tr.triggered = true; tr._flash = true; uncover(tr); n++; const kn = (KIND_MAP[tr.kind] || KINDS[0]).name; names.push(tr.note ? `${kn} (${tr.note})` : kn); }
      }
    }
    if (n) { render(); if (ST.api && ST.api.toast) ST.api.toast(`⚠️ ${names.join(', ')} triggered!`, 3600); }
    return n;
  }
  function commitTraps() {
    render();
    if (ST.api) { ST.api.saveMap(); ST.api.publish(true); }
  }

  /* ---- DM UI ---- */
  const $ = (id) => g.document.getElementById(id);
  function renderUI() {
    const api = ST.api; if (!api || api.ROLE !== 'dm') return;
    const btn = $('btnTraps');
    if (btn) btn.setAttribute('aria-pressed', String(ST.placing));
    const cnt = $('trapCount');
    if (cnt) {
      const armed = ST.traps.filter((t) => !t.triggered).length, trig = ST.traps.length - armed;
      cnt.textContent = ST.traps.length ? `${ST.traps.length} trap${ST.traps.length === 1 ? '' : 's'} (${armed} armed, ${trig} triggered)` : 'No traps on this map yet.';
    }
    const tray = $('trapTray');
    if (tray) {
      tray.hidden = !ST.placing;
      const hint = $('ttHint');
      if (hint) hint.textContent = `Tap any open square to place ${(KIND_MAP[ST.kind] || KINDS[0]).name} (hidden from players until triggered)`;
      for (const b of tray.querySelectorAll('[data-trap]')) b.setAttribute('aria-pressed', String(b.dataset.trap === ST.kind));
    }
    const bar = $('trapBar');
    if (bar) {
      const tr = trapById(ST.sel);
      if (!tr || api.pv() || api.S.mirror) { bar.hidden = true; return; }
      bar.hidden = false;
      const kn = (KIND_MAP[tr.kind] || KINDS[0]).name;
      $('trapBarInfo').textContent = `${(KIND_MAP[tr.kind] || KINDS[0]).icon} ${kn}${tr.note ? ' · ' + tr.note : ''} (${tr.triggered ? 'Triggered · visible' : 'Armed · hidden'})`;
      $('trToggle').textContent = tr.triggered ? 'Re-arm (hide)' : 'Trigger (reveal)';
    }
  }

  function enterPlace() {
    if (ST.placing) return;
    if (DM.Draw && DM.Draw.state && DM.Draw.state.drawing && $('drDone')) $('drDone').click();
    if (DM.DecorUI && DM.DecorUI.state && DM.DecorUI.state.placing && $('dcDone')) $('dcDone').click();
    ST.placing = true; ST.sel = null;
    const p = $('panel');
    if (p && !p.classList.contains('collapsed')) { ST.collapsedByUs = true; $('panelToggle').click(); }
    renderUI();
  }
  function exitPlace() {
    if (!ST.placing) return;
    ST.placing = false;
    if (ST.collapsedByUs && $('panel') && $('panel').classList.contains('collapsed')) $('panelToggle').click();
    ST.collapsedByUs = false;
    renderUI();
  }

  function buildDMUI() {
    const anchor = $('drawSection') || $('decorSection') || $('tokList'); if (!anchor || $('trapSection')) return;
    const sec = document.createElement('div'); sec.id = 'trapSection';
    sec.innerHTML = `<h3>Traps <span class="sub">(hidden until a player steps on them)</span></h3>
      <div class="row tools"><button id="btnTraps" class="accent toggle" aria-pressed="false">⚠️ Traps</button></div>
      <div class="note" id="trapCount"></div>`;
    anchor.after(sec);

    const tray = document.createElement('div'); tray.id = 'trapTray'; tray.hidden = true; tray.setAttribute('role', 'toolbar'); tray.setAttribute('aria-label', 'Trap placement');
    tray.innerHTML = `<div class="tt-head"><div class="tt-hint" id="ttHint"></div><button id="ttClear" title="Remove all traps">🗑</button><button id="ttDone" class="primary">Done</button></div>
      <div class="tt-kinds">${KINDS.map((k) => `<button type="button" data-trap="${k.id}">${k.icon} ${k.name}</button>`).join('')}</div>
      <input id="ttNote" class="tt-note" type="text" maxlength="60" placeholder="Optional note / DC (e.g. DC 14 Dex · 2d6)">`;
    ST.api.vp.appendChild(tray);
    for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'click']) tray.addEventListener(ev, (e) => e.stopPropagation());

    const bar = document.createElement('div'); bar.id = 'trapBar'; bar.hidden = true;
    bar.innerHTML = `<div id="trapBarInfo"></div><button id="trToggle" type="button"></button><button id="trRemove" type="button" class="danger">Remove</button><button id="trDone" type="button">Done</button>`;
    ST.api.vp.appendChild(bar);
    for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'click']) bar.addEventListener(ev, (e) => e.stopPropagation());

    $('btnTraps').onclick = () => (ST.placing ? exitPlace() : enterPlace());
    $('ttDone').onclick = exitPlace;
    $('ttClear').onclick = () => {
      if (!ST.traps.length) return;
      ST.traps = []; ST.sel = null; commitTraps(); ST.api.toast('All traps removed');
    };
    tray.querySelector('.tt-kinds').onclick = (e) => {
      const b = e.target.closest('[data-trap]'); if (!b) return;
      ST.kind = b.dataset.trap; renderUI();
    };
    $('trToggle').onclick = () => {
      const tr = trapById(ST.sel); if (!tr) return;
      tr.triggered = !tr.triggered; if (tr.triggered) { tr._flash = true; uncover(tr); }
      commitTraps();
      ST.api.toast(tr.triggered ? `⚠️ ${(KIND_MAP[tr.kind] || KINDS[0]).name} revealed!` : 'Trap re-armed (hidden from players)');
    };
    $('trRemove').onclick = () => {
      if (!ST.sel) return;
      ST.traps = ST.traps.filter((t) => t.id !== ST.sel); ST.sel = null; commitTraps();
    };
    $('trDone').onclick = () => { ST.sel = null; render(); };
    renderUI();
  }

  /* ---- Public API + DM.ext registration ---- */
  DM.Traps = {
    KINDS,
    state: ST,
    drawArt,
    checkTokens,
    checkPath,
    add(kind, x, y, note) {
      if (!KIND_MAP[kind] || !ST.api || !ST.api.map) return null;
      const map = ST.api.map;
      if (x < 0 || y < 0 || x >= map.w || y >= map.h || !DM.walkable(map, x, y)) return null;
      const existing = trapAt(x, y);
      if (existing) { existing.kind = kind; existing.note = String(note || '').slice(0, 80); existing.triggered = false; commitTraps(); return existing; }
      const tr = { id: uid(), kind, x, y, triggered: false, note: String(note || '').slice(0, 80) };
      ST.traps.push(tr); commitTraps(); return tr;
    },
    trigger(id) { const tr = trapById(id); if (!tr) return false; tr.triggered = true; tr._flash = true; uncover(tr); commitTraps(); return true; },
    rearm(id) { const tr = trapById(id); if (!tr) return false; tr.triggered = false; commitTraps(); return true; },
    remove(id) { const n = ST.traps.length; ST.traps = ST.traps.filter((t) => t.id !== id); if (ST.sel === id) ST.sel = null; if (ST.traps.length !== n) commitTraps(); return ST.traps.length !== n; },
    enterPlace,
    exitPlace,
  };

  DM.ext.push({
    init(api) {
      ST.api = api;
      const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
      if (api.ROLE === 'dm') buildDMUI();
    },
    onMapLoad({ rec }) {
      ST.traps = rec && rec.traps ? decode(rec.traps) : [];
      ST.sel = null;
      render();
    },
    onRecover() { render(); },
    onModeChange() { render(); },
    onSaveRecord(rec) { if (ST.traps.length) rec.traps = encode(); },
    keepRecord() { return ST.traps.length > 0; },
    onBuildState(st) { st.traps = encode(); },
    onRemoteState(m) {
      const prev = new Map(ST.traps.map((t) => [t.id, t]));
      const next = decode(m.traps);
      const newlyTriggered = [];
      for (const tr of next) {
        const old = prev.get(tr.id);
        if (tr.triggered && (!old || !old.triggered)) {
          tr._flash = true;
          newlyTriggered.push((KIND_MAP[tr.kind] || KINDS[0]).name);
        }
      }
      ST.traps = next;
      render();
      if (newlyTriggered.length && ST.api && ST.api.toast) {
        ST.api.toast(`⚠️ ${newlyTriggered.join(', ')} triggered!`, 3600);
      }
    },
    onTokensCommit(tokens) { checkTokens(tokens); },
    onTap(p) {
      const api = ST.api; if (!api || !api.map || api.ROLE !== 'dm') return false;
      const [fx, fy] = api.toCell(p.x, p.y);
      const cx = Math.floor(fx), cy = Math.floor(fy);
      const existing = trapAt(cx, cy);
      if (ST.placing) {
        if (existing) { ST.sel = existing.id; render(); return true; }
        if (!DM.walkable(api.map, cx, cy)) { api.toast('Traps go on open floor (not walls or trees)'); return true; }
        const note = ($('ttNote') && $('ttNote').value.trim()) || '';
        const tr = DM.Traps.add(ST.kind, cx, cy, note);
        if (tr) { ST.sel = tr.id; render(); api.toast(`${(KIND_MAP[tr.kind] || KINDS[0]).name} armed (hidden from players)`); }
        return true;
      }
      if (existing) {
        ST.sel = ST.sel === existing.id ? null : existing.id;
        render();
        return true;
      }
      if (ST.sel) { ST.sel = null; render(); }
      return false;
    },
    onKey(e) {
      if (e.key === 'Escape' && (ST.placing || ST.sel)) {
        if (ST.placing) exitPlace();
        ST.sel = null; render();
        return true;
      }
      return false;
    },
    onExport(ctx, info) {
      const cp = info.cp;
      for (const tr of ST.traps) {
        if (!tr.triggered) continue;
        drawArt(ctx, tr, tr.x * cp, tr.y * cp, cp, false); drawRing(ctx, tr, tr.x * cp, tr.y * cp, cp);
      }
    },
  });
})(window);
