/* MapForge – fog of war (DM paints, player view shows it opaque; PC auto-reveal uses 2D grid line-of-sight) */
(function (g) {
  'use strict';
  const DM = g.DM;
  const K = 8; // fog canvas pixels per cell
  function blocksSight(map, x, y, inBld) {
    if (!map || x < 0 || y < 0 || x >= map.w || y >= map.h) return true;
    const T = DM.T, t = map.tiles[y * map.w + x];
    if (t === T.ROCK) return true;
    if (t === T.TREE) return !(DM.Trees && DM.Trees.active && DM.Trees.isCut(x, y));
    if (inBld) return t !== T.WBLD;
    return t === T.WBLD;
  }
  function rayVisible(map, ox, oy, tx, ty, ex, ey, inBld) {
    let cx = Math.floor(ox), cy = Math.floor(oy);
    if (cx === tx && cy === ty) return true;
    const dx = ex - ox, dy = ey - oy;
    const sx = dx > 0 ? 1 : dx < 0 ? -1 : 0, sy = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const tdx = sx ? Math.abs(1 / dx) : Infinity, tdy = sy ? Math.abs(1 / dy) : Infinity;
    let tmx = sx > 0 ? (cx + 1 - ox) / dx : sx < 0 ? (ox - cx) / -dx : Infinity;
    let tmy = sy > 0 ? (cy + 1 - oy) / dy : sy < 0 ? (oy - cy) / -dy : Infinity;
    const maxSteps = Math.abs(tx - cx) + Math.abs(ty - cy) + 2;
    for (let step = 0; step < maxSteps; step++) {
      if (Math.abs(tmx - tmy) < 1e-9) {
        const bx = blocksSight(map, cx + sx, cy, inBld), by = blocksSight(map, cx, cy + sy, inBld);
        if (bx && by) return cx + sx === tx && cy + sy === ty && blocksSight(map, tx, ty, inBld);
        cx += sx; cy += sy; tmx += tdx; tmy += tdy;
      } else if (tmx < tmy) {
        cx += sx; tmx += tdx;
      } else {
        cy += sy; tmy += tdy;
      }
      if (cx === tx && cy === ty) return true;
      if (blocksSight(map, cx, cy, inBld)) return false;
    }
    return false;
  }
  DM.Fog = {
    create(map) { return { on: false, w: map.w, h: map.h, cells: new Uint8Array(map.w * map.h) }; },
    blocksSight,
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
    paintLOS(f, map, ox, oy, radius) {
      if (!map) return this.paint(f, ox, oy, radius, true);
      let n = 0;
      const sx = Math.floor(ox), sy = Math.floor(oy);
      const inBld = sx >= 0 && sy >= 0 && sx < map.w && sy < map.h && map.tiles[sy * map.w + sx] === DM.T.WBLD;
      const r2 = radius * radius;
      const y0 = Math.max(0, Math.floor(oy - radius)), y1 = Math.min(f.h - 1, Math.ceil(oy + radius));
      const x0 = Math.max(0, Math.floor(ox - radius)), x1 = Math.min(f.w - 1, Math.ceil(ox + radius));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - ox, dy = y + 0.5 - oy;
        if (dx * dx + dy * dy > r2 + 0.01) continue;
        let vis = rayVisible(map, ox, oy, x, y, x + 0.5, y + 0.5, inBld);
        if (!vis && blocksSight(map, x, y, inBld)) {
          const fx = x + (ox < x ? 0.02 : ox > x + 1 ? 0.98 : 0.5);
          const fy = y + (oy < y ? 0.02 : oy > y + 1 ? 0.98 : 0.5);
          vis = rayVisible(map, ox, oy, x, y, fx, fy, inBld);
        }
        if (vis && f.cells[y * f.w + x] !== 1) { f.cells[y * f.w + x] = 1; n++; }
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
