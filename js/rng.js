/* MapForge – seeded RNG + noise */
(function (g) {
  'use strict';
  const DM = (g.DM = g.DM || {});

  function xmur3(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }
  function sfc32(a, b, c, d) {
    return function () {
      a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
      let t = (a + b) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      d = (d + 1) | 0;
      t = (t + d) | 0;
      c = (c + t) | 0;
      return (t >>> 0) / 4294967296;
    };
  }

  DM.makeRng = function (seedStr) {
    const s = xmur3(String(seedStr));
    const next = sfc32(s(), s(), s(), s());
    for (let i = 0; i < 15; i++) next();
    const api = {
      next,
      float(a, b) { return a + next() * (b - a); },
      int(a, b) { return a + Math.floor(next() * (b - a + 1)); },
      chance(p) { return next() < p; },
      pick(arr) { return arr[Math.floor(next() * arr.length)]; },
      shuffle(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(next() * (i + 1));
          const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
        }
        return arr;
      },
    };
    return api;
  };

  const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  DM.randomSeed = function () {
    let out = '';
    const buf = new Uint32Array(6);
    if (g.crypto && g.crypto.getRandomValues) g.crypto.getRandomValues(buf);
    else for (let i = 0; i < 6; i++) buf[i] = Math.floor(Math.random() * 4294967296);
    for (let i = 0; i < 6; i++) out += ALPHA[buf[i] % ALPHA.length];
    return out;
  };
  DM.normSeed = function (s) {
    return String(s || '').trim().toUpperCase().replace(/\s+/g, '-').slice(0, 24);
  };

  // 2D value noise in [0,1]
  DM.makeNoise = function (rng) {
    const S = 64;
    const v = new Float32Array(S * S);
    for (let i = 0; i < v.length; i++) v[i] = rng.next();
    const sm = (t) => t * t * (3 - 2 * t);
    const at = (a, b) => v[(b & 63) * S + (a & 63)];
    return function (x, y) {
      const xi = Math.floor(x), yi = Math.floor(y);
      const xf = sm(x - xi), yf = sm(y - yi);
      const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
      const top = a + (b - a) * xf, bot = c + (d - c) * xf;
      return top + (bot - top) * yf;
    };
  };
})(window);
