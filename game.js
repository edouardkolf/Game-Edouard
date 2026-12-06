'use strict';
// Nébuleuse — v0.2 : expérience, montée de niveau, choix 1 parmi 3, 11 pouvoirs qui se combinent.
(() => {
  const VERSION = 'v0.2.1';
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  // ---------------------------------------------------------------------------
  // Écran : largeur logique fixe (360), hauteur selon le ratio de l'écran.
  // ---------------------------------------------------------------------------
  const W = 360;
  let H = 640;
  let scale = 1;

  function resize() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const aspect = Math.min(2.3, Math.max(1.5, vh / vw));
    H = Math.round(W * aspect);
    let cssW = vw;
    let cssH = vw * aspect;
    if (cssH > vh) { cssH = vh; cssW = vh / aspect; }
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    scale = canvas.width / W;
    if (player) {
      player.x = clamp(player.x, player.r, W - player.r);
      player.y = clamp(player.y, player.r + 50, H - player.r - 10);
    }
  }

  // ---------------------------------------------------------------------------
  // Utilitaires
  // ---------------------------------------------------------------------------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  const hit = (a, b) => dist2(a, b) < (a.r + b.r) ** 2;
  const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function nearestEnemy(x, y, maxDist, exclude) {
    let best = null;
    let bestD = maxDist * maxDist;
    for (const e of enemies) {
      if (e.dead || (exclude && exclude.has(e)) || e.y < -5) continue;
      const d = (e.x - x) ** 2 + (e.y - y) ** 2;
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem('nebuleuse.' + key); return v === null ? fallback : JSON.parse(v); }
      catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem('nebuleuse.' + key, JSON.stringify(value)); } catch (e) { /* stockage plein ou bloqué */ }
    },
  };

  // ---------------------------------------------------------------------------
  // Pouvoirs : chacun a un niveau max ; desc(n) décrit le niveau n qu'on s'apprête à prendre.
  // ---------------------------------------------------------------------------
  const POWERS = [
    { id: 'multi', name: 'Tir multiple', max: 4, color: '#9ff3ff',
      total: (n) => `${n + 1} projectiles en éventail`,
      desc: (n) => `Tire ${n + 1} projectiles en éventail` },
    { id: 'rate', name: 'Cadence', max: 5, color: '#4de8ff',
      total: (n) => `+${20 * n} % de cadence de tir`,
      desc: () => '+20 % de cadence de tir' },
    { id: 'power', name: 'Puissance', max: 5, color: '#ff6b6b',
      total: (n) => `+${30 * n} % de dégâts`,
      desc: () => '+30 % de dégâts pour toutes les armes' },
    { id: 'pierce', name: 'Perforation', max: 3, color: '#c7f464',
      total: (n) => `Traverse ${n} ennemi${n > 1 ? 's' : ''}`,
      desc: (n) => `Les tirs traversent ${n} ennemi${n > 1 ? 's' : ''} de plus` },
    { id: 'ricochet', name: 'Ricochet', max: 3, color: '#ffd166',
      total: (n) => `${n} rebond${n > 1 ? 's' : ''} après impact`,
      desc: (n) => `Après un impact, le tir rebondit vers l'ennemi le plus proche (${n} rebond${n > 1 ? 's' : ''})` },
    { id: 'burn', name: 'Incendiaire', max: 3, color: '#ff8c42',
      total: (n) => ['Brûlure', 'Brûlure ×2', 'Brûlure ×3, explosions en chaîne'][n - 1],
      desc: (n) => [
        'Les tirs enflamment les ennemis : dégâts pendant 2 s',
        'Brûlure deux fois plus forte',
        'Les ennemis en feu explosent en mourant et enflamment leurs voisins',
      ][n - 1] },
    { id: 'missile', name: 'Missiles', max: 4, color: '#ff9d3a',
      total: (n) => `${n} missile${n > 1 ? 's' : ''} toutes les 1,6 s`,
      desc: (n) => (n === 1 ? 'Un missile à tête chercheuse toutes les 1,6 s' : `${n} missiles par salve`) },
    { id: 'orbs', name: 'Drones orbitaux', max: 4, color: '#8ec5ff',
      total: (n) => `${n} drone${n > 1 ? 's' : ''} en orbite`,
      desc: (n) => (n === 1 ? 'Un drone tourne autour du vaisseau : il blesse les ennemis et bloque les tirs' : `${n} drones en orbite`) },
    { id: 'shield', name: 'Bouclier', max: 4, color: '#5ef2c2',
      total: (n) => `Bloque un coup, recharge en ${12 - 2 * (n - 1)} s`,
      desc: (n) => (n === 1 ? 'Absorbe un coup, se recharge en 12 s' : `Se recharge en ${12 - 2 * (n - 1)} s`) },
    { id: 'hull', name: 'Coque renforcée', max: 3, color: '#e9fdff',
      total: (n) => `+${n} point${n > 1 ? 's' : ''} de vie max`,
      desc: () => '+1 point de vie maximum, et répare 1' },
    { id: 'magnet', name: 'Aimant', max: 3, color: '#7dff9b',
      total: (n) => `+${70 * n} % de rayon de collecte`,
      desc: () => '+70 % de rayon de collecte des cristaux' },
  ];
  const POWER_BY_ID = Object.fromEntries(POWERS.map((p) => [p.id, p]));
  // Choix de secours quand il ne reste plus assez de pouvoirs à proposer.
  const FILLERS = [
    { id: 'repair', name: 'Réparation', color: '#e9fdff', desc: () => 'Répare 1 point de vie' },
    { id: 'bonus', name: 'Prime', color: '#ffd166', desc: () => '+250 points' },
  ];

  const lvl = (id) => player.powers[id] || 0;

  function applyPowers() {
    player.fireRate = 0.16 / (1 + 0.2 * lvl('rate'));
    player.dmgMult = 1 + 0.3 * lvl('power');
    player.shots = 1 + lvl('multi');
    player.pierce = lvl('pierce');
    player.ricochet = lvl('ricochet');
    player.burnLvl = lvl('burn');
    player.missileLvl = lvl('missile');
    player.orbCount = lvl('orbs');
    player.shieldLvl = lvl('shield');
    player.shieldRecharge = 12 - 2 * Math.max(0, lvl('shield') - 1);
    player.maxHp = 3 + lvl('hull');
    player.magnet = 75 * (1 + 0.7 * lvl('magnet'));
  }

  function xpFor(level) {
    return Math.round(3 + level * 2.5 + level * level * 0.25);
  }

  // ---------------------------------------------------------------------------
  // Ennemis
  // ---------------------------------------------------------------------------
  const ENEMY = {
    drone:  { name: 'Drone',    r: 13, hp: 2, speed: 75,  score: 10, xp: 1, color: '#ff5a6e' },
    chaser: { name: 'Kamikaze', r: 10, hp: 1, speed: 160, score: 15, xp: 1, color: '#ffb340' },
    gunner: { name: 'Tourelle', r: 16, hp: 6, speed: 70,  score: 30, xp: 4, color: '#b46bff' },
  };

  function spawnEnemy(type, x, y) {
    const def = ENEMY[type];
    const k = wave - 1;
    const hpMult = 1 + 0.22 * k + 0.02 * k * k;
    const spdMult = 1 + 0.05 * k;
    const e = {
      type, def,
      x: x ?? rand(def.r + 10, W - def.r - 10),
      y: y ?? -def.r - 10,
      r: def.r,
      hp: def.hp * hpMult,
      speed: def.speed * spdMult,
      vx: 0,
      t: rand(0, 10),
      flash: 0,
      burn: 0,
      burnDps: 0,
      orbCd: 0,
      dead: false,
    };
    e.maxHp = e.hp;
    if (type === 'drone') {
      e.baseX = e.x;
      e.amp = rand(10, 40);
      e.freq = rand(1, 2.2);
    } else if (type === 'gunner') {
      e.targetY = rand(80, H * 0.35);
      e.hold = 7;
      e.shootCd = rand(0.8, 1.4);
      e.charge = 0;
    }
    enemies.push(e);
    return e;
  }

  function moveEnemy(e, dt) {
    e.t += dt;
    e.flash = Math.max(0, e.flash - dt);
    e.orbCd = Math.max(0, e.orbCd - dt);
    if (e.type === 'drone') {
      e.y += e.speed * dt;
      e.baseX = clamp(e.baseX, e.r + e.amp, W - e.r - e.amp);
      e.x = e.baseX + Math.sin(e.t * e.freq) * e.amp;
    } else if (e.type === 'chaser') {
      const dx = player.x - e.x;
      e.vx += Math.sign(dx) * 260 * dt;
      e.vx = clamp(e.vx, -140, 140);
      if (e.y > player.y) e.vx *= 0.96; // une fois dépassé, il arrête de suivre
      e.x = clamp(e.x + e.vx * dt, e.r, W - e.r);
      e.y += e.speed * dt;
    } else if (e.type === 'gunner') {
      if (e.y < e.targetY && e.hold > 0) {
        e.y += e.speed * dt;
      } else if (e.hold > 0) {
        e.hold -= dt;
        e.x += Math.sin(e.t * 0.8) * 20 * dt;
        if (e.charge > 0) {
          e.charge -= dt;
          if (e.charge <= 0 && state === 'playing') gunnerShoot(e);
        } else {
          e.shootCd -= dt;
          if (e.shootCd <= 0) {
            e.charge = 0.45; // télégraphe avant le tir
            e.shootCd = Math.max(0.8, 1.8 - wave * 0.08);
          }
        }
      } else {
        e.y += e.speed * 1.6 * dt; // repart vers le bas
      }
    }
    if (e.y > H + e.r + 20) e.dead = true;
  }

  function gunnerShoot(e) {
    const a = Math.atan2(player.y - e.y, player.x - e.x);
    const sp = 170 + wave * 6;
    const spread = wave >= 8 ? [-0.3, -0.1, 0.1, 0.3] : wave >= 5 ? [-0.18, 0, 0.18] : [0];
    for (const s of spread) {
      enemyBullets.push({ x: e.x, y: e.y + 8, vx: Math.cos(a + s) * sp, vy: Math.sin(a + s) * sp, r: 5, source: 'Tir de Tourelle' });
    }
  }

  // Tous les dégâts aux ennemis passent par ici.
  function damageEnemy(e, dmg, canBurn) {
    if (e.dead) return;
    e.hp -= dmg;
    e.flash = 0.08;
    if (canBurn && player.burnLvl > 0) {
      e.burn = 2;
      e.burnDps = 0.9 * player.burnLvl * player.dmgMult;
    }
    if (e.hp <= 0) killEnemy(e);
  }

  function killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    kills += 1;
    score += e.def.score;
    explode(e.x, e.y, e.def.color, e.type === 'gunner' ? 26 : 14, e.type === 'gunner' ? 220 : 160);
    shake = Math.max(shake, e.type === 'gunner' ? 5 : 2);
    dropXp(e);
    if (e.burn > 0 && player.burnLvl >= 3) blast(e.x, e.y, 55, 2 * player.dmgMult);
  }

  // Explosion de zone (Incendiaire niv. 3) : peut déclencher des réactions en chaîne.
  function blast(x, y, radius, dmg) {
    rings.push({ x, y, r: 6, max: radius, life: 0.3 });
    explode(x, y, '#ff8c42', 12, 200);
    for (const e of enemies) {
      if (e.dead) continue;
      if ((e.x - x) ** 2 + (e.y - y) ** 2 < (radius + e.r) ** 2) damageEnemy(e, dmg, true);
    }
  }

  // ---------------------------------------------------------------------------
  // Expérience : les ennemis lâchent des cristaux qu'il faut aller ramasser
  // ---------------------------------------------------------------------------
  function dropXp(e) {
    let remaining = e.def.xp;
    while (remaining > 0) {
      const v = remaining >= 3 ? 3 : 1;
      remaining -= v;
      gems.push({ x: e.x + rand(-6, 6), y: e.y + rand(-6, 6), vx: rand(-40, 40), vy: rand(-70, -20), value: v, r: v === 3 ? 6 : 4, pulled: false });
    }
  }

  function updateGems(dt) {
    for (const g of gems) {
      const dx = player.x - g.x;
      const dy = player.y - g.y;
      const d = Math.hypot(dx, dy);
      if (g.pulled || d < player.magnet) {
        g.pulled = true;
        const sp = 420;
        g.vx = dx / d * sp;
        g.vy = dy / d * sp;
      } else {
        g.vy = Math.min(35, g.vy + 80 * dt);
        g.vx *= 0.95;
      }
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      if (d < player.r + 8) {
        g.dead = true;
        gainXp(g.value);
      }
      if (g.y > H + 10) g.dead = true;
    }
    gems = gems.filter((g) => !g.dead);
  }

  function gainXp(v) {
    player.xp += v;
    while (player.xp >= player.xpNext) {
      player.xp -= player.xpNext;
      player.level += 1;
      player.xpNext = xpFor(player.level);
      pendingLevelUps += 1;
    }
  }

  // ---------------------------------------------------------------------------
  // Montée de niveau : 3 cartes, on en choisit une
  // ---------------------------------------------------------------------------
  function openLevelUp() {
    const available = POWERS.filter((p) => lvl(p.id) < p.max);
    choices = shuffle(available.slice()).slice(0, 3);
    for (const f of FILLERS) if (choices.length < 3) choices.push(f);
    state = 'levelup';
    levelupDelay = 0.5; // évite qu'un doigt encore posé valide une carte par accident
    drag = null;
  }

  function pickChoice(i) {
    const c = choices[i];
    if (!c) return;
    runPicks.push({ level: player.level - pendingLevelUps + 1, t: Math.round(runTime), offered: choices.map((x) => x.id), picked: c.id });
    if (c.id === 'repair') {
      player.hp = Math.min(player.maxHp, player.hp + 1);
    } else if (c.id === 'bonus') {
      score += 250;
    } else {
      player.powers[c.id] = lvl(c.id) + 1;
      applyPowers();
      if (c.id === 'hull') player.hp = Math.min(player.maxHp, player.hp + 1);
      if (c.id === 'shield' && lvl('shield') === 1) player.shield = true;
    }
    pendingLevelUps -= 1;
    choices = [];
    if (pendingLevelUps > 0) openLevelUp();
    else state = 'playing';
  }

  function cardRect(i) {
    const w = W - 40;
    const h = 96;
    const top = H * 0.3;
    return { x: 20, y: top + i * (h + 14), w, h };
  }

  // ---------------------------------------------------------------------------
  // Vagues
  // ---------------------------------------------------------------------------
  function buildWave(n) {
    const queue = [];
    const count = 7 + Math.round(n * 3.5);
    const interval = Math.max(0.22, 1.0 - n * 0.07);
    const wChaser = n >= 2 ? Math.min(0.5, 0.2 + 0.05 * n) : 0;
    const wGunner = n >= 3 ? Math.min(0.35, 0.1 + 0.035 * n) : 0;
    let i = 0;
    while (i < count) {
      const delay = interval * rand(0.6, 1.4);
      if (n >= 2 && Math.random() < 0.12) {
        queue.push({ formation: 'V', delay: delay + 0.6 });
        i += 5;
        continue;
      }
      const roll = Math.random();
      let type = 'drone';
      if (roll < wGunner) type = 'gunner';
      else if (roll < wGunner + wChaser) type = 'chaser';
      queue.push({ type, delay });
      i += 1;
    }
    return queue;
  }

  function spawnFormationV() {
    const cx = rand(80, W - 80);
    for (let k = -2; k <= 2; k++) {
      const e = spawnEnemy('drone', cx + k * 26, -20 - Math.abs(k) * 22);
      e.amp = 0;
    }
  }

  function startWave(n) {
    wave = n;
    spawnQueue = buildWave(n);
    spawnTimer = 0.4;
    waveBanner = 2.0;
  }

  // ---------------------------------------------------------------------------
  // État du jeu
  // ---------------------------------------------------------------------------
  let state = 'title'; // title | playing | levelup | paused | gameover
  let player = null;
  let bullets = [], enemyBullets = [], enemies = [], particles = [], gems = [], missiles = [], rings = [];
  let wave = 1, spawnQueue = [], spawnTimer = 0, waveBanner = 0, nextWaveTimer = 0;
  let score = 0, kills = 0, runTime = 0, shake = 0, gameoverDelay = 0;
  let pendingLevelUps = 0, choices = [], levelupDelay = 0, runPicks = [];
  let lastRun = null;
  let best = store.get('best', 0);

  function newRun() {
    player = {
      x: W / 2, y: H - 110, r: 11,
      hp: 3, inv: 0,
      fireCd: 0, bulletSpeed: 560,
      level: 1, xp: 0, xpNext: xpFor(1),
      powers: {},
      missileCd: 1, orbAngle: 0,
      shield: false, shieldCd: 0,
    };
    applyPowers();
    bullets = []; enemyBullets = []; enemies = []; particles = []; gems = []; missiles = []; rings = [];
    score = 0; kills = 0; runTime = 0; shake = 0; nextWaveTimer = 0;
    pendingLevelUps = 0; choices = []; runPicks = [];
    startWave(1);
    state = 'playing';
  }

  function endRun(cause) {
    state = 'gameover';
    gameoverDelay = 0.9;
    if (score > best) { best = score; store.set('best', best); }
    lastRun = {
      date: new Date().toISOString(), version: VERSION,
      score, wave, level: player.level, duration: Math.round(runTime), kills, cause,
      build: { ...player.powers }, picks: runPicks,
    };
    const runs = store.get('runs', []);
    runs.push(lastRun);
    store.set('runs', runs.slice(-200)); // journal local des parties, pour analyse plus tard
    explode(player.x, player.y, '#4de8ff', 40, 260);
    shake = 14;
  }

  // ---------------------------------------------------------------------------
  // Entrées : glisser le doigt (déplacement relatif) + clavier pour tester sur PC
  // ---------------------------------------------------------------------------
  const keys = new Set();
  let drag = null;

  const PAUSE_BTN = { x: W - 52, y: 0, w: 52, h: 44 };
  const inRect = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  let abandonArmed = false;
  function pause() { state = 'paused'; abandonArmed = false; drag = null; }
  function pauseButtons() {
    return {
      resume: { x: 40, y: H - 140, w: W - 80, h: 52 },
      quit: { x: 70, y: H - 74, w: W - 140, h: 40 },
    };
  }

  function toLogical(ev) {
    const rect = canvas.getBoundingClientRect();
    return { x: (ev.clientX - rect.left) / rect.width * W, y: (ev.clientY - rect.top) / rect.height * H };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    const p = toLogical(ev);
    if (state === 'title') { newRun(); }
    else if (state === 'gameover') { if (gameoverDelay <= 0) newRun(); return; }
    else if (state === 'paused') {
      const b = pauseButtons();
      if (inRect(p, b.resume)) { state = 'playing'; abandonArmed = false; }
      else if (inRect(p, b.quit)) {
        if (abandonArmed) { abandonArmed = false; endRun('Abandon'); }
        else abandonArmed = true;
      }
      return;
    }
    else if (state === 'playing' && inRect(p, PAUSE_BTN)) { pause(); return; }
    else if (state === 'levelup') {
      if (levelupDelay > 0) return;
      for (let i = 0; i < choices.length; i++) {
        if (inRect(p, cardRect(i))) { pickChoice(i); break; }
      }
      return;
    }
    if (state === 'playing' && player) {
      drag = { id: ev.pointerId, sx: p.x, sy: p.y, px: player.x, py: player.y };
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id || state !== 'playing') return;
    const p = toLogical(ev);
    const sens = 1.25;
    player.x = clamp(drag.px + (p.x - drag.sx) * sens, player.r, W - player.r);
    player.y = clamp(drag.py + (p.y - drag.sy) * sens, player.r + 50, H - player.r - 10);
  });
  const endDrag = (ev) => { if (drag && ev.pointerId === drag.id) drag = null; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  window.addEventListener('keydown', (ev) => {
    keys.add(ev.key.toLowerCase());
    if (state === 'levelup' && levelupDelay <= 0 && ['1', '2', '3'].includes(ev.key)) pickChoice(Number(ev.key) - 1);
    if (ev.key === ' ' || ev.key === 'Enter') {
      if (state === 'title' || (state === 'gameover' && gameoverDelay <= 0)) newRun();
      else if (state === 'paused') state = 'playing';
    }
    if (ev.key === 'p' || ev.key === 'Escape') {
      if (state === 'playing') pause();
      else if (state === 'paused') state = 'playing';
    }
  });
  window.addEventListener('keyup', (ev) => keys.delete(ev.key.toLowerCase()));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') pause();
  });
  window.addEventListener('blur', () => { if (state === 'playing') pause(); });
  window.addEventListener('resize', resize);

  // ---------------------------------------------------------------------------
  // Particules et effets
  // ---------------------------------------------------------------------------
  function explode(x, y, color, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2);
      const s = rand(speed * 0.2, speed);
      particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.3, 0.8), max: 0.8, color, size: rand(1.5, 3.5) });
    }
  }

  const stars = [];
  for (let i = 0; i < 90; i++) {
    const layer = i % 3;
    stars.push({ x: Math.random(), y: Math.random(), layer, speed: [12, 30, 70][layer], size: [0.8, 1.2, 1.8][layer] });
  }

  // ---------------------------------------------------------------------------
  // Mise à jour
  // ---------------------------------------------------------------------------
  function damagePlayer(cause) {
    if (player.inv > 0) return;
    if (player.shield) {
      player.shield = false;
      player.shieldCd = player.shieldRecharge;
      player.inv = 0.6;
      shake = 4;
      explode(player.x, player.y, '#5ef2c2', 18, 200);
      return;
    }
    player.hp -= 1;
    player.inv = 1.2;
    shake = 9;
    explode(player.x, player.y, '#4de8ff', 14, 180);
    if (player.hp <= 0) endRun(cause);
  }

  function fire() {
    const n = player.shots;
    const spread = 0.1;
    for (let i = 0; i < n; i++) {
      const off = i - (n - 1) / 2;
      const a = -Math.PI / 2 + off * spread;
      bullets.push({
        x: player.x + off * 6, y: player.y - 14,
        vx: Math.cos(a) * player.bulletSpeed, vy: Math.sin(a) * player.bulletSpeed,
        r: 3, dmg: player.dmgMult, pierce: player.pierce, ric: player.ricochet, hits: new Set(),
      });
    }
  }

  function updateWeapons(dt) {
    // Canon principal
    player.fireCd -= dt;
    if (player.fireCd <= 0) {
      player.fireCd += player.fireRate;
      fire();
    }

    // Missiles à tête chercheuse
    if (player.missileLvl > 0) {
      player.missileCd -= dt;
      if (player.missileCd <= 0 && enemies.length) {
        player.missileCd = 1.6;
        for (let i = 0; i < player.missileLvl; i++) {
          const side = i % 2 ? 1 : -1;
          missiles.push({ x: player.x + side * 10, y: player.y, vx: side * rand(80, 160), vy: rand(-180, -100), r: 4, dmg: 3 * player.dmgMult, life: 3, target: null });
        }
      }
    }
    for (const m of missiles) {
      if (!m.target || m.target.dead) m.target = nearestEnemy(m.x, m.y, 600);
      let a = Math.atan2(m.vy, m.vx);
      let sp = Math.hypot(m.vx, m.vy);
      if (m.target) a += clamp(angleDiff(a, Math.atan2(m.target.y - m.y, m.target.x - m.x)), -6 * dt, 6 * dt);
      sp = Math.min(420, sp + 500 * dt);
      m.vx = Math.cos(a) * sp;
      m.vy = Math.sin(a) * sp;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.life -= dt;
      if (Math.random() < 0.6) particles.push({ x: m.x, y: m.y, vx: rand(-20, 20), vy: rand(-20, 20), life: 0.25, max: 0.3, color: '#ff9d3a', size: 2 });
      for (const e of enemies) {
        if (e.dead || !hit(m, e)) continue;
        damageEnemy(e, m.dmg, true);
        explode(m.x, m.y, '#ff9d3a', 8, 140);
        m.life = 0;
        break;
      }
    }
    missiles = missiles.filter((m) => m.life > 0 && m.y > -60 && m.y < H + 60 && m.x > -60 && m.x < W + 60);

    // Drones orbitaux
    if (player.orbCount > 0) {
      player.orbAngle += 3.2 * dt;
      for (let i = 0; i < player.orbCount; i++) {
        const o = orbPos(i);
        for (const e of enemies) {
          if (e.dead || e.orbCd > 0 || !hit(o, e)) continue;
          damageEnemy(e, 1.5 * player.dmgMult, true);
          e.orbCd = 0.35;
          explode(o.x, o.y, '#8ec5ff', 4, 100);
        }
        for (const b of enemyBullets) {
          if (!b.dead && hit(o, b)) { b.dead = true; explode(b.x, b.y, '#8ec5ff', 5, 90); }
        }
      }
    }

    // Bouclier
    if (player.shieldLvl > 0 && !player.shield) {
      player.shieldCd -= dt;
      if (player.shieldCd <= 0) player.shield = true;
    }
  }

  const ORB_RADIUS = 60;
  function orbPos(i) {
    const a = player.orbAngle + i * Math.PI * 2 / player.orbCount;
    return { x: player.x + Math.cos(a) * ORB_RADIUS, y: player.y + Math.sin(a) * ORB_RADIUS, r: 7 };
  }

  function update(dt) {
    for (const s of stars) {
      s.y += s.speed * dt / H;
      if (s.y > 1) { s.y -= 1; s.x = Math.random(); }
    }
    for (const p of particles) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 0.96; p.vy *= 0.96;
      p.life -= dt;
    }
    particles = particles.filter((p) => p.life > 0);
    for (const r of rings) { r.life -= dt; r.r += (r.max - r.r) * Math.min(1, dt * 20); }
    rings = rings.filter((r) => r.life > 0);
    shake = Math.max(0, shake - 40 * dt);

    if (state === 'gameover') {
      gameoverDelay -= dt;
      for (const e of enemies) moveEnemy(e, dt * 0.3);
      return;
    }
    if (state === 'levelup') {
      levelupDelay -= dt;
      return;
    }
    if (state !== 'playing') return;
    if (pendingLevelUps > 0) { openLevelUp(); return; }

    runTime += dt;

    // Clavier
    let kx = 0, ky = 0;
    if (keys.has('arrowleft') || keys.has('a') || keys.has('q')) kx -= 1;
    if (keys.has('arrowright') || keys.has('d')) kx += 1;
    if (keys.has('arrowup') || keys.has('w') || keys.has('z')) ky -= 1;
    if (keys.has('arrowdown') || keys.has('s')) ky += 1;
    if (kx || ky) {
      const n = Math.hypot(kx, ky);
      player.x = clamp(player.x + kx / n * 280 * dt, player.r, W - player.r);
      player.y = clamp(player.y + ky / n * 280 * dt, player.r + 50, H - player.r - 10);
    }
    player.inv = Math.max(0, player.inv - dt);

    // Apparitions
    waveBanner = Math.max(0, waveBanner - dt);
    if (spawnQueue.length) {
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        const next = spawnQueue.shift();
        if (next.formation === 'V') spawnFormationV();
        else spawnEnemy(next.type);
        spawnTimer = spawnQueue.length ? spawnQueue[0].delay : 0;
      }
    } else if (enemies.length === 0) {
      if (nextWaveTimer <= 0) nextWaveTimer = 1.2;
      nextWaveTimer -= dt;
      if (nextWaveTimer <= 0) { score += wave * 20; startWave(wave + 1); }
    }

    for (const b of bullets) { b.x += b.vx * dt; b.y += b.vy * dt; }
    for (const b of enemyBullets) { b.x += b.vx * dt; b.y += b.vy * dt; }
    for (const e of enemies) moveEnemy(e, dt);

    // Brûlure
    for (const e of enemies) {
      if (e.dead || e.burn <= 0) continue;
      e.burn -= dt;
      e.hp -= e.burnDps * dt;
      if (Math.random() < dt * 12) particles.push({ x: e.x + rand(-e.r, e.r), y: e.y + rand(-e.r, e.r), vx: rand(-10, 10), vy: rand(-50, -20), life: 0.4, max: 0.4, color: '#ff8c42', size: 2.5 });
      if (e.hp <= 0) killEnemy(e);
    }

    updateWeapons(dt);

    // Tirs du joueur → ennemis (perforation et ricochet)
    for (const b of bullets) {
      if (b.dead) continue;
      for (const e of enemies) {
        if (e.dead || b.hits.has(e) || !hit(b, e)) continue;
        b.hits.add(e);
        damageEnemy(e, b.dmg, true);
        explode(b.x, b.y, '#ffffff', 3, 90);
        if (b.ric > 0) {
          b.ric -= 1;
          const t = nearestEnemy(b.x, b.y, 260, b.hits);
          if (t) {
            const a = Math.atan2(t.y - b.y, t.x - b.x);
            b.vx = Math.cos(a) * player.bulletSpeed;
            b.vy = Math.sin(a) * player.bulletSpeed;
          } else if (b.pierce > 0) b.pierce -= 1;
          else b.dead = true;
        } else if (b.pierce > 0) {
          b.pierce -= 1;
        } else {
          b.dead = true;
        }
        break;
      }
    }
    // Ennemis → joueur
    for (const e of enemies) {
      if (e.dead || !hit(e, player)) continue;
      if (player.inv > 0) continue;
      if (e.type !== 'gunner') killEnemy(e);
      damagePlayer(e.def.name);
      if (state !== 'playing') return;
    }
    // Tirs ennemis → joueur
    for (const b of enemyBullets) {
      if (b.dead || !hit(b, player)) continue;
      if (player.inv > 0) continue;
      b.dead = true;
      damagePlayer(b.source);
      if (state !== 'playing') return;
    }

    updateGems(dt);

    const inside = (b) => !b.dead && b.y > -20 && b.y < H + 20 && b.x > -20 && b.x < W + 20;
    bullets = bullets.filter(inside);
    enemyBullets = enemyBullets.filter(inside);
    enemies = enemies.filter((e) => !e.dead);
  }

  // ---------------------------------------------------------------------------
  // Rendu
  // ---------------------------------------------------------------------------
  function drawShip(x, y, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    const f = rand(6, 12);
    ctx.fillStyle = '#ff9d3a';
    ctx.beginPath();
    ctx.moveTo(-4, 10); ctx.lineTo(0, 10 + f); ctx.lineTo(4, 10);
    ctx.fill();
    ctx.fillStyle = 'rgba(77,232,255,0.12)';
    ctx.beginPath(); ctx.arc(0, 2, 20, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4de8ff';
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.lineTo(13, 10);
    ctx.lineTo(4, 6);
    ctx.lineTo(0, 11);
    ctx.lineTo(-4, 6);
    ctx.lineTo(-13, 10);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#e9fdff';
    ctx.beginPath(); ctx.ellipse(0, -3, 2.5, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawEnemy(e) {
    ctx.save();
    ctx.translate(e.x, e.y);
    const color = e.flash > 0 ? '#ffffff' : (e.burn > 0 ? '#ffab6e' : e.def.color);
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (e.type === 'drone') {
      ctx.beginPath();
      ctx.moveTo(0, 13); ctx.lineTo(13, -6); ctx.lineTo(5, -10); ctx.lineTo(0, -4); ctx.lineTo(-5, -10); ctx.lineTo(-13, -6);
      ctx.closePath(); ctx.fill();
    } else if (e.type === 'chaser') {
      ctx.rotate(Math.atan2(e.speed, e.vx) - Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(0, 12); ctx.lineTo(8, -8); ctx.lineTo(0, -3); ctx.lineTo(-8, -8);
      ctx.closePath(); ctx.fill();
    } else if (e.type === 'gunner') {
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 6 + i * Math.PI / 3;
        ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 16, Math.sin(a) * 16);
      }
      ctx.closePath(); ctx.stroke();
      const core = e.charge > 0 ? 5 + (0.45 - e.charge) * 14 : 5;
      ctx.fillStyle = e.charge > 0 ? '#ffffff' : color;
      ctx.beginPath(); ctx.arc(0, 0, core, 0, Math.PI * 2); ctx.fill();
      if (e.hp < e.maxHp) {
        ctx.fillStyle = 'rgba(255,255,255,0.2)';
        ctx.fillRect(-16, -24, 32, 3);
        ctx.fillStyle = e.def.color;
        ctx.fillRect(-16, -24, 32 * Math.max(0, e.hp) / e.maxHp, 3);
      }
    }
    ctx.restore();
  }

  function setFont(size, weight) {
    ctx.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  }

  function text(str, x, y, size, color, align = 'center', weight = '700') {
    setFont(size, weight);
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  function wrap(str, maxW, size, weight) {
    setFont(size, weight);
    const words = str.split(' ');
    const lines = [];
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; }
      else line = test;
    }
    if (line) lines.push(line);
    return lines;
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function buildSummary(powers) {
    return POWERS.filter((p) => powers[p.id]).map((p) => `${p.name} ${powers[p.id]}`).join(' · ');
  }

  function drawHUD() {
    text(String(score), 14, 22, 20, '#ffffff', 'left');
    text('VAGUE ' + wave, W / 2, 22, 13, 'rgba(255,255,255,0.6)', 'center', '600');
    // Bouton pause
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    roundRect(W - 42, 8, 28, 28, 7);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillRect(W - 33, 15, 3.5, 14);
    ctx.fillRect(W - 26.5, 15, 3.5, 14);
    // Points de vie
    for (let i = 0; i < player.maxHp; i++) {
      const x = W - 20 - i * 18;
      ctx.fillStyle = i < player.hp ? '#4de8ff' : 'rgba(77,232,255,0.18)';
      ctx.beginPath();
      ctx.moveTo(x, 48); ctx.lineTo(x + 6, 60); ctx.lineTo(x - 6, 60);
      ctx.closePath(); ctx.fill();
    }
    // Barre d'expérience
    const bx = 14, by = 40, bw = W - 28;
    ctx.fillStyle = 'rgba(125,255,155,0.15)';
    ctx.fillRect(bx, by, bw, 4);
    ctx.fillStyle = '#7dff9b';
    ctx.fillRect(bx, by, bw * Math.min(1, player.xp / player.xpNext), 4);
    text('NIV ' + player.level, bx, by + 14, 11, 'rgba(125,255,155,0.8)', 'left', '700');
  }

  function drawLevelUp() {
    ctx.fillStyle = 'rgba(5,6,15,0.82)';
    ctx.fillRect(0, 0, W, H);
    text('NIVEAU ' + (player.level - pendingLevelUps + 1), W / 2, H * 0.3 - 62, 28, '#7dff9b', 'center', '800');
    text('Choisissez une amélioration', W / 2, H * 0.3 - 32, 13, 'rgba(255,255,255,0.65)', 'center', '500');
    const ready = levelupDelay <= 0;
    choices.forEach((c, i) => {
      const r = cardRect(i);
      const current = POWER_BY_ID[c.id] ? lvl(c.id) : null;
      ctx.globalAlpha = ready ? 1 : 0.5;
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      roundRect(r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      ctx.strokeStyle = c.color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      text(c.name, r.x + 16, r.y + 24, 17, c.color, 'left', '800');
      let badge = '';
      if (current === 0) badge = 'NOUVEAU';
      else if (current !== null) badge = `NIV ${current} → ${current + 1}`;
      if (badge) text(badge, r.x + r.w - 14, r.y + 24, 11, current === 0 ? '#7dff9b' : 'rgba(255,255,255,0.6)', 'right', '700');
      const next = current === null ? 1 : current + 1;
      const lines = wrap(c.desc(next), r.w - 32, 13, '500');
      lines.slice(0, 3).forEach((l, k) => text(l, r.x + 16, r.y + 50 + k * 17, 13, 'rgba(255,255,255,0.85)', 'left', '500'));
      ctx.globalAlpha = 1;
    });
    const owned = buildSummary(player.powers);
    if (owned) {
      const lines = wrap(owned, W - 40, 11, '500');
      const y0 = cardRect(2).y + 96 + 26;
      lines.forEach((l, k) => text(l, W / 2, y0 + k * 15, 11, 'rgba(255,255,255,0.45)', 'center', '500'));
    }
  }

  function drawPause() {
    ctx.fillStyle = 'rgba(5,6,15,0.9)';
    ctx.fillRect(0, 0, W, H);
    text('PAUSE', W / 2, 62, 30, '#ffffff', 'center', '800');
    text(`Vague ${wave} · Niveau ${player.level} · ${player.hp}/${player.maxHp} PV`, W / 2, 94, 13, 'rgba(255,255,255,0.6)', 'center', '500');
    const owned = POWERS.filter((p) => lvl(p.id) > 0);
    const top = 130;
    const bottom = pauseButtons().resume.y - 20;
    if (!owned.length) {
      text('Aucun pouvoir pour l\'instant', W / 2, top + 30, 14, 'rgba(255,255,255,0.45)', 'center', '500');
    }
    const rh = Math.min(46, (bottom - top) / Math.max(1, owned.length));
    owned.forEach((p, i) => {
      const y = top + i * rh;
      const n = lvl(p.id);
      text(p.name, 24, y + 12, 14, p.color, 'left', '800');
      // Pastilles de niveau
      for (let k = 0; k < p.max; k++) {
        const x = W - 24 - (p.max - 1 - k) * 14 - 10;
        ctx.fillStyle = k < n ? p.color : 'rgba(255,255,255,0.12)';
        ctx.fillRect(x, y + 7, 10, 10);
      }
      if (rh >= 36) text(p.total(n), 24, y + 30, 12, 'rgba(255,255,255,0.6)', 'left', '500');
    });
    const b = pauseButtons();
    ctx.fillStyle = '#4de8ff';
    roundRect(b.resume.x, b.resume.y, b.resume.w, b.resume.h, 12);
    ctx.fill();
    text('REPRENDRE', W / 2, b.resume.y + b.resume.h / 2, 17, '#05060f', 'center', '800');
    text(abandonArmed ? 'Touchez encore pour abandonner' : 'Abandonner la partie', W / 2, b.quit.y + b.quit.h / 2, 13,
      abandonArmed ? '#ff5a6e' : 'rgba(255,255,255,0.45)', 'center', '600');
  }

  function render() {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = '#05060f';
    ctx.fillRect(0, 0, W, H);

    if (shake > 0) ctx.translate(rand(-shake, shake) * 0.5, rand(-shake, shake) * 0.5);

    for (const s of stars) {
      ctx.fillStyle = `rgba(200,215,255,${0.25 + s.layer * 0.25})`;
      ctx.fillRect(s.x * W, s.y * H, s.size, s.size * (1 + s.layer));
    }

    if (state !== 'title') {
      // Cristaux d'expérience
      ctx.fillStyle = '#7dff9b';
      for (const g of gems) {
        ctx.beginPath();
        ctx.moveTo(g.x, g.y - g.r); ctx.lineTo(g.x + g.r * 0.7, g.y); ctx.lineTo(g.x, g.y + g.r); ctx.lineTo(g.x - g.r * 0.7, g.y);
        ctx.closePath(); ctx.fill();
      }
      // Tirs du joueur
      ctx.strokeStyle = '#9ff3ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (const b of bullets) {
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - b.vx * 0.02, b.y - b.vy * 0.02);
      }
      ctx.stroke();
      // Missiles
      ctx.fillStyle = '#ffd2a1';
      for (const m of missiles) {
        ctx.beginPath(); ctx.arc(m.x, m.y, 3.5, 0, Math.PI * 2); ctx.fill();
      }
      for (const e of enemies) drawEnemy(e);
      ctx.fillStyle = '#ff4fa3';
      for (const b of enemyBullets) {
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill();
      }
      if (state !== 'gameover') {
        const blink = player.inv > 0 && Math.floor(player.inv * 12) % 2 === 0;
        drawShip(player.x, player.y, blink ? 0.3 : 1);
        if (player.shield) {
          ctx.strokeStyle = 'rgba(94,242,194,0.8)';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(player.x, player.y + 1, 22, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.fillStyle = '#8ec5ff';
        for (let i = 0; i < player.orbCount; i++) {
          const o = orbPos(i);
          ctx.beginPath(); ctx.arc(o.x, o.y, 5.5, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    for (const r of rings) {
      ctx.globalAlpha = Math.max(0, r.life / 0.3);
      ctx.strokeStyle = '#ff8c42';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    }
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (state === 'title') {
      drawShip(W / 2, H * 0.55, 1);
      text('NÉBULEUSE', W / 2, H * 0.32, 38, '#4de8ff', 'center', '800');
      text('space shooter roguelite', W / 2, H * 0.32 + 34, 13, 'rgba(255,255,255,0.55)', 'center', '500');
      if (Math.floor(performance.now() / 600) % 2 === 0) text('Touchez pour jouer', W / 2, H * 0.72, 16, '#ffffff', 'center', '600');
      text('Glissez le doigt n\'importe où pour piloter', W / 2, H * 0.72 + 30, 11, 'rgba(255,255,255,0.45)', 'center', '500');
      text('Ramassez les cristaux verts pour monter de niveau', W / 2, H * 0.72 + 48, 11, 'rgba(255,255,255,0.45)', 'center', '500');
      if (best > 0) text('Meilleur score : ' + best, W / 2, H * 0.87, 13, 'rgba(255,255,255,0.7)', 'center', '600');
      text(VERSION, W - 10, H - 12, 10, 'rgba(255,255,255,0.3)', 'right', '500');
      return;
    }

    drawHUD();

    if (state === 'playing' && waveBanner > 0) {
      ctx.globalAlpha = Math.min(1, waveBanner);
      text('VAGUE ' + wave, W / 2, H * 0.4, 30, '#ffffff', 'center', '800');
      ctx.globalAlpha = 1;
    }

    if (state === 'levelup') drawLevelUp();

    if (state === 'paused') {
      drawPause();
    }

    if (state === 'gameover' && lastRun) {
      ctx.fillStyle = 'rgba(5,6,15,0.78)';
      ctx.fillRect(0, 0, W, H);
      const y0 = H * 0.2;
      text('DÉTRUIT', W / 2, y0, 34, '#ff5a6e', 'center', '800');
      text(String(lastRun.score), W / 2, y0 + 58, 44, '#ffffff', 'center', '800');
      if (lastRun.score >= best && lastRun.score > 0) text('Nouveau record !', W / 2, y0 + 94, 14, '#4de8ff', 'center', '700');
      const lines = [
        ['Vague atteinte', String(lastRun.wave)],
        ['Niveau', String(lastRun.level)],
        ['Ennemis détruits', String(lastRun.kills)],
        ['Durée', formatTime(lastRun.duration)],
        ['Abattu par', lastRun.cause],
        ['Meilleur score', String(best)],
      ];
      lines.forEach(([k, v], i) => {
        const y = y0 + 132 + i * 26;
        text(k, W / 2 - 115, y, 14, 'rgba(255,255,255,0.6)', 'left', '500');
        text(v, W / 2 + 115, y, 14, '#ffffff', 'right', '700');
      });
      const owned = buildSummary(lastRun.build);
      let yb = y0 + 132 + lines.length * 26 + 14;
      if (owned) {
        text('BUILD', W / 2, yb, 11, 'rgba(255,255,255,0.45)', 'center', '700');
        const bl = wrap(owned, W - 50, 12, '600');
        bl.forEach((l, k) => text(l, W / 2, yb + 20 + k * 17, 12, '#9ff3ff', 'center', '600'));
        yb += 20 + bl.length * 17;
      }
      if (gameoverDelay <= 0 && Math.floor(performance.now() / 600) % 2 === 0) {
        text('Touchez pour rejouer', W / 2, Math.min(H - 40, yb + 40), 16, '#ffffff', 'center', '600');
      }
    }
  }

  function formatTime(s) {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m + ':' + String(r).padStart(2, '0');
  }

  // ---------------------------------------------------------------------------
  // Boucle principale
  // ---------------------------------------------------------------------------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(1 / 30, (now - last) / 1000);
    last = now;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  resize();
  requestAnimationFrame(frame);

  // Accès console : nebuleuse.runs() pour le journal des parties, nebuleuse.stats() pour les taux de choix.
  window.nebuleuse = {
    version: VERSION,
    runs: () => store.get('runs', []),
    stats() {
      const offered = {}, picked = {};
      for (const run of store.get('runs', [])) {
        for (const p of run.picks || []) {
          for (const id of p.offered) offered[id] = (offered[id] || 0) + 1;
          picked[p.picked] = (picked[p.picked] || 0) + 1;
        }
      }
      return Object.keys(offered)
        .map((id) => ({ pouvoir: id, propose: offered[id], choisi: picked[id] || 0, taux: Math.round(100 * (picked[id] || 0) / offered[id]) + ' %' }))
        .sort((a, b) => parseInt(b.taux, 10) - parseInt(a.taux, 10));
    },
    // Outils de test : nebuleuse.debug.grant('missile', 4), nebuleuse.debug.wave(8)
    debug: {
      grant(id, n = 1) { if (player && POWER_BY_ID[id]) { player.powers[id] = Math.min(POWER_BY_ID[id].max, lvl(id) + n); applyPowers(); if (id === 'shield') player.shield = true; } },
      wave(n) { if (player) { enemies = []; startWave(n); } },
      state: () => state,
    },
  };
})();
