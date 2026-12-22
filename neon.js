// Graphismes HD (essai) : tout ce qui se tire, explose ou gèle, sur la même grille ×3 que les boss du monde 4 (1 pixel = 2/3 d'unité) :
// rayons, tirs des boss, glace, flammes, explosions, soucoupe de Trompe-la-mort, ennemis du monde 4. Chargé après boss4hd.js
// (pinceaux et cache communs) et avant game.js, qui appelle `NEONHD`. Rien n'est anticrénelé ; les images sont peintes une fois.
// Principe : cœur blanc, corps à la couleur vive, liseré net, lueur d'un ou deux pixels. Jamais de trait isolé d'un seul pixel.
window.NEONHD = (() => {
  'use strict';
  const B = window.BOSS4HD;
  if (!B) return null;
  const { Paint, circle, poly, lit, bayer, mod, bake } = B, S = B.RAMP.steel, TAU = Math.PI * 2;
  const hex = (h) => { if (h[0] !== '#') { const m = h.match(/[\d.]+/g) || [255, 255, 255]; return m.slice(0, 3).map(Number); } if (h.length === 4) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3]; const n = parseInt(h.slice(1, 7), 16); return [n >> 16, n >> 8 & 255, n & 255]; };
  const toHex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, k) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * k));
  // Dégradé de 7 tons (sombre → blanc) tiré d'une couleur néon ; le ton 4 est la couleur elle-même.
  const toneCache = new Map();
  function tones(col) {
    let t = toneCache.get(col);
    if (!t) { const c = toHex(hex(col)); t = [mix('#05040e', c, 0.16), mix('#05040e', c, 0.34), mix('#05040e', c, 0.58), mix('#05040e', c, 0.8), c, mix(c, '#ffffff', 0.55), '#ffffff']; t.id = c; toneCache.set(col, t); }
    return t;
  }
  const ICE = ['#0a2240', '#143c66', '#2768a2', '#4b9ad6', '#86d0ff', '#c9efff', '#ffffff'];
  const GAS = B.RAMP.green, HOT = ['#2c0a06', '#6a1c0a', '#b23c0c', '#f0741a', '#ffa82e', '#ffe08a', '#ffffff'];
  const seeded = (sd) => () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
  const noise = (x, y, s = 0) => { const n = Math.sin(x * 12.9898 + y * 78.233 + s * 37.719) * 43758.5453; return n - Math.floor(n); };
  const smoothNoise = (x, y, s) => { const x0 = Math.floor(x), y0 = Math.floor(y), u = x - x0, v = y - y0, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v), n = (i, j) => noise(x0 + i, y0 + j, s); return (n(0, 0) * (1 - a) + n(1, 0) * a) * (1 - b) + (n(0, 1) * (1 - a) + n(1, 1) * a) * b; };

  // ----- Rayons -----
  // Tronçon de rayon couché, de période BEAM_L, à répéter : lueur, liseré vif, plasma strié qui défile, cœur blanc.
  const BEAM_L = 96, BEAM_G = 4;
  function beam(col, w) {
    const R = tones(col); w = Math.max(5, Math.round(w)) | 1;
    return bake('bm' + R.id + w, () => {
      const hw = w / 2, p = new Paint(BEAM_L, w + BEAM_G * 2, 0, (w >> 1) + BEAM_G), core = Math.max(1, hw * 0.24), rim = hw > 9 ? 2 : 1.01;
      for (let y = -(w >> 1); y <= w >> 1; y++) for (let x = 0; x < BEAM_L; x++) {
        const v = Math.abs(y), d = hw - v, q = x / BEAM_L * TAU, flow = Math.sin(q * 3 + y * 0.35) + Math.sin(q * 5 - y * 0.6 + 1);
        const c0 = core + (hw > 5 ? Math.sin(q * 4) * core * 0.22 : 0);
        if (d < rim) p.set(x, y, Math.sin(q * 6) > 0.72 ? '#ffffff' : R[4]);
        else if (v < c0) p.set(x, y, '#ffffff');
        else if (v < c0 + Math.max(1, hw * 0.14)) p.set(x, y, R[5]);
        else if (hw > 9 && Math.abs(v - hw * (0.62 + 0.16 * Math.sin(q * 2 + (y > 0 ? 0 : 2)))) < 1) p.set(x, y, R[5]); // deux filets d'énergie qui serpentent
        else p.set(x, y, flow > 0.9 ? R[4] : flow > -0.4 + bayer(x, y) * 0.6 ? R[3] : R[2]);
      }
      for (let k = 1; k <= BEAM_G; k++) for (const s of [-1, 1]) for (let x = 0; x < BEAM_L; x++) if (k < 3 || (x + k) & 1) p.glow(x, s * ((w >> 1) + k), R[4], [0, 130, 80, 70, 36][k]);
      return p;
    });
  }
  function burst(col, r, f) { // éclair de bouche ou point d'impact : étoile à branches inégales
    const R = tones(col);
    return bake('bu' + [R.id, r, f], () => {
      const n = Math.ceil(r * 1.6), p = new Paint(n * 2 + 6, n * 2 + 6);
      p.each([-n, -n, n, n], (x, y) => {
        const X = x + 0.5, Y = y + 0.5, l = Math.hypot(X, Y), a = Math.atan2(Y, X), sp = Math.pow(Math.abs(Math.cos(a * 4 + f * 1.1)), 6) * (0.5 + 0.5 * noise(Math.round((a + f) * 4 / Math.PI), f)), e = r * (0.5 + sp * 1.05);
        if (l < e) p.set(x, y, l < e * 0.45 ? '#ffffff' : l < e * 0.72 ? R[5] : R[4]);
      });
      return p.halo(R[4], [90, 40]);
    });
  }

  // ----- Glace -----
  // Même silhouette (mêmes sommets) que `iceFrame` : R = rayon en pixels fins. Taillée comme une pierre : table claire,
  // facettes éclairées du haut à gauche, arêtes givrées, bulles et fêlures prises dedans.
  const ICE_N = 32;
  function ice(R0, size, shape, fr, mode = '') {
    return bake('ic' + [R0, size, shape, fr, mode], () => {
      let sd = 4242 + shape * 977 + Math.round(R0 * 13);
      const rnd = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
      const n = R0 > 6 ? 7 : R0 > 4 ? 6 : 5, R = size, rot = fr / ICE_N * TAU, C = mode === 'c' ? ['#1d4a78', '#3a7ab8', '#62b0ec', '#9adcff', '#d2f4ff', '#ffffff', '#ffffff'] : ICE;
      const V = Array.from({ length: n }, (_, i) => { const a = (i + rnd() * 0.5) / n * TAU + rot, rr = R * (0.8 + rnd() * 0.22); return [Math.cos(a) * rr, Math.sin(a) * rr]; });
      const at = (r, a) => [Math.cos(a + rot) * r, Math.sin(a + rot) * r];
      const O = at(R * 0.1, 3.9), I = V.map(([x, y], i) => [O[0] + (x - O[0]) * (0.46 + 0.1 * (i % 2)), O[1] + (y - O[1]) * (0.46 + 0.1 * (i % 2))]);
      const out = poly(V), inn = poly(I), p = new Paint(Math.ceil(R * 2.1) + 6, Math.ceil(R * 2.1) + 6);
      const seg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); };
      const L = V.map((a, i) => { const b = V[(i + 1) % n], nx = b[1] - a[1], ny = a[0] - b[0], l = Math.hypot(nx, ny) || 1; return -(nx * 0.6 + ny * 0.8) / l; });
      const crack = [at(R * 0.62, 0.7), at(R * 0.2, 1.6), at(R * 0.34, 3.1), at(R * 0.7, 3.5)], rim = R > 16 ? 2 : 1.2;
      p.shape(out, (x, y, d, li) => {
        if (mode === 'f') return '#ffffff';
        const X = x + 0.5, Y = y + 0.5;
        if (d < rim) return li > 0.35 ? '#ffffff' : li > -0.25 ? C[5] : C[4];
        const s = inn(X, Y);
        if (R > 11 && Math.abs(s[0]) < 0.6) return lit(s[1], s[2]) > 0 ? C[5] : C[3];
        if (s[0] < 0) { // table
          if (R > 16 && Math.min(seg(X, Y, crack[0], crack[1]), seg(X, Y, crack[1], crack[2])) < 0.65) return C[5];
          const g = -(X * 0.6 + Y * 0.8) / R; return C[g + (bayer(x, y) - 0.5) * 0.35 > 0.12 ? 4 : 3];
        }
        let i = 0; for (let k = 0; k < n; k++) { const a = V[k], b = V[(k + 1) % n], q = I[k], w = I[(k + 1) % n]; if ((b[0] - a[0]) * (Y - a[1]) - (b[1] - a[1]) * (X - a[0]) >= 0 && (q[0] - a[0]) * (Y - a[1]) - (q[1] - a[1]) * (X - a[0]) <= 0 && (w[0] - b[0]) * (Y - b[1]) - (w[1] - b[1]) * (X - b[0]) >= 0) { i = k; break; } }
        if (R > 11 && seg(X, Y, V[i], I[i]) < 0.7) return L[i] > 0 ? C[5] : C[4];
        const v = 1.9 + L[i] * 1.5 + (bayer(x, y) - 0.5) * 0.9 - (d < rim + 2 ? 0.5 : 0);
        return C[Math.max(0, Math.min(4, Math.round(v)))];
      });
      if (mode !== 'f') {
        const h = Math.max(2, Math.round(R * 0.32)); for (let k = 0; k < h; k++) { p.set(-R * 0.42 + k, -R * 0.3 - k * 0.5, '#ffffff'); if (R > 16) p.set(-R * 0.42 + k, -R * 0.3 - k * 0.5 + 1, '#ffffff'); }
        if (R > 16) for (const [r, a] of [[0.5, 5.6], [0.68, 1.2], [0.6, 2.4], [0.3, 4.7]]) { const [x, y] = at(R * r, a); p.set(x, y, '#ffffff'); p.set(x + 1, y, C[5]); }
      }
      return p.halo('#4aa8ff', [120, 50]);
    });
  }
  function shard(v, tint = '') { // éclat de glace pointé vers la droite, traîne de givre
    const C = tint ? tones(tint) : ICE;
    return bake('sh' + v + tint, () => {
      const p = new Paint(48, 26, 32, 13), k = 1 + (v % 3) * 0.08;
      p.shape(poly([[11 * k, 0], [3, -6], [-6, -4 - v % 2], [-9, 1], [-5, 5], [4, 5 - v % 2]]), (x, y, d, L) => (d < 1.4 ? (L > -0.2 ? '#ffffff' : C[5]) : y < x * 0.15 ? C[5] : x > 2 ? C[4] : C[3]));
      p.line(-6, 0, 8, 0, '#ffffff');
      p.halo('#3e8ee0', [190, 120, 60]);
      for (let i = 0; i < 9; i++) { const x = -12 - i * 2, y = Math.round((noise(i, v) - 0.5) * 7 * (1 - i / 12)); p.set(x, y, i < 3 ? C[5] : i < 6 ? C[4] : C[2]); if (i < 5) p.set(x - 1, y, C[3]); }
      return p;
    });
  }

  // ----- Tirs des boss -----
  function orb(col, r, f) { // même famille que les tirs déjà redessinés : cœur blanc, corps vif, anneau détaché
    const R = tones(col);
    return bake('ob' + [R.id, r, f], () => {
      const p = new Paint(r * 2 + 12, r * 2 + 12), q = [0, 0.5, 0.9, 0.4][f % 4];
      p.shape(circle(0, 0, r), (x, y, d) => {
        const l = Math.hypot(x + 0.5, y + 0.5), a = Math.atan2(y + 0.5, x + 0.5);
        if (d < 1.2) return Math.cos(a * 4 + f * 0.8) > 0.55 ? '#ffffff' : R[5];
        if (d < 2.3) return R[1];
        return l < r * 0.36 + q ? '#ffffff' : l < r * 0.5 + q ? R[5] : R[4];
      });
      return p.halo(R[4], [130, 70, 30]);
    });
  }
  function bolt(col, L, w = 7) { // trait laser vers la droite
    const R = tones(col);
    return bake('bo' + [R.id, L, w], () => {
      const p = new Paint(L + 14, w + 10, L + 3, (w + 10) >> 1), hw = w / 2;
      p.each([-L, -w, 6, w], (x, y) => { const q = Math.max(0, -x) / L, e = hw * (x > 0 ? 1 - x / 6 : 1 - q * 0.75), v = Math.abs(y + 0.5); if (v < e) p.set(x, y, v < e * 0.42 ? '#ffffff' : v < e * 0.7 ? R[5] : q > 0.7 ? R[3] : R[4]); });
      return p.halo(R[4], [120, 60, 24]);
    });
  }
  function fireball(R, f, r = 9, L = 26) { // boule de feu ou de gaz vers la droite, queue qui bat
    return bake('fb' + [R[4], f, r, L], () => {
      const p = new Paint(L + r * 2 + 12, r * 2 + 12, L + r + 4, r + 6);
      p.each([-L - r, -r - 2, r, r + 2], (x, y) => {
        const X = x + 0.5, Y = y + 0.5, l = Math.hypot(X, Y), q = Math.min(1, Math.max(0, -X) / (L + r)), wob = Math.sin(X * 0.32 + f * TAU / 6) * q * 4, e = r * Math.pow(1 - q, 0.8) * (0.86 + 0.3 * smoothNoise(X * 0.22 + f * 3, Y * 0.3, 5)), v = Math.abs(Y - wob);
        if (X < 0 ? v > e : l > r) return;
        const k = X < 0 ? Math.max(v / e, q * 1.25) : l / r;
        p.set(x, y, k < 0.38 ? '#ffffff' : k < 0.6 ? R[5] : k < 0.84 ? R[4] : R[3]);
      });
      return p.halo(R[3], [130, 60]);
    });
  }
  function stone(f, cold) { // pierre du Frondeur : roche chauffée à blanc
    return bake('st' + f + cold, () => {
      const p = new Paint(20, 20), R = cold ? ICE : HOT, a0 = f / 8 * TAU, P = [0, 1, 2, 3, 4, 5].map((i) => { const a = a0 + i / 6 * TAU, r = 5.5 + (i % 2) * 1.4; return [Math.cos(a) * r, Math.sin(a) * r]; });
      p.shape(poly(P), (x, y, d, L) => (d < 1.2 ? (L > -0.2 ? R[5] : R[3]) : Math.abs(Math.sin(x * 0.9 + y * 0.5 + f)) < 0.35 ? '#ffffff' : L > 0 ? R[4] : R[3]));
      return p.halo(R[4], [130, 60, 26]);
    });
  }

  // ----- Gaz -----
  function bubble(r, f, hot = 0) { // bulle : membrane épaisse, irisée, reflet, remous dedans
    return bake('gb4' + [r, f, hot], () => {
      const p = new Paint(r * 2 + 14, r * 2 + 14), R = hot ? ['#26260a', '#4e4c12', '#8c8a20', '#c8cc3c', '#f0f46a', '#fbffb8', '#ffffff'] : GAS, ph = f / 8 * TAU;
      const rad = (a) => r * (1 + 0.05 * Math.sin(a * 3 + ph) + 0.035 * Math.sin(a * 5 - ph));
      p.each([-r * 1.1, -r * 1.1, r * 1.1, r * 1.1], (x, y) => {
        const X = x + 0.5, Y = y + 0.5, l = Math.hypot(X, Y), a = Math.atan2(Y, X), d = rad(a) - l, L = lit(X / (l || 1), Y / (l || 1));
        if (d < 0) return;
        if (d < 2) return p.set(x, y, L > 0.3 ? R[5] : R[4]);
        if (d < 3) return p.set(x, y, R[2]);
        const n = smoothNoise(X * 0.16 + Math.cos(ph) * 1.4 + 9, Y * 0.16 + Math.sin(ph) * 1.4, 3) + (l / r) * 0.35;
        if (d > 3 && d < 5.5 && L > 0.72) return p.set(x, y, '#ffffff'); // reflet
        if (d > 3 && d < 4.5 && L < -0.6) return p.set(x, y, R[3]);
        if (n > 0.86) p.set(x, y, R[3]); else if (n > 0.68) p.set(x, y, R[2]); else p.glow(x, y, R[1], 225);
      });
      for (let k = 0; k < 4; k++) { const a = ph + k * 1.7, d = r * (0.2 + 0.12 * k); p.rect(Math.cos(a) * d, Math.sin(a) * d * 0.8, 2, 2, k % 2 ? R[4] : R[5]); }
      return p.halo(R[4], [90, 40]);
    });
  }
  function blast(r, f, R = GAS) { // explosion de gaz : 10 images
    return bake('bl' + [r, f, R[4]], () => {
      const p = new Paint(r * 2 + 8, r * 2 + 8), q = f / 9;
      p.each([-r - 2, -r - 2, r + 2, r + 2], (x, y) => {
        const X = x + 0.5, Y = y + 0.5, l = Math.hypot(X, Y) / r; if (l > 1.02) return;
        const n = smoothNoise(X * 0.13 + 20, Y * 0.13 + f * 0.7, 7) * 1.1 + smoothNoise(X * 0.3, Y * 0.3 + f, 8) * 0.55 + (1 - l) * 0.75 - q * 1.55;
        if (f < 3 && l > 0.95) return p.set(x, y, '#ffffff');
        if (n > 0.95) p.set(x, y, '#ffffff'); else if (n > 0.72) p.set(x, y, R[5]); else if (n > 0.5) p.set(x, y, R[4]); else if (n > 0.32) p.set(x, y, R[3]); else if (n > 0.16) p.set(x, y, R[2]); else if (n > 0.02 && bayer(x, y) < 0.5) p.glow(x, y, R[1], 170);
      });
      return p;
    });
  }

  // ----- Explosions et armes du vaisseau -----
  const POP_N = 8;
  function pop(col, big, f) { // éclair, éclats, onde fine
    const R = tones(col);
    return bake('po' + [R.id, big, f], () => {
      const M = big ? 40 : 25, q = f / (POP_N - 1), r = M * (0.35 + 0.65 * Math.sqrt(q)), c = M * 0.62 * (1 - q) ** 1.2, p = new Paint(M * 2 + 8, M * 2 + 8);
      p.each([-M - 2, -M - 2, M + 2, M + 2], (x, y) => {
        const X = x + 0.5, Y = y + 0.5, l = Math.hypot(X, Y), a = Math.atan2(Y, X), j = Math.floor((a / TAU + 0.5) * (big ? 14 : 10)), h = noise(j, big ? 1 : 2), w = Math.abs(mod((a / TAU + 0.5) * (big ? 14 : 10), 1) - 0.5) * l * 0.5;
        const core = c * (0.8 + 0.4 * smoothNoise(X * 0.2 + 5, Y * 0.2 + f, 4));
        if (l < core * 0.62) return p.set(x, y, '#ffffff');
        if (l < core * 0.85) return p.set(x, y, R[5]);
        if (l < core) return p.set(x, y, R[4]);
        const s0 = r * (0.42 + h * 0.2), s1 = r * (0.78 + h * 0.24) * (1 - q * 0.1); // éclats
        if (q < 0.9 && l > s0 && l < s1 && w < (big ? 1.5 : 1.1) * (1 - q * 0.5)) return p.set(x, y, l > s1 - 3 ? '#ffffff' : R[4]);
        if (q < 0.95 && l > r - 3 * (1 - q * 0.6) && l < r && (q < 0.55 || mod(a * (big ? 7 : 5) / Math.PI + 0.5, 1) > q * 1.4 - 0.7)) return p.set(x, y, l > r - 1 ? R[5] : R[4]);
      });
      return p;
    });
  }
  const PUFF_N = 6;
  function puff(k, v) { // lance-flammes : de la buse (0) au bout du jet (5)
    return bake('pf' + k + v, () => {
      const r = [4.5, 6.5, 8.5, 10, 9.5, 8][k], p = new Paint(32, 32), P = [['#ffffff', '#fff6c0', '#ffe14d'], ['#ffffff', '#ffe98a', '#ffc02e'], ['#fff0a0', '#ffc02e', '#ff8a1e'], ['#ffc02e', '#ff8a1e', '#e0480e'], ['#ff8a1e', '#d8400e', '#8e1c10'], ['#d8400e', '#8e1c10', '#4a0e14']][k];
      p.each([-15, -16, 15, 16], (x, y) => { // langue de feu effilée vers l'avant, bords déchirés : jamais un disque
        const X = x + 0.5 + Math.sin(y * 0.35 + v * 1.7) * 1.6, Y = y + 0.5, up = Y < 0 ? 0.55 : 0.95, n = smoothNoise(x * 0.3 + v * 9, y * 0.22 + k * 5, 2), q = Math.hypot(X * (Y < 0 ? 1.15 - Y * 0.03 : 1), Y * up) / r + (n - 0.5) * 0.75;
        if (q > 1 || (q > 0.72 && bayer(x, y) < (q - 0.72) * 3) || (k > 3 && bayer(x, y) < 0.2 + (k - 4) * 0.25)) return;
        p.set(x, y, q < 0.34 ? P[0] : q < 0.66 ? P[1] : P[2]);
      });
      return p;
    });
  }
  function frost(f) { // onde de froid : un cristal de la crête (période 12) et son voile
    return bake('fr' + f, () => {
      const p = new Paint(12, 34, 0, 14), h = [12, 9, 11][f];
      for (let x = 0; x < 12; x++) { const e = Math.abs(x + 0.5 - 6) / 6, top = Math.round(-h * (1 - e) + 1); for (let y = top; y < 3; y++) p.set(x, y, y < top + 2 ? '#ffffff' : x < 6 ? ICE[5] : ICE[4]); p.set(x, 3, ICE[5]); p.set(x, 4, ICE[4]); for (let y = 5; y < 19; y++) if (bayer(x, y) > (y - 5) / 14) p.glow(x, y, ICE[3], 150 - y * 5); }
      return p;
    });
  }
  function gem(big, f) { // cristal d'expérience qui tourne (8 images)
    return bake('ge' + big + f, () => {
      const h = big ? 11 : 7, w = (big ? 8 : 5) * (0.35 + 0.65 * Math.abs(Math.cos(f / 8 * Math.PI))), R = tones('#5dff8a'), p = new Paint(h * 2 + 8, h * 2 + 8);
      p.shape(poly([[0, -h], [w, -h * 0.2], [0, h], [-w, -h * 0.2]]), (x, y, d, L) => (d < 1.1 ? (L > 0 ? '#ffffff' : R[4]) : y < -h * 0.2 ? (x < 0 ? '#ffffff' : R[5]) : x < 0 ? R[4] : R[3]));
      return p.halo(R[4], [90, 36]);
    });
  }

  // ----- Trompe-la-mort -----
  // La soucoupe d'origine, mêmes couleurs, mêmes feux : jante bombée, coupole, et le motif du skin.
  function saucer(id, q24, rush, D) {
    return bake('so' + [id, q24, rush], () => {
      const p = new Paint(64, 64), r = 28, Q = TAU / D.lights, ph = q24 / 24 * Q, trail = rush / 5 * D.trail, step = D.bulbs ? TAU / D.bulbs : 0;
      const lamp = (a) => { if (step) a = Math.round(a / step) * step; for (let k = 0; k < D.lights; k++) { const da = mod(k * Q + ph - a, TAU), w = step ? step / 2 : 0.13; if (da < w || da > TAU - w) return 3; if (da < trail) return da < trail / 2 ? 2 : 1; } return 0; };
      const skull = (X, Y) => { // tête de mort : crâne, orbites, nez, dents
        const top = Math.hypot(X / 9.6, (Y + 1.5) / 8.4) < 1, jaw = Math.abs(X) < 5.6 && Y > 4 && Y < 10.5;
        if (!top && !jaw) return null;
        for (const s of [-1, 1]) { const e = Math.hypot((X - s * 4.1) / 2.9, (Y - 0.6) / 3.1); if (e < 1) return e < 0.4 && rush >= 5 ? '#4dc8ff' : '#280a26'; }
        if (Math.abs(X) < 1.3 - (Y < 4.2 ? 0.6 : 0) && Y > 3 && Y < 5.4) return '#280a26';
        if (Y > 6.8 && (Math.abs(X) < 0.6 || Math.abs(Math.abs(X) - 2.8) < 0.6)) return '#381730';
        return lit(X / 9, Y / 8) > -0.35 ? '#ffffff' : '#d8c4e6';
      };
      p.shape(circle(0, 0, r), (x, y, d, L) => {
        const X = x + 0.5, Y = y + 0.5, l = Math.hypot(X, Y), a = Math.atan2(Y, X), hi = L > 0.45, lo = L < -0.45, on = lamp(a);
        if (id === 'vinyle') {
          if (d < 1.5) return hi ? '#c8d4ec' : lo ? '#4a5670' : '#7a869e';
          if (l < 1.6) return '#000000';
          if (l < 9) return l > 7.9 ? '#ffd0a0' : l > 6 && l < 6.8 ? '#d0500c' : L > 0.3 && l > 4 ? '#ffa050' : '#ff7a1a';
          if (l < 10.2) return '#000000';
          const g = Math.floor(l) % 3 === 0; // sillons, balayés par les deux reflets
          return on === 3 ? (g ? '#c8d4ec' : '#ffffff') : on === 2 ? (g ? '#5a6a90' : '#c8d4ec') : on === 1 ? (g ? '#2a3350' : '#7f8fb2') : g ? '#3a4560' : '#141420';
        }
        if (id === 'hublots') {
          if (d < 1.2) return '#6a3e1a';
          if (l < 11) { if (l > 9.8) return '#c8780c'; const n = Math.hypot(X + 3.4, Y + 3.8); return n < 2.6 ? '#ffffff' : L > 0.35 && l > 6 ? '#ffe08a' : L < -0.5 && l > 7 ? '#e08a10' : '#ffb02e'; }
          const ba = Math.round(a / step) * step, bd = Math.hypot(X - Math.cos(ba) * 20, Y - Math.sin(ba) * 20);
          if (bd < 4) return bd > 2.9 ? '#6a3e1a' : on === 3 ? '#ffffff' : on === 2 ? '#ffe08a' : on === 1 ? '#ffb02e' : bd < 1.3 ? '#fff4d8' : '#c8a878';
          if (d < 3) return hi ? '#ffffff' : lo ? '#c8b48c' : '#ecdcb8';
          return hi ? '#ffffff' : lo ? '#e2d2ac' : '#fbf4e6';
        }
        if (d < 1) return '#280a26';
        if (d < 5) return hi && d < 2.4 ? '#ffc0ee' : lo && d > 3 ? '#c23f9c' : '#ff6bd5';
        if (l > 15.6) { // jante sombre où courent les feux
          if (d < 5.9 || l < 16.4) return '#280a26';
          if (on) return on === 3 ? '#ffffff' : on === 2 ? '#a6e4ff' : '#4dc8ff';
          return mod(a, TAU / 16) * l < 1.1 ? '#4a1c3e' : L > 0.4 ? '#96487e' : '#73305f';
        }
        if (l > 13.2) return hi ? '#d2f2ff' : lo ? '#2a8ec8' : '#4dc8ff';
        if (l > 12.4) return '#1a0a1c';
        return skull(X, Y) || (L > 0.6 && l > 9.4 && l < 11 ? '#a6e4ff' : '#381730');
      });
      return p.outline('#12040f').halo(id === 'crane' ? '#ff6bd5' : id === 'vinyle' ? '#7f8fb2' : '#ffd27a', [70, 30]);
    });
  }

  // ----- Skins -----
  // Sprite d'origine affiné : contours redessinés par Scale3x (les marches deviennent des pentes), puis lumière du haut à gauche
  // sur chaque aplat : arête claire côté lumière, ombre de l'autre côté, sans changer une couleur de fond.
  function refine(key, src, glow) {
    return bake('rf' + key, () => {
      const w = src.width, h = src.height, D = new Uint32Array(src.getContext('2d').getImageData(0, 0, w, h).data.buffer), P = 4;
      const E = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : D[y * w + x]);
      const p = new Paint(w * 3 + P * 2, h * 3 + P * 2, 0, 0), W = p.w, d = p.d;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const a = E(x - 1, y - 1), b = E(x, y - 1), c = E(x + 1, y - 1), dd = E(x - 1, y), e = E(x, y), f = E(x + 1, y), g = E(x - 1, y + 1), i = E(x, y + 1), j = E(x + 1, y + 1);
        let o = [e, e, e, e, e, e, e, e, e];
        if (b !== i && dd !== f) o = [dd === b ? dd : e, (dd === b && e !== c) || (b === f && e !== a) ? b : e, b === f ? f : e, (dd === b && e !== g) || (dd === i && e !== a) ? dd : e, e, (b === f && e !== j) || (i === f && e !== c) ? f : e, dd === i ? dd : e, (dd === i && e !== j) || (i === f && e !== g) ? i : e, i === f ? f : e];
        for (let k = 0; k < 9; k++) d[(P + y * 3 + (k / 3 | 0)) * W + P + x * 3 + k % 3] = o[k];
      }
      const s = d.slice(), un = (v) => [v & 255, v >> 8 & 255, v >> 16 & 255], pk = (c) => (0xff000000 | c[2] << 16 | c[1] << 8 | c[0]) >>> 0;
      for (let y = 1; y < p.h - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x, v = s[i]; if (!v) continue;
        const up = s[i - W], le = s[i - 1], dn = s[i + W], ri = s[i + 1], c = un(v), lum = c[0] + c[1] + c[2];
        let k = 0;
        if (!up || !le) k = 0.45; else if (!dn || !ri) k = -0.38; else if (up !== v && le !== v) k = 0.25; else if (dn !== v && ri !== v) k = -0.2;
        else if (lum > 150 && y % 6 === 0 && s[i - 2] === v && s[i + 2] === v && s[i - W * 2] === v && s[i + W * 2] === v) k = -0.16; // lignes de panneaux dans les grands aplats
        if (k) d[i] = pk(c.map((q) => Math.round(k > 0 ? q + (255 - q) * k : q * (1 + k))));
      }
      p.ox = P + w * 3 / 2; p.oy = P + h * 3 / 2;
      return p.halo(glow, [70, 28]);
    });
  }
  function jet(cols, w, f) { // flamme d'un réacteur de skin, vers le bas
    return bake('jt' + cols.join() + w + f, () => {
      const L = cols.length * 3 - [0, 3, 5, 2][f], p = new Paint(w + 6, L + 6, (w + 6) >> 1, 1);
      for (let y = 0; y < L; y++) { const q = y / L, e = w / 2 * (1 - q * q * 0.8); for (let x = -Math.ceil(e); x < e; x++) p.set(x, y, Math.abs(x + 0.5) < e * 0.45 && q < 0.45 ? '#ffffff' : cols[Math.min(cols.length - 1, 1 + Math.floor(q * (cols.length - 1)))]); }
      return p.halo(cols[2], [70]);
    });
  }

  // ----- Ennemis du monde 4 -----
  const BONE = ['#2a2418', '#4e4532', '#7c6f54', '#a89a7a', '#d2c6a4', '#f0e8ce', '#ffffff'];
  function berger(look, shut, mode) { // lune bergère : raviolo cratérisé, bourrelet équatorial lumineux, œil doré
    return bake('be' + [look, shut, mode], () => {
      const p = new Paint(84, 50), C = mode === 'ice' ? ICE : BONE, Y = tones(mode === 'ice' ? '#8ec5ff' : '#ffe14d'), craters = [[-13, -8, 4], [8, -10, 3], [15, -4, 2.4], [-3, -12, 2], [-16, 8, 3], [10, 10, 3.4], [-4, 12, 2.2]];
      const body = (x, y) => { const X = x / 27, V = y / 17, l = Math.hypot(X, V) || 1e-6; return [(l - 1) * 17, X / l, V / l]; }; body.box = [-27, -17, 27, 17];
      p.shape(body, (x, y, d, L, s) => {
        if (mode === 'flash') return '#ffffff';
        if (d < 1.6) return L > 0.2 ? C[6] : L > -0.4 ? C[4] : C[2];
        let v = 2.6 + L * (1 - d / 17) * 2.2 + (bayer(x, y) - 0.5) * 0.9 + (smoothNoise(x * 0.18, y * 0.18, 6) - 0.5) * 1.2;
        for (const [a, b, r] of craters) { const l = Math.hypot(x - a, y - b); if (l < r) v = (x - a) + (y - b) < 0 ? 0.8 : 2; else if (l < r + 1.2 && (x - a) + (y - b) > 0) v = 5; }
        return C[Math.max(0, Math.min(5, Math.round(v)))];
      });
      if (mode === 'flash') return p.halo('#ffffff', [120, 50]);
      p.shape(poly([[-36, 0], [-28, -4], [28, -4], [36, 0], [28, 4], [-28, 4]]), (x, y) => (y < -2 ? C[6] : y < 0 ? C[5] : y < 2 ? C[3] : C[1])); // bourrelet
      p.shape(poly([[-9, 0], [-5, -6], [5, -6], [9, 0], [5, 6], [-5, 6]]), (x, y, d, L) => (d < 1.4 ? (L > 0 ? C[6] : C[2]) : '#14061c'));
      if (!shut) { const lx = (look % 3 - 1) * 2.6, ly = (Math.floor(look / 3) - 1) * 1.6; p.shape(circle(lx, ly, 3), (x, y, d) => (d > 1.6 ? '#ffffff' : Y[4])); } else p.line(-4, 0, 4, 0, C[3]);
      return p.outline().halo(Y[4], [40]);
    });
  }
  function slinger(look, mode, charge) { // Frondeur : noyau en fusion dans un berceau d'acier
    return bake('sl' + [look, mode, charge], () => {
      const p = new Paint(48, 48), R = mode === 'ice' ? ICE : HOT;
      p.shape(circle(0, 0, 14), (x, y, d, L) => {
        if (mode === 'flash') return '#ffffff';
        if (d < 1.8) return L > 0.1 ? R[5] : R[4];
        const a = Math.atan2(y + 0.5, x + 0.5);
        if (d < 5) return mod(a + 0.2, TAU / 6) < 0.4 ? S[6] : L > 0.2 ? S[4] : S[2]; // griffes d'acier
        if (d < 6) return S[0];
        const n = smoothNoise(x * 0.35 + 3, y * 0.35, 2); return n > 0.62 - charge * 0.12 ? R[4 + (n > 0.78 - charge * 0.15 ? 1 : 0)] : n > 0.4 ? R[3] : R[2];
      });
      if (mode !== 'flash') { const lx = (look % 3 - 1) * 2.4, ly = (Math.floor(look / 3) - 1) * 2.4; p.shape(circle(lx, ly, 4.4), (x, y, d) => (d > 2.6 ? '#ffffff' : d > 1.2 ? '#ffe14d' : '#14061c')); }
      return p.outline().halo(R[4], [70, 28]);
    });
  }
  function comet(r, f) { // tête de comète : noyau blanc, coma en couches tramées
    return bake('co' + r + f, () => {
      const p = new Paint(r * 2 + 12, r * 2 + 12);
      p.shape(circle(0, 0, r), (x, y, d) => { const l = Math.hypot(x + 0.5 + r * 0.12, y + 0.5 + r * 0.12) / r + (smoothNoise(x * 0.3 + f * 2, y * 0.3, 9) - 0.5) * 0.22; return l < 0.36 ? '#ffffff' : l < 0.52 ? ICE[5] : l < 0.74 + (bayer(x, y) - 0.5) * 0.14 ? ICE[4] : ICE[3]; });
      return p.halo(ICE[3], [150, 90, 40]);
    });
  }

  // Le plus courant du monde 4, peint d'avance avec les boss (BOSS4HD.warm).
  B.extra.push(() => {
    const L = [], n = (k) => Array.from({ length: k }, (_, i) => i);
    n(4).forEach((f) => ['#3af2ff', '#ff3d6e'].forEach((c) => L.push(() => orb(c, 7, f))));
    n(6).forEach((v) => L.push(() => shard(v))); n(6).forEach((f) => L.push(() => fireball(GAS, f)));
    n(POP_N).forEach((f) => ['#5dff8a', '#3af2ff', '#ffe14d', '#9fd8ff', '#ff9a1e'].forEach((c) => [false, true].forEach((b) => L.push(() => pop(c, b, f)))));
    n(PUFF_N).forEach((k) => n(4).forEach((v) => L.push(() => puff(k, v))));
    [['big', 10], ['mid', 7], ['small', 4.5]].forEach(([, r]) => [0, 1, 2].forEach((s) => n(ICE_N).forEach((f) => L.push(() => ice(r, Math.round(r * 3), s, f)))));
    return L;
  });
  // ---- Rendu rétro : un dessin fin ramené aux deux tiers, dans la palette courte du jeu d'origine ----
  // Chaque pixel prend la couleur la plus présente (les vives comptent double : liserés et lampes restent), sans trame ni
  // petit détail sombre ; pas de contour noir ; plus de lueur translucide, c'est le halo de l'image qui la donne. Palette fixe : les images d'une animation s'accordent.
  const RETRO_PAL = ['#04050d', '#14061c', '#131938', '#2e3c76', '#5f74b0', '#9db2e2', '#ffffff', '#3af2ff', '#0a86b8', '#ff3fa4', '#9a1e66',
    '#ff3d6e', '#8e1438', '#ff9a1e', '#a84a08', '#5c2c08', '#ffe14d', '#8a6a10', '#c07bff', '#5a2aa0', '#5dff8a', '#1e8a44', '#17472a',
    '#8ec5ff', '#2a5aa0', '#ffd0e6', '#8a96ff', '#2c348a', '#e6dcc2', '#8c7d62'].map((h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; });
  // Teinte sombre → vive, pour le bord des vaisseaux et des ennemis.
  const RETRO_RIM = new Map([['#0a86b8', '#3af2ff'], ['#9a1e66', '#ff3fa4'], ['#8e1438', '#ff3d6e'], ['#a84a08', '#ff9a1e'], ['#8a6a10', '#ffe14d'], ['#5a2aa0', '#c07bff'], ['#1e8a44', '#5dff8a'], ['#17472a', '#5dff8a'], ['#2a5aa0', '#8ec5ff'], ['#2c348a', '#8a96ff'], ['#8c7d62', '#e6dcc2']]
    .map((p) => p.map((h) => { const n = parseInt(h.slice(1), 16); return RETRO_PAL.findIndex(([r, g, b]) => (r << 16 | g << 8 | b) === n); })));
  const retroW = RETRO_PAL.map(([r, g, b]) => 1 + Math.max(r, g, b) / 255 * 0.9), retroNear = new Map(), retroCache = new WeakMap();
  function nearest(r, g, b) { // écart « redmean », proche de l'œil
    const id = r << 16 | g << 8 | b; let k = retroNear.get(id);
    if (k === undefined) {
      let best = Infinity;
      RETRO_PAL.forEach(([R, G, B], i) => { if (R === 0xe6 && (r < b + 14 || g > r)) return; const m = (r + R) / 2, d = (2 + m / 256) * (r - R) ** 2 + 4 * (g - G) ** 2 + (2 + (255 - m) / 256) * (b - B) ** 2; if (d < best) { best = d; k = i; } });
      retroNear.set(id, k);
    }
    return k;
  }
  function retro(im) {
    let c = retroCache.get(im);
    if (c) return c;
    const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, ox = im.ox || 0, oy = im.oy || 0;
    c = document.createElement('canvas'); c.ox = Math.round(ox * 2 / 3); c.oy = Math.round(oy * 2 / 3);
    const sx = ox - c.ox * 1.5, sy = oy - c.oy * 1.5; // l'ancre tombe sur un bord de pixel
    const W = c.width = Math.max(1, Math.ceil((w - sx) / 1.5)), H = c.height = Math.max(1, Math.ceil((h - sy) / 1.5)), g = c.getContext('2d');
    retroCache.set(im, c);
    let src;
    try { const t = document.createElement('canvas'); t.width = w; t.height = h; const q = t.getContext('2d', { willReadFrequently: true }); q.drawImage(im, 0, 0); src = q.getImageData(0, 0, w, h).data; } catch (e) { g.drawImage(im, 0, 0, W, H); return c; }
    const neon = !im.ox && !im.oy; // vaisseaux, ennemis et drones (images de hd/) : bord vif, comme les sprites d'origine
    if (!neon) { // contour noir des dessins peints (INK) : retiré
      const gone = [], clear = (i, j) => i < 0 || j < 0 || i >= w || j >= h || !src[(j * w + i) * 4 + 3];
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (j * w + i) * 4; if (src[k + 3] === 255 && src[k] === 4 && src[k + 1] === 5 && src[k + 2] === 13 && (clear(i - 1, j) || clear(i + 1, j) || clear(i, j - 1) || clear(i, j + 1))) gone.push(k + 3); }
      for (const k of gone) src[k] = 0;
    }
    const N = RETRO_PAL.length, votes = new Float32Array(N), out = new Int8Array(W * H).fill(-1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const x0 = sx + x * 1.5, y0 = sy + y * 1.5; let solid = 0;
      votes.fill(0);
      for (let j = Math.max(0, Math.floor(y0)); j < Math.min(h, y0 + 1.5); j++) for (let i = Math.max(0, Math.floor(x0)); i < Math.min(w, x0 + 1.5); i++) {
        const k = (j * w + i) * 4; if (src[k + 3] < 200) continue;
        const a = (Math.min(i + 1, x0 + 1.5) - Math.max(i, x0)) * (Math.min(j + 1, y0 + 1.5) - Math.max(j, y0)), n = nearest(src[k], src[k + 1], src[k + 2]);
        solid += a; votes[n] += a * retroW[n];
      }
      if (solid < 1) continue;
      let b = 0; for (let n = 1; n < N; n++) if (votes[n] > votes[b]) b = n;
      out[y * W + x] = b;
    }
    const at = (o, x, y) => (x < 0 || y < 0 || x >= W || y >= H ? -1 : o[y * W + x]), flat = out.slice(), cnt = new Uint8Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { // petits détails sombres (joints, rivets, trame) fondus dans l'aplat voisin
      const v = out[y * W + x]; if (v < 0 || retroW[v] > 1.8) continue;
      cnt.fill(0); let best = v; const alone = at(out, x - 1, y) !== v && at(out, x + 1, y) !== v && at(out, x, y - 1) !== v && at(out, x, y + 1) !== v; // damier de trame
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const q = at(out, x + i, y + j); if (q >= 0 && (i || j)) cnt[q] += 1; }
      if (alone) cnt[v] = 0; else if (cnt[v] > 2) continue;
      for (let n = 0; n < N; n++) if (cnt[n] > cnt[best]) best = n;
      if (!alone || best < v || cnt[best] > 4) flat[y * W + x] = best;
    }
    const edge = (o, x, y) => at(o, x - 1, y) < 0 || at(o, x + 1, y) < 0 || at(o, x, y - 1) < 0 || at(o, x, y + 1) < 0;
    let bare = flat;
    if (neon) for (const lim of [3, 2]) { const o = bare; bare = o.slice(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (o[y * W + x] >= 0 && o[y * W + x] < lim && edge(o, x, y)) bare[y * W + x] = -1; } // pas de contour noir : la forme touche son halo
    const d = g.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = bare[y * W + x]; if (v < 0) continue;
      if (neon && RETRO_RIM.has(v) && edge(bare, x, y)) v = RETRO_RIM.get(v);
      const [r, gg, b] = RETRO_PAL[v]; d.data.set([r, gg, b, 255], (y * W + x) * 4);
    }
    g.putImageData(d, 0, 0);
    return c;
  }

  return { tones, ICE, GAS, HOT, BEAM_L, BEAM_G, ICE_N, POP_N, PUFF_N, retro, beam, burst, ice, shard, orb, bolt, fireball, stone, bubble, blast, pop, puff, frost, gem, saucer, refine, jet, berger, slinger, comet, noise };
})();
