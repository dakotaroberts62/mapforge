/* MapForge – canvas renderer (parchment / dark-dungeon look) */
(function (g) {
  'use strict';
  const DM = g.DM;
  const T = DM.T;
  const TAU = Math.PI * 2;

  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const release = (c) => { c.width = 0; c.height = 0; };
  function rr(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath(); c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  DM.roundRect = rr;
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  /* ---------- masks ---------- */
  function crispMask(map, cp, pred) {
    const c = mk(map.w * cp, map.h * cp), x = c.getContext('2d');
    x.fillStyle = '#fff';
    for (let y = 0; y < map.h; y++) {
      let i = 0;
      while (i < map.w) {
        if (pred(i, y)) { const s = i; while (i < map.w && pred(i, y)) i++; x.fillRect(s * cp, y * cp, (i - s) * cp, cp); } else i++;
      }
    }
    return c;
  }
  function boxBlur(src, w, h, r) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    const k = 1 / (2 * r + 1);
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += src[y * w + Math.min(w - 1, Math.max(0, i))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = acc * k;
        acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += tmp[Math.min(h - 1, Math.max(0, i)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc * k;
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    return out;
  }
  function smoothMask(map, cp, pred, blur) {
    const K = 10, LW = map.w * K, LH = map.h * K;
    let a = new Float32Array(LW * LH);
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      if (!pred(x, y)) continue;
      for (let yy = 0; yy < K; yy++) a.fill(1, (y * K + yy) * LW + x * K, (y * K + yy) * LW + x * K + K);
    }
    const r = Math.max(1, Math.round(K * (blur || 0.55)));
    a = boxBlur(a, LW, LH, r);
    a = boxBlur(a, LW, LH, r);
    const low = mk(LW, LH), lx = low.getContext('2d');
    const id = lx.createImageData(LW, LH), d = id.data;
    for (let i = 0; i < a.length; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255; d[i * 4 + 3] = Math.max(0, Math.min(255, a[i] * 255)); }
    lx.putImageData(id, 0, 0);
    const full = mk(map.w * cp, map.h * cp), fx = full.getContext('2d');
    fx.imageSmoothingEnabled = true; fx.imageSmoothingQuality = 'high';
    fx.drawImage(low, 0, 0, full.width, full.height);
    release(low);
    const fd = fx.getImageData(0, 0, full.width, full.height), p = fd.data;
    for (let i = 3; i < p.length; i += 4) { const v = (p[i] - 128) * 14 + 128; p[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
    fx.putImageData(fd, 0, 0);
    return full;
  }
  function tint(mask, color) {
    const c = mk(mask.width, mask.height), x = c.getContext('2d');
    x.drawImage(mask, 0, 0);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
    return c;
  }
  function paintRegion(main, mask, o) {
    const mg = main.getContext('2d');
    if (o.outline) {
      const t = tint(mask, o.outline.color), r = o.outline.width;
      for (let i = 0; i < 16; i++) {
        const an = (i / 16) * TAU;
        mg.save();
        if (i === 0 && o.outline.shadow) { mg.shadowColor = o.outline.shadowColor || 'rgba(0,0,0,.65)'; mg.shadowBlur = o.outline.shadow; }
        mg.drawImage(t, Math.cos(an) * r, Math.sin(an) * r);
        mg.restore();
      }
      release(t);
    }
    const L = tint(mask, o.fill), lg = L.getContext('2d');
    lg.globalCompositeOperation = 'source-atop';
    if (o.texture) o.texture(lg);
    if (o.inner) {
      const inv = mk(mask.width, mask.height), ig = inv.getContext('2d');
      ig.fillStyle = o.inner.color; ig.fillRect(0, 0, inv.width, inv.height);
      ig.globalCompositeOperation = 'destination-out'; ig.drawImage(mask, 0, 0);
      lg.save(); lg.shadowColor = o.inner.color; lg.shadowBlur = o.inner.blur; lg.drawImage(inv, 0, 0); lg.restore();
      release(inv);
    }
    mg.drawImage(L, 0, 0);
    release(L);
  }

  /* ---------- textures ---------- */
  function blotches(c, rng, W, H, n, rmin, rmax, cols, alpha) {
    for (let i = 0; i < n; i++) {
      const x = rng.float(0, W), y = rng.float(0, H), r = rng.float(rmin, rmax);
      const col = cols[(rng.next() * cols.length) | 0];
      const gr = c.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, rgba(col, alpha)); gr.addColorStop(1, rgba(col, 0));
      c.fillStyle = gr; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
  function cracks(c, rng, W, H, n, cp, col) {
    c.strokeStyle = col; c.lineWidth = Math.max(1, cp * 0.022); c.lineCap = 'round'; c.lineJoin = 'round';
    for (let i = 0; i < n; i++) {
      let x = rng.float(0, W), y = rng.float(0, H), a = rng.float(0, TAU);
      c.beginPath(); c.moveTo(x, y);
      const segs = rng.int(2, 5);
      for (let s = 0; s < segs; s++) { a += rng.float(-0.9, 0.9); const l = cp * rng.float(0.12, 0.4); x += Math.cos(a) * l; y += Math.sin(a) * l; c.lineTo(x, y); }
      c.stroke();
    }
  }
  function pebbles(c, rng, W, H, n, cp, light, dark) {
    for (let i = 0; i < n; i++) {
      const x = rng.float(0, W), y = rng.float(0, H), r = cp * rng.float(0.015, 0.045);
      c.fillStyle = rng.chance(0.5) ? light : dark;
      c.beginPath(); c.ellipse(x, y, r * 1.3, r, rng.float(0, 3), 0, TAU); c.fill();
    }
  }

  /* ---------- object painters (unit = one cell) ---------- */
  function at(c, cp, x, y, rot, fn) { c.save(); c.translate(x * cp, y * cp); if (rot) c.rotate(rot); c.scale(cp, cp); fn(c); c.restore(); }

  function drawChest(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, (o.rot || 0) * Math.PI / 2, (c) => {
      c.fillStyle = 'rgba(0,0,0,.35)'; rr(c, -0.33, -0.2, 0.7, 0.5, 0.06); c.fill();
      c.fillStyle = '#82511f'; c.strokeStyle = '#25140a'; c.lineWidth = 0.05;
      rr(c, -0.36, -0.26, 0.72, 0.52, 0.07); c.fill(); c.stroke();
      c.fillStyle = '#a06a2c'; rr(c, -0.31, -0.21, 0.62, 0.2, 0.05); c.fill();
      c.fillStyle = '#3a3a3a';
      c.fillRect(-0.2, -0.26, 0.06, 0.52); c.fillRect(0.14, -0.26, 0.06, 0.52);
      c.fillStyle = '#e0b43a'; c.strokeStyle = '#4a3308'; c.lineWidth = 0.03;
      c.beginPath(); c.arc(0.36, 0, 0.07, 0, TAU); c.fill(); c.stroke();
    });
  }
  function drawPillar(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.4)'; c.beginPath(); c.arc(0.08, 0.1, 0.38, 0, TAU); c.fill();
      const gr = c.createRadialGradient(-0.1, -0.1, 0.03, 0, 0, 0.38);
      gr.addColorStop(0, '#e2dccd'); gr.addColorStop(1, '#8d8677');
      c.fillStyle = gr; c.strokeStyle = '#27221c'; c.lineWidth = 0.06;
      c.beginPath(); c.arc(0, 0, 0.36, 0, TAU); c.fill(); c.stroke();
      c.strokeStyle = 'rgba(40,30,20,.35)'; c.lineWidth = 0.025; c.beginPath(); c.arc(0, 0, 0.22, 0, TAU); c.stroke();
    });
  }
  function poly(c, rng, n, r, jit) {
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, rad = r * rng.float(1 - jit, 1 + jit);
      const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.closePath();
  }
  function drawBoulder(c, cp, o, pal) {
    const rng = DM.makeRng('b' + o.seed);
    const parts = o.t === 'stal' ? 1 : rng.int(1, 3);
    for (let i = 0; i < parts; i++) {
      const ox = i ? rng.float(-0.35, 0.35) : 0, oy = i ? rng.float(-0.3, 0.3) : 0;
      const s = (o.t === 'stal' ? 0.3 : 0.28 * (o.s || 1)) * (i ? 0.75 : 1);
      at(c, cp, o.x + 0.5 + ox, o.y + 0.5 + oy, rng.float(0, 6), (c) => {
        const st = rng.int(1, 9999);
        const r1 = DM.makeRng('p' + st);
        c.save(); c.translate(0.07, 0.09); c.fillStyle = 'rgba(0,0,0,.35)'; poly(c, r1, 9, s, 0.15); c.fill(); c.restore();
        const r2 = DM.makeRng('p' + st);
        c.fillStyle = pal[0]; c.strokeStyle = pal[2]; c.lineWidth = 0.045; poly(c, r2, 9, s, 0.15); c.fill(); c.stroke();
        const r3 = DM.makeRng('p' + st);
        c.save(); c.translate(-0.05, -0.05); c.scale(0.62, 0.62); c.fillStyle = pal[1]; poly(c, r3, 9, s, 0.15); c.fill(); c.restore();
      });
    }
  }
  function drawBush(c, cp, o) {
    const rng = DM.makeRng('bu' + o.seed);
    const n = rng.int(3, 4);
    const pts = [];
    for (let i = 0; i < n; i++) pts.push([rng.float(-0.2, 0.2), rng.float(-0.2, 0.2), rng.float(0.2, 0.3)]);
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.28)'; for (const [x, y, r] of pts) { c.beginPath(); c.arc(x + 0.06, y + 0.08, r, 0, TAU); c.fill(); }
      c.lineWidth = 0.035; c.strokeStyle = '#1e3c1a';
      for (const [x, y, r] of pts) { c.fillStyle = '#35682f'; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); c.stroke(); }
      for (const [x, y, r] of pts) { c.fillStyle = '#4e8d40'; c.beginPath(); c.arc(x - r * 0.25, y - r * 0.3, r * 0.5, 0, TAU); c.fill(); }
    });
  }
  function drawCampfire(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      const gl = c.createRadialGradient(0, 0, 0.1, 0, 0, 1.6);
      gl.addColorStop(0, 'rgba(255,170,60,.45)'); gl.addColorStop(1, 'rgba(255,170,60,0)');
      c.fillStyle = gl; c.fillRect(-1.7, -1.7, 3.4, 3.4);
      c.fillStyle = '#7c7a74'; c.strokeStyle = '#2b2a27'; c.lineWidth = 0.03;
      for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; c.beginPath(); c.arc(Math.cos(a) * 0.36, Math.sin(a) * 0.36, 0.09, 0, TAU); c.fill(); c.stroke(); }
      c.fillStyle = '#2a1a0d'; c.beginPath(); c.arc(0, 0, 0.27, 0, TAU); c.fill();
      let gr = c.createRadialGradient(0, 0, 0.02, 0, 0, 0.24);
      gr.addColorStop(0, '#fff2a8'); gr.addColorStop(0.5, '#ff9a2a'); gr.addColorStop(1, '#c2330c');
      c.fillStyle = gr; c.beginPath(); c.arc(0, 0, 0.22, 0, TAU); c.fill();
    });
  }
  function drawLog(c, cp, o) {
    at(c, cp, o.fx, o.fy, o.a, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; rr(c, -0.42, -0.1, 0.88, 0.26, 0.12); c.fill();
      c.fillStyle = '#7b4f2a'; c.strokeStyle = '#2c1a0c'; c.lineWidth = 0.04;
      rr(c, -0.45, -0.14, 0.9, 0.26, 0.12); c.fill(); c.stroke();
      c.strokeStyle = 'rgba(30,15,5,.4)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(-0.3, -0.03); c.lineTo(0.3, -0.03); c.stroke();
    });
  }
  function drawFountain(c, cp, o) {
    at(c, cp, o.fx, o.fy, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); c.arc(0.08, 0.1, o.r, 0, TAU); c.fill();
      c.fillStyle = '#a19c92'; c.strokeStyle = '#2c2924'; c.lineWidth = 0.07;
      c.beginPath(); c.arc(0, 0, o.r, 0, TAU); c.fill(); c.stroke();
      const gr = c.createRadialGradient(0, 0, 0.1, 0, 0, o.r * 0.8);
      gr.addColorStop(0, '#74bfd8'); gr.addColorStop(1, '#3f86a8');
      c.fillStyle = gr; c.strokeStyle = '#27536b'; c.lineWidth = 0.04;
      c.beginPath(); c.arc(0, 0, o.r * 0.78, 0, TAU); c.fill(); c.stroke();
      c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 0.025;
      for (const k of [0.45, 0.6]) { c.beginPath(); c.arc(0, 0, o.r * k, 0, TAU * 0.8); c.stroke(); }
      c.fillStyle = '#b9b4a8'; c.strokeStyle = '#2c2924'; c.lineWidth = 0.05;
      c.beginPath(); c.arc(0, 0, 0.3, 0, TAU); c.fill(); c.stroke();
      c.fillStyle = '#8fd0e6'; c.beginPath(); c.arc(0, 0, 0.13, 0, TAU); c.fill();
    });
  }
  const STALL = [['#b8352b', '#f0e2c0'], ['#2f5fa0', '#f0e2c0'], ['#3c8a47', '#f0e2c0'], ['#d1a026', '#7d4a1d']];
  function drawStall(c, cp, o) {
    const cols = STALL[o.hue % 4];
    at(c, cp, o.x, o.y, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(0.12, 0.17, 1.85, 0.8);
      c.strokeStyle = '#2a1a0e'; c.lineWidth = 0.04;
      c.fillStyle = '#7b5230'; c.fillRect(0.06, 0.08, 1.88, 0.84); c.strokeRect(0.06, 0.08, 1.88, 0.84);
      const n = 8, sw = 1.88 / n;
      for (let i = 0; i < n; i++) { c.fillStyle = cols[i % 2]; c.fillRect(0.06 + i * sw, 0.08, sw, 0.84); }
      c.strokeRect(0.06, 0.08, 1.88, 0.84);
      c.strokeStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.moveTo(0.06, 0.5); c.lineTo(1.94, 0.5); c.stroke();
    });
  }
  function drawTable(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; c.strokeStyle = '#2a1608'; c.lineWidth = 0.05;
      if (o.round) {
        c.beginPath(); c.arc(0.06, 0.08, 0.42, 0, TAU); c.fill();
        c.fillStyle = '#9a6a38'; c.beginPath(); c.arc(0, 0, 0.42, 0, TAU); c.fill(); c.stroke();
        c.strokeStyle = 'rgba(40,20,5,.35)'; c.lineWidth = 0.02; c.beginPath(); c.arc(0, 0, 0.28, 0, TAU); c.stroke();
      } else {
        rr(c, -0.66, -0.34, 1.4, 0.8, 0.05); c.fill();
        c.fillStyle = '#9a6a38'; rr(c, -0.7, -0.38, 1.4, 0.76, 0.05); c.fill(); c.stroke();
        c.strokeStyle = 'rgba(40,20,5,.35)'; c.lineWidth = 0.02;
        for (const yy of [-0.13, 0.13]) { c.beginPath(); c.moveTo(-0.65, yy); c.lineTo(0.65, yy); c.stroke(); }
      }
    });
  }
  function drawBed(c, cp, o) {
    at(c, cp, o.x, o.y, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(0.12, 0.16, 1.85, 0.8);
      c.strokeStyle = '#2a1608'; c.lineWidth = 0.045;
      c.fillStyle = '#7a4f28'; c.fillRect(0.06, 0.08, 1.88, 0.84); c.strokeRect(0.06, 0.08, 1.88, 0.84);
      c.fillStyle = '#b84a3c'; c.fillRect(0.58, 0.14, 1.32, 0.72);
      c.strokeStyle = 'rgba(0,0,0,.3)'; c.lineWidth = 0.025; c.strokeRect(0.58, 0.14, 1.32, 0.72);
      c.fillStyle = '#efe6d2'; c.strokeStyle = '#2a1608'; c.lineWidth = 0.03; rr(c, 0.14, 0.18, 0.38, 0.64, 0.08); c.fill(); c.stroke();
    });
  }
  function drawBarrel(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.arc(0.06, 0.08, 0.33, 0, TAU); c.fill();
      c.fillStyle = '#80522a'; c.strokeStyle = '#2a1608'; c.lineWidth = 0.05; c.beginPath(); c.arc(0, 0, 0.33, 0, TAU); c.fill(); c.stroke();
      c.strokeStyle = '#3b3b3b'; c.lineWidth = 0.035; c.beginPath(); c.arc(0, 0, 0.24, 0, TAU); c.stroke();
      c.fillStyle = '#a77846'; c.beginPath(); c.arc(0, 0, 0.18, 0, TAU); c.fill();
    });
  }
  function drawStairs(c, cp, o) {
    const ang = Math.atan2(o.dy, o.dx);
    at(c, cp, o.x + 0.5 + o.dx * 0.5, o.y + 0.5 + o.dy * 0.5, ang, (c) => {
      const n = 8, sw = 2 / n;
      c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(-0.96, -0.46, 2, 1);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        // local -x is the wall side
        const v = o.kind === 'down' ? Math.round(210 - (1 - t) * 150) : Math.round(120 + (1 - t) * 100);
        c.fillStyle = `rgb(${v},${Math.round(v * 0.93)},${Math.round(v * 0.8)})`;
        c.fillRect(-1 + i * sw, -0.5, sw + 0.005, 1);
      }
      c.strokeStyle = 'rgba(20,12,5,.8)'; c.lineWidth = 0.025;
      for (let i = 1; i < n; i++) { c.beginPath(); c.moveTo(-1 + i * sw, -0.5); c.lineTo(-1 + i * sw, 0.5); c.stroke(); }
      c.strokeStyle = '#1a1009'; c.lineWidth = 0.06; c.strokeRect(-1, -0.5, 2, 1);
      if (o.kind === 'up') { c.lineWidth = 0.05; c.strokeStyle = '#4a3320'; c.beginPath(); c.moveTo(-1, -0.46); c.lineTo(1, -0.46); c.moveTo(-1, 0.46); c.lineTo(1, 0.46); c.stroke(); }
      c.fillStyle = 'rgba(20,12,5,.8)';
      c.beginPath();
      if (o.kind === 'down') { c.moveTo(0.1, -0.2); c.lineTo(-0.3, 0); c.lineTo(0.1, 0.2); } else { c.moveTo(-0.3, -0.2); c.lineTo(0.1, 0); c.lineTo(-0.3, 0.2); }
      c.closePath(); c.fill();
    });
  }
  function drawDoor(c, cp, d) {
    if (d.kind === 'arch') {
      at(c, cp, d.x + 0.5 + d.dx * 0.5, d.y + 0.5 + d.dy * 0.5, d.dx ? 0 : Math.PI / 2, (c) => {
        c.fillStyle = '#2a2420'; c.fillRect(-0.09, -0.5, 0.18, 0.12); c.fillRect(-0.09, 0.38, 0.18, 0.12);
      });
      return;
    }
    at(c, cp, d.x + 0.5 + d.dx * 0.5, d.y + 0.5 + d.dy * 0.5, d.dx ? 0 : Math.PI / 2, (c) => {
      c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(-0.08, -0.4, 0.2, 0.84);
      c.fillStyle = d.kind === 'locked' ? '#5b3a1c' : '#9a6630'; c.strokeStyle = '#1f1208'; c.lineWidth = 0.045;
      c.fillRect(-0.12, -0.42, 0.24, 0.84); c.strokeRect(-0.12, -0.42, 0.24, 0.84);
      c.strokeStyle = 'rgba(30,15,5,.45)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(0, -0.4); c.lineTo(0, 0.4); c.stroke();
      if (d.kind === 'locked') {
        c.fillStyle = '#3b3b3b'; c.fillRect(-0.12, -0.2, 0.24, 0.06); c.fillRect(-0.12, 0.14, 0.24, 0.06);
        c.fillStyle = '#e0b43a'; c.strokeStyle = '#4a3308'; c.lineWidth = 0.025; c.beginPath(); c.arc(0, 0, 0.065, 0, TAU); c.fill(); c.stroke();
      } else { c.fillStyle = '#d9c36a'; c.beginPath(); c.arc(0, 0.2, 0.035, 0, TAU); c.fill(); }
      c.fillStyle = '#2a2420'; c.fillRect(-0.14, -0.5, 0.28, 0.1); c.fillRect(-0.14, 0.4, 0.28, 0.1);
    });
  }
  function drawTree(c, cp, x, y, rng, shadowOnly) {
    const cx = (x + 0.5 + rng.float(-0.12, 0.12)) * cp, cy = (y + 0.5 + rng.float(-0.12, 0.12)) * cp;
    const R = cp * rng.float(0.62, 0.86);
    const pine = rng.chance(0.3);
    const v = rng.int(0, 2);
    if (shadowOnly) { c.fillStyle = 'rgba(0,0,0,.26)'; c.beginPath(); c.arc(cx + cp * 0.14, cy + cp * 0.2, R, 0, TAU); c.fill(); return; }
    const pal = pine ? ['#2a5846', '#33705a', '#47917a'] : [['#2e5a29', '#3f7a35', '#5ba04a'], ['#355d2a', '#4a8236', '#6aa84f'], ['#3b5b27', '#58852f', '#7cad45']][v];
    c.fillStyle = pal[0]; c.strokeStyle = 'rgba(15,35,15,.9)'; c.lineWidth = cp * 0.05;
    c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill(); c.stroke();
    const n = 5;
    for (let i = 0; i < n; i++) {
      const a = rng.float(0, TAU), d = R * rng.float(0.15, 0.5), r = R * rng.float(0.32, 0.5);
      c.fillStyle = pal[1 + (i % 2)];
      c.beginPath(); c.arc(cx + Math.cos(a) * d - R * 0.12, cy + Math.sin(a) * d - R * 0.14, r, 0, TAU); c.fill();
    }
    c.strokeStyle = 'rgba(10,30,10,.35)'; c.lineWidth = cp * 0.02;
    for (let i = 0; i < 6; i++) { const a = rng.float(0, TAU), d = R * rng.float(0.2, 0.8); c.beginPath(); c.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, R * 0.14, a, a + 2); c.stroke(); }
  }

  /* [town-organic] stone well (town square) */
  function drawWell(c, cp, o) {
    at(c, cp, o.x + 0.5, o.y + 0.5, 0, (c) => {
      c.fillStyle = 'rgba(0,0,0,.32)'; c.beginPath(); c.arc(0.07, 0.09, 0.44, 0, TAU); c.fill();
      c.fillStyle = '#8e8a80'; c.strokeStyle = '#1b120a'; c.lineWidth = 0.045;
      c.beginPath(); c.arc(0, 0, 0.42, 0, TAU); c.fill(); c.stroke();
      c.strokeStyle = 'rgba(30,25,20,.55)'; c.lineWidth = 0.025;
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + 0.2; c.beginPath(); c.moveTo(Math.cos(a) * 0.26, Math.sin(a) * 0.26); c.lineTo(Math.cos(a) * 0.42, Math.sin(a) * 0.42); c.stroke(); }
      c.beginPath(); c.arc(0, 0, 0.25, 0, TAU); c.fillStyle = '#1d3346'; c.fill(); c.strokeStyle = '#1b120a'; c.lineWidth = 0.04; c.stroke();
      c.lineCap = 'round'; c.strokeStyle = '#1b120a'; c.lineWidth = 0.11; c.beginPath(); c.moveTo(-0.5, 0); c.lineTo(0.5, 0); c.stroke();
      c.strokeStyle = '#7a4d22'; c.lineWidth = 0.06; c.stroke();
      c.fillStyle = '#6b4220'; c.strokeStyle = '#1b120a'; c.lineWidth = 0.03; c.beginPath(); c.arc(0, 0, 0.07, 0, TAU); c.fill(); c.stroke();
    });
  }

  /* ---------- buildings (town) ---------- */
  function drawBuilding(c, cp, b, rng) {
    const x = b.x * cp, y = b.y * cp, w = b.w * cp, h = b.h * cp;
    c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(x + cp * 0.14, y + cp * 0.18, w, h);
    c.fillStyle = '#a07646'; c.fillRect(x, y, w, h);
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
    for (let py = 0; py < b.h * 3; py++) {
      const yy = y + (py * cp) / 3;
      c.fillStyle = `rgba(${rng.chance(0.5) ? '255,230,180' : '60,30,10'},${rng.float(0.03, 0.12)})`;
      c.fillRect(x, yy, w, cp / 3);
      c.strokeStyle = 'rgba(50,28,10,.45)'; c.lineWidth = Math.max(1, cp * 0.018);
      c.beginPath(); c.moveTo(x, yy); c.lineTo(x + w, yy); c.stroke();
      // plank joints
      let jx = x + rng.float(0, cp * 1.5);
      while (jx < x + w) { c.beginPath(); c.moveTo(jx, yy); c.lineTo(jx, yy + cp / 3); c.stroke(); jx += rng.float(cp * 1.2, cp * 2.8); }
    }
    c.restore();
    // walls
    const d = b.door;
    const segs = [];
    for (let i = 0; i < b.w; i++) { segs.push([b.x + i, b.y, b.x + i + 1, b.y, 0, i]); segs.push([b.x + i, b.y + b.h, b.x + i + 1, b.y + b.h, 1, i]); }
    for (let i = 0; i < b.h; i++) { segs.push([b.x, b.y + i, b.x, b.y + i + 1, 2, i]); segs.push([b.x + b.w, b.y + i, b.x + b.w, b.y + i + 1, 3, i]); }
    const isDoorSeg = (s) => {
      if (d.dy < 0) return s[4] === 0 && s[0] === d.x;
      if (d.dy > 0) return s[4] === 1 && s[0] === d.x;
      if (d.dx < 0) return s[4] === 2 && s[1] === d.y;
      return s[4] === 3 && s[1] === d.y;
    };
    const wallPass = (col, lw) => {
      c.strokeStyle = col; c.lineWidth = lw * cp; c.lineCap = 'butt';
      c.beginPath();
      for (const s of segs) { if (isDoorSeg(s)) continue; c.moveTo(s[0] * cp, s[1] * cp); c.lineTo(s[2] * cp, s[3] * cp); }
      c.stroke();
    };
    wallPass('#16100b', 0.3);
    wallPass('#6e6153', 0.17);
    c.fillStyle = '#16100b';
    const post = 0.3 * cp;
    const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]];
    for (const [px, py] of corners) c.fillRect(px * cp - post / 2, py * cp - post / 2, post, post);
    // jambs
    const ex = d.x + (d.dx > 0 ? 1 : 0), ey = d.y + (d.dy > 0 ? 1 : 0);
    const jambs = d.dx ? [[ex, d.y], [ex, d.y + 1]] : [[d.x, ey], [d.x + 1, ey]];
    for (const [px, py] of jambs) c.fillRect(px * cp - post / 2, py * cp - post / 2, post, post);
    c.fillStyle = '#6e6153';
    for (const [px, py] of jambs) c.fillRect(px * cp - post * 0.32, py * cp - post * 0.32, post * 0.64, post * 0.64);
  }

  /* ---------- main entry ---------- */
  const PAL = {
    dungeon: { rock: '#1b1510', floor: '#cdbd98', blot: [[120, 98, 60], [235, 220, 175], [150, 130, 95]] },
    cave: { rock: '#1d1712', floor: '#bba986', blot: [[100, 80, 50], [225, 205, 160], [130, 110, 75]] },
  };
  const UNDER = (t) => t === 'dungeon' || t === 'cave';

  /* ---------- grid lines (shared by the classic and the painted renderer) -----------------------------------------
     Each line = a soft light halo (so it still reads on dark floors, water and at night) + a dark core. Strength is a setting:
     'light' (old look), 'normal' (default before v1-24 look-ish) and 'bold' (new default). Night swaps the core to light. */
  DM.GRID_STRENGTHS = ['light', 'normal', 'bold'];
  DM.gridStrength = (() => { try { const v = localStorage.getItem('mapforge-grid-strength'); return DM.GRID_STRENGTHS.includes(v) ? v : 'bold'; } catch (e) { return 'bold'; } })();
  DM.gridNight = false;
  DM.setGridStrength = (v) => { if (!DM.GRID_STRENGTHS.includes(v)) return; DM.gridStrength = v; try { localStorage.setItem('mapforge-grid-strength', v); } catch (e) { /* ignore */ } };
  const GRID_STYLE = {
    light:  { core: 0.30, coreU: 0.42, w: 1.00, halo: 0.00, haloW: 0 },   // the original look (before v1-24)
    normal: { core: 0.60, coreU: 0.68, w: 1.30, halo: 0.26, haloW: 2.8 },
    bold:   { core: 0.82, coreU: 0.86, w: 1.55, halo: 0.36, haloW: 3.2 },
  };
  DM.drawGridLines = function (gc, cp, under, draw) {
    const st = GRID_STYLE[DM.gridStrength] || GRID_STYLE.bold, base = Math.max(1.5, cp * 0.032), night = !!DM.gridNight;
    const stroke = (style, lw) => { gc.save(); gc.strokeStyle = style; gc.lineWidth = lw; gc.lineCap = 'butt'; gc.beginPath(); draw(gc); gc.stroke(); gc.restore(); };
    if (night) { // light lines with a dark halo
      if (st.halo > 0) stroke(`rgba(10,8,30,${(st.halo * 0.8).toFixed(3)})`, base * st.haloW);
      stroke(`rgba(232,240,255,${Math.min(0.95, st.core + 0.1).toFixed(3)})`, base * st.w);
    } else {
      if (st.halo > 0) stroke(`rgba(255,252,236,${st.halo.toFixed(3)})`, base * st.haloW);
      const a = under ? st.coreU : st.core, col = under ? '30,20,8' : '8,6,4';
      stroke(`rgba(${col},${a.toFixed(3)})`, base * st.w);
    }
  };

  DM.drawGridClassic = (map, gc, cp) => drawGrid(map, gc, cp);
  // (x, y) -> true if a drawn path covers that square. DM.gridPath = { map, mask: Uint8Array } set by js/draw.js.
  // (x, y) -> true if a generated tree / bush / boulder on that square was erased with the Draw tool's eraser (js/trees.js): the square gets grid lines
  DM.gridOpenCell = (map) => (x, y) => x >= 0 && y >= 0 && x < map.w && y < map.h && !!(DM.Trees && DM.Trees.active && DM.Trees.isCut(x, y));
  DM.gridPathCell = (map) => { const gp = DM.gridPath; if (!gp || !gp.mask || gp.w !== map.w || gp.h !== map.h) return () => false; const m = gp.mask, W = map.w; return (x, y) => x >= 0 && y >= 0 && x < W && y < map.h && m[y * W + x] === 1; };
  function drawGrid(map, gc, cp) {
    const W = map.w, H = map.h, under = UNDER(map.type);
    const open = (x, y) => map.tiles[y * W + x] !== T.ROCK;
    const pcp = DM.gridPathCell(map), oc = DM.gridOpenCell(map); // squares covered by drawn paths, and squares of erased generated trees (js/trees.js), get grid lines too
    const pc = (x, y) => pcp(x, y) || oc(x, y);
    DM.drawGridLines(gc, cp, under, (p) => {
      for (let y = 0; y < H; y++) for (let x = 0; x <= W; x++) {
        if (under && !(x > 0 && x < W && ((open(x - 1, y) && open(x, y)) || pc(x - 1, y) || pc(x, y)))) continue;
        p.moveTo(x * cp, y * cp); p.lineTo(x * cp, (y + 1) * cp);
      }
      for (let y = 0; y <= H; y++) for (let x = 0; x < W; x++) {
        if (under && !(y > 0 && y < H && ((open(x, y - 1) && open(x, y)) || pc(x, y - 1) || pc(x, y)))) continue;
        p.moveTo(x * cp, y * cp); p.lineTo((x + 1) * cp, y * cp);
      }
    });
  }

  function grassTexture(c, rng, W, H, cp) {
    blotches(c, rng, W, H, (W * H) / (cp * cp) * 1.2, cp * 0.8, cp * 2.2, [[40, 75, 30], [140, 175, 80], [70, 110, 45], [95, 140, 55]], 0.22);
    c.lineCap = 'round'; c.lineWidth = Math.max(1, cp * 0.02);
    const n = ((W * H) / (cp * cp)) * 2.5;
    for (let i = 0; i < n; i++) {
      const x = rng.float(0, W), y = rng.float(0, H), s = cp * rng.float(0.05, 0.1);
      c.strokeStyle = rng.chance(0.5) ? 'rgba(30,60,20,.5)' : 'rgba(150,190,90,.45)';
      c.beginPath(); c.moveTo(x, y); c.lineTo(x - s * 0.7, y - s * 1.4); c.moveTo(x, y); c.lineTo(x + s * 0.2, y - s * 1.6); c.moveTo(x, y); c.lineTo(x + s * 0.8, y - s * 1.3); c.stroke();
    }
  }
  function waterRegion(map, g, cp, rng, mask) {
    paintRegion(g.canvas, mask, {
      outline: { color: '#1b3a4a', width: cp * 0.06 },
      fill: '#3f86a6',
      texture: (c) => {
        const W = c.canvas.width, H = c.canvas.height;
        blotches(c, rng, W, H, ((W * H) / (cp * cp)) * 0.8, cp * 0.8, cp * 2, [[20, 70, 100], [120, 190, 215], [60, 120, 160]], 0.22);
        c.strokeStyle = 'rgba(210,240,250,.45)'; c.lineWidth = Math.max(1, cp * 0.025); c.lineCap = 'round';
        for (let i = 0; i < ((W * H) / (cp * cp)) * 1.2; i++) {
          const x = rng.float(0, W), y = rng.float(0, H), r = cp * rng.float(0.1, 0.2);
          c.beginPath(); c.arc(x, y, r, Math.PI * 1.15, Math.PI * 1.85); c.stroke();
        }
      },
      inner: { color: 'rgba(10,40,60,.55)', blur: cp * 0.35 },
    });
  }

  function underground(map, g, cp, rng) {
    const W = map.w * cp, H = map.h * cp, pal = PAL[map.type];
    g.fillStyle = pal.rock; g.fillRect(0, 0, W, H);
    blotches(g, rng, W, H, ((W * H) / (cp * cp)) * 0.7, cp * 0.8, cp * 2.2, [[60, 46, 30], [8, 6, 4], [80, 62, 40]], 0.35);
    // hatching next to walls
    g.strokeStyle = 'rgba(125,98,62,.5)'; g.lineWidth = Math.max(1, cp * 0.022); g.lineCap = 'round';
    const tl = (x, y) => (x < 0 || y < 0 || x >= map.w || y >= map.h ? T.ROCK : map.tiles[y * map.w + x]);
    g.beginPath();
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      if (tl(x, y) !== T.ROCK) continue;
      let near = false;
      for (let yy = -1; yy <= 1 && !near; yy++) for (let xx = -1; xx <= 1; xx++) if (tl(x + xx, y + yy) !== T.ROCK) { near = true; break; }
      if (!near) continue;
      const n = rng.int(3, 6);
      for (let i = 0; i < n; i++) {
        const px = (x + rng.float(0.05, 0.95)) * cp, py = (y + rng.float(0.05, 0.95)) * cp, l = cp * rng.float(0.1, 0.22);
        g.moveTo(px, py); g.lineTo(px + l, py - l);
      }
    }
    g.stroke();
    const crisp = map.type === 'dungeon';
    const isFloor = (x, y) => map.tiles[y * map.w + x] !== T.ROCK;
    const mask = crisp ? crispMask(map, cp, isFloor) : smoothMask(map, cp, isFloor, 0.55);
    paintRegion(g.canvas, mask, {
      outline: { color: '#0a0705', width: cp * 0.13, shadow: cp * 0.55, shadowColor: 'rgba(0,0,0,.75)' },
      fill: pal.floor,
      texture: (c) => {
        blotches(c, rng, W, H, ((W * H) / (cp * cp)) * 1.6, cp * 0.7, cp * 2.4, pal.blot, 0.2);
        cracks(c, rng, W, H, ((W * H) / (cp * cp)) * 0.1, cp, 'rgba(70,52,28,.4)');
        pebbles(c, rng, W, H, ((W * H) / (cp * cp)) * 1.5, cp, 'rgba(255,245,215,.45)', 'rgba(60,45,25,.4)');
      },
      inner: { color: 'rgba(45,28,10,.6)', blur: cp * 0.3 },
    });
    release(mask);
    let hasWater = false;
    for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] === T.WATER) { hasWater = true; break; }
    if (hasWater) { const wm = smoothMask(map, cp, (x, y) => map.tiles[y * map.w + x] === T.WATER, 0.5); waterRegion(map, g, cp, rng, wm); release(wm); }
    for (const d of map.doors) drawDoor(g, cp, d);
    for (const o of map.objs) {
      if (o.t === 'chest') drawChest(g, cp, o);
      else if (o.t === 'pillar') drawPillar(g, cp, o);
      else if (o.t === 'stairs') drawStairs(g, cp, o);
      else if (o.t === 'stal') drawBoulder(g, cp, o, ['#77695a', '#9a8b78', '#2a2219']);
    }
  }

  function outdoors(map, g, cp, rng) {
    const W = map.w * cp, H = map.h * cp, town = map.type === 'town';
    g.fillStyle = '#587f3f'; g.fillRect(0, 0, W, H);
    grassTexture(g, rng, W, H, cp);
    const has = (t) => { for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] === t) return true; return false; };
    const at2 = (x, y) => map.tiles[y * map.w + x];
    const dirt = (fill, olc, tex) => (c) => {
      blotches(c, rng, W, H, ((W * H) / (cp * cp)) * 1.0, cp * 0.6, cp * 1.6, tex, 0.3);
      pebbles(c, rng, W, H, ((W * H) / (cp * cp)) * 3, cp, 'rgba(240,225,190,.55)', 'rgba(60,40,20,.5)');
    };
    if (has(T.PATH)) {
      const m = smoothMask(map, cp, (x, y) => at2(x, y) === T.PATH || (town && at2(x, y) === T.COBBLE && false), 0.6);
      paintRegion(g.canvas, m, { outline: { color: 'rgba(60,45,20,.8)', width: cp * 0.07 }, fill: '#a78d5f', texture: dirt('', '', [[110, 85, 45], [200, 175, 120], [140, 110, 65]]) });
      release(m);
    }
    if (has(T.COBBLE)) {
      const m = smoothMask(map, cp, (x, y) => at2(x, y) === T.COBBLE, 0.35);
      paintRegion(g.canvas, m, {
        outline: { color: '#3d372f', width: cp * 0.07 },
        fill: '#8e8576',
        texture: (c) => {
          for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
            if (at2(x, y) !== T.COBBLE) continue;
            for (let i = 0; i < 6; i++) {
              const px = (x + rng.float(0.05, 0.95)) * cp, py = (y + rng.float(0.05, 0.95)) * cp;
              const v = rng.int(110, 175);
              c.fillStyle = `rgb(${v},${v - 6},${v - 18})`; c.strokeStyle = 'rgba(40,34,26,.7)'; c.lineWidth = Math.max(1, cp * 0.02);
              c.beginPath(); c.ellipse(px, py, cp * rng.float(0.13, 0.2), cp * rng.float(0.1, 0.16), rng.float(0, 3), 0, TAU); c.fill(); c.stroke();
            }
          }
        },
      });
      release(m);
    }
    // [town-organic] fallback drawing for the new town tiles in the classic renderer (the painted renderer textures them)
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const t = at2(x, y), px = x * cp, py = y * cp;
      if (t === T.FIELD) {
        g.fillStyle = '#b39a4e'; g.fillRect(px, py, cp, cp);
        g.strokeStyle = 'rgba(90,70,25,.45)'; g.lineWidth = Math.max(1, cp * 0.05);
        for (let k = 1; k < 3; k++) { g.beginPath(); g.moveTo(px, py + (k * cp) / 3); g.lineTo(px + cp, py + (k * cp) / 3); g.stroke(); }
      } else if (t === T.GARDEN) {
        g.fillStyle = '#6b4a2b'; g.fillRect(px, py, cp, cp);
        g.fillStyle = '#7fae45';
        for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(px + ((i + 0.5) * cp) / 3, py + ((j + 0.5) * cp) / 3, cp * 0.09, 0, TAU); g.fill(); }
      } else if (t === T.FENCE) {
        g.strokeStyle = '#6b4a2b'; g.lineWidth = Math.max(1.5, cp * 0.08);
        const horiz = at2(x - 1, y) === T.FENCE || at2(x + 1, y) === T.FENCE || !(at2(x, y - 1) === T.FENCE || at2(x, y + 1) === T.FENCE);
        g.beginPath();
        if (horiz) { g.moveTo(px, py + cp * 0.5); g.lineTo(px + cp, py + cp * 0.5); } else { g.moveTo(px + cp * 0.5, py); g.lineTo(px + cp * 0.5, py + cp); }
        g.stroke();
        g.fillStyle = '#4a3119'; g.fillRect(px + cp * 0.42, py + cp * 0.42, cp * 0.16, cp * 0.16);
      }
    }
    if (has(T.WATER)) { const wm = smoothMask(map, cp, (x, y) => at2(x, y) === T.WATER, 0.6); waterRegion(map, g, cp, rng, wm); release(wm); }
    // [town-organic] bridges (planks) drawn over the water
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      if (at2(x, y) !== T.BRIDGE) continue;
      const px = x * cp, py = y * cp;
      g.fillStyle = '#8a6236'; g.fillRect(px, py, cp, cp);
      g.strokeStyle = 'rgba(40,25,10,.6)'; g.lineWidth = Math.max(1, cp * 0.04);
      const horiz = at2(x - 1, y) === T.WATER || at2(x + 1, y) === T.WATER;
      for (let k = 1; k < 4; k++) { g.beginPath(); if (horiz) { g.moveTo(px + (k * cp) / 4, py); g.lineTo(px + (k * cp) / 4, py + cp); } else { g.moveTo(px, py + (k * cp) / 4); g.lineTo(px + cp, py + (k * cp) / 4); } g.stroke(); }
    }
    for (const b of map.buildings) drawBuilding(g, cp, b, rng);
    for (const b of map.extraBuildings || []) drawBuilding(g, cp, b, rng); // drawn rooms (js/rooms.js)
    for (const d of map.doors) drawDoor(g, cp, d);
    for (const o of map.objs) {
      switch (o.t) {
        case 'chest': drawChest(g, cp, o); break;
        case 'boulder': if (!(DM.Trees && DM.Trees.active)) drawBoulder(g, cp, o, ['#8d8d86', '#b0b0a8', '#2f2f2c']); break;
        case 'bush': if (!(DM.Trees && DM.Trees.active)) drawBush(g, cp, o); break;
        case 'campfire': drawCampfire(g, cp, o); break;
        case 'log': drawLog(g, cp, o); break;
        case 'fountain': drawFountain(g, cp, o); break;
        case 'stall': drawStall(g, cp, o); break;
        case 'table': drawTable(g, cp, o); break;
        case 'bed': drawBed(g, cp, o); break;
        case 'barrel': drawBarrel(g, cp, o); break;
        case 'well': drawWell(g, cp, o); break; // [town-organic] well in the market square
      }
    }
    // trees: shadows first, then canopies (row order)
    const tr = DM.makeRng(map.seed + '|trees');
    const trees = [];
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) if (at2(x, y) === T.TREE) trees.push([x, y, tr.int(1, 1e9)]);
    if (!(DM.Trees && DM.Trees.active)) { // generated trees are drawn with the decor tree art on the decor layer (js/trees.js)
      for (const [x, y, s] of trees) drawTree(g, cp, x, y, DM.makeRng('t' + s), true);
      for (const [x, y, s] of trees) drawTree(g, cp, x, y, DM.makeRng('t' + s), false);
    }
  }

  /* Canvas memory budget. A Large town at 64-ish px/cell is a 3200x1800 canvas (23 MB) and the app keeps several of
     those alive (map, grid, decor, shops + the painted-map cache). Android Chrome silently blanks canvases once the
     page passes its canvas-memory limit, so on phones / low-RAM devices every full-map layer is capped to
     DM.pxBudget backing pixels. DM.pxCap is the self-tuning cap: app.js lowers it when a layer comes back blank. */
  DM.lowMem = (() => {
    try {
      const m = /[?&#]lowmem=([01])/.exec(location.href); if (m) return m[1] === '1';
      const nv = navigator;
      if (/Android|iPhone|iPad|iPod|Mobile/i.test(nv.userAgent || '')) return true;
      if (nv.deviceMemory && nv.deviceMemory <= 4) return true;
      return !!(nv.maxTouchPoints > 1 && matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 900);
    } catch (e) { return false; }
  })();
  /* phones: the big static layers (map, grid, decor, shops, night) get CPU-backed canvases (willReadFrequently). A GPU-backed
     canvas lives in GPU memory that Android may discard under pressure (-> a blank layer); a CPU canvas can't be discarded
     and the compositor just uploads its bitmap. Must run before the canvas's first getContext call. */
  DM.soft = (c) => { if (DM.lowMem && c && !c.__soft) { c.__soft = true; try { c.getContext('2d', { willReadFrequently: true }); } catch (e) { /* ignore */ } } return c; };
  DM.pxBudget = DM.lowMem ? 2.8e6 : 0; // max backing pixels per full-map layer (0 = unlimited)
  DM.pxCap = 0;                         // runtime override set by the blank-layer recovery (smaller wins)
  try { const v = +localStorage.getItem('mapforge-pxcap'); if (v > 0 && DM.lowMem) DM.pxCap = v; } catch (e) { /* ignore */ }
  DM.cellPx = (map) => {
    let cp = Math.min(64, Math.floor(3200 / map.w));
    const b = Math.min(DM.pxBudget || Infinity, DM.pxCap || Infinity);
    if (b < Infinity) cp = Math.min(cp, Math.max(10, Math.floor(Math.sqrt(b / (map.w * map.h)))));
    return cp;
  };

  DM.render = function (map, canv) {
    const cp = DM.cellPx(map);
    const W = map.w * cp, H = map.h * cp;
    canv.main.width = W; canv.main.height = H; canv.grid.width = W; canv.grid.height = H; canv.grid.getContext('2d').clearRect(0, 0, W, H);
    const g = canv.main.getContext('2d');
    const rng = DM.makeRng(`${map.seed}|r|${map.type}|${map.size}`);
    if (UNDER(map.type)) underground(map, g, cp, rng); else outdoors(map, g, cp, rng);
    drawGrid(map, canv.grid.getContext('2d'), cp);
    return { cp, W, H };
  };
})(window);
