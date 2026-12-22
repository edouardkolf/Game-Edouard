// Boss du monde 4 en HD (essai) : la Broyeuse, ses sondes, la Torchère et ses trois modules, redessinés en néon pixel
// sur une grille trois fois plus fine que celle du jeu (1 pixel = 2/3 d'unité). Chargé avant game.js, qui appelle `BOSS4HD`.
// Tout est peint pixel par pixel, sans anticrénelage, dans des images gardées en cache ; en jeu, il ne reste que des copies d'images.
// Principe : une ligne néon vive de 1 à 2 pixels par machine (ambre, ou la couleur du module), des aciers bleu nuit dessous,
// lumière en haut à gauche, et des masses épaisses (dents, rayures, œil) pour rester lisible de loin.
window.BOSS4HD = (() => {
  'use strict';
  // Dégradés, du plus sombre au plus clair.
  const RAMP = {
    steel: ['#070a18', '#131938', '#1f2957', '#2e3c76', '#425499', '#5f74b0', '#9db2e2', '#e6f0ff'],
    amber: ['#2e1405', '#5c2c08', '#9a4e0c', '#e07c12', '#ffab24', '#ffd467', '#fff4d0'],
    red: ['#2e0614', '#5c0c26', '#98163a', '#dc2850', '#ff3d6e', '#ff8fab', '#ffe4ec'],
    yellow: ['#2c2206', '#574409', '#907214', '#d0a81c', '#ffe14d', '#fff08e', '#fffbe0'],
    pink: ['#2e0618', '#5c0c30', '#981648', '#d8265c', '#ff3d78', '#ff8fb4', '#ffe4ee'],
    green: ['#0a2010', '#16401c', '#28682c', '#46983f', '#78d05c', '#b4f08c', '#efffd8'],
    indigo: ['#0c0a34', '#1c1a62', '#34349e', '#5458e0', '#7f8cff', '#b9c4ff', '#ffffff'],
    cyan: ['#04182a', '#083454', '#0a5a86', '#0a92c4', '#3af2ff', '#a4faff', '#ffffff'],
  };
  const INK = '#04050d';
  const packed = new Map();
  const pack = (h) => { let v = packed.get(h); if (v === undefined) { const n = parseInt(h.slice(1), 16); v = (0xff000000 | (n & 255) << 16 | (n >> 8 & 255) << 8 | n >> 16) >>> 0; packed.set(h, v); } return v; };
  const TAU = Math.PI * 2;
  const mod = (a, n) => ((a % n) + n) % n;
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const bayer = (x, y) => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;

  // Formes : (x, y) → [distance signée (négative dedans), normale x, normale y].
  // `box` : le rectangle qui les contient, pour ne parcourir que lui.
  const boxed = (f, x0, y0, x1, y1) => { f.box = [x0, y0, x1, y1]; return f; };
  const circle = (cx, cy, r) => boxed((x, y) => { const dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1; return [l - r, dx / l, dy / l]; }, cx - r, cy - r, cx + r, cy + r);
  const poly = (P) => boxed((x, y) => {
    let best = Infinity, bx = 0, by = 0, inside = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const [ax, ay] = P[j], [cx, cy] = P[i], ex = cx - ax, ey = cy - ay;
      const u = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
      const dx = x - ax - ex * u, dy = y - ay - ey * u, d = dx * dx + dy * dy;
      if (d < best) { best = d; bx = dx; by = dy; }
      if ((ay > y) !== (cy > y) && x < (cx - ax) * (y - ay) / (cy - ay) + ax) inside = !inside;
    }
    const l = Math.sqrt(best) || 1e-6, s = inside ? -1 : 1;
    return [s * l, s * bx / l, s * by / l];
  }, Math.min(...P.map((q) => q[0])), Math.min(...P.map((q) => q[1])), Math.max(...P.map((q) => q[0])), Math.max(...P.map((q) => q[1])));
  const box = (x, y, w, h, c = 0) => poly(c ? [[x + c, y], [x + w - c, y], [x + w, y + c], [x + w, y + h - c], [x + w - c, y + h], [x + c, y + h], [x, y + h - c], [x, y + c]] : [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
  const lit = (nx, ny) => -(nx + ny) * 0.7071; // 1 : face à la lumière (haut gauche)

  // Toile de peinture : pixels entiers, origine au point d'ancrage (ox, oy).
  class Paint {
    constructor(w, h, ox = w >> 1, oy = h >> 1) { this.w = w; this.h = h; this.ox = ox; this.oy = oy; this.d = new Uint32Array(w * h); }
    set(x, y, c) { x = Math.floor(x) + this.ox; y = Math.floor(y) + this.oy; if (c && x >= 0 && y >= 0 && x < this.w && y < this.h) this.d[y * this.w + x] = pack(c); }
    glow(x, y, c, a) { x = Math.floor(x) + this.ox; y = Math.floor(y) + this.oy; const i = y * this.w + x; if (c && x >= 0 && y >= 0 && x < this.w && y < this.h && !this.d[i]) this.d[i] = ((pack(c) & 0xffffff) | a << 24) >>> 0; } // pixel translucide, seulement là où rien n'est peint
    halo(c, alphas) { for (const a of alphas) { const src = this.d.slice(), w = this.w; for (let y = 0; y < this.h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!src[i] && ((x && src[i - 1]) || (x < w - 1 && src[i + 1]) || (y && src[i - w]) || (y < this.h - 1 && src[i + w]))) this.d[i] = ((pack(c) & 0xffffff) | a << 24) >>> 0; } } return this; } // lueur : une couche par valeur d'alpha
    has(x, y) { x += this.ox; y += this.oy; return x >= 0 && y >= 0 && x < this.w && y < this.h && this.d[y * this.w + x] !== 0; }
    each([bx0, by0, bx1, by1], fn) {
      const x0 = Math.max(-this.ox, Math.floor(bx0) - 1), x1 = Math.min(this.w - this.ox, Math.ceil(bx1) + 1), y0 = Math.max(-this.oy, Math.floor(by0) - 1), y1 = Math.min(this.h - this.oy, Math.ceil(by1) + 1);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) fn(x, y);
    }
    shape(sd, paint) { this.each(sd.box, (x, y) => { const s = sd(x + 0.5, y + 0.5); if (s[0] < 0) this.set(x, y, paint(x, y, -s[0], lit(s[1], s[2]), s)); }); return this; }
    // Tôle : liseré (rim : dégradé de couleur, rw pixels), chanfrein éclairé, fond uni ou texture ; thick : tranche visible dessous.
    plate(sd, { ramp = RAMP.steel, base = 2, rim = null, rw = 1, bevel = 2, tex = null, thick = 0, side = null } = {}) {
      const [a, b, c, d] = sd.box;
      this.each([a, b, c, d + thick], (x, y) => {
        const s = sd(x + 0.5, y + 0.5);
        if (s[0] >= 0) {
          for (let k = 1; k <= thick; k++) if (sd(x + 0.5, y + 0.5 - k)[0] < 0) { this.set(x, y, side ? side(x, y, k) : RAMP.steel[k > thick - 2 ? 0 : 1]); break; }
          return;
        }
        const d = -s[0], L = lit(s[1], s[2]);
        if (rim && d < rw) this.set(x, y, L > 0.55 ? rim[5] : L > -0.35 ? rim[4] : rim[3]);
        else if (d < (rim ? rw : 0) + bevel) this.set(x, y, ramp[Math.max(0, base + (L > 0.3 ? 2 : L > -0.3 ? 1 : -1))]);
        else this.set(x, y, (tex && tex(x, y, d)) || ramp[base]);
      });
      return this;
    }
    // Ombre portée sur ce qui est déjà peint.
    shadow(sd, dx = 2, dy = 3) { const [a, b, c, d] = sd.box; this.each([a + dx, b + dy, c + dx, d + dy], (x, y) => { if (sd(x + 0.5 - dx, y + 0.5 - dy)[0] < 0 && this.has(x, y)) { const i = (y + this.oy) * this.w + x + this.ox, c = this.d[i]; this.d[i] = (0xff000000 | (c >> 1 & 0x7f7f7f)) >>> 0; } }); return this; }
    sphere(cx, cy, r, ramp, lo = 1, hi = ramp.length - 2) {
      this.shape(circle(cx, cy, r), (x, y) => { const nx = (x + 0.5 - cx) / r, ny = (y + 0.5 - cy) / r, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), v = Math.max(0, -nx * 0.5 - ny * 0.6 + nz * 0.62); return ramp[Math.min(hi, lo + Math.floor(v * (hi - lo + 0.6) + (bayer(x, y) - 0.5) * 0.5))]; });
      const h = Math.max(1, Math.round(r / 5)); for (let i = 0; i < h; i++) this.set(cx - r * 0.45 + i, cy - r * 0.5, '#ffffff');
      return this;
    }
    // Cylindre couché entre deux points, éclairé en long.
    tube(x0, y0, x1, y1, r, ramp = RAMP.steel, lo = 1, hi = 6, band = null) {
      const L = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / L, uy = (y1 - y0) / L; let nx = -uy, ny = ux; if (lit(nx, ny) < 0) { nx = -nx; ny = -ny; }
      this.each([Math.min(x0, x1) - r, Math.min(y0, y1) - r, Math.max(x0, x1) + r, Math.max(y0, y1) + r], (x, y) => {
        const px = x + 0.5 - x0, py = y + 0.5 - y0, u = px * ux + py * uy, v = px * nx + py * ny;
        if (u < 0 || u > L || Math.abs(v) > r) return;
        const q = v / r, s = Math.max(0, 1 - Math.abs(q - 0.35) * 1.15), c = band && band(u, q);
        this.set(x, y, c || ramp[Math.min(hi, lo + Math.floor(s * (hi - lo + 0.99)))]);
      });
      return this;
    }
    line(x0, y0, x1, y1, c, w = 1) {
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
      for (let i = 0; i <= n; i++) { const x = Math.round(x0 + (x1 - x0) * i / n), y = Math.round(y0 + (y1 - y0) * i / n); for (let a = 0; a < w; a++) for (let b = 0; b < w; b++) this.set(x + a, y + b, c); }
      return this;
    }
    rect(x, y, w, h, c) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, typeof c === 'function' ? c(i, j) : c); return this; }
    ring(cx, cy, r, n, fn) { for (let k = 0; k < n; k++) { const a = k / n * TAU, c = fn(k, a); if (c) this.set(Math.round(cx + Math.cos(a) * r - 0.5), Math.round(cy + Math.sin(a) * r - 0.5), c); } return this; }
    lamp(x, y, ramp, on = true) { this.rect(x - 1, y, 3, 1, ramp[on ? 4 : 2]); this.rect(x, y - 1, 1, 3, ramp[on ? 4 : 2]); this.set(x, y, on ? '#ffffff' : ramp[3]); return this; }
    outline(c = INK) { const src = this.d.slice(), v = pack(c); for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) { const i = y * this.w + x; if (src[i]) continue; if ((x && src[i - 1]) || (x < this.w - 1 && src[i + 1]) || (y && src[i - this.w]) || (y < this.h - 1 && src[i + this.w])) this.d[i] = v; } return this; }
    done() {
      const c = document.createElement('canvas'); c.width = this.w; c.height = this.h; c.ox = this.ox; c.oy = this.oy;
      const g = c.getContext('2d'), im = g.createImageData(this.w, this.h); new Uint32Array(im.data.buffer).set(this.d); g.putImageData(im, 0, 0); return c;
    }
  }
  const cache = new Map();
  const bake = (key, make) => { let c = cache.get(key); if (!c) { c = make().done(); cache.set(key, c); } return c; };
  const S = RAMP.steel, C = RAMP.cyan;
  // État d'un boss : false (ambre), true (en rage, rouge), 'broyeuse' ou 'torchere' (surcharge : la couleur propre à chacun).
  const acc = (st) => (st === 'broyeuse' ? RAMP.cyan : st === 'torchere' ? RAMP.indigo : st ? RAMP.red : RAMP.amber);
  const heart = (st) => (st === 'torchere' ? RAMP.indigo : st ? RAMP.red : RAMP.cyan); // cœur de la Torchère
  const gas = (st) => (st === 'torchere' ? RAMP.indigo : st ? RAMP.red : RAMP.green); // sa flamme
  // Grandes tôles soudées : joints fins, jamais décalés d'un rang à l'autre (sinon on lit un mur de briques), quelques trappes.
  const panels = (pw, ph, base = 2, ox = 0, oy = 0) => (x, y) => {
    const px = mod(x + ox, pw), row = Math.floor((y + oy) / ph), col = Math.floor((x + ox) / pw), py = mod(y + oy, ph), h = mod(col * 5 + row * 3, 7);
    if (!px || (!py && h % 3)) return S[base - 1];
    if (h === 2 && px > 3 && px < pw - 3 && py > 2 && py < ph - 2) return py % 2 ? S[base - 1] : S[base + 1]; // grille d'aération
    return px === 2 && py === 2 ? S[base + 2] : S[base];
  };
  const stripes = (R, w = 4, dk = '#151022') => (x, y) => (mod(x + y, w * 2) < w ? null : dk) || R[4];

  // ----- Broyeuse -----
  // Arrière : berceau, deux réacteurs, vérins et pinces. Couronne de douze dents en crochet, tricône de forage qui tourne
  // à l'envers, œil à paupières d'acier.
  const TEETH = 12, CROWN_F = 10, CONE_F = 20;
  function grinderBack(rage) {
    return bake('gb' + rage, () => {
      const p = new Paint(150, 150, 75, 70), A = acc(rage);
      for (const s of [-1, 1]) { // bras : épaule, vérin, coude, griffe
        const sh = [s * 38, 20], el = [s * 50, 44], tip = [s * 25, 64];
        p.tube(s * 30, 26, s * 42, 46, 2.5, S, 2, 7);
        p.tube(sh[0], sh[1], el[0], el[1], 6, S, 1, 5, (u) => (u > 11 && u < 14 ? A[3] : null));
        p.plate(poly([[el[0] - s * 7, el[1] - 4], [el[0] + s * 6, el[1] - 3], [el[0] + s * 3, el[1] + 12], [tip[0] + s * 6, tip[1] + 3], [tip[0] - s * 2, tip[1] + 1], [tip[0] + s * 3, tip[1] - 5], [el[0] - s * 7, el[1] + 8]]), { rim: A, rw: 1.4, bevel: 1.5, base: 3 });
        p.sphere(el[0], el[1], 5.5, A, 1, 5); p.sphere(el[0], el[1], 2.2, S, 0, 3);
        p.shape(poly([[tip[0] - s * 5, tip[1] + 3], [tip[0] + s * 6, tip[1] + 3], [tip[0] + s * 5, tip[1] - 5], [tip[0] - s * 1, tip[1] - 3]]), (x, y, d, L) => (L > 0.2 ? '#ffffff' : d > 1.2 ? A[5] : A[4])); // pointe chauffée
      }
      for (const s of [-1, 1]) { // réacteurs
        p.plate(poly([[s * 30, -36], [s * 44, -40], [s * 53, -28], [s * 54, -2], [s * 48, 14], [s * 34, 14]]), { rim: A, rw: 1.6, base: 2, tex: panels(17, 16, 2, 3, 0) });
        p.rect(s * 44 - 6, -46, 12, 7, (i, j) => (j === 0 ? S[6] : i < 3 ? S[5] : i > 9 ? S[2] : S[4])); p.rect(s * 44 - 4, -47, 8, 2, C[3]);
        for (let k = 0; k < 4; k++) p.rect(s * 48 - 2, -22 + k * 5, 4, 2, k % 2 ? A[3] : A[4]); // ouïes lumineuses
        p.lamp(s * 48, 5, s < 0 ? RAMP.red : RAMP.green);
      }
      // berceau derrière la couronne, avec la cabine éteinte et le gyrophare
      p.plate(poly([[-24, -53], [24, -53], [34, -41], [34, -20], [-34, -20], [-34, -41]]), { rim: A, rw: 1.8, base: 2, tex: (x, y) => (y > -50 && y < -45 && Math.abs(x) < 20 ? stripes(A, 4)(x, y) : panels(18, 15, 2, 9, 3)(x, y)) });
      p.rect(-5, -58, 10, 5, (i, j) => (j === 0 ? S[6] : S[3]));
      for (const s of [-1, 1]) { p.line(s * 19, -54, s * 22, -61, S[5]); p.set(s * 22, -62, A[5]); }
      return p.outline();
    });
  }
  function grinderCrown(f, rage) {
    return bake('gc' + f + rage, () => {
      const p = new Paint(104, 104), A = acc(rage), a0 = f / CROWN_F * TAU / TEETH;
      for (let k = 0; k < TEETH; k++) { // dents en crochet, tranchant clair côté coupe
        const a = a0 + k / TEETH * TAU, at = (r, o) => [Math.cos(a + o) * r, Math.sin(a + o) * r];
        p.shape(poly([at(36, -0.2), at(41, -0.17), at(50, 0.1), at(43, 0.17), at(36, 0.2)]), (x, y, d, L, s) => {
          const edge = s[1] * -Math.sin(a) + s[2] * Math.cos(a), r = Math.hypot(x, y);
          if (r > 46.5) return '#ffffff';
          return edge > 0.3 && d < 1.6 ? S[7] : d < 1.2 ? S[4] : L > 0 ? S[6] : S[5];
        });
      }
      p.shape(circle(0, 0, 39.5), (x, y, d, L) => {
        if (d < 2) return L > 0.45 ? A[5] : L > -0.5 ? A[4] : A[3];
        if (d < 3) return S[0];
        const a = Math.atan2(y + 0.5, x + 0.5) - a0;
        if (d < 9.5) { const q = mod(a + d * 0.035, TAU / TEETH) / (TAU / TEETH); return q < 0.5 ? (L > -0.3 ? A[4] : A[3]) : (d < 4 ? S[2] : S[1]); } // rayures de chantier
        if (d < 10.5) return S[0];
        if (d < 12) return L > 0 ? S[6] : S[4];
        return S[1];
      });
      p.ring(0, 0, 26, TEETH, (k, a) => S[6]);
      return p.outline();
    });
  }
  function grinderCones(f, rage) { // tricône : trois molettes cloutées qui se rejoignent au centre
    return bake('gk' + f + rage, () => {
      const p = new Paint(54, 54), A = acc(rage), a0 = f / CONE_F * TAU / 3;
      p.shape(circle(0, 0, 25), (x, y, d, L) => (d < 1 ? S[0] : d < 2 && L < -0.2 ? S[3] : bayer(x, y) < 0.25 ? A[1] : A[0])); // gorge incandescente
      for (let k = 0; k < 3; k++) {
        const a = a0 + k / 3 * TAU, cx = Math.cos(a) * 14, cy = Math.sin(a) * 14;
        p.shape(circle(cx, cy, 10.5), (x, y, d, L) => (d < 1 ? (L > 0 ? S[6] : S[3]) : L > 0.35 && d < 4 ? S[4] : S[3]));
        for (let j = 0; j < 8; j++) { const b = -a * 2.5 + j / 8 * TAU, bx = Math.round(cx + Math.cos(b) * 7 - 1), by = Math.round(cy + Math.sin(b) * 7 - 1); p.rect(bx, by, 2, 2, S[5]); p.set(bx, by, '#ffffff'); }
      }
      return p;
    });
  }
  function eye(r, look, rage, lid) { // œil : globe sombre, iris néon, paupières d'acier (lid de 0 à 3)
    return bake('ey' + [r, look, rage, lid], () => {
      const p = new Paint(r * 2 + 6, r * 2 + 6), A = acc(rage), lx = (look % 3 - 1) * r * 0.3, ly = (Math.floor(look / 3) - 1) * r * 0.3;
      p.shape(circle(0, 0, r + 2), (x, y, d, L) => (d < 1.8 ? (L > 0.2 ? S[7] : L > -0.4 ? S[5] : S[3]) : '#0a0410'));
      p.shape(circle(lx, ly, r * 0.62), (x, y, d) => (Math.hypot(x, y) > r - 0.5 ? null : d < 1.2 ? A[3] : d < r * 0.3 ? A[4] : d < r * 0.45 ? A[5] : '#ffffff'));
      if (rage) p.shape(poly([[lx - 1.2, ly - r * 0.55], [lx + 1.2, ly - r * 0.55], [lx + 1.2, ly + r * 0.55], [lx - 1.2, ly + r * 0.55]]), () => '#2e0614');
      p.rect(lx - r * 0.4, ly - r * 0.4, 2, 2, '#ffffff');
      if (lid) p.shape(circle(0, 0, r), (x, y) => { const e = -r + lid * r * 0.28 + (rage ? (r - Math.abs(x)) * 0.45 - 1 : 0); return y < e ? (y > e - 1.5 ? S[6] : S[4]) : -y < -r + lid * r * 0.2 ? null : null; });
      return p;
    });
  }
  function flame(f, w, h, R) { // flamme de réacteur, vers le haut
    return bake('fl' + [f, w, h, R[4]], () => {
      const p = new Paint(w + 4, h + 4, (w + 4) >> 1, h + 3), hh = h * [1, 0.75, 0.9, 0.65][f];
      for (let y = 0; y < hh; y++) { const q = y / hh, ww = w / 2 * (1 - q * q); for (let x = -Math.ceil(ww); x < ww; x++) p.set(x, -y - 1, Math.abs(x + 0.5) < ww * 0.45 && q < 0.6 ? '#ffffff' : q < 0.5 ? R[5] : q < 0.8 ? R[4] : R[3]); }
      return p;
    });
  }
  function probe(f, rage) { // sonde : la Broyeuse en petit
    return bake('pr' + f + rage, () => {
      const p = new Paint(56, 60, 28, 26), A = acc(rage), a0 = f / 8 * TAU / 8;
      for (const s of [-1, 1]) { p.line(s * 10, 12, s * 15, 19, S[5], 2); p.line(s * 15, 19, s * 9, 25, S[6], 2); p.rect(s * 9 - 1, 24, 3, 3, A[4]); }
      for (let k = 0; k < 8; k++) { const a = a0 + k / 8 * TAU, at = (r, o) => [Math.cos(a + o) * r, Math.sin(a + o) * r]; p.shape(poly([at(14, -0.3), at(17, -0.2), at(23, 0.12), at(18, 0.28), at(14, 0.3)]), (x, y, d, L) => (Math.hypot(x, y) > 20 ? '#ffffff' : L > 0 ? S[6] : S[4])); }
      p.shape(circle(0, 0, 16), (x, y, d, L) => { if (d < 1.6) return L > 0.3 ? A[5] : L > -0.5 ? A[4] : A[3]; if (d < 2.6) return S[0]; if (d < 6) return mod(Math.atan2(y + 0.5, x + 0.5) - a0, TAU / 8) < TAU / 16 ? A[4] : S[1]; return d < 7 ? S[5] : S[2]; });
      return p.outline();
    });
  }

  // ----- Torchère -----
  const HEX = [0, 1, 2, 3, 4, 5].map((k) => { const a = Math.PI / 2 + k * Math.PI / 3; return [Math.cos(a) * 90, Math.sin(a) * 81]; });
  function deck(rage) {
    return bake('dk' + rage, () => {
      const p = new Paint(190, 190, 95, 88), A = acc(rage), hex = poly(HEX);
      const seam = (x, y) => { const a = mod(Math.atan2(y, x) + Math.PI / 2, Math.PI / 3), r = Math.hypot(x, y); return Math.min(a, Math.PI / 3 - a) * r; };
      p.plate(hex, {
        rim: A, rw: 2.2, bevel: 0, thick: 13,
        side: (x, y, k) => (k > 11 ? S[0] : k > 9 ? A[2] : mod(x, 15) < 2 ? S[3] : k > 3 && k < 7 && mod(x, 5) > 1 && mod(x * 7 + (x >> 4) * 3, 4) ? (mod(x >> 2, 5) === 1 ? C[4] : A[4]) : S[1]), // tranche : étages habités, hublots allumés
        tex: (x, y, d) => {
          const r = Math.hypot(x + 0.5, y + 0.5);
          if (d < 3.4) return S[0];
          if (d < 10) return mod(x + y, 10) < 5 ? (lit(x, y) > -20 ? A[4] : A[3]) : '#17122a';
          if (d < 11) return S[0];
          if (d < 12.4) return lit(x, y) > 0 ? S[5] : S[3];
          if (r > 38 && r < 47) return r > 46 || r < 39 ? S[4] : (x + y) & 1 ? S[1] : S[2]; // caillebotis
          const s = seam(x + 0.5, y + 0.5);
          if (s < 2.5) return s < 1 ? C[3] : S[0]; // rainures d'énergie qui convergent vers le cœur
          const e = 14 + 13 * (Math.floor(mod(Math.atan2(y, x) + Math.PI / 2, TAU) / (Math.PI / 3)) % 2); // joints parallèles aux bords, un secteur sur deux plus clair
          if (Math.abs(d - e - 6) < 0.6) return S[1];
          if (s > 26 && s < 27.2 && d < e + 6) return S[1];
          return e > 20 ? S[2] : (x + y) & 1 || d > 22 ? S[2] : S[3];
        },
      });
      const lift = (sd, o) => { p.shadow(sd, 3, 4); p.plate(sd, o); };
      // passerelle de commandement, en haut à gauche : baie vitrée
      lift(box(-50, -52, 32, 20, 4), { rim: S.slice(1), rw: 1, base: 3, bevel: 1.5, thick: 4 });
      p.rect(-46, -45, 24, 6, (i, j) => (j === 0 ? C[5] : i % 6 === 5 ? S[1] : (i * 5 + j) % 9 < 2 ? C[5] : C[4])); p.rect(-45, -36, 5, 2, A[4]); p.rect(-38, -36, 9, 1, S[6]);
      p.line(-24, -52, -24, -61, S[6]); p.lamp(-24, -62, RAMP.red);
      // conteneurs, à droite, sous la torche
      for (const [x, y, R] of [[36, -44, RAMP.pink], [36, -35, RAMP.cyan], [51, -35, RAMP.amber]]) { lift(box(x, y, 14, 8), { ramp: R, base: 1, rim: R, rw: 1, bevel: 0, thick: 2, tex: (i) => (mod(i, 3) ? R[2] : R[1]) }); }
      // cuves sphériques cerclées, tuyaux vers le puits
      for (const s of [-1, 1]) {
        for (const o of [0, 5]) { p.tube(s * 48, 24 + o, s * 30, 16 + o, 1.6, S, 2, 7); }
        p.shadow(circle(s * 53, 31, 14), 3, 5); p.sphere(s * 53, 31, 14, S, 1, 6);
        p.shape(circle(s * 53, 31, 14), (x, y, d) => { const yy = y - 31 - Math.sqrt(Math.max(0, 1 - ((x - s * 53) / 14) ** 2)) * 4; return Math.abs(yy) < 2.6 ? (mod(x, 6) < 3 ? A[4] : '#17122a') : null; });
        for (let k = 0; k < 4; k++) p.rect(s * 53 - 5 + k * 3, 23, 2, 2, k < 3 ? RAMP.green[4] : RAMP.green[1]); // jauge
        const vx = s * 34, vy = 50; p.shape(circle(vx, vy, 5), (x, y, d) => (d < 1.4 ? A[4] : Math.abs(x - vx + 0.5) < 1 || Math.abs(y - vy + 0.5) < 1 ? A[3] : null)); // volant de vanne
      }
      // tête de puits : brides empilées, boulons, gorge lumineuse
      p.shadow(circle(0, 0, 37), 2, 4);
      p.plate(circle(0, 0, 37), { base: 3, bevel: 2, tex: (x, y, d) => (d < 9 ? S[3] : S[2]) });
      p.ring(0, 0, 32.5, 18, (k) => S[7]); p.ring(1, 1, 32.5, 18, () => S[1]); p.ring(0, 0, 32.5, 18, () => S[7]);
      const cc = heart(rage);
      p.shape(circle(0, 0, 28.5), (x, y, d, L) => (d < 1.4 ? S[0] : d < 3.4 ? (L > 0.2 ? cc[5] : cc[4]) : d < 4.4 ? cc[2] : S[0]));
      return p.outline();
    });
  }
  function tower(rage) { // tour de la torche, en treillis ; la flamme part de (90, −126)
    return bake('tw' + rage, () => {
      const p = new Paint(110, 100, 0, 140), A = acc(rage), a = [12, -54], b = [89, -122], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, nx = -uy, ny = ux;
      const at = (q, s) => { const w = 9 - 5 * q; return [a[0] + ux * L * q + nx * s * w, a[1] + uy * L * q + ny * s * w]; };
      for (let k = 0; k < 9; k++) { p.line(...at(k / 9, 1), ...at((k + 1) / 9, -1), S[3]); p.line(...at(k / 9, -1), ...at((k + 1) / 9, 1), S[5]); p.line(...at(k / 9, -1), ...at(k / 9, 1), S[4]); }
      p.line(...at(0, 1), ...at(1, 1), A[3], 2); p.line(...at(0, -1), ...at(1, -1), A[4], 2);
      p.tube(...at(0, 0), ...at(1, 0), 1.5, S, 3, 7); // conduite de gaz
      p.plate(poly([[82, -126], [98, -126], [95, -117], [85, -117]]), { base: 4, bevel: 1.5, rim: A, rw: 1 });
      return p.outline();
    });
  }
  function torchFlame(f, rage) { // flamme de gaz de la géante : douze images qui bouclent
    return bake('tf' + f + rage, () => {
      const h = rage ? 50 : 38, p = new Paint(56, 62, 24, 60), R = gas(rage), t = f / 12 * TAU;
      for (let y = 0; y < h + 8; y++) for (let x = -23; x < 31; x++) {
        const q = y / h, sway = Math.sin(t + q * 3) * q * 4 + q * q * 9, w = (rage ? 11 : 8.5) * Math.sin(Math.min(1, q * 1.5 + 0.28) * Math.PI) ** 0.8 * (1 - q * 0.45);
        const n = Math.sin(x * 0.7 + t * 2) * 1.2 + Math.sin(y * 0.55 + t * 3 + x * 0.2) * 1.6, e = w + n * (0.3 + q) - Math.abs(x + 0.5 - sway);
        if (!(e > 0) || q > 1.05 + n * 0.05) continue;
        const v = e / (rage ? 11 : 8.5) + (1 - q) * 0.45;
        p.set(x, -y - 1, v > 1.05 ? '#ffffff' : v > 0.8 ? R[6] : v > 0.52 ? R[5] : v > 0.28 ? R[4] : R[3]);
      }
      return p;
    });
  }
  function strut() { // bras d'acier : deux tubes, entretoises, colliers ; couché vers la droite depuis (0, 0)
    return bake('st', () => {
      const p = new Paint(260, 28, 0, 14);
      for (let x = 6; x < 260; x += 14) { p.line(x, -8, x + 9, 7, S[3], 2); p.rect(x + 9, -9, 3, 18, S[4]); }
      p.tube(0, -8, 260, -8, 3.2, S, 1, 6); p.tube(0, 8, 260, 8, 3.2, S, 1, 5);
      for (let x = 20; x < 260; x += 42) for (const y of [-12, 4]) p.rect(x, y, 5, 8, (i, j) => (i === 0 || i === 4 ? S[1] : j < 3 ? RAMP.amber[5] : RAMP.amber[3]));
      return p.outline();
    });
  }
  function dock(k, state, rage) { // pince d'amarrage d'un module ; k : 0 grue, 1 découpe, 2 raffinerie
    return bake('dc' + [k, state, rage], () => {
      const p = new Paint(40, 40), a = [Math.PI * 7 / 6, -Math.PI / 6, Math.PI / 2][k], u = [Math.cos(a), Math.sin(a)], n = [-u[1], u[0]], A = acc(rage), at = (f, s) => [u[0] * f + n[0] * s, u[1] * f + n[1] * s];
      for (const s of [-1, 1]) { if (state === 'broken' && s > 0) { p.plate(poly([at(-4, 6), at(3, 6), at(5, 9), at(1, 13), at(-4, 12)]), { base: 1, bevel: 1.5 }); continue; } p.plate(poly([at(-5, s * 6), at(10, s * 6), at(14, s * 9), at(9, s * 13), at(-5, s * 13)]), { rim: A, rw: 1.2, base: 3, bevel: 1.5 }); }
      p.shape(circle(0, 0, 5), (x, y, d) => (d < 1.2 ? S[5] : state === 'broken' ? S[0] : d > 3 ? '#ffffff' : A[4]));
      return p.outline();
    });
  }
  // Cœur : iris de six lames sur un œil. hole : rayon du trou (0 fermé), rot : cran de rotation (0 à 19, un tour de lame).
  function iris(hole, rot, rage) {
    return bake('ir' + [hole, rot, rage], () => {
      const p = new Paint(52, 52), R = 23, S3 = Math.PI / 3, a0 = rot / 20 * S3 + hole * 0.07, cc = heart(rage);
      p.shape(circle(0, 0, R + 1.6), (x, y, d, L) => {
        if (d < 1.6) return L > 0.2 ? S[7] : L > -0.4 ? S[5] : S[3];
        const a = Math.atan2(y + 0.5, x + 0.5), r = Math.hypot(x + 0.5, y + 0.5), m = mod(a - a0, S3), h = r * Math.cos(m - S3 / 2);
        if (h < hole) return null;
        if (h < hole + 1.4 && hole > 0) return cc[5];
        const sp = mod(a - a0 + (R - r) * 0.055, TAU) / S3, b = Math.floor(sp), f = sp - b, edge = f * S3 * r, l = lit(Math.cos(a0 + (b + 0.5) * S3), Math.sin(a0 + (b + 0.5) * S3));
        if (r < 3 && !hole) return cc[5];
        if (edge < 1.1) return cc[r < 13 ? 5 : 4]; // la lumière du cœur filtre entre les lames
        if (edge < 2.4) return S[7];
        return f > 0.82 ? S[2] : l > 0.35 ? S[5] : l > -0.35 ? S[4] : S[3];
      });
      return p;
    });
  }
  function coreEye(look, rage) {
    return bake('ce' + look + rage, () => {
      const p = new Paint(50, 50), cc = heart(rage), lx = (look % 3 - 1) * 6, ly = (Math.floor(look / 3) - 1) * 6;
      p.shape(circle(0, 0, 23), (x, y, d) => {
        const r = Math.hypot(x + 0.5 - lx, y + 0.5 - ly), a = Math.atan2(y - ly, x - lx);
        if (r < 4) return '#ffffff'; if (r < 6.5) return cc[6]; if (r < 10) return mod(a * 12 / Math.PI, 2) < 1 ? cc[5] : cc[4]; if (r < 12) return cc[3];
        return d < 2 ? cc[2] : bayer(x, y) < 0.35 - (r - 12) * 0.02 ? cc[2] : cc[0];
      });
      p.rect(lx - 5, ly - 6, 3, 2, '#ffffff');
      return p;
    });
  }

  // ----- Modules -----
  function crane(side, rage) {
    return bake('mg' + side + rage, () => {
      const p = new Paint(132, 92, 66, 36), A = rage ? RAMP.red : RAMP.yellow, s = side;
      p.plate(box(-27, -17, 54, 38, 7), { rim: A, rw: 1.8, base: 2, bevel: 1.5, thick: 6, tex: (x, y) => (y < -8 ? stripes(A, 5)(x, y) : y < -6 ? S[0] : panels(18, 14, 2, 9, 1)(x, y)) });
      const cw = box(-s * 20 - 8, -6, 16, 20, 2); p.shadow(cw); p.plate(cw, { rim: A, rw: 1, base: 3, bevel: 2, tex: (x, y) => (mod(y, 5) ? S[3] : S[1]) }); // contrepoids
      p.shadow(circle(0, 3, 14)); p.plate(circle(0, 3, 14), { base: 3, bevel: 2, rim: S.slice(1), rw: 1 }); p.ring(0, 3, 11, 12, () => A[4]);
      // flèche en treillis, tête de poulie, câble, crochet
      const a = [s * 6, 0], b = [s * 51, 23], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, nx = -uy, ny = ux, at = (q, k) => { const w = 8 - 4.5 * q; return [a[0] + ux * L * q + nx * k * w, a[1] + uy * L * q + ny * k * w]; };
      for (let k = 0; k < 6; k++) { p.line(...at(k / 6, k % 2 ? 1 : -1), ...at((k + 1) / 6, k % 2 ? -1 : 1), S[6]); p.line(...at(k / 6, 1), ...at(k / 6, -1), S[4]); }
      p.line(...at(0, 1), ...at(1, 1), s > 0 ? A[3] : A[4], 2); p.line(...at(0, -1), ...at(1, -1), s > 0 ? A[4] : A[3], 2);
      p.sphere(b[0], b[1], 4.5, S, 2, 6); p.set(b[0], b[1], A[5]);
      p.line(b[0], b[1] + 4, b[0], b[1] + 14, S[6]); p.rect(b[0] - 4, b[1] + 13, 9, 4, (i, j) => (j ? A[4] : '#ffffff')); p.line(b[0] - 4, b[1] + 17, b[0] - 5, b[1] + 21, A[4], 2); p.line(b[0] + 3, b[1] + 17, b[0] + 4, b[1] + 21, A[4], 2);
      // cabine vitrée
      const cab = box(-11, -13, 22, 17, 3); p.shadow(cab); p.plate(cab, { rim: A, rw: 1.4, base: 4, bevel: 1.5 }); p.rect(-8, -7, 16, 7, '#0a0410');
      return p.outline();
    });
  }
  function cutter(rage) {
    return bake('md' + rage, () => {
      const p = new Paint(76, 72, 38, 32), A = rage ? RAMP.red : RAMP.pink, o = box(-29, -25, 58, 54, 17);
      p.plate(o, { rim: A, rw: 1.8, base: 2, bevel: 1.5, thick: 6, tex: (x, y) => (Math.abs(x) + Math.abs(y - 2) > 36 ? stripes(A, 5)(x, y) : Math.abs(x) + Math.abs(y - 2) > 34 ? S[0] : panels(20, 18, 2, 10, 2)(x, y)) });
      for (const s of [-1, 1]) for (let k = 0; k < 5; k++) p.rect(s * 23 - 3, -8 + k * 5, 7, 3, (i, j) => (j === 0 ? S[6] : j === 1 ? (k % 2 ? A[4] : A[3]) : S[0])); // ailettes brûlantes
      p.shadow(circle(0, 2, 17)); p.plate(circle(0, 2, 17), { base: 3, bevel: 2, rim: S.slice(1), rw: 1 }); p.ring(0, 2, 14, 16, (k) => (k % 2 ? S[6] : null));
      return p.outline();
    });
  }
  const DIRS = 32;
  function barrel(i, rage, on) { // canon laser de la découpe, orienté
    return bake('mb' + [i, rage, on], () => {
      const p = new Paint(108, 108), A = rage ? RAMP.red : RAMP.pink, a = i / DIRS * TAU, c = Math.cos(a), s = Math.sin(a);
      p.tube(c * 4, s * 4, c * 27, s * 27, 6.5, S, 1, 6, (u) => (u > 7 && u < 9 || u > 13 && u < 15 ? S[0] : u > 9 && u <= 13 ? A[3] : null));
      p.tube(c * 27, s * 27, c * 33, s * 33, 8, S, 2, 7);
      p.sphere(0, 0, 11, S, 1, 6); p.shape(circle(0, 0, 11), (x, y, d) => (d < 1 ? A[4] : null));
      p.sphere(c * 37, s * 37, on ? 6 : 4.5, A, 2, 6); p.rect(c * 37 - 1, s * 37 - 1, 3, 3, '#ffffff');
      p.shape(circle(-c * 5, -s * 5, 3), (x, y, d) => (d > 1.5 ? '#ffffff' : A[4]));
      return p.outline();
    });
  }
  function turret(i, rage) { // tourelle d'appoint
    return bake('mt' + i + rage, () => {
      const p = new Paint(56, 56), A = rage ? RAMP.red : RAMP.pink, a = i / DIRS * TAU, c = Math.cos(a), s = Math.sin(a);
      for (const k of [-3, 3]) { p.tube(-s * k, c * k, c * 19 - s * k, s * 19 + c * k, 1.8, S, 3, 7); p.rect(Math.round(c * 19 - s * k) - 1, Math.round(s * 19 + c * k) - 1, 2, 2, A[4]); }
      p.sphere(0, 0, 8, S, 2, 6); p.shape(circle(0, 0, 8), (x, y, d) => (d < 1 ? A[4] : null)); p.rect(-1, -1, 3, 3, A[5]);
      return p.outline();
    });
  }
  function refinery(rage) {
    return bake('mr' + rage, () => {
      const p = new Paint(84, 70, 42, 34), A = rage ? RAMP.red : RAMP.green;
      p.plate(box(-34, -17, 68, 40, 9), { rim: A, rw: 1.8, base: 2, bevel: 1.5, thick: 6, tex: (x, y) => (y > 14 ? stripes(A, 5)(x, y) : y > 12 ? S[0] : panels(17, 13, 2, 2, 4)(x, y)) });
      // cuve sous pression couchée, cerclée, avec sa verrière de gaz
      const x0 = -22, x1 = 6; p.shadow(box(x0 - 8, -12, x1 - x0 + 16, 24, 8), 2, 4);
      for (const x of [x0, x1]) p.sphere(x, 0, 11.5, S, 1, 6);
      p.tube(x0, 0, x1, 0, 11.5, S, 1, 6, (u) => (u < 2 || Math.abs(u - 28) < 2 ? A[3] : null));
      p.plate(box(-19, -5, 22, 11, 3), { rim: A, rw: 1, base: 0, bevel: 0, tex: () => A[1] });
      // colonne de distillation vue d'en haut, tuyaux
      p.tube(12, -8, 24, -4, 2, S, 3, 7); p.tube(12, 7, 24, 5, 2, S, 3, 7);
      p.shadow(circle(24, 0, 10)); p.plate(circle(24, 0, 10), { base: 3, bevel: 2, rim: A, rw: 1.4 }); p.ring(24, 0, 7, 10, () => S[6]); p.shape(circle(24, 0, 4.5), (x, y, d) => (d < 1 ? S[5] : A[0]));
      return p.outline();
    });
  }
  function nozzle() { return bake('nz', () => new Paint(14, 10, 7, 8).rect(-5, -6, 10, 7, (i, j) => (j === 0 ? S[7] : i < 2 ? S[5] : i > 7 ? S[2] : S[3])).outline()); }

  // Tout peindre d'avance, un peu à chaque image (sinon la première apparition d'un sprite ferait sauter une image).
  let todo = null;
  const extra = []; // plans d'autres fichiers (neon.js)
  function plan() {
    const L = extra.flatMap((f) => f()), n = (k) => Array.from({ length: k }, (_, i) => i), add = (f, ...a) => L.push(() => f(...a));
    for (const st of [false, true, 'broyeuse']) {
      add(grinderBack, st); n(CROWN_F).forEach((f) => add(grinderCrown, f, st)); n(CONE_F).forEach((f) => add(grinderCones, f, st));
      n(9).forEach((l) => [0, 1, 3].forEach((d) => add(eye, 10, l, st, d)));
    }
    n(4).forEach((f) => [[10, 16], [10, 22], [8, 12]].forEach(([w, h]) => add(flame, f, w, h, C)));
    n(8).forEach((f) => add(probe, f, false)); n(9).forEach((l) => [false, true].forEach((r) => add(eye, 5, l, r, 0)));
    add(strut); add(nozzle);
    for (const st of [false, true, 'torchere']) {
      add(deck, st); add(tower, st); n(12).forEach((f) => add(torchFlame, f, st)); n(20).forEach((k) => add(iris, 0, k, st));
      n(11).forEach((k) => add(iris, k * 2 + 2, 0, st)); n(9).forEach((l) => add(coreEye, l, st)); n(3).forEach((k) => ['open', 'broken'].forEach((o) => add(dock, k, o, st)));
      if (st === 'torchere') continue;
      add(crane, -1, st); add(crane, 1, st); add(cutter, st); add(refinery, st);
      n(DIRS).forEach((i) => { add(barrel, i, st, 0); add(barrel, i, st, 1); add(turret, i, st); });
    }
    return L.reverse();
  }
  function warm(ms, then) { // rend false quand tout est prêt ; then : suite donnée à chaque image peinte (rendu rétro)
    if (!todo) todo = plan();
    const t0 = performance.now();
    while (todo.length && performance.now() - t0 < ms) { const c = todo.pop()(); if (then && c && c.width) then(c); }
    return todo.length > 0;
  }

  return {
    Paint, circle, poly, box, lit, bayer, mod, bake, // réutilisés par neon.js
    warm, extra, RAMP, acc, heart, gas, TEETH, CROWN_F, CONE_F, DIRS, cache, grinderBack, grinderCrown, grinderCones, eye, flame, probe,
    deck, tower, torchFlame, strut, dock, iris, coreEye, crane, cutter, barrel, turret, refinery, nozzle,
    dir: (a) => mod(Math.round(a / TAU * DIRS), DIRS),
  };
})();
