/* MapForge – token quick-start UI (extension module): "Demo party" button (4 PCs + a few monsters on walkable cells)
   and "Clear tokens". Token art/drawing lives in tokens.js; dragging/snapping/walkable rules live in app.js.
   Restyle/rebalance the demo here: everything tweakable is in DEMO below. */
(function (g) {
  'use strict';
  const DM = g.DM;
  const DEMO = {
    party: [
      { name: 'Thorin', cls: 'Dwarf Fighter', color: '#2f6fd0', icon: 'shield' },
      { name: 'Elara', cls: 'Elf Wizard', color: '#7b4bc4', icon: 'bolt' },
      { name: 'Pip', cls: 'Halfling Rogue', color: '#e0b023', icon: '' },
      { name: 'Mira', cls: 'Human Cleric', color: '#3e9b4f', icon: 'star' },
    ],
    monsters: ['Goblin', 'Goblin', 'Skeleton', 'Ogre'], // names looked up in DM.MONSTERS (Ogre = 2x2)
    minDistFromParty: 9, // squares
    partyLabel: 'Demo party', clearLabel: 'Clear tokens',
  };
  let U = null, clearArmed = 0;

  const isWalk = (m, x, y, f) => { for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) if (!DM.walkable(m, x + i, y + j)) return false; return true; };
  const foot = (t) => Math.max(1, Math.ceil(DM.sizeCells(t.size)));
  const hits = (x, y, f, o) => { const of = foot(o); return x < o.x + of && x + f > o.x && y < o.y + of && y + f > o.y; };

  function startCell(m) {
    const up = m.objs.find((o) => o.t === 'stairs' && o.kind === 'up');
    if (up && DM.walkable(m, up.x, up.y)) return { x: up.x, y: up.y };
    let best = null, bd = 1e9; const cx = m.w / 2, cy = m.h / 2;
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d < bd && DM.walkable(m, x, y)) { bd = d; best = { x, y }; }
    }
    return best;
  }
  // free walkable spots (top-left cells) for a token, nearest-first around `c`
  function spotsNear(m, tokens, f, c, gap) {
    const out = [];
    for (let y = 0; y <= m.h - f; y++) for (let x = 0; x <= m.w - f; x++) {
      if (isWalk(m, x, y, f) && !tokens.some((o) => hits(x - gap, y - gap, f + 2 * gap, o))) out.push({ x, y, d: (x - c.x) ** 2 + (y - c.y) ** 2 });
    }
    return out.sort((a, b) => a.d - b.d);
  }

  function demo() {
    const m = U.map; if (!m) return;
    const S = U.S, start = startCell(m), rng = DM.makeRng(m.seed + '|demo');
    const placed = [];
    const put = (spec, spot) => { const t = U.addToken(spec); t.x = spot.x; t.y = spot.y; placed.push(t); return t; };
    for (const p of DEMO.party) {
      const spec = { kind: 'pc', name: p.name, cls: p.cls, color: p.color, icon: p.icon, label: p.icon ? '' : DM.initials(p.name), size: 'medium', hidden: false };
      const spot = spotsNear(m, S.tokens, 1, start, 0)[0];
      if (spot) put(spec, spot);
    }
    for (const name of DEMO.monsters) {
      const mon = DM.MONSTERS.find((x) => x.name === name); if (!mon) continue;
      const spec = { kind: 'monster', name, cls: '', color: mon.color, icon: mon.icon, label: '', size: mon.size, hidden: false };
      const f = Math.max(1, Math.ceil(DM.sizeCells(mon.size)));
      let spots = spotsNear(m, S.tokens, f, start, 1).filter((s) => s.d >= DEMO.minDistFromParty ** 2);
      if (!spots.length) spots = spotsNear(m, S.tokens, f, start, 1).slice(-12);
      if (!spots.length) continue;
      const tok = U.addToken(spec); const s = spots[Math.floor(rng.next() * Math.min(spots.length, 60))];
      tok.x = s.x; tok.y = s.y;
    }
    U.commit();
    U.toast('Added a demo party and monsters – drag them around; they only land on walkable squares.');
  }

  function clearAll() {
    if (!U.S.tokens.length) return U.toast('No tokens to clear');
    if (Date.now() - clearArmed > 3000) { clearArmed = Date.now(); return U.toast('Tap “' + DEMO.clearLabel + '” again to remove all tokens'); }
    U.S.tokens.length = 0; U.S.sel = null; clearArmed = 0; U.commit();
  }

  DM.ext = DM.ext || [];
  DM.ext.push({
    init(api) {
      U = api;
      if (api.ROLE !== 'dm') return;
      const anchor = document.getElementById('btnAddMon'); if (!anchor) return;
      const row = document.createElement('div'); row.className = 'row tools'; row.id = 'tokQuick';
      const a = document.createElement('button'); a.id = 'btnDemoParty'; a.textContent = '★ ' + DEMO.partyLabel; a.onclick = demo;
      const b = document.createElement('button'); b.id = 'btnClearTokens'; b.textContent = '🗑 ' + DEMO.clearLabel; b.onclick = clearAll;
      row.append(a, b); anchor.parentNode.after(row);
    },
  });
})(window);
