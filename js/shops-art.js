/* MapForge — realistic shop art (procedural, offline). Loaded before shops.js, which falls back to its simple vector
 * painters for anything missing here. Hand-painted top-down look:
 *   - every prop is painted once into an offscreen sprite (kind | size | rotation | variant | cell px) and blitted from an
 *     LRU cache, so a big town costs a few dozen paints, not hundreds;
 *   - one light from the north-west for the whole map (props are painted per rotation so highlights stay NW);
 *   - wood with planks, grain and knots; steel with a specular streak; glass bottles with varied liquids and glints;
 *     individual items (bottles, jars, books, loaves, bolts of cloth, gems, coins, mugs, candles);
 *   - soft drop shadow + rim light on every sprite; ambient occlusion along shop walls; textured shop floors;
 *   - seeded scatter decals (straw, coal dust, flour, thread, dried herbs) so the same seed always looks the same. */
(function (g) {
  'use strict';
  const DM = g.DM; if (!DM) return;
  const TAU = Math.PI * 2, PI = Math.PI;
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
  const rngOf = (seed) => { let x = (Math.imul(seed | 0, 2654435761) ^ 0x5bd1e995) | 0; if (!x) x = 1; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; }; };
  const hexc = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  // k>0 lighten toward warm white, k<0 darken
  const tone = (h, k) => { const c = hexc(h), t = [255, 246, 222]; return `rgb(${c.map((v, i) => Math.round(k >= 0 ? v + (t[i] - v) * k : v * (1 + k))).join(',')})`; };
  const rgba = (h, a) => { const c = hexc(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };
  const INK = 'rgba(24,14,6,.9)';
  function rr(c, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  const circ = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); };
  const ink = (c, lw, a) => { c.lineWidth = lw || 0.035; c.strokeStyle = a == null ? INK : `rgba(24,14,6,${a})`; c.stroke(); };
  const poly = (c, pts) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); };
  // linear gradient across a box along the light: lit side -> base -> shadow side
  function litG(c, P, cx, cy, R, base, hi, lo) { const [lx, ly] = P.L, gr = c.createLinearGradient(cx + lx * R, cy + ly * R, cx - lx * R, cy - ly * R); gr.addColorStop(0, tone(base, hi == null ? 0.22 : hi)); gr.addColorStop(0.5, base); gr.addColorStop(1, tone(base, lo == null ? -0.32 : lo)); return gr; }
  function domeG(c, P, cx, cy, R, base, hi, lo) { const [lx, ly] = P.L, gr = c.createRadialGradient(cx + lx * R * 0.45, cy + ly * R * 0.45, R * 0.05, cx, cy, R * 1.05); gr.addColorStop(0, tone(base, hi == null ? 0.45 : hi)); gr.addColorStop(0.55, base); gr.addColorStop(1, tone(base, lo == null ? -0.42 : lo)); return gr; }
  // light rim on the lit edges and a dark rim on the far edges of any path
  function rim(c, P, pathFn, d, lite, dark) {
    const [lx, ly] = P.L; c.save(); pathFn(); c.clip(); c.lineJoin = 'round';
    c.save(); c.translate(-lx * d, -ly * d); pathFn(); c.strokeStyle = lite || 'rgba(255,240,205,.5)'; c.lineWidth = d * 1.2; c.stroke(); c.restore();
    c.save(); c.translate(lx * d, ly * d); pathFn(); c.strokeStyle = dark || 'rgba(15,8,2,.38)'; c.lineWidth = d * 1.5; c.stroke(); c.restore(); c.restore();
  }
  const wob = (c, P, x1, y1, x2, y2, amp) => { const mx = (x1 + x2) / 2 + (P.r() - 0.5) * amp, my = (y1 + y2) / 2 + (P.r() - 0.5) * amp; c.beginPath(); c.moveTo(x1, y1); c.quadraticCurveTo(mx, my, x2, y2); c.stroke(); };

  /* ------------------------------------------------------------------ materials */
  // planks across a rect (horizontal boards when horiz); every board has its own tone, seams, grain, knots, nails
  function wood(c, P, x, y, w, h, o) {
    o = o || {}; const base = o.base || '#8a5a2c', horiz = o.horiz !== false, n = o.n || Math.max(2, Math.round((horiz ? h : w) / 0.22)), rad = o.r == null ? 0.05 : o.r;
    rr(c, x, y, w, h, rad); c.fillStyle = litG(c, P, x + w / 2, y + h / 2, Math.max(w, h) * 0.6, base, 0.18, -0.3); c.fill();
    c.save(); rr(c, x, y, w, h, rad); c.clip();
    for (let i = 0; i < n; i++) {
      const bx = horiz ? x : x + (w / n) * i, by = horiz ? y + (h / n) * i : y, bw = horiz ? w : w / n, bh = horiz ? h / n : h;
      c.fillStyle = P.r() < 0.5 ? `rgba(255,225,170,${0.05 + P.r() * 0.14})` : `rgba(40,20,5,${0.05 + P.r() * 0.16})`; c.fillRect(bx, by, bw, bh);
      c.strokeStyle = 'rgba(55,32,12,.32)'; c.lineWidth = 0.008;
      for (let k = 0; k < 3; k++) { const gy = horiz ? by + bh * (0.2 + 0.3 * k + P.r() * 0.1) : 0, gx = horiz ? 0 : bx + bw * (0.2 + 0.3 * k + P.r() * 0.1); if (horiz) wob(c, P, bx, gy, bx + bw, gy + (P.r() - 0.5) * 0.04, 0.05); else wob(c, P, gx, by, gx + (P.r() - 0.5) * 0.04, by + bh, 0.05); }
      if (P.r() < 0.28 && Math.min(bw, bh) > 0.1) { const kx = bx + bw * (0.2 + P.r() * 0.6), ky = by + bh * (0.3 + P.r() * 0.4); c.beginPath(); c.ellipse(kx, ky, 0.035, 0.022, 0, 0, TAU); c.fillStyle = 'rgba(45,24,8,.55)'; c.fill(); c.strokeStyle = 'rgba(30,15,4,.5)'; c.lineWidth = 0.008; c.stroke(); }
      if (i) { c.strokeStyle = 'rgba(25,12,3,.7)'; c.lineWidth = 0.014; c.beginPath(); if (horiz) { c.moveTo(bx, by); c.lineTo(bx + bw, by); } else { c.moveTo(bx, by); c.lineTo(bx, by + bh); } c.stroke(); c.strokeStyle = 'rgba(255,230,180,.16)'; c.lineWidth = 0.008; c.beginPath(); if (horiz) { c.moveTo(bx, by - 0.012); c.lineTo(bx + bw, by - 0.012); } else { c.moveTo(bx - 0.012, by); c.lineTo(bx - 0.012, by + bh); } c.stroke(); }
    }
    if (o.nails) { c.fillStyle = 'rgba(30,25,22,.75)'; for (let i = 0; i < n; i++) for (const t of [0.07, 0.93]) { const nx = horiz ? x + w * t : x + (w / n) * (i + 0.5), ny = horiz ? y + (h / n) * (i + 0.5) : y + h * t; circ(c, nx, ny, 0.011); c.fill(); } }
    c.restore();
    rim(c, P, () => rr(c, x, y, w, h, rad), 0.022); rr(c, x, y, w, h, rad); ink(c, 0.03);
  }
  function metal(c, P, pathFn, base, cx, cy, R) {
    const [lx, ly] = P.L, gr = c.createLinearGradient(cx + lx * R, cy + ly * R, cx - lx * R, cy - ly * R);
    gr.addColorStop(0, tone(base, 0.55)); gr.addColorStop(0.28, tone(base, 0.15)); gr.addColorStop(0.5, base); gr.addColorStop(0.72, tone(base, 0.32)); gr.addColorStop(1, tone(base, -0.5));
    pathFn(); c.fillStyle = gr; c.fill(); rim(c, P, pathFn, 0.016, 'rgba(255,255,255,.55)', 'rgba(5,5,10,.45)'); pathFn(); ink(c, 0.028);
  }
  function stoneBlock(c, P, x, y, w, h, base) { // mortar-bedded masonry, each block its own tone
    c.fillStyle = '#3a3330'; c.fillRect(x, y, w, h); const bh = 0.17; let yy = y, row = 0;
    while (yy < y + h - 0.01) { const hh = Math.min(bh, y + h - yy); let xx = x - (row % 2 ? 0.1 : 0); while (xx < x + w - 0.01) { const bw = 0.22 + P.r() * 0.14, x0 = Math.max(x, xx), x1 = Math.min(x + w, xx + bw); if (x1 - x0 > 0.03) { rr(c, x0 + 0.01, yy + 0.01, x1 - x0 - 0.02, hh - 0.02, 0.025); c.fillStyle = tone(base, (P.r() - 0.5) * 0.35); c.fill(); c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(x0 + 0.02, yy + 0.015, x1 - x0 - 0.04, 0.022); } xx += bw; } yy += hh; row++; }
  }
  const spark = (c, x, y, r, col) => { const gr = c.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(255,200,100,0)'); c.fillStyle = gr; c.fillRect(x - r, y - r, 2 * r, 2 * r); };

  /* ------------------------------------------------------------------ little items (reused by shelves, tables, cases) */
  const LIQ = ['#3fbf7f', '#c04dcf', '#4da3e0', '#e0b73a', '#d9473f', '#7dd3c0', '#e8e0b0', '#7a5ae0'];
  const ITEM = {
    bottle(c, P, x, y, r, col) { // seen from above: round body, neck ring, cork, glints
      c.fillStyle = 'rgba(0,0,0,.3)'; circ(c, x + r * 0.28, y + r * 0.34, r); c.fill();
      circ(c, x, y, r); c.fillStyle = domeG(c, P, x, y, r, col, 0.5, -0.5); c.fill(); ink(c, r * 0.14, 0.85);
      circ(c, x, y, r * 0.66); c.strokeStyle = 'rgba(255,255,255,.28)'; c.lineWidth = r * 0.12; c.stroke();
      circ(c, x, y, r * 0.36); c.fillStyle = 'rgba(235,245,255,.5)'; c.fill(); c.strokeStyle = 'rgba(20,20,30,.5)'; c.lineWidth = r * 0.07; c.stroke();
      circ(c, x, y, r * 0.22); c.fillStyle = '#b88a55'; c.fill(); c.strokeStyle = 'rgba(40,20,5,.8)'; c.lineWidth = r * 0.06; c.stroke();
      const a = Math.atan2(P.L[1], P.L[0]); c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = r * 0.16; c.beginPath(); c.arc(x, y, r * 0.78, a - 0.55, a + 0.55); c.stroke();
      c.fillStyle = 'rgba(255,255,255,.85)'; circ(c, x + P.L[0] * r * 0.42, y + P.L[1] * r * 0.42, r * 0.07); c.fill();
    },
    vial(c, P, x, y, r, col, ang) { // lying test-tube vial
      c.save(); c.translate(x, y); c.rotate(ang || 0);
      c.fillStyle = 'rgba(0,0,0,.28)'; rr(c, -r * 1.7 + r * 0.25, -r * 0.6 + r * 0.35, r * 3.4, r * 1.2, r * 0.6); c.fill();
      const gr = c.createLinearGradient(0, -r * 0.6, 0, r * 0.6); gr.addColorStop(0, tone(col, 0.55)); gr.addColorStop(0.5, col); gr.addColorStop(1, tone(col, -0.5));
      rr(c, -r * 1.7, -r * 0.6, r * 3.4, r * 1.2, r * 0.6); c.fillStyle = gr; c.fill(); ink(c, r * 0.12, 0.8);
      rr(c, -r * 1.7, -r * 0.6, r * 0.8, r * 1.2, r * 0.4); c.fillStyle = '#b88a55'; c.fill(); ink(c, r * 0.1, 0.8);
      c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = r * 0.16; c.beginPath(); c.moveTo(-r * 0.7, -r * 0.3); c.lineTo(r * 1.3, -r * 0.3); c.stroke(); c.restore();
    },
    jar(c, P, x, y, r, col) {
      c.fillStyle = 'rgba(0,0,0,.3)'; circ(c, x + r * 0.26, y + r * 0.32, r); c.fill();
      circ(c, x, y, r); c.fillStyle = domeG(c, P, x, y, r, col, 0.3, -0.4); c.fill(); ink(c, r * 0.14, 0.85);
      circ(c, x, y, r * 0.74); c.fillStyle = litG(c, P, x, y, r, '#8a6a42', 0.3, -0.3); c.fill(); ink(c, r * 0.08, 0.7);
      c.strokeStyle = 'rgba(30,15,5,.4)'; c.lineWidth = r * 0.05; for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(x + Math.cos(i * 1.3) * r * 0.2, y + Math.sin(i * 1.3) * r * 0.2); c.lineTo(x + Math.cos(i * 1.3) * r * 0.7, y + Math.sin(i * 1.3) * r * 0.7); c.stroke(); }
      c.fillStyle = '#efe3c0'; rr(c, x - r * 0.3, y - r * 0.12, r * 0.6, r * 0.24, r * 0.05); c.fill();
    },
    bookRow(c, P, x, y, w, h) { // tops of books standing side by side
      const cols = ['#7a2630', '#2d4a7a', '#2f6a45', '#6a4a2a', '#5a3a6a', '#8a6a2a', '#3a3a44']; let xx = x;
      while (xx < x + w - 0.04) {
        const bw = Math.min(x + w - xx, 0.06 + P.r() * 0.07), bh = h * (0.82 + P.r() * 0.18), col = cols[Math.floor(P.r() * cols.length)];
        c.fillStyle = litG(c, P, xx + bw / 2, y + bh / 2, bh / 2, col, 0.25, -0.35); c.fillRect(xx, y + (h - bh), bw, bh * 0.82);
        c.fillStyle = '#e8dcb8'; c.fillRect(xx + 0.005, y + (h - bh) + bh * 0.82, bw - 0.01, bh * 0.18);
        c.strokeStyle = 'rgba(20,10,5,.75)'; c.lineWidth = 0.01; c.strokeRect(xx, y + (h - bh), bw, bh);
        if (P.r() < 0.5) { c.fillStyle = 'rgba(230,190,90,.8)'; c.fillRect(xx, y + (h - bh) + bh * 0.2, bw, 0.012); }
        xx += bw;
      }
    },
    loaf(c, P, x, y, rx, ry, ang) {
      c.save(); c.translate(x, y); c.rotate(ang || 0);
      c.fillStyle = 'rgba(0,0,0,.28)'; c.beginPath(); c.ellipse(rx * 0.12, ry * 0.2, rx, ry, 0, 0, TAU); c.fill();
      c.beginPath(); c.ellipse(0, 0, rx, ry, 0, 0, TAU); c.fillStyle = domeG(c, P, 0, 0, Math.max(rx, ry), '#d9944c', 0.4, -0.4); c.fill(); ink(c, 0.016, 0.7);
      c.strokeStyle = 'rgba(255,225,160,.7)'; c.lineWidth = Math.min(rx, ry) * 0.18; for (let i = -1; i <= 1; i++) { c.beginPath(); c.moveTo(i * rx * 0.45 - rx * 0.12, -ry * 0.55); c.quadraticCurveTo(i * rx * 0.45, 0, i * rx * 0.45 + rx * 0.12, ry * 0.55); c.stroke(); }
      c.strokeStyle = 'rgba(120,60,15,.55)'; c.lineWidth = 0.008; for (let i = -1; i <= 1; i++) { c.beginPath(); c.moveTo(i * rx * 0.45 + rx * 0.1, -ry * 0.5); c.quadraticCurveTo(i * rx * 0.45 + rx * 0.2, 0, i * rx * 0.45 + rx * 0.22, ry * 0.5); c.stroke(); }
      c.fillStyle = 'rgba(255,255,255,.55)'; for (let i = 0; i < 7; i++) { c.fillRect((P.r() - 0.5) * rx * 1.5, (P.r() - 0.5) * ry * 1.4, 0.008, 0.008); } c.restore();
    },
    bolt(c, P, x, y, len, th, col, pat) { // bolt of cloth lying across the shelf, seen from above
      c.save(); c.translate(x, y); const hl = len / 2, ht = th / 2;
      c.fillStyle = 'rgba(0,0,0,.28)'; rr(c, -hl + 0.025, -ht + 0.04, len, th, ht); c.fill();
      const gr = c.createLinearGradient(0, -ht, 0, ht); gr.addColorStop(0, tone(col, 0.35)); gr.addColorStop(0.45, col); gr.addColorStop(1, tone(col, -0.45));
      rr(c, -hl, -ht, len, th, ht * 0.8); c.fillStyle = gr; c.fill();
      c.save(); rr(c, -hl, -ht, len, th, ht * 0.8); c.clip(); c.strokeStyle = tone(col, pat % 2 ? 0.5 : -0.35); c.lineWidth = 0.014;
      if (pat % 3 === 0) for (let i = -hl; i < hl; i += 0.07) { c.beginPath(); c.moveTo(i, -ht); c.lineTo(i, ht); c.stroke(); }
      else if (pat % 3 === 1) for (let j = -2; j <= 2; j++) { c.beginPath(); c.moveTo(-hl, j * ht * 0.4); c.lineTo(hl, j * ht * 0.4); c.stroke(); }
      else { c.fillStyle = tone(col, 0.55); for (let i = -hl + 0.05; i < hl; i += 0.1) for (const j of [-0.4, 0.4]) { circ(c, i + (j > 0 ? 0.05 : 0), j * ht, 0.012); c.fill(); } }
      c.restore();
      c.beginPath(); c.ellipse(-hl + 0.012, 0, ht * 0.38, ht * 0.95, 0, 0, TAU); c.fillStyle = tone(col, 0.3); c.fill(); ink(c, 0.012, 0.6);
      c.beginPath(); c.ellipse(-hl + 0.012, 0, ht * 0.15, ht * 0.4, 0, 0, TAU); c.strokeStyle = 'rgba(30,15,5,.6)'; c.lineWidth = 0.01; c.stroke();
      rr(c, -hl, -ht, len, th, ht * 0.8); ink(c, 0.016, 0.65); c.restore();
    },
    gem(c, P, x, y, r, col) {
      const n = 6, pts = []; for (let i = 0; i < n; i++) pts.push([x + Math.cos(i / n * TAU - 0.4) * r, y + Math.sin(i / n * TAU - 0.4) * r]);
      c.fillStyle = 'rgba(0,0,0,.3)'; poly(c, pts.map(([a, b]) => [a + r * 0.2, b + r * 0.3])); c.fill();
      for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; poly(c, [[x, y], a, b]); const k = Math.cos(i / n * TAU - 0.4 + 0.5 - Math.atan2(P.L[1], P.L[0]) - PI / n); c.fillStyle = tone(col, k * 0.45 - 0.05); c.fill(); }
      poly(c, pts); ink(c, r * 0.12, 0.8); c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = r * 0.06; for (const p of pts) { c.beginPath(); c.moveTo(x, y); c.lineTo(p[0], p[1]); c.stroke(); }
      c.fillStyle = '#fff'; c.fillRect(x - r * 0.5, y - r * 0.5 - r * 0.02, r * 0.35, r * 0.04); c.fillRect(x - r * 0.34, y - r * 0.5 - r * 0.2, r * 0.04, r * 0.4);
    },
    coin(c, P, x, y, r) { c.fillStyle = 'rgba(0,0,0,.3)'; circ(c, x + r * 0.22, y + r * 0.3, r); c.fill(); circ(c, x, y, r); c.fillStyle = domeG(c, P, x, y, r, '#d9a72a', 0.55, -0.35); c.fill(); ink(c, r * 0.14, 0.8); circ(c, x, y, r * 0.66); c.strokeStyle = 'rgba(120,80,10,.6)'; c.lineWidth = r * 0.1; c.stroke(); c.fillStyle = 'rgba(255,255,255,.7)'; circ(c, x - r * 0.35, y - r * 0.38, r * 0.14); c.fill(); },
    candle(c, P, x, y, r) { spark(c, x, y, r * 4, 'rgba(255,200,110,.38)'); c.fillStyle = 'rgba(0,0,0,.3)'; circ(c, x + r * 0.3, y + r * 0.4, r); c.fill(); circ(c, x, y, r); c.fillStyle = domeG(c, P, x, y, r, '#efe3c0', 0.3, -0.25); c.fill(); ink(c, r * 0.14, 0.7); circ(c, x, y, r * 0.5); c.fillStyle = '#fff0b0'; c.fill(); spark(c, x, y, r * 0.95, 'rgba(255,250,215,.9)'); },
    mug(c, P, x, y, r, ang) { c.save(); c.translate(x, y); c.rotate(ang || 0); c.fillStyle = 'rgba(0,0,0,.3)'; circ(c, r * 0.3, r * 0.4, r); c.fill(); c.beginPath(); c.arc(r * 1.0, 0, r * 0.5, -1.4, 1.4); c.strokeStyle = '#8a8d94'; c.lineWidth = r * 0.28; c.stroke(); circ(c, 0, 0, r); c.fillStyle = litG(c, P, 0, 0, r, '#9aa0a8', 0.4, -0.35); c.fill(); ink(c, r * 0.12, 0.8); circ(c, 0, 0, r * 0.78); c.fillStyle = '#c98a22'; c.fill(); circ(c, -r * 0.12, -r * 0.1, r * 0.42); c.fillStyle = '#f2e6bd'; c.fill(); c.strokeStyle = 'rgba(120,70,10,.5)'; c.lineWidth = r * 0.05; c.stroke(); c.fillStyle = 'rgba(255,255,255,.85)'; circ(c, -r * 0.3, -r * 0.32, r * 0.1); c.fill(); c.restore(); },
    plate(c, P, x, y, r) { c.fillStyle = 'rgba(0,0,0,.28)'; circ(c, x + r * 0.2, y + r * 0.3, r); c.fill(); circ(c, x, y, r); c.fillStyle = domeG(c, P, x, y, r, '#e8e4d8', 0.2, -0.25); c.fill(); ink(c, r * 0.08, 0.7); circ(c, x, y, r * 0.62); c.strokeStyle = 'rgba(150,140,120,.6)'; c.lineWidth = r * 0.06; c.stroke(); for (let i = 0; i < 4; i++) { c.fillStyle = ['#a85a2a', '#4a8a3a', '#d9b04a', '#8a3a2a'][i]; circ(c, x + (P.r() - 0.5) * r, y + (P.r() - 0.5) * r * 0.8, r * 0.17); c.fill(); } },
    sack(c, P, x, y, r, col) { c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); c.ellipse(x + r * 0.2, y + r * 0.3, r, r * 0.88, 0, 0, TAU); c.fill(); c.beginPath(); c.ellipse(x, y, r, r * 0.88, 0.3, 0, TAU); c.fillStyle = domeG(c, P, x, y, r, col || '#cdb98b', 0.3, -0.38); c.fill(); ink(c, r * 0.08, 0.75); c.strokeStyle = 'rgba(90,70,40,.3)'; c.lineWidth = 0.006; for (let i = -4; i <= 4; i++) { c.beginPath(); c.moveTo(x - r, y + i * r * 0.2); c.lineTo(x + r, y + i * r * 0.2); c.stroke(); } c.beginPath(); c.moveTo(x - r * 0.3, y - r * 0.5); c.quadraticCurveTo(x, y - r * 1.05, x + r * 0.3, y - r * 0.5); c.fillStyle = tone(col || '#cdb98b', -0.15); c.fill(); ink(c, r * 0.07, 0.7); c.strokeStyle = '#6b4a2a'; c.lineWidth = r * 0.12; c.beginPath(); c.moveTo(x - r * 0.3, y - r * 0.48); c.lineTo(x + r * 0.3, y - r * 0.48); c.stroke(); },
    scroll(c, P, x, y, len, ang) { c.save(); c.translate(x, y); c.rotate(ang || 0); c.fillStyle = 'rgba(0,0,0,.25)'; rr(c, -len / 2 + 0.02, -0.025 + 0.03, len, 0.07, 0.03); c.fill(); rr(c, -len / 2, -0.035, len, 0.07, 0.035); c.fillStyle = litG(c, P, 0, 0, 0.05, '#eadfbb', 0.2, -0.2); c.fill(); ink(c, 0.01, 0.6); for (const s of [-1, 1]) { circ(c, s * len / 2, 0, 0.04); c.fillStyle = '#d6c690'; c.fill(); ink(c, 0.01, 0.6); } c.restore(); },
  };

  /* ------------------------------------------------------------------ props (unit cells, back = north; P = {w,h,r,L,s}) */
  const PAINT = {};
  PAINT.anvil = (c, P) => {
    circ(c, 0.5, 0.56, 0.37); c.fillStyle = domeG(c, P, 0.5, 0.56, 0.37, '#7a5230', 0.3, -0.45); c.fill(); ink(c, 0.03);
    c.strokeStyle = 'rgba(50,28,10,.5)'; c.lineWidth = 0.01; for (const r of [0.29, 0.21, 0.13, 0.06]) { circ(c, 0.5, 0.56, r); c.stroke(); } c.beginPath(); c.moveTo(0.5, 0.56); c.lineTo(0.78, 0.46); c.stroke();
    const A = [[0.1, 0.36], [0.6, 0.36], [0.9, 0.46], [0.6, 0.55], [0.58, 0.63], [0.2, 0.63], [0.3, 0.54], [0.1, 0.52]];
    metal(c, P, () => poly(c, A), '#7d838c', 0.5, 0.5, 0.5);
    c.strokeStyle = 'rgba(255,255,255,.7)'; c.lineWidth = 0.018; c.beginPath(); c.moveTo(0.14, 0.395); c.lineTo(0.6, 0.395); c.stroke();
    c.fillStyle = 'rgba(10,10,15,.8)'; c.fillRect(0.45, 0.42, 0.05, 0.05); c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 0.008; for (let i = 0; i < 6; i++) wob(c, P, 0.15 + P.r() * 0.4, 0.38 + P.r() * 0.15, 0.2 + P.r() * 0.4, 0.4 + P.r() * 0.15, 0.03);
    // hammer + tongs lying in front
    c.save(); c.translate(0.18, 0.86); c.rotate(-0.25); rr(c, 0, -0.025, 0.34, 0.05, 0.02); c.fillStyle = litG(c, P, 0.17, 0, 0.17, '#8a5a2c'); c.fill(); ink(c, 0.012, 0.8); metal(c, P, () => rr(c, 0.3, -0.07, 0.14, 0.14, 0.02), '#6b7079', 0.37, 0, 0.1); c.restore();
    c.strokeStyle = '#3b3f46'; c.lineWidth = 0.03; c.beginPath(); c.moveTo(0.58, 0.92); c.lineTo(0.9, 0.8); c.moveTo(0.58, 0.86); c.lineTo(0.9, 0.78); c.stroke();
  };
  PAINT.forge = (c, P) => {
    c.fillStyle = '#2a211c'; rr(c, 0.03, 0.02, 0.94, 0.94, 0.07); c.fill(); stoneBlock(c, P, 0.04, 0.03, 0.92, 0.92, '#7a736b'); rr(c, 0.03, 0.02, 0.94, 0.94, 0.07); ink(c, 0.035);
    rr(c, 0.19, 0.17, 0.62, 0.6, 0.05); c.fillStyle = '#17100c'; c.fill(); ink(c, 0.03);
    const gr = c.createRadialGradient(0.5, 0.48, 0.02, 0.5, 0.48, 0.34); gr.addColorStop(0, '#fff6b0'); gr.addColorStop(0.25, '#ffb43a'); gr.addColorStop(0.6, '#e0541c'); gr.addColorStop(1, 'rgba(90,20,8,.9)');
    circ(c, 0.5, 0.48, 0.3); c.fillStyle = gr; c.fill();
    for (let i = 0; i < 14; i++) { const a = P.r() * TAU, d = P.r() * 0.26; circ(c, 0.5 + Math.cos(a) * d, 0.48 + Math.sin(a) * d * 0.9, 0.018 + P.r() * 0.03); c.fillStyle = P.r() < 0.5 ? '#2a1a14' : '#ffcf5a'; c.fill(); }
    const soot = c.createLinearGradient(0, 0.02, 0, 0.3); soot.addColorStop(0, 'rgba(0,0,0,.55)'); soot.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = soot; c.fillRect(0.04, 0.03, 0.92, 0.28);
    rim(c, P, () => rr(c, 0.19, 0.17, 0.62, 0.6, 0.05), 0.012, 'rgba(255,200,120,.25)', 'rgba(0,0,0,.4)');
    // bellows
    c.save(); c.translate(0.74, 0.7); c.rotate(0.35); c.beginPath(); c.moveTo(-0.02, -0.12); c.lineTo(0.2, -0.07); c.lineTo(0.2, 0.07); c.lineTo(-0.02, 0.12); c.closePath(); c.fillStyle = litG(c, P, 0.1, 0, 0.12, '#7a4a28'); c.fill(); ink(c, 0.02); c.strokeStyle = 'rgba(30,15,5,.7)'; c.lineWidth = 0.012; for (let i = 1; i < 5; i++) { c.beginPath(); c.moveTo(-0.02 + i * 0.044, -0.12 + i * 0.012); c.lineTo(-0.02 + i * 0.044, 0.12 - i * 0.012); c.stroke(); } rr(c, -0.16, -0.025, 0.15, 0.05, 0.02); c.fillStyle = '#3b3f46'; c.fill(); c.restore();
  };
  PAINT.hearth = (c, P) => {
    stoneBlock(c, P, 0.03, 0.03, 0.94, 0.9, '#8a7a6a'); rr(c, 0.03, 0.03, 0.94, 0.9, 0.06); ink(c, 0.035);
    rr(c, 0.17, 0.2, 0.66, 0.58, 0.06); c.fillStyle = '#15100c'; c.fill(); ink(c, 0.03);
    const sg = c.createLinearGradient(0, 0.2, 0, 0.6); sg.addColorStop(0, 'rgba(0,0,0,.6)'); sg.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = sg; c.fillRect(0.17, 0.2, 0.66, 0.4);
    c.lineCap = 'round'; for (const [x1, y1, x2, y2] of [[0.28, 0.66, 0.72, 0.5], [0.28, 0.5, 0.72, 0.68], [0.3, 0.58, 0.7, 0.58]]) { c.strokeStyle = '#1b1008'; c.lineWidth = 0.1; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); c.strokeStyle = '#5a3a1c'; c.lineWidth = 0.07; c.stroke(); c.strokeStyle = 'rgba(30,15,5,.6)'; c.lineWidth = 0.01; c.beginPath(); c.moveTo(x1 + 0.03, y1 - 0.02); c.lineTo(x2 - 0.03, y2 - 0.02); c.stroke(); }
    spark(c, 0.5, 0.57, 0.3, 'rgba(255,230,120,.95)'); const gr = c.createRadialGradient(0.5, 0.57, 0.01, 0.5, 0.57, 0.24); gr.addColorStop(0, '#fff4b0'); gr.addColorStop(0.4, '#ffa22e'); gr.addColorStop(1, 'rgba(200,60,20,0)'); circ(c, 0.5, 0.57, 0.24); c.fillStyle = gr; c.fill();
    wood(c, P, 0.0, 0.0, 1.0, 0.1, { base: '#5a3a1c', n: 1, r: 0.03 });
  };
  PAINT.weaponRack = (c, P) => {
    wood(c, P, 0.07, 0.04, 0.86, 0.24, { base: '#7a4a22', n: 2, horiz: true, nails: true });
    const v = P.s % 3, ws = [['sword', 'axe', 'spear'], ['sword', 'sword', 'mace'], ['spear', 'sword', 'axe']][v];
    ws.forEach((k, i) => {
      const x = 0.22 + i * 0.28; c.lineCap = 'round';
      if (k === 'sword') { metal(c, P, () => poly(c, [[x - 0.03, 0.22], [x + 0.03, 0.22], [x + 0.025, 0.82], [x, 0.9], [x - 0.025, 0.82]]), '#aab0b8', x, 0.55, 0.06); c.strokeStyle = 'rgba(40,45,55,.45)'; c.lineWidth = 0.01; c.beginPath(); c.moveTo(x, 0.28); c.lineTo(x, 0.8); c.stroke(); rr(c, x - 0.1, 0.2, 0.2, 0.045, 0.02); c.fillStyle = litG(c, P, x, 0.22, 0.1, '#b08a3a'); c.fill(); ink(c, 0.012, 0.8); circ(c, x, 0.13, 0.03); c.fillStyle = '#c9a23a'; c.fill(); ink(c, 0.01, 0.8); }
      else if (k === 'axe') { c.strokeStyle = INK; c.lineWidth = 0.065; c.beginPath(); c.moveTo(x, 0.2); c.lineTo(x, 0.9); c.stroke(); c.strokeStyle = litG(c, P, x, 0.5, 0.3, '#8a5a2c'); c.lineWidth = 0.045; c.stroke(); metal(c, P, () => { c.beginPath(); c.moveTo(x, 0.62); c.quadraticCurveTo(x + 0.2, 0.58, x + 0.16, 0.8); c.quadraticCurveTo(x + 0.08, 0.76, x, 0.76); c.closePath(); }, '#9aa0a8', x + 0.08, 0.7, 0.1); }
      else if (k === 'spear') { c.strokeStyle = INK; c.lineWidth = 0.055; c.beginPath(); c.moveTo(x, 0.2); c.lineTo(x, 0.78); c.stroke(); c.strokeStyle = litG(c, P, x, 0.5, 0.3, '#8a5a2c'); c.lineWidth = 0.036; c.stroke(); metal(c, P, () => poly(c, [[x, 0.96], [x + 0.06, 0.8], [x, 0.74], [x - 0.06, 0.8]]), '#aab0b8', x, 0.85, 0.08); }
      else { c.strokeStyle = INK; c.lineWidth = 0.06; c.beginPath(); c.moveTo(x, 0.2); c.lineTo(x, 0.74); c.stroke(); c.strokeStyle = '#7a4a22'; c.lineWidth = 0.04; c.stroke(); metal(c, P, () => circ(c, x, 0.82, 0.1), '#8a9098', x, 0.82, 0.1); c.fillStyle = 'rgba(0,0,0,.5)'; for (let a = 0; a < 6; a++) { circ(c, x + Math.cos(a * 1.05) * 0.08, 0.82 + Math.sin(a * 1.05) * 0.08, 0.016); c.fill(); } }
    });
  };
  PAINT.toolRack = (c, P) => {
    wood(c, P, 0.07, 0.04, 0.86, 0.22, { base: '#6a4020', n: 2, nails: true });
    [[0.22, 'hammer'], [0.5, 'tongs'], [0.76, 'saw']].forEach(([x, k]) => {
      c.lineCap = 'round';
      if (k === 'hammer') { c.strokeStyle = INK; c.lineWidth = 0.06; c.beginPath(); c.moveTo(x, 0.2); c.lineTo(x, 0.78); c.stroke(); c.strokeStyle = '#8a5a2c'; c.lineWidth = 0.04; c.stroke(); metal(c, P, () => rr(c, x - 0.1, 0.72, 0.2, 0.14, 0.02), '#6b7079', x, 0.79, 0.1); }
      else if (k === 'tongs') { c.strokeStyle = '#2a2d33'; c.lineWidth = 0.05; c.beginPath(); c.moveTo(x - 0.03, 0.2); c.lineTo(x - 0.07, 0.82); c.moveTo(x + 0.03, 0.2); c.lineTo(x + 0.07, 0.82); c.stroke(); c.strokeStyle = '#8a9098'; c.lineWidth = 0.022; c.stroke(); }
      else { metal(c, P, () => poly(c, [[x - 0.05, 0.22], [x + 0.05, 0.22], [x + 0.03, 0.82], [x - 0.03, 0.82]]), '#a0a6ae', x, 0.5, 0.06); c.strokeStyle = 'rgba(0,0,0,.5)'; c.lineWidth = 0.01; for (let y = 0.28; y < 0.8; y += 0.04) { c.beginPath(); c.moveTo(x + 0.03, y); c.lineTo(x + 0.05, y + 0.02); c.stroke(); } }
    });
  };
  PAINT.bar = (c, P) => {
    const w = P.w; // kegs behind
    for (let i = 0; i < w; i++) { const x = 0.5 + i; circ(c, x, 0.19, 0.17); c.fillStyle = domeG(c, P, x, 0.19, 0.17, '#7a5026', 0.3, -0.4); c.fill(); ink(c, 0.03); c.strokeStyle = 'rgba(40,25,10,.7)'; c.lineWidth = 0.014; circ(c, x, 0.19, 0.12); c.stroke(); circ(c, x, 0.19, 0.06); c.stroke(); circ(c, x + 0.04, 0.09, 0.02); c.fillStyle = '#b8a060'; c.fill(); }
    c.fillStyle = 'rgba(0,0,0,.28)'; rr(c, 0.05, 0.42, w - 0.06, 0.58, 0.07); c.fill();
    wood(c, P, 0.02, 0.36, w - 0.04, 0.58, { base: '#7a4a22', n: 4, horiz: false, nails: false, r: 0.07 });
    c.fillStyle = 'rgba(255,225,170,.16)'; c.fillRect(0.06, 0.4, w - 0.12, 0.1); // polished lit edge
    c.strokeStyle = 'rgba(25,12,3,.55)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(0.05, 0.82); c.lineTo(w - 0.05, 0.82); c.stroke();
    for (let i = 0; i < w; i++) { ITEM.mug(c, P, 0.3 + i + (P.r() - 0.5) * 0.12, 0.58, 0.075, P.r() * TAU); ITEM.mug(c, P, 0.66 + i + (P.r() - 0.5) * 0.1, 0.66, 0.07, P.r() * TAU); if (i === 1) ITEM.bottle(c, P, 0.5 + i, 0.58, 0.075, LIQ[P.s % 8]); }
    ITEM.plate(c, P, w - 0.28, 0.6, 0.09);
  };
  PAINT.goodsShelf = (c, P) => {
    const w = P.w; wood(c, P, 0.03, 0.03, w - 0.06, 0.58, { base: '#7a4c26', n: 2, horiz: true, nails: true });
    c.fillStyle = 'rgba(15,8,2,.55)'; c.fillRect(0.07, 0.07, w - 0.14, 0.2); c.fillRect(0.07, 0.33, w - 0.14, 0.2); // shelf wells
    for (let i = 0; i < w * 3; i++) { const x = 0.15 + i / 3.05, k = Math.floor(P.r() * 4);
      for (const y of [0.17, 0.43]) { if (k === 0) ITEM.jar(c, P, x + 0.06, y, 0.09, LIQ[Math.floor(P.r() * 8)]); else if (k === 1) { rr(c, x - 0.03, y - 0.09, 0.2, 0.16, 0.02); c.fillStyle = litG(c, P, x, y, 0.1, '#b98a4a'); c.fill(); ink(c, 0.012, 0.8); c.strokeStyle = 'rgba(60,35,10,.6)'; c.lineWidth = 0.008; c.beginPath(); c.moveTo(x + 0.07, y - 0.09); c.lineTo(x + 0.07, y + 0.07); c.stroke(); } else if (k === 2) { circ(c, x + 0.06, y, 0.085); c.fillStyle = domeG(c, P, x + 0.06, y, 0.085, '#a07a44', 0.3, -0.3); c.fill(); ink(c, 0.012, 0.8); c.strokeStyle = 'rgba(50,30,10,.6)'; c.lineWidth = 0.01; for (let r = 0.02; r < 0.085; r += 0.02) { circ(c, x + 0.06, y, r); c.stroke(); } } else ITEM.bottle(c, P, x + 0.06, y, 0.085, LIQ[Math.floor(P.r() * 8)]); }
    }
  };
  PAINT.counter = (c, P) => {
    const w = P.w; c.fillStyle = 'rgba(0,0,0,.25)'; rr(c, 0.09, 0.22, w - 0.1, 0.72, 0.08); c.fill();
    wood(c, P, 0.05, 0.14, w - 0.1, 0.72, { base: '#7a4a22', n: 5, horiz: false, r: 0.08 });
    // ledger, quill, scales, coins
    c.save(); c.translate(0.32, 0.5); c.rotate(-0.12); rr(c, -0.14, -0.1, 0.28, 0.2, 0.01); c.fillStyle = '#e8dcb8'; c.fill(); ink(c, 0.012, 0.8); c.strokeStyle = 'rgba(40,30,20,.55)'; c.lineWidth = 0.006; for (let i = -3; i <= 3; i++) { c.beginPath(); c.moveTo(-0.12, i * 0.025); c.lineTo(-0.01, i * 0.025); c.moveTo(0.01, i * 0.025); c.lineTo(0.12, i * 0.025); c.stroke(); } c.strokeStyle = '#5a3a1c'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(0, -0.1); c.lineTo(0, 0.1); c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 0.014; c.beginPath(); c.moveTo(0.18, 0.08); c.lineTo(0.3, -0.1); c.stroke(); c.restore();
    for (let i = 0; i < 5; i++) ITEM.coin(c, P, 0.62 + (i % 2) * 0.02 + 0.0, 0.55 - i * 0.012 + 0.1, 0.05);
    ITEM.coin(c, P, 0.74, 0.6, 0.05); ITEM.coin(c, P, 0.8, 0.5, 0.05);
    c.strokeStyle = '#8a7a30'; c.lineWidth = 0.016; c.beginPath(); c.moveTo(w - 0.5, 0.35); c.lineTo(w - 0.2, 0.35); c.moveTo(w - 0.35, 0.35); c.lineTo(w - 0.35, 0.55); c.stroke(); for (const x of [w - 0.5, w - 0.2]) { circ(c, x, 0.5, 0.07); c.fillStyle = 'rgba(210,180,60,.8)'; c.fill(); ink(c, 0.012, 0.7); }
  };
  PAINT.potionShelf = (c, P) => {
    const w = P.w; wood(c, P, 0.03, 0.03, w - 0.06, 0.6, { base: '#4a2e1a', n: 2, horiz: true, nails: true });
    c.fillStyle = 'rgba(8,4,1,.6)'; c.fillRect(0.07, 0.07, w - 0.14, 0.22); c.fillRect(0.07, 0.35, w - 0.14, 0.22);
    for (const y of [0.18, 0.46]) for (let i = 0, x = 0.18; x < w - 0.12; i++) {
      const k = Math.floor(P.r() * 3), col = LIQ[Math.floor(P.r() * 8)];
      if (k === 0) { ITEM.bottle(c, P, x, y, 0.09 + P.r() * 0.015, col); x += 0.25; } else if (k === 1) { ITEM.vial(c, P, x + 0.05, y, 0.05, col, (P.r() - 0.5) * 0.4); x += 0.27; } else { ITEM.jar(c, P, x, y, 0.095, col); x += 0.25; }
    }
    c.fillStyle = 'rgba(255,255,255,.08)'; c.fillRect(0.07, 0.07, w - 0.14, 0.04);
  };
  PAINT.cauldron = (c, P) => {
    for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + 0.2; circ(c, 0.5 + Math.cos(a) * 0.43, 0.5 + Math.sin(a) * 0.43, 0.075); c.fillStyle = domeG(c, P, 0.5 + Math.cos(a) * 0.43, 0.5 + Math.sin(a) * 0.43, 0.075, '#6e6a64', 0.3, -0.4); c.fill(); ink(c, 0.015, 0.7); }
    spark(c, 0.5, 0.5, 0.5, 'rgba(255,140,40,.35)');
    circ(c, 0.5, 0.5, 0.36); c.fillStyle = domeG(c, P, 0.5, 0.5, 0.36, '#34343a', 0.45, -0.55); c.fill(); ink(c, 0.035);
    circ(c, 0.5, 0.5, 0.27); const gr = c.createRadialGradient(0.46, 0.46, 0.01, 0.5, 0.5, 0.28); gr.addColorStop(0, '#e6ffd8'); gr.addColorStop(0.45, '#6fe08f'); gr.addColorStop(1, '#238a4e'); c.fillStyle = gr; c.fill(); ink(c, 0.02, 0.7);
    c.strokeStyle = 'rgba(220,255,220,.55)'; c.lineWidth = 0.014; c.beginPath(); c.arc(0.5, 0.5, 0.17, 0.3, 4.2); c.stroke(); c.beginPath(); c.arc(0.5, 0.5, 0.1, 3.5, 6.8); c.stroke();
    for (const [x, y, r] of [[0.4, 0.42, 0.045], [0.58, 0.55, 0.035], [0.5, 0.62, 0.03], [0.6, 0.38, 0.028], [0.36, 0.56, 0.025]]) { circ(c, x, y, r); c.fillStyle = 'rgba(235,255,235,.75)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 0.006; c.stroke(); }
    c.strokeStyle = '#6b4a2a'; c.lineWidth = 0.035; c.lineCap = 'round'; c.beginPath(); c.moveTo(0.58, 0.46); c.lineTo(0.92, 0.2); c.stroke(); circ(c, 0.58, 0.46, 0.05); c.fillStyle = '#8a8d94'; c.fill(); ink(c, 0.012, 0.7);
    rim(c, P, () => circ(c, 0.5, 0.5, 0.36), 0.016, 'rgba(255,255,255,.4)', 'rgba(0,0,0,.4)');
  };
  PAINT.orbTable = (c, P) => {
    circ(c, 0.5, 0.5, 0.43); c.fillStyle = domeG(c, P, 0.5, 0.5, 0.43, '#3b2a66', 0.3, -0.45); c.fill(); ink(c, 0.03);
    c.strokeStyle = '#d4af37'; c.lineWidth = 0.03; circ(c, 0.5, 0.5, 0.37); c.stroke(); c.lineWidth = 0.012; circ(c, 0.5, 0.5, 0.31); c.stroke();
    c.fillStyle = 'rgba(230,200,110,.8)'; for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; c.save(); c.translate(0.5 + Math.cos(a) * 0.34, 0.5 + Math.sin(a) * 0.34); c.rotate(a); c.fillRect(-0.012, -0.03, 0.024, 0.06); c.restore(); }
    spark(c, 0.5, 0.5, 0.42, 'rgba(180,140,255,.55)');
    circ(c, 0.5, 0.5, 0.17); c.fillStyle = '#2a2230'; c.fill(); ink(c, 0.02);
    circ(c, 0.5, 0.5, 0.15); const gr = c.createRadialGradient(0.45, 0.44, 0.01, 0.5, 0.5, 0.16); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.35, '#c8b0ff'); gr.addColorStop(0.8, '#6a44c8'); gr.addColorStop(1, '#3a2090'); c.fillStyle = gr; c.fill();
    c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 0.01; c.beginPath(); c.arc(0.5, 0.52, 0.09, 0.4, 3.6); c.stroke(); c.fillStyle = 'rgba(255,255,255,.9)'; circ(c, 0.45, 0.44, 0.03); c.fill();
    ITEM.candle(c, P, 0.2, 0.3, 0.03); ITEM.candle(c, P, 0.8, 0.66, 0.03); for (let i = 0; i < 3; i++) { c.save(); c.translate(0.3 + i * 0.1, 0.78); c.rotate(-0.4 + i * 0.4); rr(c, -0.04, -0.06, 0.08, 0.12, 0.01); c.fillStyle = '#efe3c0'; c.fill(); ink(c, 0.008, 0.7); c.fillStyle = '#7a4ae0'; c.fillRect(-0.02, -0.02, 0.04, 0.04); c.restore(); }
  };
  PAINT.runes = (c, P) => {
    const R = 0.92; c.lineCap = 'round'; c.fillStyle = 'rgba(100,60,190,.2)'; circ(c, 1, 1, R); c.fill();
    c.strokeStyle = 'rgba(205,175,255,.95)'; c.lineWidth = 0.05; circ(c, 1, 1, R); c.stroke(); c.lineWidth = 0.025; circ(c, 1, 1, R - 0.14); c.stroke();
    c.beginPath(); for (let i = 0; i < 5; i++) { const a = -PI / 2 + i * 4 * PI / 5; c[i ? 'lineTo' : 'moveTo'](1 + Math.cos(a) * (R - 0.14), 1 + Math.sin(a) * (R - 0.14)); } c.closePath(); c.stroke();
    c.lineWidth = 0.02; for (let i = 0; i < 16; i++) { const a = i / 16 * TAU, r0 = R - 0.1, r1 = R - 0.02; c.beginPath(); c.moveTo(1 + Math.cos(a) * r0, 1 + Math.sin(a) * r0); c.lineTo(1 + Math.cos(a) * r1 + Math.sin(a) * 0.03 * (i % 3 - 1), 1 + Math.sin(a) * r1); c.stroke(); }
    for (let i = 0; i < 5; i++) { const a = -PI / 2 + i * TAU / 5; ITEM.candle(c, P, 1 + Math.cos(a) * (R - 0.14), 1 + Math.sin(a) * (R - 0.14), 0.04); }
  };
  PAINT.pew = (c, P) => {
    const w = P.w; wood(c, P, 0.05, 0.3, w - 0.1, 0.42, { base: '#9a6a3a', n: 3, horiz: true, nails: true, r: 0.05 }); wood(c, P, 0.05, 0.22, w - 0.1, 0.14, { base: '#6b4424', n: 1, r: 0.04 });
    wood(c, P, 0.2, 0.72, w - 0.4, 0.12, { base: '#5a3a1c', n: 1, r: 0.04 }); // kneeler
    c.save(); c.translate(w * 0.62, 0.52); c.rotate(0.15); rr(c, -0.07, -0.05, 0.14, 0.1, 0.01); c.fillStyle = '#6a2630'; c.fill(); ink(c, 0.01, 0.8); c.fillStyle = '#d8c070'; c.fillRect(-0.05, -0.01, 0.1, 0.012); c.restore();
  };
  PAINT.horse = (c, P) => {
    const hs = [['#8a4e26', '#3a2210'], ['#3a2a20', '#150e0a'], ['#c9a679', '#e8dcc0'], ['#8a8a90', '#3a3a40'], ['#a0522d', '#2a160a']][P.s % 5], len = P.h;
    rr(c, 0.03, 0.03, 0.94, len - 0.06, 0.04); c.fillStyle = '#d6b865'; c.fill(); c.save(); rr(c, 0.03, 0.03, 0.94, len - 0.06, 0.04); c.clip();
    for (let i = 0; i < 90; i++) { const x = P.r(), y = P.r() * len, a = P.r() * PI; c.strokeStyle = P.r() < 0.5 ? 'rgba(150,108,35,.55)' : 'rgba(255,235,150,.55)'; c.lineWidth = 0.012; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * 0.1, y + Math.sin(a) * 0.1); c.stroke(); } c.restore();
    c.strokeStyle = INK; c.lineWidth = 0.09; c.strokeRect(0.05, 0.05, 0.9, len - 0.1); c.strokeStyle = '#7a5230'; c.lineWidth = 0.065; c.strokeRect(0.05, 0.05, 0.9, len - 0.1); c.strokeStyle = 'rgba(255,230,180,.3)'; c.lineWidth = 0.014; c.beginPath(); c.moveTo(0.04, 0.03); c.lineTo(0.96, 0.03); c.stroke();
    const cy = len * 0.62; c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); c.ellipse(0.55, cy + 0.06, 0.2, 0.46, 0, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(0.5, cy, 0.2, 0.46, 0, 0, TAU); c.fillStyle = domeG(c, P, 0.5, cy, 0.46, hs[0], 0.4, -0.45); c.fill(); ink(c, 0.03);
    c.strokeStyle = 'rgba(255,255,255,.18)'; c.lineWidth = 0.05; c.beginPath(); c.moveTo(0.4, cy - 0.3); c.quadraticCurveTo(0.36, cy, 0.4, cy + 0.3); c.stroke();
    c.beginPath(); c.ellipse(0.5, len * 0.42, 0.13, 0.2, 0, 0, TAU); c.fillStyle = domeG(c, P, 0.5, len * 0.42, 0.2, hs[0], 0.35, -0.45); c.fill(); ink(c, 0.025); c.beginPath(); c.ellipse(0.5, len * 0.27, 0.115, 0.2, 0, 0, TAU); c.fillStyle = domeG(c, P, 0.5, len * 0.27, 0.2, hs[0], 0.45, -0.45); c.fill(); ink(c, 0.028); c.beginPath(); c.ellipse(0.5, len * 0.14, 0.085, 0.07, 0, 0, TAU); c.fillStyle = tone(hs[0], -0.1); c.fill(); ink(c, 0.02); circ(c, 0.47, len * 0.135, 0.012); c.fillStyle = '#0a0806'; c.fill(); circ(c, 0.53, len * 0.135, 0.012); c.fill();
    c.beginPath(); c.moveTo(0.4, len * 0.2); c.lineTo(0.37, len * 0.12); c.lineTo(0.43, len * 0.17); c.moveTo(0.6, len * 0.2); c.lineTo(0.63, len * 0.12); c.lineTo(0.57, len * 0.17); c.fillStyle = hs[0]; c.fill(); ink(c, 0.02);
    c.strokeStyle = hs[1]; c.lineWidth = 0.07; c.lineCap = 'round'; c.beginPath(); c.moveTo(0.5, len * 0.3); c.lineTo(0.5, len * 0.5); c.stroke(); c.lineWidth = 0.02; for (let i = 0; i < 6; i++) { c.beginPath(); c.moveTo(0.47 + i * 0.012, len * 0.3); c.lineTo(0.47 + i * 0.012 + (P.r() - 0.5) * 0.03, len * 0.5); c.stroke(); }
    c.lineWidth = 0.075; c.beginPath(); c.moveTo(0.5, len * 0.96 - 0.12); c.quadraticCurveTo(0.6, len * 0.96, 0.48, len * 0.97); c.stroke();
    c.fillStyle = '#0a0806'; circ(c, 0.44, len * 0.25, 0.018); c.fill(); circ(c, 0.56, len * 0.25, 0.018); c.fill();
    c.fillStyle = hs[1]; c.beginPath(); c.ellipse(0.5, len * 0.36, 0.06, 0.04, 0, 0, TAU); c.fill();
  };
  PAINT.hay = (c, P) => {
    for (let i = 0; i < 26; i++) { const x = 0.05 + P.r() * 0.9, y = 0.08 + P.r() * 0.84, a = P.r() * PI; c.strokeStyle = P.r() < 0.5 ? '#c9a63a' : '#e8d070'; c.lineWidth = 0.014; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * 0.12, y + Math.sin(a) * 0.12); c.stroke(); }
    c.save(); c.translate(0.5, 0.5); c.rotate((P.r() - 0.5) * 0.3); const bx = -0.37, by = -0.29, bw = 0.74, bh = 0.58;
    rr(c, bx, by, bw, bh, 0.05); c.fillStyle = litG(c, P, 0, 0, 0.4, '#d9b84a', 0.25, -0.3); c.fill();
    c.save(); rr(c, bx, by, bw, bh, 0.05); c.clip(); for (let i = 0; i < 70; i++) { const x = bx + P.r() * bw, y = by + P.r() * bh; c.strokeStyle = P.r() < 0.5 ? 'rgba(120,85,20,.5)' : 'rgba(255,240,150,.55)'; c.lineWidth = 0.011; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 0.14, y + (P.r() - 0.5) * 0.05); c.stroke(); } c.restore();
    rim(c, P, () => rr(c, bx, by, bw, bh, 0.05), 0.018); rr(c, bx, by, bw, bh, 0.05); ink(c, 0.03);
    c.strokeStyle = '#5a4018'; c.lineWidth = 0.035; for (const x of [-0.13, 0.13]) { c.beginPath(); c.moveTo(x, by); c.lineTo(x, by + bh); c.stroke(); } c.restore();
  };
  PAINT.trough = (c, P) => {
    const w = P.w; wood(c, P, 0.05, 0.18, w - 0.1, 0.64, { base: '#6b4a2a', n: 2, horiz: false, nails: true });
    rr(c, 0.15, 0.28, w - 0.3, 0.44, 0.06); const gr = c.createLinearGradient(0, 0.28, 0, 0.72); gr.addColorStop(0, '#5c93b8'); gr.addColorStop(1, '#2e5878'); c.fillStyle = gr; c.fill(); ink(c, 0.02, 0.8);
    c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 0.014; for (let i = 0; i < 3; i++) wob(c, P, 0.25 + i * 0.1, 0.4 + i * 0.1, 0.55 + i * 0.1, 0.4 + i * 0.1, 0.04); c.fillStyle = 'rgba(255,255,255,.4)'; rr(c, 0.2, 0.3, 0.3, 0.05, 0.02); c.fill();
  };
  PAINT.oven = (c, P) => {
    stoneBlock(c, P, 0.03, 0.03, 0.94, 0.9, '#a2543a'); rr(c, 0.03, 0.03, 0.94, 0.9, 0.07); ink(c, 0.035);
    c.beginPath(); c.moveTo(0.18, 0.84); c.lineTo(0.18, 0.55); c.arc(0.5, 0.55, 0.32, PI, 0); c.lineTo(0.82, 0.84); c.closePath(); c.fillStyle = '#17100c'; c.fill(); ink(c, 0.03);
    c.save(); c.clip(); const gr = c.createRadialGradient(0.5, 0.74, 0.01, 0.5, 0.7, 0.36); gr.addColorStop(0, '#fff2a0'); gr.addColorStop(0.35, '#ffa030'); gr.addColorStop(0.75, '#a2301a'); gr.addColorStop(1, '#17100c'); c.fillStyle = gr; c.fillRect(0, 0, 1, 1); c.restore();
    c.fillStyle = 'rgba(255,255,255,.35)'; for (let i = 0; i < 8; i++) c.fillRect(0.25 + P.r() * 0.5, 0.45 + P.r() * 0.35, 0.012, 0.012);
    const sg = c.createLinearGradient(0, 0.2, 0, 0.5); sg.addColorStop(0, 'rgba(0,0,0,.5)'); sg.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = sg; c.fillRect(0.04, 0.04, 0.92, 0.4);
  };
  PAINT.breadRack = (c, P) => {
    wood(c, P, 0.06, 0.05, 0.88, 0.7, { base: '#8a5a2c', n: 5, horiz: false, nails: false }); c.fillStyle = 'rgba(15,8,2,.45)'; c.fillRect(0.1, 0.1, 0.8, 0.6);
    ITEM.loaf(c, P, 0.27, 0.27, 0.15, 0.1, 0.3); ITEM.loaf(c, P, 0.66, 0.24, 0.17, 0.07, -0.2); ITEM.loaf(c, P, 0.3, 0.52, 0.17, 0.07, 0.1); ITEM.loaf(c, P, 0.7, 0.52, 0.13, 0.1, 0.5);
    c.fillStyle = 'rgba(255,255,255,.35)'; for (let i = 0; i < 20; i++) c.fillRect(0.1 + P.r() * 0.8, 0.1 + P.r() * 0.6, 0.008, 0.008);
  };
  PAINT.sack = (c, P) => { ITEM.sack(c, P, 0.5, 0.58, 0.32, ['#cdb98b', '#c4ae80', '#d6c498'][P.s % 3]); if (P.s % 2) { c.fillStyle = '#e8dcc0'; for (let i = 0; i < 14; i++) { circ(c, 0.58 + P.r() * 0.3, 0.8 + P.r() * 0.14, 0.008); c.fill(); } } };
  PAINT.clothRack = (c, P) => {
    const w = P.w; wood(c, P, 0.04, 0.05, w - 0.08, 0.72, { base: '#6b4a2a', n: 2, horiz: true, nails: true }); c.fillStyle = 'rgba(12,6,2,.5)'; c.fillRect(0.08, 0.09, w - 0.16, 0.64);
    const cl = ['#d1478a', '#2f9aa8', '#e0b73a', '#a02a3c', '#5a58c0', '#3f9a5a', '#e07a3a', '#6a4aa0'];
    for (let i = 0; i < 4; i++) ITEM.bolt(c, P, w / 2 + (P.r() - 0.5) * 0.05, 0.17 + i * 0.16, w - 0.3, 0.13, cl[(i * 3 + P.s) % 8], (i + P.s) % 3);
  };
  PAINT.mannequin = (c, P) => {
    const col = ['#d1478a', '#2f9aa8', '#a02a3c', '#5a58c0'][P.s % 4];
    c.fillStyle = 'rgba(0,0,0,.3)'; circ(c, 0.57, 0.6, 0.38); c.fill();
    circ(c, 0.5, 0.52, 0.38); c.fillStyle = domeG(c, P, 0.5, 0.52, 0.38, col, 0.3, -0.5); c.fill(); ink(c, 0.03); // gathered skirt
    c.save(); circ(c, 0.5, 0.52, 0.38); c.clip(); c.strokeStyle = 'rgba(0,0,0,.28)'; c.lineWidth = 0.014; for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; c.beginPath(); c.moveTo(0.5 + Math.cos(a) * 0.12, 0.52 + Math.sin(a) * 0.12); c.lineTo(0.5 + Math.cos(a) * 0.4, 0.52 + Math.sin(a) * 0.4); c.stroke(); } c.strokeStyle = 'rgba(255,255,255,.22)'; for (let i = 0; i < 16; i++) { const a = (i + 0.5) / 16 * TAU; c.beginPath(); c.moveTo(0.5 + Math.cos(a) * 0.14, 0.52 + Math.sin(a) * 0.14); c.lineTo(0.5 + Math.cos(a) * 0.4, 0.52 + Math.sin(a) * 0.4); c.stroke(); } c.restore();
    c.strokeStyle = tone(col, 0.5); c.lineWidth = 0.02; circ(c, 0.5, 0.52, 0.36); c.stroke();
    c.beginPath(); c.ellipse(0.5, 0.52, 0.2, 0.12, 0, 0, TAU); c.fillStyle = litG(c, P, 0.5, 0.52, 0.2, col, 0.5, -0.1); c.fill(); ink(c, 0.02);
    circ(c, 0.5, 0.5, 0.075); c.fillStyle = domeG(c, P, 0.5, 0.5, 0.075, '#d8b88a', 0.4, -0.3); c.fill(); ink(c, 0.018);
    c.fillStyle = '#e0e0e8'; for (const [x, y] of [[0.36, 0.5], [0.66, 0.56], [0.6, 0.44]]) { circ(c, x, y, 0.012); c.fill(); }
  };
  PAINT.displayCase = (c, P) => {
    const w = P.w; wood(c, P, 0.04, 0.1, w - 0.08, 0.8, { base: '#4a3a2a', n: 1, r: 0.05 });
    rr(c, 0.11, 0.17, w - 0.22, 0.66, 0.03); c.fillStyle = '#5a1e30'; c.fill(); ink(c, 0.012, 0.7);
    const cols = ['#ff5a7a', '#5ac8ff', '#ffd45a', '#7affb0', '#c07aff']; for (let i = 0; i < w * 2; i++) { ITEM.gem(c, P, 0.3 + i * 0.5 + (P.r() - 0.5) * 0.06, 0.4 + (i % 2) * 0.1, 0.1 + P.r() * 0.025, cols[(i + P.s) % 5]); }
    for (let i = 0; i < w * 2 - 1; i++) { const x = 0.55 + i * 0.5, y = 0.7; c.strokeStyle = INK; c.lineWidth = 0.05; circ(c, x, y, 0.06); c.stroke(); c.strokeStyle = '#e0b030'; c.lineWidth = 0.034; c.stroke(); c.fillStyle = ['#fff', '#ff5a7a', '#5ac8ff'][i % 3]; circ(c, x, y - 0.06, 0.022); c.fill(); }
    const gl = c.createLinearGradient(0.11, 0.17, w - 0.11, 0.83); gl.addColorStop(0, 'rgba(255,255,255,.4)'); gl.addColorStop(0.35, 'rgba(255,255,255,.06)'); gl.addColorStop(0.5, 'rgba(255,255,255,.25)'); gl.addColorStop(1, 'rgba(255,255,255,.04)');
    rr(c, 0.11, 0.17, w - 0.22, 0.66, 0.03); c.fillStyle = gl; c.fill(); c.strokeStyle = '#c9a23a'; c.lineWidth = 0.03; c.stroke();
  };
  PAINT.strongbox = (c, P) => {
    wood(c, P, 0.13, 0.2, 0.74, 0.62, { base: '#5a3a1c', n: 4, horiz: false, r: 0.06 });
    for (const x of [0.28, 0.72]) metal(c, P, () => rr(c, x - 0.035, 0.2, 0.07, 0.62, 0.015), '#4a4e56', x, 0.5, 0.35);
    metal(c, P, () => rr(c, 0.13, 0.44, 0.74, 0.07, 0.015), '#4a4e56', 0.5, 0.48, 0.4);
    metal(c, P, () => rr(c, 0.43, 0.4, 0.14, 0.15, 0.03), '#d9a72a', 0.5, 0.47, 0.1); c.fillStyle = '#17100c'; c.fillRect(0.485, 0.45, 0.03, 0.05);
    c.fillStyle = 'rgba(200,200,210,.8)'; for (const [x, y] of [[0.2, 0.26], [0.8, 0.26], [0.2, 0.74], [0.8, 0.74]]) { circ(c, x, y, 0.014); c.fill(); }
  };
  PAINT.bench = (c, P) => { const w = P.w; wood(c, P, 0.06, 0.28, w - 0.12, 0.44, { base: '#8a5a2c', n: 2, horiz: true, nails: true, r: 0.04 }); };
  PAINT.coal = (c, P) => {
    c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.ellipse(0.52, 0.58, 0.4, 0.32, 0, 0, TAU); c.fill();
    for (let i = 0; i < 16; i++) { const a = P.r() * TAU, d = Math.sqrt(P.r()) * 0.28, x = 0.5 + Math.cos(a) * d, y = 0.5 + Math.sin(a) * d * 0.82, r = 0.06 + P.r() * 0.05, n = 5 + Math.floor(P.r() * 2), pts = []; for (let k = 0; k < n; k++) { const t = k / n * TAU + P.r(), rr2 = r * (0.7 + P.r() * 0.5); pts.push([x + Math.cos(t) * rr2, y + Math.sin(t) * rr2]); } poly(c, pts); c.fillStyle = litG(c, P, x, y, r, i % 3 ? '#2b2b30' : '#44444c', 0.35, -0.3); c.fill(); ink(c, 0.012, 0.7); c.fillStyle = 'rgba(255,255,255,.28)'; c.fillRect(x - r * 0.4, y - r * 0.5, r * 0.5, 0.012); }
    spark(c, 0.55, 0.52, 0.08, 'rgba(255,130,40,.9)');
  };
  PAINT.planter = (c, P) => {
    wood(c, P, 0.08, 0.18, 0.84, 0.64, { base: '#7a4a22', n: 3, horiz: true, nails: true }); rr(c, 0.14, 0.24, 0.72, 0.52, 0.04); c.fillStyle = '#3a2616'; c.fill();
    for (let i = 0; i < 9; i++) { const x = 0.2 + (i % 3) * 0.28 + (P.r() - 0.5) * 0.06, y = 0.3 + ((i / 3) | 0) * 0.17; for (let k = 0; k < 5; k++) { const a = k / 5 * TAU + P.r(), l = 0.07 + P.r() * 0.03; c.beginPath(); c.ellipse(x + Math.cos(a) * l * 0.5, y + Math.sin(a) * l * 0.5, l * 0.55, l * 0.28, a, 0, TAU); c.fillStyle = ['#3f9a4a', '#2f7a3a', '#58b560', '#6aa83a'][(i + k) % 4]; c.fill(); ink(c, 0.006, 0.5); } if (i % 3 === 1) { circ(c, x, y, 0.025); c.fillStyle = ['#ff7aa8', '#ffe066', '#c58aff', '#fff'][i % 4]; c.fill(); } }
  };
  PAINT.bucket = (c, P) => { c.fillStyle = 'rgba(0,0,0,.3)'; circ(c, 0.58, 0.62, 0.26); c.fill(); circ(c, 0.5, 0.55, 0.26); c.fillStyle = domeG(c, P, 0.5, 0.55, 0.26, '#8a5a2c', 0.3, -0.4); c.fill(); ink(c, 0.03); circ(c, 0.5, 0.55, 0.2); c.fillStyle = '#2e5878'; c.fill(); c.strokeStyle = '#5a5e66'; c.lineWidth = 0.025; circ(c, 0.5, 0.55, 0.255); c.stroke(); c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 0.012; c.beginPath(); c.arc(0.5, 0.55, 0.12, 3.4, 5.2); c.stroke(); };
  PAINT.broom = (c, P) => { c.save(); c.translate(0.5, 0.5); c.rotate(-0.7); c.strokeStyle = INK; c.lineWidth = 0.055; c.lineCap = 'round'; c.beginPath(); c.moveTo(-0.42, 0); c.lineTo(0.2, 0); c.stroke(); c.strokeStyle = '#a07a44'; c.lineWidth = 0.035; c.stroke(); c.beginPath(); c.moveTo(0.18, -0.09); c.lineTo(0.46, -0.13); c.lineTo(0.46, 0.13); c.lineTo(0.18, 0.09); c.closePath(); c.fillStyle = '#c9a63a'; c.fill(); ink(c, 0.018, 0.7); c.strokeStyle = 'rgba(120,85,20,.7)'; c.lineWidth = 0.01; for (let i = -4; i <= 4; i++) { c.beginPath(); c.moveTo(0.2, i * 0.02); c.lineTo(0.46, i * 0.028); c.stroke(); } c.strokeStyle = '#5a3a1c'; c.lineWidth = 0.025; c.beginPath(); c.moveTo(0.2, -0.09); c.lineTo(0.2, 0.09); c.stroke(); c.restore(); };
  PAINT.candles = (c, P) => { ITEM.candle(c, P, 0.34, 0.58, 0.06); ITEM.candle(c, P, 0.6, 0.42, 0.075); ITEM.candle(c, P, 0.68, 0.7, 0.05); };
  PAINT.logpile = (c, P) => { for (let i = 0; i < 5; i++) { const y = 0.2 + i * 0.15, x = 0.1 + (i % 2) * 0.04; rr(c, x, y, 0.8, 0.14, 0.07); c.fillStyle = litG(c, P, 0.5, y, 0.1, ['#8a5a2c', '#7a4c24', '#946438'][i % 3], 0.25, -0.35); c.fill(); ink(c, 0.018, 0.8); c.strokeStyle = 'rgba(40,20,5,.4)'; c.lineWidth = 0.008; wob(c, P, x + 0.05, y + 0.07, x + 0.7, y + 0.06, 0.02); circ(c, x + 0.78, y + 0.07, 0.055); c.fillStyle = '#c9a36a'; c.fill(); ink(c, 0.01, 0.7); circ(c, x + 0.78, y + 0.07, 0.025); c.strokeStyle = 'rgba(120,80,30,.7)'; c.lineWidth = 0.008; c.stroke(); } };
  const FLAT = { runes: 1 };

  /* ------------------------------------------------------------------ sprite pipeline */
  let grainTile = null;
  function grain() {
    if (grainTile) return grainTile; const t = mk(64, 64), x = t.getContext('2d'), id = x.createImageData(64, 64), r = rngOf(7);
    for (let i = 0; i < id.data.length; i += 4) { const v = r() < 0.5 ? 0 : 255; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = r() * 26; }
    x.putImageData(id, 0, 0); return (grainTile = t);
  }
  const cache = new Map(), CACHE_MAX = 260, stats = { built: 0, hits: 0, ms: 0 };
  function build(kind, w, h, rot, v, cp) {
    const t0 = performance.now(), fw = rot & 1 ? h : w, fh = rot & 1 ? w : h, pad = 0.3, W = Math.ceil((fw + 2 * pad) * cp), H = Math.ceil((fh + 2 * pad) * cp);
    const B = mk(W, H), c = B.getContext('2d'), a = rot * PI / 2, lx = -0.7071, ly = -0.7071;
    const L = [lx * Math.cos(a) + ly * Math.sin(a), -lx * Math.sin(a) + ly * Math.cos(a)]; // world NW light in this prop's local axes
    const P = { w, h, s: v, L, r: rngOf(v * 7919 + kind.length * 131 + w * 17 + h * 5), cp };
    c.translate((pad + fw / 2) * cp, (pad + fh / 2) * cp); c.rotate(a); c.scale(cp, cp); c.translate(-w / 2, -h / 2); c.lineJoin = 'round'; c.lineCap = 'round';
    PAINT[kind](c, P);
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-atop'; c.globalAlpha = cp < 26 ? 0.4 : 0.85; c.fillStyle = c.createPattern(grain(), 'repeat'); c.fillRect(0, 0, W, H); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    let S = B;
    if (!FLAT[kind]) { S = mk(W, H); const s = S.getContext('2d'); s.shadowColor = 'rgba(12,6,0,.5)'; s.shadowBlur = cp * 0.1; s.shadowOffsetX = cp * 0.06; s.shadowOffsetY = cp * 0.09; s.drawImage(B, 0, 0); B.width = B.height = 0; }
    stats.built++; stats.ms += performance.now() - t0;
    return { c: S, pad };
  }
  function sprite(kind, w, h, rot, v, cp) {
    const cpk = Math.round(cp * 4) / 4, key = kind + '|' + w + 'x' + h + '|' + (rot & 3) + '|' + v + '|' + cpk;
    let e = cache.get(key); if (e) { cache.delete(key); cache.set(key, e); stats.hits++; return e; }
    e = build(kind, w, h, rot & 3, v, cpk); cache.set(key, e);
    while (cache.size > CACHE_MAX) { const k = cache.keys().next().value, o = cache.get(k); cache.delete(k); o.c.width = o.c.height = 0; }
    return e;
  }
  // draw a placed prop (p.x,p.y = top-left of its rotated footprint); free-standing props get a small seeded wobble
  function drawProp(c, cp, p) {
    if (!PAINT[p.k]) return false;
    const v = (p.s % 6), sp = sprite(p.k, p.w, p.h, p.r, v, cp), fw = p.fw, fh = p.fh;
    const r = rngOf(p.s * 31 + p.x * 7 + p.y * 13), loose = !p.wall && !p.floor && !p.yardWall;
    const jit = loose ? (r() - 0.5) * 0.14 : 0, jx = loose ? (r() - 0.5) * 0.05 : 0, jy = loose ? (r() - 0.5) * 0.05 : 0;
    const k = cp / (Math.round(cp * 4) / 4);
    c.save(); c.translate((p.x + fw / 2 + jx) * cp, (p.y + fh / 2 + jy) * cp); if (jit) c.rotate(jit);
    c.drawImage(sp.c, -(fw / 2 + sp.pad) * cp, -(fh / 2 + sp.pad) * cp, sp.c.width * k, sp.c.height * k); c.restore();
    return true;
  }

  /* ------------------------------------------------------------------ table-top clutter (on the decor table art) */
  function tableTop(c, cp, p) {
    const r = rngOf(p.s * 97 + p.x * 11 + p.y * 3), horiz = p.fw >= p.fh, L = { L: [-0.7071, -0.7071], r, s: p.s };
    const cx = p.x + p.fw / 2, cy = p.y + p.fh / 2, n = 2 + Math.floor(r() * 3);
    c.save(); c.scale(cp, cp);
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) / n - 0.5) * 0.9 * (horiz ? p.fw : p.fh) + (r() - 0.5) * 0.12, o = (r() - 0.5) * 0.22, x = cx + (horiz ? t : o), y = cy + (horiz ? o : t), k = r();
      if (k < 0.36) ITEM.mug(c, L, x, y, 0.075, r() * TAU); else if (k < 0.58) ITEM.plate(c, L, x, y, 0.1); else if (k < 0.72) ITEM.candle(c, L, x, y, 0.035); else if (k < 0.86) ITEM.loaf(c, L, x, y, 0.1, 0.06, r() * PI); else ITEM.bottle(c, L, x, y, 0.065, LIQ[Math.floor(r() * 8)]);
    }
    c.restore();
  }

  /* ------------------------------------------------------------------ floors, wall AO, decals, awning cloth */
  const FLOOR = { tavern: ['planks', '#5a3a1c'], smith: ['flag', '#5a5a60'], general: ['planks', '#8a6a3a'], apothecary: ['planks', '#3a5a3a'], magic: ['tile', '#3a2a5a'], temple: ['tile', '#cfc8b0'], stables: ['dirt', '#7a5a2a'], bakery: ['tile', '#a2543a'], tailor: ['planks', '#7a4a5a'], jeweler: ['tile', '#2a5a6a'], guard: ['flag', '#4a4e58'] };
  function floor(c, shop, cp) {
    const f = FLOOR[shop.kind] || ['planks', '#6a4a2a'], r = rngOf(shop.bx * 131 + shop.by * 17 + shop.cells.length), set = new Set(shop.cells.map(([x, y]) => x + ',' + y));
    c.save(); c.beginPath(); for (const [x, y] of shop.cells) c.rect(x * cp, y * cp, cp, cp); c.clip();
    c.fillStyle = rgba(shop.col, 0.2); c.fillRect(shop.bx * cp, shop.by * cp, shop.bw * cp, shop.bh * cp);
    c.fillStyle = rgba(f[1], f[0] === 'dirt' ? 0.5 : 0.3); c.fillRect(shop.bx * cp, shop.by * cp, shop.bw * cp, shop.bh * cp);
    const x0 = shop.bx * cp, y0 = shop.by * cp, x1 = x0 + shop.bw * cp, y1 = y0 + shop.bh * cp, lw = Math.max(1, cp * 0.018);
    if (f[0] === 'planks') { for (let y = y0; y < y1; y += cp * 0.34) { c.strokeStyle = 'rgba(20,10,3,.4)'; c.lineWidth = lw; c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); c.strokeStyle = 'rgba(255,230,180,.12)'; c.beginPath(); c.moveTo(x0, y + lw); c.lineTo(x1, y + lw); c.stroke(); let x = x0 + r() * cp; while (x < x1) { c.strokeStyle = 'rgba(20,10,3,.4)'; c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + cp * 0.34); c.stroke(); x += cp * (1.2 + r() * 1.4); } } }
    else if (f[0] === 'flag') { c.lineWidth = lw * 1.3; for (let y = y0; y < y1; y += cp * 0.5) { let x = x0 - r() * cp * 0.5; while (x < x1) { const w = cp * (0.4 + r() * 0.35); c.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${0.04 + r() * 0.08})`; c.fillRect(x, y, w, cp * 0.5); c.strokeStyle = 'rgba(15,12,10,.5)'; c.strokeRect(x, y, w, cp * 0.5); x += w; } } }
    else if (f[0] === 'tile') { const t = cp * 0.5; c.lineWidth = lw; for (let y = y0, j = 0; y < y1; y += t, j++) for (let x = x0, i = 0; x < x1; x += t, i++) { c.fillStyle = (i + j) % 2 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.08)'; c.fillRect(x, y, t, t); c.strokeStyle = 'rgba(20,15,12,.38)'; c.strokeRect(x, y, t, t); } }
    else { for (let i = 0; i < shop.bw * shop.bh * 40; i++) { c.fillStyle = r() < 0.5 ? 'rgba(60,35,10,.3)' : 'rgba(210,170,100,.25)'; c.fillRect(x0 + r() * (x1 - x0), y0 + r() * (y1 - y0), cp * 0.03 + r() * cp * 0.05, cp * 0.03 + r() * cp * 0.04); } }
    // ambient occlusion: soft dark band inside every outer wall edge
    for (const [x, y] of shop.cells) for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      if (set.has((x + dx) + ',' + (y + dy))) continue;
      const ex = dx === 0 ? (x + 0.5) * cp : (x + (dx > 0 ? 1 : 0)) * cp, ey = dy === 0 ? (y + 0.5) * cp : (y + (dy > 0 ? 1 : 0)) * cp, d = cp * 0.42;
      const gr = c.createLinearGradient(ex, ey, ex - dx * d, ey - dy * d); gr.addColorStop(0, 'rgba(10,5,0,.42)'); gr.addColorStop(1, 'rgba(10,5,0,0)'); c.fillStyle = gr; c.fillRect(x * cp, y * cp, cp, cp);
    }
    c.restore();
  }
  function decals(c, shop, cp) {
    const r = rngOf(shop.bx * 53 + shop.by * 29 + 5), props = shop.props || [], k = shop.kind;
    c.save(); c.beginPath(); for (const [x, y] of shop.cells) c.rect(x * cp, y * cp, cp, cp); c.clip();
    const near = (names, rad, n, fn) => { for (const p of props) if (!p.yard && names.includes(p.k)) for (let i = 0; i < n; i++) { const a = r() * TAU, d = Math.sqrt(r()) * rad; fn((p.x + p.fw / 2 + Math.cos(a) * d) * cp, (p.y + p.fh / 2 + Math.sin(a) * d) * cp); } };
    if (k === 'smith') { near(['forge', 'anvil'], 1.5, 26, (x, y) => { const g1 = c.createRadialGradient(x, y, 0, x, y, cp * (0.06 + r() * 0.12)); g1.addColorStop(0, `rgba(10,8,8,${0.12 + r() * 0.14})`); g1.addColorStop(1, 'rgba(10,8,8,0)'); c.fillStyle = g1; c.fillRect(x - cp * 0.2, y - cp * 0.2, cp * 0.4, cp * 0.4); }); near(['anvil'], 0.9, 9, (x, y) => { spark(c, x, y, cp * 0.05, 'rgba(255,170,60,.9)'); }); }
    if (k === 'stables') for (let i = 0; i < shop.cells.length * 26; i++) { const [cx, cy] = shop.cells[Math.floor(r() * shop.cells.length)], x = (cx + r()) * cp, y = (cy + r()) * cp, a = r() * PI; c.strokeStyle = r() < 0.5 ? 'rgba(200,160,50,.8)' : 'rgba(240,215,110,.8)'; c.lineWidth = Math.max(1, cp * 0.014); c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * cp * 0.14, y + Math.sin(a) * cp * 0.14); c.stroke(); }
    if (k === 'bakery') near(['oven', 'counter', 'breadRack'], 1.4, 50, (x, y) => { c.fillStyle = `rgba(255,255,255,${0.12 + r() * 0.35})`; c.beginPath(); c.arc(x, y, cp * (0.012 + r() * 0.03), 0, TAU); c.fill(); });
    if (k === 'apothecary') for (let i = 0; i < 16; i++) { const [cx, cy] = shop.cells[Math.floor(r() * shop.cells.length)], x = (cx + r()) * cp, y = (cy + r()) * cp; c.save(); c.translate(x, y); c.rotate(r() * TAU); c.beginPath(); c.ellipse(0, 0, cp * 0.05, cp * 0.022, 0, 0, TAU); c.fillStyle = ['#4a7a3a', '#6a8a3a', '#8a7a3a'][i % 3]; c.globalAlpha = 0.8; c.fill(); c.restore(); }
    if (k === 'tailor') for (let i = 0; i < 14; i++) { const [cx, cy] = shop.cells[Math.floor(r() * shop.cells.length)], x = (cx + r()) * cp, y = (cy + r()) * cp; c.strokeStyle = ['#d1478a', '#2f9aa8', '#e0b73a', '#fff'][i % 4]; c.lineWidth = Math.max(1, cp * 0.012); c.beginPath(); c.moveTo(x, y); c.bezierCurveTo(x + cp * 0.1, y - cp * 0.08, x + cp * 0.14, y + cp * 0.1, x + cp * 0.24, y + cp * 0.02); c.stroke(); }
    if (k === 'tavern') for (let i = 0; i < 10; i++) { const [cx, cy] = shop.cells[Math.floor(r() * shop.cells.length)]; c.fillStyle = 'rgba(70,40,10,.18)'; c.beginPath(); c.ellipse((cx + r()) * cp, (cy + r()) * cp, cp * (0.04 + r() * 0.08), cp * (0.03 + r() * 0.05), r() * PI, 0, TAU); c.fill(); }
    if (k === 'temple') for (let i = 0; i < 6; i++) { const [cx, cy] = shop.cells[Math.floor(r() * shop.cells.length)]; spark(c, (cx + r()) * cp, (cy + r()) * cp, cp * 0.5, 'rgba(255,240,180,.1)'); }
    c.restore();
  }

  DM.ShopsArt = { sprite, drawProp, tableTop, floor, decals, has: (k) => !!PAINT[k], PAINT, ITEM, stats, clear: () => { for (const e of cache.values()) e.c.width = e.c.height = 0; cache.clear(); stats.built = stats.hits = stats.ms = 0; } };
})(typeof window !== 'undefined' ? window : globalThis);
