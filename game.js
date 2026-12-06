'use strict';
// Nébuleuse — v0.1 : mouvement, tir automatique, 3 types d'ennemis, vagues, mort.
(() => {
  const VERSION = 'v0.1';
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
      player.y = clamp(player.y, player.r + 40, H - player.r - 10);
    }
  }

  // ---------------------------------------------------------------------------
  // Utilitaires
  // ---------------------------------------------------------------------------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  const hit = (a, b) => dist2(a, b) < (a.r + b.r) ** 2;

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
  // Ennemis
  // ---------------------------------------------------------------------------
  const ENEMY = {
    drone:  { name: 'Drone',    r: 13, hp: 2, speed: 75,  score: 10, color: '#ff5a6e' },
    chaser: { name: 'Kamikaze', r: 10, hp: 1, speed: 160, score: 15, color: '#ffb340' },
    gunner: { name: 'Tourelle', r: 16, hp: 6, speed: 70,  score: 30, color: '#b46bff' },
  };

  function spawnEnemy(type, x, y) {
    const def = ENEMY[type];
    const hpMult = 1 + (wave - 1) * 0.12;
    const spdMult = 1 + (wave - 1) * 0.04;
    const e = {
      type, def,
      x: x ?? rand(def.r + 10, W - def.r - 10),
      y: y ?? -def.r - 10,
      r: def.r,
      hp: Math.ceil(def.hp * hpMult),
      speed: def.speed * spdMult,
      vx: 0,
      t: rand(0, 10),
      flash: 0,
      dead: false,
    };
    e.maxHp = e.hp;
    if (type === 'drone') {
      e.baseX = e.x;
      e.amp = rand(10, 40);
      e.freq = rand(1, 2.2);
    } else if (type === 'gunner') {
      e.targetY = rand(70, H * 0.35);
      e.hold = 7;
      e.shootCd = rand(0.8, 1.4);
      e.charge = 0;
    }
    enemies.push(e);
  }

  function updateEnemy(e, dt) {
    e.t += dt;
    e.flash = Math.max(0, e.flash - dt);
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
          if (e.charge <= 0) gunnerShoot(e);
        } else {
          e.shootCd -= dt;
          if (e.shootCd <= 0) {
            e.charge = 0.45; // télégraphe avant le tir
            e.shootCd = Math.max(0.9, 1.8 - wave * 0.06);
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
    const spread = wave >= 6 ? [-0.18, 0, 0.18] : [0];
    for (const s of spread) {
      enemyBullets.push({ x: e.x, y: e.y + 8, vx: Math.cos(a + s) * sp, vy: Math.sin(a + s) * sp, r: 5, source: 'Tir de Tourelle' });
    }
  }

  // ---------------------------------------------------------------------------
  // Vagues
  // ---------------------------------------------------------------------------
  function buildWave(n) {
    const queue = [];
    const count = 6 + n * 3;
    const interval = Math.max(0.28, 1.0 - n * 0.06);
    const wChaser = n >= 2 ? Math.min(0.5, 0.2 + 0.05 * n) : 0;
    const wGunner = n >= 3 ? Math.min(0.3, 0.08 + 0.03 * n) : 0;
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
      spawnEnemy('drone', cx + k * 26, -20 - Math.abs(k) * 22);
      const e = enemies[enemies.length - 1];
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
  let state = 'title'; // title | playing | paused | gameover
  let player = null;
  let bullets = [], enemyBullets = [], enemies = [], particles = [];
  let wave = 1, spawnQueue = [], spawnTimer = 0, waveBanner = 0, nextWaveTimer = 0;
  let score = 0, kills = 0, runTime = 0, shake = 0, gameoverDelay = 0;
  let lastRun = null;
  let best = store.get('best', 0);

  function newRun() {
    player = {
      x: W / 2, y: H - 110, r: 11,
      hp: 3, maxHp: 3, inv: 0,
      fireCd: 0, fireRate: 0.16, bulletSpeed: 560, damage: 1,
    };
    bullets = []; enemyBullets = []; enemies = []; particles = [];
    score = 0; kills = 0; runTime = 0; shake = 0; nextWaveTimer = 0;
    startWave(1);
    state = 'playing';
  }

  function endRun(cause) {
    state = 'gameover';
    gameoverDelay = 0.9;
    if (score > best) { best = score; store.set('best', best); }
    lastRun = { date: new Date().toISOString(), version: VERSION, score, wave, duration: Math.round(runTime), kills, cause };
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

  function toLogical(ev) {
    const rect = canvas.getBoundingClientRect();
    return { x: (ev.clientX - rect.left) / rect.width * W, y: (ev.clientY - rect.top) / rect.height * H };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    if (state === 'title') { newRun(); }
    else if (state === 'gameover') { if (gameoverDelay <= 0) newRun(); return; }
    else if (state === 'paused') { state = 'playing'; }
    if (state === 'playing' && player) {
      const p = toLogical(ev);
      drag = { id: ev.pointerId, sx: p.x, sy: p.y, px: player.x, py: player.y };
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id || state !== 'playing') return;
    const p = toLogical(ev);
    const sens = 1.25;
    player.x = clamp(drag.px + (p.x - drag.sx) * sens, player.r, W - player.r);
    player.y = clamp(drag.py + (p.y - drag.sy) * sens, player.r + 40, H - player.r - 10);
  });
  const endDrag = (ev) => { if (drag && ev.pointerId === drag.id) drag = null; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  window.addEventListener('keydown', (ev) => {
    keys.add(ev.key.toLowerCase());
    if (ev.key === ' ' || ev.key === 'Enter') {
      if (state === 'title' || (state === 'gameover' && gameoverDelay <= 0)) newRun();
      else if (state === 'paused') state = 'playing';
    }
    if (ev.key === 'p' || ev.key === 'Escape') {
      if (state === 'playing') state = 'paused';
      else if (state === 'paused') state = 'playing';
    }
  });
  window.addEventListener('keyup', (ev) => keys.delete(ev.key.toLowerCase()));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') state = 'paused';
  });
  window.addEventListener('blur', () => { if (state === 'playing') state = 'paused'; });
  window.addEventListener('resize', resize);

  // ---------------------------------------------------------------------------
  // Particules
  // ---------------------------------------------------------------------------
  function explode(x, y, color, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2);
      const s = rand(speed * 0.2, speed);
      particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.3, 0.8), max: 0.8, color, size: rand(1.5, 3.5) });
    }
  }

  // ---------------------------------------------------------------------------
  // Fond étoilé (3 couches de parallaxe)
  // ---------------------------------------------------------------------------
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
    player.hp -= 1;
    player.inv = 1.2;
    shake = 9;
    explode(player.x, player.y, '#4de8ff', 14, 180);
    if (player.hp <= 0) endRun(cause);
  }

  function killEnemy(e) {
    e.dead = true;
    kills += 1;
    score += e.def.score;
    explode(e.x, e.y, e.def.color, e.type === 'gunner' ? 26 : 14, e.type === 'gunner' ? 220 : 160);
    shake = Math.max(shake, e.type === 'gunner' ? 5 : 2);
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
    shake = Math.max(0, shake - 40 * dt);

    if (state === 'gameover') {
      gameoverDelay -= dt;
      for (const e of enemies) updateEnemy(e, dt * 0.3);
      return;
    }
    if (state !== 'playing') return;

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
      player.y = clamp(player.y + ky / n * 280 * dt, player.r + 40, H - player.r - 10);
    }

    // Tir automatique
    player.fireCd -= dt;
    if (player.fireCd <= 0) {
      player.fireCd += player.fireRate;
      bullets.push({ x: player.x, y: player.y - 14, vx: 0, vy: -player.bulletSpeed, r: 3, dmg: player.damage });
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

    // Projectiles
    for (const b of bullets) { b.x += b.vx * dt; b.y += b.vy * dt; }
    for (const b of enemyBullets) { b.x += b.vx * dt; b.y += b.vy * dt; }

    for (const e of enemies) updateEnemy(e, dt);

    // Collisions : tirs du joueur → ennemis
    for (const b of bullets) {
      if (b.dead) continue;
      for (const e of enemies) {
        if (e.dead || !hit(b, e)) continue;
        b.dead = true;
        e.hp -= b.dmg;
        e.flash = 0.08;
        explode(b.x, b.y, '#ffffff', 3, 90);
        if (e.hp <= 0) killEnemy(e);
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
    // flamme du réacteur
    const f = rand(6, 12);
    ctx.fillStyle = '#ff9d3a';
    ctx.beginPath();
    ctx.moveTo(-4, 10); ctx.lineTo(0, 10 + f); ctx.lineTo(4, 10);
    ctx.fill();
    // halo
    ctx.fillStyle = 'rgba(77,232,255,0.12)';
    ctx.beginPath(); ctx.arc(0, 2, 20, 0, Math.PI * 2); ctx.fill();
    // coque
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
    const color = e.flash > 0 ? '#ffffff' : e.def.color;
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
      // noyau : grossit pendant la charge du tir
      const core = e.charge > 0 ? 5 + (0.45 - e.charge) * 14 : 5;
      ctx.fillStyle = e.charge > 0 ? '#ffffff' : color;
      ctx.beginPath(); ctx.arc(0, 0, core, 0, Math.PI * 2); ctx.fill();
      // barre de vie
      if (e.hp < e.maxHp) {
        ctx.fillStyle = 'rgba(255,255,255,0.2)';
        ctx.fillRect(-16, -24, 32, 3);
        ctx.fillStyle = e.def.color;
        ctx.fillRect(-16, -24, 32 * e.hp / e.maxHp, 3);
      }
    }
    ctx.restore();
  }

  function text(str, x, y, size, color, align = 'center', weight = '700') {
    ctx.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  function drawHUD() {
    text(String(score), 14, 24, 20, '#ffffff', 'left');
    text('VAGUE ' + wave, W / 2, 24, 13, 'rgba(255,255,255,0.6)', 'center', '600');
    for (let i = 0; i < player.maxHp; i++) {
      const x = W - 18 - i * 22;
      ctx.fillStyle = i < player.hp ? '#4de8ff' : 'rgba(77,232,255,0.18)';
      ctx.beginPath();
      ctx.moveTo(x, 16); ctx.lineTo(x + 7, 30); ctx.lineTo(x - 7, 30);
      ctx.closePath(); ctx.fill();
    }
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
      ctx.fillStyle = '#9ff3ff';
      for (const b of bullets) ctx.fillRect(b.x - 1.5, b.y - 7, 3, 12);
      for (const e of enemies) drawEnemy(e);
      ctx.fillStyle = '#ff4fa3';
      for (const b of enemyBullets) {
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill();
      }
      if (state !== 'gameover') {
        const blink = player.inv > 0 && Math.floor(player.inv * 12) % 2 === 0;
        drawShip(player.x, player.y, blink ? 0.3 : 1);
      }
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
      if (best > 0) text('Meilleur score : ' + best, W / 2, H * 0.85, 13, 'rgba(255,255,255,0.7)', 'center', '600');
      text(VERSION, W - 10, H - 12, 10, 'rgba(255,255,255,0.3)', 'right', '500');
      return;
    }

    drawHUD();

    if (state === 'playing' && waveBanner > 0) {
      ctx.globalAlpha = Math.min(1, waveBanner);
      text('VAGUE ' + wave, W / 2, H * 0.4, 30, '#ffffff', 'center', '800');
      ctx.globalAlpha = 1;
    }

    if (state === 'paused') {
      ctx.fillStyle = 'rgba(5,6,15,0.7)';
      ctx.fillRect(0, 0, W, H);
      text('PAUSE', W / 2, H * 0.45, 32, '#ffffff', 'center', '800');
      text('Touchez pour reprendre', W / 2, H * 0.45 + 40, 14, 'rgba(255,255,255,0.7)', 'center', '500');
    }

    if (state === 'gameover' && lastRun) {
      ctx.fillStyle = 'rgba(5,6,15,0.72)';
      ctx.fillRect(0, 0, W, H);
      const y0 = H * 0.28;
      text('DÉTRUIT', W / 2, y0, 34, '#ff5a6e', 'center', '800');
      text(String(lastRun.score), W / 2, y0 + 60, 44, '#ffffff', 'center', '800');
      if (lastRun.score >= best && lastRun.score > 0) text('Nouveau record !', W / 2, y0 + 96, 14, '#4de8ff', 'center', '700');
      const lines = [
        ['Vague atteinte', String(lastRun.wave)],
        ['Ennemis détruits', String(lastRun.kills)],
        ['Durée', formatTime(lastRun.duration)],
        ['Abattu par', lastRun.cause],
        ['Meilleur score', String(best)],
      ];
      lines.forEach(([k, v], i) => {
        const y = y0 + 140 + i * 28;
        text(k, W / 2 - 110, y, 14, 'rgba(255,255,255,0.6)', 'left', '500');
        text(v, W / 2 + 110, y, 14, '#ffffff', 'right', '700');
      });
      if (gameoverDelay <= 0 && Math.floor(performance.now() / 600) % 2 === 0) {
        text('Touchez pour rejouer', W / 2, y0 + 310, 16, '#ffffff', 'center', '600');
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

  // Accès console pour le débogage : window.nebuleuse.runs()
  window.nebuleuse = { runs: () => store.get('runs', []), version: VERSION };
})();
