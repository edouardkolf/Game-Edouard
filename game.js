'use strict';
// Nébuleuse — v0.4 : ressenti (sons, musique, vibrations, effets visuels, nébuleuse par monde).
(() => {
  const VERSION = 'v0.4.1';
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
    if (typeof nebula !== 'undefined' && nebula.world) { nebula.prev = null; nebula.cur = makeNebula(nebula.world); }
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
  // Réglages (son, musique, vibrations)
  // ---------------------------------------------------------------------------
  const rawSettings = store.get('settings', {});
  const settings = {
    musicVol: rawSettings.musicVol ?? (rawSettings.music === false ? 0 : 0.7),
    sfxVol: rawSettings.sfxVol ?? (rawSettings.sfx === false ? 0 : 0.8),
    vibration: rawSettings.vibration ?? true,
  };
  // Courbe perceptive : un curseur à 50 % sonne vraiment « à moitié ».
  const gainOf = (v) => v * v;
  const writeSettings = () => store.set('settings', settings);

  function vibrate(pattern) {
    if (settings.vibration && navigator.vibrate) { try { navigator.vibrate(pattern); } catch (e) { /* ignore */ } }
  }

  // ---------------------------------------------------------------------------
  // Audio : effets synthétisés ; musique = audio/music.mp3 (musique synthétisée en secours)
  // ---------------------------------------------------------------------------
  const audio = { ctx: null, sfx: null, music: null, noise: null, last: {} };

  function initAudio() {
    if (!audio.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        audio.ctx = new AC();
        const master = audio.ctx.createGain();
        master.gain.value = 0.6;
        master.connect(audio.ctx.destination);
        audio.sfx = audio.ctx.createGain();
        audio.sfx.gain.value = gainOf(settings.sfxVol);
        audio.sfx.connect(master);
        audio.music = audio.ctx.createGain();
        audio.music.gain.value = 0;
        audio.lastMusic = -1;
        audio.music.connect(master);
        const len = audio.ctx.sampleRate;
        audio.noise = audio.ctx.createBuffer(1, len, audio.ctx.sampleRate);
        const data = audio.noise.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      } catch (e) { audio.ctx = null; return; }
    }
    if (audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {});
    connectTrack();
    playTrack();
  }

  // Morceau de musique : chargé en entier (fetch → blob) pour passer par le cache hors ligne,
  // puis branché sur le volume « musique » du mixage.
  const track = { el: null, loading: false, ready: false };
  function loadTrack() {
    if (track.loading) return;
    track.loading = true;
    fetch('audio/music.mp3')
      .then((r) => { if (!r.ok) throw new Error('musique absente'); return r.blob(); })
      .then((blob) => {
        const el = new Audio();
        el.src = URL.createObjectURL(blob);
        el.loop = true;
        el.preload = 'auto';
        track.el = el;
        connectTrack();
        playTrack();
      })
      .catch(() => { /* on garde la musique synthétisée */ });
  }
  function connectTrack() {
    if (track.ready || !track.el || !audio.ctx) return;
    try {
      audio.ctx.createMediaElementSource(track.el).connect(audio.music);
      track.ready = true;
    } catch (e) { /* ignore */ }
  }
  function playTrack() {
    if (!track.ready) return;
    if (settings.musicVol > 0 && !document.hidden) track.el.play().catch(() => {});
    else track.el.pause();
  }
  loadTrack();

  function applyAudioSettings() {
    if (!audio.ctx) return;
    const t = audio.ctx.currentTime;
    audio.sfx.gain.setTargetAtTime(gainOf(settings.sfxVol), t, 0.03);
    audio.lastMusic = -1; // le volume de la musique est réappliqué à l'image suivante
    playTrack();
  }

  // Limite la fréquence d'un même son (le tir est continu, il ne doit pas saturer).
  function allow(name, gap) {
    if (!audio.ctx || settings.sfxVol <= 0) return false;
    const now = audio.ctx.currentTime;
    if (audio.last[name] && now - audio.last[name] < gap) return false;
    audio.last[name] = now;
    return true;
  }

  function tone(o, out = audio.sfx) {
    const c = audio.ctx;
    const t = o.at ?? c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(o.freq, t);
    if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(o.freqEnd, t + o.dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.vol, t + (o.attack || 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    osc.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + o.dur + 0.02);
  }

  function noise(o, out = audio.sfx) {
    const c = audio.ctx;
    const t = o.at ?? c.currentTime;
    const src = c.createBufferSource();
    src.buffer = audio.noise;
    const f = c.createBiquadFilter();
    f.type = o.filter || 'lowpass';
    f.frequency.setValueAtTime(o.from, t);
    f.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
    const g = c.createGain();
    g.gain.setValueAtTime(o.vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f); f.connect(g); g.connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + o.dur + 0.02);
  }

  function arpeggio(freqs, step, type, vol) {
    const t = audio.ctx.currentTime;
    freqs.forEach((f, i) => tone({ freq: f, dur: step * 2.5, type, vol, at: t + i * step }));
  }

  let gemCombo = 0, gemComboT = 0;
  const SFX = {
    shoot: () => allow('shoot', 0.09) && tone({ freq: 1400, freqEnd: 700, dur: 0.04, type: 'square', vol: 0.012 }),
    hit: () => allow('hit', 0.04) && tone({ freq: 320, freqEnd: 200, dur: 0.04, type: 'square', vol: 0.03 }),
    explode: () => allow('explode', 0.03) && noise({ from: 2400, to: 200, dur: 0.22, vol: 0.22 }),
    bigExplode: () => {
      if (!allow('big', 0.05)) return;
      noise({ from: 1600, to: 80, dur: 0.6, vol: 0.4 });
      tone({ freq: 140, freqEnd: 40, dur: 0.5, type: 'sine', vol: 0.35 });
    },
    blast: () => allow('blast', 0.06) && noise({ from: 900, to: 120, dur: 0.35, vol: 0.25 }),
    missile: () => allow('missile', 0.12) && noise({ from: 600, to: 3000, dur: 0.18, vol: 0.06, filter: 'bandpass' }),
    playerHit: () => {
      if (!allow('phit', 0.1)) return;
      noise({ from: 3000, to: 100, dur: 0.4, vol: 0.45 });
      tone({ freq: 220, freqEnd: 55, dur: 0.35, type: 'sawtooth', vol: 0.25 });
    },
    shield: () => allow('shield', 0.1) && tone({ freq: 1600, freqEnd: 260, dur: 0.3, type: 'triangle', vol: 0.3 }),
    gem: () => {
      if (!allow('gem', 0.03)) return;
      gemCombo = gemComboT > 0 ? Math.min(gemCombo + 1, 12) : 0;
      gemComboT = 0.6;
      const f = 880 * 2 ** (gemCombo / 12);
      tone({ freq: f, freqEnd: f * 1.5, dur: 0.07, type: 'sine', vol: 0.09 });
    },
    levelUp: () => allow('lvl', 0.2) && arpeggio([523, 659, 784, 1047], 0.06, 'triangle', 0.18),
    pick: () => allow('pick', 0.1) && arpeggio([784, 1175], 0.05, 'square', 0.06),
    click: () => allow('click', 0.05) && tone({ freq: 1200, dur: 0.03, type: 'square', vol: 0.04 }),
    buy: () => allow('buy', 0.1) && arpeggio([660, 880, 1320], 0.05, 'square', 0.07),
    deny: () => allow('deny', 0.15) && tone({ freq: 140, freqEnd: 110, dur: 0.18, type: 'sawtooth', vol: 0.12 }),
    wave: () => allow('wave', 0.5) && arpeggio([392, 523], 0.09, 'triangle', 0.12),
    world: () => allow('world', 0.5) && arpeggio([262, 330, 392, 523, 659], 0.09, 'triangle', 0.16),
    gameover: () => allow('over', 1) && arpeggio([392, 311, 262, 196], 0.14, 'sawtooth', 0.12),
  };
  // N'appelle un son que si l'audio est prêt (premier toucher déjà fait).
  const sfx = (name) => { if (audio.ctx && settings.sfxVol > 0) SFX[name](); };

  // Musique de secours (si le fichier ne charge pas) : arpège en la mineur.
  const music = { next: 0, step: 0 };
  const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
  const ARP = [0, 1, 2, 1, 0, 1, 2, 3, 0, 1, 2, 1, 0, 2, 1, 3];
  const midi = (n) => 440 * 2 ** ((n - 69) / 12);
  // Plus présente pendant une partie que dans les menus.
  function musicLevel() { return gainOf(settings.musicVol) * (state === 'playing' || state === 'levelup' ? 0.9 : 0.55); }

  function scheduleMusic() {
    if (!audio.ctx || track.ready || settings.musicVol <= 0 || audio.ctx.state !== 'running') return;
    const c = audio.ctx;
    const eighth = 60 / 100 / 2;
    if (music.next < c.currentTime) music.next = c.currentTime + 0.05;
    const inRun = state === 'playing' || state === 'levelup' || state === 'paused';
    while (music.next < c.currentTime + 0.3) {
      const t = music.next;
      const chord = CHORDS[Math.floor(music.step / 16) % 4];
      const i = music.step % 16;
      const idx = ARP[i];
      const n = idx === 3 ? chord[0] + 12 : chord[idx];
      tone({ freq: midi(n + 12), dur: eighth * 0.9, type: 'triangle', vol: 0.1, at: t }, audio.music);
      if (i % 8 === 0) tone({ freq: midi(chord[0] - 12), dur: eighth * 7.5, type: 'sine', vol: 0.24, attack: 0.05, at: t }, audio.music);
      if (inRun && i % 2 === 1) noise({ from: 9000, to: 5000, dur: 0.04, vol: 0.05, filter: 'highpass', at: t }, audio.music);
      if (inRun && i % 4 === 0) tone({ freq: 110, freqEnd: 45, dur: 0.12, type: 'sine', vol: 0.36, at: t }, audio.music);
      music.next += eighth;
      music.step += 1;
    }
  }
  setInterval(scheduleMusic, 80);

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
    { id: 'shield', name: 'Bouclier', max: 3, color: '#5ef2c2',
      total: (n) => `Absorbe ${n} coup${n > 1 ? 's' : ''} par monde`,
      desc: (n) => (n === 1
        ? 'Absorbe un coup. Se recharge seulement au monde suivant (toutes les 5 vagues)'
        : `Absorbe ${n} coups par monde`) },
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

  // ---------------------------------------------------------------------------
  // Hangar : améliorations permanentes, achetées avec les crédits gagnés en partie.
  // desc(n) décrit l'effet total au niveau n.
  // ---------------------------------------------------------------------------
  const META = [
    { id: 'armor', tab: 'ship', name: 'Blindage', color: '#e9fdff', costs: [40, 120, 300, 600],
      desc: (n) => `Commence la partie avec ${n + 1} points de vie` },
    { id: 'cannons', tab: 'ship', name: 'Canons', color: '#ff6b6b', costs: [50, 100, 200, 350, 550],
      desc: (n) => `+${10 * n} % de dégâts pour toutes les armes` },
    { id: 'collector', tab: 'ship', name: 'Collecteur', color: '#7dff9b', costs: [30, 80, 180],
      desc: (n) => `+${20 * n} % de rayon de collecte des cristaux` },
    { id: 'nanobots', tab: 'ship', name: 'Nanorobots', color: '#5ef2c2', costs: [250],
      desc: () => 'Répare 1 point de vie toutes les 5 vagues' },
    { id: 'reroll', tab: 'tactic', name: 'Relance', color: '#4de8ff', costs: [60, 150, 300],
      desc: (n) => `Relancer les cartes proposées, ${n} fois par partie` },
    { id: 'banish', tab: 'tactic', name: 'Bannissement', color: '#ff5a6e', costs: [100, 250],
      desc: (n) => `Retirer un pouvoir du tirage, ${n} fois par partie` },
    { id: 'fourth', tab: 'tactic', name: 'Quatrième carte', color: '#b46bff', costs: [400],
      desc: () => '4 cartes proposées au lieu de 3' },
    { id: 'arsenal', tab: 'tactic', name: 'Arsenal de départ', color: '#ff9d3a', costs: [250, 600],
      desc: (n) => `Commence la partie avec ${n} pouvoir${n > 1 ? 's' : ''} au choix` },
    { id: 'training', tab: 'tactic', name: 'Entraînement', color: '#9ff3ff', costs: [70, 160, 320],
      desc: (n) => `+${10 * n} % d'expérience` },
    { id: 'prospect', tab: 'tactic', name: 'Prospection', color: '#ffd166', costs: [80, 200, 400],
      desc: (n) => `+${15 * n} % de crédits gagnés` },
  ];

  function loadSave() {
    const raw = store.get('save', null) || {};
    return { credits: raw.credits || 0, earned: raw.earned || 0, meta: raw.meta || {} };
  }
  let save = loadSave();
  const writeSave = () => store.set('save', save);
  const metaLvl = (id) => save.meta[id] || 0;

  const lvl = (id) => player.powers[id] || 0;

  function applyPowers() {
    player.fireRate = 0.16 / (1 + 0.2 * lvl('rate'));
    player.dmgMult = (1 + 0.3 * lvl('power')) * (1 + 0.1 * metaLvl('cannons'));
    player.shots = 1 + lvl('multi');
    player.pierce = lvl('pierce');
    player.ricochet = lvl('ricochet');
    player.burnLvl = lvl('burn');
    player.missileLvl = lvl('missile');
    player.orbCount = lvl('orbs');
    player.shieldLvl = lvl('shield');
    player.maxHp = 1 + metaLvl('armor') + lvl('hull');
    player.magnet = 75 * (1 + 0.7 * lvl('magnet')) * (1 + 0.2 * metaLvl('collector'));
  }

  function xpFor(level) {
    return Math.round(3 + level * 2.5 + level * level * 0.25);
  }

  // ---------------------------------------------------------------------------
  // Ennemis
  // ---------------------------------------------------------------------------
  const ENEMY = {
    drone:  { name: 'Drone',    r: 13, hp: 2, speed: 75,  score: 10, xp: 1, credits: 1, color: '#ff5a6e' },
    chaser: { name: 'Kamikaze', r: 10, hp: 1, speed: 160, score: 15, xp: 1, credits: 1, color: '#ffb340' },
    gunner: { name: 'Tourelle', r: 16, hp: 6, speed: 70,  score: 30, xp: 4, credits: 3, color: '#b46bff' },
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
    if (e.hp > 0) sfx('hit');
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
    runCredits += e.def.credits;
    sfx(e.type === 'gunner' ? 'bigExplode' : 'explode');
    if (e.type === 'gunner') floats.push({ x: e.x, y: e.y, text: '+' + e.def.credits, color: '#ffd166', life: 0.9 });
    explode(e.x, e.y, e.def.color, e.type === 'gunner' ? 26 : 14, e.type === 'gunner' ? 220 : 160);
    shake = Math.max(shake, e.type === 'gunner' ? 5 : 2);
    dropXp(e);
    if (e.burn > 0 && player.burnLvl >= 3) blast(e.x, e.y, 55, 2 * player.dmgMult);
  }

  // Explosion de zone (Incendiaire niv. 3) : peut déclencher des réactions en chaîne.
  function blast(x, y, radius, dmg) {
    rings.push({ x, y, r: 6, max: radius, life: 0.3 });
    sfx('blast');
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
        g.vy = Math.min(90, g.vy + 220 * dt);
        g.vx *= 0.95;
      }
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      if (d < player.r + 8) {
        g.dead = true;
        sfx('gem');
        gainXp(g.value);
      }
      if (g.y > H + 10) g.dead = true;
    }
    gems = gems.filter((g) => !g.dead);
  }

  function gainXp(v) {
    player.xp += v * player.xpMult;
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
  function rollChoices() {
    const n = 3 + metaLvl('fourth');
    const available = POWERS.filter((p) => lvl(p.id) < p.max && !banished.has(p.id));
    choices = shuffle(available.slice()).slice(0, n);
    for (const f of FILLERS) if (choices.length < n) choices.push(f);
  }

  function openLevelUp() {
    rollChoices();
    sfx('levelUp');
    vibrate(20);
    rings.push({ x: player.x, y: player.y, r: 10, max: 70, life: 0.3, color: '#7dff9b' });
    state = 'levelup';
    banishMode = false;
    levelupDelay = 0.5; // évite qu'un doigt encore posé valide une carte par accident
    drag = null;
  }

  function rerollChoices() {
    if (rerollsLeft <= 0) return;
    rerollsLeft -= 1;
    rerollsUsed += 1;
    sfx('click');
    banishMode = false;
    rollChoices();
    levelupDelay = 0.25;
  }

  function banishChoice(i) {
    const c = choices[i];
    if (!c || !POWER_BY_ID[c.id] || banishesLeft <= 0) return;
    banished.add(c.id);
    banishesLeft -= 1;
    sfx('deny');
    banishMode = false;
    const pool = POWERS.filter((p) => lvl(p.id) < p.max && !banished.has(p.id) && !choices.includes(p));
    if (pool.length) choices[i] = pool[Math.floor(Math.random() * pool.length)];
    else {
      const f = FILLERS.find((x) => !choices.includes(x));
      if (f) choices[i] = f; else choices.splice(i, 1);
    }
    levelupDelay = 0.25;
  }

  function pickChoice(i) {
    const c = choices[i];
    if (!c) return;
    const level = startPicks > 0 ? 0 : player.level - pendingLevelUps + 1; // 0 = arsenal de départ
    runPicks.push({ level, t: Math.round(runTime), offered: choices.map((x) => x.id), picked: c.id });
    if (startPicks > 0) startPicks -= 1;
    sfx('pick');
    if (c.id === 'repair') {
      player.hp = Math.min(player.maxHp, player.hp + 1);
    } else if (c.id === 'bonus') {
      score += 250;
    } else {
      player.powers[c.id] = lvl(c.id) + 1;
      applyPowers();
      if (c.id === 'hull') player.hp = Math.min(player.maxHp, player.hp + 1);
      if (c.id === 'shield') player.shieldCharges += 1; // la nouvelle charge est disponible tout de suite
    }
    pendingLevelUps -= 1;
    choices = [];
    if (pendingLevelUps > 0) openLevelUp();
    else state = 'playing';
  }

  function cardRect(i) {
    const n = Math.max(3, choices.length);
    const top = Math.max(150, H * 0.27);
    const bottom = H - 130; // place pour les boutons Relancer / Bannir
    const h = Math.min(96, (bottom - top) / n - 12);
    return { x: 20, y: top + i * (h + 12), w: W - 40, h };
  }

  function levelupButtons() {
    const y = H - 104;
    const w = (W - 52) / 2;
    return { reroll: { x: 20, y, w, h: 46 }, banish: { x: 32 + w, y, w, h: 46 } };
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
    const w = worldOf(n);
    if (w !== nebula.world) { setWorld(w); sfx('world'); } else sfx('wave');
  }

  // ---------------------------------------------------------------------------
  // État du jeu
  // ---------------------------------------------------------------------------
  let state = 'title'; // title | hangar | playing | levelup | paused | gameover
  let player = null;
  let bullets = [], enemyBullets = [], enemies = [], particles = [], gems = [], missiles = [], rings = [];
  let wave = 1, spawnQueue = [], spawnTimer = 0, waveBanner = 0, nextWaveTimer = 0;
  let score = 0, kills = 0, runTime = 0, shake = 0, gameoverDelay = 0;
  let pendingLevelUps = 0, choices = [], levelupDelay = 0, runPicks = [];
  let runCredits = 0, creditMult = 1, startPicks = 0;
  let rerollsLeft = 0, rerollsUsed = 0, banishesLeft = 0, banishMode = false, banished = new Set();
  let hangarTab = 'ship', hangarFlash = null, toast = null;
  let freeze = 0, damageFlash = 0, floats = [];
  let lastRun = null;
  let best = store.get('best', 0);

  function newRun() {
    player = {
      x: W / 2, y: H - 110, r: 11,
      hp: 1, inv: 0,
      fireCd: 0, bulletSpeed: 560,
      level: 1, xp: 0, xpNext: xpFor(1),
      powers: {},
      missileCd: 1, orbAngle: 0,
      shieldCharges: 0,
      xpMult: 1 + 0.1 * metaLvl('training'),
    };
    applyPowers();
    player.hp = player.maxHp;
    bullets = []; enemyBullets = []; enemies = []; particles = []; gems = []; missiles = []; rings = [];
    score = 0; kills = 0; runTime = 0; shake = 0; nextWaveTimer = 0;
    pendingLevelUps = 0; choices = []; runPicks = [];
    runCredits = 0; creditMult = 1 + 0.15 * metaLvl('prospect');
    floats = []; freeze = 0; damageFlash = 0;
    rerollsLeft = metaLvl('reroll'); rerollsUsed = 0;
    banishesLeft = metaLvl('banish'); banishMode = false; banished = new Set();
    startPicks = metaLvl('arsenal');
    pendingLevelUps = startPicks; // l'arsenal de départ s'ouvre dès la première image
    drag = null;
    startWave(1);
    state = 'playing';
  }

  function endRun(cause) {
    state = 'gameover';
    gameoverDelay = 0.9;
    if (score > best) { best = score; store.set('best', best); }
    const earned = Math.round(runCredits * creditMult);
    save.credits += earned;
    save.earned += earned;
    writeSave();
    lastRun = {
      date: new Date().toISOString(), version: VERSION,
      score, wave, level: player.level, duration: Math.round(runTime), kills, cause,
      build: { ...player.powers }, picks: runPicks,
      credits: earned, meta: { ...save.meta }, banished: [...banished], rerolls: rerollsUsed,
    };
    const runs = store.get('runs', []);
    runs.push(lastRun);
    store.set('runs', runs.slice(-200)); // journal local des parties, pour analyse plus tard
    explode(player.x, player.y, '#4de8ff', 40, 260);
    shake = 14;
    if (cause !== 'Abandon') { sfx('gameover'); vibrate([120, 60, 250]); }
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

  function titleButtons() {
    const y = Math.min(H * 0.62, H - 220);
    return { play: { x: 60, y, w: W - 120, h: 54 }, hangar: { x: 60, y: y + 68, w: W - 120, h: 48 } };
  }
  function gameoverButtons() {
    return { replay: { x: 40, y: H - 150, w: W - 80, h: 52 }, hangar: { x: 40, y: H - 86, w: W - 80, h: 46 } };
  }

  // Écran de réglages : deux curseurs de volume indépendants + vibrations.
  let settingsReturn = 'title', sliderDrag = null;
  const titleSettingsBtn = () => ({ x: W / 2 - 80, y: H - 70, w: 160, h: 40 });
  const pauseSettingsBtn = () => ({ x: W / 2 - 80, y: pauseButtons().resume.y - 56, w: 160, h: 40 });
  function settingsLayout() {
    return {
      sliders: [
        { key: 'musicVol', label: 'Musique', color: '#b46bff', x: 40, y: 190, w: W - 80 },
        { key: 'sfxVol', label: 'Effets sonores', color: '#4de8ff', x: 40, y: 290, w: W - 80 },
      ],
      vib: { x: 30, y: 350, w: W - 60, h: 50 },
      back: { x: 40, y: H - 120, w: W - 80, h: 52 },
    };
  }
  const sliderZone = (sl) => ({ x: sl.x - 20, y: sl.y - 50, w: sl.w + 40, h: 76 });
  function openSettings(from) { settingsReturn = from; sliderDrag = null; state = 'settings'; }
  function setSlider(sl, x) {
    settings[sl.key] = Math.round(clamp((x - sl.x) / sl.w, 0, 1) * 20) / 20;
    applyAudioSettings();
  }
  function settingsTap(p) {
    const L = settingsLayout();
    for (const sl of L.sliders) {
      if (inRect(p, sliderZone(sl))) { sliderDrag = sl; setSlider(sl, p.x); return; }
    }
    if (inRect(p, L.vib)) {
      settings.vibration = !settings.vibration;
      writeSettings();
      if (settings.vibration) vibrate(40);
      sfx('click');
    } else if (inRect(p, L.back)) {
      writeSettings();
      sfx('click');
      state = settingsReturn;
    }
  }

  canvas.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    initAudio();
    const p = toLogical(ev);
    if (state === 'settings') { settingsTap(p); return; }
    if (state === 'title') {
      const b = titleButtons();
      if (inRect(p, titleSettingsBtn())) { sfx('click'); openSettings('title'); return; }
      if (inRect(p, b.play)) { sfx('click'); newRun(); }
      else if (inRect(p, b.hangar)) { sfx('click'); state = 'hangar'; }
      if (state !== 'playing') return;
    }
    else if (state === 'hangar') { hangarTap(p); return; }
    else if (state === 'gameover') {
      if (gameoverDelay > 0) return;
      const b = gameoverButtons();
      if (inRect(p, b.replay)) { sfx('click'); newRun(); }
      else if (inRect(p, b.hangar)) { sfx('click'); state = 'hangar'; }
      return;
    }
    else if (state === 'paused') {
      const b = pauseButtons();
      if (inRect(p, pauseSettingsBtn())) { sfx('click'); openSettings('paused'); return; }
      if (inRect(p, b.resume)) { sfx('click'); state = 'playing'; abandonArmed = false; }
      else if (inRect(p, b.quit)) {
        if (abandonArmed) { abandonArmed = false; endRun('Abandon'); }
        else abandonArmed = true;
      }
      return;
    }
    else if (state === 'playing' && inRect(p, PAUSE_BTN)) { sfx('click'); pause(); return; }
    else if (state === 'levelup') { levelupTap(p); return; }
    if (state === 'playing' && player) {
      drag = { id: ev.pointerId, sx: p.x, sy: p.y, px: player.x, py: player.y };
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (sliderDrag && state === 'settings') { setSlider(sliderDrag, toLogical(ev).x); return; }
    if (!drag || ev.pointerId !== drag.id || state !== 'playing') return;
    const p = toLogical(ev);
    const sens = 1.25;
    player.x = clamp(drag.px + (p.x - drag.sx) * sens, player.r, W - player.r);
    player.y = clamp(drag.py + (p.y - drag.sy) * sens, player.r + 50, H - player.r - 10);
  });
  const endDrag = (ev) => { if (drag && ev.pointerId === drag.id) drag = null; };
  canvas.addEventListener('pointerup', (ev) => {
    initAudio();
    if (sliderDrag) {
      if (sliderDrag.key === 'sfxVol') { audio.last = {}; sfx('explode'); } // aperçu du volume des effets
      sliderDrag = null;
      writeSettings();
    }
    endDrag(ev);
  });
  canvas.addEventListener('pointercancel', endDrag);

  window.addEventListener('keydown', (ev) => {
    initAudio();
    keys.add(ev.key.toLowerCase());
    if (state === 'levelup' && levelupDelay <= 0) {
      const i = Number(ev.key) - 1;
      if (i >= 0 && i < choices.length) (banishMode ? banishChoice : pickChoice)(i);
      if (ev.key === 'r' && metaLvl('reroll')) rerollChoices();
      if (ev.key === 'b' && banishesLeft > 0) banishMode = !banishMode;
    }
    if (ev.key === ' ' || ev.key === 'Enter') {
      if (state === 'title' || state === 'hangar' || (state === 'gameover' && gameoverDelay <= 0)) newRun();
      else if (state === 'paused') state = 'playing';
    }
    if (ev.key === 'Escape' && state === 'settings') { writeSettings(); state = settingsReturn; return; }
    if (ev.key === 'p' || ev.key === 'Escape') {
      if (state === 'playing') pause();
      else if (state === 'paused') state = 'playing';
    }
  });
  window.addEventListener('keyup', (ev) => keys.delete(ev.key.toLowerCase()));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') pause();
    if (audio.ctx) {
      if (document.hidden) { audio.ctx.suspend().catch(() => {}); if (track.ready) track.el.pause(); }
      else { audio.ctx.resume().catch(() => {}); playTrack(); }
    }
  });
  window.addEventListener('blur', () => { if (state === 'playing') pause(); });
  window.addEventListener('resize', resize);

  function levelupTap(p) {
    if (levelupDelay > 0) return;
    const b = levelupButtons();
    if (metaLvl('reroll') && inRect(p, b.reroll)) { rerollChoices(); return; }
    if (metaLvl('banish') && inRect(p, b.banish)) {
      if (banishMode) banishMode = false;
      else if (banishesLeft > 0) banishMode = true;
      return;
    }
    for (let i = 0; i < choices.length; i++) {
      if (!inRect(p, cardRect(i))) continue;
      if (banishMode) banishChoice(i); else pickChoice(i);
      break;
    }
  }

  function hangarLayout() {
    const items = META.filter((m) => m.tab === hangarTab);
    const top = 158;
    const bottom = H - 178;
    const rh = Math.min(78, (bottom - top) / items.length);
    const rows = items.map((m, i) => {
      const y = top + i * rh;
      return { item: m, y, h: rh, btn: { x: W - 104, y: y + (rh - 38) / 2, w: 88, h: 38 } };
    });
    return {
      rows,
      tabShip: { x: 16, y: 104, w: (W - 32) / 2, h: 38 },
      tabTactic: { x: W / 2, y: 104, w: (W - 32) / 2, h: 38 },
      exp: { x: 16, y: H - 168, w: W / 2 - 24, h: 34 },
      imp: { x: W / 2 + 8, y: H - 168, w: W / 2 - 24, h: 34 },
      play: { x: 40, y: H - 124, w: W - 80, h: 52 },
      back: { x: 100, y: H - 64, w: W - 200, h: 40 },
    };
  }

  function hangarTap(p) {
    const L = hangarLayout();
    if (inRect(p, L.tabShip)) { sfx('click'); hangarTab = 'ship'; }
    else if (inRect(p, L.tabTactic)) { sfx('click'); hangarTab = 'tactic'; }
    else if (inRect(p, L.play)) { sfx('click'); newRun(); }
    else if (inRect(p, L.back)) { sfx('click'); state = 'title'; }
    else if (inRect(p, L.exp)) exportSave();
    else if (inRect(p, L.imp)) importSave();
    else for (const r of L.rows) if (inRect(p, r.btn)) buy(r.item);
  }

  function buy(m) {
    const n = metaLvl(m.id);
    if (n >= m.costs.length) return;
    const cost = m.costs[n];
    if (save.credits < cost) { hangarFlash = { id: m.id, ok: false, t: 0.4 }; sfx('deny'); return; }
    sfx('buy');
    save.credits -= cost;
    save.meta[m.id] = n + 1;
    writeSave();
    hangarFlash = { id: m.id, ok: true, t: 0.5 };
  }

  function showToast(text) { toast = { text, t: 2.5 }; }

  // Sauvegarde exportée sous forme de code texte, à coller dans une note pour la mettre à l'abri.
  function exportSave() {
    const data = { v: 1, save, best, runs: store.get('runs', []) };
    const code = 'NEB1:' + btoa(unescape(encodeURIComponent(JSON.stringify(data))));
    const fallback = () => window.prompt('Copiez ce code de sauvegarde :', code);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(() => showToast('Sauvegarde copiée dans le presse-papiers'), fallback);
    } else fallback();
  }

  function importSave() {
    const code = window.prompt('Collez votre code de sauvegarde :');
    if (!code) return;
    try {
      const data = JSON.parse(decodeURIComponent(escape(atob(code.trim().replace(/^NEB1:/, '')))));
      if (!data || !data.save) throw new Error('format');
      if (!window.confirm(`Remplacer la sauvegarde actuelle par celle-ci (${data.save.credits || 0} crédits) ?`)) return;
      save = { credits: data.save.credits || 0, earned: data.save.earned || 0, meta: data.save.meta || {} };
      writeSave();
      best = data.best || 0;
      store.set('best', best);
      if (Array.isArray(data.runs)) store.set('runs', data.runs);
      showToast('Sauvegarde importée');
    } catch (e) {
      showToast('Code de sauvegarde invalide');
    }
  }

  // ---------------------------------------------------------------------------
  // Mondes : un bloc de 5 vagues (plus tard, terminé par un boss). Chaque monde a sa nébuleuse.
  // ---------------------------------------------------------------------------
  const worldOf = (w) => Math.floor((w - 1) / 5) + 1;
  const WORLD_HUES = [215, 275, 325, 25, 165, 350];
  const nebula = { cur: null, prev: null, fade: 0, world: 0, y: 0 };

  function makeNebula(world) {
    const k = 2;
    const c = document.createElement('canvas');
    c.width = W * k;
    c.height = H * k;
    const g = c.getContext('2d');
    g.scale(k, k);
    const hue = WORLD_HUES[(world - 1) % WORLD_HUES.length];
    let seed = world * 7919;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    for (let i = 0; i < 8; i++) {
      const x = rnd() * W, y = rnd() * H, r = 90 + rnd() * 170;
      const h = hue + (rnd() - 0.5) * 70;
      const a = 0.08 + rnd() * 0.1;
      for (const dy of [-H, 0, H]) { // recopié en haut et en bas : défilement sans couture
        const grd = g.createRadialGradient(x, y + dy, 0, x, y + dy, r);
        grd.addColorStop(0, `hsla(${h},85%,55%,${a})`);
        grd.addColorStop(1, `hsla(${h},85%,55%,0)`);
        g.fillStyle = grd;
        g.fillRect(x - r, y + dy - r, r * 2, r * 2);
      }
    }
    return c;
  }

  function setWorld(world) {
    if (nebula.world === world && nebula.cur) return;
    nebula.prev = nebula.cur;
    nebula.cur = makeNebula(world);
    nebula.world = world;
    nebula.fade = nebula.prev ? 1 : 0;
  }

  function drawNebula() {
    if (!nebula.cur) setWorld(1);
    const y = nebula.y % H;
    const draw = (c, a) => {
      ctx.globalAlpha = a;
      ctx.drawImage(c, 0, y - H, W, H);
      ctx.drawImage(c, 0, y, W, H);
    };
    if (nebula.prev && nebula.fade > 0) draw(nebula.prev, nebula.fade);
    draw(nebula.cur, 1 - nebula.fade);
    ctx.globalAlpha = 1;
  }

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
    if (player.shieldCharges > 0) {
      player.shieldCharges -= 1;
      player.inv = 0.6;
      shake = 4;
      explode(player.x, player.y, '#5ef2c2', 18, 200);
      sfx('shield');
      vibrate(30);
      return;
    }
    player.hp -= 1;
    player.inv = 1.2;
    shake = 9;
    explode(player.x, player.y, '#4de8ff', 14, 180);
    sfx('playerHit');
    vibrate(90);
    freeze = 0.08;      // micro-pause : on sent l'impact
    damageFlash = 0.45; // écran rouge
    if (player.hp <= 0) endRun(cause);
  }

  function fire() {
    sfx('shoot');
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
        sfx('missile');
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

  }

  const ORB_RADIUS = 60;
  function orbPos(i) {
    const a = player.orbAngle + i * Math.PI * 2 / player.orbCount;
    return { x: player.x + Math.cos(a) * ORB_RADIUS, y: player.y + Math.sin(a) * ORB_RADIUS, r: 7 };
  }

  function update(dt) {
    damageFlash = Math.max(0, damageFlash - dt);
    gemComboT -= dt;
    nebula.y += 10 * dt;
    nebula.fade = Math.max(0, nebula.fade - dt / 3);
    if (state === 'title' || state === 'hangar' || (state === 'settings' && settingsReturn === 'title')) setWorld(1);
    if (audio.ctx) {
      const ml = musicLevel();
      if (ml !== audio.lastMusic) { audio.music.gain.setTargetAtTime(ml, audio.ctx.currentTime, 0.4); audio.lastMusic = ml; }
    }
    if (freeze > 0) { freeze -= dt; return; }
    for (const f of floats) { f.y -= 30 * dt; f.life -= dt; }
    floats = floats.filter((f) => f.life > 0);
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
    if (toast && (toast.t -= dt) <= 0) toast = null;
    if (hangarFlash && (hangarFlash.t -= dt) <= 0) hangarFlash = null;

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
    // Traînée du réacteur
    if (Math.random() < 0.8) {
      particles.push({ x: player.x + rand(-2, 2), y: player.y + 13, vx: rand(-15, 15), vy: rand(70, 130), life: 0.28, max: 0.3, color: Math.random() < 0.5 ? '#ff9d3a' : '#ffd166', size: rand(1.5, 2.6) });
    }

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
      if (nextWaveTimer <= 0) {
        score += wave * 20;
        runCredits += 3 + wave;
        if (wave % 5 === 0) {
          // Nouveau monde (toutes les 5 vagues ; plus tard, après chaque boss)
          const msgs = [];
          if (player.shieldLvl > 0 && player.shieldCharges < player.shieldLvl) {
            player.shieldCharges = player.shieldLvl;
            msgs.push('Bouclier rechargé');
          }
          if (metaLvl('nanobots') && player.hp < player.maxHp) {
            player.hp += 1;
            msgs.push('Nanorobots : +1 PV');
          }
          if (msgs.length) showToast(msgs.join(' · '));
        }
        startWave(wave + 1);
      }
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
        e.y -= e.type === 'gunner' ? 0.5 : 2.5; // léger recul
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

  function drawCredit(x, y, r) {
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.moveTo(x, y - r); ctx.lineTo(x + r * 0.75, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r * 0.75, y);
    ctx.closePath(); ctx.fill();
  }

  // Affiche ◆ montant, aligné à gauche, au centre ou à droite de x.
  function creditText(amount, x, y, size, align = 'left', color = '#ffd166') {
    setFont(size, '800');
    const label = String(amount);
    const iw = size * 0.75;
    const total = iw * 2 + 5 + ctx.measureText(label).width;
    const x0 = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
    drawCredit(x0 + iw, y, size * 0.5);
    text(label, x0 + iw * 2 + 5, y, size, color, 'left', '800');
  }

  function button(r, label, size, fill, color) {
    ctx.fillStyle = fill;
    roundRect(r.x, r.y, r.w, r.h, 12);
    ctx.fill();
    text(label, r.x + r.w / 2, r.y + r.h / 2, size, color, 'center', '800');
  }

  function buildSummary(powers) {
    return POWERS.filter((p) => powers[p.id]).map((p) => `${p.name} ${powers[p.id]}`).join(' · ');
  }

  function drawHUD() {
    text(String(score), 14, 22, 20, '#ffffff', 'left');
    text(`MONDE ${worldOf(wave)} · VAGUE ${wave}`, W / 2, 22, 12, 'rgba(255,255,255,0.6)', 'center', '600');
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
    creditText(Math.floor(runCredits * creditMult), bx + 52, by + 14, 11);
  }

  function drawLevelUp() {
    ctx.fillStyle = 'rgba(5,6,15,0.85)';
    ctx.fillRect(0, 0, W, H);
    const top = cardRect(0).y;
    const title = startPicks > 0 ? 'ARSENAL DE DÉPART' : 'NIVEAU ' + (player.level - pendingLevelUps + 1);
    text(title, W / 2, top - 62, startPicks > 0 ? 24 : 28, startPicks > 0 ? '#ff9d3a' : '#7dff9b', 'center', '800');
    text(banishMode ? 'Touchez le pouvoir à bannir pour cette partie' : 'Choisissez une amélioration', W / 2, top - 32, 13,
      banishMode ? '#ff5a6e' : 'rgba(255,255,255,0.65)', 'center', '500');
    const ready = levelupDelay <= 0;
    choices.forEach((c, i) => {
      const r = cardRect(i);
      const current = POWER_BY_ID[c.id] ? lvl(c.id) : null;
      const banishable = banishMode && current !== null;
      ctx.globalAlpha = ready ? (banishMode && !banishable ? 0.35 : 1) : 0.5;
      ctx.fillStyle = banishable ? 'rgba(255,90,110,0.1)' : 'rgba(255,255,255,0.06)';
      roundRect(r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      ctx.strokeStyle = banishable ? '#ff5a6e' : c.color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const ny = r.y + Math.min(24, r.h / 2);
      text(c.name, r.x + 16, ny, 17, c.color, 'left', '800');
      let badge = '';
      if (current === 0) badge = 'NOUVEAU';
      else if (current !== null) badge = `NIV ${current} → ${current + 1}`;
      if (badge) text(badge, r.x + r.w - 14, ny, 11, current === 0 ? '#7dff9b' : 'rgba(255,255,255,0.6)', 'right', '700');
      const next = current === null ? 1 : current + 1;
      const maxLines = Math.max(0, Math.min(3, Math.floor((r.h - 38) / 17)));
      wrap(c.desc(next), r.w - 32, 13, '500').slice(0, maxLines)
        .forEach((l, k) => text(l, r.x + 16, r.y + 50 + k * 17, 13, 'rgba(255,255,255,0.85)', 'left', '500'));
      ctx.globalAlpha = 1;
    });
    // Boutons Relancer / Bannir (débloqués au hangar)
    const b = levelupButtons();
    if (metaLvl('reroll')) {
      ctx.globalAlpha = rerollsLeft > 0 ? 1 : 0.35;
      button(b.reroll, `RELANCER · ${rerollsLeft}`, 14, 'rgba(77,232,255,0.15)', '#4de8ff');
    }
    if (metaLvl('banish')) {
      ctx.globalAlpha = banishesLeft > 0 || banishMode ? 1 : 0.35;
      if (banishMode) button(b.banish, 'ANNULER', 14, '#ff5a6e', '#05060f');
      else button(b.banish, `BANNIR · ${banishesLeft}`, 14, 'rgba(255,90,110,0.15)', '#ff5a6e');
    }
    ctx.globalAlpha = 1;
  }

  function drawTitle() {
    drawShip(W / 2, H * 0.45 + Math.sin(performance.now() / 500) * 6, 1);
    text('NÉBULEUSE', W / 2, H * 0.24, 38, '#4de8ff', 'center', '800');
    text('space shooter roguelite', W / 2, H * 0.24 + 34, 13, 'rgba(255,255,255,0.55)', 'center', '500');
    if (best > 0) text('Meilleur score : ' + best, W / 2, H * 0.24 + 62, 13, 'rgba(255,255,255,0.7)', 'center', '600');
    const b = titleButtons();
    button(b.play, 'JOUER', 20, '#4de8ff', '#05060f');
    button(b.hangar, '', 16, 'rgba(255,209,102,0.14)', '#ffd166');
    text('HANGAR', b.hangar.x + 24, b.hangar.y + b.hangar.h / 2, 16, '#ffd166', 'left', '800');
    creditText(save.credits, b.hangar.x + b.hangar.w - 22, b.hangar.y + b.hangar.h / 2, 15, 'right');
    const hy = b.hangar.y + b.hangar.h + 34;
    text('Glissez le doigt n\'importe où pour piloter', W / 2, hy, 11, 'rgba(255,255,255,0.45)', 'center', '500');
    text('Ramassez les cristaux verts pour monter de niveau', W / 2, hy + 18, 11, 'rgba(255,255,255,0.45)', 'center', '500');
    const sb = titleSettingsBtn();
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    roundRect(sb.x, sb.y, sb.w, sb.h, 10);
    ctx.fill();
    text('RÉGLAGES', W / 2, sb.y + sb.h / 2, 13, 'rgba(255,255,255,0.7)', 'center', '700');
    text(VERSION, W - 10, H - 12, 10, 'rgba(255,255,255,0.3)', 'right', '500');
  }

  function drawSettingsScreen() {
    ctx.fillStyle = 'rgba(5,6,15,0.92)';
    ctx.fillRect(0, 0, W, H);
    text('RÉGLAGES', W / 2, 80, 28, '#ffffff', 'center', '800');
    const L = settingsLayout();
    for (const sl of L.sliders) {
      const v = settings[sl.key];
      text(sl.label, sl.x, sl.y - 30, 15, '#ffffff', 'left', '700');
      text(v === 0 ? 'Coupé' : Math.round(v * 100) + ' %', sl.x + sl.w, sl.y - 30, 15, v === 0 ? 'rgba(255,255,255,0.4)' : sl.color, 'right', '700');
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      roundRect(sl.x, sl.y - 3, sl.w, 6, 3);
      ctx.fill();
      ctx.fillStyle = sl.color;
      if (v > 0) { roundRect(sl.x, sl.y - 3, Math.max(6, sl.w * v), 6, 3); ctx.fill(); }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(sl.x + sl.w * v, sl.y, sliderDrag === sl ? 14 : 11, 0, Math.PI * 2); ctx.fill();
    }
    const vb = L.vib;
    text('Vibrations', vb.x + 10, vb.y + vb.h / 2, 15, '#ffffff', 'left', '700');
    const sx = vb.x + vb.w - 62, sy = vb.y + vb.h / 2 - 14;
    ctx.fillStyle = settings.vibration ? '#5ef2c2' : 'rgba(255,255,255,0.15)';
    roundRect(sx, sy, 52, 28, 14);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(settings.vibration ? sx + 38 : sx + 14, sy + 14, 11, 0, Math.PI * 2); ctx.fill();
    wrap('Un son d\'essai joue quand on relâche le curseur des effets.', W - 80, 12, '500')
      .forEach((l, i) => text(l, W / 2, vb.y + 90 + i * 17, 12, 'rgba(255,255,255,0.4)', 'center', '500'));
    button(L.back, 'RETOUR', 17, '#4de8ff', '#05060f');
  }

  function drawHangar() {
    ctx.fillStyle = 'rgba(5,6,15,0.6)';
    ctx.fillRect(0, 0, W, H);
    text('HANGAR', W / 2, 46, 26, '#ffd166', 'center', '800');
    creditText(save.credits, W / 2, 80, 20, 'center');
    const L = hangarLayout();
    for (const [tab, r, label] of [['ship', L.tabShip, 'VAISSEAU'], ['tactic', L.tabTactic, 'TACTIQUE']]) {
      const active = hangarTab === tab;
      text(label, r.x + r.w / 2, r.y + r.h / 2, 14, active ? '#ffffff' : 'rgba(255,255,255,0.4)', 'center', '800');
      ctx.fillStyle = active ? '#ffd166' : 'rgba(255,255,255,0.1)';
      ctx.fillRect(r.x + 8, r.y + r.h - 3, r.w - 16, active ? 3 : 1);
    }
    for (const row of L.rows) {
      const m = row.item;
      const n = metaLvl(m.id);
      const maxed = n >= m.costs.length;
      const flash = hangarFlash && hangarFlash.id === m.id ? hangarFlash : null;
      if (flash) {
        ctx.fillStyle = flash.ok ? 'rgba(125,255,155,0.12)' : 'rgba(255,90,110,0.12)';
        roundRect(10, row.y + 2, W - 20, row.h - 4, 10);
        ctx.fill();
      }
      const ny = row.y + Math.min(20, row.h / 2 - 6);
      text(m.name, 22, ny, 15, m.color, 'left', '800');
      setFont(15, '800');
      const px = 22 + ctx.measureText(m.name).width + 10;
      for (let k = 0; k < m.costs.length; k++) {
        ctx.fillStyle = k < n ? m.color : 'rgba(255,255,255,0.14)';
        ctx.fillRect(px + k * 11, ny - 4, 8, 8);
      }
      if (row.h >= 50) {
        const lines = wrap(m.desc(maxed ? n : n + 1), W - 150, 12, '500').slice(0, row.h >= 60 ? 2 : 1);
        lines.forEach((l, k) => text(l, 22, ny + 21 + k * 15, 12, 'rgba(255,255,255,0.6)', 'left', '500'));
      }
      const r = row.btn;
      if (maxed) {
        text('MAX', r.x + r.w / 2, r.y + r.h / 2, 14, 'rgba(255,255,255,0.4)', 'center', '800');
      } else {
        const cost = m.costs[n];
        const ok = save.credits >= cost;
        ctx.fillStyle = ok ? 'rgba(255,209,102,0.2)' : 'rgba(255,255,255,0.05)';
        roundRect(r.x, r.y, r.w, r.h, 10);
        ctx.fill();
        creditText(cost, r.x + r.w / 2, r.y + r.h / 2, 14, 'center', ok ? '#ffd166' : 'rgba(255,255,255,0.35)');
      }
    }
    text('Exporter la sauvegarde', L.exp.x + L.exp.w / 2, L.exp.y + L.exp.h / 2, 12, 'rgba(255,255,255,0.5)', 'center', '600');
    text('Importer', L.imp.x + L.imp.w / 2, L.imp.y + L.imp.h / 2, 12, 'rgba(255,255,255,0.5)', 'center', '600');
    button(L.play, 'JOUER', 20, '#4de8ff', '#05060f');
    text('Retour', W / 2, L.back.y + L.back.h / 2, 14, 'rgba(255,255,255,0.55)', 'center', '600');
  }

  function drawGameover() {
    ctx.fillStyle = 'rgba(5,6,15,0.82)';
    ctx.fillRect(0, 0, W, H);
    const y0 = Math.max(60, H * 0.12);
    text(lastRun.cause === 'Abandon' ? 'ABANDON' : 'DÉTRUIT', W / 2, y0, 34, '#ff5a6e', 'center', '800');
    text(String(lastRun.score), W / 2, y0 + 56, 44, '#ffffff', 'center', '800');
    if (lastRun.score >= best && lastRun.score > 0) text('Nouveau record !', W / 2, y0 + 92, 14, '#4de8ff', 'center', '700');
    setFont(18, '800');
    creditText('+' + lastRun.credits, W / 2, y0 + 124, 18, 'center');
    const lines = [
      ['Vague atteinte', String(lastRun.wave)],
      ['Niveau', String(lastRun.level)],
      ['Ennemis détruits', String(lastRun.kills)],
      ['Durée', formatTime(lastRun.duration)],
      ['Abattu par', lastRun.cause],
      ['Meilleur score', String(best)],
    ];
    lines.forEach(([k, v], i) => {
      const y = y0 + 164 + i * 24;
      text(k, W / 2 - 115, y, 14, 'rgba(255,255,255,0.6)', 'left', '500');
      text(v, W / 2 + 115, y, 14, '#ffffff', 'right', '700');
    });
    const owned = buildSummary(lastRun.build);
    const yb = y0 + 164 + lines.length * 24 + 12;
    const bl = owned ? wrap(owned, W - 50, 12, '600') : [];
    if (owned && yb + 20 + bl.length * 17 < H - 160) {
      text('BUILD', W / 2, yb, 11, 'rgba(255,255,255,0.45)', 'center', '700');
      bl.forEach((l, k) => text(l, W / 2, yb + 20 + k * 17, 12, '#9ff3ff', 'center', '600'));
    }
    const b = gameoverButtons();
    ctx.globalAlpha = gameoverDelay > 0 ? 0.3 : 1;
    button(b.replay, 'REJOUER', 18, '#4de8ff', '#05060f');
    button(b.hangar, '', 16, 'rgba(255,209,102,0.14)', '#ffd166');
    text('HANGAR', b.hangar.x + 24, b.hangar.y + b.hangar.h / 2, 16, '#ffd166', 'left', '800');
    creditText(save.credits, b.hangar.x + b.hangar.w - 22, b.hangar.y + b.hangar.h / 2, 15, 'right');
    ctx.globalAlpha = 1;
  }

  function drawPause() {
    ctx.fillStyle = 'rgba(5,6,15,0.9)';
    ctx.fillRect(0, 0, W, H);
    text('PAUSE', W / 2, 62, 30, '#ffffff', 'center', '800');
    text(`Monde ${worldOf(wave)} · Vague ${wave} · Niv. ${player.level} · ${player.hp}/${player.maxHp} PV`, W / 2, 94, 13, 'rgba(255,255,255,0.6)', 'center', '500');
    const owned = POWERS.filter((p) => lvl(p.id) > 0);
    const top = 130;
    const sb = pauseSettingsBtn();
    const bottom = sb.y - 14;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    roundRect(sb.x, sb.y, sb.w, sb.h, 10);
    ctx.fill();
    text('RÉGLAGES', W / 2, sb.y + sb.h / 2, 13, 'rgba(255,255,255,0.7)', 'center', '700');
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
    drawNebula();

    if (shake > 0) ctx.translate(rand(-shake, shake) * 0.5, rand(-shake, shake) * 0.5);

    for (const s of stars) {
      ctx.fillStyle = `rgba(200,215,255,${0.25 + s.layer * 0.25})`;
      ctx.fillRect(s.x * W, s.y * H, s.size, s.size * (1 + s.layer));
    }

    const fromPause = state === 'settings' && settingsReturn === 'paused';
    const inRun = player && (['playing', 'levelup', 'paused', 'gameover'].includes(state) || fromPause);
    if (inRun) {
      // Cristaux d'expérience
      ctx.fillStyle = '#7dff9b';
      const tw = performance.now() / 90;
      for (const g of gems) {
        ctx.globalAlpha = 0.7 + 0.3 * Math.sin(tw + g.x);
        ctx.beginPath();
        ctx.moveTo(g.x, g.y - g.r); ctx.lineTo(g.x + g.r * 0.7, g.y); ctx.lineTo(g.x, g.y + g.r); ctx.lineTo(g.x - g.r * 0.7, g.y);
        ctx.closePath(); ctx.fill();
      }
      ctx.globalAlpha = 1;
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
        if (state === 'playing' && player.fireCd > player.fireRate * 0.55) {
          ctx.fillStyle = 'rgba(233,253,255,0.85)';
          ctx.beginPath(); ctx.arc(player.x, player.y - 17, 3.5, 0, Math.PI * 2); ctx.fill();
        }
        // Un anneau par charge de bouclier
        ctx.strokeStyle = 'rgba(94,242,194,0.8)';
        ctx.lineWidth = 2;
        for (let i = 0; i < player.shieldCharges; i++) {
          ctx.beginPath(); ctx.arc(player.x, player.y + 1, 22 + i * 5, 0, Math.PI * 2); ctx.stroke();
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
      ctx.strokeStyle = r.color || '#ff8c42';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    }
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    for (const f of floats) {
      ctx.globalAlpha = Math.min(1, f.life * 2);
      text(f.text, f.x, f.y, 13, f.color, 'center', '800');
    }
    ctx.globalAlpha = 1;
    if (damageFlash > 0) {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.fillStyle = `rgba(255,40,70,${damageFlash * 0.5})`;
      ctx.fillRect(0, 0, W, H);
    }

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (state === 'title') drawTitle();
    else if (state === 'hangar') drawHangar();
    else if (state === 'settings') {
      if (fromPause) drawHUD(); else drawTitle();
      drawSettingsScreen();
    }
    else {
      drawHUD();
      if (state === 'playing' && waveBanner > 0) {
        ctx.globalAlpha = Math.min(1, waveBanner);
        if ((wave - 1) % 5 === 0) {
          const hue = WORLD_HUES[(worldOf(wave) - 1) % WORLD_HUES.length];
          text('MONDE ' + worldOf(wave), W / 2, H * 0.38, 36, `hsl(${hue},90%,72%)`, 'center', '800');
          text('VAGUE ' + wave, W / 2, H * 0.38 + 36, 16, 'rgba(255,255,255,0.8)', 'center', '700');
        } else {
          text('VAGUE ' + wave, W / 2, H * 0.4, 30, '#ffffff', 'center', '800');
        }
        ctx.globalAlpha = 1;
      }
      if (state === 'levelup') drawLevelUp();
      if (state === 'paused') drawPause();
      if (state === 'gameover' && lastRun) drawGameover();
    }

    if (toast) {
      ctx.globalAlpha = Math.min(1, toast.t * 2);
      const tw = Math.min(W - 40, wrap(toast.text, W - 60, 13, '600').length > 1 ? W - 40 : (setFont(13, '600'), ctx.measureText(toast.text).width + 32));
      ctx.fillStyle = 'rgba(20,24,40,0.95)';
      roundRect(W / 2 - tw / 2, 8, tw, 36, 10);
      ctx.fill();
      text(toast.text, W / 2, 26, 13, '#ffffff', 'center', '600');
      ctx.globalAlpha = 1;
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
      grant(id, n = 1) { if (player && POWER_BY_ID[id]) { player.powers[id] = Math.min(POWER_BY_ID[id].max, lvl(id) + n); applyPowers(); if (id === 'shield') player.shieldCharges = lvl('shield'); } },
      wave(n) { if (player) { enemies = []; startWave(n); } },
      state: () => state,
      music: () => ({ ready: track.ready, playing: !!track.el && !track.el.paused, time: track.el ? Math.round(track.el.currentTime * 10) / 10 : 0, gain: audio.music ? Math.round(audio.music.gain.value * 100) / 100 : null }),
      player: () => player && { hp: player.hp, maxHp: player.maxHp, shield: player.shieldCharges, wave },
      credits(n) { save.credits += n; writeSave(); },
      reset() { save = { credits: 0, earned: 0, meta: {} }; writeSave(); },
    },
  };
})();
