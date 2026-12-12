/* MapForge – painted decoration art (procedural, offline). Loads after decor.js and replaces DM.Decor.draw / drawItem /
 * drawIcon with a painted look that matches the painted battle-map renderer (render-painted.js):
 *   - every prop is painted once into an offscreen sprite keyed by kind | rotation | shape variant | cell px | light level,
 *     then blitted (LRU, ~300 sprites), so redraws on a phone are cheap;
 *   - layered fills + grain: wood planks and grain, stone mottling and chips, iron bands, cloth folds, leafy canopies;
 *   - one light direction for the whole map (NW, ~315°): highlights are computed in world space, so a rotated prop is
 *     still lit from the top-left; soft drop + contact shadows to the SE; a thin lit rim on NW edges;
 *   - warm radial glows under torches and braziers; flames are never darkened;
 *   - optional per-prop light level sampled from the painted map (opts.light from lightSampler) so props in the dark
 *     corners of a dungeon sit in the same gloom as the floor around them.
 * Data model, placement and saved format are untouched (all of that stays in decor.js). */
(function (g) {
  'use strict';
  const DM = g.DM, D = DM && DM.Decor;
  if (!D) return;
  const TAU = Math.PI * 2, KINDS = D.KINDS;
  const VARIED = { rubble: 1, rock: 1, bush: 1, tree: 1, bookshelf: 1, rug: 1, bones: 1 };
  const LIGHTS = { torch: 1, brazier: 1 };

  /* ------------------------------------------------------------------ small utils */
  function rngOf(seed) { let x = (Math.imul(seed | 0, 2654435761) ^ 0x5bd1e995) | 0; if (!x) x = 1; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; }; }
  const strHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h | 0; };
  const hexc = (h) => { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
  // k > 0: lighten toward warm white; k < 0: darken toward warm black
  function tone(h, k) {
    const c = hexc(h), t = [255, 246, 222], f = (v, i) => Math.round(k >= 0 ? v + (t[i] - v) * k : v * (1 + k));
    return `rgb(${f(c[0], 0)},${f(c[1], 1)},${f(c[2], 2)})`;
  }
  const rgba = (h, a) => { const c = hexc(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };
  function mk(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }
  function rr(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2); c.beginPath(); c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  const circ = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); };
  function ink(c, w, a) { c.lineWidth = w || 0.04; c.strokeStyle = `rgba(20,13,7,${a == null ? 0.88 : a})`; c.stroke(); }
  // irregular closed blob through n points (smooth lumps or sharp facets)
  function blobPts(cx, cy, r, n, rnd, j, sx, sy) {
    const pts = [], a0 = rnd() * TAU;
    for (let i = 0; i < n; i++) { const a = a0 + (i / n) * TAU, rr2 = r * (1 - j / 2 + rnd() * j); pts.push([cx + Math.cos(a) * rr2 * (sx || 1), cy + Math.sin(a) * rr2 * (sy || 1)]); }
    return pts;
  }
  function polyPath(c, pts, smooth) {
    const n = pts.length; c.beginPath();
    if (!smooth) { pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); return; }
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const m0 = mid(pts[n - 1], pts[0]); c.moveTo(m0[0], m0[1]);
    for (let i = 0; i < n; i++) { const m = mid(pts[i], pts[(i + 1) % n]); c.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]); }
    c.closePath();
  }
  // scalloped outline (leafy lumps): anchors on the rim, control points bulge outward between them
  function scallop(c, cx, cy, r, n, rnd, j, bulge) {
    const a0 = rnd() * TAU, pts = [];
    for (let i = 0; i < n; i++) { const a = a0 + (i / n) * TAU; pts.push([a, r * (1 - j / 2 + rnd() * j)]); }
    c.beginPath();
    pts.forEach(([a, rad], i) => {
      const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
      if (!i) { c.moveTo(x, y); return; }
      const [pa, pr] = pts[i - 1], am = (pa + a) / 2, rm = ((pr + rad) / 2) * (bulge || 1.16);
      c.quadraticCurveTo(cx + Math.cos(am) * rm, cy + Math.sin(am) * rm, x, y);
    });
    const [la, lr] = pts[n - 1], [fa, fr] = pts[0], am = (la + fa + TAU) / 2, rm = ((lr + fr) / 2) * (bulge || 1.16);
    c.quadraticCurveTo(cx + Math.cos(am) * rm, cy + Math.sin(am) * rm, cx + Math.cos(fa) * fr, cy + Math.sin(fa) * fr); c.closePath();
  }
  // linear gradient along the light: lit side -> base -> shadow side
  function litGrad(c, P, cx, cy, R, base, hi, lo) {
    const [lx, ly] = P.L, gr = c.createLinearGradient(cx + lx * R, cy + ly * R, cx - lx * R, cy - ly * R);
    gr.addColorStop(0, tone(base, hi == null ? 0.2 : hi)); gr.addColorStop(0.5, base); gr.addColorStop(1, tone(base, lo == null ? -0.3 : lo));
    return gr;
  }
  // radial "dome" lighting: hot spot toward the light
  function domeGrad(c, P, cx, cy, R, base, hi, lo) {
    const [lx, ly] = P.L, gr = c.createRadialGradient(cx + lx * R * 0.45, cy + ly * R * 0.45, R * 0.05, cx, cy, R * 1.08);
    gr.addColorStop(0, tone(base, hi == null ? 0.28 : hi)); gr.addColorStop(0.55, base); gr.addColorStop(1, tone(base, lo == null ? -0.38 : lo));
    return gr;
  }
  // shade overlay (light → transparent → dark) across a box, for use after a clip
  function sheen(c, P, cx, cy, R, a1, a2) {
    const [lx, ly] = P.L, gr = c.createLinearGradient(cx + lx * R, cy + ly * R, cx - lx * R, cy - ly * R);
    gr.addColorStop(0, `rgba(255,238,200,${a1 == null ? 0.2 : a1})`); gr.addColorStop(0.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, `rgba(18,9,2,${a2 == null ? 0.26 : a2})`);
    c.fillStyle = gr; c.fillRect(cx - R * 1.5, cy - R * 1.5, R * 3, R * 3);
  }
  // highlight/shadow lines just inside an axis-aligned box: the sides that face the light get a lit edge
  function bevel(c, P, x, y, w, h, d, aHi, aLo) {
    const [lx, ly] = P.L, hi = `rgba(255,236,196,${aHi == null ? 0.38 : aHi})`, lo = `rgba(15,8,3,${aLo == null ? 0.45 : aLo})`;
    c.lineWidth = d; c.lineCap = 'butt';
    const edge = (x0, y0, x1, y1, col) => { c.strokeStyle = col; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); };
    const i = d / 2;
    edge(x + i, y + i, x + w - i, y + i, ly < 0 ? hi : lo); edge(x + i, y + h - i, x + w - i, y + h - i, ly < 0 ? lo : hi);
    edge(x + i, y + i, x + i, y + h - i, lx < 0 ? hi : lo); edge(x + w - i, y + i, x + w - i, y + h - i, lx < 0 ? lo : hi);
    c.lineCap = 'round';
  }
  // thickness: a dark copy of the shape pushed away from the light
  function thick(c, P, d, pathFn, col) { c.save(); c.translate(-P.L[0] * d, -P.L[1] * d); pathFn(); c.fillStyle = col || '#2a1909'; c.fill(); ink(c, 0.035, 0.8); c.restore(); }

  /* ------------------------------------------------------------------ materials */
  // wood planks filling a box; horiz = planks run along x. Grain lines, knots, dark seams, per-plank tone.
  function planks(c, P, x, y, w, h, n, horiz, base, opt) {
    const r = P.r, len = horiz ? w : h, wid = (horiz ? h : w) / n, o = opt || {};
    for (let i = 0; i < n; i++) {
      const col = tone(base, (r() - 0.5) * (o.vary == null ? 0.22 : o.vary));
      const px = horiz ? x : x + i * wid, py = horiz ? y + i * wid : y, pw = horiz ? w : wid, ph = horiz ? wid : h;
      c.fillStyle = col; c.fillRect(px, py, pw, ph);
      if (!P.tiny) { // grain: long wavy strokes along the plank
        const lines = P.fine ? 4 : 2;
        for (let k = 0; k < lines; k++) {
          const off = (k + 0.5 + (r() - 0.5) * 0.6) / lines * wid, amp = wid * (0.06 + r() * 0.1), ph0 = r() * TAU, fr = 3 + r() * 5;
          c.beginPath();
          for (let s = 0; s <= 24; s++) { const t = s / 24, a = t * len, b = off + Math.sin(ph0 + t * fr) * amp; const X = horiz ? px + a : px + b, Y = horiz ? py + b : py + a; s ? c.lineTo(X, Y) : c.moveTo(X, Y); }
          c.strokeStyle = r() < 0.5 ? 'rgba(48,24,8,.28)' : 'rgba(255,220,170,.14)'; c.lineWidth = 0.012 + r() * 0.01; c.stroke();
        }
        if (P.fine && r() < (o.knots == null ? 0.45 : o.knots)) { // knot
          const a = (0.15 + r() * 0.7) * len, b = wid * (0.3 + r() * 0.4);
          c.beginPath(); c.ellipse(horiz ? px + a : px + b, horiz ? py + b : py + a, horiz ? wid * 0.22 : wid * 0.14, horiz ? wid * 0.14 : wid * 0.22, 0, 0, TAU);
          c.fillStyle = 'rgba(55,28,10,.45)'; c.fill(); c.strokeStyle = 'rgba(40,20,6,.35)'; c.lineWidth = 0.01; c.stroke();
        }
      }
      if (o.ends && !P.tiny) { // butt joint somewhere along the plank
        const a = (0.25 + r() * 0.5) * len; c.strokeStyle = 'rgba(30,15,5,.55)'; c.lineWidth = 0.016;
        c.beginPath(); horiz ? (c.moveTo(px + a, py), c.lineTo(px + a, py + ph)) : (c.moveTo(px, py + a), c.lineTo(px + pw, py + a)); c.stroke();
      }
      if (i > 0) { // seam with a thin lit edge on the next plank
        c.lineWidth = P.tiny ? 0.03 : 0.022; c.strokeStyle = 'rgba(28,14,4,.7)'; c.beginPath();
        horiz ? (c.moveTo(px, py), c.lineTo(px + pw, py)) : (c.moveTo(px, py), c.lineTo(px, py + ph)); c.stroke();
        if (P.fine) { c.lineWidth = 0.012; c.strokeStyle = 'rgba(255,225,175,.18)'; c.beginPath(); horiz ? (c.moveTo(px, py + 0.018), c.lineTo(px + pw, py + 0.018)) : (c.moveTo(px + 0.018, py), c.lineTo(px + 0.018, py + ph)); c.stroke(); }
      }
    }
  }
  // stone: lit fill + mottling + chips, clipped to the current path (call after building the path)
  function stone(c, P, cx, cy, R, base, opt) {
    const r = P.r, o = opt || {};
    c.save(); c.clip();
    c.fillStyle = domeGrad(c, P, cx, cy, R, base, o.hi, o.lo); c.fillRect(cx - R * 1.6, cy - R * 1.6, R * 3.2, R * 3.2);
    const n = P.tiny ? 6 : P.fine ? 22 : 12;
    for (let i = 0; i < n; i++) { // mottling: soft blotches lighter / darker
      const x = cx + (r() - 0.5) * R * 2.2, y = cy + (r() - 0.5) * R * 2.2, s = R * (0.12 + r() * 0.3);
      const gr = c.createRadialGradient(x, y, 0, x, y, s), dark = r() < 0.55;
      gr.addColorStop(0, dark ? 'rgba(30,22,14,.16)' : 'rgba(255,245,225,.13)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = gr; c.fillRect(x - s, y - s, s * 2, s * 2);
    }
    if (o.moss) for (let i = 0; i < (P.fine ? 7 : 3); i++) {
      const x = cx + (r() - 0.5) * R * 1.4 - P.L[0] * R * 0.2, y = cy + (r() - 0.5) * R * 1.4 - P.L[1] * R * 0.2, s = R * (0.12 + r() * 0.18);
      const gr = c.createRadialGradient(x, y, 0, x, y, s); gr.addColorStop(0, 'rgba(84,112,48,.55)'); gr.addColorStop(1, 'rgba(84,112,48,0)');
      c.fillStyle = gr; c.fillRect(x - s, y - s, s * 2, s * 2);
    }
    if (!P.tiny) for (let i = 0; i < (o.chips == null ? 4 : o.chips); i++) { // chips: small dark nick with a lit lower lip
      const a = r() * TAU, d = R * (0.35 + r() * 0.55), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d, s = R * (0.05 + r() * 0.06);
      c.beginPath(); c.moveTo(x - s, y - s * 0.4); c.lineTo(x + s * 0.2, y - s); c.lineTo(x + s, y + s * 0.3); c.lineTo(x - s * 0.1, y + s * 0.6); c.closePath();
      c.fillStyle = 'rgba(28,22,16,.42)'; c.fill();
      c.strokeStyle = 'rgba(255,245,225,.28)'; c.lineWidth = 0.012; c.beginPath(); c.moveTo(x - s * 0.1 - P.L[0] * 0.01, y + s * 0.62 - P.L[1] * 0.01); c.lineTo(x + s, y + s * 0.3); c.stroke();
    }
    if (o.cracks && P.fine) for (let i = 0; i < o.cracks; i++) {
      let x = cx + (r() - 0.5) * R, y = cy + (r() - 0.5) * R, a = r() * TAU; c.beginPath(); c.moveTo(x, y);
      for (let s = 0; s < 4; s++) { a += (r() - 0.5) * 1.2; x += Math.cos(a) * R * 0.18; y += Math.sin(a) * R * 0.18; c.lineTo(x, y); }
      c.strokeStyle = 'rgba(25,18,12,.45)'; c.lineWidth = 0.014; c.stroke();
    }
    c.restore();
  }
  function ironBand(c, P, pathFn, w) {
    pathFn(); c.strokeStyle = '#1f1d1b'; c.lineWidth = w + 0.025; c.stroke();
    pathFn(); c.strokeStyle = '#4a4744'; c.lineWidth = w; c.stroke();
    c.save(); c.translate(P.L[0] * w * 0.3, P.L[1] * w * 0.3); pathFn(); c.strokeStyle = 'rgba(205,200,190,.55)'; c.lineWidth = w * 0.3; c.stroke(); c.restore();
  }
  function rivet(c, P, x, y, s) {
    circ(c, x, y, s); c.fillStyle = '#2b2927'; c.fill();
    circ(c, x + P.L[0] * s * 0.35, y + P.L[1] * s * 0.35, s * 0.45); c.fillStyle = 'rgba(220,214,200,.7)'; c.fill();
  }
  // leafy canopy: dark silhouette, clustered clumps lit toward the light, leaf dabs, outline
  function foliage(c, P, cx, cy, R, pal, o) {
    const r = P.r, [lx, ly] = P.L, opt = o || {};
    const seed = (r() * 1e9) | 0, outerPath = () => scallop(c, cx, cy, R * 0.92, opt.lumps || 11, rngOf(seed), 0.2, 1.2);
    outerPath(); c.fillStyle = pal[0]; c.fill();
    c.save(); outerPath(); c.clip();
    // under-shade toward the shadow side
    const sg = c.createLinearGradient(cx + lx * R, cy + ly * R, cx - lx * R, cy - ly * R);
    sg.addColorStop(0, 'rgba(0,0,0,0)'); sg.addColorStop(1, 'rgba(5,18,6,.45)'); c.fillStyle = sg; c.fillRect(cx - R * 1.3, cy - R * 1.3, R * 2.6, R * 2.6);
    const clump = (n, rad, spread, bias, col, sz) => {
      for (let i = 0; i < n; i++) {
        const a = r() * TAU, d = R * spread * Math.sqrt(r());
        const x = cx + Math.cos(a) * d + lx * R * bias, y = cy + Math.sin(a) * d + ly * R * bias, s = R * rad * (0.75 + r() * 0.5);
        const cs = (r() * 1e9) | 0, cpath = () => scallop(c, x, y, s * 0.9, 6 + ((r() * 3) | 0), rngOf(cs), 0.35, 1.22); cpath();
        const gr = c.createRadialGradient(x + lx * s * 0.5, y + ly * s * 0.5, s * 0.05, x, y, s * 1.05);
        gr.addColorStop(0, col[1]); gr.addColorStop(0.55, col[1]); gr.addColorStop(1, col[0]); c.fillStyle = gr; c.fill();
        if (sz && !P.tiny) { // dark crease under each clump on the shadow side
          c.save(); c.translate(-lx * s * 0.14, -ly * s * 0.14); cpath(); c.restore();
          c.strokeStyle = 'rgba(8,24,8,.22)'; c.lineWidth = 0.02; c.stroke();
        }
      }
    };
    clump(opt.n1 || 9, 0.42, 0.62, 0.0, [pal[0], pal[1]], true);
    clump(opt.n2 || 7, 0.3, 0.5, 0.2, [pal[1], pal[2]], true);
    clump(opt.n3 || 5, 0.17, 0.38, 0.36, [pal[2], tone(pal[2].startsWith('#') ? pal[2] : '#6aa84f', 0.28)], false);
    if (!P.tiny) for (let i = 0; i < (P.fine ? 110 : 40); i++) { // individual leaf dabs: lit ones toward the light, dark ones away
      const a = r() * TAU, d = R * 0.95 * Math.sqrt(r()), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      const toward = ((x - cx) * lx + (y - cy) * ly) / R + (r() - 0.5) * 0.6, s = Math.max(0.012, R * (0.018 + r() * 0.022));
      c.beginPath(); c.ellipse(x, y, s * 1.7, s, r() * TAU, 0, TAU);
      c.fillStyle = toward > 0.15 ? `rgba(205,236,150,${0.25 + r() * 0.25})` : toward < -0.15 ? `rgba(6,22,8,${0.22 + r() * 0.2})` : `rgba(120,170,80,.25)`; c.fill();
    }
    c.restore();
    outerPath(); c.lineWidth = 0.05; c.strokeStyle = opt.outline || 'rgba(15,35,15,.9)'; c.stroke();
  }
  function flame(c, x, y, s, rnd) {
    const r = rnd || Math.random;
    const gl = c.createRadialGradient(x, y, 0, x, y, s * 2.4);
    gl.addColorStop(0, 'rgba(255,200,90,.55)'); gl.addColorStop(0.45, 'rgba(255,140,40,.22)'); gl.addColorStop(1, 'rgba(255,110,20,0)');
    c.fillStyle = gl; c.beginPath(); c.arc(x, y, s * 2.4, 0, TAU); c.fill();
    const tongue = (dx, dy, k, col) => {
      c.beginPath(); c.moveTo(x + dx, y + dy - s * 1.25 * k);
      c.bezierCurveTo(x + dx + s * 0.75 * k, y + dy - s * 0.35 * k, x + dx + s * 0.62 * k, y + dy + s * 0.62 * k, x + dx, y + dy + s * 0.7 * k);
      c.bezierCurveTo(x + dx - s * 0.62 * k, y + dy + s * 0.62 * k, x + dx - s * 0.75 * k, y + dy - s * 0.35 * k, x + dx, y + dy - s * 1.25 * k);
      c.fillStyle = col; c.fill();
    };
    tongue(0, 0, 1, '#e8661c'); tongue(s * 0.28 * (r() - 0.5), -s * 0.05, 0.78, '#ff9a2a'); tongue(0, s * 0.1, 0.52, '#ffd25a'); tongue(0, s * 0.2, 0.28, '#fff6c8');
  }

  /* ------------------------------------------------------------------ painters (local unit coords, cell = 1, rot 0 = back to the north) */
  const WOOD = '#8f5d2f', WOOD_D = '#5f3a1a', WOOD_L = '#a8733d';
  const PAINT = {
    table(c, P) {
      const path = () => rr(c, -0.92, -0.4, 1.84, 0.8, 0.07);
      thick(c, P, 0.05, path, '#3a220e');
      path(); c.save(); c.clip(); planks(c, P, -0.92, -0.4, 1.84, 0.8, 3, true, '#946232', { ends: false });
      // breadboard ends across the grain
      for (const x0 of [-0.92, 0.8]) { c.fillStyle = 'rgba(70,38,14,.55)'; c.fillRect(x0, -0.4, 0.12, 0.8); c.strokeStyle = 'rgba(25,12,4,.6)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(x0 === -0.92 ? -0.8 : 0.8, -0.4); c.lineTo(x0 === -0.92 ? -0.8 : 0.8, 0.4); c.stroke(); }
      sheen(c, P, 0, 0, 0.9, 0.2, 0.22);
      c.restore(); bevel(c, P, -0.9, -0.38, 1.8, 0.76, 0.03, 0.3, 0.35); path(); ink(c, 0.04);
      if (!P.tiny) { // a pewter plate and a mug
        circ(c, -0.34, 0.02, 0.15); c.fillStyle = domeGrad(c, P, -0.34, 0.02, 0.15, '#8f908c', 0.35, -0.3); c.fill(); ink(c, 0.025, 0.7);
        circ(c, -0.34, 0.02, 0.09); c.strokeStyle = 'rgba(40,40,40,.35)'; c.lineWidth = 0.015; c.stroke();
        circ(c, 0.36, -0.06, 0.09); c.fillStyle = domeGrad(c, P, 0.36, -0.06, 0.09, '#7a5230', 0.3, -0.3); c.fill(); ink(c, 0.025, 0.8);
        circ(c, 0.36, -0.06, 0.06); c.fillStyle = '#3b230f'; c.fill();
        c.beginPath(); c.arc(0.46, -0.06, 0.04, -1.2, 1.2); c.strokeStyle = '#3d2914'; c.lineWidth = 0.025; c.stroke();
      }
    },
    chair(c, P) {
      const seat = () => rr(c, -0.27, -0.2, 0.54, 0.5, 0.05), back = () => rr(c, -0.32, -0.39, 0.64, 0.16, 0.05);
      thick(c, P, 0.04, seat, '#3a220e');
      seat(); c.save(); c.clip(); planks(c, P, -0.27, -0.2, 0.54, 0.5, 3, false, '#9b6835', { knots: 0.2 }); sheen(c, P, 0, 0.05, 0.35, 0.22, 0.25); c.restore();
      bevel(c, P, -0.26, -0.19, 0.52, 0.48, 0.025, 0.3, 0.3); seat(); ink(c, 0.04);
      thick(c, P, 0.05, back, '#2a1708');
      back(); c.fillStyle = litGrad(c, P, 0, -0.31, 0.3, '#6e4321', 0.22, -0.3); c.fill();
      c.save(); back(); c.clip(); planks(c, P, -0.32, -0.39, 0.64, 0.16, 1, true, '#6e4321', { knots: 0 }); sheen(c, P, 0, -0.31, 0.32, 0.22, 0.3); c.restore();
      back(); ink(c, 0.04);
      for (const x of [-0.27, 0.27]) { rr(c, x - 0.05, -0.37, 0.1, 0.12, 0.02); c.fillStyle = '#4a2c12'; c.fill(); ink(c, 0.02, 0.7); }
    },
    bed(c, P) {
      const frame = () => rr(c, -0.44, -0.94, 0.88, 1.88, 0.06);
      thick(c, P, 0.05, frame, '#2e1b0a');
      frame(); c.save(); c.clip(); planks(c, P, -0.44, -0.94, 0.88, 1.88, 4, false, '#6f4522', { knots: 0.3 }); c.restore(); frame(); ink(c, 0.04);
      // mattress + sheet
      rr(c, -0.37, -0.8, 0.74, 1.66, 0.09); c.fillStyle = litGrad(c, P, 0, -0.1, 0.5, '#e4d9c1', 0.25, -0.2); c.fill(); ink(c, 0.03, 0.55);
      // pillow
      rr(c, -0.28, -0.75, 0.56, 0.28, 0.12); c.fillStyle = domeGrad(c, P, 0, -0.61, 0.28, '#efe6d2', 0.4, -0.25); c.fill(); ink(c, 0.03, 0.6);
      if (!P.tiny) { c.strokeStyle = 'rgba(120,100,70,.35)'; c.lineWidth = 0.018; c.beginPath(); c.moveTo(-0.16, -0.62); c.quadraticCurveTo(0, -0.57, 0.16, -0.63); c.stroke(); }
      // blanket with a turned-down sheet and folds
      const bl = () => { c.beginPath(); c.moveTo(-0.39, -0.34); c.lineTo(0.39, -0.34); c.lineTo(0.4, 0.86); c.quadraticCurveTo(0.2, 0.9, 0, 0.87); c.quadraticCurveTo(-0.2, 0.9, -0.4, 0.86); c.closePath(); };
      bl(); c.fillStyle = litGrad(c, P, 0, 0.25, 0.6, '#b84a3c', 0.2, -0.32); c.fill();
      c.save(); bl(); c.clip();
      const r = P.r;
      if (!P.tiny) for (let i = 0; i < 4; i++) { // folds: dark trough + lit ridge
        const y0 = -0.15 + i * 0.26 + r() * 0.08, sk = (r() - 0.5) * 0.3;
        c.beginPath(); c.moveTo(-0.42, y0 + sk); c.bezierCurveTo(-0.15, y0 - 0.08, 0.1, y0 + 0.1, 0.42, y0 - sk); c.strokeStyle = 'rgba(70,14,10,.38)'; c.lineWidth = 0.05; c.stroke();
        c.save(); c.translate(P.L[0] * 0.035, P.L[1] * 0.035); c.beginPath(); c.moveTo(-0.42, y0 + sk); c.bezierCurveTo(-0.15, y0 - 0.08, 0.1, y0 + 0.1, 0.42, y0 - sk); c.strokeStyle = 'rgba(255,190,165,.28)'; c.lineWidth = 0.025; c.stroke(); c.restore();
      }
      if (P.fine) { c.setLineDash([0.03, 0.03]); c.strokeStyle = 'rgba(240,210,160,.45)'; c.lineWidth = 0.012; rr(c, -0.35, -0.3, 0.7, 1.12, 0.04); c.stroke(); c.setLineDash([]); }
      c.restore(); bl(); ink(c, 0.035, 0.75);
      rr(c, -0.39, -0.38, 0.78, 0.11, 0.03); c.fillStyle = litGrad(c, P, 0, -0.33, 0.4, '#efe6d2', 0.25, -0.2); c.fill(); ink(c, 0.025, 0.55);
      // headboard with posts
      const hb = () => rr(c, -0.47, -0.99, 0.94, 0.17, 0.04);
      thick(c, P, 0.05, hb, '#24150a'); hb(); c.fillStyle = litGrad(c, P, 0, -0.9, 0.5, '#5a3618', 0.25, -0.3); c.fill(); hb(); ink(c, 0.04);
      for (const x of [-0.43, 0.43]) { circ(c, x, -0.905, 0.075); c.fillStyle = domeGrad(c, P, x, -0.905, 0.075, '#6b4220', 0.4, -0.3); c.fill(); ink(c, 0.025); }
    },
    bookshelf(c, P) {
      const body = () => rr(c, -0.96, -0.47, 1.92, 0.66, 0.04);
      thick(c, P, 0.07, body, '#22140a');
      body(); c.save(); c.clip(); planks(c, P, -0.96, -0.47, 1.92, 0.66, 2, true, '#5f3a1b', { knots: 0.35 });
      // front lip (thicker moulding along the open front) + groove
      const lip = 0.12; c.fillStyle = litGrad(c, P, 0, 0.13, 0.2, '#7a4c24', 0.3, -0.25); c.fillRect(-0.96, 0.19 - lip, 1.92, lip);
      c.strokeStyle = 'rgba(25,12,4,.7)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(-0.96, 0.19 - lip); c.lineTo(0.96, 0.19 - lip); c.stroke();
      c.strokeStyle = 'rgba(255,225,170,.35)'; c.lineWidth = 0.014; c.beginPath(); c.moveTo(-0.96, 0.19 - lip + 0.022); c.lineTo(0.96, 0.19 - lip + 0.022); c.stroke();
      sheen(c, P, 0, -0.14, 0.95, 0.16, 0.22); c.restore();
      // end posts
      for (const x of [-0.96, 0.84]) { rr(c, x, -0.47, 0.12, 0.66, 0.03); c.fillStyle = 'rgba(40,22,8,.55)'; c.fill(); }
      body(); ink(c, 0.045);
      // a few things lying on top (seen from above): a book, a scroll, a candle stub
      const r = P.r, v = P.v;
      const book = (x, y, w, h, a, col) => {
        c.save(); c.translate(x, y); c.rotate(a);
        rr(c, -w / 2, -h / 2, w, h, 0.02); c.fillStyle = litGrad(c, P, 0, 0, w, col, 0.25, -0.3); c.fill(); ink(c, 0.022, 0.8);
        c.fillStyle = 'rgba(240,228,200,.85)'; c.fillRect(w / 2 - 0.03, -h / 2 + 0.02, 0.022, h - 0.04); // page edge
        if (!P.tiny) { c.strokeStyle = 'rgba(220,180,90,.6)'; c.lineWidth = 0.01; c.strokeRect(-w / 2 + 0.04, -h / 2 + 0.04, w - 0.1, h - 0.08); }
        c.restore();
      };
      const cols = ['#7d2f2a', '#2f566b', '#4c5e2c', '#5d3a6b', '#7a5a26'];
      book(-0.55 + (v % 3) * 0.08, -0.17, 0.32, 0.24, (r() - 0.5) * 0.5, cols[v % 5]);
      if (v % 2 === 0) book(-0.5 + (v % 3) * 0.08, -0.2, 0.26, 0.2, (r() - 0.5) * 0.7, cols[(v + 2) % 5]);
      // scroll
      c.save(); c.translate(0.2 + (v % 2) * 0.1, -0.2); c.rotate(-0.2 + r() * 0.4);
      rr(c, -0.2, -0.045, 0.4, 0.09, 0.045); c.fillStyle = litGrad(c, P, 0, 0, 0.2, '#e3d3a8', 0.3, -0.3); c.fill(); ink(c, 0.02, 0.7);
      c.fillStyle = '#6e4a22'; c.fillRect(-0.23, -0.03, 0.04, 0.06); c.fillRect(0.19, -0.03, 0.04, 0.06); c.restore();
      if (v >= 3) { circ(c, 0.66, -0.2, 0.07); c.fillStyle = domeGrad(c, P, 0.66, -0.2, 0.07, '#e8dcbc', 0.3, -0.3); c.fill(); ink(c, 0.02, 0.7); circ(c, 0.66, -0.2, 0.018); c.fillStyle = '#2a1a0c'; c.fill(); }
    },
    rug(c, P) {
      const v = P.v, pal = [['#8a2e28', '#d9b26a', '#2e3a5a'], ['#2f5c60', '#d8c38e', '#7a2f28'], ['#7a5326', '#e2cf9a', '#3f2a5a'], ['#3b3f6e', '#d6b56c', '#8a3a2a'], ['#6b2a3d', '#dcc28a', '#2f4e3a'], ['#8a4a22', '#e6d4a4', '#2f3d4f']][v % 6];
      const x = -0.9, y = -0.74, w = 1.8, h = 1.48, r = P.r;
      // fringe on the short ends
      if (!P.tiny) { c.strokeStyle = 'rgba(232,220,190,.9)'; c.lineWidth = 0.018; for (let i = 0; i <= 26; i++) { const xx = x + 0.04 + (i / 26) * (w - 0.08); for (const [y0, dy] of [[y, -0.07], [y + h, 0.07]]) { c.beginPath(); c.moveTo(xx, y0); c.lineTo(xx + (r() - 0.5) * 0.02, y0 + dy * (0.75 + r() * 0.4)); c.stroke(); } } }
      rr(c, x, y, w, h, 0.03); c.fillStyle = pal[0]; c.fill();
      c.save(); rr(c, x, y, w, h, 0.03); c.clip();
      // borders
      c.strokeStyle = pal[2]; c.lineWidth = 0.13; c.strokeRect(x + 0.065, y + 0.065, w - 0.13, h - 0.13);
      c.strokeStyle = pal[1]; c.lineWidth = 0.025; c.strokeRect(x + 0.16, y + 0.16, w - 0.32, h - 0.32); c.strokeRect(x + 0.02, y + 0.02, w - 0.04, h - 0.04);
      if (!P.tiny) { // border motif: small diamonds
        c.fillStyle = pal[1];
        const dia = (cx, cy, s) => { c.beginPath(); c.moveTo(cx, cy - s); c.lineTo(cx + s, cy); c.lineTo(cx, cy + s); c.lineTo(cx - s, cy); c.closePath(); c.fill(); };
        for (let i = 0; i < 11; i++) { const xx = x + 0.16 + (i / 10) * (w - 0.32); dia(xx, y + 0.065, 0.032); dia(xx, y + h - 0.065, 0.032); }
        for (let i = 1; i < 8; i++) { const yy = y + 0.16 + (i / 8) * (h - 0.32); dia(x + 0.065, yy, 0.032); dia(x + w - 0.065, yy, 0.032); }
      }
      // field pattern + medallion
      const mx = 0, my = 0;
      c.beginPath(); c.moveTo(mx, my - 0.42); c.lineTo(mx + 0.5, my); c.lineTo(mx, my + 0.42); c.lineTo(mx - 0.5, my); c.closePath(); c.fillStyle = pal[2]; c.fill();
      c.lineWidth = 0.03; c.strokeStyle = pal[1]; c.stroke();
      c.beginPath(); c.moveTo(mx, my - 0.24); c.lineTo(mx + 0.28, my); c.lineTo(mx, my + 0.24); c.lineTo(mx - 0.28, my); c.closePath(); c.fillStyle = pal[1]; c.fill();
      circ(c, mx, my, 0.08); c.fillStyle = pal[0]; c.fill();
      for (const [qx, qy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { // corner spandrels
        c.beginPath(); c.moveTo(qx * 0.74, qy * 0.58); c.lineTo(qx * 0.74 - qx * 0.26, qy * 0.58); c.lineTo(qx * 0.74, qy * 0.58 - qy * 0.2); c.closePath(); c.fillStyle = rgba(pal[1], 0.75); c.fill();
      }
      // weave texture + cloth folds (soft light/dark bands) + wear
      if (P.fine) { c.globalAlpha = 0.09; c.strokeStyle = '#000'; c.lineWidth = 0.008; for (let i = 0; i < 40; i++) { const xx = x + (i / 40) * w; c.beginPath(); c.moveTo(xx, y); c.lineTo(xx, y + h); c.stroke(); } c.globalAlpha = 1; }
      for (let i = 0; i < 3; i++) {
        const fy = y + h * (0.22 + i * 0.28 + (r() - 0.5) * 0.1), sk = (r() - 0.5) * 0.25, gr = c.createLinearGradient(0, fy - 0.12, 0, fy + 0.12);
        gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.45, P.L[1] < 0 ? 'rgba(255,235,200,.13)' : 'rgba(0,0,0,.18)'); gr.addColorStop(0.55, P.L[1] < 0 ? 'rgba(0,0,0,.18)' : 'rgba(255,235,200,.13)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        c.save(); c.translate(0, fy); c.transform(1, sk * 0.3, 0, 1, 0, 0); c.translate(0, -fy); c.fillStyle = gr; c.fillRect(x, fy - 0.12, w, 0.24); c.restore();
      }
      sheen(c, P, 0, 0, 1, 0.08, 0.14);
      c.restore();
      rr(c, x, y, w, h, 0.03); ink(c, 0.03, 0.55);
    },
    barrel(c, P) {
      const R = 0.38;
      circ(c, 0, 0, R); c.fillStyle = domeGrad(c, P, 0, 0, R, '#7c4f25', 0.25, -0.45); c.fill();
      // staves visible on the bulging side
      if (!P.tiny) { c.save(); circ(c, 0, 0, R); c.clip(); c.strokeStyle = 'rgba(30,15,5,.4)'; c.lineWidth = 0.014; for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; c.beginPath(); c.moveTo(Math.cos(a) * 0.29, Math.sin(a) * 0.29); c.lineTo(Math.cos(a) * R, Math.sin(a) * R); c.stroke(); } c.restore(); }
      circ(c, 0, 0, R); ink(c, 0.045);
      ironBand(c, P, () => circ(c, 0, 0, R - 0.035), 0.045);
      // lid (chime) with planks
      circ(c, 0, 0, 0.29); c.fillStyle = '#5a3818'; c.fill();
      c.save(); circ(c, 0, 0, 0.26); c.clip(); planks(c, P, -0.26, -0.26, 0.52, 0.52, 4, false, '#94622f', { knots: 0.15, vary: 0.18 }); sheen(c, P, 0, 0, 0.26, 0.25, 0.3); c.restore();
      circ(c, 0, 0, 0.26); ink(c, 0.03, 0.8);
      ironBand(c, P, () => circ(c, 0, 0, 0.29), 0.03);
      circ(c, 0.12, 0.08, 0.035); c.fillStyle = '#3a2410'; c.fill(); ink(c, 0.015, 0.7); // bung
    },
    crate(c, P) {
      const S = 0.37, path = () => rr(c, -S, -S, S * 2, S * 2, 0.03);
      thick(c, P, 0.05, path, '#2e1b0a');
      path(); c.save(); c.clip(); planks(c, P, -S, -S, S * 2, S * 2, 4, true, '#a77a45', { knots: 0.3 });
      // frame boards around the edge
      const fb = 0.1; c.fillStyle = 'rgba(95,58,25,.55)';
      c.fillRect(-S, -S, S * 2, fb); c.fillRect(-S, S - fb, S * 2, fb); c.fillRect(-S, -S, fb, S * 2); c.fillRect(S - fb, -S, fb, S * 2);
      c.restore();
      c.strokeStyle = 'rgba(30,15,5,.6)'; c.lineWidth = 0.018; c.strokeRect(-S + fb, -S + fb, (S - fb) * 2, (S - fb) * 2);
      // diagonal brace
      c.save(); path(); c.clip(); c.translate(0, 0); c.rotate(Math.PI / 4);
      const bl = S * 2.2; rr(c, -bl / 2, -0.055, bl, 0.11, 0.01); c.fillStyle = litGrad(c, P, 0, 0, 0.4, '#9a6b38', 0.25, -0.25); c.fill(); ink(c, 0.02, 0.7);
      c.restore();
      bevel(c, P, -S + 0.01, -S + 0.01, S * 2 - 0.02, S * 2 - 0.02, 0.028, 0.35, 0.4);
      path(); ink(c, 0.045);
      if (!P.tiny) for (const [x, y] of [[-S + fb / 2, -S + fb / 2], [S - fb / 2, -S + fb / 2], [-S + fb / 2, S - fb / 2], [S - fb / 2, S - fb / 2]]) rivet(c, P, x, y, 0.02);
    },
    torch(c, P) {
      // wall plate, iron bracket arm, wooden haft angled out of the wall
      rr(c, -0.14, -0.52, 0.28, 0.12, 0.02); c.fillStyle = litGrad(c, P, 0, -0.46, 0.15, '#4a4744', 0.3, -0.3); c.fill(); ink(c, 0.025);
      if (!P.tiny) { rivet(c, P, -0.09, -0.46, 0.018); rivet(c, P, 0.09, -0.46, 0.018); }
      c.lineCap = 'round';
      c.beginPath(); c.moveTo(0, -0.42); c.lineTo(0, -0.2); c.strokeStyle = '#1e1c1a'; c.lineWidth = 0.08; c.stroke(); c.strokeStyle = '#55524d'; c.lineWidth = 0.045; c.stroke();
      circ(c, 0, -0.2, 0.075); c.strokeStyle = '#1e1c1a'; c.lineWidth = 0.05; c.stroke(); c.strokeStyle = '#6a6660'; c.lineWidth = 0.025; c.stroke();
      c.beginPath(); c.moveTo(0, -0.3); c.lineTo(0, -0.05); c.strokeStyle = '#2a1708'; c.lineWidth = 0.1; c.stroke(); c.strokeStyle = '#7a4f26'; c.lineWidth = 0.065; c.stroke();
      circ(c, 0, -0.06, 0.07); c.fillStyle = '#2a1a0e'; c.fill(); // charred head
    },
    torch_fx(c, P) { flame(c, 0, -0.08, 0.13, P.r); },
    brazier(c, P) {
      // three iron legs, bowl, glowing coals
      c.lineCap = 'round';
      for (let i = 0; i < 3; i++) { const a = -Math.PI / 2 + (i / 3) * TAU + 0.5; c.beginPath(); c.moveTo(Math.cos(a) * 0.28, Math.sin(a) * 0.28); c.lineTo(Math.cos(a) * 0.45, Math.sin(a) * 0.45); c.strokeStyle = '#1a1817'; c.lineWidth = 0.08; c.stroke(); c.strokeStyle = '#4d4a46'; c.lineWidth = 0.04; c.stroke(); circ(c, Math.cos(a) * 0.45, Math.sin(a) * 0.45, 0.04); c.fillStyle = '#2a2826'; c.fill(); }
      circ(c, 0, 0, 0.35); c.fillStyle = domeGrad(c, P, 0, 0, 0.35, '#4a4642', 0.35, -0.45); c.fill(); ink(c, 0.045);
      circ(c, 0, 0, 0.3); c.strokeStyle = 'rgba(15,12,10,.8)'; c.lineWidth = 0.03; c.stroke();
      c.save(); c.translate(P.L[0] * 0.015, P.L[1] * 0.015); c.beginPath(); c.arc(0, 0, 0.33, Math.atan2(P.L[1], P.L[0]) - 1.1, Math.atan2(P.L[1], P.L[0]) + 1.1); c.strokeStyle = 'rgba(225,215,200,.5)'; c.lineWidth = 0.02; c.stroke(); c.restore();
      // coals
      circ(c, 0, 0, 0.27); c.fillStyle = '#1b1210'; c.fill();
      const r = P.r;
      for (let i = 0; i < 14; i++) {
        const a = r() * TAU, d = 0.2 * Math.sqrt(r()), x = Math.cos(a) * d, y = Math.sin(a) * d, s = 0.045 + r() * 0.04;
        const pts = blobPts(x, y, s, 5, r, 0.4); polyPath(c, pts, false);
        const hot = d < 0.13, gr = c.createRadialGradient(x, y, 0, x, y, s);
        gr.addColorStop(0, hot ? '#ffd56a' : '#ff8a2a'); gr.addColorStop(0.6, hot ? '#f0701e' : '#a8361a'); gr.addColorStop(1, '#3a120a');
        c.fillStyle = gr; c.fill(); c.strokeStyle = 'rgba(20,8,4,.7)'; c.lineWidth = 0.012; c.stroke();
      }
    },
    brazier_fx(c, P) { flame(c, 0.02, -0.02, 0.16, P.r); if (!P.tiny) { const r = P.r; for (let i = 0; i < 5; i++) { circ(c, (r() - 0.5) * 0.4, -0.1 - r() * 0.25, 0.012); c.fillStyle = 'rgba(255,220,120,.9)'; c.fill(); } } },
    statue(c, P) {
      // stepped stone plinth
      const pl = () => rr(c, -0.42, -0.42, 0.84, 0.84, 0.04);
      pl(); stone(c, P, 0, 0, 0.44, '#8f877a', { chips: 5, hi: 0.18, lo: -0.3 }); bevel(c, P, -0.41, -0.41, 0.82, 0.82, 0.05, 0.4, 0.45); pl(); ink(c, 0.045);
      rr(c, -0.31, -0.31, 0.62, 0.62, 0.03); c.strokeStyle = 'rgba(30,24,18,.45)'; c.lineWidth = 0.02; c.stroke();
      // the figure from above: a winged guardian – spread wings, robed shoulders, head, sword held point-down
      const st = '#bdb5a5';
      const wing = (sg) => {
        c.beginPath(); c.moveTo(sg * 0.1, -0.06);
        c.bezierCurveTo(sg * 0.22, -0.3, sg * 0.36, -0.36, sg * 0.4, -0.32);
        c.lineTo(sg * 0.38, -0.2); c.lineTo(sg * 0.4, -0.12); c.lineTo(sg * 0.35, -0.04); c.lineTo(sg * 0.36, 0.05); c.lineTo(sg * 0.28, 0.1);
        c.quadraticCurveTo(sg * 0.18, 0.06, sg * 0.12, 0.06); c.closePath();
      };
      const body = () => { c.beginPath(); c.ellipse(0, 0.02, 0.17, 0.13, 0, 0, TAU); };
      c.save(); c.translate(-P.L[0] * 0.06, -P.L[1] * 0.06); for (const sg of [-1, 1]) { wing(sg); c.fillStyle = 'rgba(20,14,8,.42)'; c.fill(); } body(); c.fill(); c.restore();
      for (const sg of [-1, 1]) {
        wing(sg); stone(c, P, sg * 0.26, -0.1, 0.22, st, { chips: 1, hi: 0.3, lo: -0.38 }); wing(sg); ink(c, 0.03);
        if (!P.tiny) { c.strokeStyle = 'rgba(45,36,26,.45)'; c.lineWidth = 0.014; for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(sg * 0.14, -0.02 + i * 0.015); c.quadraticCurveTo(sg * 0.26, -0.12 + i * 0.07, sg * (0.37 - i * 0.005), -0.24 + i * 0.09); c.stroke(); } }
      }
      body(); stone(c, P, 0, 0.02, 0.18, st, { chips: 1, hi: 0.32, lo: -0.4 }); body(); ink(c, 0.03);
      // sword: blade toward the front (south), crossguard, hands on the pommel
      c.beginPath(); c.moveTo(-0.03, 0.1); c.lineTo(0.03, 0.1); c.lineTo(0, 0.38); c.closePath(); c.fillStyle = litGrad(c, P, 0, 0.25, 0.1, '#cfc8ba', 0.35, -0.3); c.fill(); ink(c, 0.02);
      rr(c, -0.11, 0.085, 0.22, 0.045, 0.015); c.fillStyle = '#a8a092'; c.fill(); ink(c, 0.018);
      circ(c, 0, 0.07, 0.045); c.fillStyle = domeGrad(c, P, 0, 0.07, 0.045, st, 0.3, -0.35); c.fill(); ink(c, 0.018);
      circ(c, 0, -0.05, 0.095); c.fillStyle = domeGrad(c, P, 0, -0.05, 0.095, '#c8c0b1', 0.42, -0.4); c.fill(); ink(c, 0.03); // head
    },
    altar(c, P) {
      const blk = () => rr(c, -0.92, -0.4, 1.84, 0.74, 0.04);
      thick(c, P, 0.06, blk, '#2a241d');
      blk(); stone(c, P, 0, -0.03, 0.95, '#8a8276', { chips: 7, cracks: 2, hi: 0.18, lo: -0.3 });
      bevel(c, P, -0.91, -0.39, 1.82, 0.72, 0.05, 0.38, 0.42); blk(); ink(c, 0.045);
      if (!P.tiny) { c.strokeStyle = 'rgba(30,24,18,.4)'; c.lineWidth = 0.018; c.beginPath(); c.moveTo(-0.3, -0.4); c.lineTo(-0.32, 0.34); c.moveTo(0.34, -0.4); c.lineTo(0.31, 0.34); c.stroke(); } // block joints
      // cloth runner hanging over the front with gold trim
      const cl = () => { c.beginPath(); c.moveTo(-0.24, -0.41); c.lineTo(0.24, -0.41); c.lineTo(0.24, 0.42); c.lineTo(0, 0.48); c.lineTo(-0.24, 0.42); c.closePath(); };
      cl(); c.fillStyle = litGrad(c, P, 0, 0, 0.4, '#5c2a6c', 0.22, -0.3); c.fill();
      c.save(); cl(); c.clip(); for (const x of [-0.1, 0.08]) { c.beginPath(); c.moveTo(x, -0.41); c.lineTo(x + 0.02, 0.45); c.strokeStyle = 'rgba(20,5,25,.3)'; c.lineWidth = 0.04; c.stroke(); } c.restore();
      cl(); c.strokeStyle = '#c99a3c'; c.lineWidth = 0.03; c.stroke(); cl(); ink(c, 0.018, 0.7);
      // a golden chalice
      circ(c, 0, -0.08, 0.075); c.fillStyle = domeGrad(c, P, 0, -0.08, 0.075, '#c9962f', 0.45, -0.35); c.fill(); ink(c, 0.02); circ(c, 0, -0.08, 0.045); c.fillStyle = '#5a1810'; c.fill();
      // candles
      for (const x of [-0.66, 0.66]) { circ(c, x, -0.12, 0.08); c.fillStyle = domeGrad(c, P, x, -0.12, 0.08, '#e9dfc4', 0.3, -0.3); c.fill(); ink(c, 0.02, 0.75); if (!P.tiny) { c.beginPath(); c.ellipse(x + 0.05, -0.05, 0.03, 0.05, 0.5, 0, TAU); c.fillStyle = 'rgba(240,232,210,.9)'; c.fill(); } }
    },
    altar_fx(c, P) { for (const x of [-0.66, 0.66]) flame(c, x, -0.13, 0.05, P.r); },
    rubble(c, P) {
      const r = P.r, n = 6 + (P.v % 3), stones = [];
      for (let i = 0; i < n + 3; i++) { const a = r() * TAU, d = 0.3 * Math.sqrt(r()); stones.push([Math.cos(a) * d, Math.sin(a) * d, i < 3 ? 0.13 + r() * 0.05 : 0.05 + r() * 0.07]); }
      stones.sort((a, b) => b[2] - a[2]);
      if (!P.tiny) for (let i = 0; i < 18; i++) { circ(c, (r() - 0.5) * 0.7, (r() - 0.5) * 0.7, 0.008 + r() * 0.014); c.fillStyle = r() < 0.5 ? 'rgba(60,50,40,.5)' : 'rgba(170,160,140,.5)'; c.fill(); } // grit
      for (const [x, y, s] of stones) {
        const pts = blobPts(x, y, s, 6 + ((r() * 3) | 0), r, 0.45);
        polyPath(c, pts, false); stone(c, P, x, y, s, r() < 0.3 ? '#7d7466' : '#958c7c', { chips: 0, hi: 0.35, lo: -0.45 });
        polyPath(c, pts, false); ink(c, 0.022, 0.8);
      }
    },
    bones(c, P) {
      const r = P.r, BONE = '#ddd1b3';
      const bone = (x, y, len, a, w) => {
        c.save(); c.translate(x, y); c.rotate(a);
        const k = w * 0.9;
        c.beginPath(); c.moveTo(-len / 2, -w * 0.45); c.lineTo(len / 2, -w * 0.45); c.lineTo(len / 2, w * 0.45); c.lineTo(-len / 2, w * 0.45); c.closePath();
        for (const ex of [-len / 2, len / 2]) { c.moveTo(ex + k, -w * 0.6); c.arc(ex, -w * 0.6, k, 0, TAU); c.moveTo(ex + k, w * 0.6); c.arc(ex, w * 0.6, k, 0, TAU); }
        c.restore();
      };
      const fillBone = (x, y, len, a, w) => {
        bone(x, y, len, a, w); c.fillStyle = litGrad(c, P, x, y, len / 2, BONE, 0.3, -0.35); c.fill();
        bone(x, y, len, a, w); ink(c, 0.02, 0.75);
      };
      const v = P.v;
      fillBone(0.06, 0.12, 0.56, 0.45 + v * 0.4, 0.065);
      fillBone(-0.06, 0.06, 0.48, -0.75 + v * 0.3, 0.055);
      if (v % 2) fillBone(0.24, -0.2, 0.3, 1.6 + v, 0.045);
      // a few loose rib fragments (curved slivers)
      if (!P.tiny) { c.lineCap = 'round'; for (let i = 0; i < 3; i++) { const x = 0.2 + i * 0.07, y = 0.25 - i * 0.02; c.beginPath(); c.arc(x - 0.1, y, 0.12, -0.9, 0.5); c.strokeStyle = 'rgba(40,32,20,.9)'; c.lineWidth = 0.042; c.stroke(); c.strokeStyle = BONE; c.lineWidth = 0.024; c.stroke(); } }
      // skull from above-ish: cranium, sockets, nasal cavity, teeth row
      const sx = -0.17, sy = -0.15;
      c.beginPath(); c.ellipse(sx, sy, 0.15, 0.17, 0.25 * (v - 2.5), 0, TAU); c.fillStyle = domeGrad(c, P, sx, sy, 0.17, '#e6dcc0', 0.35, -0.4); c.fill(); ink(c, 0.025);
      rr(c, sx - 0.08, sy + 0.1, 0.16, 0.08, 0.03); c.fillStyle = '#d4c7a5'; c.fill(); ink(c, 0.018, 0.7);
      for (const dx of [-0.06, 0.06]) { c.beginPath(); c.ellipse(sx + dx, sy + 0.02, 0.045, 0.04, 0, 0, TAU); c.fillStyle = '#1e1810'; c.fill(); }
      c.beginPath(); c.moveTo(sx, sy + 0.06); c.lineTo(sx - 0.018, sy + 0.1); c.lineTo(sx + 0.018, sy + 0.1); c.closePath(); c.fillStyle = '#2a2216'; c.fill();
      if (P.fine) { c.strokeStyle = 'rgba(60,50,35,.6)'; c.lineWidth = 0.008; for (let i = -3; i <= 3; i++) { c.beginPath(); c.moveTo(sx + i * 0.02, sy + 0.12); c.lineTo(sx + i * 0.02, sy + 0.17); c.stroke(); } }
      void r;
    },
    tree(c, P) {
      const v = P.v, pine = v >= 4;
      // trunk peeking out on the shadow side is hidden by the canopy; draw a bit of root flare first
      c.save(); c.translate(-P.L[0] * 0.18, -P.L[1] * 0.18); circ(c, 0, 0, 0.16); c.fillStyle = '#4a3220'; c.fill(); ink(c, 0.03, 0.8); c.restore();
      if (!pine) {
        const pal = [['#2e5a29', '#3f7a35', '#5ba04a'], ['#355d2a', '#4a8236', '#6aa84f'], ['#3b5b27', '#58852f', '#7cad45'], ['#2e5a29', '#46803a', '#66a650']][v % 4];
        foliage(c, P, 0, 0, 0.7 + (v % 3) * 0.05, pal, { lumps: 15, n1: 11, n2: 9, n3: 7 });
      } else {
        const pal = ['#2a5846', '#33705a', '#47917a'], R = 0.68, r = P.r;
        const star = (rad, n, inner, rot) => { c.beginPath(); for (let i = 0; i < n * 2; i++) { const a = rot + (i / (n * 2)) * TAU, rr2 = i % 2 ? rad * inner : rad * (0.92 + r() * 0.12); const x = Math.cos(a) * rr2, y = Math.sin(a) * rr2; i ? c.lineTo(x, y) : c.moveTo(x, y); } c.closePath(); };
        star(R, 16, 0.8, r()); c.fillStyle = pal[0]; c.fill(); c.lineWidth = 0.05; c.strokeStyle = 'rgba(15,35,15,.9)'; c.stroke();
        const layers = [[0.78, pal[0], pal[1]], [0.58, pal[1], pal[2]], [0.38, pal[1], tone(pal[2], 0.15)], [0.2, pal[2], tone(pal[2], 0.35)]];
        for (const [k, a, b] of layers) {
          c.save(); c.translate(P.L[0] * R * 0.06 * (1 - k), P.L[1] * R * 0.06 * (1 - k)); star(R * k, 12, 0.72, r());
          const gr = c.createRadialGradient(P.L[0] * R * k * 0.4, P.L[1] * R * k * 0.4, 0, 0, 0, R * k); gr.addColorStop(0, b); gr.addColorStop(1, a);
          c.fillStyle = gr; c.fill(); c.strokeStyle = 'rgba(10,30,20,.45)'; c.lineWidth = 0.02; c.stroke(); c.restore();
        }
        if (!P.tiny) for (let i = 0; i < 24; i++) { const a = r() * TAU, d = R * (0.2 + r() * 0.7); c.beginPath(); c.moveTo(Math.cos(a) * d, Math.sin(a) * d); c.lineTo(Math.cos(a) * (d + 0.08), Math.sin(a) * (d + 0.08)); c.strokeStyle = (Math.cos(a) * P.L[0] + Math.sin(a) * P.L[1]) > 0 ? 'rgba(170,220,190,.35)' : 'rgba(5,25,15,.35)'; c.lineWidth = 0.015; c.stroke(); }
        circ(c, P.L[0] * 0.04, P.L[1] * 0.04, 0.05); c.fillStyle = '#5a3b22'; c.fill();
      }
    },
    rock(c, P) {
      const r = P.r, v = P.v, R = 0.34 + (v % 3) * 0.03;
      const pts = blobPts(0, 0.02, R, 10 + (v % 3), r, 0.42, 1.12, 0.9);
      polyPath(c, pts, false); stone(c, P, 0, 0, R, ['#8a8478', '#7f7a70', '#958e80'][v % 3], { chips: 4, cracks: 2, moss: v % 2 === 0, hi: 0.25, lo: -0.45 });
      // top facet: a lighter plane shifted toward the light
      const top = pts.map(([x, y]) => [x * 0.55 + P.L[0] * R * 0.18, y * 0.55 + P.L[1] * R * 0.18]);
      polyPath(c, top, false); c.fillStyle = 'rgba(255,248,230,.16)'; c.fill(); c.strokeStyle = 'rgba(40,34,26,.35)'; c.lineWidth = 0.016; c.stroke();
      // facet edges from top plane to the outline
      if (!P.tiny) { c.strokeStyle = 'rgba(40,34,26,.3)'; c.lineWidth = 0.014; for (let i = 0; i < pts.length; i += 2) { c.beginPath(); c.moveTo(top[i][0], top[i][1]); c.lineTo(pts[i][0], pts[i][1]); c.stroke(); } }
      polyPath(c, pts, false); ink(c, 0.045);
      if (v % 3 === 1) { const p2 = blobPts(0.3, 0.26, 0.11, 7, r, 0.4); polyPath(c, p2, false); stone(c, P, 0.3, 0.26, 0.11, '#7f7a70', { chips: 0, hi: 0.3, lo: -0.45 }); polyPath(c, p2, false); ink(c, 0.03); }
    },
    bush(c, P) {
      const r = P.r, v = P.v, pal = [['#2f5a27', '#457a33', '#68a04a'], ['#355f2c', '#4e8a3a', '#78b055'], ['#2c5530', '#3f7442', '#5f9c5a']][v % 3];
      const n = 3 + (v % 2), parts = [];
      for (let i = 0; i < n; i++) { const a = (i / n) * TAU + r(), d = 0.15; parts.push([Math.cos(a) * d, Math.sin(a) * d, 0.27 + r() * 0.06]); }
      parts.sort((a, b) => (b[0] * P.L[0] + b[1] * P.L[1]) - (a[0] * P.L[0] + a[1] * P.L[1])); // shadow-side lumps first
      for (const [x, y, s] of parts) foliage(c, P, x, y, s, pal, { lumps: 9, n1: 5, n2: 4, n3: 3, outline: 'rgba(15,35,15,.8)' });
      if (v % 3 === 2 && !P.tiny) for (let i = 0; i < 6; i++) { circ(c, (r() - 0.5) * 0.45, (r() - 0.5) * 0.45, 0.022); c.fillStyle = v % 2 ? '#c8423a' : '#f0e6c8'; c.fill(); }
    },
    tent(c, P) {
      // ridge runs north–south; entrance at the south end; guy ropes to pegs
      const r = P.r, base = '#cdb88c', [lx] = P.L;
      c.lineCap = 'round';
      if (!P.tiny) for (const [ax, ay, px, py] of [[-0.78, -0.72, -0.96, -0.94], [0.78, -0.72, 0.96, -0.94], [-0.78, 0.6, -0.96, 0.9], [0.78, 0.6, 0.96, 0.9], [-0.8, -0.05, -0.98, -0.05], [0.8, -0.05, 0.98, -0.05]]) {
        c.beginPath(); c.moveTo(ax, ay); c.lineTo(px, py); c.strokeStyle = 'rgba(60,45,25,.85)'; c.lineWidth = 0.015; c.stroke();
        circ(c, px, py, 0.025); c.fillStyle = '#4a3320'; c.fill();
      }
      const left = () => { c.beginPath(); c.moveTo(0, -0.84); c.lineTo(-0.8, -0.74); c.lineTo(-0.8, 0.66); c.lineTo(0, 0.76); c.closePath(); };
      const right = () => { c.beginPath(); c.moveTo(0, -0.84); c.lineTo(0.8, -0.74); c.lineTo(0.8, 0.66); c.lineTo(0, 0.76); c.closePath(); };
      const litL = lx < 0;
      for (const [fn, lit, sgn] of [[left, litL, -1], [right, !litL, 1]]) {
        fn(); const gr = c.createLinearGradient(0, 0, sgn * 0.8, 0);
        gr.addColorStop(0, lit ? tone(base, 0.22) : tone(base, -0.18)); gr.addColorStop(1, lit ? tone(base, 0.02) : tone(base, -0.38)); c.fillStyle = gr; c.fill();
        c.save(); fn(); c.clip();
        if (!P.tiny) for (let i = 0; i < 4; i++) { // cloth folds: the canvas sags between the pole and the pegs
          const y = -0.62 + i * 0.4 + (r() - 0.5) * 0.08, dy = 0.1 + r() * 0.08;
          const fold = (o) => { c.beginPath(); c.moveTo(sgn * 0.04, y + o); c.bezierCurveTo(sgn * 0.3, y + o + 0.02, sgn * 0.55, y + o + dy * 0.6, sgn * 0.82, y + o + dy); };
          fold(0); c.strokeStyle = lit ? 'rgba(95,72,40,.2)' : 'rgba(35,24,12,.28)'; c.lineWidth = 0.07; c.stroke();
          fold(0.045); c.strokeStyle = lit ? 'rgba(255,248,225,.3)' : 'rgba(255,240,210,.1)'; c.lineWidth = 0.03; c.stroke();
        }
        // darker hem along the eave
        c.strokeStyle = 'rgba(70,50,25,.35)'; c.lineWidth = 0.05; c.beginPath(); c.moveTo(sgn * 0.8, -0.74); c.lineTo(sgn * 0.8, 0.66); c.stroke();
        if (P.fine) { c.strokeStyle = 'rgba(80,60,35,.35)'; c.lineWidth = 0.01; c.setLineDash([0.025, 0.02]); c.beginPath(); c.moveTo(sgn * 0.4, -0.79); c.lineTo(sgn * 0.4, 0.71); c.stroke(); c.setLineDash([]); }
        c.restore(); fn(); ink(c, 0.04);
      }
      // entrance flap at the south end
      c.beginPath(); c.moveTo(0, 0.42); c.lineTo(-0.22, 0.73); c.lineTo(0.22, 0.73); c.closePath(); c.fillStyle = '#2a1e12'; c.fill(); ink(c, 0.025);
      c.beginPath(); c.moveTo(0, 0.42); c.lineTo(0.22, 0.73); c.lineTo(0.3, 0.7); c.closePath(); c.fillStyle = tone(base, -0.1); c.fill(); ink(c, 0.02, 0.7);
      // ridge pole
      c.beginPath(); c.moveTo(0, -0.86); c.lineTo(0, 0.78); c.strokeStyle = '#3a2614'; c.lineWidth = 0.05; c.stroke(); c.strokeStyle = '#8a6036'; c.lineWidth = 0.022; c.stroke();
      for (const y of [-0.88, 0.8]) { circ(c, 0, y, 0.045); c.fillStyle = '#5a3b1e'; c.fill(); ink(c, 0.02); }
    },
    cart(c, P) {
      // wheels (seen edge-on from above), cargo bed, shafts to the east
      for (const y of [-0.43, 0.43]) {
        rr(c, -0.3, y - 0.07, 0.6, 0.14, 0.05); c.fillStyle = litGrad(c, P, 0, y, 0.3, '#5c3a1c', 0.25, -0.35); c.fill(); ink(c, 0.035);
        c.strokeStyle = 'rgba(30,28,26,.9)'; c.lineWidth = 0.025; c.beginPath(); c.moveTo(-0.28, y); c.lineTo(0.28, y); c.stroke();
        circ(c, 0, y, 0.05); c.fillStyle = '#3d3a37'; c.fill(); ink(c, 0.015);
      }
      const bed = () => rr(c, -0.62, -0.36, 1.18, 0.72, 0.04);
      thick(c, P, 0.05, bed, '#2e1b0a');
      bed(); c.save(); c.clip(); planks(c, P, -0.62, -0.36, 1.18, 0.72, 4, true, '#946233', { ends: false }); sheen(c, P, 0, 0, 0.6, 0.18, 0.22); c.restore();
      // side rails
      for (const [x, y, w, h] of [[-0.62, -0.36, 1.18, 0.08], [-0.62, 0.28, 1.18, 0.08], [-0.62, -0.36, 0.08, 0.72], [0.48, -0.36, 0.08, 0.72]]) { c.fillStyle = 'rgba(60,34,12,.75)'; c.fillRect(x, y, w, h); }
      bevel(c, P, -0.61, -0.35, 1.16, 0.7, 0.025, 0.35, 0.4); bed(); ink(c, 0.04);
      // shafts + crossbar
      c.lineCap = 'round';
      for (const y of [-0.22, 0.22]) { c.beginPath(); c.moveTo(0.52, y); c.lineTo(0.98, y * 0.75); c.strokeStyle = '#2a1708'; c.lineWidth = 0.07; c.stroke(); c.strokeStyle = '#8a5a2c'; c.lineWidth = 0.04; c.stroke(); }
      c.beginPath(); c.moveTo(0.82, -0.2); c.lineTo(0.82, 0.2); c.strokeStyle = '#2a1708'; c.lineWidth = 0.055; c.stroke(); c.strokeStyle = '#7a4d24'; c.lineWidth = 0.03; c.stroke();
      // cargo: two sacks and a small crate
      if (!P.tiny) {
        for (const [x, y, a] of [[-0.32, -0.08, 0.3], [-0.08, 0.1, -0.4]]) {
          c.save(); c.translate(x, y); c.rotate(a); const pts = blobPts(0, 0, 0.16, 8, P.r, 0.18, 1.25, 0.9); polyPath(c, pts, true);
          c.fillStyle = domeGrad(c, P, 0, 0, 0.18, '#b8a077', 0.3, -0.4); c.fill(); ink(c, 0.022, 0.8);
          c.beginPath(); c.moveTo(0.14, -0.04); c.lineTo(0.2, 0.0); c.lineTo(0.14, 0.04); c.strokeStyle = '#6a5434'; c.lineWidth = 0.02; c.stroke(); c.restore();
        }
        rr(c, 0.14, -0.22, 0.26, 0.26, 0.02); c.fillStyle = litGrad(c, P, 0.27, -0.09, 0.15, '#a77a45', 0.25, -0.3); c.fill(); ink(c, 0.022);
        c.strokeStyle = 'rgba(40,20,6,.6)'; c.lineWidth = 0.015; c.beginPath(); c.moveTo(0.15, -0.21); c.lineTo(0.39, 0.03); c.stroke();
      }
    },
    well(c, P) {
      // stone ring of blocks, dark water, wooden crossbeam with a bucket
      const R = 0.44, Ri = 0.27, r = P.r;
      circ(c, 0, 0, R); c.fillStyle = '#4d463d'; c.fill();
      const n = 9;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * TAU + 0.03, a1 = ((i + 1) / n) * TAU - 0.03;
        c.beginPath(); c.arc(0, 0, R - 0.01, a0, a1); c.arc(0, 0, Ri + 0.01, a1, a0, true); c.closePath();
        const am = (a0 + a1) / 2, cx = Math.cos(am) * (R + Ri) / 2, cy = Math.sin(am) * (R + Ri) / 2;
        stone(c, P, cx, cy, 0.12, ['#9a9283', '#8c8476', '#a39b8b'][(r() * 3) | 0], { chips: 1, hi: 0.3, lo: -0.35 });
        c.beginPath(); c.arc(0, 0, R - 0.01, a0, a1); c.arc(0, 0, Ri + 0.01, a1, a0, true); c.closePath(); ink(c, 0.018, 0.65);
      }
      circ(c, 0, 0, R); ink(c, 0.045);
      circ(c, 0, 0, Ri); const wg = c.createRadialGradient(-0.05, -0.05, 0.02, 0, 0, Ri);
      wg.addColorStop(0, '#2d4a5e'); wg.addColorStop(0.7, '#17283a'); wg.addColorStop(1, '#070d14'); c.fillStyle = wg; c.fill(); ink(c, 0.035);
      if (!P.tiny) { c.beginPath(); c.ellipse(P.L[0] * 0.1, P.L[1] * 0.1, 0.07, 0.025, -0.6, 0, TAU); c.fillStyle = 'rgba(200,225,240,.35)'; c.fill(); }
      // crossbeam on two posts
      c.lineCap = 'round';
      for (const x of [-0.46, 0.46]) { rr(c, x - 0.06, -0.06, 0.12, 0.12, 0.02); c.fillStyle = litGrad(c, P, x, 0, 0.08, '#6b4422', 0.3, -0.35); c.fill(); ink(c, 0.025); }
      c.beginPath(); c.moveTo(-0.46, 0); c.lineTo(0.46, 0); c.strokeStyle = '#24150a'; c.lineWidth = 0.09; c.stroke(); c.strokeStyle = '#8a5a2c'; c.lineWidth = 0.055; c.stroke();
      c.save(); c.translate(P.L[0] * 0.012, P.L[1] * 0.012); c.beginPath(); c.moveTo(-0.44, 0); c.lineTo(0.44, 0); c.strokeStyle = 'rgba(255,225,170,.35)'; c.lineWidth = 0.015; c.stroke(); c.restore();
      circ(c, 0.12, 0.12, 0.075); c.fillStyle = domeGrad(c, P, 0.12, 0.12, 0.075, '#7a5230', 0.3, -0.35); c.fill(); ink(c, 0.022); // bucket
      circ(c, 0.12, 0.12, 0.05); c.fillStyle = '#1d3346'; c.fill();
      c.beginPath(); c.moveTo(0.12, 0.0); c.lineTo(0.12, 0.05); c.strokeStyle = '#c9b48a'; c.lineWidth = 0.014; c.stroke(); // rope
    },
  };

  /* ------------------------------------------------------------------ per-kind shadow / padding */
  // drop: [dx, dy, blur, alpha] in cells (SE); flat dressing gets none
  const DROP = {
    table: [0.07, 0.09, 0.07, 0.36], chair: [0.05, 0.07, 0.05, 0.34], bed: [0.06, 0.08, 0.06, 0.34], bookshelf: [0.1, 0.13, 0.08, 0.4],
    barrel: [0.07, 0.09, 0.06, 0.38], crate: [0.07, 0.09, 0.06, 0.38], torch: [0.04, 0.05, 0.04, 0.32], brazier: [0.06, 0.08, 0.06, 0.34],
    statue: [0.13, 0.17, 0.08, 0.4], altar: [0.08, 0.1, 0.07, 0.38], tree: [0.14, 0.2, 0.12, 0.36], rock: [0.07, 0.09, 0.06, 0.36],
    bush: [0.07, 0.09, 0.06, 0.32], tent: [0.1, 0.13, 0.08, 0.34], cart: [0.07, 0.09, 0.06, 0.34], well: [0.07, 0.09, 0.06, 0.36],
  };
  const PAD = (kind) => (kind === 'tree' ? 0.5 : 0.28);

  /* ------------------------------------------------------------------ sprite cache */
  const CACHE_MAX = 300, cache = new Map();
  let grainCanvas = null;
  function grain() {
    if (grainCanvas) return grainCanvas;
    const n = 128, cv = mk(n, n), x = cv.getContext('2d'), id = x.createImageData(n, n), r = rngOf(911);
    for (let i = 0; i < n * n; i++) { const v = r(), o = i * 4; if (v < 0.5) { const d = v < 0.25; id.data[o] = id.data[o + 1] = id.data[o + 2] = d ? 0 : 255; id.data[o + 3] = Math.round((d ? 26 : 18) * r() + 4); } }
    x.putImageData(id, 0, 0); return (grainCanvas = cv);
  }
  // Light direction + palette come from the painted renderer's theme (DM.PAINTED_THEME). Optional
  // PAINTED_THEME.lightDir = compass degrees the light comes FROM (0 N, 90 E, 315 NW – the default the map is painted with).
  const theme = () => DM.PAINTED_THEME || {};
  function worldLight() {
    const d = theme().lightDir, deg = typeof d === 'number' ? d : 315, a = deg * Math.PI / 180;
    return [Math.sin(a), -Math.cos(a), deg];
  }
  let lightKey = null;
  const lightVec = (rot) => { const a = -rot * Math.PI / 2, [x, y] = worldLight(); return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
  const variantOf = (it) => (VARIED[it.kind] ? (((it.s | 0) % 6) + 6) % 6 : 0);

  function build(kind, rot, v, cp, shade) {
    const f = D.footprint(kind, rot), pad = PAD(kind);
    const W = Math.ceil((f.w + pad * 2) * cp), H = Math.ceil((f.h + pad * 2) * cp);
    const P = { L: lightVec(rot), r: rngOf(strHash(kind) + v * 7919), v, cp, fine: cp >= 30, tiny: cp < 22 };
    const B = mk(W, H), b = B.getContext('2d');
    const local = (fn) => { b.save(); b.translate((pad + f.w / 2) * cp, (pad + f.h / 2) * cp); b.rotate(rot * Math.PI / 2); b.scale(cp, cp); b.lineJoin = 'round'; b.lineCap = 'round'; fn(); b.restore(); };
    local(() => PAINT[kind](b, P));
    // fine grain (pixel scale) – painterly tooth, lighter at small sizes
    b.save(); b.globalCompositeOperation = 'source-atop'; b.globalAlpha = cp < 26 ? 0.45 : 0.9; b.fillStyle = b.createPattern(grain(), 'repeat'); b.fillRect(0, 0, W, H); b.restore();
    // world-space light: warm NW wash -> darker SE across the footprint
    b.save(); b.globalCompositeOperation = 'source-atop';
    const x0 = pad * cp, y0 = pad * cp, x1 = (pad + f.w) * cp, y1 = (pad + f.h) * cp, m = Math.max(x1 - x0, y1 - y0);
    const [wx, wy] = worldLight(), mx = (x0 + x1) / 2, my = (y0 + y1) / 2, gr = b.createLinearGradient(mx + wx * m * 0.7, my + wy * m * 0.7, mx - wx * m * 0.7, my - wy * m * 0.7);
    gr.addColorStop(0, 'rgba(255,236,200,.10)'); gr.addColorStop(0.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(10,5,0,.16)');
    b.fillStyle = gr; b.fillRect(0, 0, W, H); b.restore();
    // rim light on NW silhouette edges, a touch of occlusion on the SE edges
    if (kind !== 'rug') {
      const d = Math.max(1, Math.round(cp * 0.03)), R = mk(W, H), rx = R.getContext('2d');
      const rim = (dx, dy, col) => {
        rx.globalCompositeOperation = 'source-over'; rx.clearRect(0, 0, W, H); rx.drawImage(B, 0, 0);
        rx.globalCompositeOperation = 'destination-out'; rx.drawImage(B, dx, dy);
        rx.globalCompositeOperation = 'source-in'; rx.fillStyle = col; rx.fillRect(0, 0, W, H);
        b.save(); b.globalCompositeOperation = 'source-atop'; b.drawImage(R, 0, 0); b.restore();
      };
      const dx = Math.round(-wx * Math.SQRT2 * d), dy = Math.round(-wy * Math.SQRT2 * d); rim(dx, dy, 'rgba(255,236,196,.42)'); rim(-dx, -dy, 'rgba(12,7,3,.32)');
    }
    // light level of the spot it stands in (never darkens light sources)
    if (shade < 0.999) { b.save(); b.globalCompositeOperation = 'source-atop'; b.fillStyle = `rgba(14,9,5,${(1 - shade).toFixed(3)})`; b.fillRect(0, 0, W, H); b.restore(); }
    const S = mk(W, H), s = S.getContext('2d'), sh = DROP[kind];
    if (sh) {
      const off = 100000;
      s.save(); s.shadowColor = `rgba(0,0,0,${sh[3]})`; s.shadowBlur = Math.max(1, sh[2] * cp); s.shadowOffsetX = off - wx * Math.SQRT2 * sh[0] * cp; s.shadowOffsetY = -wy * Math.SQRT2 * sh[1] * cp; s.drawImage(B, -off, 0);
      s.shadowColor = 'rgba(0,0,0,.34)'; s.shadowBlur = Math.max(1, 0.035 * cp); s.shadowOffsetX = off - wx * Math.SQRT2 * 0.025 * cp; s.shadowOffsetY = -wy * Math.SQRT2 * 0.03 * cp; s.drawImage(B, -off, 0); s.restore();
    }
    s.drawImage(B, 0, 0);
    if (PAINT[kind + '_fx']) { s.save(); s.translate((pad + f.w / 2) * cp, (pad + f.h / 2) * cp); s.rotate(rot * Math.PI / 2); s.scale(cp, cp); PAINT[kind + '_fx'](s, P); s.restore(); }
    return { c: S, pad, W, H };
  }
  function sprite(it, cp, shade) {
    const lk = worldLight()[2]; if (lk !== lightKey) { if (lightKey !== null) { for (const e of cache.values()) e.c.width = e.c.height = 0; cache.clear(); } lightKey = lk; }
    const v = variantOf(it), cpk = Math.round(cp * 4) / 4, sk = LIGHTS[it.kind] ? 1 : Math.round(shade * 12) / 12;
    const key = it.kind + '|' + (it.rot & 3) + '|' + v + '|' + cpk + '|' + sk;
    let e = cache.get(key);
    if (e) { cache.delete(key); cache.set(key, e); return e; }
    e = build(it.kind, it.rot & 3, v, cpk, sk); cache.set(key, e);
    while (cache.size > CACHE_MAX) { const k = cache.keys().next().value, old = cache.get(k); cache.delete(k); old.c.width = old.c.height = 0; }
    return e;
  }

  /* ------------------------------------------------------------------ lighting helpers */
  // world point (cells) of a local offset inside an item's footprint
  function toWorld(it, lx, ly) {
    const f = D.footprint(it.kind, it.rot), a = (it.rot & 3) * Math.PI / 2;
    return [it.x + f.w / 2 + lx * Math.cos(a) - ly * Math.sin(a), it.y + f.h / 2 + lx * Math.sin(a) + ly * Math.cos(a)];
  }
  const FLAME_AT = { torch: [0, -0.08], brazier: [0, 0] };
  // warm pool around a torch / brazier; with a light map, the pool stays on open floor (walls and rock block it)
  function glow(c, cp, it, strength, L) {
    const [wx, wy] = toWorld(it, ...FLAME_AT[it.kind]), x = wx * cp, y = wy * cp, Rc = it.kind === 'brazier' ? 2.8 : 2.4, R = Rc * cp, a = strength;
    const gr = c.createRadialGradient(x, y, 0, x, y, R);
    gr.addColorStop(0, `rgba(255,186,96,${0.34 * a})`); gr.addColorStop(0.35, `rgba(255,150,60,${0.16 * a})`); gr.addColorStop(1, 'rgba(255,120,40,0)');
    c.save(); c.globalCompositeOperation = 'source-over';
    if (L && L.open && L.under) {
      c.beginPath();
      for (let yy = Math.max(0, Math.floor(wy - Rc)); yy <= Math.min(L.h - 1, Math.floor(wy + Rc)); yy++) for (let xx = Math.max(0, Math.floor(wx - Rc)); xx <= Math.min(L.w - 1, Math.floor(wx + Rc)); xx++) if (L.open[yy * L.w + xx]) c.rect(xx * cp, yy * cp, cp, cp);
      c.rect(x - cp * 0.3, y - cp * 0.3, cp * 0.6, cp * 0.6); // the flame's own halo (a wall torch sits at the wall edge)
      c.clip();
    }
    c.fillStyle = gr; c.fillRect(x - R, y - R, R * 2, R * 2); c.restore();
  }
  // Light level per cell from the painted map canvas (one small readback per map). Returns null when unavailable.
  function lightSampler(map, src) {
    try {
      if (!map || !src || !src.width || !src.height || typeof document === 'undefined') return null;
      const n = 4, w = map.w * n, h = map.h * n, cv = mk(w, h), x = cv.getContext('2d');
      x.imageSmoothingEnabled = true; if ('imageSmoothingQuality' in x) x.imageSmoothingQuality = 'high';
      x.drawImage(src, 0, 0, w, h);
      const px = x.getImageData(0, 0, w, h).data, lum = new Float32Array(map.w * map.h);
      for (let cy = 0; cy < map.h; cy++) for (let cx = 0; cx < map.w; cx++) {
        let s = 0;
        for (let yy = 1; yy < n - 1; yy++) for (let xx = 1; xx < n - 1; xx++) { const o = ((cy * n + yy) * w + cx * n + xx) * 4; s += 0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2]; }
        lum[cy * map.w + cx] = s / ((n - 2) * (n - 2) * 255);
      }
      const T = DM.T, vals = [], open = new Uint8Array(map.w * map.h);
      for (let yy = 0; yy < map.h; yy++) for (let xx = 0; xx < map.w; xx++) { const t = DM.tileAt(map, xx, yy); if (t !== T.ROCK && t !== T.WATER && t !== T.TREE && t !== -1) { vals.push(lum[yy * map.w + xx]); open[yy * map.w + xx] = 1; } }
      if (!vals.length) return null;
      vals.sort((a, b) => a - b);
      const ref = Math.max(0.05, vals[Math.floor(vals.length * 0.9)]), pal = theme()[map.type] || {}, under = pal.light ? pal.light === 'warm' : (map.type === 'dungeon' || map.type === 'cave'), glowK = pal.lightAlpha ? pal.lightAlpha / 0.34 : 1;
      return { under, glowK, ref, lum, open, w: map.w, h: map.h };
    } catch (e) { return null; }
  }
  function shadeOf(L, it, lightsAt) {
    if (!L) return 1;
    const f = D.footprint(it.kind, it.rot); let s = 0, n = 0;
    for (let y = it.y; y < it.y + f.h; y++) for (let x = it.x; x < it.x + f.w; x++) if (x >= 0 && y >= 0 && x < L.w && y < L.h) { s += L.lum[y * L.w + x]; n++; }
    if (!n) return 1;
    let k = Math.pow((s / n) / L.ref, 0.85);
    k = Math.max(L.under ? 0.46 : 0.74, Math.min(1, k));
    const cx = it.x + f.w / 2, cy = it.y + f.h / 2;
    for (const [lx, ly] of lightsAt) { const d = Math.hypot(lx - cx, ly - cy); if (d < 3) k = Math.max(k, 1 - 0.3 * (d / 3)); }
    return k;
  }

  /* ------------------------------------------------------------------ public drawing API (same signatures as before) */
  function blit(c, cp, it, shade) {
    const e = sprite(it, cp, shade), cpk = Math.round(cp * 4) / 4, k = cp / cpk;
    let x = (it.x - e.pad) * cp, y = (it.y - e.pad) * cp, W = e.W * k, H = e.H * k;
    if (it.sc > 0 && it.sc !== 1 || it.dx || it.dy) { // generated trees (js/trees.js): seeded size + offset variation, scaled about the cell centre
      const sc = it.sc > 0 ? it.sc : 1, f = D.footprint(it.kind, it.rot);
      const cx = (it.x + f.w / 2 + (it.dx || 0)) * cp, cy = (it.y + f.h / 2 + (it.dy || 0)) * cp;
      W *= sc; H *= sc; x = cx - (e.pad + f.w / 2) * cp * sc; y = cy - (e.pad + f.h / 2) * cp * sc;
      // (sprite centre = pad + footprint/2 from its top-left)
      c.drawImage(e.c, x, y, W, H); return;
    }
    if (Math.abs(k - 1) < 1e-6) c.drawImage(e.c, Math.round(x), Math.round(y));
    else c.drawImage(e.c, x, y, W, H);
  }
  function drawItem(c, cp, it, opts) {
    if (!KINDS[it.kind]) return;
    const o = opts || {};
    if (LIGHTS[it.kind] && o.glow !== false) glow(c, cp, it, o.light ? (o.light.under ? o.light.glowK : 0.55) : 1, o.light);
    blit(c, cp, it, o.shade == null ? 1 : o.shade);
  }
  // rugs first, then warm glows, then objects top-to-bottom so lower props overlap ones behind them
  function draw(c, cp, items, opts) {
    const o = opts || {}, L = o.light || null;
    const list = items.filter((it) => KINDS[it.kind]).sort((a, b) => (D.layerOf(a.kind) === 'floor' ? 0 : 1) - (D.layerOf(b.kind) === 'floor' ? 0 : 1) || a.y - b.y || a.x - b.x);
    const lights = list.filter((it) => LIGHTS[it.kind]).map((it) => toWorld(it, ...FLAME_AT[it.kind]));
    let i = 0;
    for (; i < list.length && D.layerOf(list[i].kind) === 'floor'; i++) blit(c, cp, list[i], shadeOf(L, list[i], lights));
    for (const it of list) if (LIGHTS[it.kind]) glow(c, cp, it, L ? (L.under ? L.glowK : 0.55) : 1, L);
    for (; i < list.length; i++) blit(c, cp, list[i], shadeOf(L, list[i], lights));
  }
  const ICON_ZOOM = { torch: [1.7, 0.22], bones: [1.3, 0], rubble: [1.3, 0], chair: [1.25, 0.04], barrel: [1.12, 0], crate: [1.12, 0], brazier: [1.05, 0], bush: [1.15, 0], rock: [1.15, 0], statue: [1.05, 0] };
  function drawIcon(c, kind, px, rot) {
    if (!KINDS[kind]) return;
    const f = D.footprint(kind, rot || 0), z = ICON_ZOOM[kind] || [1, 0], cp = (px / (Math.max(f.w, f.h) + (kind === 'tree' ? 0.75 : 0.35))) * z[0];
    // small props are zoomed so the palette thumbnail is legible; z[1] re-centres art that sits off-centre (wall torch), in local "south" cells
    const a = ((rot || 0) & 3) * Math.PI / 2, ox = -Math.sin(a) * z[1], oy = Math.cos(a) * z[1];
    c.save(); c.translate((px - f.w * cp) / 2 + ox * cp, (px - f.h * cp) / 2 + oy * cp);
    drawItem(c, cp, { kind, x: 0, y: 0, rot: rot || 0, s: 42 }, { glow: false });
    c.restore();
  }

  Object.assign(D, { draw, drawItem, drawIcon });
  DM.DecorArt = { VERSION: 2, lightSampler, clearCache: () => { for (const e of cache.values()) e.c.width = e.c.height = 0; cache.clear(); }, _cache: cache, _paint: PAINT };
})(window);
