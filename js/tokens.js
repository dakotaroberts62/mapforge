/* MapForge – tokens (characters + monsters) */
(function (g) {
  'use strict';
  const DM = g.DM;
  const TAU = Math.PI * 2;

  DM.TOKEN_SIZES = [
    ['tiny', 'Tiny (½ square)', 0.5],
    ['small', 'Small (1 square)', 1],
    ['medium', 'Medium (1 square)', 1],
    ['large', 'Large (2×2)', 2],
    ['huge', 'Huge (3×3)', 3],
    ['gargantuan', 'Gargantuan (4×4)', 4],
  ];
  DM.sizeCells = (s) => (DM.TOKEN_SIZES.find((x) => x[0] === s) || DM.TOKEN_SIZES[2])[2];
  DM.COLORS = ['#2f6fd0', '#3e9b4f', '#7b4bc4', '#e0b023', '#1f9aa8', '#c0489a', '#e67e22', '#e8e2d0', '#8a5a2b', '#6b7885', '#2b2b2b', '#c0392b'];
  DM.CLASSES = ['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard', 'Artificer',
    'Human', 'Elf', 'Half-Elf', 'Dwarf', 'Halfling', 'Gnome', 'Half-Orc', 'Tiefling', 'Dragonborn', 'Aasimar', 'Tabaxi', 'Goliath'];

  // 24x24 icon paths (fill, evenodd)
  DM.ICONS = {
    sword: 'M19.5 2.5l2 2-1 5-8.2 8.2-3-3L17.5 3.5zM5.6 14.2l4.2 4.2-1.9 1.9-1.1-1.1-2.6 2.6-1.4-1.4 2.6-2.6-1.1-1.1z',
    shield: 'M12 2l8 3v6c0 5-3.4 9-8 11-4.6-2-8-6-8-11V5z',
    skull: 'M12 2.5a8.5 8.5 0 0 0-8.5 8.5c0 3 1.5 5 3.5 6.2V21h3v-2h4v2h3v-4.8c2-1.2 3.5-3.2 3.5-6.2A8.5 8.5 0 0 0 12 2.5zM8.3 9a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6zm7.4 0a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6zM12 14l1.4 2.4h-2.8z',
    star: 'M12 2l2.9 6.6 7.1.7-5.4 4.7 1.6 7L12 17.3 5.8 21l1.6-7L2 9.3l7.1-.7z',
    bolt: 'M13.5 2L4.5 13.5H10l-1.5 8.5 9.5-12h-5.7z',
    flame: 'M12 2c.8 4.2 6.5 6.2 6.5 12a6.5 6.5 0 0 1-13 0c0-3 1.6-4.6 3-6.6.5 1.8 1.4 2.4 2.2 2.4C11 7.2 10.6 4.8 12 2zm0 11c-1.6 1.6-2.4 2.6-2.4 4a2.4 2.4 0 0 0 4.8 0c0-1.4-.8-2.4-2.4-4z',
    paw: 'M12 11.5c-3 0-5.5 2.7-5.5 5.2 0 1.8 1.6 2.8 3.2 2.8 1 0 1.5-.4 2.3-.4s1.3.4 2.3.4c1.6 0 3.2-1 3.2-2.8 0-2.5-2.5-5.2-5.5-5.2zM5 9.5a2 2.6 0 1 0 0 .01zM9 5a2 2.8 0 1 0 0 .01zM15 5a2 2.8 0 1 0 0 .01zM19 9.5a2 2.6 0 1 0 0 .01z',
    leaf: 'M4.5 19.5C4 10 10 4 20.5 3.5c.5 10.5-5.5 16.5-14 16zM4 21l8-8-1-1-8 8z',
    moon: 'M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5z',
    crown: 'M2.5 19V7.5l5 4.5L12 4.5l4.5 7.5 5-4.5V19z',
    heart: 'M12 21l-8.5-8.2A5.2 5.2 0 0 1 12 6.3a5.2 5.2 0 0 1 8.5 6.5z',
    eye: 'M12 5C6.5 5 2.5 9.5 1.5 12c1 2.5 5 7 10.5 7s9.5-4.5 10.5-7C21.5 9.5 17.5 5 12 5zm0 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  };
  const pathCache = {};
  const P2D = (k) => (pathCache[k] = pathCache[k] || new Path2D(DM.ICONS[k]));

  DM.initials = function (name) {
    const w = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!w.length) return '?';
    if (w.length === 1) return w[0].length === 1 ? w[0].toUpperCase() : w[0][0].toUpperCase() + w[0][1].toLowerCase();
    return (w[0][0] + w[w.length - 1][0]).toUpperCase();
  };

  // name|size|group
  const MON = `Bat|tiny|beast;Cat|tiny|beast;Rat|tiny|beast;Raven|tiny|beast;Spider|tiny|beast;Imp|tiny|fiend;Pseudodragon|tiny|dragon;Sprite|tiny|fey;Homunculus|tiny|construct;
Goblin|small|humanoid;Kobold|small|humanoid;Giant Rat|small|beast;Giant Frog|small|beast;Stirge|tiny|beast;Gnoll Pup|small|humanoid;Dretch|small|fiend;Pixie|tiny|fey;Flying Sword|small|construct;
Skeleton|medium|undead;Zombie|medium|undead;Ghoul|medium|undead;Specter|medium|undead;Ghost|medium|undead;Wight|medium|undead;Vampire Spawn|medium|undead;Lich|medium|undead;
Orc|medium|humanoid;Hobgoblin|medium|humanoid;Bugbear|medium|humanoid;Gnoll|medium|humanoid;Bandit|medium|humanoid;Cultist|medium|humanoid;Guard|medium|humanoid;Thug|medium|humanoid;Mage|medium|humanoid;Priest|medium|humanoid;Veteran|medium|humanoid;Assassin|medium|humanoid;Lizardfolk|medium|humanoid;Harpy|medium|monstrosity;Mimic|medium|monstrosity;Werewolf|medium|monstrosity;Wererat|medium|monstrosity;Gargoyle|medium|elemental;Wolf|medium|beast;Giant Wolf Spider|medium|beast;Dragon Wyrmling|medium|dragon;Mind Flayer|medium|aberration;Hell Hound|medium|fiend;Water Elemental Spark|medium|elemental;Green Slime|medium|ooze;Gray Ooze|medium|ooze;Shambling Mound|large|plant;
Ogre|large|giant;Owlbear|large|monstrosity;Giant Spider|large|beast;Troll|large|giant;Dire Wolf|large|beast;Brown Bear|large|beast;Lion|large|beast;Giant Boar|large|beast;Griffon|large|monstrosity;Minotaur|large|monstrosity;Manticore|large|monstrosity;Chimera|large|monstrosity;Bulette|large|monstrosity;Basilisk|medium|monstrosity;Gelatinous Cube|large|ooze;Ettin|large|giant;Nightmare|large|fiend;Displacer Beast|large|monstrosity;Beholder|large|aberration;Young Dragon|large|dragon;Wyvern|large|dragon;Giant Octopus|large|beast;Rhinoceros|large|beast;Elephant|huge|beast;Earth Elemental|large|elemental;Fire Elemental|large|elemental;Air Elemental|large|elemental;Water Elemental|large|elemental;
Hill Giant|huge|giant;Stone Giant|huge|giant;Frost Giant|huge|giant;Fire Giant|huge|giant;Cloud Giant|huge|giant;Treant|huge|plant;Adult Dragon|huge|dragon;Giant Crocodile|huge|beast;Mammoth|huge|beast;Giant Ape|huge|beast;Roper|large|monstrosity;Cave Fisher|medium|monstrosity;
Ancient Dragon|gargantuan|dragon;Kraken|gargantuan|monstrosity;Purple Worm|gargantuan|monstrosity;Roc|gargantuan|monstrosity;Tarrasque|gargantuan|monstrosity;Death Kiss|medium|aberration;Zombie Dragon|gargantuan|undead`;
  const GROUP = {
    beast: ['#8a5a2b', 'paw'], undead: ['#6f8a74', 'skull'], humanoid: ['#b03a2e', 'sword'], giant: ['#c0702a', 'sword'],
    dragon: ['#b02a2a', 'flame'], aberration: ['#7b3fa0', 'eye'], fiend: ['#8a1f1f', 'flame'], fey: ['#2f9a6a', 'leaf'],
    construct: ['#6b7885', 'shield'], elemental: ['#2f7fb5', 'bolt'], ooze: ['#6aa832', 'star'], plant: ['#3f7a35', 'leaf'], monstrosity: ['#a0602a', 'paw'],
  };
  const sz = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
  DM.MONSTERS = MON.replace(/\n/g, '').split(';').filter(Boolean).map((s) => {
    const [name, size, grp] = s.split('|');
    return { name, size, group: grp, color: GROUP[grp][0], icon: GROUP[grp][1] };
  }).sort((a, b) => sz.indexOf(a.size) - sz.indexOf(b.size) || a.name.localeCompare(b.name));

  // seq numbering for duplicate monsters
  DM.nextSeq = function (tokens, name) {
    let max = 0;
    for (const t of tokens) if (t.kind === 'monster' && t.name === name) max = Math.max(max, t.seq || 1);
    return max + 1;
  };
  DM.tokenNum = function (tokens, t) {
    if (t.kind !== 'monster') return 0;
    const same = tokens.filter((x) => x.kind === 'monster' && x.name === t.name).length;
    return same > 1 || (t.seq || 1) > 1 ? t.seq || 1 : 0;
  };
  DM.tokenTitle = function (tokens, t) {
    const n = DM.tokenNum(tokens, t);
    return t.name + (n ? ' ' + n : '');
  };

  /**
   * Draw one token into ctx. (x,y) is the top-left of its footprint, f = footprint px.
   * o: { num, dmHidden (draw as hidden-in-DM-view), label (draw name pill), title, cp }
   */
  DM.drawToken = function (c, t, x, y, f, o) {
    o = o || {};
    const d = f * 0.92, cx = x + f / 2, cy = y + f / 2, r = d / 2;
    c.save();
    /* T5 rings (Decisions, Dec 4): PC smooth gold · NPC smooth silver · monster 12-spike dark iron + oxblood inner ring.
       1.0× footprint; all radii are fractions of f (T5 §1.1). Selection stays CSS; badges unchanged. */
    const mon = t.kind === 'monster', npc = t.kind === 'npc';
    const col = t.color || (mon ? '#8a3a22' : '#2f6fd0');
    const outerIn = r - f * 0.0644, lightOut = outerIn - f * 0.0092, lightIn = lightOut - Math.max(f * 0.0322, 1);
    // shadow
    c.fillStyle = 'rgba(0,0,0,.4)'; c.beginPath(); c.arc(cx + f * 0.04, cy + f * 0.06, r, 0, TAU); c.fill();
    // monster spikes: 12 teeth, tips 0.50 f, valleys 0.43 f, one tip at 12 o'clock
    if (mon) {
      const n = 12, rOut = f * 0.5, rIn = f * 0.43;
      c.beginPath();
      for (let i = 0; i < n * 2; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / n, rr = i % 2 ? rIn : rOut;
        i ? c.lineTo(cx + rr * Math.cos(a), cy + rr * Math.sin(a)) : c.moveTo(cx + rr * Math.cos(a), cy + rr * Math.sin(a));
      }
      c.closePath();
      const sg = c.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      sg.addColorStop(0, '#7a6a5c'); sg.addColorStop(0.5, '#2e2723'); sg.addColorStop(1, '#4d413a');
      c.fillStyle = sg; c.fill();
      c.lineJoin = 'round'; c.lineWidth = Math.max(1, f * 0.018); c.strokeStyle = '#0a0705'; c.stroke();
    }
    // outer dark ring (filled annulus r → outerIn)
    c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.arc(cx, cy, outerIn, 0, TAU, true);
    c.fillStyle = mon ? '#120b09' : '#14100c'; c.fill();
    // inner metal ring (filled annulus lightOut → lightIn), NW→SE gradient
    const band = c.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    if (mon) { band.addColorStop(0, '#d0603e'); band.addColorStop(0.5, '#6e2416'); band.addColorStop(1, '#a8402a'); }
    else if (npc) { band.addColorStop(0, '#eef1f3'); band.addColorStop(0.5, '#8d979e'); band.addColorStop(1, '#cdd3d7'); }
    else { band.addColorStop(0, '#fbeab0'); band.addColorStop(0.35, '#d2a94c'); band.addColorStop(0.7, '#8c6a22'); band.addColorStop(1, '#edd58a'); }
    if (o.dmHidden) { // keep today's dashed inner ring cue for hidden tokens
      c.lineWidth = lightOut - lightIn; c.strokeStyle = band; c.setLineDash([d * 0.1, d * 0.07]);
      c.beginPath(); c.arc(cx, cy, (lightOut + lightIn) / 2, 0, TAU); c.stroke(); c.setLineDash([]);
    } else { c.beginPath(); c.arc(cx, cy, lightOut, 0, TAU); c.arc(cx, cy, lightIn, 0, TAU, true); c.fillStyle = band; c.fill(); }
    // content
    const fg = textOn(col);
    /* portraits:hook — T5 v2 §7.3 step 4: the single portrait hook. paintFace (portraits.js) clips to innerR and
       returns false when there is no portrait → fallback icon/initials, clipped to the same circle innerR = r − 0.12 d. */
    const innerR = r - d * 0.12;
    const hasPortrait = !!(DM.Portraits && DM.Portraits.paintFace(c, t, cx, cy, innerR));
    if (!hasPortrait) {
      c.save(); c.beginPath(); c.arc(cx, cy, innerR, 0, TAU); c.clip();
      // fallback disc (T5 §3): token colour, lighten .35 NW → darken .25 at the rim
      const dg = c.createRadialGradient(cx - innerR * 0.35, cy - innerR * 0.4, 0, cx, cy, innerR * 1.05);
      dg.addColorStop(0, lighten(col, 0.35)); dg.addColorStop(1, darken(col, 0.25));
      c.fillStyle = dg; c.fillRect(cx - innerR, cy - innerR, innerR * 2, innerR * 2);
    }
    /* /portraits:hook */
    if (!hasPortrait && t.icon && DM.ICONS[t.icon]) { /* portraits:hook: skip fallback when the portrait was painted */
      const s = (d * 0.5) / 24;
      c.save(); c.translate(cx - 12 * s, cy - 12 * s); c.scale(s, s);
      c.lineJoin = 'round'; c.lineWidth = 2.2; c.strokeStyle = fg === '#fff' ? 'rgba(0,0,0,.65)' : 'rgba(255,255,255,.7)';
      c.stroke(P2D(t.icon)); c.fillStyle = fg; c.fill(P2D(t.icon), 'evenodd');
      c.restore();
    } else if (!hasPortrait) { /* portraits:hook */
      const txt = (t.label || DM.initials(t.name)).slice(0, 3);
      const fs = d * (txt.length >= 3 ? 0.34 : txt.length === 2 ? 0.42 : 0.52);
      c.font = `800 ${fs}px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineJoin = 'round'; c.lineWidth = fs * 0.2; c.strokeStyle = fg === '#fff' ? 'rgba(0,0,0,.7)' : 'rgba(255,255,255,.75)';
      c.strokeText(txt, cx, cy + fs * 0.04); c.fillStyle = fg; c.fillText(txt, cx, cy + fs * 0.04);
    }
    /* portraits:hook */ if (!hasPortrait) c.restore(); /* /portraits:hook */
    // portrait groove
    c.beginPath(); c.arc(cx, cy, innerR, 0, TAU); c.lineWidth = Math.max(1, f * 0.012); c.strokeStyle = 'rgba(0,0,0,.6)'; c.stroke();
    // number badge
    if (o.num) {
      const br = Math.max(d * 0.2, 7), bx = cx + r * 0.62, by = cy - r * 0.62;
      c.fillStyle = '#fff8e0'; c.strokeStyle = '#1a0b0b'; c.lineWidth = br * 0.22;
      c.beginPath(); c.arc(bx, by, br, 0, TAU); c.fill(); c.stroke();
      c.fillStyle = '#1a0b0b'; c.font = `800 ${br * 1.25}px system-ui,sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(o.num), bx, by + br * 0.06);
    }
    if (o.dmHidden) {
      // little "eye-slash" mark
      const br = Math.max(d * 0.16, 6), bx = cx - r * 0.62, by = cy - r * 0.62;
      c.fillStyle = '#222'; c.beginPath(); c.arc(bx, by, br, 0, TAU); c.fill();
      c.strokeStyle = '#ffd36b'; c.lineWidth = br * 0.22; c.beginPath(); c.arc(bx, by, br * 0.5, 0, TAU); c.moveTo(bx - br * 0.7, by + br * 0.7); c.lineTo(bx + br * 0.7, by - br * 0.7); c.stroke();
    }
    c.restore();
    if (o.label && o.title) DM.drawTokenLabel(c, o.title, cx, y + f + f * 0.02, o.fontPx || Math.max(12, (o.cp || f) * 0.46));
  };
  DM.drawTokenLabel = function (c, text, cx, top, fs) {
    c.save();
    c.font = `700 ${fs}px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif`;
    const w = c.measureText(text).width + fs * 0.7, h = fs * 1.3;
    c.fillStyle = 'rgba(14,10,8,.82)'; DM.roundRect(c, cx - w / 2, top, w, h, h / 2); c.fill();
    c.strokeStyle = 'rgba(255,240,200,.45)'; c.lineWidth = Math.max(1, fs * 0.06); c.stroke();
    c.fillStyle = '#fff4d6'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, cx, top + h / 2 + fs * 0.04);
    c.restore();
  };
  function hex(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function lighten(h, a) { const [r, g, b] = hex(h); const f = (v) => Math.round(v + (255 - v) * a); return `rgb(${f(r)},${f(g)},${f(b)})`; }
  function darken(h, a) { const [r, g, b] = hex(h); const f = (v) => Math.round(v * (1 - a)); return `rgb(${f(r)},${f(g)},${f(b)})`; }
  function textOn(h) { const [r, g, b] = hex(h); return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? '#1a1410' : '#fff'; }
  DM.textOn = textOn;
})(window);
