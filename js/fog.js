/* MapForge – fog of war (DM paints, player view shows it opaque) */
(function (g) {
  'use strict';
  const DM = g.DM;
  const K = 8; // fog canvas pixels per cell
  DM.Fog = {
    create(map) { return { on: false, w: map.w, h: map.h, cells: new Uint8Array(map.w * map.h) }; },
    paint(f, cx, cy, radius, reveal) {
      let n = 0;
      const r2 = radius * radius;
      for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
        if (x < 0 || y < 0 || x >= f.w || y >= f.h) continue;
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= r2 + 0.01) { const v = reveal ? 1 : 0; if (f.cells[y * f.w + x] !== v) { f.cells[y * f.w + x] = v; n++; } }
      }
      return n;
    },
    fill(f, v) { f.cells.fill(v ? 1 : 0); },
    count(f) { let n = 0; for (let i = 0; i < f.cells.length; i++) n += f.cells[i]; return n; },
    draw(canvas, f) {
      canvas.width = f.w * K; canvas.height = f.h * K;
      const c = canvas.getContext('2d');
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = '#06080b'; c.fillRect(0, 0, canvas.width, canvas.height);
      c.globalCompositeOperation = 'destination-out';
      const r = K * 1.05;
      for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
        if (!f.cells[y * f.w + x]) continue;
        const px = (x + 0.5) * K, py = (y + 0.5) * K;
        const gr = c.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.62, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = gr; c.fillRect(px - r, py - r, r * 2, r * 2);
      }
      c.globalCompositeOperation = 'source-over';
    },
    encode(f) {
      let out = '', run = 0, cur = 0;
      for (let i = 0; i < f.cells.length; i++) {
        if (f.cells[i] === cur) run++; else { out += run + ','; run = 1; cur = f.cells[i]; }
      }
      return out + run;
    },
    decode(f, s) {
      f.cells.fill(0);
      if (!s) return;
      let i = 0, cur = 0;
      for (const part of String(s).split(',')) {
        const n = parseInt(part, 10) || 0;
        if (cur) f.cells.fill(1, i, Math.min(f.cells.length, i + n));
        i += n; cur ^= 1;
      }
    },
  };
})(window);
