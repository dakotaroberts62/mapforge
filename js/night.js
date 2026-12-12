/* MapForge — night mode for forest and town maps.
 * A low-resolution overlay canvas (#cNight) sits above the map + decor and below tokens + fog, so tokens and fog
 * stay fully readable. It paints moonlit-blue darkness, cuts soft holes at light sources and adds warm glows.
 * Independent of the renderer, so it works the same over the classic and painted styles.
 * Light placement is seeded from `${map.seed}|night`, so the same seed always looks the same.
 * State: S.night (boolean), URL hash `night=1`, sent to player/TV in the sync state as `night`. */
(function (g) {
  'use strict';
  const DM = g.DM; if (!DM) return;
  const K = 16; // overlay pixels per map cell
  const N = { on: false, api: null, canvas: null, sig: '', last: null };
  DM.Night = N;
  const applies = (map) => !!map && (map.type === 'forest' || map.type === 'town');
  N.applies = applies;
  N.active = () => N.on && N.api && applies(N.api.map);

  function hashNight() { return /(?:^|[#&])night=1(?:&|$)/.test(location.hash || ''); }
  DM.hashExtra = () => (N.on && N.api && applies(N.api.map) ? '&night=1' : '');

  function decorLights() {
    const it = (typeof DM.decorItems === 'function' && DM.decorItems()) || [];
    return it.filter((d) => d && (d.kind === 'torch' || d.kind === 'brazier'));
  }

  /* ---------------------------------------------------------------- light list (cell coordinates) */
  function collect(map) {
    const rng = DM.makeRng(map.seed + '|night'), T = DM.T, w = map.w, h = map.h;
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : map.tiles[y * w + x]);
    const L = { warm: [], windows: [], moon: [], flies: [], shrooms: [], water: [] };
    for (const o of map.objs || []) {
      if (o.t === 'campfire') L.warm.push({ x: o.x + 0.5, y: o.y + 0.5, r: 5.5, a: 0.95, glow: 0.42, flame: 1, k: 'campfire' });
      else if (o.t === 'stall' || o.t === 'well') L.warm.push({ x: o.x + 0.5, y: o.y + 0.5, r: 2.6, a: 0.75, glow: 0.25, flame: 0, k: o.t });
    }
    for (const d of decorLights()) {
      const big = d.kind === 'brazier';
      L.warm.push({ x: d.x + 0.5, y: d.y + 0.5, r: big ? 3.6 : 2.6, a: 0.85, glow: big ? 0.38 : 0.3, flame: big ? 0.8 : 0.55, k: d.kind });
    }
    if (map.type === 'town') {
      const bs = map.buildings || [];
      let tav = null; for (const b of bs) if (!tav || b.cells.length > tav.cells.length) tav = b;
      const tavSet = DM.Shops && DM.Shops.kindSet ? DM.Shops.kindSet(map, 'tavern') : null;
      for (const sl of (DM.Shops && DM.Shops.lights ? DM.Shops.lights(map) : [])) L.warm.push(sl); // forge/oven/hearth/orb/altar glow + lantern signs
      bs.forEach((b, bi) => {
        const isTav = tavSet && tavSet.size ? tavSet.has(bi) : b === tav, set = new Set(b.cells.map(([x, y]) => x + ',' + y));
        // windows: footprint edges facing open ground, roughly every other edge cell
        for (const [x, y] of b.cells) for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
          if (set.has((x + dx) + ',' + (y + dy))) continue;
          const t = at(x + dx, y + dy); if (t === T.WBLD || t === -1) continue;
          if (b.door && b.door.x === x && b.door.y === y && b.door.dx === dx && b.door.dy === dy) continue;
          if (rng.next() > (isTav ? 0.55 : 0.22)) continue;
          L.windows.push({ x: x + 0.5 + dx * 0.5, y: y + 0.5 + dy * 0.5, v: dx !== 0, tav: isTav });
        }
        if (b.door) { // lantern by every door; the tavern gets a big warm spill
          const d = b.door;
          L.warm.push({ x: d.x + 0.5 + d.dx * 0.9, y: d.y + 0.5 + d.dy * 0.9, r: isTav ? 3.6 : 1.8, a: isTav ? 0.9 : 0.7, glow: isTav ? 0.4 : 0.24, flame: 0, k: 'lantern' });
        }
      });
      N.tavern = tav ? { x: tav.x, y: tav.y, w: tav.w, h: tav.h } : null;
      // street lamps along street centrelines
      for (const s of map.streets || []) {
        const pts = s.points || []; let next = 2 + Math.floor(rng.next() * 3);
        for (let i = 0; i < pts.length; i++) {
          if (i < next) continue;
          next = i + 8 + Math.floor(rng.next() * 4);
          const [px, py] = pts[i];
          if (L.warm.some((q) => Math.abs(q.x - px) + Math.abs(q.y - py) < 5)) continue;
          L.warm.push({ x: px, y: py, r: 2.8, a: 0.85, glow: 0.28, flame: 0, lamp: 1, k: 'lamp' });
        }
      }
    } else {
      // forest: moonlit clearings = open cells with lots of open space around them
      const open = (t) => t === T.GRASS || t === T.PATH || t === T.FIELD || t === T.FLOOR;
      const cand = [];
      for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
        if (!open(at(x, y))) continue;
        let n = 0; for (let yy = -2; yy <= 2; yy++) for (let xx = -2; xx <= 2; xx++) if (open(at(x + xx, y + yy))) n++;
        if (n >= 24) cand.push([x, y]);
        const t = at(x, y);
        if (t === T.GRASS) {
          const nearTree = at(x + 1, y) === T.TREE || at(x - 1, y) === T.TREE || at(x, y + 1) === T.TREE || at(x, y - 1) === T.TREE;
          if (nearTree && rng.next() < 0.05) L.shrooms.push({ x: x + 0.2 + rng.next() * 0.6, y: y + 0.2 + rng.next() * 0.6, n: 2 + Math.floor(rng.next() * 3) });
        }
      }
      const want = Math.max(2, Math.round(w * h / 500));
      for (let i = 0; i < want * 6 && L.moon.length < want && cand.length; i++) {
        const [x, y] = cand[Math.floor(rng.next() * cand.length)];
        if (L.moon.some((m) => Math.hypot(m.x - x, m.y - y) < 7)) continue;
        L.moon.push({ x: x + 0.5, y: y + 0.5, r: 3.5 + rng.next() * 2.5 });
      }
      const nf = Math.round(w * h / 28);
      for (let i = 0, tries = 0; i < nf && tries < nf * 8; tries++) {
        const x = rng.next() * w, y = rng.next() * h, t = at(Math.floor(x), Math.floor(y));
        if (t === T.ROCK) continue;
        L.flies.push({ x, y, s: 0.5 + rng.next() * 0.7 }); i++;
      }
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (at(x, y) === T.WATER && rng.next() < 0.18) L.water.push({ x: x + rng.next(), y: y + rng.next(), l: 0.3 + rng.next() * 0.5 });
    return L;
  }

  /* ---------------------------------------------------------------- painting */
  function paint(x, map, L) {
    const W = map.w * K, H = map.h * K;
    x.clearRect(0, 0, W, H);
    x.globalCompositeOperation = 'source-over';
    x.fillStyle = map.type === 'town' ? 'rgba(8,16,62,0.74)' : 'rgba(6,16,40,0.68)';
    x.fillRect(0, 0, W, H);
    const hole = (cx, cy, r, a) => {
      const gr = x.createRadialGradient(cx * K, cy * K, 0, cx * K, cy * K, r * K);
      gr.addColorStop(0, `rgba(0,0,0,${a})`); gr.addColorStop(0.45, `rgba(0,0,0,${a * 0.6})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gr; x.fillRect((cx - r) * K, (cy - r) * K, 2 * r * K, 2 * r * K);
    };
    const glow = (cx, cy, r, col, a) => {
      const gr = x.createRadialGradient(cx * K, cy * K, 0, cx * K, cy * K, r * K);
      gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`);
      x.fillStyle = gr; x.fillRect((cx - r) * K, (cy - r) * K, 2 * r * K, 2 * r * K);
    };
    // 1. cut light into the darkness
    x.globalCompositeOperation = 'destination-out';
    for (const m of L.moon) hole(m.x, m.y, m.r, 0.38);
    for (const l of L.warm) hole(l.x, l.y, l.r, l.a);
    for (const wd of L.windows) hole(wd.x, wd.y, wd.tav ? 1.6 : 1.1, wd.tav ? 0.6 : 0.45);
    for (const s of L.shrooms) hole(s.x, s.y, 1.1, 0.35);
    // 2. tints: cool silver moonlight, warm firelight
    x.globalCompositeOperation = 'source-over';
    for (const m of L.moon) glow(m.x, m.y, m.r, '170,200,255', 0.14);
    for (const l of L.warm) glow(l.x, l.y, l.r * 0.8, l.col || '255,150,60', l.glow);
    for (const wd of L.windows) glow(wd.x, wd.y, wd.tav ? 1.4 : 0.9, '255,170,80', wd.tav ? 0.35 : 0.25);
    // 3. bright cores: flames, lamp heads, window panes
    x.globalCompositeOperation = 'lighter';
    for (const l of L.warm) {
      if (l.lamp) { x.fillStyle = 'rgba(40,30,20,0.9)'; x.globalCompositeOperation = 'source-over'; x.beginPath(); x.arc(l.x * K, l.y * K, 0.2 * K, 0, 7); x.fill(); x.globalCompositeOperation = 'lighter'; }
      glow(l.x, l.y, 0.55 * (l.flame || 0.5) + 0.2, l.col ? '255,235,190' : '255,210,120', 0.9);
    }
    for (const wd of L.windows) {
      x.fillStyle = wd.tav ? 'rgba(255,205,110,0.95)' : 'rgba(255,190,100,0.85)';
      const a = 0.34 * K, b = 0.12 * K;
      if (wd.v) x.fillRect(wd.x * K - b / 2, wd.y * K - a / 2, b, a); else x.fillRect(wd.x * K - a / 2, wd.y * K - b / 2, a, b);
    }
    for (const s of L.shrooms) {
      glow(s.x, s.y, 0.9, '80,255,220', 0.22);
      for (let i = 0; i < s.n; i++) { const ox = ((i * 37) % 7 - 3) * 0.07, oy = ((i * 53) % 5 - 2) * 0.07; x.fillStyle = 'rgba(140,255,230,0.9)'; x.beginPath(); x.arc((s.x + ox) * K, (s.y + oy) * K, 0.07 * K, 0, 7); x.fill(); }
    }
    if (!(DM.Anim && DM.Anim.drivesFlies && DM.Anim.drivesFlies())) for (const f of L.flies) { glow(f.x, f.y, 0.35 * f.s + 0.1, '220,255,120', 0.55); x.fillStyle = 'rgba(250,255,190,0.95)'; x.fillRect(f.x * K - 1, f.y * K - 1, 2, 2); }
    x.strokeStyle = 'rgba(200,220,255,0.35)'; x.lineWidth = 1.2; x.lineCap = 'round';
    for (const s of L.water) { x.beginPath(); x.moveTo(s.x * K, s.y * K); x.lineTo((s.x + s.l) * K, s.y * K); x.stroke(); }
    x.globalCompositeOperation = 'source-over';
  }

  function redraw(force) {
    const api = N.api, c = N.canvas; if (!api || !c) return;
    const map = api.map, info = api.info, on = N.on && applies(map) && info;
    document.body.classList.toggle('night', !!on);
    c.style.display = on ? '' : 'none';
    syncButtons();
    if (!on) { N.sig = ''; return; }
    const sig = map.seed + '|' + map.type + '|' + map.w + 'x' + map.h + '|' + (map.shops ? map.shops.length : 0) + '|' + decorLights().map((d) => d.kind + d.x + ',' + d.y).join(';') + '|' + (DM.Rooms ? DM.Rooms.sig() : '');
    if (!force && sig === N.sig) return;
    N.sig = sig;
    if (c.width !== map.w * K || c.height !== map.h * K) { c.width = map.w * K; c.height = map.h * K; }
    c.style.width = info.W + 'px'; c.style.height = info.H + 'px';
    const L = collect(map);
    paint(c.getContext('2d'), map, L);
    N.last = { warm: L.warm.length, windows: L.windows.length, moon: L.moon.length, flies: L.flies.length, shrooms: L.shrooms.length };
  }
  N.redraw = redraw;
  N.collect = collect; // reused by anim.js so animated lights sit exactly on the night lights

  function syncButtons() {
    const show = N.api && applies(N.api.map);
    for (const id of ['btnNight', 'tvNight']) {
      const b = document.getElementById(id); if (!b) continue;
      b.style.display = show ? '' : 'none';
      b.setAttribute('aria-pressed', String(N.on));
      b.textContent = N.on ? '🌙 Night' : '☀️ Day';
      b.title = N.on ? 'Night — tap for day' : 'Day — tap for night';
    }
  }

  N.set = function (on) {
    N.on = !!on; N.sig = '';
    redraw(true);
    const api = N.api; if (!api) return;
    if (api.ROLE === 'dm') {
      try {
        const h = (location.hash || '').replace(/&night=1/g, '').replace(/&anim=[01]/g, '').replace(/^#night=1&?/, '#');
        history.replaceState(null, '', h + DM.hashExtra());
      } catch (e) { /* file:// */ }
      try { localStorage.setItem('mf.night', N.on ? '1' : '0'); } catch (e) { /* private mode */ }
      api.publish(true);
    }
  };

  function mkBtn(id, cls) {
    const b = document.createElement('button'); b.id = id; if (cls) b.className = cls;
    b.addEventListener('click', () => N.set(!N.on));
    return b;
  }

  DM.ext = DM.ext || [];
  DM.ext.push({
    name: 'night',
    init(api) {
      N.api = api;
      const c = (N.canvas = document.createElement('canvas')); c.id = 'cNight'; DM.soft(c); c.style.display = 'none';
      c.setAttribute('aria-hidden', 'true');
      api.stage.insertBefore(c, api.tokLayer); // after map/grid/decor, under tokens and fog
      if (api.ROLE === 'dm') {
        N.on = hashNight();
        const g1 = document.getElementById('btnGrid');
        if (g1 && g1.parentNode) g1.parentNode.insertBefore(mkBtn('btnNight', 'toggle'), g1.nextSibling);
        const g2 = document.getElementById('tvGrid');
        if (g2 && g2.parentNode) g2.parentNode.insertBefore(mkBtn('tvNight', 'toggle'), g2.nextSibling);
      }
      syncButtons();
    },
    onMapLoad() { N.sig = ''; redraw(true); },
    onRecover() { N.sig = ''; redraw(true); },
    onBuildState(st) { st.night = !!N.on; if (N.on) redraw(false); },
    onRemoteState(m) {
      if (N.api && N.api.ROLE !== 'dm' && typeof m.night === 'boolean' && m.night !== N.on) { N.on = m.night; N.sig = ''; }
      redraw(false);
    },
    onExport(x, info) {
      if (!N.active() || !N.canvas || !N.canvas.width) return;
      x.save(); x.imageSmoothingEnabled = true; x.drawImage(N.canvas, 0, 0, info.W, info.H); x.restore();
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
