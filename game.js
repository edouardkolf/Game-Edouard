'use strict';
// Nébuleuse — v0.6.2 : Sentinelle I en deux phases (rayon vertical puis rayons en V), PV des boss fixes.
(() => {
  const VERSION = 'v0.6.2';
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
    remove(key) {
      try { localStorage.removeItem('nebuleuse.' + key); } catch (e) { /* ignore */ }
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

  // Morceaux de musique : chargés en entier (fetch → blob) pour passer par le cache hors ligne,
  // chacun avec son propre volume pour passer de l'un à l'autre en fondu.
  const tracks = {
    main: { url: 'audio/music.mp3', el: null, gain: null, loading: false, ready: false },
    boss: { url: 'audio/boss.mp3', el: null, gain: null, loading: false, ready: false },
  };
  let currentTrack = 'main';
  function loadTrack(t) {
    if (t.loading) return;
    t.loading = true;
    fetch(t.url)
      .then((r) => { if (!r.ok) throw new Error('musique absente'); return r.blob(); })
      .then((blob) => {
        const el = new Audio();
        el.src = URL.createObjectURL(blob);
        el.loop = true;
        el.preload = 'auto';
        t.el = el;
        connectTrack();
        playTrack();
      })
      .catch(() => { /* on garde la musique synthétisée */ });
  }
  function connectTrack() {
    if (!audio.ctx) return;
    for (const t of Object.values(tracks)) {
      if (t.ready || !t.el) continue;
      try {
        t.gain = audio.ctx.createGain();
        t.gain.gain.value = 0;
        audio.ctx.createMediaElementSource(t.el).connect(t.gain);
        t.gain.connect(audio.music);
        t.ready = true;
      } catch (e) { /* ignore */ }
    }
  }
  const activeTrack = () => (tracks[currentTrack].ready ? currentTrack : 'main');
  function playTrack() {
    if (!audio.ctx) return;
    const want = activeTrack();
    const now = audio.ctx.currentTime;
    for (const [name, t] of Object.entries(tracks)) {
      if (!t.ready) continue;
      const on = name === want && settings.musicVol > 0 && !document.hidden;
      t.gain.gain.cancelScheduledValues(now);
      t.gain.gain.setValueAtTime(t.gain.gain.value, now);
      if (on) {
        if (t.el.paused) t.el.play().catch(() => {});
        t.gain.gain.linearRampToValueAtTime(1, now + 1.2);
      } else if (!t.el.paused) {
        t.gain.gain.linearRampToValueAtTime(0, now + 1.2);
        setTimeout(() => { if (activeTrack() !== name || settings.musicVol <= 0 || document.hidden) t.el.pause(); }, 1300);
      }
    }
  }
  function setTrack(name) {
    if (currentTrack === name) return;
    currentTrack = name;
    if (name === 'boss' && tracks.boss.el) tracks.boss.el.currentTime = 0; // le thème du boss repart du début
    playTrack();
  }
  loadTrack(tracks.main);
  loadTrack(tracks.boss);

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
    siren: () => {
      if (!allow('siren', 2)) return;
      const t = audio.ctx.currentTime;
      for (let i = 0; i < 4; i++) {
        tone({ freq: 520, freqEnd: 780, dur: 0.38, type: 'sawtooth', vol: 0.09, at: t + i * 0.8 });
        tone({ freq: 780, freqEnd: 520, dur: 0.38, type: 'sawtooth', vol: 0.09, at: t + i * 0.8 + 0.4 });
      }
    },
    charge: () => allow('charge', 0.3) && tone({ freq: 200, freqEnd: 900, dur: 0.45, type: 'triangle', vol: 0.08 }),
    bossShot: () => allow('bshot', 0.12) && noise({ from: 1800, to: 400, dur: 0.15, vol: 0.12, filter: 'bandpass' }),
    bossDeath: () => {
      if (!allow('bdeath', 1)) return;
      const t = audio.ctx.currentTime;
      for (let i = 0; i < 4; i++) noise({ from: 2000, to: 60, dur: 0.7, vol: 0.4, at: t + i * 0.18 });
      tone({ freq: 90, freqEnd: 30, dur: 1.4, type: 'sine', vol: 0.5 });
    },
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
    if (!audio.ctx || tracks.main.ready || settings.musicVol <= 0 || audio.ctx.state !== 'running') return;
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

  // ---------------------------------------------------------------------------
  // Profils : jusqu'à 5 pilotes, chacun avec ses crédits, son hangar, son record et son journal.
  // Clés : nebuleuse.profiles = { active, next, list: [{ id, name, color, created }] },
  // puis nebuleuse.<id>.save / .best / .runs. Les réglages (volumes, vibrations) restent communs.
  // ---------------------------------------------------------------------------
  const MAX_PROFILES = 5;
  const PROFILE_COLORS = ['#4de8ff', '#ffd166', '#ff6bd5', '#7dff9b', '#ff9d3a'];
  const HANGAR_MAX = META.reduce((a, m) => a + m.costs.length, 0);
  const profileColor = (p) => PROFILE_COLORS[p.color % PROFILE_COLORS.length];

  function loadProfiles() {
    const raw = store.get('profiles', null);
    if (raw && Array.isArray(raw.list)) return { active: raw.active || null, next: raw.next || raw.list.length + 1, list: raw.list };
    // Première ouverture en v0.6 : la progression existante devient le premier pilote.
    // Les anciennes clés (save, best, runs) sont laissées en place, comme copie de secours.
    const p = { active: null, next: 1, list: [] };
    const oldSave = store.get('save', null), oldBest = store.get('best', 0), oldRuns = store.get('runs', []);
    if (oldSave || oldBest || oldRuns.length) {
      const id = 'p' + p.next++;
      p.list.push({ id, name: 'Pilote 1', color: 0, created: new Date().toISOString() });
      store.set(id + '.save', oldSave || {});
      store.set(id + '.best', oldBest);
      store.set(id + '.runs', oldRuns);
      p.active = id;
    }
    store.set('profiles', p);
    return p;
  }
  const profiles = loadProfiles();
  const writeProfiles = () => store.set('profiles', profiles);
  const activeProfile = () => profiles.list.find((p) => p.id === profiles.active) || null;
  // Stockage du pilote actif.
  const pstore = {
    get: (key, fallback) => (profiles.active ? store.get(profiles.active + '.' + key, fallback) : fallback),
    set: (key, value) => { if (profiles.active) store.set(profiles.active + '.' + key, value); },
  };

  function loadSave() {
    const raw = pstore.get('save', null) || {};
    return { credits: raw.credits || 0, earned: raw.earned || 0, meta: raw.meta || {} };
  }
  let save = loadSave();
  const writeSave = () => pstore.set('save', save);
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
    // Design provisoire, le même pour tous les mini-boss et pour tous les boss : seuls les PV changent.
    miniboss: { name: 'Sentinelle', r: 30, hp: 1, speed: 70, score: 300,  xp: 15, credits: 20, color: '#ff4fa3' },
    boss:     { name: 'Cuirassé',   r: 44, hp: 1, speed: 55, score: 1000, xp: 30, credits: 50, color: '#ffb340' },
    escort:   { name: 'Escorteur',  r: 14, hp: 1, speed: 0,  score: 40,   xp: 3,  credits: 3,  color: '#ffd27a' },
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
    if (e.boss) { updateBoss(e, dt); return; }
    if (e.type === 'escort') { updateEscort(e, dt); return; }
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

  // ---------------------------------------------------------------------------
  // Boss : la dernière vague de chaque monde. Mini-boss aux vagues 5, 15, 25, 35, 45 ;
  // boss aux vagues 10, 20, 30, 40, 50 (le 5e boss, en vague 50, sera le boss final).
  // ---------------------------------------------------------------------------
  const isBossWave = (n) => n % 5 === 0;
  const bossKindOf = (n) => (n % 10 === 0 ? 'boss' : 'miniboss');
  const BOSS_FIGHT_SECONDS = { miniboss: 65, boss: 120 }; // durée visée en jouant normalement
  const BOSS_WARNING = 3.5;

  // DPS théorique du build contre une grosse cible. Les PV du boss en découlent,
  // pour que le combat dure 1 à 2 minutes quel que soit le build.
  function expectedDps() {
    const main = player.shots * player.dmgMult / player.fireRate * 0.35; // mesuré : ~1 tir sur 3 touche un boss mobile
    const missiles = player.missileLvl * 3 * player.dmgMult / 1.6;
    const burn = player.burnLvl * 0.9 * player.dmgMult;
    return main + missiles + burn;
  }

  function spawnBoss(kind) {
    const e = spawnEnemy(kind, W / 2, -60);
    e.boss = true;
    // Boss conçus : PV fixes, pour qu'un meilleur build (et le hangar) raccourcisse le combat.
    // Boss provisoires : PV calculés sur le build en attendant leur conception.
    const index = kind === 'boss' ? wave / 10 : (wave + 5) / 10; // 1er, 2e… de sa catégorie
    const fixedHp = BOSS_HP[kind][index];
    e.hp = e.maxHp = fixedHp || Math.round(expectedDps() * BOSS_FIGHT_SECONDS[kind]);
    e.credits = e.def.credits + 3 * wave;
    e.score = e.def.score + 20 * wave;
    e.targetY = kind === 'boss' ? 140 : 118;
    e.attackCd = 1.2;
    e.charge = 0; e.step = 0;
    e.burst = 0; e.burstT = 0;
    e.spiral = 0; e.spiralT = 0; e.spiralA = 0; e.arms = 2;
    // Patterns conçus un par un ; les boss pas encore conçus gardent le pattern provisoire.
    e.pattern = BOSS_PATTERNS[kind][index] || 'legacy';
    e.phase = 'patrol'; e.phaseT = 0; e.glow = 0; e.patrolT = 0;
    e.zoneCd = 1.5; e.shotCd = 2; e.escortCd = 0;
    activeBoss = e;
    bossFight = { wave, kind, hp: e.maxHp, start: runTime };
  }

  function bossBullet(e, a, sp, r = 6) {
    sp *= 1 + 0.01 * wave;
    enemyBullets.push({
      x: e.x + Math.cos(a) * e.r * 0.5, y: e.y + Math.sin(a) * e.r * 0.5,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r, source: 'Tir de ' + e.def.name,
    });
  }

  // Calibrés pour un build sans hangar (~4 pouvoirs en vague 5, ~8 en vague 10) :
  // environ 80 s et 100 s de combat ; plus court avec de bons pouvoirs ou des Canons.
  const BOSS_HP = {
    miniboss: { 1: 800 },
    boss: { 1: 2400 },
  };
  const ESCORT_HP = 45;
  const BOSS_PATTERNS = {
    miniboss: { 1: 'laser' }, // Sentinelle I : rayon vertical annoncé
    boss: { 1: 'barrage' },   // Cuirassé I : barrage horizontal annoncé, escorteurs, tirs en éventail
  };

  // Zones de tir annoncées : visibles en pointillés pendant `warn` secondes, puis tir pendant `fire`.
  let hazards = [];
  const HAZARD_FIRE = 0.5;
  function addHazard(h) {
    h.warnMax = h.warn;
    h.fire = HAZARD_FIRE;
    hazards.push(h);
    if (audio.ctx) tone({ freq: 160, freqEnd: 620, dur: h.warn, type: 'sawtooth', vol: 0.035 });
    return h;
  }
  // Longueur d'un rayon jusqu'au bord de l'écran.
  function rayLen(h) {
    const c = Math.cos(h.a), sn = Math.sin(h.a);
    const tx = c > 1e-6 ? (W - h.x0) / c : c < -1e-6 ? -h.x0 / c : Infinity;
    const ty = sn > 1e-6 ? (H - h.y0) / sn : sn < -1e-6 ? -h.y0 / sn : Infinity;
    return Math.min(tx, ty) + 20;
  }
  function hazardHits(h) {
    const m = 3; // un poil de tolérance : il faut que le centre du vaisseau soit dans la zone
    if (h.kind === 'ray') {
      const dx = player.x - h.x0, dy = player.y - h.y0;
      const along = dx * Math.cos(h.a) + dy * Math.sin(h.a);
      const across = -dx * Math.sin(h.a) + dy * Math.cos(h.a);
      return along > 0 && Math.abs(across) < h.w / 2 + m;
    }
    return Math.abs(player.y - (h.y + h.h / 2)) < h.h / 2 + m;
  }
  function updateHazards(dt) {
    for (const h of hazards) {
      if (h.warn > 0) {
        h.warn -= dt;
        if (h.warn <= 0) {
          if (audio.ctx && allow('beam', 0.15)) {
            noise({ from: 2600, to: 300, dur: 0.5, vol: 0.22 });
            tone({ freq: 110, freqEnd: 70, dur: 0.5, type: 'sawtooth', vol: 0.12 });
          }
          shake = Math.max(shake, 5);
        }
        continue;
      }
      h.fire -= dt;
      if (player.inv <= 0 && hazardHits(h)) {
        damagePlayer(h.source);
        if (state !== 'playing') return;
      }
    }
    hazards = hazards.filter((h) => h.fire > 0);
  }

  const approach = (v, target, maxStep) => v + clamp(target - v, -maxStep, maxStep);

  // Sentinelle I.
  // Phase 1 : se place au-dessus du vaisseau, rayon vertical annoncé (la colonne le contient toujours).
  // Phase 2 (sous 50 %) : se décale sur le côté et tire deux rayons en V, l'un passant par le vaisseau.
  // Rafales visées entre deux rayons ; anneau lent en phase 2.
  function updateLaser(e, dt, rage) {
    const w = rage ? 64 : 80;
    e.shotCd -= dt;
    if (e.shotCd <= 0 && e.phase !== 'fire') {
      e.shotCd = rage ? 1.7 : 2.1;
      e.burst = rage ? 5 : 4; e.burstT = 0;
    }
    if (e.phase === 'patrol') {
      e.patrolT += dt;
      e.x = approach(e.x, W / 2 + Math.sin(e.patrolT * 0.6) * (W / 2 - e.r - 16), 120 * dt);
      e.zoneCd -= dt;
      if (e.zoneCd <= 0) {
        e.phase = 'align'; e.phaseT = 0;
        e.offset = rage ? rand(-40, 40) : rand(-1, 1) * (w / 2 - 16);
      }
    } else if (e.phase === 'align') {
      e.phaseT += dt;
      // Phase 1 : au-dessus du vaisseau. Phase 2 : vers le centre, d'où partent les rayons en V.
      const tx = clamp((rage ? W / 2 : player.x) + e.offset, e.r + 6, W - e.r - 6);
      e.x = approach(e.x, tx, 320 * dt);
      e.glow = Math.min(1, e.phaseT * 2) * 0.5;
      const ready = rage ? Math.abs(e.x - tx) < 6 : Math.abs(player.x - e.x) < w / 2 - 4;
      if ((e.phaseT > 0.3 && ready) || e.phaseT > 1.5) {
        e.phase = 'fire';
        const warn = rage ? 1.2 : 1.3;
        e.phaseT = warn + HAZARD_FIRE;
        const src = 'Rayon de ' + e.def.name;
        if (!rage) {
          addHazard({ kind: 'ray', x0: e.x, y0: e.y, a: Math.PI / 2, w, warn, owner: e, color: e.def.color, source: src });
        } else {
          // V symétrique : une branche passe par le vaisseau (pas forcément en son centre).
          const dx = player.x - e.x, dy = Math.max(30, player.y - e.y);
          const d = Math.hypot(dx, dy);
          const jitter = rand(-1, 1) * Math.atan((w / 2 - 12) / d);
          const spread = Math.max(0.16, Math.abs(Math.atan2(dx, dy) + jitter)); // écart à la verticale
          const made = [];
          for (const ang of [Math.PI / 2 - spread, Math.PI / 2 + spread]) {
            made.push(addHazard({ kind: 'ray', x0: e.x, y0: e.y, a: ang, w, warn, owner: e, color: e.def.color, source: src }));
          }
          // Caché dans le creux du V ? Un troisième rayon le vise directement.
          if (!made.some(hazardHits)) {
            addHazard({ kind: 'ray', x0: e.x, y0: e.y, a: Math.atan2(dy, dx) + jitter, w, warn, owner: e, color: e.def.color, source: src });
          }
          const off = Math.random() * Math.PI; // anneau lent : se mettre à l'abri devient plus dur
          for (let i = 0; i < 10; i++) bossBullet(e, off + i * Math.PI / 5, 110, 5);
        }
      }
    } else if (e.phase === 'fire') {
      e.phaseT -= dt;
      e.glow = 1;
      if (e.phaseT <= 0) { e.phase = 'patrol'; e.glow = 0; e.zoneCd = rage ? 1.8 : 2.2; e.patrolT = Math.asin(clamp((e.x - W / 2) / (W / 2 - e.r - 16), -1, 1)) / 0.6; }
    }
  }

  // Cuirassé I : barrage horizontal annoncé sur la hauteur du vaisseau (2 barrages en rage),
  // éventails de tirs visés, deux escorteurs qui reviennent s'ils sont détruits.
  function updateBarrage(e, dt, rage) {
    e.patrolT += dt;
    e.x = approach(e.x, W / 2 + Math.sin(e.patrolT * 0.4) * (W / 2 - e.r - 16), 100 * dt);
    // Tirs normaux : éventail visé
    e.shotCd -= dt;
    if (e.shotCd <= 0) {
      e.shotCd = rage ? 1.3 : 1.8;
      const n = rage ? 7 : 5;
      const base = Math.atan2(player.y - e.y, player.x - e.x);
      for (let i = 0; i < n; i++) bossBullet(e, base + (i - (n - 1) / 2) * 0.16, 180);
      sfx('bossShot');
    }
    // Barrage : la bande contient forcément la position du vaisseau au début de l'annonce
    e.zoneCd -= dt;
    e.glow = hazards.some((h) => h.owner === e) ? 1 : 0;
    if (e.zoneCd <= 0 && !e.glow) {
      const h = rage ? 100 : 110;
      const minTop = 60, maxTop = H - h;
      const top = clamp(player.y - rand(16, h - 16), minTop, maxTop);
      const warn = rage ? 1.1 : 1.6;
      const src = 'Barrage du ' + e.def.name;
      addHazard({ kind: 'band', y: top, h, warn, owner: e, color: e.def.color, source: src });
      if (rage) { // une seconde bande, ailleurs, qui réduit les refuges
        const gap = 80;
        const spots = [];
        if (top - gap - h >= minTop) spots.push(rand(minTop, top - gap - h));
        if (top + h + gap <= maxTop) spots.push(rand(top + h + gap, maxTop));
        if (spots.length) addHazard({ kind: 'band', y: spots[Math.floor(Math.random() * spots.length)], h, warn, owner: e, color: e.def.color, source: src });
      }
      e.zoneCd = (rage ? 3.5 : 4.5) + warn + HAZARD_FIRE;
    }
    // Escorteurs : deux, de chaque côté ; reviennent quelques secondes après avoir été détruits
    const escorts = enemies.filter((x) => x.type === 'escort' && !x.dead);
    if (!escorts.length) {
      e.escortCd -= dt;
      if (e.escortCd <= 0) {
        for (const side of [-1, 1]) {
          const x = spawnEnemy('escort', clamp(e.x + side * 80, 20, W - 20), -30);
          x.side = side; x.owner = e;
          x.hp = x.maxHp = ESCORT_HP;
          x.shotCd = 1.5 + (side > 0 ? 0.8 : 0); x.charge = 0;
        }
        e.escortCd = rage ? 7 : 10;
      }
    }
  }

  function updateEscort(e, dt) {
    const o = e.owner;
    if (o && !o.dead) {
      e.x = approach(e.x, clamp(o.x + e.side * 80, e.r + 4, W - e.r - 4), 220 * dt);
      e.y = approach(e.y, o.y + 36, 160 * dt);
    }
    if (state !== 'playing' || e.y < 40) return;
    if (e.charge > 0) {
      e.charge -= dt;
      if (e.charge <= 0) {
        const a = Math.atan2(player.y - e.y, player.x - e.x);
        const sp = 200 * (1 + 0.01 * wave);
        enemyBullets.push({ x: e.x, y: e.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 5, source: "Tir d'Escorteur" });
      }
      return;
    }
    e.shotCd -= dt;
    if (e.shotCd <= 0) { e.charge = 0.4; e.shotCd = o && o.hp < o.maxHp / 2 ? 1.8 : 2.4; }
  }

  function updateBoss(e, dt) {
    if (e.y < e.targetY) { e.y = Math.min(e.targetY, e.y + 80 * dt); return; } // entrée en scène
    if (state !== 'playing') return;
    const rage = e.hp < e.maxHp / 2;
    if (e.burst > 0) {
      e.burstT -= dt;
      if (e.burstT <= 0) {
        e.burst -= 1;
        e.burstT = 0.13;
        bossBullet(e, Math.atan2(player.y - e.y, player.x - e.x), 220);
        sfx('bossShot');
      }
    }
    if (e.pattern === 'laser') { updateLaser(e, dt, rage); return; }
    if (e.pattern === 'barrage') { updateBarrage(e, dt, rage); return; }
    updateLegacy(e, dt, rage);
  }

  // Pattern provisoire des mini-boss et boss pas encore conçus.
  function updateLegacy(e, dt, rage) {
    const mini = e.type === 'miniboss';
    e.x = W / 2 + Math.sin(e.t * (mini ? 0.6 : 0.4)) * (W / 2 - e.r - 16);
    if (e.spiral > 0) {
      e.spiral -= dt;
      e.spiralT -= dt;
      if (e.spiralT <= 0) {
        e.spiralT = 0.1;
        e.spiralA += 0.32;
        for (let k = 0; k < e.arms; k++) bossBullet(e, e.spiralA + k * Math.PI * 2 / e.arms, 150, 5);
      }
    }
    if (e.charge > 0) {
      e.charge -= dt;
      if (e.charge <= 0) bossAttack(e, rage);
      return;
    }
    if (e.burst > 0 || e.spiral > 0) return;
    e.attackCd -= dt;
    if (e.attackCd <= 0) { e.charge = 0.55; sfx('charge'); } // télégraphe : le noyau grossit
  }

  function bossAttack(e, rage) {
    const mini = e.type === 'miniboss';
    const seq = mini ? ['burst', 'ring'] : ['fan', 'spiral', 'summon'];
    const kind = seq[e.step % seq.length];
    e.step += 1;
    e.attackCd = mini ? (rage ? 1.2 : 1.7) : (rage ? 1.6 : 2.3);
    sfx('bossShot');
    if (kind === 'burst') {
      e.burst = rage ? 5 : 3;
      e.burstT = 0;
    } else if (kind === 'ring') {
      const n = rage ? 16 : 12;
      const off = Math.random() * Math.PI;
      for (let i = 0; i < n; i++) bossBullet(e, off + i * Math.PI * 2 / n, 140);
    } else if (kind === 'fan') {
      const n = rage ? 9 : 7;
      const base = Math.atan2(player.y - e.y, player.x - e.x);
      for (let i = 0; i < n; i++) bossBullet(e, base + (i - (n - 1) / 2) * 0.14, 190);
    } else if (kind === 'spiral') {
      e.spiral = 2.6;
      e.spiralT = 0;
      e.arms = rage ? 3 : 2;
    } else if (kind === 'summon') {
      spawnEnemy('drone', clamp(e.x - 50, 20, W - 20), e.y + 20).amp = 0;
      spawnEnemy('drone', clamp(e.x + 50, 20, W - 20), e.y + 20).amp = 0;
      spawnEnemy('chaser', e.x, e.y + 34);
    }
  }

  function bossKilled(e) {
    activeBoss = null;
    hazards = [];
    for (const x of enemies) if (x.type === 'escort' && !x.dead) killEnemy(x);
    if (bossFight) {
      bossFights.push({ ...bossFight, start: Math.round(bossFight.start), duration: Math.round(runTime - bossFight.start), killed: true });
      bossFight = null;
    }
    sfx('bossDeath');
    vibrate([100, 50, 100, 50, 300]);
    freeze = 0.12;
    shake = 18;
    for (let i = 0; i < 5; i++) explode(e.x + rand(-e.r, e.r), e.y + rand(-e.r * 0.6, e.r * 0.6), i % 2 ? '#ffffff' : e.def.color, 30, 320);
    rings.push({ x: e.x, y: e.y, r: 10, max: 140, life: 0.3, color: e.def.color });
    for (const b of enemyBullets) if (!b.dead) { b.dead = true; explode(b.x, b.y, '#ff4fa3', 3, 60); } // on efface ses tirs
    floats.push({ x: e.x, y: e.y - 20, text: '+' + e.credits, color: '#ffd166', life: 1.6 });
    showToast(`${e.def.name} détruit !`);
    setTrack('main');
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
    score += e.score ?? e.def.score;
    runCredits += e.credits ?? e.def.credits;
    if (e.boss) bossKilled(e);
    else sfx(e.type === 'gunner' ? 'bigExplode' : 'explode');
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
      const sp = e.boss ? 40 : 6;
      gems.push({ x: e.x + rand(-sp, sp), y: e.y + rand(-sp, sp), vx: rand(-40, 40) * (e.boss ? 3 : 1), vy: rand(-70, -20), value: v, r: v === 3 ? 6 : 4, pulled: false });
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
    spawnTimer = 0.4;
    const w = worldOf(n);
    if (w !== nebula.world) setWorld(w);
    if (isBossWave(n)) {
      // Vague de boss : pas d'ennemis ordinaires, écran d'alerte puis arrivée du boss.
      spawnQueue = [];
      waveBanner = 0;
      bossKind = bossKindOf(n);
      bossWarning = BOSS_WARNING;
      sfx('siren');
      vibrate([200, 120, 200, 120, 300]);
      if (bossKind === 'boss') setTrack('boss'); // les mini-boss gardent la musique du monde
    } else {
      spawnQueue = buildWave(n);
      waveBanner = 2.0;
      sfx((n - 1) % 5 === 0 ? 'world' : 'wave');
    }
  }

  // ---------------------------------------------------------------------------
  // État du jeu
  // ---------------------------------------------------------------------------
  let state = 'profiles'; // profiles | title | hangar | settings | playing | levelup | paused | gameover
  let player = null;
  let bullets = [], enemyBullets = [], enemies = [], particles = [], gems = [], missiles = [], rings = [];
  let wave = 1, spawnQueue = [], spawnTimer = 0, waveBanner = 0, nextWaveTimer = 0;
  let score = 0, kills = 0, runTime = 0, shake = 0, gameoverDelay = 0;
  let pendingLevelUps = 0, choices = [], levelupDelay = 0, runPicks = [];
  let runCredits = 0, creditMult = 1, startPicks = 0;
  let rerollsLeft = 0, rerollsUsed = 0, banishesLeft = 0, banishMode = false, banished = new Set();
  let hangarTab = 'ship', hangarFlash = null, toast = null;
  let freeze = 0, damageFlash = 0, floats = [];
  let bossWarning = 0, bossKind = null, activeBoss = null, bossFight = null, bossFights = [];
  let lastRun = null;
  let best = pstore.get('best', 0);

  function selectProfile(id) {
    profiles.active = id;
    writeProfiles();
    save = loadSave();
    best = pstore.get('best', 0);
    lastRun = null;
  }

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
    bossWarning = 0; bossKind = null; activeBoss = null; bossFight = null; bossFights = []; hazards = [];
    setTrack('main');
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
    if (score > best) { best = score; pstore.set('best', best); }
    if (bossFight) {
      bossFights.push({ ...bossFight, start: Math.round(bossFight.start), duration: Math.round(runTime - bossFight.start), killed: false,
        hpLeft: activeBoss ? Math.round(100 * activeBoss.hp / activeBoss.maxHp) + ' %' : null });
      bossFight = null;
    }
    setTrack('main');
    const earned = Math.round(runCredits * creditMult);
    save.credits += earned;
    save.earned += earned;
    writeSave();
    lastRun = {
      date: new Date().toISOString(), version: VERSION,
      score, wave, level: player.level, duration: Math.round(runTime), kills, cause,
      build: { ...player.powers }, picks: runPicks,
      credits: earned, meta: { ...save.meta }, banished: [...banished], rerolls: rerollsUsed,
      bossFights,
    };
    const runs = pstore.get('runs', []);
    runs.push(lastRun);
    pstore.set('runs', runs.slice(-200)); // journal local des parties, pour analyse plus tard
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
  const pilotBtn = () => ({ x: W / 2 - 110, y: 16, w: 220, h: 40 });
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
    if (state === 'profiles') { profilesTap(p); return; }
    if (state === 'title') {
      const b = titleButtons();
      if (inRect(p, pilotBtn())) { sfx('click'); openProfiles(); return; }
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
    if ((ev.key === 'Enter' || ev.key === 'Escape') && state === 'profiles') { if (activeProfile()) state = 'title'; return; }
    if (ev.key === 'p' || ev.key === 'Escape') {
      if (state === 'playing') pause();
      else if (state === 'paused') state = 'playing';
    }
  });
  window.addEventListener('keyup', (ev) => keys.delete(ev.key.toLowerCase()));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') pause();
    if (audio.ctx) {
      if (document.hidden) { audio.ctx.suspend().catch(() => {}); for (const t of Object.values(tracks)) if (t.el) t.el.pause(); }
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

  // ---------------------------------------------------------------------------
  // Écran « Qui joue ? » : 5 emplacements de pilote.
  // ---------------------------------------------------------------------------
  let profileManage = false, deleteArmed = null, profileInfo = {};

  function refreshProfileInfo() {
    profileInfo = {};
    for (const p of profiles.list) {
      const s = store.get(p.id + '.save', {}) || {};
      const runs = store.get(p.id + '.runs', []);
      const meta = s.meta || {};
      profileInfo[p.id] = {
        best: store.get(p.id + '.best', 0),
        credits: s.credits || 0,
        runs: runs.length,
        maxWave: runs.reduce((a, r) => Math.max(a, r.wave || 0), 0),
        hangar: META.reduce((a, m) => a + Math.min(meta[m.id] || 0, m.costs.length), 0),
      };
    }
  }

  function openProfiles() { profileManage = false; deleteArmed = null; refreshProfileInfo(); state = 'profiles'; }

  function profilesLayout() {
    const top = 112, bottom = H - 88, gap = 10;
    const h = Math.min(84, (bottom - top - gap * (MAX_PROFILES - 1)) / MAX_PROFILES);
    const slots = [];
    for (let i = 0; i < MAX_PROFILES; i++) {
      const r = { x: 16, y: top + i * (h + gap), w: W - 32, h };
      const by = r.y + (h - 34) / 2;
      slots.push({ r, profile: profiles.list[i] || null,
        rename: { x: r.x + r.w - 190, y: by, w: 86, h: 34 }, del: { x: r.x + r.w - 96, y: by, w: 86, h: 34 } });
    }
    return { slots, manage: { x: 70, y: H - 70, w: W - 140, h: 42 } };
  }

  // Saisie du nom : fenêtre native. Si le navigateur la bloque (réponse instantanée), on garde le nom proposé.
  function askName(message, fallback) {
    const t0 = performance.now();
    let name = null;
    try { name = window.prompt(message, fallback); } catch (e) { return fallback; }
    if (name === null) return performance.now() - t0 < 40 ? fallback : null;
    return name.replace(/\s+/g, ' ').trim().slice(0, 14) || fallback;
  }

  function createProfile() {
    if (profiles.list.length >= MAX_PROFILES) return;
    const used = new Set(profiles.list.map((p) => p.color));
    let n = 1;
    while (profiles.list.some((p) => p.name === 'Pilote ' + n)) n++;
    const name = askName('Nom du nouveau pilote :', 'Pilote ' + n);
    if (name === null) return;
    const id = 'p' + profiles.next++;
    const color = PROFILE_COLORS.findIndex((_, i) => !used.has(i));
    profiles.list.push({ id, name, color: color < 0 ? 0 : color, created: new Date().toISOString() });
    sfx('buy');
    selectProfile(id);
    state = 'title';
  }

  function renameProfile(p) {
    const name = askName('Nouveau nom du pilote :', p.name);
    if (name === null) return;
    p.name = name;
    writeProfiles();
    sfx('click');
  }

  function deleteProfile(p) {
    for (const k of ['save', 'best', 'runs']) store.remove(p.id + '.' + k);
    profiles.list = profiles.list.filter((q) => q !== p);
    if (profiles.active === p.id) selectProfile(null);
    writeProfiles();
    deleteArmed = null;
    if (!profiles.list.length) profileManage = false;
    refreshProfileInfo();
    sfx('deny');
    showToast(p.name + ' supprimé');
  }

  function profilesTap(p) {
    const L = profilesLayout();
    if (profiles.list.length && inRect(p, L.manage)) { sfx('click'); profileManage = !profileManage; deleteArmed = null; return; }
    for (const s of L.slots) {
      if (!inRect(p, s.r)) continue;
      if (!s.profile) { deleteArmed = null; createProfile(); return; }
      if (profileManage) {
        if (inRect(p, s.rename)) { deleteArmed = null; renameProfile(s.profile); }
        else if (inRect(p, s.del)) {
          if (deleteArmed === s.profile.id) deleteProfile(s.profile);
          else { deleteArmed = s.profile.id; sfx('click'); vibrate(30); }
        } else deleteArmed = null;
        return;
      }
      sfx('click');
      selectProfile(s.profile.id);
      state = 'title';
      return;
    }
    deleteArmed = null;
  }

  // Sauvegarde exportée sous forme de code texte, à coller dans une note pour la mettre à l'abri.
  function exportSave() {
    const data = { v: 1, name: activeProfile() ? activeProfile().name : '', save, best, runs: pstore.get('runs', []) };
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
      const who = activeProfile() ? activeProfile().name : 'ce pilote';
      if (!window.confirm(`Remplacer la progression de ${who} par celle-ci (${data.save.credits || 0} crédits) ?`)) return;
      save = { credits: data.save.credits || 0, earned: data.save.earned || 0, meta: data.save.meta || {} };
      writeSave();
      best = data.best || 0;
      pstore.set('best', best);
      if (Array.isArray(data.runs)) pstore.set('runs', data.runs);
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
  let godMode = false; // debug uniquement
  function damagePlayer(cause) {
    if (player.inv > 0 || godMode) return;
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
    if (state === 'profiles' || state === 'title' || state === 'hangar' || (state === 'settings' && settingsReturn === 'title')) setWorld(1);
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
    if (bossWarning > 0) {
      bossWarning -= dt;
      if (bossWarning <= 0) spawnBoss(bossKind);
    }
    if (spawnQueue.length) {
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        const next = spawnQueue.shift();
        if (next.formation === 'V') spawnFormationV();
        else spawnEnemy(next.type);
        spawnTimer = spawnQueue.length ? spawnQueue[0].delay : 0;
      }
    } else if (enemies.length === 0 && bossWarning <= 0) {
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
        if (!e.boss) e.y -= e.type === 'gunner' ? 0.5 : 2.5; // léger recul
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
      if (e.type !== 'gunner' && !e.boss) killEnemy(e);
      damagePlayer(e.def.name);
      if (state !== 'playing') return;
    }
    updateHazards(dt);
    if (state !== 'playing') return;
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

  function mixWhite(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => Math.round(v + (255 - v) * k);
    return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
  }

  function drawBoss(e) {
    ctx.save();
    ctx.translate(e.x, e.y);
    const c = e.flash > 0.05 ? mixWhite(e.def.color, 0.45) : e.def.color; // touché : la coque s'éclaircit un instant
    const glow = e.charge > 0 ? 1 - e.charge / 0.55 : (e.glow || 0);
    const rage = e.hp < e.maxHp / 2;
    if (e.type === 'miniboss') {
      // Sentinelle : anneau octogonal + lame intérieure qui tourne
      ctx.strokeStyle = c;
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4 + e.t * 0.5;
        ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 30, Math.sin(a) * 30);
      }
      ctx.closePath(); ctx.stroke();
      ctx.save();
      ctx.rotate(-e.t * 1.6);
      ctx.fillStyle = c;
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = i * Math.PI * 2 / 3;
        ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 19, Math.sin(a) * 19);
      }
      ctx.closePath(); ctx.fill();
      ctx.restore();
    } else {
      // Cuirassé : coque large et deux canons
      ctx.fillStyle = c;
      ctx.beginPath();
      const hull = [[-46, -8], [-30, -24], [30, -24], [46, -8], [38, 14], [14, 26], [-14, 26], [-38, 14]];
      hull.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y));
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffe0b0';
      ctx.fillRect(-42, 8, 8, 20);
      ctx.fillRect(34, 8, 8, 20);
      ctx.fillStyle = '#2a1400';
      ctx.beginPath(); ctx.ellipse(0, 0, 20, 13, 0, 0, Math.PI * 2); ctx.fill();
    }
    // Noyau : grossit et blanchit pendant le télégraphe d'une attaque
    ctx.fillStyle = glow > 0 ? '#ffffff' : (rage ? '#ff2a4a' : '#ffe9f4');
    ctx.beginPath(); ctx.arc(0, 0, 7 + glow * 7, 0, Math.PI * 2); ctx.fill();
    if (rage) {
      ctx.strokeStyle = `rgba(255,42,74,${0.4 + 0.3 * Math.sin(e.t * 10)})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, e.r + 8, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  // Zones de tir : pointillés transparents pendant l'annonce, rayon plein pendant le tir.
  function drawHazards() {
    for (const h of hazards) {
      // Repère local : la zone est le rectangle (0, -w/2) → (L, w/2).
      ctx.save();
      let L, w, fromCenter;
      if (h.kind === 'ray') {
        ctx.translate(h.x0, h.y0); ctx.rotate(h.a);
        L = rayLen(h); w = h.w; fromCenter = false;
      } else {
        ctx.translate(0, h.y + h.h / 2);
        L = W; w = h.h; fromCenter = true;
      }
      if (h.warn > 0) {
        const p = 1 - h.warn / h.warnMax; // avancement de l'annonce
        ctx.globalAlpha = 0.08 + 0.14 * p + 0.05 * Math.sin(h.warn * 18);
        ctx.fillStyle = h.color;
        ctx.fillRect(0, -w / 2, L, w);
        ctx.globalAlpha = 0.55 + 0.35 * p;
        ctx.strokeStyle = h.color;
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 7]);
        ctx.lineDashOffset = -h.warn * 40;
        ctx.beginPath();
        ctx.moveTo(0, -w / 2); ctx.lineTo(L, -w / 2);
        ctx.moveTo(0, w / 2); ctx.lineTo(L, w / 2);
        ctx.stroke();
        // Jauge : la ligne centrale se remplit jusqu'au tir
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        if (fromCenter) { ctx.moveTo(L / 2 - L / 2 * p, 0); ctx.lineTo(L / 2 + L / 2 * p, 0); }
        else { ctx.moveTo(0, 0); ctx.lineTo(L * p, 0); }
        ctx.stroke();
      } else {
        const flick = 0.85 + 0.15 * Math.sin(h.fire * 60);
        const core = w * 0.45 * Math.min(1, h.fire / 0.12); // le rayon s'amincit à la fin
        ctx.globalAlpha = 0.45 * flick;
        ctx.fillStyle = h.color;
        ctx.fillRect(0, -w / 2, L, w);
        ctx.globalAlpha = 0.95 * flick;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, -core / 2, L, core);
      }
      ctx.restore();
    }
  }

  // Bandeau d'alerte rayé qui défile.
  function hazardBand(y, t, dir) {
    ctx.fillStyle = '#ff2a4a';
    ctx.fillRect(0, y - 9, W, 18);
    ctx.fillStyle = '#1a0006';
    const off = (((t * 60 * dir) % 24) + 24) % 24;
    for (let x = -24 + off; x < W + 24; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, y - 9); ctx.lineTo(x + 10, y - 9); ctx.lineTo(x + 2, y + 9); ctx.lineTo(x - 8, y + 9);
      ctx.closePath(); ctx.fill();
    }
  }

  function drawBossWarning() {
    const t = BOSS_WARNING - bossWarning;
    ctx.globalAlpha = Math.max(0, Math.min(1, t * 3, bossWarning * 2));
    ctx.fillStyle = 'rgba(60,0,15,0.45)';
    ctx.fillRect(0, 0, W, H);
    const cy = H * 0.4;
    hazardBand(cy - 70, t, 1);
    hazardBand(cy + 70, t, -1);
    const blink = Math.floor(t * 4) % 2 === 0;
    const isBoss = bossKind === 'boss';
    text('ALERTE', W / 2, cy - 40, 14, blink ? '#ff5a6e' : 'rgba(255,90,110,0.45)', 'center', '800');
    text(isBoss ? 'BOSS' : 'MINI-BOSS', W / 2, cy - 4, 42, '#ffffff', 'center', '800');
    text(isBoss ? 'IMMINENT' : 'EN APPROCHE', W / 2, cy + 32, 20, '#ff5a6e', 'center', '800');
    ctx.globalAlpha = 1;
  }

  function drawBossBar() {
    const e = activeBoss;
    if (!e || e.dead || e.y < e.targetY - 40) return;
    const x = 14, y = 78, w = W - 28;
    text(e.def.name.toUpperCase(), x, y, 11, e.def.color, 'left', '800');
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x, y + 9, w, 6);
    ctx.fillStyle = e.hp < e.maxHp / 2 ? '#ff2a4a' : e.def.color;
    ctx.fillRect(x, y + 9, w * Math.max(0, e.hp) / e.maxHp, 6);
  }

  function drawEnemy(e) {
    if (e.boss) { drawBoss(e); return; }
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
    } else if (e.type === 'escort') {
      ctx.beginPath();
      ctx.moveTo(0, 14); ctx.lineTo(12, 2); ctx.lineTo(9, -10); ctx.lineTo(-9, -10); ctx.lineTo(-12, 2);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = e.charge > 0 ? '#ffffff' : '#3a2600';
      ctx.beginPath(); ctx.arc(0, 1, e.charge > 0 ? 3 + (0.4 - e.charge) * 10 : 3.5, 0, Math.PI * 2); ctx.fill();
      if (e.hp < e.maxHp) {
        ctx.fillStyle = 'rgba(255,255,255,0.2)';
        ctx.fillRect(-14, -18, 28, 3);
        ctx.fillStyle = e.def.color;
        ctx.fillRect(-14, -18, 28 * Math.max(0, e.hp) / e.maxHp, 3);
      }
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

  // Raccourcit un texte avec « … » pour qu'il tienne dans maxW.
  function fit(str, maxW, size, weight) {
    setFont(size, weight);
    if (ctx.measureText(str).width <= maxW) return str;
    while (str.length > 1 && ctx.measureText(str + '…').width > maxW) str = str.slice(0, -1);
    return str + '…';
  }

  // Pastille ronde avec l'initiale du pilote.
  function drawAvatar(p, x, y, r) {
    const c = profileColor(p);
    ctx.fillStyle = c + '33';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = c;
    ctx.lineWidth = 2;
    ctx.stroke();
    text(p.name.charAt(0).toUpperCase(), x, y + 1, Math.round(r * 1.05), c, 'center', '800');
  }

  function drawProfiles() {
    ctx.fillStyle = 'rgba(5,6,15,0.55)';
    ctx.fillRect(0, 0, W, H);
    text('QUI JOUE ?', W / 2, 52, 28, '#4de8ff', 'center', '800');
    const sub = deleteArmed ? 'Touchez CONFIRMER : toute sa progression sera effacée'
      : profileManage ? 'Renommer ou supprimer un pilote'
      : profiles.list.length ? 'Chaque pilote a son hangar, ses crédits et son record' : 'Créez votre pilote pour commencer';
    text(fit(sub, W - 30, 12, '500'), W / 2, 84, 12, deleteArmed ? '#ff5a6e' : 'rgba(255,255,255,0.6)', 'center', '500');
    const L = profilesLayout();
    for (const s of L.slots) {
      const r = s.r, p = s.profile, cy = r.y + r.h / 2;
      if (!p) {
        ctx.setLineDash([6, 6]);
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1.5;
        roundRect(r.x, r.y, r.w, r.h, 12);
        ctx.stroke();
        ctx.setLineDash([]);
        text('+  NOUVEAU PILOTE', W / 2, cy, 14, 'rgba(255,255,255,0.5)', 'center', '700');
        continue;
      }
      const c = profileColor(p), info = profileInfo[p.id] || {};
      const active = p.id === profiles.active && !profileManage;
      ctx.fillStyle = active ? c + '1f' : 'rgba(255,255,255,0.05)';
      roundRect(r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      ctx.strokeStyle = active ? c : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = active ? 2 : 1;
      ctx.stroke();
      const ar = Math.min(18, r.h / 2 - 8);
      drawAvatar(p, r.x + 14 + ar, cy, ar);
      const tx = r.x + 24 + ar * 2;
      if (profileManage) {
        text(fit(p.name, s.rename.x - tx - 8, 16, '800'), tx, cy, 16, '#ffffff', 'left', '800');
        button(s.rename, 'RENOMMER', 11, 'rgba(255,255,255,0.1)', '#ffffff');
        const armed = deleteArmed === p.id;
        button(s.del, armed ? 'CONFIRMER' : 'SUPPRIMER', 11, armed ? '#ff5a6e' : 'rgba(255,90,110,0.15)', armed ? '#05060f' : '#ff5a6e');
        continue;
      }
      const two = r.h >= 56;
      setFont(15, '800');
      const cw = ctx.measureText(String(info.credits || 0)).width + 30;
      text(fit(p.name, r.x + r.w - tx - cw - 18, 17, '800'), tx, two ? cy - 11 : cy, 17, '#ffffff', 'left', '800');
      creditText(info.credits || 0, r.x + r.w - 14, two ? cy - 11 : cy, 15, 'right');
      if (two) {
        const stats = info.runs ? `Record ${info.best} · Vague ${info.maxWave}` : 'Aucune partie';
        text(fit(stats, r.x + r.w - tx - 100, 12, '500'), tx, cy + 12, 12, 'rgba(255,255,255,0.6)', 'left', '500');
        text(`Hangar ${info.hangar}/${HANGAR_MAX}`, r.x + r.w - 14, cy + 12, 12, 'rgba(255,209,102,0.75)', 'right', '600');
      }
    }
    if (profiles.list.length) {
      const m = L.manage;
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      roundRect(m.x, m.y, m.w, m.h, 10);
      ctx.fill();
      text(profileManage ? 'TERMINÉ' : 'GÉRER LES PILOTES', W / 2, m.y + m.h / 2, 13, 'rgba(255,255,255,0.7)', 'center', '700');
    }
    text(VERSION, W - 10, H - 12, 10, 'rgba(255,255,255,0.3)', 'right', '500');
  }

  function buildSummary(powers) {
    return POWERS.filter((p) => powers[p.id]).map((p) => `${p.name} ${powers[p.id]}`).join(' · ');
  }

  function drawHUD() {
    text(String(score), 14, 22, 20, '#ffffff', 'left');
    const stage = isBossWave(wave) ? (bossKindOf(wave) === 'boss' ? 'BOSS' : 'MINI-BOSS') : 'VAGUE ' + wave;
    text(`MONDE ${worldOf(wave)} · ${stage}`, W / 2, 22, 12, 'rgba(255,255,255,0.6)', 'center', '600');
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
    drawBossBar();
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
    const pilot = activeProfile();
    if (pilot) {
      const pb = pilotBtn();
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      roundRect(pb.x, pb.y, pb.w, pb.h, 20);
      ctx.fill();
      drawAvatar(pilot, pb.x + 21, pb.y + pb.h / 2, 12);
      text(fit(pilot.name, pb.w - 120, 14, '800'), pb.x + 42, pb.y + pb.h / 2, 14, '#ffffff', 'left', '800');
      text('CHANGER', pb.x + pb.w - 16, pb.y + pb.h / 2, 11, profileColor(pilot), 'right', '700');
    }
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
      drawHazards();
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
    else if (state === 'profiles') drawProfiles();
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
      if (state === 'playing' && bossWarning > 0) drawBossWarning();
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
  refreshProfileInfo();
  requestAnimationFrame(frame);

  // Accès console : nebuleuse.runs() pour le journal des parties, nebuleuse.stats() pour les taux de choix.
  window.nebuleuse = {
    version: VERSION,
    runs: () => pstore.get('runs', []),
    // Toutes les parties de tous les pilotes, avec le nom du pilote.
    allRuns: () => profiles.list.flatMap((p) => store.get(p.id + '.runs', []).map((r) => ({ pilote: p.name, ...r }))),
    profiles: () => { refreshProfileInfo(); return profiles.list.map((p) => ({ nom: p.name, actif: p.id === profiles.active, ...profileInfo[p.id] })); },
    stats() {
      const offered = {}, picked = {};
      for (const run of pstore.get('runs', [])) {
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
      wave(n) { if (player) { enemies = []; enemyBullets = []; hazards = []; activeBoss = null; bossFight = null; bossWarning = 0; startWave(n); } },
      state: () => state,
      music: () => ({
        current: activeTrack(),
        ...Object.fromEntries(Object.entries(tracks).map(([k, t]) => [k, { ready: t.ready, playing: !!t.el && !t.el.paused, gain: t.gain ? Math.round(t.gain.gain.value * 100) / 100 : null }])),
        master: audio.music ? Math.round(audio.music.gain.value * 100) / 100 : null,
      }),
      boss: () => activeBoss && { kind: activeBoss.type, pattern: activeBoss.pattern, x: Math.round(activeBoss.x), hz: hazards.map((h) => (h.warn > 0 ? 'warn' : 'fire')).join(','), escorts: enemies.filter((x) => x.type === 'escort' && !x.dead).length, hp: Math.round(activeBoss.hp), maxHp: activeBoss.maxHp },
      player: () => player && { hp: player.hp, maxHp: player.maxHp, shield: player.shieldCharges, wave },
      credits(n) { save.credits += n; writeSave(); },
      reset() { save = { credits: 0, earned: 0, meta: {} }; writeSave(); },
      god(on = true) { godMode = on; },
      move(x, y) { if (player) { player.x = clamp(x, player.r, W - player.r); if (y != null) player.y = y; } },
    },
  };
})();
