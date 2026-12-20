'use strict';
// Nébuleuse — v5.0.1 : générique de fin après la victoire contre l'Ouroboros (neuf Claude, deux Gemini, Claude et Edouard Kolf)
(() => {
  const VERSION = 'v5.0.1.1'; // version d'essai : graphismes HD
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
    setupLayers();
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
      if (e.dead || e.hidden || (exclude && exclude.has(e)) || e.y < -5) continue;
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
    graphics: rawSettings.graphics === 'classique' ? 'classique' : 'hd', // graphismes : 'hd' (redessinés, par défaut) ou 'classique'
  };
  // Courbe perceptive : un curseur à 50 % sonne vraiment « à moitié ».
  const gainOf = (v) => v * v;
  const writeSettings = () => store.set('settings', settings);

  function vibrate(pattern) {
    if (settings.vibration && navigator.vibrate) { try { navigator.vibrate(pattern); } catch (e) { /* ignore */ } }
  }

  // ---------------------------------------------------------------------------
  // Audio : effets synthétisés ; musique = audio/music.mp3 (monde 2 : music2.mp3, boss2.mp3 ; monde 3 : music3.mp3, boss3.mp3 ; monde 4 : music4.mp3, boss4.mp3 ; musique synthétisée en secours)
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
    // Mondes 2 et 3 : chargés seulement à l'approche (dès le monde 1 pour le 2, dès le monde 2 pour le 3) pour ne pas tout télécharger au lancement.
    main2: { url: 'audio/music2.mp3', el: null, gain: null, loading: false, ready: false },
    boss2: { url: 'audio/boss2.mp3', el: null, gain: null, loading: false, ready: false },
    main3: { url: 'audio/music3.mp3', el: null, gain: null, loading: false, ready: false },
    boss3: { url: 'audio/boss3.mp3', el: null, gain: null, loading: false, ready: false },
    // Monde 4 : Orbit Collapse ; boss (la Torchère) : Core Meltdown Protocol.
    main4: { url: 'audio/music4.mp3', el: null, gain: null, loading: false, ready: false },
    boss4: { url: 'audio/boss4.mp3', el: null, gain: null, loading: false, ready: false },
    // Monde 5 : Under the Weight of Iron, de la chute de la Torchère à l'arrivée de l'Ouroboros (passage compris) ; Ouroboros : Last Credit Standing.
    main5: { url: 'audio/music5.mp3', el: null, gain: null, loading: false, ready: false },
    boss5: { url: 'audio/boss5.mp3', el: null, gain: null, loading: false, ready: false },
  };
  const WORLD_TRACKS = { 2: { main: 'main2', boss: 'boss2' }, 3: { main: 'main3', boss: 'boss3' }, 4: { main: 'main4', boss: 'boss4' }, 5: { main: 'main5', boss: 'boss5' } }; // le monde 1 garde les thèmes de base
  let currentTrack = 'main', musicHush = false; // musicHush : silence (le temps qui s'arrête, fin du jeu)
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
  // Morceau réellement joué : celui demandé s'il est chargé, sinon le thème de base du même type, sinon le principal.
  const activeTrack = () => {
    if (tracks[currentTrack].ready) return currentTrack;
    const base = currentTrack.startsWith('boss') ? 'boss' : 'main';
    return tracks[base].ready ? base : 'main';
  };
  function playTrack() {
    if (!audio.ctx) return;
    const want = activeTrack();
    const now = audio.ctx.currentTime;
    for (const [name, t] of Object.entries(tracks)) {
      if (!t.ready) continue;
      const on = name === want && settings.musicVol > 0 && !document.hidden && !musicHush;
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
  // kind = 'main' ou 'boss' ; world = monde en cours (menus : monde 1, thème principal).
  function setTrack(kind, world = 1) {
    if (world >= 2) preloadWorldTracks(world);
    const name = (WORLD_TRACKS[world] && WORLD_TRACKS[world][kind]) || kind;
    if (currentTrack === name) return;
    currentTrack = name;
    const t = tracks[name];
    if (kind === 'boss' && t.el) t.el.currentTime = 0; // le thème du boss repart du début
    if ((name === 'main2' || name === 'main3' || name === 'main4' || name === 'main5') && t.el && t.el.paused) t.el.currentTime = 0; // les mondes 2 à 4 aussi, à l'arrivée
    playTrack();
  }
  // Monde 2 : à l'entrée ; monde 3 : dès le monde 2 ; monde 4 : dès le monde 3 (le monde 2 se charge dès qu'on y arrive).
  function preloadWorldTracks(world) {
    loadTrack(tracks.main2); loadTrack(tracks.boss2);
    if (world >= 2) { loadTrack(tracks.main3); loadTrack(tracks.boss3); }
    if (world >= 3) { loadTrack(tracks.main4); loadTrack(tracks.boss4); }
    if (world >= 4) { loadTrack(tracks.main5); loadTrack(tracks.boss5); }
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
    zap: () => allow('zap', 0.1) && noise({ from: 5000, to: 1500, dur: 0.1, vol: 0.08, filter: 'bandpass' }), // Paratonnerre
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
    type: () => allow('type', 0.045) && tone({ freq: 620 + Math.random() * 260, dur: 0.022, type: 'square', vol: 0.022 }),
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
    // Passage d'un monde à l'autre
    warpCharge: () => {
      if (!allow('wcharge', 0.5)) return;
      tone({ freq: 110, freqEnd: 880, dur: 0.75, type: 'sawtooth', vol: 0.06, attack: 0.2 });
      tone({ freq: 220, freqEnd: 1760, dur: 0.75, type: 'triangle', vol: 0.05, attack: 0.2 });
    },
    warpJump: () => {
      if (!allow('wjump', 0.5)) return;
      noise({ from: 300, to: 5000, dur: 1.3, vol: 0.22, filter: 'bandpass' });
      tone({ freq: 70, freqEnd: 30, dur: 0.6, type: 'sine', vol: 0.4 });
    },
    warpExit: () => allow('wexit', 0.5) && noise({ from: 4000, to: 200, dur: 0.9, vol: 0.18, filter: 'bandpass' }),
    whoosh: () => allow('whoosh', 0.12) && noise({ from: 2200, to: 300, dur: 0.3, vol: 0.12, filter: 'bandpass' }),
    jawSnap: () => {
      if (!allow('jaw', 0.5)) return;
      noise({ from: 900, to: 60, dur: 0.5, vol: 0.5 });
      tone({ freq: 90, freqEnd: 28, dur: 0.7, type: 'sine', vol: 0.5 });
    },
    gulp: () => allow('gulp', 0.5) && tone({ freq: 160, freqEnd: 40, dur: 0.5, type: 'sine', vol: 0.4, attack: 0.08 }),
    // Sortie du Léviathan : battement de cœur, chair qui se déchire
    thump: () => allow('thump', 0.12) && tone({ freq: 75, freqEnd: 32, dur: 0.28, type: 'sine', vol: 0.5, attack: 0.01 }),
    // Passage vers le monde 5 : réacteurs à fond contre le courant (k : effort), sursaut, quinte de toux
    engine: (k = 1) => allow('engine', 0.15) && noise({ from: 420 + 160 * k, to: 300, dur: 0.3, vol: 0.025 + 0.022 * k, filter: 'bandpass' }),
    surge: () => {
      if (!allow('surge', 0.4)) return;
      noise({ from: 300, to: 1600, dur: 0.5, vol: 0.12, filter: 'bandpass' });
      tone({ freq: 70, freqEnd: 120, dur: 0.5, type: 'sawtooth', vol: 0.05, attack: 0.08 });
    },
    sputter: () => {
      if (!allow('sputter', 0.5)) return;
      const t = audio.ctx.currentTime;
      for (const d of [0, 0.13, 0.22, 0.38]) noise({ from: 1800, to: 150, dur: 0.07, vol: 0.16, at: t + d });
    },
    tear: () => allow('tear', 0.2) && noise({ from: 700, to: 90, dur: 0.35, vol: 0.14 }),
    charge: () => allow('charge', 0.3) && tone({ freq: 200, freqEnd: 900, dur: 0.45, type: 'triangle', vol: 0.08 }),
    ombre: () => { // le Squale passe au-dessus : souffle grave qui s'éloigne
      noise({ from: 260, to: 1400, dur: 0.9, vol: 0.14, filter: 'bandpass' });
      tone({ freq: 70, freqEnd: 34, dur: 1.0, type: 'sine', vol: 0.16, attack: 0.15 });
    },
    bossShot: () => allow('bshot', 0.12) && noise({ from: 1800, to: 400, dur: 0.15, vol: 0.12, filter: 'bandpass' }),
    bossDeath: () => {
      if (!allow('bdeath', 1)) return;
      const t = audio.ctx.currentTime;
      for (let i = 0; i < 4; i++) noise({ from: 2000, to: 60, dur: 0.7, vol: 0.4, at: t + i * 0.18 });
      tone({ freq: 90, freqEnd: 30, dur: 1.4, type: 'sine', vol: 0.5 });
    },
  };
  // N'appelle un son que si l'audio est prêt (premier toucher déjà fait).
  const sfx = (name, ...a) => { if (audio.ctx && settings.sfxVol > 0) SFX[name](...a); };

  // Musique de secours (si le morceau demandé et son thème de base ne chargent pas) : arpège en la mineur, jamais sous un mp3.
  const music = { next: 0, step: 0 };
  const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
  const ARP = [0, 1, 2, 1, 0, 1, 2, 3, 0, 1, 2, 1, 0, 2, 1, 3];
  const midi = (n) => 440 * 2 ** ((n - 69) / 12);
  // Plus présente pendant une partie que dans les menus.
  function musicLevel() { return gainOf(settings.musicVol) * (state === 'playing' || state === 'levelup' ? 0.9 : 0.55); }

  function scheduleMusic() {
    if (!audio.ctx || tracks[activeTrack()].ready || settings.musicVol <= 0 || musicHush || audio.ctx.state !== 'running') return;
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
  // IDÉES EN RÉSERVE pour le système de pouvoirs par catégories × familles (inspiré de Hades).
  // Lancement prévu : 4 catégories (Canon, Secondaire, Bouclier, Escorte) × 4 familles
  // (Plasma, Glace, Foudre, Laser). Mis de côté pour plus tard :
  //
  // Famille GRAVITÉ (●, à ne pas colorer en violet : le violet est réservé à la rareté Épique)
  //   État « Masse » : à 5 cumuls, l'ennemi devient un mini-puits qui attire ses voisins
  //   et les tirs ennemis pendant 1,5 s (clin d'œil au trou noir de l'Éclipse).
  //   - Canon      « Tirs lestés » : chaque tir pose un cumul de Masse.
  //   - Secondaire « Singularité » : le missile devient un mini trou noir 2 s (aspire ennemis + tirs).
  //   - Bouclier   « Horizon »     : un coup absorbé aspire et détruit les tirs ennemis proches.
  //   - Escorte    « Lunes »       : orbite large, les tirs ennemis sont attirés par les drones.
  //   Talent  « Effondrement » : le puits explose à la fin.
  //   Réaction Laser + Gravité « Lentille » : les tirs se courbent vers les puits.
  //   Réaction Foudre + Gravité « Tempête » : les arcs sautent entre ennemis attirés.
  //   Boss : insensibles à l'attraction (sinon la Gravité les neutralise).
  //
  // Catégorie V RÉACTEUR (le seul verbe du joueur est le déplacement : effet dans la traînée)
  //   - Plasma « Traînée de feu »  : la traînée brûle.
  //   - Glace  « Brouillard »      : le sillage ralentit les tirs ennemis qui le traversent.
  //   - Foudre « Statique »        : la distance parcourue charge une décharge sur les ennemis proches.
  //   - Laser  « Lame de lumière » : la trace du vaisseau blesse pendant 0,5 s.
  //   - Gravité « Distorsion »     : en mouvement rapide, les tirs ennemis contournent le vaisseau.
  //
  // Autres réactions possibles (10 paires au total avec Gravité) : à piocher quand on en ajoutera.
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Pouvoirs (v0.9), à la Hades : 4 catégories × 4 familles.
  // Une catégorie porte au plus une famille. Sa forme ne change pas (tir, missiles, bouclier, drones) :
  // la famille y ajoute son effet d'état (Brûlure, Givre, Arc, Fissure).
  // Rareté tirée quand on prend la catégorie, niveaux 1 à SLOT_MAX en la reprenant.
  // L'échange change la famille d'une catégorie et garde sa rareté et son niveau.
  // ---------------------------------------------------------------------------
  const CATS = [
    { id: 'canon', name: 'Canon', icon: 'multi' },
    { id: 'second', name: 'Secondaire', icon: 'missile' },
    { id: 'shield', name: 'Bouclier', icon: 'shield' },
    { id: 'escort', name: 'Escorte', icon: 'orbs' },
  ];
  const CAT_BY_ID = Object.fromEntries(CATS.map((c) => [c.id, c]));
  // Couleurs des familles choisies loin de celles des raretés (blanc, bleu, violet, rouge).
  const FAMS = [
    { id: 'plasma', name: 'Plasma', color: '#ff9a1e', status: 'Brûlure' },
    { id: 'glace', name: 'Glace', color: '#7ff6ff', status: 'Givre' },
    { id: 'foudre', name: 'Foudre', color: '#ffe14d', status: 'Arc' },
    { id: 'laser', name: 'Laser', color: '#5dff8a', status: 'Fissure' },
  ];
  const FAM_BY_ID = Object.fromEntries(FAMS.map((f) => [f.id, f]));
  const RARITIES = [
    { id: 'C', name: 'Commun', color: '#e9fdff', mult: 1 },
    { id: 'R', name: 'Rare', color: '#4d8bff', mult: 1.5 },
    { id: 'E', name: 'Épique', color: '#b46bff', mult: 2 },
    { id: 'H', name: 'Héroïque', color: '#ff3d6e', mult: 2.5 }, // existe dans le code, jamais tirée pour l'instant
  ];
  const SLOT_MAX = 6;
  const lvlF = (l) => 1 + 0.15 * (l - 1);                 // le niveau renforce la forme et l'effet
  const slotP = (s) => RARITIES[s.rar].mult * lvlF(s.lvl); // la rareté renforce l'effet de la famille
  // Forme de chaque catégorie selon son niveau (indépendante de la famille).
  const canonShots = (l) => 1 + (l >= 3) + (l >= 6);
  const canonTier = (l) => (l >= 3) + (l >= 6);        // paliers de forme du canon : 0, 1, 2
  const FAN_N = [3, 5, 7], FAN_HALF = [18, 28, 38];    // Éventail : éclats et demi-ouverture (degrés)
  const FLAME_R = 260, FLAME_FULL = [80, 110, 140];    // Lance-flammes : portée, plein régime
  const waveW = (l) => 110 + 20 * (l - 1);             // Onde de froid : largeur
  // Dégâts de base des canons v2.0 (× puissance), calés au banc d'essai contre la v1.6 (voir près de updateCanon).
  // Éclairs et rayons en plus qui frappent la même cible ne font qu'un quart : la forme sert d'abord contre les vagues.
  const FLAME_DPS = 10, FAN_DMG = 0.75, ZAP_DMG = 1.7, BEAM_DPS = 7, SAME_TARGET = 0.25;
  const missileCount = (l) => Math.min(4, 1 + Math.floor(l / 2));
  const shieldCap = (l) => 1 + Math.floor((l - 1) / 2);
  const droneCount = (l) => Math.min(4, 1 + Math.floor(l / 2));
  // Effets permanents des boucliers et cadence des Braises (v1.6).
  // Rareté et niveau multiplient la grandeur qui fait le pouvoir (via slotP : ×1 en Commun niv 1, ×3,5 en Épique niv 6) ;
  // les planchers ne sont jamais atteints avant Épique niv 6, pour que chaque niveau compte.
  const shieldRegenT = (s) => Math.max(8, Math.round(36 / slotP(s)));    // Couronne solaire : délai pour rallumer une charge (36 → 10 s)
  const haloR = (s) => Math.round(65 * Math.sqrt(slotP(s)));             // Stase : surface du halo × slotP (rayon 65 → 122)
  const rodCd = (s) => Math.max(0.4, 1.8 / slotP(s));                    // Paratonnerre : un tir abattu toutes les rodCd s (1,8 → 0,5)
  const GRAZE_R = 34;                                        // Miroir : un tir qui passe à moins de 34 sans toucher
  const diveCd = (n) => Math.round(26 / Math.sqrt(n)) / 10;  // Braises : un plongeon toutes les diveCd s
  const num = (x) => (Math.round(x * 10) / 10).toString().replace('.', ',');
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;

  // Les 16 pouvoirs. stats(s) liste les valeurs qui dépendent de l'état s = { rar, lvl } : [clé, libellé, valeur, unité?].
  // text(s, h) décrit le pouvoir ; h(clé) y insère la valeur entre {…}, que la carte écrit en gras à la couleur
  // de la rareté. La carte de niveau compare stats au niveau actuel et au suivant (« libellé : avant → après »).
  // Jamais de pixels dans ces textes : part de l'écran, secondes, nombres d'ennemis ou de tirs.
  const pct = (x) => `${Math.round(100 * x)} %`;
  const secs = (x) => `${num(x)} s`;
  const plu = (n, one, many) => (n > 1 ? many : one);
  const BOONS = {
    // Canon (v1.7) : chaque famille a sa forme et son rôle (voir l'équilibre plus bas, près de updateCanon).
    'canon.plasma': { name: 'Lance-flammes',
      stats: (s) => [['dps', 'Dégâts/s de près', num(FLAME_DPS * slotP(s))], ['full', 'Plein régime', pct(FLAME_FULL[canonTier(s.lvl)] / FLAME_R), 'du jet'],
        ['burn', 'Brûlure/s', num(0.8 * slotP(s))]],
      text: (s, h) => `Long jet de flammes : ${h('dps')} dégâts/s sur ${h('full')}, moins au bout. Brûle de près (${h('burn')}/s)` },
    'canon.glace': { name: 'Éventail de givre',
      stats: (s) => [['n', 'Éclats par salve', FAN_N[canonTier(s.lvl)]], ['dmg', 'Dégâts par éclat', num(FAN_DMG * slotP(s))], ['frz', 'Gel', secs(0.6 * slotP(s))]],
      text: (s, h) => `Salve de ${h('n')} éclats qui traversent 1 ennemi : ${h('dmg')} dégâts et 1 Givre chacun, gel de ${h('frz')} à 4 Givre` },
    'canon.foudre': { name: 'Décharge',
      stats: (s) => [['n', 'Éclairs', canonTier(s.lvl) + 1], ['dmg', 'Dégâts par éclair', num(ZAP_DMG * slotP(s))]],
      text: (s, h) => (canonTier(s.lvl)
        ? `${h('n')} éclairs vers les plus proches : ${h('dmg')} dégâts (un quart sur une même cible) et saut sur 1 voisin`
        : `${h('n')} éclair frappe l'ennemi le plus proche (${h('dmg')} dégâts) puis 1 voisin, plus vite de près. Pas besoin de viser`) },
    'canon.laser': { name: 'Faisceau',
      stats: (s) => [['n', 'Rayons', canonTier(s.lvl) + 1], ['dps', 'Dégâts/s par rayon', num(BEAM_DPS * slotP(s))]],
      text: (s, h) => (canonTier(s.lvl)
        ? `${h('n')} rayons continus : ${h('dps')} dégâts/s (un quart en plus sur une même cible), traversent tout, posent de la Fissure`
        : `${h('n')} rayon continu droit devant (${h('dps')} dégâts/s) : traverse tout et pose de la Fissure. Lent contre une vague`) },
    'second.plasma': { name: 'Missiles thermiques',
      stats: (s) => [['n', 'Missiles', missileCount(s.lvl)], ['dmg', 'Dégâts d\'explosion', num(3 * lvlF(s.lvl) + 1.5 * slotP(s))], ['burn', 'Brûlure/s', num(0.8 * slotP(s))]],
      text: (s, h) => `${h('n')} ${plu(missileCount(s.lvl), 'missile', 'missiles')} toutes les 1,6 s : explosion de ${h('dmg')} dégâts en zone, flaque de feu 2 s (${h('burn')}/s)` },
    'second.glace': { name: 'Onde de froid',
      stats: (s) => [['w', 'Largeur', pct(waveW(s.lvl) / W), 'de l\'écran'], ['slow', 'Tirs ralentis', secs(1.5 * slotP(s))], ['dmg', 'Dégâts', num(slotP(s))]],
      text: (s, h) => `Toutes les 3 s, onde large de ${h('w')} : ralentit les tirs de 60 % pendant ${h('slow')}, ${h('dmg')} dégâts et 2 Givre` },
    'second.foudre': { name: 'Essaim d\'étincelles',
      stats: (s) => [['n', 'Étincelles', 2 + missileCount(s.lvl)], ['dmg', 'Dégâts par étincelle', num(1.2 * slotP(s))]],
      text: (s, h) => `Toutes les 1,8 s, ${h('n')} étincelles filent chacune vers un ennemi différent (${h('dmg')} dégâts) et sautent sur 1 voisin` },
    'second.laser': { name: 'Rayon orbital',
      stats: (s) => [['n', 'Rayons', missileCount(s.lvl)], ['dmg', 'Dégâts par rayon', num(5 * slotP(s))]],
      text: (s, h) => `${h('n')} ${plu(missileCount(s.lvl), 'rayon vertical annoncé', 'rayons verticaux annoncés')} toutes les 2,4 s sur les groupes d'ennemis : ${h('dmg')} dégâts et 3 Fissure` },
    // Bouclier : la base est commune (charges rechargées toutes les 5 vagues) ; chaque famille y ajoute
    // un effet permanent qui lui donne son propre jeu (v1.6) en plus de son effet quand un coup est absorbé.
    'shield.plasma': { name: 'Couronne solaire',
      stats: (s) => [['n', 'Coups absorbés', shieldCap(s.lvl)], ['t', 'Délai de recharge', secs(shieldRegenT(s))], ['dmg', 'Dégâts de l\'onde', num(4 * slotP(s))]],
      text: (s, h) => `Absorbe ${h('n')} ${plu(shieldCap(s.lvl), 'coup', 'coups')} ; une charge perdue se rallume en ${h('t')}. Coup absorbé : onde de feu de ${h('dmg')} dégâts` },
    'shield.glace': { name: 'Stase',
      stats: (s) => [['n', 'Coups absorbés', shieldCap(s.lvl)], ['r', 'Halo', pct(2 * haloR(s) / W), 'de l\'écran'], ['frz', 'Tirs figés', secs(1.2 * slotP(s))]],
      text: (s, h) => `Absorbe ${h('n')} ${plu(shieldCap(s.lvl), 'coup', 'coups')} par 5 vagues. Halo de ${h('r')} qui ralentit les tirs ; coup absorbé : tirs figés ${h('frz')}` },
    'shield.foudre': { name: 'Paratonnerre',
      stats: (s) => [['n', 'Coups absorbés', shieldCap(s.lvl)], ['cd', 'Délai de la foudre', secs(rodCd(s))], ['k', 'Ennemis foudroyés', 4 + s.rar], ['dmg', 'Dégâts de la foudre', num(5 * slotP(s))]],
      text: (s, h) => `Absorbe ${h('n')} ${plu(shieldCap(s.lvl), 'coup', 'coups')} par 5 vagues. Abat un tir proche toutes les ${h('cd')} ; coup absorbé : ${h('k')} ennemis foudroyés (${h('dmg')})` },
    'shield.laser': { name: 'Miroir',
      stats: (s) => [['n', 'Coups absorbés', shieldCap(s.lvl)], ['dmg', 'Dégâts par trait', num(2 * slotP(s))], ['k', 'Traits renvoyés', 5 + 2 * s.rar]],
      text: (s, h) => `Absorbe ${h('n')} ${plu(shieldCap(s.lvl), 'coup', 'coups')} par 5 vagues. Un tir qui te frôle repart en trait laser (${h('dmg')} dégâts) ; coup absorbé : ${h('k')} traits` },
    // Escorte : chaque famille a sa façon de bouger et d'agir (v1.6) ; seuls les Prismes restent en orbite fixe.
    'escort.plasma': { name: 'Braises',
      stats: (s) => [['n', 'Drones', droneCount(s.lvl)], ['cd', 'Délai entre plongeons', secs(diveCd(droneCount(s.lvl)))], ['dmg', 'Dégâts d\'explosion', num(3 * slotP(s))]],
      text: (s, h) => `${h('n')} ${plu(droneCount(s.lvl), 'drone', 'drones')} en orbite ; toutes les ${h('cd')}, l'un plonge sur un ennemi et explose en feu (${h('dmg')} dégâts), puis se reforme` },
    'escort.glace': { name: 'Cristaux',
      stats: (s) => [['n', 'Cristaux', droneCount(s.lvl)], ['dmg', 'Dégâts par éclat', num(0.7 * slotP(s))]],
      text: (s, h) => `${h('n')} ${plu(droneCount(s.lvl), 'cristal suit', 'cristaux suivent')} ta trajectoire et ${plu(droneCount(s.lvl), 'tire', 'tirent')} des éclats de givre (${h('dmg')} dégâts) ; ${plu(droneCount(s.lvl), 'il bloque', 'ils bloquent')} les tirs` },
    'escort.foudre': { name: 'Relais',
      stats: (s) => [['n', 'Drones', droneCount(s.lvl)], ['dmg', 'Dégâts de l\'arc', num(2.5 * slotP(s))], ['k', 'Ennemis frappés au loin', 1 + s.rar]],
      text: (s, h) => `${h('n')} ${plu(droneCount(s.lvl), 'drone', 'drones')} en barrière : l'arc arrête les tirs, blesse (${h('dmg')} dégâts) et frappe ${h('k')} ${plu(1 + s.rar, 'ennemi', 'ennemis')} au loin toutes les 1,4 s` },
    'escort.laser': { name: 'Prismes',
      stats: (s) => [['n', 'Drones', droneCount(s.lvl)], ['dmg', 'Dégâts par trait', num(1.6 * slotP(s))]],
      text: (s, h) => `${h('n')} ${plu(droneCount(s.lvl), 'drone', 'drones')} en orbite : chacun tire un trait laser toutes les 1,1 s (${h('dmg')} dégâts)` },
  };
  // Texte d'une carte : description complète (nouveau pouvoir, échange) ou ce que change le niveau suivant.
  function boonDesc(b, s) {
    const st = Object.fromEntries(b.stats(s).map(([k, , v, unit]) => [k, `{${v}}` + (unit ? ' ' + unit : '')]));
    return b.text(s, (k) => st[k]);
  }
  function boonLevelDesc(b, s0, s1) {
    const a = b.stats(s0);
    return b.stats(s1).map(([, label, v, unit], i) => [label, a[i][2], v, unit]).filter(([, x, y]) => x !== y)
      .map(([label, x, y, unit]) => `${label} : ${x} → {${y}}` + (unit ? ' ' + unit : '')).join('\n');
  }
  const boonOf = (cat, fam) => BOONS[cat + '.' + fam];

  // Talents : un par famille, proposés seulement si une catégorie porte déjà cette famille.
  const TALENTS = [
    { id: 'combustion', fam: 'plasma', name: 'Combustion', desc: () => 'Les ennemis en feu explosent en mourant et enflamment leurs voisins' },
    { id: 'hiver', fam: 'glace', name: 'Hiver profond', desc: () => 'Les ennemis gelés subissent +50 % de dégâts' },
    { id: 'conducteur', fam: 'foudre', name: 'Conducteur', desc: () => 'Tous les arcs sautent vers 1 ennemi de plus, 30 % plus loin' },
    { id: 'focal', fam: 'laser', name: 'Focalisation', desc: () => 'Fissure jusqu\'à 20 cumuls au lieu de 10 (+80 % de dégâts subis)' },
  ];
  // Duos (v2.0) : un par paire de familles, en rose et sans rareté. Proposés à partir du monde 3 (DUO_WAVE),
  // 1 au plus par tirage (DUO_CHANCE), DUO_MAX par partie ; actifs tant qu'on porte les deux familles.
  const PINK = '#ff5ec8', DUO_WAVE = 21, DUO_CHANCE = 0.2, DUO_MAX = 2, SUPER_CHANCE = 0.5;
  const DUOS = [
    { id: 'vapeur', fams: ['plasma', 'glace'], name: 'Rideau de vapeur',
      desc: () => 'Un ennemi qui meurt en brûlant ou gelé laisse un nuage de vapeur 3 s qui arrête les tirs ennemis' },
    { id: 'supra', fams: ['glace', 'foudre'], name: 'Supraconducteur',
      desc: () => 'Un arc qui touche un ennemi givré rebondit sur tous les ennemis givrés de l\'écran, +60 % de dégâts' },
    { id: 'ionise', fams: ['plasma', 'foudre'], name: 'Plasma ionisé',
      desc: () => 'Un ennemi qui meurt en brûlant lance un arc vers les 3 plus proches et les enflamme' },
    { id: 'fusion', fams: ['plasma', 'laser'], name: 'Fusion',
      desc: () => 'Rayons et traits laser laissent du feu au sol pendant 2 s' },
    { id: 'prisme', fams: ['glace', 'laser'], name: 'Prisme de glace',
      desc: () => 'Un laser qui touche un ennemi gelé se divise en 3 traits vers d\'autres ennemis' },
    { id: 'rupture', fams: ['foudre', 'laser'], name: 'Point de rupture',
      desc: () => 'Un ennemi à Fissure maximale attire tous les arcs de l\'écran, qui lui font ×2' },
  ];
  // Super-pouvoirs (v2.0) : un par famille, proposé quand 3 catégories la portent (à partir du monde 3).
  // Une jauge à une seule charge, remplie par l'action de la famille (fill par événement : environ 35 s de combat au banc),
  // double tap (ou Espace) pour la libérer : environ 8 s de dégâts du build d'un coup (banc, vague 24 et Reine).
  // Puissance P = moyenne de la puissance (rareté × niveau) des pouvoirs de la famille. Offensifs : n'effacent aucun tir.
  const SUPERS = [
    { id: 'supernova', fam: 'plasma', name: 'Supernova', fill: 1 / 28,
      desc: (P) => `Les ennemis tués en brûlant chargent la jauge. Double tap : explosion de {${num(110 * P)}} dégâts sur tout l'écran` },
    { id: 'zero', fam: 'glace', name: 'Zéro absolu', fill: 1 / 110,
      desc: () => 'Les gels chargent la jauge. Double tap : ennemis et boss figés 3 s, ils subissent ×3,5 dégâts' },
    { id: 'tempete', fam: 'foudre', name: 'Tempête', fill: 1 / 170,
      desc: (P) => `Les éclairs chargent la jauge. Double tap : 6 s d'arcs sur tout ennemi proche, {${num(5 * P)}} dégâts toutes les 0,3 s` },
    { id: 'mort', fam: 'laser', name: 'Rayon de la mort', fill: 1 / 180,
      desc: (P) => `La Fissure charge la jauge. Double tap : rayon géant 3 s au-dessus de toi, {${num(44 * P)}} dégâts/s` },
  ];
  const SUPER_OF = Object.fromEntries(SUPERS.map((x) => [x.fam, x]));
  const BONUS_BY_ID = Object.fromEntries([...TALENTS, ...DUOS, ...SUPERS].map((t) => [t.id, t]));
  // Modules : améliorations neutres, sans catégorie ni famille.
  // stat : [libellé, valeur au niveau n] pour la carte de niveau (« avant → après ») ; also : effet fixe ajouté.
  const MODULES = [
    { id: 'rate', name: 'Cadence', max: 5, color: '#4de8ff',
      stat: ['Cadence de tir', (n) => `+${20 * n} %`],
      desc: () => '{+20 %} de cadence de tir' },
    { id: 'power', name: 'Puissance', max: 5, color: '#ff6b6b',
      stat: ['Dégâts de toutes les armes', (n) => `+${30 * n} %`],
      desc: () => '{+30 %} de dégâts pour toutes les armes' },
    { id: 'hull', name: 'Coque renforcée', max: 3, color: '#e9fdff',
      stat: ['Points de vie max', (n) => `+${hullHp() * n}`], also: () => `Répare ${hullHp()} point${hullHp() > 1 ? 's' : ''} de vie`, // poussette : 2 par niveau
      desc: () => hullHp() > 1 ? `{+${hullHp()}} points de vie maximum, et répare ${hullHp()}` : '{+1} point de vie maximum, et répare 1' },
    { id: 'magnet', name: 'Aimant', max: 3, color: '#7dff9b',
      stat: ['Rayon de collecte', (n) => `+${70 * n} %`],
      desc: () => '{+70 %} de rayon de collecte des cristaux' },
  ];
  const moduleLevelDesc = (M, n) => `${M.stat[0]} : ${M.stat[1](n)} → {${M.stat[1](n + 1)}}` + (M.also ? '\n' + M.also() : '');
  const MODULE_BY_ID = Object.fromEntries(MODULES.map((p) => [p.id, p]));
  // Choix de secours quand il ne reste plus assez de pouvoirs à proposer.
  const FILLERS = [
    { id: 'repair', name: 'Réparation', color: '#e9fdff', desc: () => 'Répare 1 point de vie' },
    { id: 'bonus', name: 'Prime', color: '#ffd166', desc: () => '+250 points' },
  ];

  // ---------------------------------------------------------------------------
  // Hangar : améliorations permanentes, achetées avec les crédits gagnés en partie.
  // desc(n) décrit l'effet total au niveau n.
  // Coûts exponentiels (environ ×3 par niveau). Le dernier niveau de chaque amélioration à plusieurs niveaux est verrouillé :
  //  - tactique : tant que le pilote n'a pas découvert le boss de la vague 40 ;
  //  - vaisseau (v3.0) : tant que le modèle de la page ne l'a pas vaincu (ligne propre comme équipement ; en partie, ce dernier
  //    niveau de l'équipement ne compte qu'avec un modèle qui l'a vaincu : shipLvl, pour les niveaux achetés avant la v3.0.5).
  // Équipement (tab 'ship' : Blindage, Collecteur, Nanorobots, Fortune) : chaque modèle a le sien, à remonter une fois par
  // vaisseau (v3.0.5) ; niveaux dans save.ship[modèle]. Les autres lignes (tactique, lignes propres, modèles) : save.meta.
  // ---------------------------------------------------------------------------
  const UNLOCK_WAVE = 40;
  const UNLOCK_LABEL = 'BOSS IV';
  const META = [
    { id: 'armor', tab: 'ship', name: 'Blindage', color: '#e9fdff', costs: [100, 350, 1200, 4000],
      desc: (n) => `Commence la partie avec ${n + 1 + ((DIFFS[save.diff] || {}).hearts || 0)} points de vie` }, // + les cœurs du niveau de difficulté
    { id: 'cannons', tab: 'model', name: 'Canons', color: '#ff6b6b', costs: [80, 250, 750, 2200, 6500],
      desc: (n) => `+${10 * n} % de dégâts pour toutes les armes (Gagarine Y-1)` },
    { id: 'collector', tab: 'ship', name: 'Collecteur', color: '#7dff9b', costs: [60, 250, 1000],
      desc: (n) => `+${20 * n} % de rayon de collecte des cristaux` },
    { id: 'nanobots', tab: 'ship', name: 'Nanorobots', color: '#5ef2c2', costs: [900],
      desc: () => 'Répare 1 point de vie toutes les 5 vagues' },
    { id: 'fortune', tab: 'ship', name: 'Fortune', color: '#b46bff', costs: [3000, 10000],
      desc: (n) => `Pouvoirs rares et épiques ${num(1 + 0.75 * n)} fois plus fréquents` },
    { id: 'reroll', tab: 'tactic', name: 'Relance', color: '#4de8ff', costs: [120, 500, 2000],
      desc: (n) => `Relancer les cartes proposées, ${n} fois par partie` },
    { id: 'banish', tab: 'tactic', name: 'Bannissement', color: '#ff5a6e', costs: [250, 1500],
      desc: (n) => `Bannir une famille ou un module, ${n} fois par partie` },
    { id: 'fourth', tab: 'tactic', name: 'Troisième carte', color: '#b46bff', costs: [2000],
      desc: () => '3 cartes proposées au lieu de 2' },
    { id: 'broker', tab: 'tactic', name: 'Courtier', color: '#ffe14d', costs: [1500],
      desc: () => 'Change l\'échange proposé, 1 fois par partie' },
    { id: 'arsenal', tab: 'tactic', name: 'Arsenal de départ', color: '#ff9d3a', costs: [600, 3000],
      desc: (n) => `Commence la partie avec ${n} pouvoir${n > 1 ? 's' : ''} au choix` },
    { id: 'training', tab: 'tactic', name: 'Entraînement', color: '#9ff3ff', costs: [100, 400, 1600],
      desc: (n) => `+${10 * n} % d'expérience` },
    { id: 'prospect', tab: 'tactic', name: 'Prospection', color: '#ffd166', costs: [150, 600, 2400],
      desc: (n) => `+${15 * n} % de crédits gagnés` },
    // Modèles (v2.9) : chaque modèle se débloque une fois (v3.0 : par un exploit, voir MODEL_UNLOCK ; tab 'unlock' : jamais affiché
    // en ligne), puis sa ligne propre remplace Canons (un peu plus chère, surtout les derniers niveaux : c'est l'après-hangar). tab 'ship' = lignes communes à tous les modèles.
    { id: 'm_froleur', tab: 'unlock', name: 'Trompe-la-mort', color: '#ff6bd5', costs: [0], // débloqué par un exploit (MODEL_UNLOCK)
      desc: () => 'Modèle : petite coque, frôler un tir ennemi donne de l\'Adrénaline (dégâts)' },
    { id: 'reflexes', tab: 'model', name: 'Réflexes', color: '#ff6bd5', costs: [100, 320, 1000, 3200, 11000], req: 'm_froleur',
      desc: (n) => `Trompe-la-mort : ${grazeZones(n).length} zone${grazeZones(n).length > 1 ? 's' : ''} de frôlement${n ? ` (+${pct(grazeR(n) / GRAZE_BASE - 1)})` : ''}, Adrénaline jusqu'à +${rushCap(n)}\u00a0%` },
    { id: 'm_escadrille', tab: 'unlock', name: 'L\'Hydre', color: '#7dff9b', costs: [0], // débloqué par un exploit (MODEL_UNLOCK)
      desc: () => 'Modèle : canon affaibli, mais 2 ailiers tirent le même canon que toi' },
    { id: 'ailiers', tab: 'model', name: 'Ailiers', color: '#7dff9b', costs: [100, 320, 1000, 3200, 11000], req: 'm_escadrille',
      desc: (n) => `L'Hydre : ${wingCount(n)} ailiers, +${10 * n}\u00a0% de dégâts, un retour toutes les ${secs(wingBack(n))}` },
  ];

  // ---------------------------------------------------------------------------
  // Modèles de vaisseau (v2.9), à la manière des aspects de Hades : choisis avant la partie.
  // Intercepteur : le vaisseau d'origine (sa ligne du hangar : Canons).
  // Frôleur : coque plus petite ; un tir ou un ennemi qui passe tout près sans toucher donne de l'Adrénaline
  //   (bonus de dégâts de toutes les armes, en %, jusqu'à rushCap : +50 %, +100 % soit ×2 au dernier niveau de Réflexes) et charge le super-pouvoir.
  //   Contrepartie : dégâts de base à 80 % (FROLEUR_BASE), un coup reçu vide l'Adrénaline. Sa ligne : Réflexes.
  // Escadrille : canon du vaisseau à ESC_CANON ; des ailiers tirent le même canon (même famille, même forme).
  //   Sa ligne : Ailiers.
  // Un modèle « à l'honneur », tiré au hasard (uniforme) après chaque partie, rapporte HONOR_BONUS de crédits en plus.
  // ---------------------------------------------------------------------------
  const MODELS = [
    // Noms affichés (v2.9.2) : Gagarine Y-1, Trompe-la-mort (soucoupe), L'Hydre (chevron et ses ailiers). Les id restent
    // ceux du code. Les descriptions suggèrent la mécanique sans l'expliquer : la ligne du hangar donne les chiffres.
    { id: 'intercepteur', name: 'Gagarine Y-1', color: '#4de8ff', line: 'cannons',
      desc: 'Le premier de la flotte. Pas d\'options, pas de pièce de rechange : il restait juste assez de budget pour la peinture. Heureusement, ce coucou est fiable comme au premier jour.' },
    { id: 'escadrille', name: 'L\'Hydre', color: '#7dff9b', unlock: 'm_escadrille', line: 'ailiers',
      desc: 'Pensée pour les pilotes qui trouvent que voler seul manque franchement de bruit. Ça tire en chœur, ça sacrifie un copain en douce, et ça revient toujours à la charge.' },
    { id: 'froleur', name: 'Trompe-la-mort', color: '#ff6bd5', unlock: 'm_froleur', line: 'reflexes',
      desc: 'Aime le danger de près, et il le lui rend bien. Le vaisseau préféré des pilotes qui confondent esquiver et provoquer.' },
  ];
  const MODEL_BY_ID = Object.fromEntries(MODELS.map((m) => [m.id, m]));
  // Skins : apparences d'un modèle, purement cosmétiques (aucun effet de jeu). Chaque modèle a un skin de base, possédé
  // d'office. get : mode d'obtention ('base' : d'office ; 'cost' : acheté avec cost crédits ; 'event' : gratuit et visible
  // seulement pendant les mois months, chaque année ; à venir : exploit). Dessin : ship (sprite de SPRITES, réacteurs et feux de SHIP_FX) et wing (ailiers de l'Hydre), ou saucer
  // (plan de SAUCERS, Trompe-la-mort) ; color : lueur du hangar, ailier abattu ; warp : flamme du passage entre mondes.
  // Noms et descriptions (validés avec l'utilisateur) : à changer ici seulement. Les id ne s'affichent jamais.
  const WARP_FIRE = ['#ffffff', '#ffe14d', '#ffe14d', '#ff3fa4', '#ff3fa4', '#9a1e66'];
  const SKINS = [
    { id: 'delta', model: 'intercepteur', get: 'base', cost: 0, ship: 'lance', color: '#4de8ff', warp: WARP_FIRE,
      name: 'Delta d\'usine', desc: 'La livrée réglementaire : aile delta, petit empennage, verrière blanche et une touche de rose au bout des ailes. Personne ne l\'a choisie, tout le monde la reconnaît.' },
    { id: 'fusee', model: 'intercepteur', get: 'cost', cost: 1000, ship: 'fusee', color: '#e8343c', since: '2026-12-09',
      warp: ['#ffffff', '#ffe14d', '#ffe14d', '#ff9a1e', '#ff9a1e', '#a84a08'],
      name: 'Vostok', desc: 'Ressorti du musée et repeint à la main. Aussi aérodynamique qu\'un phare, mais on jurerait qu\'il va planter un drapeau quelque part.' },
    { id: 'bonhomme', model: 'intercepteur', get: 'event', months: [12], ship: 'bonhomme', color: '#d98a45',
      warp: ['#ffffff', '#ffe14d', '#ffe14d', '#ff9a1e', '#ff9a1e', '#a84a08'],
      name: 'Petit Bonhomme', desc: 'Un bonhomme en pain d\'épice, sourire en glaçage et boutons en bonbon. Il sent la cannelle et le kérosène. Ne pas tremper dans le chocolat chaud.' },
    { id: 'papier', model: 'intercepteur', get: 'cost', cost: 2500, ship: 'papier', color: '#9cc0ee', since: '2026-12-09',
      warp: ['#ffffff', '#dceaff', '#dceaff', '#a9c6ec', '#a9c6ec', '#5a76a0'],
      name: 'Copie double', desc: 'Plié en douce pendant un contrôle de maths. Il vole mieux qu\'il n\'a été noté, et la marge rouge ne l\'a jamais arrêté.' },
    { id: 'aile', model: 'escadrille', get: 'base', cost: 0, ship: 'chevron', wing: 'chevronAilier', color: '#7dff9b', warp: WARP_FIRE,
      name: 'Cous tendus', desc: 'L\'aile est montée à l\'envers, et c\'est voulu. Deux pointes en avant, un feu jaune au bout de chacune : de loin, on dirait des têtes. De près aussi.' },
    { id: 'raie', model: 'escadrille', get: 'cost', cost: 1000, ship: 'raie', wing: 'raieAilier', color: '#7a8cff', since: '2026-12-09',
      warp: ['#ffffff', '#ffe14d', '#ffe14d', '#7a8cff', '#7a8cff', '#232a8c'],
      name: 'La Pastenague', desc: 'L\'Hydre a troqué ses cous contre des nageoires. Elle ne vole plus, elle glisse, et sa petite bande suit dans son sillage comme un banc bien dressé.' },
    { id: 'oies', model: 'escadrille', get: 'cost', cost: 2500, ship: 'oie', wing: 'oieAilier', color: '#dccfb6', since: '2026-12-09',
      warp: ['#ffffff', '#ffe14d', '#ffe14d', '#ff9a1e', '#ff9a1e', '#a84a08'],
      name: 'Vol d\'oies', desc: 'Elles volent en V depuis des millénaires et ne demandent leur chemin à personne. Celle de tête crie le plus fort, les autres suivent en râlant.' },
    { id: 'crane', model: 'froleur', get: 'base', cost: 0, saucer: 'crane', color: '#ff6bd5', warp: WARP_FIRE,
      name: 'Vanité', desc: 'Une tête de mort sous une coupole fumée cerclée de bleu. Elle ne cache pas ses intentions, elle les affiche.' },
    { id: 'hublots', model: 'froleur', get: 'cost', cost: 1000, saucer: 'hublots', color: '#ffd27a', since: '2026-12-09',
      warp: ['#ffffff', '#ffe08a', '#ffe08a', '#ffb02e', '#ffb02e', '#8a5410'],
      name: 'Trompe-l\'œil', desc: 'De loin, un œuf au plat. De près, il est déjà trop tard.' },
    { id: 'vinyle', model: 'froleur', get: 'cost', cost: 2500, saucer: 'vinyle', color: '#ff7a1a', since: '2026-12-09',
      warp: ['#ffffff', '#ffd0a0', '#ffd0a0', '#ff7a1a', '#ff7a1a', '#8a3a08'],
      name: 'Face B', desc: 'Face A : esquiver. Face B : esquiver aussi. Elle tourne plus vite quand ça chauffe, et ça grésille un peu.' },
  ];
  const SKIN_BY_ID = Object.fromEntries(SKINS.map((s) => [s.id, s]));
  const baseSkin = (model) => SKINS.find((s) => s.model === model && s.get === 'base') || SKINS[0];
  let debugDate = null; // debug.date : date forcée (événements)
  const today = () => (debugDate ? new Date(debugDate) : new Date());
  // Le skin existe-t-il en ce moment dans le jeu ? Un skin d'événement hors de sa période n'apparaît nulle part et ne
  // s'applique pas (le choix du pilote est gardé pour la prochaine fois). Le futur hangar ne liste que ceux-là.
  function skinAvailable(id, date = today()) {
    const sk = SKIN_BY_ID[id];
    if (!sk) return false;
    return sk.get !== 'event' || sk.months.includes(date.getMonth() + 1);
  }
  // Skin « À LA UNE » : une promotion, pas un bonus. Un seul à la fois : un skin d'événement dans sa
  // période passe avant un skin sorti depuis moins de NEW_SKIN_DAYS jours (since : date de sortie) ; sinon aucun.
  // Montré par la pastille « À LA UNE » de la porte de l'atelier peinture (qui s'ouvre sur lui s'il se peint ici).
  const NEW_SKIN_DAYS = 14;
  function skinPromo(date = today()) {
    const ev = SKINS.find((sk) => sk.get === 'event' && skinAvailable(sk.id, date));
    if (ev) return ev;
    const fresh = SKINS.filter((sk) => sk.since && (date - new Date(sk.since)) / 864e5 >= 0 && (date - new Date(sk.since)) / 864e5 < NEW_SKIN_DAYS);
    return fresh.sort((a, b) => (a.since < b.since ? 1 : -1))[0] || null;
  }
  const HONOR_BONUS = 0.25;
  // Frôleur
  const FROLEUR_R = 7;               // rayon de la coque (Intercepteur : 11)
  // Dégâts de base : 80 % de ceux de Gagarine Y-1 au même niveau de ligne propre (Réflexes suit Canons : +10 % par niveau).
  // Sans Adrénaline, Trompe-la-mort tape moins fort ; l'équilibre est à +25 %, la jauge pleine donne de ×1,2 à ×1,6.
  const FROLEUR_BASE = 0.8;
  const GRAZE_BASE = 30;             // frôlement : distance au centre du vaisseau
  const grazeR = (n) => GRAZE_BASE + 1.5 * n; // rayon du cœur du halo (l'anneau et le bord en sont des multiples : GRAZE_ZONES)
  // Réflexes ne renforce pas les frôlements : il élargit le halo (grazeR), ouvre des zones plus faibles (grazeZones) et relève le plafond.
  const RUSH_GAIN = 3; // Adrénaline (en points de %) d'un frôlement au plus près, à tout niveau
  const rushCap = (n) => 50 + 10 * n; // plafond de l'Adrénaline : +50 % sans Réflexes, +100 % (×2) au niveau 5
  // Adrénaline : un bonus de dégâts en %, de 0 à rushCap. Elle se construit en frôlant et se protège :
  // elle fond lentement, à peine au début puis de plus en plus vite (vitesse RUSH_ACC × t², t depuis le dernier frôlement :
  // +100 % tombe en 12 s, +20 % en 7 s), et un coup reçu (cœur perdu) la vide d'un coup. Un frôlement (tir ou ennemi) remet
  // la chute à zéro et rapporte selon la zone du halo la plus proche atteinte : cœur (rayon grazeR) +3 %, anneau du milieu
  // (jusqu'à 1,5 fois) 2/3, bord (jusqu'à 2 fois) 1/3. Réflexes ouvre les zones : le cœur seul, l'anneau au niveau 1, le bord au niveau 3.
  const RUSH_ACC = 3 * 100 / 12 ** 3, GRAZE_FOE_CD = 1.5; // un même ennemi ne recompte qu'après 1,5 s
  // Près d'un boss (mini-boss compris), pas besoin d'en ressortir : tant que son bord reste dans le halo sans toucher le vaisseau,
  // il compte comme un frôlement de la zone la plus proche toutes les GRAZE_BOSS_T s (au cœur : +6 % par seconde).
  const GRAZE_BOSS_T = 0.5;
  const GRAZE_ZONES = [[1, 1], [1.5, 2 / 3], [2, 1 / 3]];  // [rayon en part de grazeR, part de RUSH_GAIN] : +3 / +2 / +1 %
  const grazeZones = (n) => GRAZE_ZONES.slice(0, 1 + (n >= 1) + (n >= 3));
  const grazeGain = (d, R, zones) => { for (const [k, v] of zones) if (d < R * k) return v; return 0; };
  const RUSH_SUPER = 1 / 90;          // jauge du super-pouvoir par frôlement
  // Escadrille
  // Les ailiers se sacrifient : un tir ou un ennemi qui les touche est arrêté, l'ailier tombe, un nouveau revient
  // par le bas au bout de wingBack(n) s. Les ailiers abattus reviennent un par un, dans l'ordre de leur chute (4 abattus au niveau 5 : 16 s
  // pour revoir toute la formation). La formation se resserre quand le vaisseau bouge (avec un peu de retard).
  // Équilibrée autour de 2 ailiers : canon du vaisseau 65 % + 2 × 15 % = 95 % de Gagarine Y-1 au même niveau ; chaque ailier
  // en plus ajoute 15 % (3 : 110 %, 4 : 125 %), sans ailier 65 %. Ailiers suit Canons : +10 % par niveau à toutes les armes.
  const ESC_CANON = 0.65;            // canon du vaisseau
  const wingCount = (n) => 2 + (n >= 2) + (n >= 4);
  const wingK = () => 0.15;          // canon de chaque ailier, en part du canon du vaisseau sans bonus (le bonus d'Ailiers s'y ajoute par dmgBase)
  const wingBack = (n) => [7, 6, 6, 5, 5, 4][clamp(n, 0, 5)]; // secondes pour le retour d'un ailier abattu (un seul revient à la fois) : 7, 6, 6, 5, 5, 4
  const WING_R = 6;                          // rayon de collision d'un ailier
  const WING_TIGHT = 0.6, WING_LAG = 0.35;  // écart de la formation en mouvement (part de l'écart au repos), retard (s)
  const rushMult = () => (player.model === 'froleur' ? 1 + player.rush / 100 : 1);
  const modelOwned = (id) => { const m = MODEL_BY_ID[id]; return !!m && (!m.unlock || metaLvl(m.unlock) > 0); };
  // Déblocage des modèles (v3.0) : par des exploits, plus par les crédits. save.bwins[boss][modèle] = victoires.
  // L'Hydre : vaincre l'Éclipse (boss du monde 2) deux fois, avec n'importe quel modèle.
  // Trompe-la-mort, la plus délicate à piloter, en dernier : vaincre la Reine (boss du monde 3) avec Gagarine Y-1 et avec l'Hydre.
  const MODEL_UNLOCK = {
    escadrille: { boss: 'eclipse', need: 2 },
    froleur: { boss: 'alveoles', with: ['intercepteur', 'escadrille'] },
  };
  const bossWins = (boss, model) => { const b = (save.bwins || {})[boss] || {}; return model ? b[model] || 0 : Object.values(b).reduce((a, x) => a + x, 0); };
  // Avancement : { done, n, of, text (phrase), short (case de l'écran Modèle) }
  function unlockInfo(id) {
    const u = MODEL_UNLOCK[id];
    if (!u) return { done: true, n: 0, of: 0, text: '', short: '' };
    if (u.need) {
      const n = Math.min(u.need, bossWins(u.boss));
      return { done: n >= u.need, n, of: u.need, text: `Vaincre l'Éclipse ${u.need} fois (${n}/${u.need})`, short: `ÉCLIPSE ${n}/${u.need}` };
    }
    const ok = u.with.map((m) => bossWins(u.boss, m) > 0), n = ok.filter(Boolean).length;
    const names = u.with.map((m, i) => `${MODEL_BY_ID[m].name.replace(/^L'/, 'l\'')}${ok[i] ? ' (fait)' : ''}`);
    return { done: n >= u.with.length, n, of: u.with.length, text: `Vaincre la Reine avec ${names.join(' et avec ')}`, short: `REINE ${n}/${u.with.length}` };
  }
  function checkUnlocks() { // rend les modèles débloqués à l'instant
    const now = [];
    for (const m of MODELS) if (m.unlock && !modelOwned(m.id) && unlockInfo(m.id).done) { save.meta[m.unlock] = 1; now.push(m); }
    return now;
  }
  const ownedModels = () => MODELS.filter((m) => modelOwned(m.id));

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

  // reached : vague la plus loin atteinte par le pilote (reconstituée depuis le journal pour les anciennes sauvegardes).
  // Victoires sur l'Éclipse (vague 20) et la Reine (vague 30) retrouvées dans le journal (sauvegardes d'avant la v3.0).
  function bossWinsOf(runs) {
    const w = { eclipse: {}, alveoles: {} };
    for (const r of Array.isArray(runs) ? runs : []) {
      if (!r) continue;
      const m = r.model || 'intercepteur';
      const won = (n) => (Array.isArray(r.bossFights) && r.bossFights.length ? r.bossFights.some((b) => b.wave === n && b.killed) : (r.wave || 0) > n || !!r.beta);
      if (won(20)) w.eclipse[m] = (w.eclipse[m] || 0) + 1;
      if (won(30)) w.alveoles[m] = (w.alveoles[m] || 0) + 1;
    }
    return w;
  }
  const maxWaveOf = (runs) => (Array.isArray(runs) ? runs.reduce((a, r) => Math.max(a, (r && r.wave) || 0), 0) : 0);
  const DIFF_DEFAULT = 2; // niveau 2 = le jeu d'avant la v2.1 : les pilotes existants y restent
  // Équipement par modèle (v3.0.5) : jusqu'à la v3.0.4, ses niveaux étaient communs à tous les modèles (dans meta). Ils restent
  // à Gagarine Y-1 ; L'Hydre et Trompe-la-mort repartent de zéro (décision de l'utilisateur).
  const GEAR = META.filter((m) => m.tab === 'ship').map((m) => m.id);
  function shipFrom(raw) {
    const ship = {};
    for (const md of MODELS) {
      const src = raw.ship ? (raw.ship[md.id] || {}) : md.id === 'intercepteur' ? (raw.meta || {}) : {};
      ship[md.id] = {};
      for (const id of GEAR) if (src[id] > 0) ship[md.id][id] = src[id];
    }
    return ship;
  }
  // diff : niveau de difficulté du pilote ; dstats : défaites de suite dans le monde 1, fins de jeu par niveau, niveau 3 débloqué.
  function saveFrom(raw, runs) {
    raw = raw || {};
    const meta = { ...(raw.meta || {}) };
    for (const id of GEAR) delete meta[id];
    const reached = Math.max(raw.reached || 0, maxWaveOf(runs));
    const d = raw.dstats || {};
    return { credits: raw.credits || 0, earned: raw.earned || 0, meta, ship: shipFrom(raw), reached,
      diff: clamp(raw.diff || DIFF_DEFAULT, 1, 3), dstats: { w1: d.w1 || 0, ends: d.ends || {}, geek: !!d.geek },
      model: raw.model || 'intercepteur', honor: raw.honor || null, honorLine: raw.honorLine ?? null, mruns: raw.mruns || {},
      // nruns : parties jouées sur toute la carrière (v4.0) ; une sauvegarde d'avant le reprend une fois du plus grand
      // des deux comptes qu'elle a : parties par modèle, longueur du journal des parties
      nruns: raw.nruns >= 0 ? raw.nruns : Math.max(Object.values(raw.mruns || {}).reduce((a, n) => a + (+n || 0), 0), Array.isArray(runs) ? runs.filter(Boolean).length : 0),
      // modèles qui ont vaincu le boss de la vague 40 ; avant la v3.0 il n'y avait que Gagarine Y-1 : on lui accorde ce que le pilote avait atteint
      mbeat: raw.mbeat || (reached >= UNLOCK_WAVE ? { intercepteur: true } : {}),
      ouroWins: raw.ouroWins || 0, // victoires contre l'Ouroboros, tous modèles (répliques du Général à la fin)
      bwins: raw.bwins || bossWinsOf(runs), // victoires par boss et par modèle (déblocage des modèles) // modèle choisi, modèle à l'honneur (et sa phrase), parties par modèle
      ...skinsFrom(raw) };
  }
  // Skins du pilote : skins = id des skins obtenus (les skins de base n'y sont pas, ils sont à tout le monde) ;
  // skinOn = skin équipé par modèle. Une vieille sauvegarde (ou un skin inconnu) retombe sur le skin de base.
  function skinsFrom(raw) {
    const skins = (Array.isArray(raw.skins) ? raw.skins : []).filter((id, i, a) => SKIN_BY_ID[id] && !['base', 'event'].includes(SKIN_BY_ID[id].get) && a.indexOf(id) === i);
    const skinOn = {};
    for (const [m, id] of Object.entries(raw.skinOn && typeof raw.skinOn === 'object' ? raw.skinOn : {})) {
      const sk = SKIN_BY_ID[id];
      if (MODEL_BY_ID[m] && sk && sk.model === m && (skins.includes(id) || sk.get === 'event')) skinOn[m] = id; // choix d'un skin d'événement gardé d'une année à l'autre
    }
    return { skins, skinOn };
  }
  const loadSave = () => saveFrom(pstore.get('save', null), pstore.get('runs', []));
  let save = loadSave();
  const writeSave = () => pstore.set('save', save);
  // Niveau d'une ligne du hangar ; pour l'équipement, celui d'un modèle : par défaut le modèle de la page du hangar, sinon celui
  // de la partie (ou du prochain départ).
  const gearModel = () => (state === 'hangar' && hangarModel) || (player ? player.model : save.model);
  const metaLvl = (id, model) => (GEAR.includes(id) ? (save.ship[model || gearModel()] || {})[id] : save.meta[id]) || 0;
  function setMetaLvl(id, n, model) {
    if (!GEAR.includes(id)) { save.meta[id] = n; return; }
    const m = model || gearModel();
    save.ship[m] = { ...save.ship[m], [id]: n };
  }
  // Possédé : skin de base, skin obtenu, ou skin d'événement pendant sa période (gratuit, rien à acheter).
  const skinOwned = (id) => { const sk = SKIN_BY_ID[id]; return !!sk && (sk.get === 'base' || save.skins.includes(id) || (sk.get === 'event' && skinAvailable(id))); };
  // Skin équipé d'un modèle (celui de base si rien d'autre n'est équipé ou possédé).
  const skinOf = (model) => { const sk = SKIN_BY_ID[save.skinOn[model]]; return sk && sk.model === model && skinOwned(sk.id) ? sk : baseSkin(model); };
  // Achat d'un skin (sans interface pour l'instant) : rend { ok, why } ; why : 'inconnu', 'pas en vente', 'déjà possédé', 'crédits'.
  function buySkin(id) {
    const sk = SKIN_BY_ID[id];
    if (!sk) return { ok: false, why: 'inconnu' };
    if (skinOwned(id)) return { ok: false, why: 'déjà possédé' };
    if (sk.get !== 'cost') return { ok: false, why: 'pas en vente' };
    if (save.credits < sk.cost) return { ok: false, why: 'crédits' };
    save.credits -= sk.cost;
    save.skins = [...save.skins, id];
    writeSave();
    return { ok: true };
  }
  // Équipe un skin possédé sur son modèle (vaut pour les parties suivantes : la partie en cours garde le sien).
  function equipSkin(id) {
    const sk = SKIN_BY_ID[id];
    if (!sk || !skinOwned(id)) return false;
    save.skinOn = { ...save.skinOn, [sk.model]: id };
    if (sk.get === 'base') delete save.skinOn[sk.model];
    writeSave();
    return true;
  }
  // Le prochain niveau de m est-il verrouillé (dernier niveau, avant-dernier boss pas encore découvert) ?
  const modelBeat = (id) => !!(save.mbeat && save.mbeat[id]);           // ce modèle a vaincu le boss de la vague 40
  const lineModel = (m) => (MODELS.find((x) => x.line === m.id) || {}).id; // modèle d'une ligne propre
  const metaLocked = (m) => {
    if (m.costs.length < 2 || metaLvl(m.id) !== m.costs.length - 1) return false;
    if (m.tab === 'model') return !modelBeat(lineModel(m));
    if (m.tab === 'ship') return !modelBeat(gearModel());
    return save.reached < UNLOCK_WAVE;
  };
  // Niveau effectif d'une ligne commune du vaisseau : son dernier niveau ne compte qu'avec un modèle qui a vaincu le boss IV.
  function shipLvl(id, model = player ? player.model : save.model) {
    const n = metaLvl(id, model), m = META.find((x) => x.id === id);
    return m && m.tab === 'ship' && m.costs.length > 1 && n === m.costs.length && !modelBeat(model) ? n - 1 : n;
  }
  function metaLockText(m) { // pourquoi le dernier niveau de m ne s'achète pas
    if (m.tab === 'model') return `Dernier niveau : ${MODEL_BY_ID[lineModel(m)].name} doit d'abord vaincre le boss IV`;
    if (m.tab === 'ship') return `Dernier niveau : ${MODEL_BY_ID[gearModel()].name} doit d'abord vaincre le boss IV`;
    return `Dernier niveau : se débloque en découvrant le boss de la vague ${UNLOCK_WAVE}`;
  }

  // ---------------------------------------------------------------------------
  // Niveaux de difficulté (v2.1) : un par pilote, choisi à sa création, modifiable au hangar.
  // Lu au décollage (runDiff) : changer de niveau au hangar ne touche pas une partie en cours.
  // hp : PV de tous les ennemis (boss compris) ; shot : vitesse des tirs ennemis ;
  // sig : écart entre deux attaques signatures des boss ; warn : durée de leurs annonces.
  // over : boss et mini-boss en surcharge au bout de leur vie (voir « Surcharge »).
  // Vie du vaisseau (v2.8, poussette seulement ; 0 ou 1 si absent, voir lifeOf) : hearts = cœurs en plus au départ,
  // healMini / healBoss = cœurs réparés après un mini-boss / un boss, hull = cœurs de la Coque renforcée par niveau.
  // ---------------------------------------------------------------------------
  const DIFFS = [
    null,
    { n: 1, name: 'Pilote de poussette', color: '#7dff9b', hp: 0.6, shot: 0.5, sig: 2, warn: 1.4,
      hearts: 2, healMini: 2, healBoss: 3, hull: 2, // v2.8.1
      desc: 'Un niveau qui convient aux enfants… ou à ceux qui pilotent avec des moufles.' },
    { n: 2, name: 'Capitaine de canapé', color: '#4de8ff', hp: 1, shot: 1, sig: 1, warn: 1,
      desc: 'Ni tout à fait débutant, ni vraiment doué.' },
    { n: 3, name: 'Geek galactique', color: '#ff9d3a', hp: 1.25, shot: 1, sig: 1, warn: 1, over: true,
      desc: 'La difficulté commence ici, ne vous lancez que si vous avez de l\'entraînement… ou si vous êtes en arrêt maladie !' },
    { n: 4, name: 'Pourfendeur de pulsars', color: '#ff3d6e', hp: 1.25, shot: 1, sig: 1, warn: 1, over: true, soon: true,
      desc: 'Personne n\'en est jamais revenu pour en parler.' },
  ];
  const W1_LOSS_OFFER = 10; // plus de 10 défaites de suite dans le monde 1 : proposer le niveau du dessous
  const END_OFFER = 3;      // arrivé 3 fois au bout du jeu : proposer le niveau du dessus
  // Le niveau 3 se débloque en allant au bout du jeu au niveau 2 (ou 3) ; le 4 n'existe pas encore.
  const diffUnlocked = (n) => n <= 2 || (n === 3 && save.dstats.geek);
  let runDiff = DIFFS[DIFF_DEFAULT];
  const sigCd = (t) => t * runDiff.sig;     // écart entre deux attaques signatures
  const sigWarn = (t) => t * runDiff.warn;  // durée d'annonce d'une attaque signature
  const hullHp = (d = runDiff) => d.hull || 1; // cœurs gagnés (et réparés) par niveau de Coque renforcée

  const lvl = (id) => player.powers[id] || 0; // niveau d'un module
  const has = (id) => !!player.talents[id] && !player.bonusOff[id]; // talent, duo ou super-pouvoir acquis et actif
  const famOf = (cat) => player.slots[cat] && player.slots[cat].fam;

  function applyPowers() {
    player.fireRate = 0.16 / (1 + 0.2 * lvl('rate'));
    // Canons (hangar) ne renforce que Gagarine Y-1 ; Trompe-la-mort a sa base (80 %, qui suit Réflexes) et son Adrénaline.
    const md = player.model;
    player.dmgBase = (1 + 0.3 * lvl('power')) * (md === 'intercepteur' ? 1 + 0.1 * metaLvl('cannons')
      : md === 'froleur' ? FROLEUR_BASE * (1 + 0.1 * metaLvl('reflexes'))
      : md === 'escadrille' ? 1 + 0.1 * metaLvl('ailiers') : 1);
    player.dmgMult = player.dmgBase * rushMult();
    player.r = md === 'froleur' ? FROLEUR_R : 11;
    player.canonK = md === 'escadrille' ? ESC_CANON : 1;
    const nw = md === 'escadrille' ? wingCount(metaLvl('ailiers')) : 0;
    while (player.wings.length < nw) player.wings.push({ x: player.x, y: player.y + 10, fireCd: 0.05 * player.wings.length, k: 1, r: WING_R, down: 0, wing: true });
    player.wings.length = nw;
    for (const w of player.wings) w.k = wingK(metaLvl('ailiers'));
    const cn = player.slots.canon, sc = player.slots.second, sh = player.slots.shield, es = player.slots.escort;
    player.shots = cn ? canonShots(cn.lvl) : 1;
    player.canonMult = cn ? lvlF(cn.lvl) : 1;
    player.missileCount = sc ? missileCount(sc.lvl) : 0;
    player.shieldLvl = sh ? shieldCap(sh.lvl) : 0;
    player.orbCount = es ? droneCount(es.lvl) : 0;
    player.maxHp = 1 + (runDiff.hearts || 0) + shipLvl('armor') + hullHp() * lvl('hull');
    player.magnet = 75 * (1 + 0.7 * lvl('magnet')) * (1 + 0.2 * shipLvl('collector'));
    // Duos et super-pouvoirs : éteints quand un échange casse la paire ou le trio, rallumés s'il revient.
    const n = famCount();
    player.bonusOff = {};
    for (const d of DUOS) if (!d.fams.every((f) => n[f])) player.bonusOff[d.id] = true;
    for (const x of SUPERS) if ((n[x.fam] || 0) < 3) player.bonusOff[x.id] = true;
    const sp = SUPERS.find((x) => player.talents[x.id] && !player.bonusOff[x.id]);
    player.superId = sp ? sp.id : null;
  }
  // Nombre de catégories par famille ; puissance moyenne des pouvoirs d'une famille (super-pouvoirs).
  function famCount() {
    const n = {};
    for (const c of CATS) { const f = famOf(c.id); if (f) n[f] = (n[f] || 0) + 1; }
    return n;
  }
  function famPower(fam) {
    const ss = CATS.map((c) => player.slots[c.id]).filter((x) => x && x.fam === fam);
    return ss.length ? ss.reduce((a, x) => a + slotP(x), 0) / ss.length : 1;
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
    ouroNode: { name: 'Ouroboros', r: 18, hp: 1, speed: 0, score: 100, xp: 0, credits: 0, color: '#ffcf6a' }, // anneau de l'Ouroboros (voir « Ouroboros »)
    boss:     { name: 'Cuirassé',   r: 44, hp: 1, speed: 55, score: 1000, xp: 30, credits: 50, color: '#ffb340' },
    escort:   { name: 'Escorteur',  r: 14, hp: 1, speed: 0,  score: 40,   xp: 3,  credits: 3,  color: '#ffd27a' },
    // Monde 2 (vagues 11 à 20)
    grappe:   { name: 'Grappe',     r: 17, hp: 14, speed: 45, score: 60, xp: 5, credits: 4, color: '#ff3fa4' },
    mineur:   { name: 'Mineur',     r: 15, hp: 5,  speed: 95, score: 40, xp: 3, credits: 3, color: '#ffe14d' },
    mine:     { name: 'Mine',       r: 8,  hp: 1,  speed: 22, score: 5,  xp: 0, credits: 0, color: '#ffe14d' },
    gardien:  { name: 'Gardien',    r: 15, hp: 5,  speed: 60, score: 60, xp: 5, credits: 5, color: '#8a96ff' },
    asteroid: { name: 'Astéroïde',  r: 16, hp: 1,  speed: 0,  score: 15, xp: 0, credits: 1, color: '#9a93bd' },
    // Monde 3 (vagues 21 à 30)
    lamproie: { name: 'Lamproie',   r: 12, hp: 5,  speed: 0,  score: 45, xp: 4, credits: 3, color: '#ff3d6e' },
    sardine:  { name: 'Banc',       r: 7,  hp: 1,  speed: 0,  score: 8,  xp: 1, credits: 1, color: '#ff3fa4' },
    nautile:  { name: 'Nautile',    r: 18, hp: 14, speed: 50, score: 70, xp: 6, credits: 5, color: '#ff9a1e' },
    // Renforts de la surcharge (niveau 3) : PV fixés à l'apparition, couleur du boss.
    pince:    { name: 'Pince',      r: 12, hp: 1,  speed: 0,  score: 60, xp: 3, credits: 4, color: '#5d9dff' },
    module4:  { name: 'Module',     r: 17, hp: 1,  speed: 0,  score: 200, xp: 8, credits: 10, color: '#ffe14d' }, // modules de la Torchère (PV fixés à l'apparition)
    sonde:    { name: 'Sonde',      r: 12, hp: 1,  speed: 0,  score: 60, xp: 6, credits: 4, color: '#ffb02e' }, // xp 6 : deux gros cristaux
    remora:   { name: 'Rémora',     r: 9,  hp: 1,  speed: 0,  score: 30, xp: 1, credits: 2, color: '#ff4f4f' },
    // Monde 4 (vagues 31 à 40)
    glacon:   { name: 'Bloc de glace', world: 4, r: 9, hp: 1, speed: 0, score: 8,  xp: 0, credits: 1, color: '#bfe4ff' },
    berger:   { name: 'Berger',     world: 4, r: 14, hp: 12, speed: 40, score: 80, xp: 10, credits: 6, color: '#d8d2c4' },
    bulle:    { name: 'Bulle',      world: 4, r: 12, hp: 7.5, speed: 36, score: 50, xp: 6, credits: 4, color: '#78c066' },
    frondeur: { name: 'Frondeur',   world: 4, r: 14, hp: 15, speed: 60, score: 70, xp: 7, credits: 5, color: '#ff9a1e' },
    // Prototypes v2.6.1 (debug.threat) : menaces venues des côtés et de derrière
  };
  // Monde 2 : astéroïdes après son mini-boss ; monde 3 : côtes après le sien.
  // La bêta s'arrête après le boss de la vague 30.
  const ROCK_FIRST_WAVE = 16;
  const RIB_FIRST_WAVE = 26;
  const BETA_LAST_WAVE = 40;
  const BETA_CAUSE = 'Fin de la bêta';

  // Robustesse des ennemis selon la vague (la même courbe pour tous, boss compris).
  const waveHpMult = (n) => { const k = n - 1; return 1 + 0.22 * k + 0.02 * k * k; };

  function spawnEnemy(type, x, y) {
    const def = ENEMY[type];
    const k = wave - 1;
    const hpMult = waveHpMult(wave);
    const spdMult = 1 + 0.05 * k;
    const e = {
      type, def,
      x: x ?? rand(def.r + 10, W - def.r - 10),
      y: y ?? -def.r - 10,
      r: def.r,
      hp: def.hp * hpMult * runDiff.hp,
      speed: def.speed * spdMult,
      vx: 0,
      t: rand(0, 10),
      flash: 0,
      burn: 0,
      burnDps: 0,
      frost: 0, frostT: 0, frozen: 0, // Givre (Glace)
      fis: 0, fisT: 0, fusionT: 0,    // Fissure (Laser)
      relayCd: 0,                     // Relais (Escorte Foudre)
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
    } else if (type === 'mine') {
      e.hp = e.maxHp = 1; // toujours abattue d'un tir
      e.life = 5;
    } else if (type === 'gardien') {
      e.targetY = rand(60, 100);
      e.hold = 14;
      e.hoverT = 0;
      e.phase = Math.asin(clamp((e.x - W / 2) / (W / 2 - 40), -1, 1)) - Math.PI / 2;
      e.links = [];
      e.linkCd = 0;
      e.alertT = -9;
    } else if (type === 'nautile') {
      e.targetY = rand(90, Math.max(100, H * 0.28));
      e.hold = 14;
      e.cyc = rand(0, 1.5);
      e.open = 0;
      e.fired = true;
      e.reflCd = 0;
    }
    if (ENEMY[type].world === 4) e.speed = def.speed * (1 + 0.01 * Math.max(0, wave - 31)); // pas d'emballement de vitesse
    if (type === 'bulle') {
      e.baseX = e.x; e.swell = -1; e.hits = 0; e.hitT = -9;
    } else if (type === 'frondeur') {
      e.targetY = rand(Math.max(70, H * 0.1), Math.max(90, H * 0.2));
      e.hold = 11; e.shootCd = 1.2; e.aim = 0; e.burst = 0; e.path = null; e.armA = 0;
    }
    // Mondes 2 et 3 : les Essaims sont deux fois plus robustes, violets puis ambrés (les ouvrières de la Reine).
    if (type === 'drone' && worldOf(wave) >= 2) { e.armored = worldOf(wave) === 3 ? 'ambre' : 'violet'; e.hp *= 2; e.maxHp = e.hp; }
    enemies.push(e);
    return e;
  }

  // Le Mineur entre par un côté, traverse sans tirer et lâche 4 mines à intervalles réguliers.
  function spawnMineur() {
    const left = Math.random() < 0.5;
    const e = spawnEnemy('mineur', left ? -30 : W + 30, rand(70, Math.max(80, Math.min(150, H * 0.24))));
    e.vx = (left ? 1 : -1) * e.speed;
    e.drops = 0;
    const xs = [0.18, 0.39, 0.61, 0.82].map((f) => f * W);
    e.dropXs = left ? xs : xs.reverse();
    return e;
  }

  // Mine ignorée : elle éclate en 6 tirs.
  function mineBurst(e) {
    e.dead = true;
    const a0 = rand(0, Math.PI / 3), sp = 105 + wave * 2;
    for (let i = 0; i < 6; i++) {
      const a = a0 + i * Math.PI / 3;
      enemyBullets.push({ x: e.x, y: e.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 5, source: 'Mine' });
    }
    rings.push({ x: e.x, y: e.y, r: 4, max: 22, life: 0.25, color: '#ff3d6e' });
    explode(e.x, e.y, '#ffe14d', 8, 120);
    sfx('hit');
  }

  // Grappe abattue : 3 éclats indestructibles, en éventail vers la position du vaisseau.
  function grappeSplit(e) {
    const aim = Math.atan2(player.y - e.y, player.x - e.x), sp = 190 * (1 + 0.01 * wave);
    for (const d of [-0.44, 0, 0.44]) {
      enemyBullets.push({ x: e.x, y: e.y, vx: Math.cos(aim + d) * sp, vy: Math.sin(aim + d) * sp, r: 6, kind: 'shard', source: 'Éclat de Grappe' });
    }
  }

  // Le Gardien protège ses 2 voisins les plus proches (jamais un autre Gardien, une mine ou un astéroïde).
  const guardable = (o) => !o.dead && !o.boss && o.y > 0 && !['gardien', 'mine', 'asteroid'].includes(o.type);
  function updateGardienLinks(e, dt) {
    e.linkCd -= dt;
    if (e.linkCd > 0) return;
    e.linkCd = 0.4;
    e.links = enemies.filter((o) => guardable(o) && dist2(o, e) < 170 * 170)
      .sort((a, b) => dist2(a, e) - dist2(b, e)).slice(0, 2);
  }

  // Astéroïdes : annoncés au bord de l'écran, ils descendent droit ou en diagonale ;
  // certains entrent par un côté dans le premier quart, d'autres sortent par un côté dès le premier tiers.
  const ROCK_SIZES = { small: { r: 10, hp: 2.4, score: 10, credits: 1 }, medium: { r: 16, hp: 6, score: 20, credits: 2 }, large: { r: 24, hp: 14, score: 40, credits: 4 } };
  let rockTimer = 0, rockWarnings = [];
  function planRock() {
    const roll = Math.random();
    const size = roll < 0.45 ? 'small' : roll < 0.8 ? 'medium' : 'large';
    const r = ROCK_SIZES[size].r, slow = size === 'large' ? 0.8 : 1;
    const kind = Math.random();
    let x, y, vx, vy;
    if (kind < 0.35) { // droit
      x = rand(r + 10, W - r - 10); y = -r; vx = rand(-15, 15); vy = rand(95, 150) * slow;
    } else if (kind < 0.7) { // diagonale depuis le haut (peut ressortir par un côté)
      x = rand(W * 0.1, W * 0.9); y = -r;
      vx = (x < W / 2 ? 1 : -1) * rand(70, 150) * (Math.random() < 0.25 ? -1 : 1); vy = rand(80, 140) * slow;
    } else { // par un côté, dans le premier quart de l'écran
      const left = Math.random() < 0.5;
      x = left ? -r : W + r; y = rand(H * 0.04, H * 0.25);
      vx = (left ? 1 : -1) * rand(90, 150); vy = rand(45, 110) * slow;
    }
    rockWarnings.push({ size, x, y, vx, vy, t: 0.9, wx: clamp(x, 8, W - 8), wy: clamp(y, 8, H - 8) });
  }
  function spawnRock(w) {
    const def = ROCK_SIZES[w.size];
    const e = spawnEnemy('asteroid', w.x, w.y);
    e.r = def.r;
    e.hp = e.maxHp = def.hp * waveHpMult(wave) * runDiff.hp;
    e.score = def.score; e.credits = def.credits;
    e.vx = w.vx; e.vy = w.vy;
    e.size = w.size;
    e.shape = Math.floor(Math.random() * 2);
    e.spin = rand(0, 4); e.spinRate = rand(1.2, 3.5) * (Math.random() < 0.5 ? -1 : 1);
  }
  function updateRocks(dt) {
    const active = worldOf(wave) === 2 && wave >= ROCK_FIRST_WAVE && !isBossWave(wave) && spawnQueue.length > 0;
    if (active) {
      rockTimer -= dt;
      if (rockTimer <= 0) { rockTimer = Math.max(1.6, rand(2.4, 4.6) - (wave - ROCK_FIRST_WAVE) * 0.3); planRock(); }
    } else rockTimer = rand(1, 2);
    for (const w of rockWarnings) if ((w.t -= dt) <= 0) spawnRock(w);
    rockWarnings = rockWarnings.filter((w) => w.t > 0);
  }

  // ----- Monde 3 -----
  // Lamproie : la seule qui vient d'en bas. Colonne annoncée sous le vaisseau, elle remonte tout l'écran,
  // se pose en haut, se retourne, puis replonge dans une seconde colonne annoncée à travers le vaisseau.
  function spawnLamproie() {
    const x = clamp(player.x, 30, W - 30);
    const e = spawnEnemy('lamproie', x, H + 28);
    e.phase = 'warnUp'; e.pt = 1.0; e.dir = -1; e.hidden = true; e.curl = 0;
    e.hz = addHazard({ kind: 'ray', x0: x, y0: H + 10, a: -Math.PI / 2, w: 30, warn: 1.0, fireDur: 0.01, noHit: true, owner: e, color: e.def.color, source: 'Lamproie' });
    return e;
  }
  function updateLamproie(e, dt) {
    e.pt -= dt;
    if (e.hz && e.pt > 0) e.hz.warn = Math.max(0.001, e.pt); // gelée, son annonce attend avec elle
    if (e.phase === 'warnUp') {
      if (e.pt <= 0) { e.phase = 'rise'; e.hidden = false; e.hz = null; }
    } else if (e.phase === 'rise') {
      e.y -= 380 * dt;
      if (e.y <= 100) { e.y = 100; e.phase = 'hover'; e.pt = 0.8; }
    } else if (e.phase === 'hover') {
      e.curl = Math.sin(clamp(1 - e.pt / 0.8, 0, 1) * Math.PI) * (e.x > W / 2 ? -1 : 1) * 0.9;
      if (e.pt <= 0.4) e.dir = 1;
      if (e.pt <= 0) {
        e.phase = 'warnDown'; e.pt = 0.9; e.curl = 0; e.zx = clamp(player.x, 30, W - 30);
        e.hz = addHazard({ kind: 'ray', x0: e.zx, y0: e.y, a: Math.PI / 2, w: 30, warn: 0.9, fireDur: 0.01, noHit: true, owner: e, color: e.def.color, source: 'Lamproie' });
      }
    } else if (e.phase === 'warnDown') {
      e.x += (e.zx - e.x) * Math.min(1, dt * 9);
      if (e.pt <= 0) { e.phase = 'dive'; e.hz = null; }
    } else if (e.phase === 'dive') e.y += 420 * dt;
  }

  // Banc : 8 sardines qui nagent ensemble et s'écartent d'un tir qui monte vers elles (1 fois par seconde).
  // Puis elles se tournent vers le vaisseau : couloir annoncé, dont la largeur suit en direct
  // le nombre de sardines encore en vie ; elles s'y resserrent et foncent.
  let schools = [];
  const BANC_OFFS = [[0, 0], [-18, -9], [18, -9], [-9, 13], [9, 13], [-27, 6], [27, 6], [0, -20]];
  const bancWidth = (n) => 16 + 7 * n;
  function spawnBanc() {
    const s = { cx: rand(90, W - 90), cy: -50, phase: 'swim', pt: 0, seed: rand(0, 6), a: Math.PI / 2, fish: [], hz: null };
    for (const [ox, oy] of BANC_OFFS) {
      const f = spawnEnemy('sardine', s.cx + ox, s.cy + oy);
      Object.assign(f, { school: s, hx: ox, hy: oy, ox, oy, cd: 0, dodgeV: 0, dodgeFx: 0, seed: rand(0, 6), heading: Math.PI / 2 });
      s.fish.push(f);
    }
    schools.push(s);
  }
  function updateSchools(dt) {
    for (const s of schools) {
      const alive = s.fish.filter((f) => !f.dead);
      if (!alive.length) { s.done = true; continue; }
      s.pt += dt;
      if (s.phase === 'swim') {
        const tx = W / 2 + Math.sin(s.pt * 0.9 + s.seed) * (W / 2 - 60), ty = H * 0.2 + Math.sin(s.pt * 0.7) * 26;
        const vx = clamp((tx - s.cx) * 1.5, -170, 170), vy = clamp((ty - s.cy) * 1.5, -170, 170);
        s.cx += vx * dt; s.cy += vy * dt;
        if (s.pt > 4.5 && state === 'playing') {
          s.phase = 'aim'; s.pt = 0;
          s.a = Math.atan2(player.y - s.cy, player.x - s.cx);
          const ux = Math.cos(s.a), uy = Math.sin(s.a);
          s.hz = addHazard({ kind: 'ray', x0: s.cx - ux * 30, y0: s.cy - uy * 30, a: s.a, w: bancWidth(alive.length), warn: 0.8, fireDur: 0.01, noHit: true, owner: s, color: ENEMY.sardine.color, source: 'Banc' });
        }
      } else if (s.phase === 'aim') {
        if (s.hz) s.hz.w += (bancWidth(alive.length) - s.hz.w) * Math.min(1, dt / 0.15); // se resserre en direct
        if (s.pt >= 0.8) { s.phase = 'dash'; s.pt = 0; }
      } else {
        s.cx += Math.cos(s.a) * 380 * dt; s.cy += Math.sin(s.a) * 380 * dt;
        if (s.cx < -90 || s.cx > W + 90 || s.cy < -90 || s.cy > H + 90) s.done = true;
      }
    }
    for (const s of schools) {
      if (!s.done) continue;
      hazards = hazards.filter((h) => h.owner !== s);
      for (const f of s.fish) { // parties de l'écran : sans récompense ; une sardine gelée restée à l'écran repart seule
        if (f.dead) continue;
        if (f.x < -20 || f.x > W + 20 || f.y < -20 || f.y > H + 20) f.dead = true;
        else f.school = null;
      }
    }
    schools = schools.filter((s) => !s.done);
  }
  function updateSardine(e, dt) {
    const s = e.school;
    if (!s) { e.y += 140 * dt; e.heading = Math.PI / 2; return; }
    e.cd -= dt; e.dodgeFx = Math.max(0, e.dodgeFx - dt);
    if (s.phase === 'swim' && e.cd <= 0) {
      for (const b of bullets) {
        if (!b.dead && b.y > e.y && b.y - e.y < 90 && Math.abs(b.x - e.x) < 10) { e.dodgeV = (e.x >= b.x ? 1 : -1) * 220; e.cd = 1.0; e.dodgeFx = 0.2; break; }
      }
    }
    e.ox += e.dodgeV * dt; e.dodgeV *= Math.pow(0.002, dt);
    const back = Math.min(1, dt * 0.8);
    e.ox += (e.hx - e.ox) * back; e.oy += (e.hy - e.oy) * back;
    let ox = e.ox + Math.sin(e.t * 3 + e.seed) * 3, oy = e.oy + Math.cos(e.t * 2.6 + e.seed) * 2;
    if (s.phase !== 'swim') { // dans le couloir : écart latéral limité à la largeur annoncée
      const ux = Math.cos(s.a), uy = Math.sin(s.a), lim = Math.max(0, (s.hz ? s.hz.w : bancWidth(1)) / 2 - 7);
      const al = ox * ux + oy * uy, ac = clamp(-ox * uy + oy * ux, -lim, lim);
      ox = ux * al - uy * ac; oy = uy * al + ux * ac;
    }
    const nx = s.cx + ox, ny = s.cy + oy, k = s.phase === 'swim' ? 1 : Math.min(1, dt * 10);
    const mx = (nx - e.x) * k, my = (ny - e.y) * k;
    if (Math.hypot(mx, my) > 0.3) e.heading = Math.atan2(my, mx);
    if (s.phase !== 'swim') e.heading = s.a;
    e.x += mx; e.y += my;
  }

  // Nautile : se poste en haut. Fermé (2,4 s), il renvoie les tirs du canon droit vers le bas ;
  // ouvert (1,5 s), il est vulnérable et lance un éventail de 5 tirs vers le vaisseau.
  function updateNautile(e, dt) {
    e.reflCd -= dt;
    if (e.y < e.targetY && e.hold > 0) { e.y += e.speed * dt; return; }
    if (e.hold <= 0) { e.open = Math.max(0, e.open - dt * 4); e.y += e.speed * 1.6 * dt; return; }
    e.hold -= dt;
    e.x = clamp(e.x + Math.sin(e.t * 0.6) * 14 * dt, e.r + 6, W - e.r - 6);
    e.cyc += dt;
    const c = e.cyc % 4.4;
    e.open = c < 2.4 ? 0 : c < 2.65 ? (c - 2.4) / 0.25 : c < 4.15 ? 1 : 1 - (c - 4.15) / 0.25;
    if (c < 2.4) e.fired = false;
    if (c > 3.0 && !e.fired && state === 'playing') {
      e.fired = true;
      const base = Math.atan2(player.y - e.y, player.x - e.x), sp = 150 + wave * 2;
      for (let k = -2; k <= 2; k++) enemyBullets.push({ x: e.x, y: e.y + 10, vx: Math.cos(base + k * 0.24) * sp, vy: Math.sin(base + k * 0.24) * sp, r: 5, source: 'Tir du Nautile' });
      sfx('bossShot');
    }
  }
  // Tir du canon sur un Nautile fermé : renvoyé vers le bas (au plus 1 toutes les 0,25 s), sinon il ricoche.
  function nautileReflect(e, b) {
    if (e.reflCd <= 0) {
      e.reflCd = 0.25;
      enemyBullets.push({ x: b.x, y: e.y + e.r, vx: 0, vy: 240, r: 5, kind: 'refl', source: 'Reflet du Nautile' });
    }
    explode(b.x, b.y, '#ffffff', 2, 70);
  }

  // Côtes du Léviathan (vagues 26 à 29) : elles partent d'un bord, descendent avec le décor,
  // arrêtent tous les tirs (les tiens comme ceux des ennemis) ; le vaisseau passe au travers.
  let ribs = [], ribTimer = 0;
  function updateRibs(dt) {
    const active = worldOf(wave) === 3 && wave >= RIB_FIRST_WAVE && !isBossWave(wave) && spawnQueue.length > 0;
    if (active) {
      ribTimer -= dt;
      if (ribTimer <= 0) { ribTimer = rand(5, 7); ribs.push({ side: Math.random() < 0.5 ? -1 : 1, len: W * rand(0.45, 0.6), y: -40, th: 20, vy: 55 }); }
    } else ribTimer = rand(1.5, 3);
    for (const rb of ribs) rb.y += rb.vy * dt;
    ribs = ribs.filter((rb) => rb.y < H + 60);
  }
  // Centre et demi-épaisseur de la côte à l'abscisse x : elle s'affine et plonge vers sa pointe.
  function ribAt(rb, x) {
    const f = rb.side < 0 ? x / rb.len : (W - x) / rb.len;
    if (f < 0 || f > 1) return null;
    return { cy: rb.y - Math.sin(f * Math.PI * 0.8) * 12 + f * f * 26, hh: rb.th / 2 * (1 - 0.5 * f) };
  }
  const ribBlocks = (x, y) => ribs.some((rb) => { const s = ribAt(rb, x); return s && Math.abs(y - s.cy) < s.hh + 2; });

  // ----- Monde 4 : l'anneau -----
  // Plus d'Essaims (la Reine est morte). Moins d'ennemis, de plus gros dangers.
  // Fourrage : des blocs de glace qui tombent à la vitesse de leur colonne (plus vite à droite, près de la géante),
  // se cognent et rebondissent. Un tir coupe un gros bloc en deux plus petits (trois tailles après le mini-boss).
  // Seuls les petits blocs détruits donnent un cristal. Règles des rebonds : les morceaux d'une découpe partent
  // sur les côtés, jamais plus vite vers le bas que le bloc coupé ; un rebond n'accélère jamais un bloc ;
  // au plus ICE_MAX blocs libres à l'écran (au-delà, une découpe ne donne qu'un morceau).
  const ICE_SIZES = { big: { r: 20, hp: 6 }, mid: { r: 14, hp: 3.3 }, small: { r: 9, hp: 1.8 } }; // v2.6.1 : PV du bestiaire du monde 4 × 1,5 (un cran au-dessus du monde 3)
  const ICE_MAX = 14, ICE_MID_WAVE = 36;
  const stage4 = () => ring4.stage || clamp(wave - 30, 1, 10);
  const colFall = (x) => (55 + 70 * clamp(x / W, 0, 1)) * (1 + 0.01 * Math.max(0, wave - 31));
  const freeIce = () => enemies.filter((o) => o.type === 'glacon' && !o.dead && !o.herd).length;

  function spawnIce(size, x, y, vx, vy) {
    const d = ICE_SIZES[size], e = spawnEnemy('glacon', x, y);
    e.r = d.r; e.size = size;
    e.hp = e.maxHp = d.hp * waveHpMult(wave) * runDiff.hp;
    e.xp = size === 'small' ? 2 : 0; // équilibrage : 2 cristaux par petit bloc (le monde 4 a moins d'ennemis)
    e.score = size === 'small' ? 8 : 4;
    e.vx = vx ?? rand(-10, 10); e.vy = vy ?? colFall(e.x);
    e.shape = Math.floor(Math.random() * 3);
    e.spin = rand(0, 4); e.spinRate = rand(0.6, 2) * (Math.random() < 0.5 ? -1 : 1);
    return e;
  }
  // Un gros bloc, parfois accompagné d'un petit.
  function spawnIceGroup() {
    const x = rand(34, W - 34);
    spawnIce('big', x, -24);
    if (Math.random() < 0.4) spawnIce('small', clamp(x + rand(-40, 40), 14, W - 14), -64);
  }
  function iceSplit(e) {
    const into = e.size === 'big' ? (wave >= ICE_MID_WAVE ? 'mid' : 'small') : e.size === 'mid' ? 'small' : null;
    if (!into) return;
    const k = freeIce() >= ICE_MAX ? 1 : 2;
    const vy = Math.min(e.vy, colFall(e.x)) * 0.8; // jamais plus vite vers le bas que le bloc coupé
    for (let s = 0; s < k; s++) {
      const side = k === 1 ? (Math.random() < 0.5 ? -1 : 1) : (s ? 1 : -1);
      const p = spawnIce(into, clamp(e.x + side * e.r * 0.5, 10, W - 10), e.y, side * rand(45, 75), vy);
      p.split = 0.4; // ne rebondit pas tout de suite sur son jumeau
      if (e.float) { p.float = true; p.vy = Math.min(p.vy, 20); }
    }
    explode(e.x, e.y, '#bfe4ff', 8, 120);
  }
  function updateGlacon(e, dt) {
    e.spin += e.spinRate * dt;
    if (e.split > 0) e.split -= dt;
    if (e.float) { // en suspension autour de la Torchère : descend vite jusqu'à la zone de jeu, puis flotte (le Pompage l'aspire)
      if (e.pulled > 0) e.pulled -= dt;
      else { e.vx -= e.vx * 0.6 * dt; e.vy += ((e.y < 200 ? 55 : 12) - e.vy) * 0.6 * dt; e.spinRate += (Math.sign(e.spinRate || 1) * 1.2 - e.spinRate) * dt * 0.5; }
      e.x += e.vx * dt; e.y += e.vy * dt;
      if (e.y > H + 40 || e.x < -40 || e.x > W + 40) e.dead = true;
      return;
    }
    const h = e.herd;
    if (h && !h.dead) { // tenu dans une file par un Berger
      e.x = h.x + e.side * (h.gap + (e.size === 'big' ? 9 : 0)) + Math.sin(e.t * 1.7 + e.oy) * 1.5;
      e.y = h.y + e.oy;
      return;
    }
    if (h) { e.herd = null; e.vx = e.side * rand(12, 28); e.vy = colFall(e.x) * 0.7; } // le Berger est tombé : la file se disperse
    e.vx *= 1 - 0.5 * dt;
    e.vy += (colFall(e.x) - e.vy) * 0.4 * dt; // reprend doucement la vitesse de sa colonne
    e.x += e.vx * dt; e.y += e.vy * dt;
    if (e.x < -e.r - 20 || e.x > W + e.r + 20) e.dead = true;
  }
  // Chocs entre blocs : échange des vitesses le long de la normale (masse ∝ r²), sans jamais rien accélérer.
  function updateIce4(dt) {
    const ice = enemies.filter((o) => o.type === 'glacon' && !o.dead && o.y > -o.r);
    for (let i = 0; i < ice.length; i++) {
      for (let j = i + 1; j < ice.length; j++) {
        const a = ice[i], b = ice[j];
        if (a.herd && b.herd) continue;
        if ((a.split > 0 || b.split > 0) && Math.abs(a.y - b.y) < 2) continue;
        const dx = b.x - a.x, dy = b.y - a.y, rr = a.r + b.r, d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 < 0.01) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, over = rr - d;
        const sa = Math.hypot(a.vx, a.vy), sb = Math.hypot(b.vx, b.vy);
        if (a.herd || b.herd) { // une file tenue ne bouge pas : le bloc libre rebondit dessus
          const f = a.herd ? b : a, sg = a.herd ? 1 : -1, vn = f.vx * nx + f.vy * ny;
          f.x += sg * nx * over; f.y += sg * ny * over;
          if (vn * sg < 0) { f.vx -= 2 * vn * nx; f.vy -= 2 * vn * ny; }
        } else {
          const ma = a.r * a.r, mb = b.r * b.r, tot = ma + mb;
          a.x -= nx * over * mb / tot; a.y -= ny * over * mb / tot;
          b.x += nx * over * ma / tot; b.y += ny * over * ma / tot;
          const va = a.vx * nx + a.vy * ny, vb = b.vx * nx + b.vy * ny;
          if (va - vb > 0) {
            const na = (va * (ma - mb) + 2 * mb * vb) / tot, nb = (vb * (mb - ma) + 2 * ma * va) / tot;
            a.vx += (na - va) * nx; a.vy += (na - va) * ny;
            b.vx += (nb - vb) * nx; b.vy += (nb - vb) * ny;
          }
          for (const [o, s0] of [[a, sa], [b, sb]]) { // règle 2 : un rebond n'accélère jamais
            const s1 = Math.hypot(o.vx, o.vy);
            if (s1 > s0 && s1 > 0) { o.vx *= s0 / s1; o.vy *= s0 / s1; }
          }
          if (Math.random() < 0.5) particles.push({ x: a.x + nx * a.r, y: a.y + ny * a.r, vx: rand(-30, 30), vy: rand(-30, 30), life: 0.3, max: 0.3, color: '#d8f2ff', size: 2 });
        }
      }
    }
  }

  // Berger : une lune bergère qui tient la glace en deux files, devant elle, de part et d'autre de sa course.
  // Elle se poste en glissant vers le vaisseau, puis descend tout l'écran. Les files arrêtent les tirs :
  // de dehors, on ne touche que la glace (qui se casse et tombe) ; dans le couloir, on la touche, mais elle arrive.
  // Morte, ses files se dispersent en blocs libres.
  function spawnBerger() {
    const e = spawnEnemy('berger', clamp(player.x + rand(-60, 60), W * 0.25, W * 0.75), -30);
    e.targetY = Math.max(110, H * 0.2); e.hold = 5; e.gap = 34;
    for (const side of [-1, 1]) {
      for (let j = 0; j < 8; j++) {
        const b = spawnIce(j === 3 ? 'big' : 'small', e.x + side * e.gap, e.y + j * 28);
        b.herd = e; b.side = side; b.oy = j * 28;
      }
    }
    return e;
  }
  function updateBerger(e, dt) {
    e.gap = 34 + Math.sin(e.t * 1.3) * 3;
    if (e.y < e.targetY && e.hold > 0) e.y += e.speed * dt;
    else if (e.hold > 0) { e.hold -= dt; e.x = clamp(e.x + clamp(player.x - e.x, -22 * dt, 22 * dt), 48, W - 48); }
    else e.y += e.speed * 1.5 * dt;
  }

  // Bulle : une poche de gaz vert arrachée à la géante. Touchée, elle gonfle et éclate au bout de BULLE_T
  // en un anneau de tirs lents, d'autant plus dense qu'on l'a touchée souvent. Tuée avant : elle crève sans danger.
  const BULLE_T = 2.6;
  function updateBulle(e, dt) {
    e.y += e.speed * dt;
    e.baseX += clamp(player.x - e.baseX, -16 * dt, 16 * dt); // elle dérive vers la colonne du vaisseau : la tuer vite, ou s'écarter
    e.x = clamp(e.baseX + Math.sin(e.t * 0.9) * 26, 20, W - 20);
    if (e.swell < 0) return;
    e.swell += dt;
    e.r = e.def.r * (1 + 0.9 * Math.min(1, e.swell / BULLE_T));
    if (e.swell >= BULLE_T) {
      e.dead = true;
      const n = clamp(8 + Math.floor(e.hits / 2), 8, 18), a0 = Math.atan2(player.y - e.y, player.x - e.x), sp = 82 * (1 + 0.01 * (wave - 31)); // un tir de l'anneau part toujours vers le vaisseau
      for (let i = 0; i < n; i++) {
        const a = a0 + i * Math.PI * 2 / n;
        enemyBullets.push({ x: e.x + Math.cos(a) * e.r * 0.6, y: e.y + Math.sin(a) * e.r * 0.6, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 5, kind: 'gaz', source: 'Bulle' });
      }
      rings.push({ x: e.x, y: e.y, r: e.r * 0.5, max: e.r * 1.6, life: 0.3, color: '#78c066' });
      explode(e.x, e.y, '#78c066', 12, 120);
      sfx('blast');
    }
  }
  function bulleHit(e) {
    if (e.swell < 0) e.swell = 0;
    if (e.t - e.hitT > 0.1) { e.hits += 1; e.hitT = e.t; }
  }

  // Frondeur : il tire à côté du vaisseau ; la gravité du trou noir courbe ses tirs et les ramène sur lui.
  // La trajectoire est annoncée en pointillé (elle passe par le vaisseau au début de l'annonce), puis suivie à l'identique.
  const FR_G = 1.3e6, FR_WARN = 0.85;
  const bh4World = () => { const [x, y] = bh4Pos(ring4.variant); return [x * 2, y * 2]; };
  const gravK = () => FR_G * (0.6 + 0.08 * stage4());
  function gravStep(b, h, gx, gy, G) {
    const dx = gx - b.x, dy = gy - b.y, d2 = Math.max(dx * dx + dy * dy, 2500), d = Math.sqrt(d2), a = G / d2;
    b.vx += dx / d * a * h; b.vy += dy / d * a * h;
    b.x += b.vx * h; b.y += b.vy * h;
    return d;
  }
  function frondePlan(e) {
    const [gx, gy] = bh4World(), G = gravK(), sp = 150 * (1 + 0.01 * (wave - 31)), tx = player.x, ty = player.y;
    const sim = (ang, keep) => {
      const b = { x: e.x, y: e.y + 6, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp }, pts = [];
      let best = Infinity, bi = 0;
      for (let i = 0; i < 360; i++) {
        const d = gravStep(b, 1 / 60, gx, gy, G);
        if (keep && i % 4 === 0) pts.push(b.x, b.y);
        const q = (b.x - tx) ** 2 + (b.y - ty) ** 2;
        if (q < best) { best = q; bi = pts.length; }
        if (b.y > H + 20 || b.x < -30 || b.x > W + 30 || b.y < -40 || d < BH4.r[stage4()] * 2 + 4) break;
      }
      return { best, pts: keep ? pts.slice(0, bi + 12) : null };
    };
    let bestA = Math.PI / 2, bestQ = Infinity;
    for (let k = 0; k <= 48; k++) { const a = 0.08 * Math.PI + k / 48 * 0.84 * Math.PI, q = sim(a).best; if (q < bestQ) { bestQ = q; bestA = a; } }
    for (const step of [0.006, 0.001]) { // affinage : ±0,03 rad au pas de 0,006, puis ±0,005 au pas de 0,001
      const a0 = bestA;
      for (let k = -5; k <= 5; k++) { const a = a0 + k * step, q = sim(a).best; if (q < bestQ) { bestQ = q; bestA = a; } }
    }
    e.aimA = bestA; e.aimSp = sp; e.path = sim(bestA, true).pts; e.target = [tx, ty];
  }
  function updateFrondeur(e, dt) {
    e.armA = (e.armA ?? 0) + (2 + (e.aim > 0 ? 1 - e.aim / FR_WARN : 0) * 14) * dt; // la fronde tourne, plus vite à l'annonce
    if (e.y < e.targetY && e.hold > 0) { e.y += e.speed * dt; return; }
    if (e.hold <= 0 && e.aim <= 0 && !e.burst) { e.y += e.speed * 1.3 * dt; e.path = null; return; }
    e.hold -= dt;
    e.x = clamp(e.x + Math.sin(e.t * 0.7) * 14 * dt, 24, W - 24);
    if (e.burst > 0) { // tirs suivants de la salve, sur la même trajectoire
      if ((e.burstT -= dt) <= 0) { frondeShot(e); e.burst -= 1; e.burstT = 0.2; }
      return;
    }
    if (e.aim > 0) {
      e.aim -= dt;
      if (e.aim <= 0) { frondeShot(e); e.burst = wave >= ICE_MID_WAVE ? 2 : 1; e.burstT = 0.2; e.shootCd = 2.1; }
    } else if ((e.shootCd -= dt) <= 0 && e.hold > FR_WARN) { frondePlan(e); e.aim = FR_WARN; e.ox = e.x; }
  }
  function frondeShot(e) {
    enemyBullets.push({ x: e.ox, y: e.y + 6, vx: Math.cos(e.aimA) * e.aimSp, vy: Math.sin(e.aimA) * e.aimSp, r: 5, kind: 'fronde', grav: true, source: 'Frondeur' });
    if (!e.burst) e.path = null;
    sfx('hit');
  }

  function moveEnemy(e, dt) {
    e.t += dt;
    e.flash = Math.max(0, e.flash - dt);
    e.orbCd = Math.max(0, e.orbCd - dt);
    if (e.boss) { updateBoss(e, dt); return; }
    if (e.type === 'ouroNode') return; // placé par updateOuro
    if (e.type === 'escort') { updateEscort(e, dt); return; }
    if (e.type === 'pince') { updatePince(e, dt); return; }
    if (e.type === 'sonde') { updateSonde(e, dt); return; }
    if (e.type === 'module4') { updateModule4(e, dt); return; }
    if (e.type === 'remora') { updateRemora(e, dt); return; }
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
    } else if (e.type === 'grappe') {
      e.y += e.speed * dt;
      e.x += Math.sin(e.t * 0.9) * 8 * dt;
    } else if (e.type === 'mineur') {
      e.x += e.vx * dt;
      while (e.drops < 4 && (e.vx > 0 ? e.x >= e.dropXs[e.drops] : e.x <= e.dropXs[e.drops])) {
        e.drops += 1;
        spawnEnemy('mine', e.x, e.y + 14);
      }
      if (e.x < -45 || e.x > W + 45) e.dead = true; // reparti de l'autre côté, sans récompense
    } else if (e.type === 'mine') {
      e.y += e.speed * dt;
      e.life -= dt;
      if (e.life <= 0 && state === 'playing') mineBurst(e);
    } else if (e.type === 'gardien') {
      if (e.y < e.targetY && e.hold > 0) e.y += e.speed * dt;
      else if (e.hold > 0) {
        e.hold -= dt;
        e.hoverT += dt;
        const tx = W / 2 + (W / 2 - 40) * Math.sin(e.hoverT * 0.6 + e.phase + Math.PI / 2);
        e.x += clamp(tx - e.x, -90 * dt, 90 * dt);
      } else e.y += e.speed * 1.4 * dt; // il finit par partir
      updateGardienLinks(e, dt);
    } else if (e.type === 'asteroid') {
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.spin += e.spinRate * dt;
      if (e.x < -e.r - 30 || e.x > W + e.r + 30) e.dead = true;
    } else if (e.type === 'lamproie') updateLamproie(e, dt);
    else if (e.type === 'sardine') updateSardine(e, dt);
    else if (e.type === 'nautile') updateNautile(e, dt);
    else if (e.type === 'glacon') updateGlacon(e, dt);
    else if (e.type === 'berger') updateBerger(e, dt);
    else if (e.type === 'bulle') updateBulle(e, dt);
    else if (e.type === 'frondeur') updateFrondeur(e, dt);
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
  const BOSS_WARNING = 3.5;

  // Nom propre aux boss conçus (les autres gardent le nom de leur catégorie).
  // Les boss conçus après la v0.7 ont aussi leur couleur (barre de vie, zones, explosion).
  const BOSS_NAMES = {
    laser:    { name: 'Méduse',   fem: true },
    toile:    { name: 'Recluse',  fem: true,  color: '#5dff8a' }, // ex-Tisseuse (v4.0.7)
    eclipse:  { name: 'Éclipse',  fem: true,  color: '#c07bff' },
    charge:   { name: 'Squale',   fem: false, color: '#6f8fff' },
    alveoles: { name: 'Reine',    fem: true,  color: '#ff3d6e' },
    broyeuse: { name: 'Broyeuse', fem: true,  color: '#ffb02e' },
    torchere: { name: 'Torchère', fem: true,  color: '#ffe14d' },
    ouroboros: { name: 'Ouroboros', fem: false, color: '#c07bff' },
  };
  // Ligne sous le nom, à l'écran d'alerte (validées avec le joueur : du sous-entendu, pas d'explication).
  const BOSS_LINES = {
    laser:    'Elle somnole. Pas assez profondément.',
    barrage:  'Tête de fer, cœur de pierre, cervelle en option.',
    toile:    'Seule survivante. Le garde-manger est vide depuis longtemps.',
    eclipse:  'Elle a tout mangé ici, sauf l\'espoir. Elle le garde pour le dessert.',
    charge:   'Le Léviathan l\'a avalé. Il ne l\'a jamais digéré.',
    alveoles: 'Guêpe parasite. Ses œufs ont faim.',
    broyeuse: 'Elle aime briser la glace. Sur vous.',
    torchere: 'Les mineurs ont fui. Son IA vous a chiffré\u00a0: pas rentable.',
    ouroboros: 'Il a commencé par la fin, ou terminé le commencement… Personne ne sait vraiment.',
  };
  // Boss attendu à la vague n (pour l'annoncer avant son arrivée) : nom, ligne, couleur.
  function bossIntro(kind, n) {
    if (n === OURO_WAVE) return { name: BOSS_NAMES.ouroboros.name, line: BOSS_LINES.ouroboros, color: BOSS_NAMES.ouroboros.color };
    const index = kind === 'boss' ? n / 10 : (n + 5) / 10;
    const pattern = testPattern || BOSS_PATTERNS[kind][index] || 'legacy';
    const named = BOSS_NAMES[pattern];
    return { name: named ? named.name : ENEMY[kind].name, line: BOSS_LINES[pattern] || '',
      color: (named && named.color) || ENEMY[kind].color };
  }
  // « Méduse vaincue » : affiché à la mort du boss ; l'échange attend la fin du bandeau.
  const DEFEAT_BANNER = 1.5;
  let defeatBanner = null, bossCard = null;

  function spawnBoss(kind) {
    const e = spawnEnemy(kind, W / 2, -60);
    e.boss = true;
    // PV fixes, jamais adaptés au build : c'est le build (pouvoirs + hangar) qui ouvre la porte.
    // Boss pas encore conçus : PV du premier de leur catégorie, suivant la même courbe que les ennemis.
    const index = kind === 'boss' ? wave / 10 : (wave + 5) / 10; // 1er, 2e… de sa catégorie
    const ref = kind === 'boss' ? 10 : 5;
    // Niveau de difficulté : un multiplicateur fixe, choisi par le joueur (jamais calculé sur le build).
    e.hp = e.maxHp = Math.round(runDiff.hp * (BOSS_HP[kind][index]
      || Math.round(BOSS_HP[kind][1] * waveHpMult(wave) / waveHpMult(ref) / 50) * 50));
    e.credits = e.def.credits + 3 * wave;
    e.score = e.def.score + 20 * wave;
    e.targetY = kind === 'boss' ? 140 : 118;
    e.attackCd = 1.2;
    e.charge = 0; e.step = 0;
    e.burst = 0; e.burstT = 0;
    e.spiral = 0; e.spiralT = 0; e.spiralA = 0; e.arms = 2;
    // Patterns conçus un par un ; les boss pas encore conçus gardent le pattern provisoire.
    e.pattern = testPattern || BOSS_PATTERNS[kind][index] || 'legacy';
    const named = BOSS_NAMES[e.pattern];
    if (named && named.color) e.def = { ...e.def, color: named.color };
    e.name = named ? named.name : e.def.name;
    e.fem = !!(named && named.fem);
    if (e.pattern === 'torchere') { e.targetY = TORCH_Y; e.r = 46; } // la station se pose plus bas : ses modules tournent autour d'elle
    e.phase = 'patrol'; e.phaseT = 0; e.glow = 0; e.patrolT = 0;
    e.zoneCd = 1.5; e.shotCd = 2; e.escortCd = 0;
    activeBoss = e;
    bossFight = { wave, kind, hp: e.maxHp, start: runTime };
  }

  function bossBullet(e, a, sp, r = 6) {
    sp *= 1 + 0.01 * wave;
    enemyBullets.push({
      x: e.x + Math.cos(a) * e.r * 0.5, y: e.y + Math.sin(a) * e.r * 0.5,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r, source: 'Tir de ' + e.name,
    });
  }

  // Calibrés pour un build sans hangar (~4 pouvoirs en vague 5, ~8 en vague 10) :
  // environ 80 s et 100 s de combat ; plus court avec de bons pouvoirs ou des Canons.
  const BOSS_HP = {
    // Mondes 2 et 3 : valeurs de la courbe de robustesse, fixées (à recaler après essais).
    miniboss: { 1: 530, 2: 2900, 3: 6450, 4: 9750 }, // Méduse : 800 → 530 en v1.3.1 (trop sac à PV)
    // Broyeuse (4) : PV du Squale × 1,5 (v2.6.1 : un cran au-dessus du monde 3) ; ses sondes (2 × 2 segments, au fond la moitié du temps) et leurs blocs font l'escalade.
    // Torchère (4) : base de calcul (14 000 au niveau 2) ; ses 6 modules valent 2 000 chacun, ses 2 ouvertures du cœur 2 000 (bête : 16 000).
    boss: { 1: 2400, 2: 6450, 3: 12650, 4: 14000 },
  };
  const ESCORT_HP = 45;
  const BOSS_PATTERNS = {
    // I : Méduse (rayon vertical, puis rayons en V) ; II : Tisseuse (fils tendus) ; III : Squale (charge)
    miniboss: { 1: 'laser', 2: 'toile', 3: 'charge', 4: 'broyeuse' },
    // I : Cuirassé (barrage horizontal) ; II : Éclipse (refuges) ; III : Reine (alvéoles) ; IV : Torchère (station et modules)
    boss: { 1: 'barrage', 2: 'eclipse', 3: 'alveoles', 4: 'torchere' },
  };

  // Zones de tir annoncées : visibles en pointillés pendant `warn` secondes, puis tir pendant `fire`.
  let hazards = [];
  const HAZARD_FIRE = 0.5;
  function addHazard(h) {
    h.warnMax = h.warn;
    h.fire = h.fireDur || HAZARD_FIRE;
    h.fireMax = h.fire;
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
    if (h.noHit) return false;
    if (h.kind === 'flood') return !h.refuges.some((r) => Math.hypot(player.x - r.x, player.y - r.y) < r.r - m);
    if (h.kind === 'cells') return h.cells.some((c) => player.x > c.x - m && player.x < c.x + c.w + m && player.y > c.y - m && player.y < c.y + c.h + m);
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
      if (h.flashT > 0) h.flashT -= dt;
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

  // Méduse (mini-boss I) : tire toujours de là où elle est, sans se replacer.
  // Phase 1 : un rayon vers le vaisseau.
  // Phase 2 (sous 50 %) : un rayon vers le vaisseau + un à 15° de lui, côté axe de la Méduse ;
  // au milieu de l'écran (centre dans les 10 % du milieu) : le rayon visé + un à 15° de chaque côté.
  // Rafales visées entre deux rayons ; anneau lent en phase 2.
  const MEDUSE_MIN_ANGLE = Math.PI / 12; // 15°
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
      if (e.zoneCd <= 0) { e.phase = 'align'; e.phaseT = 0; }
    } else if (e.phase === 'align') {
      // Courte charge sur place (l'œil s'ouvre), puis tir depuis sa position.
      e.phaseT += dt;
      e.glow = Math.min(1, e.phaseT * 2) * 0.5;
      if (e.phaseT > 0.35) {
        e.phase = 'fire';
        const warn = sigWarn(rage ? 1.2 : 1.3);
        e.phaseT = warn + HAZARD_FIRE;
        const src = 'Rayon de ' + e.name;
        const ray = (a) => addHazard({ kind: 'ray', x0: e.x, y0: e.y, a, w, warn, owner: e, color: e.def.color, source: src });
        // Écart à la verticale de la direction du vaisseau (positif = à droite).
        const dx = player.x - e.x, dy = Math.max(30, player.y - e.y);
        const toShip = Math.atan2(dx, dy);
        if (!rage) {
          ray(Math.PI / 2 - toShip); // un seul rayon, de là où elle est, vers le vaisseau
        } else {
          // Un rayon visé + un à 15° de lui pour fermer l'espace (il remplace l'ancien rayon vertical).
          ray(Math.PI / 2 - toShip);
          if (Math.abs(e.x - W / 2) < W * 0.05) {
            // Au milieu : un de chaque côté du rayon visé.
            ray(Math.PI / 2 - toShip - MEDUSE_MIN_ANGLE); ray(Math.PI / 2 - toShip + MEDUSE_MIN_ANGLE);
          } else {
            // Côté de l'axe de la Méduse (là où était le rayon vertical) ;
            // vaisseau pile dessous : du côté où il y a le plus de place.
            const side = Math.abs(dx) < 4 ? (e.x < W / 2 ? 1 : -1) : -Math.sign(dx);
            ray(Math.PI / 2 - toShip - side * MEDUSE_MIN_ANGLE);
          }
          const off = Math.random() * Math.PI; // anneau lent : se mettre à l'abri devient plus dur
          for (let i = 0; i < 10; i++) bossBullet(e, off + i * Math.PI / 5, 110, 5);
        }
      }
    } else if (e.phase === 'fire') {
      e.phaseT -= dt;
      e.glow = 1;
      // Reprend sa patrouille là où elle l'avait laissée (elle n'a pas bougé).
      if (e.phaseT <= 0) { e.phase = 'patrol'; e.glow = 0; e.zoneCd = sigCd(rage ? 1.8 : 2.2); }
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
      const warn = sigWarn(rage ? 1.1 : 1.6);
      const src = 'Barrage du ' + e.name;
      addHazard({ kind: 'band', y: top, h, warn, owner: e, color: e.def.color, source: src });
      if (rage) { // une seconde bande, ailleurs, qui réduit les refuges
        const gap = 80;
        const spots = [];
        if (top - gap - h >= minTop) spots.push(rand(minTop, top - gap - h));
        if (top + h + gap <= maxTop) spots.push(rand(top + h + gap, maxTop));
        if (spots.length) addHazard({ kind: 'band', y: spots[Math.floor(Math.random() * spots.length)], h, warn, owner: e, color: e.def.color, source: src });
      }
      e.zoneCd = sigCd(rage ? 3.5 : 4.5) + warn + HAZARD_FIRE;
    }
    // Escorteurs : deux, de chaque côté ; reviennent quelques secondes après avoir été détruits
    const escorts = enemies.filter((x) => x.type === 'escort' && !x.dead);
    if (!escorts.length) {
      e.escortCd -= dt;
      if (e.escortCd <= 0) {
        for (const side of [-1, 1]) {
          const x = spawnEnemy('escort', clamp(e.x + side * 80, 20, W - 20), -30);
          x.side = side; x.owner = e;
          x.hp = x.maxHp = Math.round(ESCORT_HP * runDiff.hp);
          x.shotCd = 1.5 + (side > 0 ? 0.8 : 0); x.charge = 0;
        }
        e.escortCd = rage ? 7 : 10;
      }
    }
  }

  function updateEscort(e, dt) {
    const o = e.owner;
    if (o && !o.dead && e.style === 'lune') {
      e.orbA += dt * (o.hp < o.maxHp / 2 ? 1.3 : 0.9);
      e.x = approach(e.x, o.x + Math.cos(e.orbA) * 96, 260 * dt);
      e.y = approach(e.y, o.y + 14 + Math.sin(e.orbA) * 54, 260 * dt);
    } else if (o && !o.dead) {
      e.x = approach(e.x, clamp(o.x + e.side * 80, e.r + 4, W - e.r - 4), 220 * dt);
      e.y = approach(e.y, o.y + 36, 160 * dt);
    }
    if (state !== 'playing' || e.y < 40) return;
    if (e.charge > 0) {
      e.charge -= dt;
      if (e.charge <= 0) {
        const a = Math.atan2(player.y - e.y, player.x - e.x);
        const sp = 200 * (1 + 0.01 * wave);
        enemyBullets.push({ x: e.x, y: e.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 5, source: e.style === 'lune' ? 'Tir de Lune' : "Tir d'Escorteur" });
      }
      return;
    }
    e.shotCd -= dt;
    if (e.shotCd <= 0) { e.charge = 0.4; e.shotCd = o && o.hp < o.maxHp / 2 ? 1.8 : 2.4; }
  }


  // ---------------------------------------------------------------------------
  // Boss des mondes 2 et 3 : Tisseuse (mini-boss, vague 15) et Éclipse (boss, vague 20) ;
  // Squale (mini-boss, vague 25) et Reine (boss, vague 30).
  // ---------------------------------------------------------------------------
  let testPattern = null; // debug : force le pattern du prochain boss
  const turnTo = (a, b, m) => a + clamp(angleDiff(a, b), -m, m);
  // Droite entière passant par (px, py) : origine juste hors de l'écran, côté -a.
  function lineThrough(px, py, a) {
    const c = Math.cos(a), s = Math.sin(a);
    const tx = c > 1e-6 ? px / c : c < -1e-6 ? (px - W) / c : Infinity;
    const ty = s > 1e-6 ? py / s : s < -1e-6 ? (py - H) / s : Infinity;
    const t = Math.min(tx, ty) + 10;
    return { x0: px - c * t, y0: py - s * t, a };
  }
  // Point où une demi-droite sort de l'écran, et si c'est un mur latéral.
  function wallHit(x, y, a) {
    const c = Math.cos(a), s = Math.sin(a);
    const tx = c > 1e-6 ? (W - x) / c : c < -1e-6 ? -x / c : Infinity;
    const ty = s > 1e-6 ? (H - y) / s : s < -1e-6 ? -y / s : Infinity;
    const t = Math.min(tx, ty);
    return { x: x + c * t, y: y + s * t, side: tx < ty };
  }

  // Tisseuse (mini-boss du monde 2) : tend un fil à travers tout l'écran, passant par le
  // vaisseau ; le fil reste tendu ~3 s et blesse au contact. En rage, deux fils en X : l'écran
  // est coupé en quatre pendant qu'elle tire ses rafales.
  function updateToile(e, dt, rage) {
    e.shotCd -= dt;
    if (e.shotCd <= 0) { e.shotCd = rage ? 1.6 : 2.0; e.burst = rage ? 4 : 3; e.burstT = 0; }
    const mine = hazards.filter((h) => h.owner === e);
    e.glow = mine.length ? 1 : 0;
    e.patrolT += dt;
    if (!mine.some((h) => h.warn > 0)) e.x = approach(e.x, W / 2 + Math.sin(e.patrolT * 0.7) * (W / 2 - e.r - 16), 110 * dt);
    e.zoneCd -= dt;
    if (e.zoneCd <= 0) {
      const warn = sigWarn(rage ? 1.1 : 1.3), hold = rage ? 2.4 : 2.8;
      const sgn = Math.random() < 0.5 ? 1 : -1;
      const a1 = sgn * rand(0.45, 1.1); // entre 26° et 63° de l'horizontale
      const angles = rage ? [a1, -sgn * rand(0.45, 1.1)] : [a1];
      angles.forEach((a, i) => {
        const h = addHazard({ kind: 'ray', ...lineThrough(player.x, player.y, a), w: 22, warn, fireDur: hold, style: 'thread', owner: e, color: e.def.color, source: 'Fil de la ' + e.name });
        if (e.over && i === 0) layEgg(e, h, warn + hold); // surcharge : un cocon sur le fil
      });
      e.zoneCd = warn + hold + sigCd(rage ? 1.0 : 1.6);
    }
  }

  // Squale (mini-boss du monde 3) : c'est lui le projectile. Couloir annoncé de sa position
  // à travers le vaisseau, puis il fonce jusqu'au bord et revient par le haut. En rage, il rebondit
  // sur le mur (couloir en deux segments, annoncés ensemble) et sème un sillage de tirs lents.
  const SHADE_SPEED = 620, SHADE_SIZE = 110; // ombre du Squale : vitesse, demi-longueur à l'écran
  function updateCharge(e, dt, rage) {
    if (e.heading == null) e.heading = Math.PI / 2;
    const w = e.r * 2 + 8, warnT = sigWarn(rage ? 0.9 : 1.1);
    if (e.phase === 'patrol') {
      e.patrolT += dt;
      e.x = approach(e.x, W / 2 + Math.sin(e.patrolT * 0.8) * (W / 2 - e.r - 16), 130 * dt);
      e.heading = turnTo(e.heading, Math.atan2(player.y - e.y, player.x - e.x), 3 * dt);
      e.shotCd -= dt;
      if (e.shotCd <= 0) { e.shotCd = rage ? 1.5 : 1.9; e.burst = rage ? 4 : 3; e.burstT = 0; }
      e.zoneCd -= dt;
      if (e.zoneCd <= 0 && e.burst <= 0) {
        const a = Math.atan2(player.y - e.y, player.x - e.x);
        const src = 'Charge du ' + e.name;
        const p1 = wallHit(e.x, e.y, a);
        addHazard({ kind: 'ray', x0: e.x, y0: e.y, a, w, warn: warnT, fireDur: 0.01, noHit: true, owner: e, color: e.def.color, source: src });
        if (rage) {
          const a2 = p1.side ? Math.PI - a : -a;
          const p2 = wallHit(p1.x, p1.y, a2);
          addHazard({ kind: 'ray', x0: p1.x, y0: p1.y, a: a2, w, warn: warnT, fireDur: 0.01, noHit: true, owner: e, color: e.def.color, source: src });
          e.path = [p1, { x: p2.x + Math.cos(a2) * (e.r + 12), y: p2.y + Math.sin(a2) * (e.r + 12) }];
        } else {
          e.path = [{ x: p1.x + Math.cos(a) * (e.r + 12), y: p1.y + Math.sin(a) * (e.r + 12) }];
        }
        e.heading = a;
        e.phase = 'aim'; e.phaseT = warnT;
      }
    } else if (e.phase === 'aim') {
      e.phaseT -= dt;
      e.glow = 1 - e.phaseT / warnT;
      if (e.phaseT <= 0) {
        e.phase = 'dash'; e.wakeT = 0; shake = Math.max(shake, 6); sfx('bossShot');
        if (e.over) spawnRemoras(e); // surcharge : deux rémoras chargent avec lui
      }
    } else if (e.phase === 'dash') {
      const tgt = e.path[0], step = 820 * runDiff.shot * dt; // il est lui-même le projectile
      const dx = tgt.x - e.x, dy = tgt.y - e.y, d = Math.hypot(dx, dy);
      if (d > 1) e.heading = Math.atan2(dy, dx);
      if (rage) {
        e.wakeT -= dt;
        if (e.wakeT <= 0 && e.x > 0 && e.x < W && e.y > 0 && e.y < H) {
          e.wakeT = 0.09;
          for (const sd of [-1, 1]) bossBullet(e, e.heading + sd * Math.PI / 2, 45, 5);
        }
      }
      if (Math.random() < 0.9) particles.push({ x: e.x + rand(-8, 8), y: e.y + rand(-8, 8), vx: -Math.cos(e.heading) * 120, vy: -Math.sin(e.heading) * 120, life: 0.3, max: 0.3, color: Math.random() < 0.5 ? '#ffffff' : e.def.color, size: 2 });
      if (d <= step) {
        e.x = tgt.x; e.y = tgt.y; e.path.shift();
        if (e.path.length) { shake = Math.max(shake, 8); sfx('bossShot'); } // rebond
        else {
          // Sorti en bas ou sur un côté : son ombre file de là jusqu'en haut de l'écran, comme s'il
          // repassait au-dessus du vaisseau, puis il redescend. Sorti par le haut : il revient tout de suite.
          const x1 = rand(70, W - 70);
          if (e.y > 0) {
            const y1 = -SHADE_SIZE, dist = Math.hypot(x1 - e.x, y1 - e.y);
            e.shade = { x0: e.x, y0: e.y, x1, y1, t: 0, dur: Math.max(0.7, dist / SHADE_SPEED), a: Math.atan2(y1 - e.y, x1 - e.x) };
            sfx('ombre');
          }
          e.phase = 'return'; e.x = x1; e.y = -70; e.heading = Math.PI / 2; e.glow = 0;
        }
      } else { e.x += dx / d * step; e.y += dy / d * step; }
    } else if (e.phase === 'return') {
      if (e.shade) { // il attend que son ombre soit sortie par le haut
        e.shade.t += dt;
        if (e.shade.t < e.shade.dur) return;
        e.shade = null;
      }
      e.y = approach(e.y, e.targetY, 220 * dt);
      if (Math.abs(e.y - e.targetY) < 1) {
        e.phase = 'patrol'; e.zoneCd = sigCd(rage ? 2.2 : 3.0);
        e.patrolT = Math.asin(clamp((e.x - W / 2) / (W / 2 - e.r - 16), -1, 1)) / 0.8;
      }
    }
  }

  // Éclipse (boss du monde 2) : zone inversée. Tout l'écran est annoncé, sauf deux refuges
  // loin du vaisseau ; il faut les rejoindre avant que la lumière s'éteigne. En rage, refuges plus
  // petits qui glissent pendant l'annonce. Anneaux lents de tirs, deux Lunes en orbite qui visent.
  function pickRefuges(n, r) {
    const out = [];
    for (let tries = 0; out.length < n && tries < 600; tries++) {
      const p = { x: rand(r + 10, W - r - 10), y: rand(H * 0.36, H - r - 24), r, vx: 0, vy: 0 };
      const d = Math.hypot(p.x - player.x, p.y - player.y);
      if (d < r + 60 || (tries < 400 && d > 250)) continue;
      if (out.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 2 * r + 50)) continue;
      out.push(p);
    }
    return out;
  }
  function updateEclipse(e, dt, rage) {
    e.patrolT += dt;
    e.x = approach(e.x, W / 2 + Math.sin(e.patrolT * 0.35) * (W / 2 - e.r - 30), 70 * dt);
    e.shotCd -= dt;
    if (e.shotCd <= 0) {
      e.shotCd = rage ? 2.0 : 2.6;
      const n = rage ? 14 : 12;
      e.spiralA += 0.26;
      for (let i = 0; i < n; i++) bossBullet(e, e.spiralA + i * Math.PI * 2 / n, 115, 5);
      sfx('bossShot');
    }
    const h = hazards.find((z) => z.owner === e);
    e.glow = h ? 1 : 0;
    if (h && h.warn > 0) for (const r of h.refuges) {
      r.x = clamp(r.x + r.vx * dt, r.r + 6, W - r.r - 6);
      r.y = clamp(r.y + r.vy * dt, H * 0.3, H - r.r - 12);
    }
    e.zoneCd -= dt;
    if (e.zoneCd <= 0 && !h) {
      const warn = sigWarn(rage ? 1.8 : 2.1);
      const refuges = pickRefuges(2, rage ? 38 : 46);
      if (rage) for (const r of refuges) { const a = rand(0, Math.PI * 2); r.vx = Math.cos(a) * 35; r.vy = Math.sin(a) * 35; }
      addHazard({ kind: 'flood', refuges, warn, owner: e, color: e.def.color, source: "Ombre de l'" + e.name });
      e.zoneCd = sigCd(rage ? 4.2 : 5.2) + warn + HAZARD_FIRE;
    }
    const escorts = enemies.filter((x) => x.type === 'escort' && !x.dead);
    if (!escorts.length) {
      e.escortCd -= dt;
      if (e.escortCd <= 0) {
        for (const side of [-1, 1]) {
          const x = spawnEnemy('escort', e.x + side * 90, e.y);
          x.style = 'lune'; x.side = side; x.owner = e; x.orbA = side > 0 ? 0 : Math.PI;
          x.hp = x.maxHp = Math.round(70 * runDiff.hp);
          x.shotCd = 1.6 + (side > 0 ? 1 : 0); x.charge = 0;
        }
        e.escortCd = rage ? 7 : 10;
      }
    }
  }

  // Reine (boss du monde 3) : l'écran devient une ruche de 3 colonnes ; une alvéole sur
  // deux (en damier, celles du vaisseau) s'allume. En rage, double temps : à peine la première
  // moitié tirée, l'autre s'annonce, il faut ressortir. Dards en éventail et ouvrières (Essaims).
  function cellGrid() {
    const top = 60, cols = 3, rows = Math.max(4, Math.round((H - top) / 120));
    return { cols, rows, top, cw: W / cols, ch: (H - top) / rows };
  }
  function cellSet(parity) {
    const g = cellGrid(), cells = [];
    for (let j = 0; j < g.rows; j++) for (let i = 0; i < g.cols; i++) if ((i + j) % 2 === parity) cells.push({ x: i * g.cw, y: g.top + j * g.ch, w: g.cw, h: g.ch });
    return cells;
  }
  function shipParity() {
    const g = cellGrid();
    return (clamp(Math.floor(player.x / g.cw), 0, g.cols - 1) + clamp(Math.floor((player.y - g.top) / g.ch), 0, g.rows - 1)) % 2;
  }
  function updateAlveoles(e, dt, rage) {
    e.patrolT += dt;
    e.x = approach(e.x, W / 2 + Math.sin(e.patrolT * 0.5) * (W / 2 - e.r - 20), 90 * dt);
    e.shotCd -= dt;
    if (e.shotCd <= 0) {
      e.shotCd = rage ? 1.3 : 1.7;
      const base = Math.atan2(player.y - e.y, player.x - e.x);
      for (const k of [-1, 0, 1]) bossBullet(e, base + k * 0.22, 200, 6);
      sfx('bossShot');
    }
    const src = 'Alvéole de la ' + e.name;
    e.glow = hazards.some((z) => z.owner === e) ? 1 : 0;
    for (const h of hazards) if (h.owner === e && h.eggs && !h.hatched && h.warn <= 0) hatchBrood(e, h);
    if (e.queue && e.queue.length) {
      e.queue[0].t -= dt;
      if (e.queue[0].t <= 0) {
        const q = e.queue.shift();
        const h = addHazard({ kind: 'cells', cells: cellSet(q.parity), warn: q.warn, owner: e, color: e.def.color, source: src });
        if (e.over) h.eggs = broodCells(h.cells);
      }
    }
    e.zoneCd -= dt;
    if (e.zoneCd <= 0) {
      const w1 = sigWarn(rage ? 1.3 : 1.6), p = shipParity();
      const h = addHazard({ kind: 'cells', cells: cellSet(p), warn: w1, owner: e, color: e.def.color, source: src });
      if (e.over) h.eggs = broodCells(h.cells); // surcharge : deux œufs, loin du vaisseau
      // Rage : les autres alvéoles s'allument dès que la première salve tire, annoncées 1,5 s
      // (1 s à l'origine, 2 s en v2.2.4, trop long en jeu) : le temps de se replacer, sans temps mort.
      const w2 = sigWarn(1.5);
      e.queue = rage ? [{ t: w1, parity: 1 - p, warn: w2 }] : [];
      // Écart entre deux attaques : 4,6 s à l'origine (3,8 s en rage), 5,8 s (4,8 s) en v2.1, 5,2 s (4,4 s) en v2.2.3.
      e.zoneCd = rage ? sigCd(4.4) + w1 + w2 + HAZARD_FIRE : sigCd(5.2) + w1 + HAZARD_FIRE;
    }
    e.escortCd -= dt;
    if (e.escortCd <= 0) { // ouvrières : sa tarière pond 4 œufs en V, qui éclosent en Essaims dès qu'ils se posent
      [-2, -1, 1, 2].forEach((k, i) => bossFx.push({ kind: 'ponte', owner: e, t: 0, delay: i * 0.12, dur: 0.4,
        x: e.x, y: e.y + 52, tx: clamp(e.x + k * 30, 16, W - 16), ty: e.y + 60 + Math.abs(k) * 16 }));
      e.layT = 0.9; // la tarière se tend
      e.escortCd = rage ? 6.5 : 8.5;
    }
    if (e.layT > 0) e.layT -= dt;
  }

  function updateBoss(e, dt) {
    if (!e.entered) { // entrée en scène
      if (e.y < e.targetY) { e.y = Math.min(e.targetY, e.y + 80 * dt); return; }
      e.entered = true;
    }
    if (state !== 'playing') return;
    if (e.regen > 0 && !updateRegen(e, dt)) return; // surcharge : se régénère, n'attaque pas
    const rage = raging(e);
    if (e.burst > 0) {
      e.burstT -= dt;
      if (e.burstT <= 0) {
        e.burst -= 1;
        e.burstT = 0.13;
        bossBullet(e, Math.atan2(player.y - e.y, player.x - e.x), 220);
        sfx('bossShot');
      }
    }
    if (e.pattern === 'laser') updateLaser(e, dt, rage);
    else if (e.pattern === 'barrage') updateBarrage(e, dt, rage);
    else if (e.pattern === 'toile') updateToile(e, dt, rage);
    else if (e.pattern === 'charge') updateCharge(e, dt, rage);
    else if (e.pattern === 'eclipse') updateEclipse(e, dt, rage);
    else if (e.pattern === 'alveoles') updateAlveoles(e, dt, rage);
    else if (e.pattern === 'broyeuse') updateBroyeuse(e, dt, rage);
    else if (e.pattern === 'torchere') updateTorchere(e, dt, rage);
    else if (e.pattern === 'ouroboros') updateOuro(e, dt);
    else updateLegacy(e, dt, rage);
    if (e.over && state === 'playing') updateSurcharge(e, dt);
  }

  // Broyeuse (mini-boss du monde 4) : elle plonge son câble dans l'anneau, hisse un bloc de glace, le déchiquette
  // (copeaux) pendant l'annonce, puis le lance en Carambole (un rebond sur un bord, à travers le vaisseau).
  // Rage : Débâcle (le bloc se fend en trois au rebond, les deux branches annoncées en orange) et deux sondes qui vont
  // chercher de petits blocs dans l'anneau (voir spawnSondes).
  // Surcharge : deux blocs, un par bord, qui se croisent sur le vaisseau.
  // Boulet (v2.7), en alternance avec la Carambole : le câble file mordre un bloc au bord, côté vaisseau, puis le bloc
  // fauche en pendule un arc qui passe par le vaisseau (annoncé en double pointillé). Seul le bloc blesse, pas le câble.
  const BROY_HOLD = 36;
  const BOUL_V = 480, BOUL_REACH = 0.45; // vitesse du boulet au bas de l'arc ; le câble file vers le bord     // le bloc tenu dans les pinces, sous le tambour
  const BROY_SPEED = 340;   // vitesse du bloc lancé
  const BROY_DIVE = 0.9, BROY_HOIST = 1.6; // le câble descend dans l'anneau, puis remonte le bloc
  function ringPoint(x0, yMin, yMax, avoid, spread = 90) {
    const R = ring4.ridx;
    for (let k = 0; k < 60; k++) {
      const x = clamp(x0 + rand(-spread, spread), 30, W - 30), y = rand(yMin, Math.max(yMin + 1, yMax));
      if (avoid && Math.hypot(x - player.x, y - player.y) < 110) continue;
      if (!R || k > 40 || R[Math.floor(y / 2) * PW + Math.floor(x / 2)] >= 0) return [x, y];
    }
    return [clamp(x0, 30, W - 30), (yMin + yMax) / 2];
  }
  function broyPaths(e) { // trajectoires figées au début de l'annonce : elles passent par le vaisseau
    const bx = e.x, by = e.y + BROY_HOLD, px = player.x, py = player.y;
    const sides = e.over ? [-1, 1] : [px > W / 2 ? -1 : 1];
    return sides.map((side) => {
      const P = caramboleLine(bx, by, px, py, side), [wx, hy] = P[1];
      const a = Math.atan2(py - hy, px - wx); // Débâcle (v2.7) : trois éclats, le bloc continue sur le vaisseau, deux branches l'encadrent
      return { side, P, split: raging(e) && !e.over, branches: [-0.42, 0.42].map((o) => [[wx, hy], [wx + Math.cos(a + o) * 900, hy + Math.sin(a + o) * 900]]) };
    });
  }
  function bouletPlan(e) { // géométrie figée au début de l'annonce : l'arc passe par le vaisseau
    const D = [e.x, e.y + 20], px = player.x, py = player.y, R = Math.hypot(px - D[0], py - D[1]);
    const side = px < D[0] ? -1 : 1, wx = side < 0 ? 8 : W - 8;
    if (R < Math.abs(wx - D[0]) + 30 || py < D[1] + 80) return null; // vaisseau trop près : Carambole à la place
    const a0 = Math.atan2(Math.sqrt(R * R - (wx - D[0]) ** 2), wx - D[0]), arc = [];
    for (let a = a0; Math.abs(a - a0) < 3; a += side * 0.02) { // de la prise au bord jusqu'à la sortie de l'écran, de l'autre côté
      const x = D[0] + Math.cos(a) * R, y = D[1] + Math.sin(a) * R; arc.push([x, y]);
      if (x < -20 || x > W + 20 || y > H + 20 || y < D[1]) break;
    }
    return { D, R, side, a0, arc, P: [px, py], t: 0, k: 0, warn: sigWarn(raging(e) ? 0.95 : 1.1) };
  }
  function updateBroyeuse(e, dt, rage) {
    const src = 'Carambole de la ' + e.name;
    if (rage && !e.sondesOut) { e.sondesOut = true; spawnSondes(e); } // phase 2 : les deux sondes sortent
    if (e.phase === 'patrol') {
      e.patrolT += dt;
      e.x = approach(e.x, W / 2 + Math.sin(e.patrolT * 0.7) * (W / 2 - 64), 120 * dt);
      e.shotCd -= dt;
      if (e.shotCd <= 0) { e.shotCd = rage ? 2 : 2.4; e.burst = 3; e.burstT = 0; }
      e.zoneCd -= dt;
      if (e.zoneCd <= 0 && e.burst <= 0 && e.nextBoulet && (e.boulet = bouletPlan(e))) {
        e.nextBoulet = false; e.phase = 'reach';
        sfx('bossShot');
      } else if (e.zoneCd <= 0 && e.burst <= 0) {
        e.nextBoulet = true;
        // Le câble plonge « dans » l'anneau, pas vers le bas de l'écran : son bout reste près des pinces.
        const [gx, gy] = ringPoint(e.x, e.y + 95, e.y + 120, false, 22);
        e.grab = { x: gx, y: gy, tipX: e.x, tipY: e.y + 30, depth: 0, k: 0 };
        e.phase = 'dive'; e.phaseT = 0;
        sfx('bossShot');
      }
    } else if (e.phase === 'reach') { // Boulet : le câble file vers le bord, l'arc est annoncé ; puis le grappin mord le bloc
      const b = e.boulet; b.t += dt; b.k = Math.min(1, b.t / BOUL_REACH);
      if (b.t >= b.warn) {
        const [x, y] = b.arc[0];
        b.blk = { kind: 'bloc', solid: true, pend: true, sz: 'big', x, y, vx: 0, vy: 0, r: 15, source: 'Boulet de la ' + e.name };
        enemyBullets.push(b.blk); b.t = 0; e.phase = 'swing';
        shake = Math.max(shake, 4); sfx('whoosh');
      }
    } else if (e.phase === 'swing') { // le bloc part du repos, accélère jusqu'au bas de l'arc, puis file hors de l'écran
      const b = e.boulet, blk = b.blk, w = BOUL_V * (rage ? 1.15 : 1) / b.R, D0 = Math.abs(Math.PI / 2 - b.a0), Th = D0 * Math.PI / 2 / w;
      b.t += dt * runDiff.shot * (stasis > 0 ? 0 : 1);
      const a = b.t < Th ? b.a0 + b.side * D0 * (1 - Math.cos(Math.PI / 2 * b.t / Th)) : Math.PI / 2 + b.side * w * (b.t - Th);
      const x = b.D[0] + Math.cos(a) * b.R, y = b.D[1] + Math.sin(a) * b.R;
      if (dt > 0) { blk.vx = (x - blk.x) / dt; blk.vy = (y - blk.y) / dt; }
      blk.x = x; blk.y = y;
      if (blk.dead || x < -30 || x > W + 30 || y > H + 30 || y < b.D[1] || b.t > 6) { blk.dead = true; e.phase = 'retract'; e.phaseT = 0.4; }
    } else if (e.phase === 'retract') { // le câble revient
      e.phaseT -= dt;
      if (e.phaseT <= 0) { e.boulet = null; e.phase = 'patrol'; e.zoneCd = sigCd(rage ? 1.6 : 2); }
    } else if (e.phase === 'dive') { // le câble se déroule en s'enfonçant : il ralentit en profondeur
      e.phaseT += dt;
      const g = e.grab, u = Math.min(1, e.phaseT / BROY_DIVE), s = 1 - (1 - u) * (1 - u);
      g.depth = s;
      g.tipX = e.x + (g.x - e.x) * s; g.tipY = e.y + 30 + (g.y - e.y - 30) * s;
      if (u >= 1) { e.phase = 'hoist'; e.phaseT = 0; for (let k = 0; k < 6; k++) particles.push({ x: g.x + rand(-6, 6), y: g.y + rand(-3, 3), vx: rand(-25, 25), vy: rand(-25, 5), life: 0.4, max: 0.4, color: '#4a5468', size: 1 }); }
    } else if (e.phase === 'hoist') { // le bloc remonte des profondeurs : il grossit très lentement, puis de plus en plus vite
      e.phaseT += dt;
      const g = e.grab, u = Math.min(1, e.phaseT / BROY_HOIST), s = (Math.exp(4 * u) - 1) / (Math.exp(4) - 1);
      g.k = s; g.depth = 1 - s;
      g.tipX = g.x + (e.x - g.x) * s; g.tipY = g.y + (e.y + BROY_HOLD - g.y) * s;
      if (u >= 1) {
        e.phase = 'aim'; e.phaseT = sigWarn(rage ? 0.95 : 1.15); e.aimMax = e.phaseT; e.chipT = 0;
        e.paths = broyPaths(e);
      }
    } else if (e.phase === 'aim') { // annonce : la couronne déchiquette le bloc, les copeaux partent en éventail
      e.phaseT -= dt;
      e.glow = 1 - e.phaseT / e.aimMax;
      e.chipT -= dt;
      if (e.chipT <= 0) {
        e.chipT = 0.13;
        const a = Math.atan2(player.y - e.y - BROY_HOLD, player.x - e.x) + rand(-0.75, 0.75), sp = rand(105, 135) * (1 + 0.01 * wave);
        enemyBullets.push({ kind: 'copeau', x: e.x + Math.cos(a) * 14, y: e.y + BROY_HOLD + Math.sin(a) * 14, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 3, source: 'Copeau de la ' + e.name });
        particles.push({ x: e.x + rand(-10, 10), y: e.y + BROY_HOLD - 8, vx: rand(-60, 60), vy: rand(-80, -20), life: 0.25, max: 0.25, color: '#d8f2ff', size: 1 });
      }
      if (e.phaseT <= 0) {
        for (const p of e.paths) enemyBullets.push({ kind: 'bloc', solid: true, sz: 'big', x: e.x, y: e.y + BROY_HOLD, vx: 0, vy: 0, r: 15, sp: BROY_SPEED, path: p.P.slice(1), split: p.split ? p.branches : null, source: src });
        e.paths = null; e.grab = null; e.glow = 0;
        e.phase = 'patrol'; e.zoneCd = sigCd(rage ? 1.6 : 2); // la remontée dure plus longtemps : patrouille plus courte
        shake = Math.max(shake, 5); sfx('blast');
      }
    }
  }
  // Sondes de la Broyeuse (phase 2) : deux mini-broyeuses sortent d'elle, plongent dans l'anneau (invulnérables
  // quand elles sont au fond) et remontent chacune un petit bloc qu'elles lâchent, puis il suit les règles des blocs.
  // En détruire une coupe sa part des blocs (deux gros cristaux). PV : des segments de la barre de vie du boss.
  const SONDE_SEGS = [2, 1, 2, 3, 3]; // par niveau de difficulté
  const SONDE_HOVER = 2.8, SONDE_DIVE = 0.8, SONDE_DEEP = 0.3, SONDE_RISE = 1.4, SONDE_SINK = 22;
  function sondeStation(s, o) {
    s.sx = clamp(W / 2 + s.side * rand(55, 135), 34, W - 34);
    s.sy = (o ? o.y : 118) + rand(85, 145);
    s.hoverT = SONDE_HOVER * rand(0.85, 1.2); // les deux sondes se désynchronisent
  }
  function spawnSondes(e) {
    const seg = 10 / (PW - 14); // un segment de la barre de vie (HUD)
    for (const side of [-1, 1]) {
      const s = spawnEnemy('sonde', e.x, e.y + 12);
      s.owner = e; s.side = side;
      s.hp = s.maxHp = Math.round(e.maxHp * seg * (SONDE_SEGS[runDiff.n] ?? 2));
      s.def = { ...s.def, color: e.def.color };
      s.phase = 'out'; s.phaseT = 0; s.depth = 0; s.blockK = 0; s.x0 = e.x; s.y0 = e.y + 12;
      sondeStation(s, e);
    }
    rings.push({ x: e.x, y: e.y + 12, r: 8, max: 46, life: 0.3, color: '#ffb02e' });
    sfx('charge');
  }
  function updateSonde(s, dt) {
    const o = s.owner;
    s.phaseT += dt;
    if (s.phase === 'out') { // jaillit de la Broyeuse vers sa place
      const u = Math.min(1, s.phaseT / 0.7), k = 1 - (1 - u) ** 3;
      s.x = s.x0 + (s.sx - s.x0) * k; s.y = s.y0 + (s.sy - s.y0) * k;
      if (u >= 1) { s.phase = 'hover'; s.phaseT = 0; }
    } else if (s.phase === 'hover') { // à découvert : la fenêtre pour la détruire
      s.x = approach(s.x, s.sx + Math.sin(s.t * 1.4 + s.side) * 14, 70 * dt);
      s.y = approach(s.y, s.sy, 70 * dt);
      // jamais de bloc qui remonte sur le vaisseau
      if (s.phaseT >= s.hoverT && Math.hypot(s.x - player.x, s.y - player.y) > 140 && s.y < player.y - 150) { s.phase = 'dive'; s.phaseT = 0; s.dy0 = s.y; }
    } else if (s.phase === 'dive') { // s'enfonce dans l'anneau : rapetisse, s'assombrit, devient intouchable
      const u = Math.min(1, s.phaseT / SONDE_DIVE);
      s.depth = 1 - (1 - u) ** 2; s.y = s.dy0 + SONDE_SINK * s.depth; s.hidden = s.depth > 0.3;
      if (u >= 1) {
        s.phase = 'deep'; s.phaseT = 0;
        for (let k = 0; k < 5; k++) particles.push({ x: s.x + rand(-5, 5), y: s.y + rand(-2, 2), vx: rand(-20, 20), vy: rand(-20, 5), life: 0.4, max: 0.4, color: '#4a5468', size: 1 });
      }
    } else if (s.phase === 'deep') {
      if (s.phaseT >= SONDE_DEEP) { s.phase = 'rise'; s.phaseT = 0; }
    } else if (s.phase === 'rise') { // remonte avec son bloc : il grossit très lentement, puis de plus en plus vite
      const u = Math.min(1, s.phaseT / SONDE_RISE), k = (Math.exp(4 * u) - 1) / (Math.exp(4) - 1);
      s.depth = 1 - k; s.blockK = k; s.y = s.dy0 + SONDE_SINK * s.depth; s.hidden = s.depth > 0.3;
      if (u >= 1 && Math.hypot(s.x - player.x, s.y + 14 - player.y) > 90) {
        s.hidden = false; s.blockK = 0; s.depth = 0;
        if (freeIce() < ICE_MAX) spawnIce('small', s.x, s.y + 14, rand(-14, 14), colFall(s.x) * 0.8);
        s.phase = 'hover'; s.phaseT = 0;
        sondeStation(s, o);
      }
    }
  }

  // Torchère (boss du monde 4, vague 40) : une station de forage plantée dans l'anneau, tenue par trois modules
  // mobiles (grue, découpe, raffinerie) sur des bras d'acier. Les modules tournent autour d'elle comme un carrousel :
  // celui qui attaque passe devant, côté vaisseau, et lance sa signature (Banquise, Coupe, Dégazage) ; dans les creux
  // (rotation, annonces, pauses), la torchère crache des boules de gaz en ligne droite.
  // Deux phases. Phase 1 : le cœur est fermé, invulnérable, tant qu'il reste un module ; quand les trois sont détruits,
  // le cœur s'ouvre (Pompage : il aspire le vaisseau et la glace en suspension, avec des salves visées) jusqu'à la
  // moitié de sa vie. Phase 2 (rouge) : trois modules neufs, chacun enchaîne sa signature deux fois ; quand ils sont
  // tous détruits, le cœur s'ouvre en Éruption (aspiration, salves de 5, puis anneau d'éclats à trois couloirs) jusqu'à la mort.
  // Surcharge : les trois modules reviennent, reconstruits, tourner autour du cœur enragé en tirant.
  // Glace en suspension : des glaçons dérivent pendant tout le combat (ils entrent par le haut), le Pompage les avale.
  // Le cœur n'est vulnérable que pendant qu'il aspire ; chaque aspiration fait entrer de la glace par les bords, annoncée.
  const TORCH_Y = 168, TORCH_R = 104, TORCH_MOD_HP = 2000 / 14000, TORCH_PHASE_HP = 2000 / 14000; // parts de BOSS_HP : un module (2 000 au niveau 2), une ouverture du cœur (2 000)
  const MOD4 = ['grue', 'decoupe', 'raffinerie'];
  const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  const MOD4_SIG = { grue: 'banquise', decoupe: 'coupe', raffinerie: 'degazage' };
  const MOD4_NAMES = { grue: 'Grue', decoupe: 'Découpe', raffinerie: 'Raffinerie' };
  const T4_BQ = { TA: 0.5, TH: 0.3, TB: 2.2, TC: 0.5 }; // Banquise : plongée du câble, pause au fond, fin de la remontée (animations, vitesse fixe), annonce du vide (× sigWarn)
  const T4_GAS_R = 50, T4_PULL = 110, T4_ICE = 8;
  const t4Src = (what) => what + ' de la Torchère';
  function t4Shot(x, y, a, v, r, kind, src) { enemyBullets.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r, kind, source: src }); }
  function t4Move(dx, dy) { // déplacement imposé : l'ancre du doigt suit, sinon le pilotage relatif l'annule aussitôt
    const x0 = player.x, y0 = player.y;
    player.x = clamp(player.x + dx, player.r, W - player.r); player.y = clamp(player.y + dy, player.r + 50, H - player.r - 10);
    if (drag) { drag.px += player.x - x0; drag.py += player.y - y0; }
  }
  const mods4 = (e) => enemies.filter((m) => m.type === 'module4' && !m.dead && m.owner === e);
  const front4 = (e) => mods4(e).filter((m) => !m.away && !m.over4).sort((a, b) => a.slot - b.slot);
  function spawnModules4(e, over = false) {
    for (const kind of MOD4) {
      const slot = MOD4.indexOf(kind), m = spawnEnemy('module4', e.x, e.y);
      m.owner = e; m.kind = kind; m.slot = slot; m.over4 = over; m.name = MOD4_NAMES[kind]; m.fem = true;
      m.hp = m.maxHp = Math.round(e.modHp * (over ? 0.5 : 1));
      m.def = { ...m.def, name: MOD4_NAMES[kind], color: over ? overOf(e).color : MODC[kind] };
      m.depth = 0; m.out = 0; m.fire = rand(0.6, 1.4); m.rafale = 0; m.rt = 0;
      const dx = [-52, 52, 0][slot], dy = [-30, -30, 60][slot]; // pince d'amarrage : le module part de là
      m.ang = m.ang0 = Math.atan2(dy, dx); m.rad0 = Math.hypot(dx, dy); m.x = e.x + dx; m.y = e.y + dy;
    }
  }
  // Les modules tournent sur un cercle autour du cœur, au bout de bras de longueur fixe (TORCH_R) : ils ne touchent jamais
  // la station. Seule exception, la tour de la torchère et sa flamme, en haut à droite, qui dépassent du cercle : le bras
  // s'allonge en douceur pour passer au large. orbit4[degré] = longueur du bras, calculée une fois sur la silhouette de la station.
  let orbit4 = null;
  function orbitR4(a) {
    if (!orbit4) {
      const P = [], seg = (x0, y0, x1, y1) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2); for (let i = 0; i <= n; i++) P.push([x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]); };
      const V = []; for (let k = 0; k < 6; k++) { const q = Math.PI / 2 + k * Math.PI / 3; V.push([60 * Math.cos(q), 54 * Math.sin(q)]); } // pont hexagonal (et sa tranche)
      for (const dy of [0, 8]) for (let k = 0; k < 6; k++) seg(V[k][0], V[k][1] + dy, V[(k + 1) % 6][0], V[(k + 1) % 6][1] + dy);
      seg(52, -30, 59, -34); seg(-52, -30, -59, -34); seg(0, 60, 0, 68); // pinces d'amarrage
      seg(8, -40, 60, -84); for (let x = 52; x <= 78; x += 2) seg(x, -84, x, -120); // tour de la torchère, flamme (forme enragée comprise)
      const C = 33, Wd = 28, need = [];
      for (let d = 0; d < 360; d++) { const q = d * Math.PI / 180; let r = TORCH_R; while (P.some(([x, y]) => Math.hypot(x - Math.cos(q) * r, y - Math.sin(q) * r) < C)) r++; need.push(r); } // C : demi-largeur du module + battement + marge
      orbit4 = [];
      for (let d = 0; d < 360; d++) { let r = TORCH_R; for (let f = 0; f < 360; f++) { const dd = Math.abs(((d - f + 540) % 360) - 180); if (dd < Wd && need[f] > TORCH_R) r = Math.max(r, TORCH_R + (need[f] - TORCH_R) * Math.cos(dd / Wd * Math.PI / 2) ** 2); } orbit4.push(r); }
    }
    const d = ((a * 180 / Math.PI) % 360 + 360) % 360, i = Math.floor(d), u = d - i;
    return orbit4[i] * (1 - u) + orbit4[(i + 1) % 360] * u;
  }
  function modAng4(e, m) { // angle de sa place sur le carrousel ; les modules enragés de la surcharge tournent en continu
    const list = m.over4 ? mods4(e).filter((o) => o.over4).sort((a, b) => a.slot - b.slot) : front4(e);
    const n = Math.max(1, list.length), i = Math.max(0, list.indexOf(m));
    return e.fa + (i - (m.over4 ? 0 : e.rot)) * Math.PI * 2 / n;
  }
  function updateModule4(m, dt) {
    const e = m.owner;
    if (!e || e.dead) { m.dead = true; return; }
    const ta = modAng4(e, m);
    let r;
    if (m.out < 1) { // déploiement : le bras sort de la pince, puis le module gagne sa place en tournant
      m.out = Math.min(1, m.out + dt / 0.9);
      m.ang = m.ang0 + angDiff(ta, m.ang0) * ease4(clamp((m.out - 0.35) / 0.65, 0, 1));
      r = m.rad0 + (orbitR4(m.ang) - m.rad0) * ease4(clamp(m.out / 0.45, 0, 1));
    } else { m.ang += angDiff(ta, m.ang) * Math.min(1, dt * 5); r = orbitR4(m.ang); } // glisse le long du cercle : le carrousel se resserre quand un module tombe
    m.x = e.x + Math.cos(m.ang) * r; m.y = e.y + Math.sin(m.ang) * r + Math.sin(e.t * 1.3 + m.slot) * 3;
    if (m.leaving) { m.depth = Math.min(1, m.depth + dt); if (m.depth >= 1) { m.leaving = false; m.away = true; } }
    if (m.rising) { m.depth = Math.max(0, m.depth - dt); if (m.depth <= 0) m.rising = false; }
    m.hidden = m.away || m.depth > 0.3;
    if (m.hidden || m.out < 1) return;
    // tirs simples : le module de devant pendant sa signature ; les modules reconstruits de la surcharge en continu
    const atk = e.atk, mine = atk && atk.m === m && atk.T >= 0;
    if (!(mine || m.over4) || e.regen > 0) return;
    const a = Math.atan2(player.y - m.y, player.x - m.x);
    if ((m.fire -= dt) <= 0) {
      if (m.kind === 'grue') { m.fire = m.over4 ? 2.2 : 1.4; for (const o of [-0.22, 0, 0.22]) t4Shot(m.x, m.y + 10, a + o, 200, 4, 'eclat4', t4Src('Éclat')); }
      else if (m.kind === 'decoupe') { m.fire = m.over4 ? 2 : 1.3; m.rafale = 3; m.rt = 0; }
      else if (m.over4) { m.fire = 2.4; t4Shot(m.x, m.y, a, 120, 6, 'gaz', t4Src('Bulle')); }
      else m.fire = 9; // la raffinerie ne tire pas en plus de ses bulles
    }
    if (m.rafale > 0 && (m.rt -= dt) <= 0) rafale4(m);
  }
  function rafale4(m) { // tourelle d'appoint de la découpe : 3 coups, canons alternés, visée reprise à chaque coup
    m.rt = 0.11; m.rafale--;
    const ox = m.x + 14, oy = m.y - 12, a = Math.atan2(player.y - oy, player.x - ox), k = m.rafale % 2 ? 2 : -2;
    t4Shot(ox - Math.sin(a) * k, oy + Math.cos(a) * k, a, 360, 3, 'trait4', t4Src('Rafale')); sfx('zap');
  }
  const torchOpen = (e) => e.tst === 'core' && !!(e.pump && e.pump.on); // le cœur n'est vulnérable que pendant qu'il aspire
  function iris4(e) { // ouverture de l'iris : grand ouvert pile quand l'aspiration commence, refermé pile quand elle s'arrête
    const p = e.tst === 'core' && e.pump; if (!p || p.p0 == null) return 0;
    return ease4(clamp((p.T - p.p0 + 0.3) / 0.3, 0, 1)) * ease4(clamp((p.p1 - p.T) / 0.2, 0, 1));
  }
  // Part de vie de la bête : cœur + modules en vie + ceux de la deuxième forme (hors surcharge : le cœur seul)
  function torchBeast(e) {
    if (e.pattern !== 'torchere' || e.over || !e.beast) return Math.max(0, e.hp) / e.maxHp;
    let left = Math.max(0, e.hp) + (e.form === 1 ? 3 * e.modHp : 0);
    for (const m of mods4(e)) if (!m.over4) left += Math.max(0, m.hp);
    return left / e.beast;
  }
  function torchModDead(e, m) { // un module détruit : le carrousel se resserre ; le dernier ouvre le cœur
    if (m.over4 || e.dead) return;
    e.kills4 = (e.kills4 || 0) + 1; (e.broken = e.broken || {})[m.kind] = true;
    const list = front4(e).filter((o) => o !== m), n0 = list.length + 1;
    if (!list.length) { e.atk = null; e.beam = null; e.tst = 'leave'; e.tT = 0; }
    else {
      // celui qui attaque garde l'avant ; sinon, le plus proche de l'avant le prend
      const keep = e.atk && e.atk.m !== m && e.atk.m;
      if (e.atk && e.atk.m === m) { e.atk = null; e.beam = null; e.gapT = sigCd(0.6); }
      let f = keep;
      if (!f) { const old = [...list, m].sort((a, b) => a.slot - b.slot); f = list.reduce((b, o) => (Math.abs(angDiff((old.indexOf(o) - e.rot) * Math.PI * 2 / n0, 0)) < Math.abs(angDiff((old.indexOf(b) - e.rot) * Math.PI * 2 / n0, 0)) ? o : b), list[0]); }
      e.rot = e.rotFrom = e.rotTo = list.indexOf(f);
    }
    shake = Math.max(shake, 8); sfx('bigExplode'); vibrate([60, 40, 90]);
    rings.push({ x: m.x, y: m.y, r: 8, max: 70, life: 0.35, color: MODC[m.kind] });
  }
  function startSig4(e) {
    const list = front4(e); if (!list.length) return;
    const last = e.lastSlot ?? -1, m = list.find((o) => o.slot > last) || list[0], n = list.length, i = list.indexOf(m);
    let r = i; while (r < e.rot - 0.01) r += n;
    e.lastSlot = m.slot; e.rotFrom = e.rot; e.rotTo = r;
    const w = sigWarn(1);
    e.atk = { kind: MOD4_SIG[m.kind], m, T: -1.1 * w, T0: -1.1 * w, s: {}, dbl: e.form === 2 }; // rotation du carrousel ; deuxième forme : signature doublée
  }
  function updateTorchere(e, dt, rage) {
    e.x = W / 2;
    e.clock = (e.clock || 0) + dt;
    if (!e.tst) {
      // Deux phases de 3 modules ; les trois détruits, le cœur s'ouvre pour la moitié de sa vie. La bête (barre de vie)
      // compte les modules : la première phase en vaut la moitié.
      const ref = e.maxHp; e.modHp = Math.round(ref * TORCH_MOD_HP); e.maxHp = e.hp = 2 * Math.round(ref * TORCH_PHASE_HP); e.beast = e.hp + 6 * e.modHp; e.form = 1;
      e.tst = 'deploy'; e.tT = 0; e.rot = e.rotFrom = e.rotTo = 2; e.fa = Math.PI / 2; e.kills4 = 0; e.bubs = []; e.flareCd = 0.6; spawnModules4(e); sfx('charge'); // rot 2 : chaque module part vers la place face à sa pince
    }
    e.tT += dt; e.flare = Math.max(0, (e.flare || 0) - dt); e.gulp = Math.max(0, (e.gulp || 0) - dt);
    if (e.over && !e.overMods && e.regen <= 0) { e.overMods = true; spawnModules4(e, true); } // surcharge : les modules reconstruits
    if (e.over) e.fa += dt * 0.7;
    torchIce(e, dt);
    const w = sigWarn(1), px = player.x, py = player.y, a = e.atk;
    let quiet = false;
    if (e.tst === 'deploy') { if (e.tT > 1.0) { e.tst = 'mods'; e.gapT = 0.4; } }
    else if (e.tst === 'mods') {
      if (!a) { quiet = true; if ((e.gapT -= dt) <= 0) startSig4(e); }
      else {
        a.T += dt;
        if (a.T < 0) { // le carrousel tourne ; l'avant suit le vaisseau, puis se fige pendant l'attaque
          e.rot = e.rotFrom + (e.rotTo - e.rotFrom) * ease4((a.T - a.T0) / (-a.T0 * 0.85));
          const tgt = clamp(Math.atan2(py - e.y, px - e.x), 0.45, Math.PI - 0.45); e.fa += angDiff(tgt, e.fa) * Math.min(1, dt * 3);
          quiet = true;
        } else {
          e.rot = e.rotTo;
          quiet = sig4(e, a, dt, w);
          if (a.done) { e.atk = null; e.beam = null; e.gapT = sigCd(0.4 + 0.2 * (front4(e).length - 1)); }
        }
      }
    } else if (e.tst === 'leave') { if (e.tT > 1.1) { e.tst = 'core'; e.tT = 0; e.floor = e.form === 1 ? e.maxHp / 2 : 0; e.pump = null; e.pumpCd = 0.5; rings.push({ x: e.x, y: e.y, r: 10, max: 60, life: 0.3, color: NP.c }); } }
    else if (e.tst === 'core') {
      if (e.floor > 0 && e.hp <= e.floor + 0.5) { // la moitié de sa vie : le cœur se referme, la deuxième phase arrive
        e.hp = e.floor; e.pump = null; e.tst = 'close'; e.tT = 0; sfx('charge');
        rings.push({ x: e.x, y: e.y, r: 40, max: 10, life: 0.4, color: '#ffffff' });
      } else if (!e.pump) { quiet = true; if ((e.pumpCd -= dt) <= 0) e.pump = { T: 0, s: {}, er: rage }; }
      else { pump4(e, e.pump, dt, w); if (e.pump.done) { e.pump = null; e.pumpCd = sigCd(rage ? 1.0 : 1.3); } }
    } else if (e.tst === 'close') {
      if (e.tT > 0.7) { // la moitié de la bête : deuxième phase, rouge, avec trois modules neufs
        e.form = 2; e.broken = {}; e.tst = 'deploy'; e.tT = 0; e.rot = e.rotFrom = e.rotTo = 2; e.lastSlot = -1; spawnModules4(e);
        shake = Math.max(shake, 12); sfx('siren'); vibrate([80, 40, 80, 40, 160]); e.flash = 0.4;
        rings.push({ x: e.x, y: e.y, r: 20, max: 140, life: 0.5, color: '#ff2a4a' });
      }
    }
    // la torchère crache dans les creux : éventail de 3 boules de gaz visées, en ligne droite
    if (quiet && e.regen <= 0) {
      if ((e.flareCd -= dt) <= 0) {
        e.flareCd = 0.8; e.flare = 0.15;
        const ox = e.x + 60, oy = e.y - 80, aa = Math.atan2(py - oy, px - ox);
        for (const o of [-0.14, 0, 0.14]) t4Shot(ox, oy, aa + o, 200, 5, 'brandon', t4Src('Boule de gaz'));
        sfx('zap');
      }
    } else e.flareCd = Math.max(e.flareCd, 0.35);
    // bulles du Dégazage : vol, gonflement annoncé, explosion (elles survivent à leur module)
    for (const b of e.bubs) {
      const u = e.clock - b.t0 - b.fl - b.sw;
      if (u > 0 && !b.boom) { b.boom = 1; sfx('blast'); shake = Math.max(shake, 3); explode(b.x, b.y, '#9be08a', 10, 160); }
      if (u > 0 && u < 0.45 && Math.hypot(player.x - b.x, player.y - b.y) < T4_GAS_R) damagePlayer(t4Src('Dégazage'));
      if (state !== 'playing') return;
    }
    e.bubs = e.bubs.filter((b) => e.clock - b.t0 - b.fl - b.sw < 1.6);
  }
  // Glace en suspension : réalimentée par le haut (vite quand l'écran se vide), aspirée en spirale par le Pompage.
  function torchIce(e, dt) {
    const ice = enemies.filter((o) => o.type === 'glacon' && !o.dead && o.float);
    if (ice.length < T4_ICE && Math.random() < dt * (ice.length < 5 ? 4 : 1.2)) {
      const c = spawnIce(Math.random() < 0.3 ? 'big' : 'small', rand(20, W - 20), -24, rand(-12, 12), 55);
      c.float = true;
    }
    const pull = e.pump && e.pump.on;
    for (const c of ice) {
      if (pull) {
        const dx = e.x - c.x, dy = e.y - c.y, d = Math.hypot(dx, dy) || 1, m = c.size === 'big' ? 2.2 : 1;
        const acc = T4_PULL * 2.2 * (e.pump.er ? 1.15 : 1) * clamp(220 / d, 0.5, 3) / m, tw = 0.35 * clamp((d - 50) / 120, 0, 1); // la spirale se resserre près du puits
        c.vx += (dx - dy * tw) / d * acc * dt; c.vy += (dy + dx * tw) / d * acc * dt; c.vx *= 1 - dt * 0.8; c.vy *= 1 - dt * 0.8;
        const v = Math.hypot(c.vx, c.vy); if (v > 420) { c.vx *= 420 / v; c.vy *= 420 / v; }
        c.pulled = 0.1; c.spinRate += Math.sign(c.spinRate || 1) * dt * 3;
        if (d < 40) { c.dead = true; e.gulp = 0.25; sfx('gulp'); }
      }
    }
  }
  // Signatures des modules ; renvoie vrai pendant les creux (la torchère tire).
  function sig4(e, a, dt, w) {
    const s = a.s, T = a.T, m = a.m, px = player.x, py = player.y;
    if (a.kind === 'banquise') { // la grue plonge son câble, remonte un énorme glaçon, le fait éclater en arc (un seul vide) ; deux de suite si doublée
      s.sd = m.x < e.x ? -1 : 1; s.hx = m.x + s.sd * 34; s.hy = m.y + 16; s.by = s.hy + 64;
      if (!s.loads) s.loads = [{ t0: 0 }];
      const L = s.loads[s.loads.length - 1], u = T - L.t0, tc = T4_BQ.TB + T4_BQ.TC * w;
      if (u > T4_BQ.TB && L.aim == null) { L.aim = Math.atan2(py - s.by, px - s.hx); L.sg = s.loads.length > 1 ? -s.loads[0].sg : (Math.random() < 0.5 ? 1 : -1); L.gap = L.aim + L.sg * rand(0.3, 0.5); }
      if (u > tc && !L.burst) {
        L.burst = 1; shake = Math.max(shake, 7); sfx('blast'); vibrate(60); explode(s.hx, s.by, '#d8f2ff', 24, 220);
        for (let k = -1.25; k <= 1.2501; k += 0.075) {
          const g = L.aim + k; if (Math.abs(angDiff(g, L.gap)) < 0.17) continue;
          enemyBullets.push({ kind: 'banq', x: s.hx + Math.cos(g) * 40, y: s.by + Math.sin(g) * 40, vx: Math.cos(g) * 200, vy: Math.sin(g) * 200, r: 12, sh: Math.floor(rand(0, 3)), fr: rand(0, 16), spin: rand(-6, 6), source: t4Src('Banquise') });
        }
        if (s.loads.length < (a.dbl ? 2 : 1)) s.loads.push({ t0: T }); // doublée : le treuil replonge aussitôt, le second glaçon remonte pendant que l'arc arrive
        else s.end = T;
      }
      if (s.end != null && T > s.end + 1.2) a.done = true;
      return s.loads.length === 1 && u < T4_BQ.TB;
    }
    if (a.kind === 'coupe') { // annonce, aller (et retour si doublée) ; une rafale de la tourelle d'appoint à chaque passage
      const w0 = s.w0 = 0.55 * w;
      if (s.c == null) { s.c = Math.atan2(py - m.y, px - m.x); s.sg = Math.random() < 0.5 ? 1 : -1; s.a0 = s.c + s.sg * 0.42; s.a1 = s.c - s.sg * 0.42; sfx('charge'); }
      const sw = T > w0 && T < w0 + 0.75 ? [s.a0, s.a1, (T - w0) / 0.75, 1] : a.dbl && T > w0 + 0.9 && T < w0 + 1.65 ? [s.a1, s.a0, (T - w0 - 0.9) / 0.75, 2] : null;
      if (sw) {
        if (s.pass !== sw[3]) { m.rafale = 3; m.rt = 0.15; m.fire = 1.3; sfx('blast'); }
        const ang = sw[0] + (sw[1] - sw[0]) * ease4(sw[2]), prev = s.pass === sw[3] ? s.prev : sw[0], as = Math.atan2(py - m.y, px - m.x), dist = Math.hypot(px - m.x, py - m.y);
        const lo = Math.min(angDiff(prev, as), angDiff(ang, as)), hi = Math.max(angDiff(prev, as), angDiff(ang, as)), tol = 7 / dist;
        if (lo - tol <= 0 && hi + tol >= 0) damagePlayer(t4Src('Coupe')); // le faisceau est passé sur le vaisseau depuis l'image précédente
        s.prev = ang; s.a = ang; s.pass = sw[3];
      } else s.a = null;
      if (T > w0 + (a.dbl ? 2.1 : 1.35)) a.done = true;
      return T < w0;
    }
    // Dégazage : une salve de bulles réparties sur l'écran, la première sur le vaisseau (doublée : une seconde salve)
    for (const [t0, n] of a.dbl ? [[0, 5], [1.7, 4]] : [[0, 5]]) if (T >= t0 && !s['s' + t0]) {
      s['s' + t0] = 1; const pts = [[px, py]];
      for (let k = 0; pts.length < n && k < 300; k++) { const x = rand(40, W - 40), y = rand(260, H - 70); if (pts.every(([u, v]) => Math.hypot(u - x, v - y) > 120)) pts.push([x, y]); }
      pts.forEach(([x, y], i) => e.bubs.push({ x, y, t0: e.clock + i * 0.15, sx: m.x, sy: m.y, fl: 0.7, sw: 0.75 * w }));
      sfx('whoosh');
    }
    if (T > (a.dbl ? 1.7 : 0) + 0.45 + 0.7 + 0.75 * w + 1.2) a.done = true;
    return true; // la torchère tire pendant tout le Dégazage
  }
  // Pompage (Éruption en rage) : aspiration du vaisseau et de la glace, salves visées (3 tirs, 5 en rage), puis en rage
  // un anneau d'éclats à trois couloirs.
  function pump4(e, p, dt, w) {
    p.T += dt;
    const T = p.T, s = p.s, er = p.er, cx = e.x, cy = e.y, p0 = p.p0 = er ? 0.3 : 0.8, p1 = p.p1 = er ? 2.6 : 3.8;
    p.k = ease4((T - (er ? 0 : 0.3)) / 0.7) * (1 - ease4((T - p1) / 0.3));
    p.on = T > p0 && T < p1;
    if (p.on) {
      const dx = cx - player.x, dy = cy - player.y, d = Math.hypot(dx, dy) || 1, f = T4_PULL * (er ? 1.15 : 1) * (0.7 + 0.3 * clamp(260 / d, 0, 1.6));
      t4Move(dx / d * f * dt, dy / d * f * dt);
      if ((p.vt = (p.vt || 0) - dt) <= 0) { const k = clamp((480 - d) / 400, 0, 1) * Math.min(1, p.k * 1.2); p.vt = 0.42 - 0.3 * k; vibrate(Math.round(22 + 38 * k)); } // plus serré près du puits
    }
    if (Math.hypot(player.x - cx, player.y - cy) < 74) { damagePlayer(t4Src('Aspiration')); t4Move(0, 30); }
    edgeIce4(p, dt, w);
    if (er && T >= 0.5 && !s.caram) { s.caram = 1; startThreat('collision'); } // deuxième phase : deux blocs se percutent sur le vaisseau, débris en cercle
    for (const tf of er ? [0.8, 1.4, 2.0] : [1.2, 2.0, 2.8, 3.6]) if (T >= tf && !s['f' + tf]) {
      s['f' + tf] = 1; const a = Math.atan2(player.y - cy, player.x - cx);
      for (const o of er ? [-0.3, -0.15, 0, 0.15, 0.3] : [-0.15, 0, 0.15]) t4Shot(cx + Math.cos(a + o) * 18, cy + Math.sin(a + o) * 18, a + o, 260, 4, er ? 'rouge4' : 'cyan4', t4Src(er ? 'Éruption' : 'Pompage'));
      sfx('zap');
    }
    if (er) {
      if (T > 2.6 && !s.lanes) { const a = Math.atan2(player.y - cy, player.x - cx) + (Math.random() < 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.25); s.lanes = [a, a + 2.1, a - 2.1]; sfx('charge'); }
      if (T > 2.6 + 0.5 * w && !s.burst) {
        s.burst = 1; shake = Math.max(shake, 6); sfx('blast');
        for (const c of enemies) if (c.type === 'glacon' && !c.dead && c.float) { const a = Math.atan2(c.y - cy, c.x - cx); c.float = false; c.vx = Math.cos(a) * 230; c.vy = Math.sin(a) * 230; } // la glace restante est projetée
        for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2; if (s.lanes.some((l) => Math.abs(angDiff(a, l)) < 0.12)) continue; t4Shot(cx + Math.cos(a) * 32, cy + Math.sin(a) * 32, a, 240 + (i % 2) * 14, 4, 'eru4', t4Src('Éruption')); }
      }
    }
    if (T > (er ? 5.6 : 5.2)) p.done = true;
  }

  // Glace des bords : pendant l'aspiration, un point d'entrée annoncé par bord (gauche, droite, bas ; deux par bord en
  // deuxième phase), à hauteur du vaisseau pour le premier ; puis une file de glaçons y entre, que le puits aspire.
  const T4_EDGE = { n: 3, every: 0.22, v: 170 };
  function edgeIce4(p, dt, w) {
    const s = p.s, er = p.er;
    if (!s.edges) {
      s.edges = [];
      for (const side of ['L', 'R', 'B']) {
        const lo = side === 'B' ? 30 : TORCH_Y + 50, hi = side === 'B' ? W - 30 : H - 60, own = side === 'B' ? player.x : player.y;
        const a = clamp(own + rand(-35, 35), lo, hi);
        s.edges.push({ side, pos: a, t0: er ? 0 : 0.4, tw: (er ? 0.6 : 0.8) * w, out: 0, nt: 0 });
        if (er) { // le second, loin du premier sur le même bord
          let b = null; for (let i = 0; i < 20 && b == null; i++) { const c = rand(lo, hi); if (Math.abs(c - a) > (hi - lo) * 0.35) b = c; }
          s.edges.push({ side, pos: b ?? (a > (lo + hi) / 2 ? lo : hi), t0: 0.15, tw: 0.6 * w, out: 0, nt: 0 });
        }
      }
      sfx('charge');
    }
    for (const g of s.edges) {
      if (p.T < g.t0 + g.tw || g.out >= T4_EDGE.n || (g.nt -= dt) > 0) continue;
      g.nt = T4_EDGE.every; g.out++;
      const v = T4_EDGE.v, j = rand(-6, 6);
      const [x, y, vx, vy] = g.side === 'L' ? [-12, g.pos + j, v, 0] : g.side === 'R' ? [W + 12, g.pos + j, -v, 0] : [g.pos + j, H + 12, 0, -v];
      const c = spawnIce(g.out === 1 ? 'mid' : 'small', x, y, vx, vy); c.float = true; c.pulled = 0.3;
      if (g.out === 1) sfx('whoosh');
    }
  }
  function edgeWarn4(g, T, blink) { // bord annoncé : bande clignotante et chevrons qui avancent vers l'intérieur
    const p = g.pos / 2, col = blink ? '#ffffff' : '#9fd8ff';
    const [ex, ey, ux, uy] = g.side === 'L' ? [0, p, 1, 0] : g.side === 'R' ? [PW - 1, p, -1, 0] : [p, PH - 1, 0, -1], nx = -uy, ny = ux;
    fx.fillStyle = col;
    for (let i = -12; i <= 12; i++) for (let d = 0; d < 2; d++) fx.fillRect(Math.round(ex + nx * i + ux * d), Math.round(ey + ny * i + uy * d), 1, 1);
    for (let k = 0; k < 3; k++) {
      const d = 5 + k * 6 + ((T * 14) % 6);
      fx.fillStyle = k === 2 - Math.floor(T * 6) % 3 ? '#ffffff' : '#9fd8ff';
      for (let j = -3; j <= 3; j++) fx.fillRect(Math.round(ex + ux * (d - Math.abs(j)) + nx * j), Math.round(ey + uy * (d - Math.abs(j)) + ny * j), 1, 1);
    }
  }

  // Bloc lancé : suit sa ligne brisée à vitesse constante (le robot du banc d'essai lit vx/vy).
  function moveBloc(b, dt) {
    let step = b.sp * (1 + 0.01 * wave) * dt;
    while (step > 0 && b.path.length) {
      const [tx, ty] = b.path[0], dx = tx - b.x, dy = ty - b.y, d = Math.hypot(dx, dy);
      if (d > 0.01) { b.vx = dx / d * b.sp; b.vy = dy / d * b.sp; }
      if (d <= step) {
        b.x = tx; b.y = ty; step -= d; b.path.shift();
        if (b.split) { // Débâcle : il se fend en trois au rebond
          b.sz = 'mid'; b.r = 11;
          for (const [, [ex, ey]] of b.split) enemyBullets.push({ kind: 'bloc', solid: true, sz: 'mid', x: tx, y: ty, vx: 0, vy: 0, r: 11, sp: b.sp, path: [[ex, ey]], source: b.source });
          explode(tx, ty, '#ffb43a', 8, 110); explode(tx, ty, '#d8f2ff', 8, 110);
          b.split = null;
        } else { explode(tx, ty, '#d8f2ff', 5, 80); }
        if (b.path.length === 2 || b.path.length === 1) shake = Math.max(shake, 3);
      } else { b.x += dx / d * step; b.y += dy / d * step; step = 0; }
    }
    if (step > 0) { const s = Math.hypot(b.vx, b.vy) || 1; b.x += b.vx / s * step; b.y += b.vy / s * step; }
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
    if (e.pattern === 'eclipse' || e.pattern === 'alveoles') { // déblocage des modèles
      const b = (save.bwins = save.bwins || {})[e.pattern] = save.bwins[e.pattern] || {};
      b[player.model] = (b[player.model] || 0) + 1;
      const now = checkUnlocks();
      writeSave();
      if (now.length) { showToast(`Nouveau modèle débloqué : ${now.map((m) => m.name).join(', ')} !`); sfx('levelUp'); }
    }
    defeatBanner = { name: e.name, fem: e.fem, color: e.def.color, t: DEFEAT_BANNER };
    hazards = []; bossFx = [];
    for (const x of enemies) if ((x.type === 'escort' || x.type === 'pince' || x.type === 'remora' || x.type === 'sonde' || x.type === 'module4') && !x.dead) killEnemy(x);
    for (const x of enemies) if (x.float) x.float = false; // la glace en suspension retombe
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
    // (le bandeau « vaincu(e) » remplace l'ancien toast « détruit(e) ! »)
    setTrack('main', e.pattern === 'torchere' && wave === BETA_LAST_WAVE ? 5 : worldOf(wave)); // la Torchère tombée : la musique du monde 5 (le passage)
  }

  // ---------------------------------------------------------------------------
  // Surcharge (niveau 3 « Geek galactique ») : au bout de sa vie, un boss ou mini-boss se régénère
  // (jusqu'à OVER_HP de sa vie), change de couleur et ajoute une attaque à sa signature :
  // Méduse : deux petites méduses qui suivent le vaisseau et explosent au bout de 3 s.
  // Cuirassé : deux pinces devant lui, qui lancent des arcs électriques ; invulnérable tant qu'elles vivent.
  // Tisseuse : un cocon sort de sa bouche et grossit le long du fil, puis éclot (un ennemi des mondes 1 et 2).
  // Éclipse : 4 supernovae ; leurs éclats partent en cercle, ralentissent, reviennent et explosent au centre.
  // Squale : deux rémoras chargent avec lui, chacun dans son couloir annoncé.
  // Reine : deux alvéoles allumées portent un œuf, qui éclate en dards quand l'alvéole tire.
  // Pendant la régénération (OVER_REGEN s), le boss ne prend ni ne fait de dégâts.
  // ---------------------------------------------------------------------------
  const OVER_HP = 0.5, OVER_REGEN = 1.6;
  const OVERCHARGE = { // hue : rotation de teinte du dessin ; color : barre de vie, zones, explosion, renforts
    laser:    { hue: 170, color: '#4dffd8' },
    barrage:  { hue: 185, color: '#5d9dff' },
    toile:    { hue: 190, color: '#ff5dd3' },
    eclipse:  { hue: 125, color: '#ffa04d' },
    charge:   { hue: 150, color: '#ff4f4f' },
    alveoles: { hue: 120, color: '#a6ff3d' },
    broyeuse: { hue: 180, color: '#4dd8ff' },
    torchere: { hue: 210, color: '#7b8cff' },
    legacy:   { hue: 160, color: '#4dffd8' },
  };
  const overOf = (e) => OVERCHARGE[e.pattern] || OVERCHARGE.legacy;
  const raging = (e) => !!e.over || !!e.echo || (e.pattern === 'torchere' ? e.form === 2 : e.hp < e.maxHp / 2); // Torchère : sa deuxième forme
  let bossFx = []; // petites méduses, cocons, supernovae

  function startSurcharge(e) {
    const o = overOf(e);
    e.over = true; e.regen = OVER_REGEN; e.hp = 1;
    e.burn = 0; e.burnDps = 0; e.fis = 0; e.frost = 0; e.burst = 0;
    e.def = { ...e.def, color: o.color };
    hazards = hazards.filter((h) => h.owner !== e);
    bossFx = [];
    for (const b of enemyBullets) if (!b.dead) { b.dead = true; explode(b.x, b.y, o.color, 3, 60); }
    // Une attaque interrompue ne doit pas repartir sans son annonce.
    if (e.pattern === 'laser') { e.phase = 'patrol'; e.glow = 0; }
    if (e.pattern === 'charge' && e.phase !== 'patrol') { e.phase = 'return'; e.path = null; e.glow = 0; }
    if (e.pattern === 'alveoles') e.queue = [];
    if (e.pattern === 'broyeuse') { // elle se relève avec ses sondes si on les avait détruites
      e.phase = 'patrol'; e.grab = null; e.paths = null; e.glow = 0; e.boulet = null;
      if (!enemies.some((x) => x.type === 'sonde' && x.owner === e && !x.dead)) e.sondesOut = false;
    }
    if (e.pattern === 'torchere') { e.pump = null; e.atk = null; e.bubs = []; e.pumpCd = 1.2; } // ses modules reviennent après la régénération
    if (bossFight) bossFight.surcharge = Math.round(runTime - bossFight.start);
    sfx('siren');
    vibrate([80, 40, 80, 40, 160]);
    shake = 12; freeze = 0.1;
    rings.push({ x: e.x, y: e.y, r: 10, max: 120, life: 0.4, color: o.color });
    showToast(`${e.name} entre en surcharge !`);
  }

  // Régénération : la barre remonte, des étincelles convergent vers le boss. Vrai à la fin.
  function updateRegen(e, dt) {
    e.regen -= dt;
    const k = 1 - Math.max(0, e.regen) / OVER_REGEN;
    e.hp = Math.max(1, e.maxHp * OVER_HP * k);
    if (Math.random() < 0.8) {
      const a = rand(0, Math.PI * 2), d = rand(50, 90);
      particles.push({ x: e.x + Math.cos(a) * d, y: e.y + Math.sin(a) * d, vx: -Math.cos(a) * d * 2.5, vy: -Math.sin(a) * d * 2.5, life: 0.35, max: 0.35, color: Math.random() < 0.5 ? '#ffffff' : e.def.color, size: 2 });
    }
    if (e.regen > 0) return false;
    e.regen = 0;
    e.hp = e.maxHp * OVER_HP;
    e.overCd = 1.5; e.pinceCd = 0;
    rings.push({ x: e.x, y: e.y, r: e.r, max: e.r + 60, life: 0.3, color: '#ffffff' });
    return true;
  }

  // Attaques de surcharge qui tournent à côté de la signature (les autres y sont greffées).
  function updateSurcharge(e, dt) {
    if (e.pattern === 'laser') overMeduse(e, dt);
    else if (e.pattern === 'barrage') overCuirasse(e, dt);
    else if (e.pattern === 'eclipse') overEclipse(e, dt);
  }

  // Explosion qui blesse le vaisseau s'il est dans le rayon.
  function blastShip(x, y, radius, color, source) {
    rings.push({ x, y, r: 6, max: radius, life: 0.35, color });
    explode(x, y, color, 16, 200);
    explode(x, y, '#ffffff', 6, 120);
    sfx('blast');
    shake = Math.max(shake, 5);
    if (Math.hypot(player.x - x, player.y - y) < radius + player.r * 0.4) damagePlayer(source);
  }

  // Méduse : deux petites méduses lancées de part et d'autre du vaisseau (MEDUSON_DROP s), puis elles le suivent
  // lentement, clignotent de plus en plus vite et explosent au bout de MEDUSON_LIFE s.
  const MEDUSON_LIFE = 3, MEDUSON_DROP = 1.2, MEDUSON_R = 44, MEDUSON_SPEED = 34;
  function overMeduse(e, dt) {
    if ((e.overCd -= dt) > 0) return;
    e.overCd = sigCd(6.5);
    for (const sd of [-1, 1]) {
      const x0 = e.x + sd * 16, y0 = e.y + 18;
      bossFx.push({ kind: 'meduson', x: x0, y: y0, x0, y0, tx: clamp(player.x + sd * 60, 20, W - 20), ty: clamp(player.y - 50, y0 + 40, H - 40), vx: 0, vy: 0, t: 0, color: e.def.color });
    }
    sfx('charge');
  }

  // Cuirassé : deux pinces devant lui ; elles reviennent 12 s après la dernière détruite.
  const PINCE_HP = 90;
  const pincesOf = (e) => enemies.filter((x) => x.type === 'pince' && !x.dead && x.owner === e);
  function overCuirasse(e, dt) {
    if (pincesOf(e).length) return;
    if ((e.pinceCd -= dt) > 0) return;
    e.pinceCd = 12;
    for (const side of [-1, 1]) {
      const p = spawnEnemy('pince', e.x + side * 20, e.y + 10);
      p.owner = e; p.side = side;
      p.hp = p.maxHp = Math.round(PINCE_HP * runDiff.hp);
      p.def = { ...p.def, color: e.def.color };
      p.zapCd = side < 0 ? 1.4 : 3.2;
    }
    sfx('charge');
  }
  function updatePince(e, dt) {
    const o = e.owner;
    const busy = hazards.some((h) => h.owner === e); // immobile tant que son arc est annoncé ou tire
    if (o && !o.dead && !busy) {
      e.x = approach(e.x, clamp(o.x + e.side * 36, e.r + 4, W - e.r - 4), 240 * dt);
      e.y = approach(e.y, o.y + 54, 200 * dt);
    }
    if (state !== 'playing' || busy) return;
    if ((e.zapCd -= dt) > 0) return;
    e.zapCd = sigCd(3.6);
    addHazard({ kind: 'ray', x0: e.x, y0: e.y + 6, a: Math.atan2(player.y - e.y - 6, player.x - e.x), w: 18, warn: sigWarn(1.0), style: 'zap', owner: e, color: e.def.color, source: 'Arc électrique' });
  }

  // Éclipse : 4 supernovae à la fois, loin du vaisseau et entre elles.
  const NOVA_N = 10, NOVA_SP = 120, NOVA_DEC = 120, NOVA_BLINK = 1.3, NOVA_CORE = 28;
  const NOVA_R = NOVA_SP * NOVA_SP / (2 * NOVA_DEC); // distance où les éclats s'arrêtent
  function overEclipse(e, dt) {
    if ((e.overCd -= dt) > 0 || bossFx.some((f) => f.kind === 'nova')) return;
    e.overCd = sigCd(6.5);
    const pts = [];
    for (let tries = 0; pts.length < 4 && tries < 500; tries++) {
      const p = { x: rand(46, W - 46), y: rand(H * 0.28, H - 70) };
      if (tries < 350 && Math.hypot(p.x - player.x, p.y - player.y) < 110) continue;
      if (pts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 95)) continue;
      pts.push(p);
    }
    for (const p of pts) bossFx.push({ kind: 'nova', x: p.x, y: p.y, t: 0, phase: 'blink', color: e.def.color });
    sfx('charge');
  }
  // Éclat de supernova : part, freine jusqu'à l'arrêt, puis revient en accélérant vers le centre.
  function moveNovaBullet(b, k) {
    const f = b.nova, T = NOVA_SP / NOVA_DEC;
    b.nt += k;
    let r, v;
    if (b.nt < T) { r = NOVA_SP * b.nt - NOVA_DEC * b.nt * b.nt / 2; v = NOVA_SP - NOVA_DEC * b.nt; }
    else { const u = b.nt - T; r = NOVA_R - NOVA_DEC * u * u / 2; v = -NOVA_DEC * u; }
    if (b.nt > T && r <= 0) { r = 0; b.dead = true; f.meet = true; }
    b.x = f.x + Math.cos(b.a) * r; b.y = f.y + Math.sin(b.a) * r;
    b.vx = Math.cos(b.a) * v; b.vy = Math.sin(b.a) * v;
  }

  // Tisseuse : cocon posé sur le fil (le premier s'il y en a deux), à la seconde moitié de l'attaque.
  const EGG_POOL = ['drone', 'chaser', 'gunner', 'grappe', 'mineur'];
  function layEgg(e, h, total) {
    bossFx.push({ kind: 'egg', owner: e, hz: h, t: 0, start: total / 2, total, x: e.x, y: e.y, r: 0, color: e.def.color });
  }
  function hatchEgg(f) {
    explode(f.x, f.y, f.color, 14, 160);
    explode(f.x, f.y, '#ffffff', 6, 100);
    rings.push({ x: f.x, y: f.y, r: 4, max: 30, life: 0.3, color: f.color });
    sfx('blast');
    const type = EGG_POOL[Math.floor(Math.random() * EGG_POOL.length)];
    const x = clamp(f.x, 24, W - 24), y = clamp(f.y, 40, H * 0.5);
    const m = spawnEnemy(type, x, y);
    if (type === 'mineur') { // repart vers le bord le plus loin et lâche ses mines devant lui
      const dir = x < W / 2 ? 1 : -1;
      m.vx = dir * m.speed; m.drops = 0;
      m.dropXs = [0.18, 0.39, 0.61, 0.82].map((q) => q * W).filter((q) => (dir > 0 ? q > x : q < x));
      if (dir < 0) m.dropXs.reverse();
    }
  }

  // Squale : deux rémoras partent des coins du haut quand il charge, chacun dans son couloir annoncé.
  function spawnRemoras(e) {
    for (const sd of [-1, 1]) {
      const x = sd < 0 ? 26 : W - 26, y = 16;
      const r = spawnEnemy('remora', x, y);
      r.owner = e;
      r.hp = r.maxHp = Math.round(40 * runDiff.hp);
      r.def = { ...r.def, color: e.def.color };
      r.heading = Math.atan2(player.y - y, player.x - x);
      r.phase = 'aim'; r.phaseT = sigWarn(0.9);
      addHazard({ kind: 'ray', x0: x, y0: y, a: r.heading, w: r.r * 2 + 8, warn: r.phaseT, fireDur: 0.01, noHit: true, owner: r, color: e.def.color, source: 'Rémora' });
    }
  }
  function updateRemora(e, dt) {
    if (state !== 'playing') return;
    if (e.phase === 'aim') { if ((e.phaseT -= dt) <= 0) { e.phase = 'dash'; sfx('bossShot'); } return; }
    const sp = 600 * runDiff.shot;
    e.x += Math.cos(e.heading) * sp * dt; e.y += Math.sin(e.heading) * sp * dt;
    if (Math.random() < 0.7) particles.push({ x: e.x, y: e.y, vx: -Math.cos(e.heading) * 90, vy: -Math.sin(e.heading) * 90, life: 0.25, max: 0.25, color: Math.random() < 0.5 ? '#ffffff' : e.def.color, size: 2 });
    if (e.x < -30 || e.x > W + 30 || e.y < -40) e.dead = true; // reparti, sans récompense
  }

  // Reine : les 2 alvéoles allumées les plus loin du vaisseau portent un œuf, qui éclate en dards au tir.
  function broodCells(cells) {
    const d = (c) => Math.hypot(c.x + c.w / 2 - player.x, c.y + c.h / 2 - player.y);
    return [...cells].sort((a, b) => d(b) - d(a)).slice(0, 2);
  }
  function hatchBrood(e, h) {
    h.hatched = true;
    for (const c of h.eggs) {
      const cx = c.x + c.w / 2, cy = c.y + c.h / 2, off = rand(0, Math.PI);
      for (let i = 0; i < 8; i++) {
        const a = off + i * Math.PI / 4, sp = 95 * (1 + 0.01 * wave);
        enemyBullets.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 5, source: 'Couvain de la ' + e.name });
      }
      rings.push({ x: cx, y: cy, r: 4, max: 34, life: 0.3, color: e.def.color });
      explode(cx, cy, e.def.color, 10, 140);
    }
  }

  function updateBossFx(dt) {
    for (const f of bossFx) {
      f.t += dt;
      if (f.kind === 'meduson') {
        if (f.t < MEDUSON_DROP) { // lancée : freine en arrivant près du vaisseau
          const u = 1 - (1 - f.t / MEDUSON_DROP) ** 3;
          f.x = f.x0 + (f.tx - f.x0) * u; f.y = f.y0 + (f.ty - f.y0) * u;
          continue;
        }
        const a = Math.atan2(player.y - f.y, player.x - f.x), k = Math.min(1, dt * 1.5);
        f.vx += (Math.cos(a) * MEDUSON_SPEED - f.vx) * k;
        f.vy += (Math.sin(a) * MEDUSON_SPEED - f.vy) * k;
        f.x += f.vx * dt; f.y += f.vy * dt;
        if (f.t >= MEDUSON_LIFE) { f.done = true; blastShip(f.x, f.y, MEDUSON_R, f.color, 'Petite méduse'); }
      } else if (f.kind === 'nova') {
        if (f.phase === 'blink') {
          if (f.t < NOVA_BLINK) continue;
          f.phase = 'out';
          const off = rand(0, Math.PI * 2);
          for (let i = 0; i < NOVA_N; i++) enemyBullets.push({ x: f.x, y: f.y, vx: 0, vy: 0, r: 4, nova: f, a: off + i * Math.PI * 2 / NOVA_N, nt: 0, source: 'Supernova' });
          rings.push({ x: f.x, y: f.y, r: 4, max: 26, life: 0.25, color: '#ffffff' });
          sfx('blast');
        } else if (f.meet) { // les éclats se retrouvent au centre : explosion
          f.done = true;
          for (const b of enemyBullets) if (b.nova === f) b.dead = true;
          blastShip(f.x, f.y, NOVA_CORE, f.color, 'Supernova');
        } else if (!enemyBullets.some((b) => b.nova === f && !b.dead)) f.done = true; // tous ses éclats arrêtés
      } else if (f.kind === 'ponte') { // œuf de la Reine : vole de la tarière à sa place, puis éclôt
        if (f.owner.dead) { f.done = true; continue; }
        if (f.t < f.delay) { f.x = f.owner.x; f.y = f.owner.y + 52; f.x0 = f.x; f.y0 = f.y; continue; }
        const u = Math.min(1, (f.t - f.delay) / f.dur);
        f.x = f.x0 + (f.tx - f.x0) * u; f.y = f.y0 + (f.ty - f.y0) * u - Math.sin(u * Math.PI) * 14;
        if (u >= 1) {
          f.done = true;
          const d = spawnEnemy('drone', f.tx, f.ty);
          d.amp = 0; d.baseX = d.x;
          explode(f.tx, f.ty, '#ffe9b0', 8, 110);
        }
      } else if (f.kind === 'egg') {
        const o = f.owner, h = f.hz;
        if (o.dead) { f.done = true; continue; }
        if (f.t < f.start) continue;
        const c = Math.cos(h.a), sn = Math.sin(h.a);
        const k0 = (o.x - h.x0) * c + (o.y - h.y0) * sn; // point du fil le plus proche de la Tisseuse
        const qx = h.x0 + c * k0, qy = h.y0 + sn * k0;
        const dir = sn >= 0 ? 1 : -1; // le cocon glisse vers le bas du fil, sans dépasser le milieu de l'écran
        const slide = clamp((H * 0.48 - qy) / Math.max(0.3, Math.abs(sn)), 0, 120);
        const p = Math.min(1, (f.t - f.start) / (f.total - f.start));
        const mx = o.x, my = o.y + 22;
        if (p < 0.3) { const u = p / 0.3; f.x = mx + (qx - mx) * u; f.y = my + (qy - my) * u; }
        else { const u = (p - 0.3) / 0.7; f.x = qx + c * dir * slide * u; f.y = qy + sn * dir * slide * u; }
        f.r = 4 + 10 * p;
        if (p >= 1) { f.done = true; hatchEgg(f); }
      }
      if (state !== 'playing') return;
    }
    bossFx = bossFx.filter((f) => !f.done);
  }

  // Multiplicateur de dégâts subis : Fissure (Laser) et Hiver profond (ennemis gelés).
  const takenMult = (e) => (1 + 0.04 * e.fis) * (e.frozen > 0 && has('hiver') ? 1.5 : 1) * (superFx.zero > 0 ? 3.5 : 1);

  // Tous les dégâts aux ennemis passent par ici (les effets d'état sont posés par l'appelant).
  function damageEnemy(e, dmg) {
    if (e.dead || e.hidden || e.regen > 0) return;
    if (e.guarded) { // protégé par un Gardien : le coup rebondit
      e.guardHit = 0.15;
      if (Math.random() < 0.5) explode(e.x + rand(-6, 6), e.y + e.r * 0.6, '#8a96ff', 2, 80);
      return;
    }
    if (e.type === 'gardien') e.alertT = e.t;
    if (e.type === 'bulle') bulleHit(e);
    e.hp -= dmg * takenMult(e);
    e.flash = 0.08;
    if (e.hp > 0) sfx('hit');
    if (e.hp <= 0) killEnemy(e);
  }

  // ----- Effets d'état des familles -----
  // Brûlure (Plasma) : dégâts sur 2 s ; la plus forte brûlure en cours l'emporte.
  function applyBurn(e, dps) {
    if (e.dead || e.guarded) return;
    e.burnDps = e.burn > 0 ? Math.max(e.burnDps, dps) : dps;
    e.burn = 2;
  }
  // Givre (Glace) : −15 % de vitesse par cumul (tirs compris), jusqu'à 4 ; à 4, gel (jamais pour les boss).
  function applyFrost(e, n, freezeT) {
    if (e.dead || e.guarded || e.frozen > 0) return;
    e.frost = Math.min(4, e.frost + n);
    e.frostT = 2.5;
    if (e.frost >= 4 && !e.boss) {
      e.frozen = freezeT;
      e.frost = 0;
      rings.push({ x: e.x, y: e.y, r: e.r * 0.6, max: e.r + 8, life: 0.25, color: '#bff6ff' });
      superAdd('glace', 1); // Zéro absolu : chaque gel charge la jauge
    }
  }
  // Fissure (Laser) : +4 % de dégâts subis par cumul, jusqu'à 10 (20 avec Focalisation) ; s'efface après 3 s.
  function applyFissure(e, n) {
    if (e.dead || e.guarded) return;
    e.fis = Math.min(fisCap(), e.fis + n);
    e.fisT = 3;
    superAdd('laser', n); // Rayon de la mort : chaque cumul de Fissure charge la jauge
  }
  const fisCap = () => (has('focal') ? 20 : 10);
  // Point de rupture (Foudre + Laser) : l'ennemi à Fissure maximale le plus proche, qui attire les arcs.
  function ruptureTarget(x, y, range, exclude) {
    if (!has('rupture')) return null;
    let best = null, bd = range * range;
    for (const e of enemies) {
      if (e.dead || e.hidden || e.fis < fisCap() || (exclude && exclude.has(e))) continue;
      const d = (e.x - x) ** 2 + (e.y - y) ** 2;
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  // Prisme de glace (Glace + Laser) : un laser qui touche un ennemi gelé se divise en 3 traits.
  function prismSplit(e, dmg) {
    if (!has('prisme') || !(e.frozen > 0) || e.prismCd > 0) return;
    e.prismCd = 0.4;
    const others = enemies.filter((o) => o !== e && !o.dead && !o.hidden && o.y > 0).sort((a, b) => dist2(a, e) - dist2(b, e)).slice(0, 3);
    for (const o of others) {
      lines.push({ x1: e.x, y1: e.y, x2: o.x, y2: o.y, life: 0.16, max: 0.16, color: '#ffb3ec' });
      damageEnemy(o, dmg);
      applyFissure(o, 1);
    }
  }
  // Arc (Foudre) : saute d'ennemi en ennemi ; exclude = ennemis déjà touchés.
  function arcChain(x, y, n, dmg, exclude) {
    const done = new Set(exclude || []);
    const range = 150 * (has('conducteur') ? 1.3 : 1);
    if (has('conducteur')) n += 1;
    let px = x, py = y;
    for (let k = 0; k < n; k++) {
      const t = ruptureTarget(px, py, range * 2, done) || nearestEnemy(px, py, range, done);
      if (!t) break;
      done.add(t);
      zap(px, py, t, dmg);
      px = t.x; py = t.y;
    }
  }
  // Un éclair de (x, y) jusqu'à t, avec les duos de la Foudre.
  let supraBusy = false;
  function zap(x, y, t, dmg) {
    lines.push({ x1: x, y1: y, x2: t.x, y2: t.y, life: 0.14, max: 0.14, color: '#ffe14d', jag: true });
    if (has('rupture') && t.fis >= fisCap()) dmg *= 2;
    superAdd('foudre', 1); // Tempête : chaque éclair charge la jauge
    if (has('supra') && (t.frost > 0 || t.frozen > 0)) {
      dmg *= 1.6;
      // Supraconducteur : rebondit sur tous les ennemis givrés de l'écran (au plus toutes les 0,6 s)
      if (!supraBusy && player.supraCd <= 0) {
        supraBusy = true; player.supraCd = 0.6;
        for (const o of enemies) if (o !== t && !o.dead && !o.hidden && (o.frost > 0 || o.frozen > 0)) zap(t.x, t.y, o, dmg);
        supraBusy = false;
      }
    }
    damageEnemy(t, dmg);
  }

  function killEnemy(e) {
    if (e.dead) return;
    if (e.type === 'ouroNode') { ouroRingDown(e); return; } // anneau de l'Ouroboros : il se reforme une fois (écho)
    if (e.boss && e.floor > 0) { e.hp = e.floor; return; } // Torchère : la moitié de sa vie, le cœur se referme
    e.killed = true; // banc d'essai : tué (et non sorti de l'écran)
    if (e.boss && e.regen > 0) { e.hp = Math.max(e.hp, 1); return; }
    if (e.boss && runDiff.over && !e.over) { startSurcharge(e); return; } // niveau 3 : il se relève une fois
    e.dead = true;
    kills += 1;
    score += e.score ?? e.def.score;
    runCredits += e.credits ?? e.def.credits;
    if (e.boss) bossKilled(e);
    else {
      sfx(e.type === 'gunner' ? 'bigExplode' : 'explode');
      hazards = hazards.filter((h) => h.owner !== e);
      if (e.school && e.school.hz && e.school.phase === 'aim') e.school.hz.flashT = 0.2;
    }
    if (e.type === 'module4') torchModDead(e.owner, e);
    if (e.type === 'gunner') floats.push({ x: e.x, y: e.y, text: '+' + e.def.credits, color: '#ffd166', life: 0.9 });
    explode(e.x, e.y, e.def.color, e.type === 'gunner' ? 26 : 14, e.type === 'gunner' ? 220 : 160);
    shake = Math.max(shake, e.type === 'gunner' ? 5 : 2);
    dropXp(e);
    if (e.type === 'grappe') grappeSplit(e);
    else if (e.type === 'mine') blast(e.x, e.y, 46, 5 * waveHpMult(wave)); // son souffle détruit les Essaims voisins
    else if (e.type === 'asteroid') explode(e.x, e.y, '#c4bde6', e.r, 140);
    else if (e.type === 'glacon') iceSplit(e);
    if (e.burn > 0 && has('combustion')) blast(e.x, e.y, 55, 2 * player.dmgMult, '#ff8c42', 0.8 * player.dmgMult);
    if (e.burn > 0) superAdd('plasma', 1); // Supernova : chaque ennemi tué en brûlant charge la jauge
    // Rideau de vapeur (Plasma + Glace) : un nuage qui arrête les tirs ennemis
    if (has('vapeur') && (e.burn > 0 || e.frozen > 0 || e.frost > 0) && !e.boss) {
      vapors.push({ x: e.x, y: e.y, r: 24, t: 3 });
      if (vapors.length > 14) vapors.shift();
    }
    // Plasma ionisé (Plasma + Foudre) : arc vers les 3 plus proches, qui s'enflamment
    if (has('ionise') && e.burn > 0) {
      const done = new Set([e]);
      for (let k = 0; k < 3; k++) {
        const t = nearestEnemy(e.x, e.y, 170, done);
        if (!t) break;
        done.add(t);
        applyBurn(t, 1.2 * player.dmgMult);
        zap(e.x, e.y, t, 2 * player.dmgMult);
      }
    }
  }

  // Explosion de zone ; burnDps > 0 : enflamme les ennemis touchés (réactions en chaîne possibles).
  function blast(x, y, radius, dmg, color = '#ff8c42', burnDps = 0) {
    rings.push({ x, y, r: 6, max: radius, life: 0.3, color });
    sfx('blast');
    explode(x, y, color, 12, 200);
    for (const e of enemies) {
      if (e.dead) continue;
      if ((e.x - x) ** 2 + (e.y - y) ** 2 < (radius + e.r) ** 2) {
        damageEnemy(e, dmg);
        if (burnDps > 0) applyBurn(e, burnDps);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Expérience : les ennemis lâchent des cristaux qu'il faut aller ramasser
  // ---------------------------------------------------------------------------
  function dropXp(e) {
    let remaining = e.xp ?? e.def.xp; // blocs de glace : seuls les petits donnent un cristal
    if (bench) bench.xpDrop += remaining;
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
    if (bench) bench.xpGot += v;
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
  // Cartes : { kind: 'new' | 'level' | 'swap' | 'talent' | 'duo' | 'super' | 'mod' | 'filler', cat, fam, rar, id }.
  function rarityOdds() {
    const f = 1 + 0.75 * shipLvl('fortune');
    return { E: Math.min(0.25, (0.01 + 0.004 * wave) * f), R: Math.min(0.5, (0.08 + 0.012 * wave) * f) };
  }
  function rollRarity() {
    const o = rarityOdds(), x = Math.random();
    return x < o.E ? 2 : x < o.E + o.R ? 1 : 0;
  }
  const ownedFams = () => new Set(CATS.map((c) => famOf(c.id)).filter(Boolean));
  // Clé d'une carte : sert au journal des parties et à éviter les doublons.
  function cardKey(c) {
    if (c.kind === 'new') return c.cat + '.' + c.fam;
    if (c.kind === 'level') return '+' + c.cat;
    if (c.kind === 'swap') return c.cat + '>' + c.fam;
    return c.id;
  }
  // Ce que le bannissement retire du tirage : une famille ou un module.
  const banKey = (c) => (c.kind === 'new' || c.kind === 'swap' ? c.fam : c.kind === 'mod' ? c.id : null);

  function candidates() {
    const list = [];
    const fams = FAMS.filter((f) => !banished.has(f.id));
    for (const c of CATS) {
      const s = player.slots[c.id];
      if (!s) for (const f of fams) list.push({ w: 3 / fams.length, card: { kind: 'new', cat: c.id, fam: f.id } });
      else if (s.lvl < SLOT_MAX) list.push({ w: 2.5, card: { kind: 'level', cat: c.id } });
    }
    const owned = ownedFams();
    for (const t of TALENTS) if (owned.has(t.fam) && !has(t.id)) list.push({ w: 1.5, card: { kind: 'talent', id: t.id } });
    for (const m of MODULES) if (lvl(m.id) < m.max && !banished.has(m.id)) list.push({ w: 1, card: { kind: 'mod', id: m.id } });
    const taken = new Set(choices.map(cardKey));
    return list.filter((x) => !taken.has(cardKey(x.card)));
  }
  function drawCandidate(pool) {
    const tot = pool.reduce((a, x) => a + x.w, 0);
    let r = Math.random() * tot, k = 0;
    while (k < pool.length - 1 && (r -= pool[k].w) > 0) k++;
    const c = pool.splice(k, 1)[0].card;
    if (c.kind === 'new') c.rar = rollRarity();
    return c;
  }
  // Échange : une catégorie possédée, une autre famille ; on garde rareté et niveau.
  function makeSwap(avoid) {
    const opts = [];
    for (const c of CATS) {
      const s = player.slots[c.id];
      if (!s) continue;
      for (const f of FAMS) if (f.id !== s.fam && !banished.has(f.id)) opts.push({ kind: 'swap', cat: c.id, fam: f.id });
    }
    const pool = avoid ? opts.filter((o) => cardKey(o) !== cardKey(avoid)) : opts;
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  }

  // Cartes proposées à chaque niveau : 2, et 3 avec le bonus du hangar (id « fourth » gardé pour les sauvegardes).
  const CARDS_BASE = 2;

  function rollChoices() {
    const n = CARDS_BASE + metaLvl('fourth');
    choices = [];
    const pool = candidates();
    while (choices.length < n && pool.length) choices.push(drawCandidate(pool));
    for (const f of FILLERS) if (choices.length < n) choices.push({ kind: 'filler', id: f.id });
    // Cartes roses, à partir du monde 3 : super-pouvoir (3 catégories d'une famille), puis au plus un duo.
    if (startPicks > 0 || wave < DUO_WAVE) return;
    const sp = superOffer(), duos = duoOffers();
    if (sp && Math.random() < SUPER_CHANCE) placeSpecial({ kind: 'super', id: sp.id });
    if (duos.length && Math.random() < DUO_CHANCE) placeSpecial({ kind: 'duo', id: duos[Math.floor(Math.random() * duos.length)].id });
  }
  function superOffer() {
    const n = famCount();
    return SUPERS.find((x) => (n[x.fam] || 0) >= 3 && !player.talents[x.id]);
  }
  function duoOffers() {
    if (DUOS.filter((d) => player.talents[d.id]).length >= DUO_MAX) return [];
    const n = famCount();
    return DUOS.filter((d) => d.fams.every((f) => n[f]) && !player.talents[d.id]);
  }
  // Une carte rose prend la place d'une carte ordinaire (de préférence un choix de secours).
  function placeSpecial(card) {
    const idx = choices.map((c, i) => i).filter((i) => choices[i].kind !== 'super' && choices[i].kind !== 'duo');
    if (!idx.length) return;
    const fill = idx.filter((i) => choices[i].kind === 'filler');
    const i = fill.length ? fill[0] : idx[Math.floor(Math.random() * idx.length)];
    choices[i] = card;
  }

  function openLevelUp() {
    choices = [];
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
    choices = [];
    rollChoices();
    levelupDelay = 0.25;
  }

  // Échange : proposé seulement après chaque boss et mini-boss (jamais dans les tirages de niveau).
  // Une seule proposition imposée, que l'on prend ou refuse ; le Courtier peut la retirer au hasard.
  function openExchange() {
    const swap = makeSwap();
    if (!swap) return;
    choices = [swap, { kind: 'keep', id: 'keep' }];
    exchangeMode = true;
    state = 'levelup';
    banishMode = false;
    levelupDelay = 0.5;
    drag = null;
    sfx('levelUp');
  }

  // Courtier (hangar) : retire au hasard la carte d'échange, une fois par partie.
  function brokerSwap(i) {
    const c = choices[i];
    if (!c || c.kind !== 'swap' || brokerLeft <= 0) return;
    const next = makeSwap(c);
    if (!next) { sfx('deny'); return; }
    brokerLeft -= 1;
    choices[i] = next;
    sfx('click');
    levelupDelay = 0.25;
  }

  function banishChoice(i) {
    const c = choices[i];
    const key = c && banKey(c);
    if (!key || banishesLeft <= 0) return;
    banished.add(key);
    banishesLeft -= 1;
    sfx('deny');
    banishMode = false;
    // Toutes les cartes de la famille (ou du module) bannie sont remplacées.
    choices = choices.filter((x) => banKey(x) !== key);
    const pool = candidates();
    const n = CARDS_BASE + metaLvl('fourth');
    while (choices.length < n && pool.length) choices.push(drawCandidate(pool));
    for (const f of FILLERS) if (choices.length < n && !choices.some((x) => x.id === f.id)) choices.push({ kind: 'filler', id: f.id });
    levelupDelay = 0.25;
  }

  function pickChoice(i) {
    const c = choices[i];
    if (!c) return;
    if (exchangeMode) {
      const s = player.slots[choices[0].cat];
      runPicks.push({ level: 'boss', wave, t: Math.round(runTime), offered: [cardKey(choices[0])], picked: c.kind === 'swap' ? cardKey(c) : 'keep',
        from: s.fam + ' ' + RARITIES[s.rar].id + s.lvl });
      if (c.kind === 'swap') { s.fam = c.fam; applyPowers(); }
      sfx(c.kind === 'swap' ? 'pick' : 'click');
      exchangeMode = false;
      choices = [];
      saveResume(); // l'échange est joué : la reprise garde son résultat
      if (pendingLevelUps > 0) openLevelUp(); else state = 'playing';
      return;
    }
    const level = startPicks > 0 ? 0 : player.level - pendingLevelUps + 1; // 0 = arsenal de départ
    const pick = { level, t: Math.round(runTime), offered: choices.map(cardKey), picked: cardKey(c) };
    if (c.kind === 'new') pick.rar = RARITIES[c.rar].id;
    if (c.kind === 'swap' || c.kind === 'level') { const s = player.slots[c.cat]; pick.from = s.fam + ' ' + RARITIES[s.rar].id + s.lvl; }
    runPicks.push(pick);
    if (startPicks > 0) startPicks -= 1;
    sfx('pick');
    const capBefore = player.shieldLvl;
    if (c.kind === 'filler') {
      if (c.id === 'repair') player.hp = Math.min(player.maxHp, player.hp + 1);
      else score += 250;
    } else if (c.kind === 'new') player.slots[c.cat] = { fam: c.fam, rar: c.rar, lvl: 1 };
    else if (c.kind === 'level') player.slots[c.cat].lvl += 1;
    else if (c.kind === 'swap') player.slots[c.cat].fam = c.fam;
    else if (c.kind === 'talent' || c.kind === 'duo' || c.kind === 'super') player.talents[c.id] = true;
    else if (c.kind === 'mod') player.powers[c.id] = lvl(c.id) + 1;
    applyPowers();
    if (c.kind === 'mod' && c.id === 'hull') player.hp = Math.min(player.maxHp, player.hp + hullHp());
    // Chaque nouvelle charge de bouclier est disponible tout de suite.
    if (player.shieldLvl > capBefore) player.shieldCharges += player.shieldLvl - capBefore;
    pendingLevelUps -= 1;
    choices = [];
    if (pendingLevelUps > 0) openLevelUp();
    else state = 'playing';
  }

  function cardRect(i) {
    const n = Math.max(3, choices.length);
    const top = Math.max(150, H * 0.27);
    const bottom = H - 130; // place pour les boutons Relancer / Bannir
    const h = Math.min(116, (bottom - top) / n - 12);
    return { x: 20, y: top + i * (h + 12), w: W - 40, h };
  }
  // Bouton Courtier, dans la carte d'échange.
  function brokerRect(i) {
    const r = cardRect(i);
    return { x: r.x + r.w - 96, y: r.y + r.h - 34, w: 86, h: 26 };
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
    if (worldOf(n) === 2) return buildWave2(n);
    if (worldOf(n) === 3) return buildWave3(n);
    if (worldOf(n) === 4) return buildWave4(n);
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
    return cx;
  }

  // Monde 2 : Essaims violets, Grappes, Mineurs, et Gardiens qui escortent une formation en V.
  // Chaque nouvel ennemi est présenté seul une première fois (vagues 11, 12 et 13).
  function buildWave2(n) {
    const k = n - 10;
    const queue = [];
    const count = 7 + Math.round(n * 3.5);
    const interval = Math.max(0.3, 1.0 - n * 0.05);
    const intro = { 11: 'grappe', 12: 'mineur', 13: 'G' }[n];
    let i = 0;
    while (i < count) {
      const delay = interval * rand(0.6, 1.4);
      let pick;
      if (intro && queue.length === 2) pick = intro;
      else {
        const roll = Math.random();
        const pG = n >= 13 ? 0.06 + 0.008 * k : 0, pM = n >= 12 ? 0.05 + 0.006 * k : 0, pGr = 0.14 + 0.012 * k;
        pick = roll < pG ? 'G' : roll < pG + pM ? 'mineur' : roll < pG + pM + pGr ? 'grappe' : roll < pG + pM + pGr + 0.08 ? 'V' : 'drone';
      }
      if (pick === 'G') { queue.push({ formation: 'G', delay: delay + 1.2 }); i += 7; }
      else if (pick === 'V') { queue.push({ formation: 'V', delay: delay + 0.6 }); i += 5; }
      else if (pick === 'mineur') { queue.push({ type: 'mineur', delay: delay + 0.8 }); i += 5; }
      else if (pick === 'grappe') { queue.push({ type: 'grappe', delay: delay + 0.5 }); i += 4; }
      else { queue.push({ type: 'drone', delay }); i += 1; }
    }
    return queue;
  }

  // Monde 3 : même structure que le monde 2 (nombre d'ennemis, cadence, présentations), décalée de 10 vagues.
  // Ouvrières ambrées, Lamproies, Bancs et Nautiles ; chaque nouvel ennemi présenté seul (vagues 21, 22, 23).
  function buildWave3(n) {
    const m = n - 10, k = n - 20;
    const queue = [];
    const count = 7 + Math.round(m * 3.5);
    const interval = Math.max(0.3, 1.0 - m * 0.05);
    const intro = { 21: 'lamproie', 22: 'banc', 23: 'nautile' }[n];
    let i = 0;
    while (i < count) {
      const delay = interval * rand(0.6, 1.4);
      let pick;
      if (intro && queue.length === 2) pick = intro;
      else {
        const roll = Math.random();
        const pN = n >= 23 ? 0.06 + 0.008 * k : 0, pB = n >= 22 ? 0.05 + 0.006 * k : 0, pL = 0.08 + 0.008 * k;
        pick = roll < pN ? 'nautile' : roll < pN + pB ? 'banc' : roll < pN + pB + pL ? 'lamproie' : roll < pN + pB + pL + 0.08 ? 'V' : 'drone';
      }
      if (pick === 'nautile') { queue.push({ type: 'nautile', delay: delay + 1.0 }); i += 7; }
      else if (pick === 'banc') { queue.push({ type: 'banc', delay: delay + 1.0 }); i += 6; }
      else if (pick === 'lamproie') { queue.push({ type: 'lamproie', delay: delay + 0.6 }); i += 4; }
      else if (pick === 'V') { queue.push({ formation: 'V', delay: delay + 0.6 }); i += 5; }
      else { queue.push({ type: 'drone', delay }); i += 1; }
    }
    return queue;
  }

  // Monde 4 : moins d'ennemis, de plus gros dangers. Pas d'Essaims : des blocs de glace,
  // et les trois ennemis du monde présentés un par un (Berger 31, Bulle 32, Frondeur 33).
  function buildWave4(n) {
    const k = n - 31, queue = [];
    const budget = 30 + k * 3;
    const intro = { 31: 'berger', 32: 'bulle', 33: 'frondeur' }[n];
    let i = 0;
    while (i < budget) {
      let pick;
      if (intro && queue.length === 2) pick = intro;
      else {
        const roll = Math.random();
        const pF = n >= 33 ? 0.13 + 0.012 * k : 0, pBu = n >= 32 ? 0.12 + 0.01 * k : 0, pBe = 0.07 + 0.008 * k;
        pick = roll < pF ? 'frondeur' : roll < pF + pBu ? 'bulle' : roll < pF + pBu + pBe ? 'berger' : 'ice';
      }
      const cost = { ice: 3, bulle: 5, frondeur: 7, berger: 10 }[pick];
      queue.push({ type: pick, delay: (pick === 'ice' ? 1.15 : 2) * rand(0.7, 1.3) + (pick === 'berger' ? 2 : 0) });
      i += cost;
    }
    return queue;
  }

  function startWave(n) {
    wave = n;
    if (n > save.reached) { save.reached = n; writeSave(); }
    spawnTimer = 0.4;
    const w = worldOf(n);
    if (n === OURO_WAVE && !ouroBg && player) { wave = BETA_LAST_WAVE; setTrack('main', 5); startWarp(5); return; } // reprise de partie : on repasse par le passage (c'est lui qui pose le décor)
    if (w !== nebula.world && n !== OURO_WAVE) setWorld(w); // Ouroboros : le décor de la fin du passage (ouroBg)
    if (!isBossWave(n) && n !== OURO_WAVE) setTrack('main', w); // sans effet si la musique du monde joue déjà
    planFlesh(n);
    if (isBossWave(n) || n === OURO_WAVE) {
      // Vague de boss : pas d'ennemis ordinaires, écran d'alerte puis arrivée du boss.
      spawnQueue = [];
      waveBanner = 0;
      bossKind = n === OURO_WAVE ? 'boss' : bossKindOf(n);
      if (n === OURO_WAVE) spawnOuro(); // pas d'écran d'alerte : l'apparition (soubresauts, fumée, morsure) en tient lieu
      else {
        bossCard = bossIntro(bossKind, n);
        bossWarning = BOSS_WARNING;
        sfx('siren');
        vibrate([200, 120, 200, 120, 300]);
        if (bossKind === 'boss') setTrack('boss', w); // les mini-boss gardent la musique du monde
      }
    } else {
      spawnQueue = buildWave(n);
      planThreats(n, spawnQueue);
      waveBanner = (n - 1) % 10 === 0 ? 3.2 : 2.0; // début de monde : nom et ligne à lire
      sfx((n - 1) % 10 === 0 ? 'world' : 'wave');
    }
    saveResume(n); // reprise de partie : on repartira d'ici
  }

  // ---------------------------------------------------------------------------
  // État du jeu
  // ---------------------------------------------------------------------------
  let state = 'profiles'; // profiles | difficulty | title | hub | hangar | atelier | stats | settings | briefing | playing | levelup | paused | gameover
  let player = null;
  let bullets = [], enemyBullets = [], enemies = [], particles = [], gems = [], missiles = [], rings = [], pops = [];
  let fields = [], beams = [], lines = [], stasis = 0;
  const tapStats = { taps: 0, doubles: 0, fired: 0 }; // doubles taps de la partie (voir l'entrée « Double tap »)
  let vapors = [], fireCols = [], superFx = { nova: 0, zero: 0, storm: 0, stormCd: 0, death: 0, deathCd: 0 }; // v2.0 : duos et super-pouvoirs
  let flames = [], sparks = [], frostWaves = []; // v1.7 : particules du Lance-flammes, étincelles, ondes de froid // zones (flaque, givre), rayons orbitaux, éclairs et traits, tirs ennemis figés
  let wave = 1, spawnQueue = [], spawnTimer = 0, waveBanner = 0, nextWaveTimer = 0;
  let score = 0, kills = 0, runTime = 0, shake = 0, gameoverDelay = 0;
  let pendingLevelUps = 0, choices = [], levelupDelay = 0, runPicks = [];
  let runCredits = 0, creditMult = 1, startPicks = 0, runHonor = false;
  let rerollsLeft = 0, rerollsUsed = 0, banishesLeft = 0, banishMode = false, banished = new Set(), brokerLeft = 0, exchangeMode = false;
  let hangarTab = 'ship', hangarModel = null, hangarSeen = null, hangarFlash = null, toast = null;
  let freeze = 0, damageFlash = 0, floats = [];
  let bossWarning = 0, bossKind = null, activeBoss = null, bossFight = null, bossFights = [];
  let warp = null; // passage d'un monde à l'autre en cours
  let lastRun = null;
  let best = pstore.get('best', 0);

  function selectProfile(id) {
    profiles.active = id;
    writeProfiles();
    save = loadSave();
    best = pstore.get('best', 0);
    lastRun = null;
  }

  // r : partie à reprendre (voir « Reprise de partie »), lue par resumeRun ; sans r, nouvelle partie.
  function newRun(r = null) {
    runDiff = (r && DIFFS[r.diff]) || DIFFS[save.diff] || DIFFS[DIFF_DEFAULT]; // niveau lu au décollage (avant applyPowers : vie du vaisseau)
    player = {
      x: W / 2, y: H - 110, r: 11,
      hp: 1, inv: 0,
      fireCd: 0, bulletSpeed: 560,
      level: 1, xp: 0, xpNext: xpFor(1),
      powers: {},                                              // modules
      slots: { canon: null, second: null, shield: null, escort: null }, // { fam, rar, lvl }
      talents: {}, bonusOff: {}, superId: null,                // talents, duos, super-pouvoirs
      superG: 0, superFull: false, supraCd: 0, ruptureT: 0,    // jauge du super-pouvoir
      missileCd: 1, beamCd: 1, prismCd: 1, orbAngle: 0,
      drones: [], trail: [],                                   // Escorte : état de chaque drone, trajectoire (Cristaux)
      diveCd: 1.5, crystalCd: 0.5, relayZapCd: 1,              // Braises, Cristaux, Relais
      shieldCharges: 0, shieldRegen: 0, rodCd: 0.5,            // Couronne solaire, Paratonnerre
      xpMult: 1 + 0.1 * metaLvl('training'),
      model: modelOwned(save.model) ? save.model : 'intercepteur',  // modèle (v2.9)
      rush: 0, rushT: 0, spin: 0, grazes: 0, wings: [],            // Frôleur : Adrénaline, rotation des feux ; Escadrille : ailiers
    };
    player.skin = skinOf(player.model).id; // skin lu au décollage, gardé toute la partie
    if (r) { Object.assign(player, r.player); if (!SKIN_BY_ID[player.skin]) player.skin = skinOf(player.model).id; }
    applyPowers();
    player.hp = r ? clamp(Math.round(r.player.hp) || 1, 1, player.maxHp) : player.maxHp;
    bullets = []; enemyBullets = []; enemies = []; particles = []; gems = []; missiles = []; rings = []; pops = [];
    fields = []; beams = []; lines = []; stasis = 0; clearThreats();
    flames = []; sparks = []; frostWaves = [];
    vapors = []; fireCols = []; superFx = { nova: 0, zero: 0, storm: 0, stormCd: 0, death: 0, deathCd: 0 };
    tapStats.taps = 0; tapStats.doubles = 0; tapStats.fired = 0;
    score = 0; kills = 0; runTime = 0; shake = 0; nextWaveTimer = 0;
    pendingLevelUps = 0; choices = []; runPicks = [];
    runCredits = 0; creditMult = 1 + 0.15 * metaLvl('prospect');
    runHonor = r ? !!r.runHonor : ownedModels().length > 1 && save.honor === player.model; // modèle à l'honneur : crédits en plus
    if (runHonor) creditMult *= 1 + HONOR_BONUS;
    floats = []; freeze = 0; damageFlash = 0;
    bossWarning = 0; bossKind = null; activeBoss = null; bossFight = null; bossFights = []; hazards = []; bossFx = []; ouro = null; ouroBg = null;
    defeatBanner = null; bossCard = null;
    rockTimer = 0; rockWarnings = []; ribs = []; schools = []; warp = null;
    setTrack('main');
    rerollsLeft = metaLvl('reroll'); rerollsUsed = 0;
    banishesLeft = metaLvl('banish'); banishMode = false; banished = new Set();
    brokerLeft = metaLvl('broker'); exchangeMode = false;
    startPicks = metaLvl('arsenal');
    pendingLevelUps = startPicks; // l'arsenal de départ s'ouvre dès la première image
    drag = null;
    exchangeDue = false; resumeProbe = 0;
    if (!r) resumeTries = 0;
    if (r) {
      score = r.score || 0; kills = r.kills || 0; runTime = r.runTime || 0; runCredits = r.runCredits || 0;
      runPicks = r.runPicks || []; bossFights = r.bossFights || [];
      rerollsLeft = r.rerollsLeft ?? rerollsLeft; rerollsUsed = r.rerollsUsed || 0;
      banishesLeft = r.banishesLeft ?? banishesLeft; banished = new Set(r.banished || []);
      brokerLeft = r.brokerLeft ?? brokerLeft;
      startPicks = r.startPicks || 0; pendingLevelUps = r.pendingLevelUps || 0;
      Object.assign(tapStats, r.taps || {});
      exchangeDue = !!r.exchange; // l'échange d'après boss n'avait pas encore été joué
      resumeProbe = runTime + RESUME_PROBE;
    }
    state = 'playing';
    startWave(r ? r.wave : 1);
  }

  // ---------------------------------------------------------------------------
  // Reprise de partie (v4.0.4) : Android peut tuer l'appli quand elle passe en arrière-plan, et la page repart
  // de zéro. La partie est donc écrite (pstore 'resume') au début de chaque vague : pilote, pouvoirs, compteurs
  // de la partie, sans les ennemis. Au relancement, elle reprend au début de cette vague (vague de boss : début
  // du combat), en pause. Les PV sont réécrits à la volée quand l'appli passe en arrière-plan, et jamais à la
  // hausse : quitter l'appli ne rend pas la vie perdue. endRun l'efface (mort, abandon, fin de la bêta).
  // Garde-fou : une reprise qui plante l'appli n'est pas retentée à l'infini (RESUME_TRIES chargements sans
  // RESUME_PROBE s de jeu, puis la partie est oubliée).
  // ---------------------------------------------------------------------------
  const RESUME_KEEP = ['hp', 'level', 'xp', 'xpNext', 'powers', 'slots', 'talents', 'superG', 'superFull', 'model', 'skin', 'shieldCharges', 'grazes'];
  const RESUME_TRIES = 3, RESUME_PROBE = 3;
  let resumeWave = 0, exchangeDue = false, resumeProbe = 0, resumeTries = 0;
  const readResume = () => { const r = pstore.get('resume', null); return r && r.player && r.wave >= 1 ? r : null; };
  const hasResume = () => { // sans relire tout le JSON (bouton REPRENDRE, à chaque image)
    try { const v = profiles.active && localStorage.getItem('nebuleuse.' + profiles.active + '.resume'); return !!v && v !== 'null'; }
    catch (e) { return false; }
  };
  const inRunState = () => ['playing', 'levelup', 'paused'].includes(state) || (state === 'settings' && settingsReturn === 'paused');
  function saveResume(n = resumeWave) {
    if (!player || !profiles.active || state === 'gameover') return;
    resumeWave = n;
    const p = {};
    for (const k of RESUME_KEEP) p[k] = player[k];
    pstore.set('resume', {
      version: VERSION, at: new Date().toISOString(), wave: n, exchange: exchangeMode || exchangeDue, diff: runDiff.n, player: p,
      score, kills, runTime: Math.round(runTime), runCredits, runHonor, runPicks, bossFights,
      pendingLevelUps, startPicks, rerollsLeft, rerollsUsed, banishesLeft, banished: [...banished], brokerLeft,
      taps: { ...tapStats }, tries: resumeTries,
    });
  }
  // Arrière-plan : seuls les PV perdus depuis le début de la vague sont reportés.
  function saveResumeHp() {
    if (!player || !inRunState()) return;
    const r = readResume();
    if (!r) return;
    if (player.hp < r.player.hp) { r.player.hp = player.hp; pstore.set('resume', r); }
  }
  function resumeRun() {
    const r = readResume();
    if (!r) return false;
    if ((r.tries || 0) >= RESUME_TRIES) { pstore.set('resume', null); return false; }
    r.tries = resumeTries = (r.tries || 0) + 1; // remis à zéro par probeResume, une fois la reprise jouée quelques secondes
    pstore.set('resume', r);
    try { newRun(r); }
    catch (e) { console.warn('Reprise impossible', e); pstore.set('resume', null); player = null; state = activeProfile() ? 'title' : 'profiles'; return false; }
    pause();
    showToast(`Partie reprise · vague ${wave}`);
    return true;
  }
  // Quelques secondes de jeu après une reprise : elle tient, le compteur d'essais repart de zéro.
  function probeResume() {
    if (!resumeProbe || runTime < resumeProbe) return;
    resumeProbe = 0; resumeTries = 0;
    const r = readResume();
    if (r && r.tries) { r.tries = 0; pstore.set('resume', r); }
  }

  function endRun(cause) {
    const beta = cause === BETA_CAUSE;
    state = 'gameover';
    pstore.set('resume', null); exchangeDue = false; resumeProbe = 0; // plus de partie à reprendre
    debriefWait = 0;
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
    save.mruns[player.model] = (save.mruns[player.model] || 0) + 1;
    save.nruns += 1;
    save.honor = null; // nouveau modèle à l'honneur (et nouvelle phrase) à la prochaine partie
    writeSave();
    trackDifficulty(cause, beta);
    lastRun = {
      date: new Date().toISOString(), version: VERSION, diff: runDiff.n, model: player.model, honor: runHonor, grazes: player.grazes,
      score, wave, level: player.level, duration: Math.round(runTime), kills, cause,
      build: buildRecord(), picks: runPicks,
      credits: earned, meta: { ...save.meta, ...save.ship[player.model] }, banished: [...banished], rerolls: rerollsUsed,
      bossFights,
      taps: { ...tapStats }, // doubles taps (voulus ou non) et super-pouvoirs libérés
    };
    if (beta) lastRun.beta = true;
    const runs = pstore.get('runs', []);
    runs.push(lastRun);
    pstore.set('runs', runs.slice(-STATS_KEEP)); // journal local des parties (Journal de bord, analyse)
    rockWarnings = [];
    if (beta) { sfx('world'); vibrate([60, 40, 60]); return; }
    explode(player.x, player.y, '#4de8ff', 40, 260);
    shake = 14;
    if (cause !== 'Abandon') { sfx('gameover'); vibrate([120, 60, 250]); debriefWait = 1.5; }
  }

  // ---------------------------------------------------------------------------
  // Le général : il envoie en mission (briefing) et récupère le pilote après la
  // destruction (débriefing). Écran vide façon messagerie, message tapé lettre par lettre.
  // ---------------------------------------------------------------------------
  const GENERAL = 'Général Castagne';
  const GENERAL_LINES = {
    depart: [
      "Garde-à-vous devant le tableau de bord, pilote. Les aliens avancent, et mes ordres ne se discutent pas.",
      "Zéro hésitation, précision chirurgicale. La Terre compte sur toi, et moi je compte tes munitions.",
      "Pas de quartier, pas de pitié, pas de bavures. Exécution immédiate du plan d’interception.",
      "Un tir par alien, c’est le deal. Ne me fais pas payer le surplus de plasma.",
      "Montre-leur que la discipline terrestre, ça pique. En avant, marche… enfin, vole !",
      "Je veux un ciel propre, des aliens en miettes et un rapport sur mon bureau avant la fin de la vague.",
      "L’hésitation est un luxe que notre réserve d’énergie ne peut pas se permettre. Feu !",
      "Tiens ta ligne, pilote. Si tu recules, c’est moi qui te pousse dans le vide.",
      "Règlement numéro un : tu tires. Règlement numéro deux : tu ne te fais pas toucher. Simple, non ?",
      "Fais-moi honneur, ou au moins fais-moi un score décent. Exécution !",
      "Le radar indique une menace imminente. Tu ne reviens pas tant qu'il reste un seul point rouge.",
      "Les simulateurs, c'est fini. C'est le vrai monde là-haut, alors verrouille ta cible et tire.",
      "Je n'ai pas dépensé le budget de la flotte pour que tu fasses de la figuration. À l'attaque !",
      "Les aliens pensent qu'on est vulnérables. Va leur prouver le contraire, immédiatement.",
      "Concentre-toi sur la ligne de front. Pas d'héroïsme inutile, juste de l'efficacité.",
      "Si tu croises un alien qui vend des chaussettes quantiques, ne t’arrête pas, c’est une arnaque.",
      "J’ai mis un post-it sur le bouton rouge : \"Ne pas appuyer sauf si tu as faim\". Bonne chasse !",
      "Les envahisseurs ont oublié d’enlever leurs chaussures dans le vide spatial. Fais-leur un rappel à l’ordre.",
      "N’oublie pas de clignoter avant de doubler une soucoupe volante, la courtoisie avant tout.",
      "Si le vaisseau fait \"pouet-pouet\", c’est normal. C’est l’option anti-stress.",
      "Si un alien te propose un abonnement à la fibre intersidérale, dis-lui qu’on est déjà chez Starlink.",
      "N’oublie pas de saluer la lune en passant, elle est de mauvaise humeur aujourd’hui.",
      "J’ai remplacé le café de la salle de repos par de l’eau de nébuleuse. Reviens vite, j’ai peur.",
      "Si tu vois un canard en combinaison spatiale, c’est le sergent Palmier. Ne lui tire pas dessus.",
      "Allez, file ! Les envahisseurs ont ramené des chips et ils n’ont même pas prévu de sauce.",
      "J'ai oublié où j'ai rangé la clé du cockpit, donc te trompe pas de bouton pour démarrer.",
      "Si la pesanteur te fait des guilis dans le ventre, c'est que le bouclier est mal réglé. Ignorer et avancer.",
      "Rappelle-toi : si l'un d'eux te fait un signe de la main, il ne te salue pas, il prépare un rayon laser.",
      "Ne touche pas aux commandes de la radio, je viens de capter une station de jazz extra-terrestre incroyable.",
      "Si tu gagnes, la cantine offre le dessert. Si tu perds, c'est toi le dessert.",
    ],
    retour: [
      "Oh, super, tu as repeint la carlingue en gruyère spatial… Ça va être pratique pour l’aérodynamisme.",
      "Magnifique atterrissage ! On dirait que le vaisseau a essayé de faire un câlin à un rayon laser.",
      "J’ai demandé une mission de défense, pas un crash-test grandeur nature.",
      "Tu as ramené le vaisseau en kit ? IKEA n’aurait pas fait mieux.",
      "La bonne nouvelle, c’est qu’on a gagné des fenêtres panoramiques. La mauvaise, c’est qu’il n’y a plus de vitres.",
      "Même le pare-chocs a demandé sa mutation après ce que tu lui as fait subir.",
      "J’avais dit \"faire des étincelles\", pas transformer le réacteur en barbecue géant.",
      "Bravo, le bouclier thermique a tenu… environ trois secondes et demie. Un record !",
      "Tu as garé le vaisseau sur un laser ou tu voulais juste vérifier si les airbags marchaient ?",
      "Le tableau de bord clignote tellement qu’on dirait une guirlande de Noël sous acide.",
      "Je pense qu'on va pouvoir réutiliser les restes de ton aile pour faire des poêles à frire.",
      "Tu as réussi à casser une pièce qui n'était même pas censée être exposée aux tirs.",
      "Le mécano vient de voir l'épave, il a posé sa démission sur-le-champ.",
      "On dirait que ton vaisseau a servi de cible d'entraînement pour toute la flotte ennemie.",
      "Le réacteur fait un bruit de bouilloire rouillée. Je savais pas que c'était possible.",
      "C’était une mission de sauvetage ou un concours de cibles vivantes ?",
      "La défaite est totale, pilote. Littéralement.",
      "On avait demandé de l’action, pas une chute libre sponsorisée par les aliens.",
      "Le seul truc qui a décollé aujourd’hui, c’est notre facture de réparation.",
      "Encore un retour en fumée… J’espère que tu as gardé le ticket de caisse du vaisseau.",
      "Je ne suis pas en colère, pilote. Je suis juste… impressionné par tant d’efficacité dans l’échec.",
      "Tu as réussi l’exploit de perdre contre des pixels qui avancent en ligne droite. Chapeau.",
      "Respire un bon coup. On va appeler la dépanneuse intergalactique, elle te connaît déjà par ton prénom.",
      "Allez, sors de l’épave, on a un autre pilote qui n’a pas encore testé la poisse.",
      "Même les aliens ont fait une pause pour regarder ça. Tu as ému la galaxie.",
      "Ne t’excuse pas, les débris font une très jolie décoration sur le tarmac.",
      "Si l’échec était une discipline olympique, tu aurais déjà trois médailles d’or et un sponsor.",
      "Je vais noter \"optimisme excessif\" dans ton dossier. Et \"absence totale de réflexes\".",
      "Allez, prends un verre d’eau, dépoussière ton casque, et retourne te faire vaporiser.",
      "Mon petit-neveu de 4 ans aurait au moins évité le premier tir. Mais bon, chacun son rythme.",
    ],
    // Victoire : félicitations par radio, juste après l'Ouroboros (cinématique de fin, finStep).
    victoire: [
      "Mission accomplie, pilote. Je note \"acceptable\" dans ton dossier. Ne t'y habitue pas.",
      "Ciel dégagé, zéro point rouge sur le radar. Je n'ai rien à redire, et ça m'agace profondément.",
      "Garde-à-vous ! … Bon, repos. Tu l'as mérité. Cinq minutes, pas une de plus.",
      "J'avais préparé un discours pour ta défaite. Je le garde pour la prochaine fois.",
      "Le vaisseau est rentré en un seul morceau. Le mécano pleure de joie, je ne l'avais jamais vu sourire.",
      "Le sergent Palmier a fait une danse de la victoire. Il s'est coincé une palme, mais il est très fier de toi.",
      "Comme promis, la cantine offre le dessert. Par contre c'est de la gelée de nébuleuse, bon courage.",
      "Même la lune t'a souri. Vu son humeur de ce matin, c'est presque un miracle.",
      "Les aliens ont envoyé une carte de condoléances. À eux-mêmes.",
      "Tu as tellement nettoyé le ciel qu'on voit maintenant les étoiles du voisin. Il porte plainte.",
    ],
    // Fin du jeu (piste D, « le saut dans le passé ») : le pilote ressort du trou blanc au hangar, avant la mission.
    // Une réplique par nombre de victoires contre l'Ouroboros (1, 2, 3, 4, puis 5 et plus) : le Général se souvient de plus en plus.
    dejavu: [
      "Où étais-tu passé ? On t'attend pour partir en mission.",
      "Encore toi ? J'ai comme une impression de déjà-vu… On t'attend pour partir en mission.",
      "Toi. Encore. Qu'est-ce que tu vas encore inventer cette fois : tu reviens d'un trou noir ? … Bon, on t'attend pour partir en mission.",
      "Je connais cette tête. Je connais cette conversation. Je connais même la suite : on t'attend pour partir en mission.",
      "Peu importe d'où tu sors. Le café est froid, le ciel est plein d'aliens, et tu pars en mission. Comme d'habitude.",
    ],
    // En réserve aussi : variante possible pour la fin de la bêta (aujourd'hui, c'est le message « crédit Claude » qui reste).
    finBeta: [
      "Bravo, pilote. Au-delà, la carte s'arrête : les cartographes sont encore en pause café.",
      "Tu es allé plus loin que ce que les ingénieurs ont construit de l'univers. Attends ici, on pose les prochaines planètes.",
      "Le reste de la galaxie est encore sous bâche. Interdiction formelle de soulever la bâche.",
    ],
  };
  let brief = null, debriefWait = 0;

  // Pioche sans remise, par pilote : toutes les répliques passent avant qu'une revienne.
  function pickLine(kind) {
    const all = GENERAL_LINES[kind];
    const decks = pstore.get('general', {});
    let deck = (decks[kind] || []).filter((i) => i < all.length);
    if (!deck.length) {
      deck = all.map((_, i) => i);
      for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
      if (deck[deck.length - 1] === decks[kind + 'Last']) [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]];
    }
    const i = deck.pop();
    decks[kind] = deck;
    decks[kind + 'Last'] = i;
    pstore.set('general', decks);
    return all[i];
  }

  const BRIEF_SIZE = 18, BRIEF_LH = 26;
  const FIN_PHRASE = 'Le temps est un serpent. Il finit toujours par se mordre la queue.';
  function openBrief(kind, msg = pickLine(kind)) {
    const lines = wrap(msg, W - 60, BRIEF_SIZE, '500');
    setFont(BRIEF_SIZE, '500');
    const widths = lines.map((l) => ctx.measureText(l).width);
    brief = { kind, msg, lines, widths, t: 0, wait: kind === 'depart' ? 0.7 : kind === 'dejavu' ? 1.8 : 0.9, acc: 0, typed: 0, doneT: -1, white: kind === 'dejavu' ? 1 : 0 };
    drag = null;
    state = 'briefing';
  }
  // Décoller : choix du modèle d'abord, dès que le pilote en possède plusieurs.
  const launch = () => {
    if (readResume() && resumeRun()) return; // une partie interrompue passe avant une nouvelle (DÉCOLLAGE devient REPRENDRE)
    if (checkUnlocks().length) writeSave();
    return ownedModels().length > 1 ? openModels() : openBrief('depart');
  };

  function updateBrief(dt) {
    const b = brief;
    b.t += dt; b.white = Math.max(0, b.white - dt / 1.4); // la fin : on sort du blanc du trou blanc
    if (b.doneT >= 0) { b.doneT += dt; return; }
    if (b.t < b.wait) return; // « … est en train d'écrire »
    b.acc += dt;
    const total = [...b.msg].length;
    while (b.typed < total) {
      const prev = b.msg[b.typed - 1];
      const delay = /[.!?…]/.test(prev) && b.msg[b.typed] === ' ' ? 0.22 : /[,:]/.test(prev) ? 0.1 : 1 / 34;
      if (b.acc < delay) break;
      b.acc -= delay;
      b.typed++;
      if (b.msg[b.typed - 1] !== ' ') sfx('type');
    }
    if (b.typed >= total) b.doneT = 0;
  }

  function briefTap() {
    const b = brief;
    if (!b || b.t < 0.25) return;
    if (b.doneT < 0) { b.typed = [...b.msg].length; b.doneT = 0; return; } // un toucher affiche tout le message
    if (b.doneT < 0.2) return;
    sfx('click');
    brief = null;
    if (b.kind === 'depart') newRun();
    else { state = 'gameover'; gameoverDelay = 0.5; }
  }

  function drawGeneralAvatar(x, y, r) {
    ctx.save();
    ctx.fillStyle = '#ffd166';
    ctx.shadowColor = '#ffd166';
    ctx.shadowBlur = 10 * scale;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#2a1a05';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.27 : r * 0.62;
      ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill();
  }

  function drawBrief() {
    const b = brief;
    ctx.fillStyle = b.kind === 'dejavu' ? '#05060f' : 'rgba(5,6,15,0.93)'; // la fin : on est ailleurs, plus rien du trou noir derrière
    ctx.fillRect(0, 0, W, H);
    const now = performance.now() / 1000;
    // En-tête de conversation
    const hy = Math.max(44, H * 0.08);
    drawGeneralAvatar(36, hy, 18);
    text(GENERAL.toUpperCase(), 64, hy - 8, 16, '#ffd166', 'left', '800');
    const writing = b.doneT < 0;
    ctx.fillStyle = writing ? '#ffd166' : '#5dff8a';
    ctx.beginPath(); ctx.arc(68, hy + 11, 3, 0, Math.PI * 2); ctx.fill();
    text(writing ? 'est en train d\'écrire…' : 'en ligne', 76, hy + 11, 12, 'rgba(255,255,255,0.55)', 'left', '500');
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(16, hy + 32, W - 32, 1);
    if (b.t < 0.15) return;

    // Message centré, tapé lettre par lettre (chaque ligne part de sa position finale : pas de tremblement)
    ctx.save();
    ctx.globalAlpha = Math.min(1, (b.t - 0.15) * 6);
    const cy = H * 0.46;
    if (b.t < b.wait && b.doneT < 0) {
      for (let i = 0; i < 3; i++) {
        const k = Math.max(0, Math.sin(now * 7 - i * 0.9));
        ctx.fillStyle = `rgba(255,209,102,${0.4 + 0.6 * k})`;
        ctx.beginPath(); ctx.arc(W / 2 + (i - 1) * 16, cy - k * 3, 3.5, 0, Math.PI * 2); ctx.fill();
      }
    } else {
      const top = cy - (b.lines.length - 1) * BRIEF_LH / 2;
      let left = b.typed;
      b.lines.forEach((l, i) => {
        if (left <= 0) return;
        const chars = [...l];
        text(chars.slice(0, left).join(''), W / 2 - b.widths[i] / 2, top + i * BRIEF_LH, BRIEF_SIZE, '#ffffff', 'left', '500');
        left -= chars.length + 1;
      });
    }
    ctx.restore();

    // Invitation à continuer, une fois le message tapé
    if (b.doneT >= 0) {
      ctx.globalAlpha = Math.min(1, b.doneT * 3) * (0.55 + 0.45 * Math.sin(now * 4));
      text(b.kind === 'depart' ? 'TOUCHEZ POUR DÉCOLLER' : 'TOUCHEZ POUR CONTINUER', W / 2, H - 70, 16,
        b.kind === 'depart' ? '#4de8ff' : '#ffd166', 'center', '800');
      ctx.globalAlpha = 1;
    }
    if (b.white > 0) { ctx.fillStyle = `rgba(255,255,255,${b.white})`; ctx.fillRect(0, 0, W, H); }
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

  // Écran de départ (v4.0) : un gros DÉCOLLAGE et le HANGAR ; le reste (pilote, niveau, réglages,
  // sauvegarde) en plus discret, en haut et en bas.
  function titleButtons() {
    const y = Math.min(H * 0.6, H - 236);
    return { play: { x: 40, y, w: W - 80, h: 64 }, hangar: { x: 64, y: y + 76, w: W - 128, h: 48 },
      diff: { x: W / 2 - 90, y: H * 0.24 + (best > 0 ? 72 : 52), w: 180, h: 26 },
      exp: { x: 8, y: H - 70, w: 96, h: 44 }, imp: { x: W - 104, y: H - 70, w: 96, h: 44 } };
  }
  const pilotBtn = () => ({ x: W / 2 - 110, y: 16, w: 220, h: 40 });
  function gameoverButtons() {
    return { replay: { x: 40, y: H - 150, w: W - 80, h: 52 }, hangar: { x: 40, y: H - 86, w: W - 80, h: 46 } };
  }

  // Écran de réglages : deux curseurs de volume indépendants + vibrations.
  let settingsReturn = 'title', sliderDrag = null;
  const titleSettingsBtn = () => ({ x: W / 2 - 70, y: H - 68, w: 140, h: 40 });
  const pilot0 = () => !!activeProfile();
  const pauseSettingsBtn = () => ({ x: W / 2 - 80, y: pauseButtons().resume.y - 56, w: 160, h: 40 });
  const GFX_OPTION = false; // réglage « Graphismes » masqué pour l'instant (décision d'Edouard) : la HD reste active
  function settingsLayout() {
    return {
      sliders: [
        { key: 'musicVol', label: 'Musique', color: '#b46bff', x: 40, y: 190, w: W - 80 },
        { key: 'sfxVol', label: 'Effets sonores', color: '#4de8ff', x: 40, y: 290, w: W - 80 },
      ],
      vib: { x: 30, y: 350, w: W - 60, h: 50 },
      gfx: GFX_OPTION ? { x: 30, y: 404, w: W - 60, h: 50 } : null,
      back: { x: 40, y: GFX_OPTION ? Math.max(H - 120, 472) : H - 120, w: W - 80, h: 52 },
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
    if (L.gfx && inRect(p, L.gfx)) {
      const R = L.gfx.x + L.gfx.w - 10; // pastilles : HD à droite, CLASSIQUE à sa gauche ; toucher le libellé bascule
      settings.graphics = p.x >= R - 60 ? 'hd' : p.x >= R - 168 ? 'classique' : settings.graphics === 'hd' ? 'classique' : 'hd';
      writeSettings();
      sfx('click');
    } else if (inRect(p, L.vib)) {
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

  // Double tap (super-pouvoir) : deux appuis brefs (< 0,18 s) presque immobiles, à moins de 0,32 s d'écart.
  // tapStats compte aussi les doubles taps sans super-pouvoir prêt : mesure des déclenchements involontaires.
  const TAP_MS = 180, TAP_GAP = 320, TAP_MOVE = 12;
  let tapDown = null, lastTap = null;
  function tapEnd(ev, p) {
    const t = performance.now(), td = tapDown;
    tapDown = null;
    if (!td || td.id !== ev.pointerId || state !== 'playing') return;
    if (t - td.t > TAP_MS || Math.hypot(p.x - td.x, p.y - td.y) > TAP_MOVE) { lastTap = null; return; }
    tapStats.taps += 1;
    if (lastTap && t - lastTap.t < TAP_GAP && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 60) {
      lastTap = null;
      tapStats.doubles += 1;
      triggerSuper();
    } else lastTap = { t, x: p.x, y: p.y };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    initAudio();
    const p = toLogical(ev);
    if (state === 'settings') { settingsTap(p); return; }
    if (state === 'profiles') { profilesTap(p); return; }
    if (state === 'difficulty') { difficultyTap(p); return; }
    if (state === 'models') { modelsTap(p); return; }
    if (state === 'atelier') { atelierDown(p, ev); return; }
    if (state === 'stats') { statsTap(p); return; }
    if (state === 'hub') { hubDown(p, ev); return; }
    if (state === 'title') {
      const b = titleButtons();
      if (inRect(p, pilotBtn())) { sfx('click'); openProfiles(); return; }
      if (inRect(p, titleSettingsBtn())) { sfx('click'); openSettings('title'); return; }
      if (inRect(p, b.play)) { sfx('click'); launch(); }
      else if (inRect(p, b.hangar)) { sfx('click'); openHangar(); }
      else if (pilot0() && inRect(p, b.diff)) { sfx('click'); openDifficulty('title'); return; }
      else if (inRect(p, b.exp)) { exportSave(); return; }
      else if (inRect(p, b.imp)) { importSave(); return; }
      if (state !== 'playing') return;
    }
    else if (state === 'hangar') { hangarTap(p); return; }
    else if (state === 'briefing') { briefTap(); return; }
    else if (state === 'gameover') {
      if (gameoverDelay > 0 || debriefWait > 0) return;
      if (diffOffer) { offerTap(p); return; }
      const b = gameoverButtons();
      if (inRect(p, b.replay)) { sfx('click'); launch(); }
      else if (inRect(p, b.hangar)) { sfx('click'); openHangar(); }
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
      tapDown = { id: ev.pointerId, t: performance.now(), x: p.x, y: p.y };
      drag = { id: ev.pointerId, sx: p.x, sy: p.y, px: player.x, py: player.y };
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (sliderDrag && state === 'settings') { setSlider(sliderDrag, toLogical(ev).x); return; }
    if (hubDrag && state === 'hub' && ev.pointerId === hubDrag.id) { hubDrag.dx = toLogical(ev).x - hubDrag.sx; return; }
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
    if (hubDrag) { if (state === 'hub') hubUp(ev, toLogical(ev)); else hubDrag = null; }
    if (atelierDrag) { if (state === 'atelier') atelierUp(ev, toLogical(ev)); else atelierDrag = null; }
    tapEnd(ev, toLogical(ev));
    endDrag(ev);
  });
  canvas.addEventListener('pointercancel', (ev) => { hubDrag = null; atelierDrag = null; endDrag(ev); });

  window.addEventListener('keydown', (ev) => {
    initAudio();
    keys.add(ev.key.toLowerCase());
    if (state === 'levelup' && levelupDelay <= 0) {
      const i = Number(ev.key) - 1;
      if (i >= 0 && i < choices.length) (banishMode ? banishChoice : pickChoice)(i);
      if (ev.key === 'r' && metaLvl('reroll') && !exchangeMode) rerollChoices();
      if (ev.key === 'b' && banishesLeft > 0 && !exchangeMode) banishMode = !banishMode;
      if (ev.key === 'c') { const k = choices.findIndex((c) => c.kind === 'swap'); if (k >= 0) brokerSwap(k); }
    }
    if (state === 'models') {
      if (ev.key === 'Escape') state = modelsReturn;
      else if (ev.key === 'Enter' || ev.key === ' ') chooseModel(modelOwned(save.model) ? save.model : 'intercepteur');
      else if (MODELS[Number(ev.key) - 1]) chooseModel(MODELS[Number(ev.key) - 1].id);
      return;
    }
    if (state === 'stats') { if (ev.key === 'Escape') openHangar(); return; }
    if (state === 'atelier') { // atelier peinture : skin ← →, modèle ↑ ↓ (ou Tab), Échap pour revenir au couloir
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') atelierShift(ev.key === 'ArrowLeft' ? -1 : 1);
      else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') atelierModelShift(ev.key === 'ArrowUp' ? -1 : 1);
      else if (ev.key === 'Tab') { ev.preventDefault(); atelierModelShift(ev.shiftKey ? -1 : 1); }
      else if (ev.key === 'Escape') closeAtelier();
      return;
    }
    if (state === 'hub') { // couloir du hangar : porte précédente / suivante, Entrée ouvre la porte, Échap revient au titre
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') hubShift(ev.key === 'ArrowLeft' ? -1 : 1);
      else if (ev.key === 'Enter' || ev.key === ' ') { sfx('click'); openDoor(HUB_DOORS[hubIdx()].id); }
      else if (ev.key === 'Escape') state = 'title';
      return;
    }
    if (state === 'hangar') { // salles du hangar : modèle précédent / suivant (atelier mécanique), Échap revient au couloir
      if (hangarTab === 'ship' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) { sfx('click'); hangarShift(ev.key === 'ArrowLeft' ? -1 : 1); }
      else if (ev.key === 'Escape') closeRoom();
      return;
    }
    if (ev.key === ' ' && state === 'playing' && player) triggerSuper(); // super-pouvoir au clavier
    if (ev.key === ' ' || ev.key === 'Enter') {
      if (state === 'briefing') briefTap();
      else if (state === 'title' || (state === 'gameover' && gameoverDelay <= 0 && debriefWait <= 0 && !diffOffer)) launch();
      else if (state === 'paused') state = 'playing';
    }
    if (ev.key === 'Escape' && state === 'settings') { writeSettings(); state = settingsReturn; return; }
    if (ev.key === 'Escape' && state === 'difficulty' && diffReturn !== 'create') { state = 'title'; return; }
    if (ev.key === 'Escape' && state === 'gameover' && diffOffer) { diffOffer = null; return; }
    if ((ev.key === 'Enter' || ev.key === 'Escape') && state === 'profiles') {
      if (deleteArmed) { if (ev.key === 'Escape') deleteArmed = null; return; }
      if (activeProfile()) state = 'title';
      return;
    }
    if (ev.key === 'p' || ev.key === 'Escape') {
      if (state === 'playing') pause();
      else if (state === 'paused') state = 'playing';
    }
  });
  window.addEventListener('keyup', (ev) => keys.delete(ev.key.toLowerCase()));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') pause();
    if (document.hidden) saveResumeHp(); // l'appli peut être tuée en arrière-plan
    if (audio.ctx) {
      if (document.hidden) { audio.ctx.suspend().catch(() => {}); for (const t of Object.values(tracks)) if (t.el) t.el.pause(); }
      else { audio.ctx.resume().catch(() => {}); playTrack(); }
    }
  });
  window.addEventListener('blur', () => { if (state === 'playing') pause(); });
  window.addEventListener('pagehide', saveResumeHp);
  window.addEventListener('resize', resize);

  function levelupTap(p) {
    if (levelupDelay > 0) return;
    const b = levelupButtons();
    if (!exchangeMode && metaLvl('reroll') && inRect(p, b.reroll)) { rerollChoices(); return; }
    if (!exchangeMode && metaLvl('banish') && inRect(p, b.banish)) {
      if (banishMode) banishMode = false;
      else if (banishesLeft > 0) banishMode = true;
      return;
    }
    for (let i = 0; i < choices.length; i++) {
      if (!inRect(p, cardRect(i))) continue;
      if (!banishMode && choices[i].kind === 'swap' && brokerLeft > 0 && inRect(p, brokerRect(i))) { brokerSwap(i); break; }
      if (banishMode) banishChoice(i); else pickChoice(i);
      break;
    }
  }

  // Hangar (v2.9.1) : deux onglets. VAISSEAU montre un modèle à la fois (flèches ← → pour passer de l'un à l'autre) :
  // son dessin, sa ligne propre (MODELS[].line), puis les lignes communes à tous les modèles (tab 'ship').
  // Un modèle pas encore acheté : cadenas sur le dessin, lignes grisées, un seul bouton DÉBLOQUER.
  // TACTIQUE : les améliorations tactiques, indépendantes du modèle.
  // hangarModel : modèle affiché, gardé d'une visite à l'autre ; le hangar rouvre sur le modèle choisi pour
  // la prochaine partie (save.model) quand ce choix a changé depuis la dernière visite.
  const MODEL_OF = { intercepteur: 'au Gagarine Y-1', froleur: 'à Trompe-la-mort', escadrille: 'à l\'Hydre' };
  const MODEL_DE = { intercepteur: 'du Gagarine Y-1', froleur: 'de Trompe-la-mort', escadrille: 'de l\'Hydre' };
  // Hub (v4.0) : openHangar ouvre le couloir de portes (état 'hub', sur la dernière porte regardée) ; les deux
  // anciens onglets sont devenus deux salles (état 'hangar' : hangarTab 'ship' = Atelier mécanique, 'tactic' = Salle tactique).
  function openHangar() {
    if (checkUnlocks().length) writeSave(); // exploits déjà accomplis (anciennes sauvegardes)
    hubPos = hubDoor; hubDrag = null;
    if (!hubBay) initHubBay();
    state = 'hub';
  }
  function openRoom(tab) {
    if (!MODEL_BY_ID[hangarModel] || save.model !== hangarSeen) hangarModel = MODEL_BY_ID[save.model] ? save.model : MODELS[0].id;
    hangarSeen = save.model;
    hangarTab = tab;
    hangarFlash = null;
    state = 'hangar';
  }
  function closeRoom() { hangarFlash = null; openHangar(); }
  function hangarShift(d) {
    const i = MODELS.findIndex((m) => m.id === hangarModel);
    hangarModel = MODELS[(Math.max(0, i) + d + MODELS.length) % MODELS.length].id;
    hangarTab = 'ship';
    hangarFlash = null;
  }
  function hangarLayout() {
    const back = { x: W / 2 - 90, y: H - 56, w: 180, h: 44 }, bottom = back.y - 8;
    const L = { rows: [], close: { x: 6, y: 2, w: 48, h: 44 }, back }; // salle : ‹ en haut, ‹ HANGAR en bas
    const row = (m, y, h, extra) => ({ item: m, y, h, btn: { x: W - 100, y: y + (h - Math.min(36, h - 4)) / 2, w: 84, h: Math.min(36, h - 4) }, ...extra });
    if (hangarTab === 'tactic') {
      const items = META.filter((m) => m.tab === 'tactic'), top = 62;
      const rh = Math.min(72, (bottom - top) / items.length);
      L.rows = items.map((m, i) => row(m, top + i * rh, rh));
      return L;
    }
    const md = MODEL_BY_ID[hangarModel] || MODELS[0], own = modelOwned(md.id);
    // modèle possédé : nom puis dessin, sans pastille (l'atelier peinture ne s'ouvre que par sa porte) ; la place gagnée
    // revient aux lignes
    const top = 52, sh = clamp(Math.round(H * 0.19), 88, 150) - (own ? 12 : 0), cap = 14;
    L.model = md; L.own = own;
    L.ship = { x: 56, y: top, w: W - 112, h: sh };
    L.prev = { x: 4, y: top + sh / 2 - 30, w: 50, h: 60 };
    L.next = { x: W - 54, y: top + sh / 2 - 30, w: 50, h: 60 };
    let y = top + sh + 6;
    const common = META.filter((m) => m.tab === 'ship');
    let rh0, rh;
    if (own) rh0 = rh = Math.min(72, (bottom - y - 2 * cap) / (1 + common.length));
    else {
      // Verrouillé : la condition de déblocage (un exploit) puis la description du modèle, seule (ni ligne propre, ni lignes communes).
      L.unlock = { x: 24, y, w: W - 48, h: 64 }; y += 72; // condition de déblocage et avancement
      L.pitch = y + 16;
      return L;
    }
    L.capOwn = y + cap / 2; y += cap;
    L.rows.push(row(META.find((m) => m.id === md.line), y, rh0, { own: true })); y += rh0;
    L.capCommon = y + cap / 2; y += cap;
    for (const m of common) { L.rows.push(row(m, y, rh)); y += rh; }
    return L;
  }

  function hangarTap(p) {
    const L = hangarLayout();
    if (inRect(p, L.close) || inRect(p, L.back)) { sfx('click'); closeRoom(); }
    else if (L.prev && inRect(p, L.prev)) { sfx('click'); hangarShift(-1); }
    else if (L.next && inRect(p, L.next)) { sfx('click'); hangarShift(1); }
    else if (L.unlock && inRect(p, L.unlock)) { sfx('deny'); showToast(unlockInfo(L.model.id).text); }
    else for (const r of L.rows) {
      if (L.model && !L.own) { // page d'un modèle verrouillé : rien ne s'achète ici avant le déblocage
        if (inRect(p, { x: 0, y: r.y, w: W, h: r.h })) {
          hangarFlash = { id: r.item.id, ok: false, t: 0.4 }; sfx('deny');
          showToast(`Débloquez d'abord le modèle ${L.model.name}`);
        }
      } else if (inRect(p, r.btn)) buy(r.item);
    }
  }

  // Achat d'un modèle (entrée m_* de META, un seul niveau).
  function buy(m) {
    const n = metaLvl(m.id);
    if (n >= m.costs.length) return;
    const cost = m.costs[n];
    if (m.req && !metaLvl(m.req)) { // ligne d'un modèle pas encore acheté
      hangarFlash = { id: m.id, ok: false, t: 0.4 }; sfx('deny');
      showToast(`Achetez d'abord le modèle ${META.find((x) => x.id === m.req).name}`);
      return;
    }
    if (metaLocked(m)) {
      hangarFlash = { id: m.id, ok: false, t: 0.4 }; sfx('deny');
      showToast(metaLockText(m));
      return;
    }
    if (save.credits < cost) { hangarFlash = { id: m.id, ok: false, t: 0.4 }; sfx('deny'); return; }
    sfx('buy');
    save.credits -= cost;
    setMetaLvl(m.id, n + 1);
    writeSave();
    hangarFlash = { id: m.id, ok: true, t: 0.5 };
  }

  // Atelier peinture : une salle du hangar, ouverte seulement par sa porte du couloir (sur le modèle du prochain départ)
  // ou par la pastille À LA UNE de cette porte (sur le skin promu). En haut, le sélecteur de modèle (trois vignettes : le
  // modèle avec son skin équipé ; un modèle pas encore débloqué est grisé, sous cadenas) ; en dessous, un skin par page,
  // seulement ceux du modèle choisi (flèches, ← →, glissé), en grand et en vol. Changer de modèle repart sur son skin
  // équipé (↑ ↓ ou Tab au clavier). Acheter et équiper sont deux gestes séparés ; l'achat se fait en deux temps
  // (ACHETER, puis CONFIRMER qui se remplit pendant BUY_DELAY avant de répondre). Seuls les skins disponibles en ce
  // moment apparaissent (skinAvailable : Noël n'existe qu'en décembre). Échap ou ‹ HANGAR : retour au couloir, sur la porte.
  const BUY_DELAY = 900;
  let atelierModel = null, atelierSkin = null, buyArmed = null, buyArmedAt = 0, atelierDrag = null;
  const atelierList = (model) => SKINS.filter((sk) => sk.model === model && skinAvailable(sk.id));
  // skin : skin montré d'abord (sinon le skin équipé du modèle).
  function openAtelier(model, skin = null) {
    atelierModel = modelOwned(model) ? model : 'intercepteur';
    atelierSkin = SKIN_BY_ID[skin] && SKIN_BY_ID[skin].model === atelierModel && skinAvailable(skin) ? skin : skinOf(atelierModel).id;
    buyArmed = null; atelierDrag = null;
    state = 'atelier';
  }
  // Skin précédent / suivant, parmi ceux du modèle choisi.
  function atelierShift(d) {
    const list = atelierList(atelierModel), i = list.findIndex((sk) => sk.id === atelierSkin);
    if (list.length < 2) return;
    atelierSkin = list[(Math.max(0, i) + d + list.length) % list.length].id;
    buyArmed = null; sfx('click');
  }
  // Choix du modèle (sélecteur) : repart sur son skin équipé.
  function atelierPick(id) {
    if (!modelOwned(id)) { sfx('deny'); showToast(unlockInfo(id).text); return; }
    if (id !== atelierModel) { atelierModel = id; atelierSkin = skinOf(id).id; buyArmed = null; }
    sfx('click');
  }
  function atelierModelShift(d) {
    const own = ownedModels(), i = own.findIndex((m) => m.id === atelierModel);
    if (own.length > 1) atelierPick(own[(Math.max(0, i) + d + own.length) % own.length].id);
  }
  // État du skin regardé : 'eq' équipé, 'own' possédé, 'buy' achetable, 'poor' crédits insuffisants.
  function skinState(sk) {
    if (skinOwned(sk.id)) return skinOf(sk.model).id === sk.id ? 'eq' : 'own';
    if (sk.get === 'cost') return save.credits >= sk.cost ? 'buy' : 'poor';
    return 'none'; // exploits à venir
  }
  // Skin d'événement : « OFFERT JUSQU'AU 31 DÉC. » (dernier jour de la suite de mois en cours).
  const MONTHS_FR = ['JANV.', 'FÉVR.', 'MARS', 'AVR.', 'MAI', 'JUIN', 'JUIL.', 'AOÛT', 'SEPT.', 'OCT.', 'NOV.', 'DÉC.'];
  function eventEnd(sk) {
    const d = today();
    let m = d.getMonth() + 1, y = d.getFullYear(), n = 0;
    while (n++ < 12 && sk.months.includes(m % 12 + 1)) { if (m === 12) y++; m = m % 12 + 1; }
    return `${new Date(y, m, 0).getDate()} ${MONTHS_FR[m - 1]}`;
  }
  function atelierLayout() {
    const th = H >= 600 ? 54 : 46, gap = 6, tw = (W - 24 - 2 * gap) / MODELS.length, ty = 52; // sélecteur de modèle
    const tabs = MODELS.map((m, i) => ({ id: m.id, x: 12 + i * (tw + gap), y: ty, w: tw, h: th }));
    const top = ty + th + 8, sh = clamp(Math.round(H * 0.3), 140, 260);
    return { close: { x: 6, y: 8, w: 48, h: 44 }, tabs, stage: { x: 0, y: top, w: W, h: sh },
      prev: { x: 4, y: top + sh / 2 - 40, w: 50, h: 80 }, next: { x: W - 54, y: top + sh / 2 - 40, w: 50, h: 80 },
      dots: top + sh + 10, info: top + sh + 36, act: { x: 40, y: H - 116, w: W - 80, h: 50 },
      back: { x: W / 2 - 90, y: H - 56, w: 180, h: 44 } };
  }
  // Retour au couloir, sur la porte de l'atelier peinture.
  function closeAtelier() {
    buyArmed = null; atelierDrag = null;
    const pi = HUB_DOORS.findIndex((d) => d.id === 'paint');
    if (hubIdx() !== pi) { hubDoor += pi - hubIdx(); hubPos = hubDoor; }
    openHangar();
  }
  // Appui dans l'atelier : sur la scène (hors flèches), on attend de savoir si c'est un glissé ; ailleurs, tout de suite.
  function atelierDown(p, ev) {
    const K = atelierLayout();
    if (inRect(p, K.stage) && !inRect(p, K.prev) && !inRect(p, K.next)) {
      atelierDrag = { id: ev.pointerId, sx: p.x };
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      return;
    }
    atelierTap(p);
  }
  function atelierUp(ev, p) {
    const d = atelierDrag;
    atelierDrag = null;
    if (!d || d.id !== ev.pointerId) return;
    const dx = p.x - d.sx;
    if (Math.abs(dx) > 36) atelierShift(dx < 0 ? 1 : -1);
    else buyArmed = null; // toucher ailleurs annule un achat en attente
  }
  function atelierTap(p) {
    const K = atelierLayout(), sk = SKIN_BY_ID[atelierSkin];
    if (inRect(p, K.close) || inRect(p, K.back)) { sfx('click'); closeAtelier(); return; }
    const tab = K.tabs.find((t) => inRect(p, t));
    if (tab) { atelierPick(tab.id); return; }
    if (inRect(p, K.prev)) { atelierShift(-1); return; }
    if (inRect(p, K.next)) { atelierShift(1); return; }
    if (!inRect(p, K.act)) { buyArmed = null; return; } // toucher ailleurs annule un achat en attente
    const st = skinState(sk);
    if (st === 'own') { sfx('click'); equipSkin(sk.id); }
    else if (st === 'poor') { sfx('deny'); vibrate(20); } // le bouton dit déjà ce qui manque
    else if (st === 'buy') {
      if (buyArmed !== sk.id) { buyArmed = sk.id; buyArmedAt = performance.now(); sfx('click'); }
      else if (performance.now() - buyArmedAt >= BUY_DELAY) {
        buyArmed = null;
        if (buySkin(sk.id).ok) { sfx('buy'); vibrate(30); }
        else sfx('deny');
      }
    }
  }

  // Journal de bord : la salle des stats du pilote (porte du hangar). Le journal des parties ne garde que les
  // STATS_KEEP dernières ; le nombre de parties (save.nruns) et la vague la plus loin (save.reached) courent sur toute
  // la carrière, le reste (temps de vol, vaisseau préféré, boss, armes) est calculé sur ces dernières parties (hubStats).
  // Données : { pilot, color, runs, recent (parties du journal prises en compte), time (s), far (vague),
  // models: { id: parties }, skins: { modèle: skin } (absent : skin équipé), bosses: { pattern: [victoires, défaites] }
  // (absent : jamais affronté), weapons: { cat: { fam: [choisie, proposée] } } }.
  const STATS_KEEP = 100;
  let statsData = null;
  // Boss dans l'ordre de rencontre : mini-boss puis boss de chaque monde (noms et couleurs comme à l'écran d'alerte).
  function statsBosses() {
    const out = [];
    for (let i = 1; i <= 4; i++) for (const kind of ['miniboss', 'boss']) {
      const id = BOSS_PATTERNS[kind][i], named = BOSS_NAMES[id];
      out.push({ id, name: named ? named.name : ENEMY[kind].name, color: (named && named.color) || ENEMY[kind].color });
    }
    return out;
  }
  // Lignes de boss montrées : ceux déjà rencontrés, puis seulement le prochain en « ??? », puis « + N à découvrir ».
  function statsBossRows(d) {
    const all = statsBosses(), unmet = all.filter((b) => !d.bosses[b.id]);
    const rows = all.filter((b) => d.bosses[b.id]).map((b) => ({ b, rec: d.bosses[b.id] }));
    if (unmet.length) rows.push({ b: unmet[0], rec: null });
    if (unmet.length > 1) rows.push({ more: unmet.length - 1 });
    return rows;
  }
  function openStats(data) { statsData = data; state = 'stats'; }
  const statsRecent = (d) => (d.recent != null ? d.recent : Math.min(d.runs, STATS_KEEP)); // parties du journal comptées
  // Données du journal, tirées de la sauvegarde et du journal des parties (ses STATS_KEEP dernières).
  function hubStats() {
    const p = activeProfile(), color = p ? profileColor(p) : '#4de8ff';
    const all = pstore.get('runs', []), runs = (Array.isArray(all) ? all : []).filter((r) => r && typeof r === 'object').slice(-STATS_KEEP);
    const d = { pilot: p ? p.name : 'Pilote', color, runs: Math.max(save.nruns || 0, runs.length), recent: runs.length,
      time: runs.reduce((a, r) => a + (+r.duration || 0), 0), far: save.reached || 0, models: {}, bosses: {}, weapons: {} };
    for (const m of ownedModels()) d.models[m.id] = 0; // une barre par modèle possédé
    for (const r of runs) {
      const m = MODEL_BY_ID[r.model] ? r.model : 'intercepteur';
      d.models[m] = (d.models[m] || 0) + 1;
      for (const b of Array.isArray(r.bossFights) ? r.bossFights : []) {
        if (!b || !(b.wave > 0)) continue;
        const id = (BOSS_PATTERNS[b.wave % 10 === 0 ? 'boss' : 'miniboss'] || {})[worldOf(b.wave)];
        if (!id) continue;
        const rec = d.bosses[id] || (d.bosses[id] = [0, 0]);
        rec[b.killed ? 0 : 1] += 1;
      }
      for (const pk of Array.isArray(r.picks) ? r.picks : []) for (const k of (pk && Array.isArray(pk.offered) ? pk.offered : [])) {
        const [cat, fam] = String(k).split('.');
        if (!CAT_BY_ID[cat] || !FAM_BY_ID[fam]) continue;
        const w = (d.weapons[cat] = d.weapons[cat] || {}), rec = (w[fam] = w[fam] || [0, 0]);
        rec[1] += 1; if (pk.picked === k) rec[0] += 1;
      }
    }
    if (!Object.keys(d.models).length) d.models[save.model || 'intercepteur'] = 0;
    return d;
  }
  // Hauteurs comprimées entre 540 (ratio 1,5) et 640 ; au-delà, la place en plus va aux respirations entre les blocs.
  function statsLayout(d = statsData) {
    const t = clamp((H - 540) / 100, 0, 1), lp = (a, b) => a + (b - a) * t;
    const back = { x: W / 2 - 90, h: Math.round(lp(38, 44)), w: 180 };
    back.y = H - back.h - Math.round(lp(8, 14));
    const L = { close: { x: 6, y: 2, w: 48, h: 44 }, back, title: lp(20, 24), pilot: lp(38, 43) };
    const note = d.runs > statsRecent(d), cap = lp(16, 18);
    const nb = statsBossRows(d).length;
    const parts = { tiles: lp(40, 46), note: note ? lp(16, 20) : 0, ship: lp(70, 80), boss: nb * lp(16.5, 20), arms: 4 * lp(30, 34) };
    let y = lp(48, 56);
    const used = parts.tiles + parts.note + 3 * cap + parts.ship + parts.boss + parts.arms;
    const gap = clamp((back.y - 6 - y - used) / 4, 0, 18);
    y += Math.max(0, (back.y - 6 - y - used - 4 * gap) / 2); // très grands écrans : le reste de la place, moitié en haut
    L.tiles = { y, h: parts.tiles }; y += parts.tiles;
    if (note) { L.note = y + parts.note * 0.55; y += parts.note; }
    y += gap;
    L.capShip = y + cap / 2; y += cap; L.ship = { y, h: parts.ship }; y += parts.ship + gap;
    L.capBoss = y + cap / 2; y += cap; L.boss = { y, rh: parts.boss / nb }; y += parts.boss + gap;
    L.capArms = y + cap / 2; y += cap; L.arms = { y, rh: parts.arms / 4 }; y += parts.arms;
    L.end = y;
    return L;
  }
  function statsTap(p) {
    const L = statsLayout();
    if (inRect(p, L.close) || inRect(p, L.back)) { sfx('click'); openHangar(); }
  }
  // Temps de vol : « 14 min », « 9 h 12 ».
  function flightTime(s) {
    const m = Math.round(s / 60);
    return m < 60 ? [[String(m), 1], [' min', 0]] : [[String(Math.floor(m / 60)), 1], [' h ', 0], [String(m % 60).padStart(2, '0'), 1]];
  }

  // ---------------------------------------------------------------------------
  // HUB DU HANGAR (v4.0) : le hangar est un lieu. Un couloir de portes sous une grande baie vitrée (concept C, choisi
  // par l'utilisateur pour la baie animée). Une porte par écran, on glisse le long du mur (flèches, ← →, glissé du doigt) ;
  // les portes voisines dépassent sur les côtés. Toucher une porte ouvre sa salle ; le retour ramène sur la même porte.
  // Baie : étoiles, la planète lointaine qui tourne (jour, nuit), attaques de la base (un vaisseau de la flotte, tous skins
  // confondus, abat un ennemi ; plus de départs de la flotte, décision de l'utilisateur), easter eggs (HUB_EGGS : une période, puis une chance de prendre la place d'une attaque).
  // Saisons (today(), forçable par debug.date) : en décembre, guirlandes sur les frontons et, rarement, le traîneau
  // (ni neige ni sapin : le décollage se fait dans l'espace, décision de l'utilisateur).
  // ---------------------------------------------------------------------------
  const HUB_DOORS = [
    { id: 'meca', name: 'ATELIER MÉCANIQUE', short: 'MÉCA', color: '#4de8ff' },
    { id: 'tactic', name: 'SALLE TACTIQUE', short: 'TACT.', color: '#ffd166' },
    { id: 'paint', name: 'ATELIER PEINTURE', short: 'PEINT.', color: '#ff6bd5' },
    { id: 'journal', name: 'JOURNAL DE BORD', short: 'JOURN.', color: '#7dff9b' },
  ];
  // Traîneau du père Noël : en décembre, il prend la place d'une attaque de la base une fois sur SLEIGH_EVERY (on ne passe
  // pas sa vie au hangar : décision de l'utilisateur, une attaque sur 4). debug.hubFlight le force.
  const SLEIGH_EVERY = 4;
  const HUB_EGGS = [{ id: 'traineau', months: [12], perRaid: 1 / SLEIGH_EVERY, dur: 7 }];
  const HUB_PEEK = 34;     // largeur visible des portes voisines
  // Carrousel infini : hubDoor est un entier sans borne, la porte regardée est hubDoor modulo le nombre de portes
  // (hubIdx) ; hubPos le suit en continu, si bien que le passage Journal → Méca glisse comme les autres.
  let hubDoor = 0, hubPos = 0, hubDrag = null, hubBay = null;
  const hubMod = (i) => ((i % HUB_DOORS.length) + HUB_DOORS.length) % HUB_DOORS.length;
  const hubIdx = () => hubMod(hubDoor);
  const hubSeason = () => (today().getMonth() === 11 ? 'noel' : null);

  function hubLayout() {
    const bay = { x: 15, y: 55, w: W - 30, h: Math.round(clamp(H * 0.35, 170, 300)) };
    const play = { x: 40, y: H - 116, w: W - 80, h: 50 }, back = { x: W / 2 - 60, y: H - 60, w: 120, h: 44 };
    const top0 = bay.y + bay.h + BAY_BAND + 10, bot0 = play.y - 26, fr = 22;
    const dh = Math.round(Math.min(250, bot0 - top0 - fr - 6)), dw = Math.round(clamp(dh * 1.15, 150, 210));
    const top = Math.round(top0 + (bot0 - top0 - fr - 6 - dh) / 2);
    const door = { x: W / 2 - dw / 2, y: top + fr + 6, w: dw, h: dh };
    return { bay, play, back, door, fr: { y: top, h: fr }, step: dw / 2 + W / 2 - HUB_PEEK, floor: door.y + door.h, dots: door.y + door.h + 13,
      hit: { x: door.x, y: top, w: dw, h: door.y + dh - top }, zone: { y0: bay.y + bay.h, y1: play.y - 4 },
      prev: { x: 0, y: top, w: HUB_PEEK + 12, h: door.y + dh - top }, next: { x: W - HUB_PEEK - 12, y: top, w: HUB_PEEK + 12, h: door.y + dh - top } };
  }
  // Le tour de la planète : SUN_TURN s ; champ de vision de la baie : SUN_F (distance focale en largeurs de baie, 0,5 = 90°).
  // Les étoiles glissent à la même vitesse angulaire que le soleil (STAR_DRIFT en découle).
  const SUN_TURN = 120, SUN_F = 0.5;
  const STAR_DRIFT = SUN_F * Math.PI * 2 / SUN_TURN; // part de la largeur de la baie par seconde : la vitesse du soleil (traversée en ~38 s)
  function initHubBay() {
    hubBay = { flights: [], stars: [], raid: null, raidIn: raidWait() };
    for (let i = 0; i < 150; i++) hubBay.stars.push({ x: Math.random(), y: Math.random(), s: Math.random() < 0.12 ? 2 : 1,
      a: Math.random() < 0.1 ? 0.85 : 0.2 + Math.random() * 0.55, v: STAR_DRIFT * (0.85 + Math.random() * 0.3), tw: 1 + Math.random() * 3, ph: Math.random() * 6 });
    return hubBay;
  }
  // Passage d'un easter egg dans la baie : celui tiré (voir updateHub) ou celui forcé (debug : 'traineau').
  // Plus de départs de la flotte ni de skin à la une dans la baie (décisions de l'utilisateur) : seules les attaques
  // et le traîneau y passent ; la pastille de la porte de l'atelier peinture montre le skin à la une.
  function spawnHubFlight(force) {
    const B = hubBay || initHubBay();
    if (force === 'traineau') B.raid = null;
    const egg = HUB_EGGS.find((e) => e.id === force);
    if (!egg) return;
    B.flights.push({ kind: 'egg', id: egg.id, t: 0, dur: egg.dur, y0: rand(0.16, 0.26), trail: [], spark: 0 });
  }
  // Position d'un départ dans la baie r (centre, échelle, opacité de l'étiquette).
  function hubFlightPos(f, r) {
    const s = clamp(f.t / f.dur, 0, 1);
    const u = r.h >= 220 ? 3 : 2.5;
    return { x: -60 * u + (W + 80 * u) * s, y: r.y + r.h * f.y0 + Math.sin(f.t * 2.6) * 5 - s * r.h * 0.08, u };
  }
  // ----- La base attaquée : un ennemi ordinaire d'un monde déjà exploré traverse la baie, poursuivi par un vaisseau
  // de la flotte qui l'abat toujours avant qu'il sorte. Une attaque à la fois, jamais pendant le traîneau ;
  // entre deux attaques (de la fin de l'une au début de la suivante), un tirage selon une loi exponentielle décroissante
  // de RAID_MIN à RAID_MAX secondes (densité ∝ e^−(t − RAID_MIN)/RAID_TAU, tronquée à RAID_MAX ; moyenne ≈ 5,5 s).
  const RAID_MIN = 3, RAID_MAX = 12, RAID_TAU = 3;
  const raidWait = () => RAID_MIN - RAID_TAU * Math.log(1 - Math.random() * (1 - Math.exp(-(RAID_MAX - RAID_MIN) / RAID_TAU)));
  const RAID_K = 0.75; // échelle de la scène dans la baie (1 : taille du jeu)
  // Ennemis ordinaires par monde ([type, blindage de l'Essaim]) : ni boss, ni escorteurs, ni mines, rochers ou blocs de glace,
  // ni le Banc (un poisson seul ne dit rien).
  const RAID_TYPES = {
    1: [['drone'], ['chaser'], ['gunner']],
    2: [['grappe'], ['mineur'], ['gardien'], ['drone', 'violet']],
    3: [['lamproie'], ['nautile'], ['drone', 'ambre']],
    4: [['berger'], ['bulle'], ['frondeur']],
  };
  // Mondes déjà explorés : le monde n si le pilote a atteint sa première vague (le monde 1 toujours).
  const raidWorlds = () => Object.keys(RAID_TYPES).map(Number).filter((n) => n === 1 || (save.reached || 0) > 10 * (n - 1));
  // Monde tiré avec un poids 2^-(n-1) (le monde 1 deux fois plus souvent que le 2…), normalisé sur les mondes permis.
  function raidWorld() {
    const ws = raidWorlds(), tot = ws.reduce((a, n) => a + 2 ** -(n - 1), 0);
    let x = Math.random() * tot;
    for (const n of ws) { x -= 2 ** -(n - 1); if (x < 0) return n; }
    return ws[ws.length - 1];
  }
  // Bords d'entrée, tirés uniformément : l'ennemi entre par ce bord de la vitre et traverse vers le bord opposé.
  const RAID_SIDES = { gauche: [1, 0], droite: [-1, 0], haut: [0, 1], bas: [0, -1] };
  // Position dans la scène à l'abscisse de course s (depuis le bord d'entrée) et l'écart latéral q.
  function raidAt(R, s, q) {
    const [dx, dy] = R.dir;
    if (dx) return { x: dx > 0 ? s : R.VW - s, y: q };
    return { x: q, y: dy > 0 ? s : R.VH - s };
  }
  // Vaisseau qui abat l'ennemi : un skin tiré parmi tous ceux qui existent en ce moment (skinAvailable). Chaque skin débloqué
  // (skin possédé d'un modèle débloqué) a la même chance ; les skins pas encore débloqués comptent ensemble comme un seul
  // tirage, RAID_LOCKED_K fois moins probable qu'un skin débloqué, puis l'un d'eux au hasard (aperçu de ce qui reste à gagner,
  // rare comme le traîneau ; décision de l'utilisateur). forceId : un modèle (un de ses skins) ou un skin.
  const RAID_LOCKED_K = 1 / 2;
  const raidUnlocked = (sk) => modelOwned(sk.model) && skinOwned(sk.id);
  function raidSkin(forceId) {
    if (SKIN_BY_ID[forceId]) return SKIN_BY_ID[forceId];
    const list = SKINS.filter((sk) => skinAvailable(sk.id) && (!MODEL_BY_ID[forceId] || sk.model === forceId));
    const open = list.filter(raidUnlocked), shut = list.filter((sk) => !raidUnlocked(sk));
    const pickIn = (l) => l[Math.floor(Math.random() * l.length)];
    if (!open.length) return pickIn(shut);
    if (shut.length && Math.random() * (open.length + RAID_LOCKED_K) >= open.length) return pickIn(shut);
    return pickIn(open);
  }
  function startRaid(force, sideForce, modelForce) {
    const B = hubBay || initHubBay(), L = hubLayout(), r = L.bay;
    const VW = r.w / RAID_K, VH = r.h / RAID_K, sides = Object.keys(RAID_SIDES);
    const side = RAID_SIDES[sideForce] ? sideForce : sides[Math.floor(Math.random() * sides.length)], dir = RAID_SIDES[side];
    let world = raidWorld(), pick;
    if (force && ENEMY[force]) { pick = [force]; world = +(Object.keys(RAID_TYPES).find((n) => RAID_TYPES[n].some((t) => t[0] === force)) || 1); }
    else { if (force && RAID_TYPES[force]) world = +force; const list = RAID_TYPES[world]; pick = list[Math.floor(Math.random() * list.length)]; }
    const def = ENEMY[pick[0]], hp = 5 + Math.floor(Math.random() * 3);
    const len = dir[0] ? VW : VH, wid = dir[0] ? VH : VW; // longueur de la traversée, largeur de la vitre en travers
    const vert = !dir[0];
    const e = { type: pick[0], def, r: def.r, x: 0, y: 0, t: rand(0, 10),
      hp, maxHp: hp, flash: 0, burn: 0, frozen: 0, fis: 0, charge: 0, drops: 0, alertT: -9, open: 0.4, swell: -1, aim: 0, armA: 0, path: null,
      dir: vert ? dir[1] : 1, curl: vert ? 0 : -dir[0] * 1.3, // la Lamproie : la queue suit, quel que soit le sens
      armored: pick[1] || '', dead: false };
    const sk = raidSkin(modelForce);
    const R = { world, side, dir, gap: clamp(len * 0.22, 55, 90), VW, VH, len, wid, e, s: -def.r - 12, q0: wid * rand(0.32, 0.68), spd: len / rand(4.4, 5), zig: rand(2.4, 3.4), jink: 0, jq: 0,
      ship: { model: sk.model, sk, s: -40, q: 0, x: 0, y: 0, vx: 0, vy: 0, a: Math.atan2(dir[1], dir[0]) + Math.PI / 2 },
      t: 0, fireCd: 0.5, shots: [], parts: [], pops: [], rings: [], killed: false, out: false, veer: Math.random() < 0.5 ? 1 : -1 };
    Object.assign(e, raidAt(R, R.s, R.q0));
    R.ship.q = R.q0 + rand(-25, 25); Object.assign(R.ship, raidAt(R, R.ship.s, R.ship.q));
    B.raid = R;
    B.flights = B.flights.filter((f) => f.kind !== 'egg'); // jamais avec le traîneau
    return R;
  }
  function raidKill(R) {
    const e = R.e;
    e.dead = true; R.killed = true;
    raidFx(R, () => {
      explode(e.x, e.y, e.def.color, 24, 170); explode(e.x, e.y, NP.y, 10, 130); explode(e.x, e.y, '#ffffff', 8, 110);
      rings.push({ x: e.x, y: e.y, r: 4, max: 34, life: 0.3, color: e.def.color });
    }); // muette : aucun son pour les attaques de la baie (décision de l'utilisateur)
  }
  // Fait tourner le code du jeu (explosions, dessins) sur la scène de l'attaque : ses propres particules, éclats et
  // anneaux ; le « joueur » que les ennemis regardent est le vaisseau qui les poursuit ; fx : calque de la scène si donné.
  function raidFx(R, fn, g) {
    const keep = [particles, pops, rings, player, fx];
    particles = R.parts; pops = R.pops; rings = R.rings; player = { x: R.ship.x, y: R.ship.y }; if (g) fx = g;
    try { fn(); } finally { R.parts = particles; R.pops = pops; R.rings = rings; [particles, pops, rings, player, fx] = keep; }
  }
  function updateRaid(R, dt) {
    const e = R.e, S = R.ship, [dx, dy] = R.dir;
    R.t += dt;
    if (!e.dead) {
      e.t += dt; e.flash = Math.max(0, e.flash - dt); e.armA = e.t * 2.4;
      // il fuit : traversée, zigzag léger en travers, et un écart brusque de temps en temps
      R.jink -= dt;
      if (R.jink <= 0) { R.jq = clamp(R.jq + rand(-40, 40), -45, 45); R.jink = rand(0.5, 1.1); }
      R.s += R.spd * dt;
      const q = clamp(R.q0 + R.jq * Math.min(1, R.t) + Math.sin(e.t * R.zig) * 14, 30, R.wid - 30);
      R.q = R.q == null ? q : R.q + (q - R.q) * Math.min(1, dt * 6);
      Object.assign(e, raidAt(R, R.s, R.q));
      if (R.s > R.len * 0.84) raidKill(R); // le vaisseau gagne toujours : dernier tir avant la sortie
    }
    // le vaisseau : se cale derrière l'ennemi (même bord d'entrée), puis file vers l'avant en virant, cible abattue
    let tx, ty;
    if (!e.dead) { const T = raidAt(R, R.s - R.gap, R.q + Math.sin(R.t * 1.7) * 10); tx = T.x; ty = T.y; }
    else { const T = raidAt(R, R.len + 160, R.q + R.veer * 140); tx = T.x; ty = T.y; }
    const k = e.dead ? 1.8 : 2.8, fx0 = e.dead ? 0 : dx * R.spd, fy0 = e.dead ? 0 : dy * R.spd; // il suit la cible à sa vitesse
    S.vx += (clamp(fx0 + (tx - S.x) * k, -440, 440) - S.vx) * Math.min(1, dt * 5);
    S.vy += (clamp(fy0 + (ty - S.y) * k, -440, 440) - S.vy) * Math.min(1, dt * 5);
    S.x += S.vx * dt; S.y += S.vy * dt;
    // orienté dans le sens de sa course (le dessin a le nez en haut)
    const sp = Math.hypot(S.vx, S.vy), want = sp > 20 ? Math.atan2(S.vy, S.vx) + Math.PI / 2 : S.a;
    let da = want - S.a; da = Math.atan2(Math.sin(da), Math.cos(da)); S.a += da * Math.min(1, dt * 8);
    // tirs du canon, droit devant le nez, en visant un peu en avant de la cible
    R.fireCd -= dt;
    const onScreen = S.x > 4 && S.x < R.VW - 4 && S.y > 4 && S.y < R.VH - 4;
    if (!e.dead && onScreen && R.fireCd <= 0 && Math.hypot(e.x - S.x, e.y - S.y) < 260) {
      R.fireCd = 0.2;
      const nx = Math.sin(S.a), ny = -Math.cos(S.a), bs = 520;
      const lead = Math.hypot(e.x - S.x, e.y - S.y) / bs, ax = e.x + dx * R.spd * lead - S.x, ay = e.y + dy * R.spd * lead - S.y, d = Math.hypot(ax, ay) || 1;
      R.shots.push({ x: S.x + nx * 12, y: S.y + ny * 12, vx: ax / d * bs, vy: ay / d * bs });
    }
    for (const b of R.shots) {
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (!e.dead && Math.hypot(b.x - e.x, b.y - e.y) < e.r + 3) {
        b.dead = true; e.hp -= 1; e.flash = 0.06;
        raidFx(R, () => explode(b.x, b.y, '#ffffff', 3, 70));
        if (e.hp <= 0) raidKill(R);
      }
      if (b.x < -20 || b.x > R.VW + 20 || b.y < -20 || b.y > R.VH + 20) b.dead = true;
    }
    R.shots = R.shots.filter((b) => !b.dead);
    for (const p of R.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.96; p.vy *= 0.96; p.life -= dt; }
    R.parts = R.parts.filter((p) => p.life > 0);
    for (const p of R.pops) p.life -= dt;
    R.pops = R.pops.filter((p) => p.life > 0);
    for (const q of R.rings) { q.life -= dt; q.r += (q.max - q.r) * Math.min(1, dt * 20); }
    R.rings = R.rings.filter((q) => q.life > 0);
    const gone = S.x < -60 || S.x > R.VW + 60 || S.y < -60 || S.y > R.VH + 60;
    R.out = e.dead && gone && !R.parts.length && !R.pops.length && !R.shots.length;
    if (R.t > 14) R.out = true; // garde-fou
  }
  // Dessin de l'attaque dans la baie r : l'ennemi, les tirs et les explosions passent par le code du jeu
  // (calque basse résolution, comme en partie), le vaisseau par paintModel, devant.
  let raidLayer = null;
  function drawRaid(R, r) {
    const cw = Math.ceil(R.VW / 2), ch = Math.ceil(R.VH / 2);
    if (!raidLayer || raidLayer.c.width !== cw || raidLayer.c.height !== ch) { const c = mkCanvas(cw, ch); raidLayer = { c, g: c.getContext('2d') }; }
    const g = raidLayer.g;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch);
    raidFx(R, () => {
      if (!R.e.dead) drawEnemy(R.e);
      for (const b of R.shots) { // comme les tirs du canon en partie : tête blanche, traînée cyan
        const sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp, trail = ['#ffffff', NP.c, NP.c, NP.C];
        for (let q = 0; q < trail.length; q++) { fx.fillStyle = trail[q]; fx.fillRect(Math.round(b.x / 2 - ux * q), Math.round(b.y / 2 - uy * q), 1, 1); }
      }
      drawEffects();
    }, g);
    const w = cw * 2 * RAID_K, h = ch * 2 * RAID_K;
    ctx.save();
    ctx.imageSmoothingEnabled = true; ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.55; // halo, comme en partie
    ctx.filter = 'blur(3px)'; ctx.drawImage(raidLayer.c, r.x, r.y, w, h); ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.imageSmoothingEnabled = false;
    ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 2.5 * scale; // ombre sombre : lisible devant la planète claire
    ctx.drawImage(raidLayer.c, r.x, r.y, w, h);
    const S = R.ship, x = r.x + S.x * RAID_K, y = r.y + S.y * RAID_K;
    ctx.translate(x, y); ctx.rotate(S.a);
    const u = 2 * RAID_K * (S.model === 'escadrille' ? 0.75 : S.model === 'froleur' ? 0.85 : 1);
    paintModel(S.model, 0, 0, u, 2, false, S.model === 'escadrille' ? 0.7 : 1, S.sk);
    ctx.restore();
  }
  // Le soleil, au loin (vu d'aussi loin que depuis Jupiter ou Saturne : un point éblouissant, pas un disque). Il n'est dans
  // la baie que lorsqu'il est devant nous, derrière la planète : on voit alors sa face de nuit, éclairée en croissant de
  // son côté. Projection : focale SUN_F × largeur de baie, centrée sur la planète ; un peu sous son équateur.
  function sunPlace(r, pl, now) {
    const a = sunAngle(now), c = Math.cos(a);
    if (c > -0.05) return null;
    const x = pl.x + SUN_F * r.w * Math.sin(a) / -c, y = pl.y + pl.R * 0.3;
    return x > r.x - r.h * 0.4 && x < r.x + r.w + r.h * 0.4 ? { x, y } : null;
  }
  // Soleil lointain : un cœur blanc de quelques points, un halo chaud et quatre aigrettes qui respirent à peine.
  function drawSun(x, y, h, now) {
    x = Math.round(x); y = Math.round(y);
    for (const [rad, a] of [[h * 0.34, 0.1], [h * 0.13, 0.22], [h * 0.045, 0.5]]) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, `rgba(255,236,190,${a})`); g.addColorStop(1, 'rgba(255,200,120,0)');
      ctx.fillStyle = g; ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    const k = 1 + 0.06 * Math.sin(now * 1.7), L = Math.round(h * 0.11 * k);
    for (let i = 2; i <= L; i++) {
      ctx.fillStyle = `rgba(255,244,220,${0.75 * (1 - i / L)})`;
      ctx.fillRect(x + i, y, 1, 1); ctx.fillRect(x - i, y, 1, 1); ctx.fillRect(x, y + i, 1, 1); ctx.fillRect(x, y - i, 1, 1);
    }
    ctx.fillStyle = '#fff6dc'; ctx.fillRect(x - 1, y - 2, 3, 5); ctx.fillRect(x - 2, y - 1, 5, 3);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(x - 1, y - 1, 3, 3);
  }
  function updateHub(dt) {
    const B = hubBay || initHubBay(), L = hubLayout();
    if (!hubDrag) { hubPos += (hubDoor - hubPos) * Math.min(1, dt * 12); if (Math.abs(hubDoor - hubPos) < 0.002) hubPos = hubDoor; }
    for (const s of B.stars) { s.x += s.v * dt; if (s.x > 1) { s.x -= 1; s.y = Math.random(); } } // on fait le tour de la planète : le ciel glisse à l'opposé de son sol
    for (const f of B.flights) {
      f.t += dt;
      if (f.kind !== 'egg') continue;
      for (const q of f.trail) q.life -= dt;
      f.trail = f.trail.filter((q) => q.life > 0);
      f.spark -= dt;
      // plus d'étincelles une fois sorti : sa traînée s'éteint et la baie se libère
      if (f.spark <= 0 && f.t < f.dur) { const P = hubFlightPos(f, L.bay); f.trail.push({ x: P.x + rand(-1, 2) * P.u, y: P.y + rand(3, 10) * P.u, life: 1.2, c: ['#ffd166', '#ffffff', '#7ff6ff'][Math.floor(Math.random() * 3)] }); f.spark = 0.04; }
    }
    B.flights = B.flights.filter((f) => f.t < f.dur || (f.trail && f.trail.length));
    if (B.raid && B.raidHold) { /* figée (debug) */ }
    else if (B.raid) { updateRaid(B.raid, dt); if (B.raid.out) { B.raid = null; B.raidIn = raidWait(); } }
    else if (B.flights.some((f) => f.kind === 'egg')) B.raidIn = Math.max(B.raidIn, 1); // pas pendant le traîneau
    else if ((B.raidIn -= dt) <= 0) {
      // l'heure d'une attaque : un easter egg de la période peut prendre sa place (traîneau en décembre, une fois sur 4)
      const month = today().getMonth() + 1, egg = HUB_EGGS.find((e) => e.months.includes(month) && Math.random() < e.perRaid);
      if (egg) { spawnHubFlight(egg.id); B.raidIn = raidWait(); } else startRaid(); // le compte repart après son passage
    }
  }
  function hubShift(d) {
    hubDoor += d; sfx('click');
    if (Math.abs(hubDoor) > 400) { const k = hubDoor - hubIdx(); hubDoor -= k; hubPos -= k; } // garde des nombres petits
  }
  function openDoor(id) {
    if (id === 'meca') openRoom('ship');
    else if (id === 'tactic') openRoom('tactic');
    else if (id === 'paint') openAtelier(save.model); // sur le modèle du prochain départ, son skin équipé
    else if (id === 'une') { // pastille À LA UNE : sur le skin promu (si son modèle est débloqué)
      const pr = skinPromo();
      if (pr && modelOwned(pr.model)) openAtelier(pr.model, pr.id); else openAtelier(save.model);
    } else if (id === 'journal') openStats(hubStats());
  }
  // Zone de la pastille À LA UNE sur la porte de l'atelier peinture (quand elle est en face).
  const hubUneRect = (L) => ({ x: W / 2 + L.door.w / 2 - 68, y: L.door.y - 4, w: 76, h: 32 });
  function hubTap(p) {
    const L = hubLayout();
    if (HUB_DOORS[hubIdx()].id === 'paint' && skinPromo() && inRect(p, hubUneRect(L))) { sfx('click'); openDoor('une'); return; }
    if (inRect(p, L.play)) { sfx('click'); launch(); return; }
    if (inRect(p, L.back)) { sfx('click'); state = 'title'; return; }
    if (inRect(p, L.prev)) { hubShift(-1); return; }
    if (inRect(p, L.next)) { hubShift(1); return; }
    if (inRect(p, L.hit)) { sfx('click'); openDoor(HUB_DOORS[hubIdx()].id); }
  }
  function hubDown(p, ev) {
    const L = hubLayout();
    hubDrag = { id: ev.pointerId, sx: p.x, sy: p.y, dx: 0, zone: p.y > L.zone.y0 && p.y < L.zone.y1 };
    try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
  }
  function hubUp(ev, p) {
    const d = hubDrag;
    if (!d || d.id !== ev.pointerId) return;
    hubDrag = null;
    d.dx = p.x - d.sx;
    if (d.zone && Math.abs(d.dx) > 36) { // glissé : la porte suit le doigt, puis se cale sur la voisine
      const L = hubLayout();
      hubPos = hubDoor - d.dx / L.step;
      hubShift(d.dx < 0 ? 1 : -1);
      return;
    }
    if (Math.abs(d.dx) <= 12) hubTap({ x: d.sx, y: d.sy });
  }

  function showToast(text) { toast = { text, t: 2.5 }; }

  // ---------------------------------------------------------------------------
  // Écran « Qui joue ? » : 5 emplacements de pilote.
  // ---------------------------------------------------------------------------
  let profileManage = false, deleteArmed = null, deleteArmedAt = 0, profileInfo = {};
  // Fenêtre de confirmation : le bouton SUPPRIMER ne répond qu'après ce délai, pour qu'un double toucher ne suffise pas.
  const DELETE_DELAY = 1200;
  const deleteReady = () => performance.now() - deleteArmedAt >= DELETE_DELAY;

  function refreshProfileInfo() {
    profileInfo = {};
    for (const p of profiles.list) {
      const s = store.get(p.id + '.save', {}) || {};
      const runs = store.get(p.id + '.runs', []);
      const sv = saveFrom(s, runs), lv = (m) => Math.min(GEAR.includes(m.id) ? MODELS.reduce((a, md) => a + (sv.ship[md.id][m.id] || 0), 0) : sv.meta[m.id] || 0, m.costs.length * (GEAR.includes(m.id) ? MODELS.length : 1));
      profileInfo[p.id] = {
        best: store.get(p.id + '.best', 0),
        credits: s.credits || 0,
        runs: sv.nruns, // parties de la carrière (le journal n'en garde que STATS_KEEP)
        maxWave: sv.reached,
        hangar: META.reduce((a, m) => a + lv(m), 0),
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

  function deleteDialogLayout() {
    const w = Math.min(W - 40, 340), h = 330;
    const panel = { x: (W - w) / 2, y: Math.max(20, (H - h) / 2), w, h };
    return {
      panel,
      del: { x: panel.x + 20, y: panel.y + h - 118, w: w - 40, h: 46 },
      cancel: { x: panel.x + 20, y: panel.y + h - 60, w: w - 40, h: 42 },
    };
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
    openDifficulty('create'); // le nouveau pilote choisit son niveau
  }

  function renameProfile(p) {
    const name = askName('Nouveau nom du pilote :', p.name);
    if (name === null) return;
    p.name = name;
    writeProfiles();
    sfx('click');
  }

  function deleteProfile(p) {
    for (const k of ['save', 'best', 'runs', 'resume']) store.remove(p.id + '.' + k);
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
    if (deleteArmed) {
      const D = deleteDialogLayout();
      const target = profiles.list.find((q) => q.id === deleteArmed);
      if (inRect(p, D.del)) {
        if (target && deleteReady()) deleteProfile(target);
        else vibrate(15);
      } else if (inRect(p, D.cancel) || !inRect(p, D.panel)) { deleteArmed = null; sfx('click'); }
      return;
    }
    const L = profilesLayout();
    if (profiles.list.length && inRect(p, L.manage)) { sfx('click'); profileManage = !profileManage; deleteArmed = null; return; }
    for (const s of L.slots) {
      if (!inRect(p, s.r)) continue;
      if (!s.profile) { createProfile(); return; }
      if (profileManage) {
        if (inRect(p, s.rename)) renameProfile(s.profile);
        else if (inRect(p, s.del)) { deleteArmed = s.profile.id; deleteArmedAt = performance.now(); sfx('click'); vibrate(30); }
        return;
      }
      sfx('click');
      selectProfile(s.profile.id);
      state = 'title';
      return;
    }
  }

  // ---------------------------------------------------------------------------
  // Écran « Niveau de difficulté » : à la création d'un pilote, puis depuis l'écran de départ (pastille du niveau).
  // Proposition de changer de niveau en fin de partie (voir trackDifficulty).
  // ---------------------------------------------------------------------------
  let diffReturn = 'title'; // 'create' (nouveau pilote : on file au titre) ou 'title' (pastille du titre : bouton Retour)
  let diffOffer = null;     // { to, why: 'losses' | 'ends', n } : proposé sur l'écran de fin de partie
  function openDifficulty(from) { diffReturn = from; state = 'difficulty'; }
  // Jamais de numéro de niveau à l'écran : seulement les noms.
  const lockText = (n) => (n === 3 ? 'Finissez le jeu en Capitaine de canapé' : 'Indisponible pour le moment');
  function setDifficulty(n) { save.diff = n; writeSave(); }

  function difficultyLayout() {
    const top = 92, bottom = H - (diffReturn !== 'create' ? 76 : 30), gap = 10;
    const h = Math.min(124, (bottom - top - gap * 3) / 4);
    return {
      cards: [1, 2, 3, 4].map((n, i) => ({ n, r: { x: 16, y: top + i * (h + gap), w: W - 32, h } })),
      back: { x: 100, y: H - 62, w: W - 200, h: 40 },
    };
  }

  function difficultyTap(p) {
    const L = difficultyLayout();
    if (diffReturn !== 'create' && inRect(p, L.back)) { sfx('click'); state = 'title'; return; }
    for (const c of L.cards) {
      if (!inRect(p, c.r)) continue;
      if (!diffUnlocked(c.n)) { sfx('deny'); vibrate(15); showToast(lockText(c.n)); return; }
      setDifficulty(c.n);
      sfx('buy');
      state = 'title';
      return;
    }
  }

  function drawDifficulty() {
    ctx.fillStyle = 'rgba(5,6,15,0.9)';
    ctx.fillRect(0, 0, W, H);
    text('NIVEAU DE DIFFICULTÉ', W / 2, 42, 18, '#ffffff', 'center', '800');
    text(diffReturn === 'create' ? 'Vous pourrez en changer sur l\'écran de départ' : 'Compte à partir de la prochaine partie',
      W / 2, 70, 12, 'rgba(255,255,255,0.55)', 'center', '500');
    const L = difficultyLayout();
    for (const c of L.cards) {
      const d = DIFFS[c.n], r = c.r, open = diffUnlocked(c.n), cur = save.diff === c.n;
      ctx.save();
      roundRect(r.x, r.y, r.w, r.h, 12);
      ctx.fillStyle = cur ? d.color + '24' : 'rgba(255,255,255,0.05)';
      ctx.fill();
      if (cur) { ctx.shadowColor = d.color; ctx.shadowBlur = 10 * scale; }
      ctx.strokeStyle = cur ? d.color : open ? d.color + '66' : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = cur ? 2 : 1;
      ctx.stroke();
      ctx.restore();
      const dim = open ? d.color : 'rgba(255,255,255,0.35)';
      const tx = r.x + 16, tw = r.w - 28;
      text(fit(d.name, cur ? tw - 60 : tw, 15, '800'), tx, r.y + 20, 15, dim, 'left', '800');
      if (cur) text('ACTUEL', r.x + r.w - 12, r.y + 20, 10, d.color, 'right', '800');
      const lock = open ? null : lockText(c.n);
      const room = Math.max(1, Math.floor((r.h - 40) / 15) - (lock ? 1 : 0));
      const lines = wrap(d.desc, tw, 12, '500');
      lines.slice(0, room).forEach((l, k) => text(k === room - 1 && lines.length > room ? fit(l + '…', tw, 12, '500') : l,
        tx, r.y + 40 + k * 15, 12, open ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.35)', 'left', '500'));
      if (lock) text(fit('VERROUILLÉ · ' + lock, tw, 11, '700'), tx, r.y + 40 + Math.min(room, lines.length) * 15, 11, 'rgba(255,90,110,0.85)', 'left', '700');
    }
    if (diffReturn !== 'create') text('Retour', W / 2, L.back.y + L.back.h / 2, 14, 'rgba(255,255,255,0.55)', 'center', '600');
  }

  // ---------------------------------------------------------------------------
  // Écran « Modèle » (v2.9) : choix du vaisseau avant chaque partie, dès qu'un deuxième modèle est acheté.
  // Le modèle à l'honneur est tiré au hasard (uniforme) parmi les modèles achetés et gardé jusqu'à la fin
  // de la partie suivante (revenir en arrière ne le change pas).
  // ---------------------------------------------------------------------------
  let modelsReturn = 'title';
  let modelsOpen = null; // case dont la description est dépliée (petits écrans)
  // Phrase du modèle à l'honneur, tirée avec lui (jamais deux fois de suite la même). m : N nom en début de phrase,
  // n nom en cours de phrase (« l'Hydre »), e accord féminin, il pronom ; p : le bonus (« +25 % »).
  const HONOR_LINES = [
    (m, p) => `${m.N} a reçu une mise à jour express « à ses risques et périls » (${p} de crédits).`,
    (m, p) => `${m.N} affiche ${p} de crédits, histoire de donner de la valeur à ce qui va partir en miettes.`,
    (m, p) => `${m.N} bénéficie d'une subvention douteuse (${p} de crédits).`,
    (m, p) => `${m.N} coûte déjà une fortune en entretien : ${p} de crédits pour éponger la note.`,
    (m, p) => `${m.N} est mis${m.e} en avant avec ${p} de crédits par pure flemme décisionnelle.`,
    (m, p) => `${m.N} est pistonné${m.e} ce mois-ci : ${p} de crédits dans la poche.`,
    (m, p) => `${m.N} est sur la liste prioritaire de la hiérarchie (${p} de crédits).`,
    (m, p) => `${m.N} hérite du bonus du jour (${p} de crédits).`,
    (m, p) => `${m.N} inaugure un protocole expérimental (${p} de crédits).`,
    (m, p) => `${m.N} profite d'un passe-droit administratif (${p} de crédits).`,
    (m, p) => `${m.N} rafle la mise administrative (${p} de crédits).`,
    (m, p) => `${m.N} rapporte ${p} de crédits : à ce prix-là, autant qu'${m.il} serve à quelque chose.`,
    (m, p) => `${m.N} reçoit ${p} de crédits, décision prise en trente secondes sans regarder les chiffres.`,
    (m, p) => `${m.N} sert de cobaye officiel de la semaine (${p} de crédits).`,
    (m, p) => `${m.N} touche ${p} de crédits, le strict minimum pour garder le silence des équipes.`,
    (m, p) => `Assurance non fournie sur ${m.n}, mais ${p} de crédits à la clé grâce aux économies.`,
    (m, p) => `Bonus de ${p} de crédits sur ${m.n} pour les pilotes qui n'ont plus rien à perdre.`,
    (m, p) => `Bonus de conformité douteuse sur ${m.n} (${p} de crédits).`,
    (m, p) => `La direction a collé ${p} de crédits sur ${m.n} pour ne pas avoir à justifier son existence.`,
    (m, p) => `La prime de ${m.n} grimpe à ${p} de crédits : le calcul de rentabilité est vite fait.`,
    (m, p) => `Le budget de ${m.n} a été gonflé pour couvrir les dégâts inévitables (${p} de crédits).`,
    (m, p) => `Le service qualité veut voir comment ${m.n} encaisse la suite (${p} de crédits).`,
    (m, p) => `Petit arrangement entre amis autour de ${m.n} (${p} de crédits).`,
    (m, p) => `Prime de compensation sur ${m.n} : la direction anticipe déjà les factures (${p} de crédits).`,
    (m, p) => `Tu veux bien tester les nouveaux freins de ${m.n} ? ${p} de crédits si tu dis oui !`,
    (m, p) => `Un bonus de ${p} de crédits est collé sur ${m.n}, sans aucune garantie de retour.`,
    (m, p) => `Un lobby discret pousse ${m.n} sur le devant de la scène (${p} de crédits).`,
    (m, p) => `Un surplus budgétaire inexplicable tombe sur ${m.n} (${p} de crédits).`,
    (m, p) => `Un tampon humide, une signature illisible, et ${m.n} passe à ${p} de crédits.`,
    (m, p) => `Une ligne budgétaire « pertes et excuses » a été ouverte pour ${m.n} (${p} de crédits).`,
  ];
  const MODEL_FEM = { froleur: true, escadrille: true }; // Trompe-la-mort, L'Hydre
  function honorText() {
    const md = MODEL_BY_ID[save.honor];
    if (!md) return '';
    const f = !!MODEL_FEM[md.id], N = md.name;
    const m = { N, n: N.replace(/^L'/, 'l\''), e: f ? 'e' : '', il: f ? 'elle' : 'il' };
    const t = HONOR_LINES[(save.honorLine ?? 0) % HONOR_LINES.length](m, `+${Math.round(HONOR_BONUS * 100)} %`);
    // Espaces insécables : « +25 % », guillemets, et devant : ? ! (jamais en début de ligne)
    return t.replace(/ %/g, '\u00a0%').replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»').replace(/ ([:?!])/g, '\u00a0$1');
  }
  const HONOR_FS = 14; // phrase du modèle à l'honneur : sous sa case, dans un cartouche doré
  function honorWrap() { return save.honor && modelOwned(save.honor) ? wrap(honorText(), W - 76, HONOR_FS, '700') : []; }
  function openModels() {
    const own = ownedModels();
    if (!save.honor || !modelOwned(save.honor)) {
      save.honor = own[Math.floor(Math.random() * own.length)].id;
      const k = Math.floor(Math.random() * (HONOR_LINES.length - 1)); // une autre phrase que la dernière
      save.honorLine = save.honorLine == null ? Math.floor(Math.random() * HONOR_LINES.length) : (save.honorLine + 1 + k) % HONOR_LINES.length;
      writeSave();
    }
    modelsReturn = state === 'models' ? modelsReturn : state;
    modelsOpen = null;
    drag = null;
    state = 'models';
  }
  function modelsLayout() {
    const lines = honorWrap(), msgH = lines.length ? 16 + (HONOR_FS + 4) * lines.length : 0;
    const n = MODELS.length, gap = 16, top0 = 76, avail = H - 84 - top0 - gap * (n - 1) - msgH;
    let h = Math.min(150, avail / n);
    // Description : lignes à la largeur du texte ; une case dépliée prend la hauteur qu'il lui faut, les autres se serrent.
    const TW = W - 32 - 104, need = (m) => 58 + 14 * wrap(m.desc, TW, 12, '500').length;
    const open = MODELS.find((m) => m.id === modelsOpen && need(m) > h);
    const hOpen = open ? Math.min(need(open), avail - (n - 1) * 64) : 0;
    const hOf = (m) => (open ? (m === open ? hOpen : (avail - hOpen) / (n - 1)) : h);
    const top = top0 + (open ? 0 : Math.max(0, avail - h * n) * 0.35); // grands écrans : cases un peu plus bas que le haut
    let y = top, msg = null;
    const cards = MODELS.map((m) => {
      const ch = hOf(m), r = { x: 16, y, w: W - 32, h: ch };
      const nl = wrap(m.desc, TW, 12, '500').length, room = Math.max(1, Math.floor((ch - 58) / 14));
      const cut = nl > room, isOpen = m === open;
      const tog = cut || isOpen ? { x: r.x + r.w - 40, y: r.y + 42 + (Math.min(nl, room) - 1) * 14 - 12, w: 34, h: 24, open: isOpen } : null;
      y += ch;
      if (lines.length && m.id === save.honor) { msg = { x: 30, y: y - 1, w: W - 60, h: msgH, lines }; y += msgH; } // accroché sous la case
      y += gap;
      return { m, r, tog };
    });
    return { cards, msg, back: { x: 100, y: H - 64, w: W - 200, h: 40 } };
  }
  function chooseModel(id) {
    if (!modelOwned(id)) { sfx('deny'); showToast(unlockInfo(id).text); return; }
    sfx('click');
    save.model = id;
    writeSave();
    openBrief('depart');
  }
  function modelsTap(p) {
    const L = modelsLayout();
    if (inRect(p, L.back)) { sfx('click'); state = modelsReturn; return; }
    for (const c of L.cards) if (c.tog && inRect(p, c.tog)) { sfx('click'); modelsOpen = c.tog.open ? null : c.m.id; return; }
    for (const c of L.cards) if (inRect(p, c.r)) { chooseModel(c.m.id); return; }
  }
  // Vaisseau d'un modèle sur le contexte plein écran, centré sur (x, y) ; u = taille d'un pixel du sprite
  // (2 = taille en jeu) ; wings : nombre d'ailiers de l'Hydre (positions WING_POS) ; ghost : modèle pas acheté.
  // sk : skin dessiné (par défaut celui équipé sur ce modèle).
  function paintModel(id, x, y, u, wings = 2, ghost = false, spread = 1, sk = skinOf(id)) {
    const one = (name, cx, cy, q) => {
      const sp = sprite(name);
      paintShip(ctx, name, Math.round(cx - sp.width * q / 2), Math.round(cy - sp.height * q / 2), q, !ghost, ghost ? 'flash' : '');
    };
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (ghost) ctx.globalAlpha *= 0.14;
    if (id === 'froleur') { // la soucoupe tourne doucement, dans son halo
      const R = 12 * u;
      if (!ghost) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, R);
        g.addColorStop(0, 'rgba(77,200,255,0.18)'); g.addColorStop(0.9, 'rgba(77,200,255,0.3)'); g.addColorStop(1, 'rgba(77,200,255,0)');
        ctx.fillStyle = g; ctx.fillRect(x - R, y - R, 2 * R, 2 * R);
      }
      const q = u * 0.8, n = SAUCER_N * q;
      ctx.drawImage(saucerSprite(performance.now() / 1000 * 1.5, 0, sk.saucer), Math.round(x - n / 2), Math.round(y - n / 2), n, n);
    } else if (id === 'escadrille') {
      for (let i = 0; i < wings; i++) one(sk.wing, x + WING_POS[i][0] * u / 2 * spread, y + 5 * u + WING_POS[i][1] * u / 4, u);
      one(sk.ship, x, y, u);
    } else one(sk.ship, x, y, u);
    ctx.restore();
  }
  function drawModelShip(id, x, y, k = 1, ghost = false, sk = skinOf(id)) { paintModel(id, x, y, 2 * k, 2, ghost, 0.5, sk); }
  // Étincelle à quatre branches (honneur)
  function sparkle(x, y, s) {
    ctx.fillRect(x - s, y - 0.75, s * 2, 1.5);
    ctx.fillRect(x - 0.75, y - s, 1.5, s * 2);
  }
  function drawModels() {
    const now = performance.now() / 1000, pct = Math.round(HONOR_BONUS * 100), GOLD = '#ffd166';
    const pulse = 0.5 + 0.5 * Math.sin(now * 3.2);
    ctx.fillStyle = 'rgba(5,6,15,0.9)';
    ctx.fillRect(0, 0, W, H);
    text('MODÈLE', W / 2, 40, 18, '#ffffff', 'center', '800');
    const L = modelsLayout();
    if (L.msg) { // la phrase du modèle à l'honneur, dans un cartouche doré accroché sous sa case
      const r = L.msg;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(r.x, r.y); ctx.lineTo(r.x + r.w, r.y);
      ctx.lineTo(r.x + r.w, r.y + r.h - 10); ctx.quadraticCurveTo(r.x + r.w, r.y + r.h, r.x + r.w - 10, r.y + r.h);
      ctx.lineTo(r.x + 10, r.y + r.h); ctx.quadraticCurveTo(r.x, r.y + r.h, r.x, r.y + r.h - 10); ctx.closePath();
      const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      g.addColorStop(0, 'rgba(255,209,102,0.30)'); g.addColorStop(1, 'rgba(255,160,60,0.16)');
      ctx.fillStyle = g; ctx.fill();
      ctx.shadowColor = GOLD; ctx.shadowBlur = (6 + 8 * pulse) * scale;
      ctx.strokeStyle = GOLD; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.restore();
      r.lines.forEach((l, i) => text(l, W / 2, r.y + 8 + (HONOR_FS + 4) * (i + 0.5), HONOR_FS, '#ffe7a8', 'center', '700'));
    }
    for (const c of L.cards) {
      const m = c.m, r = c.r, own = modelOwned(m.id), cur = save.model === m.id && own, hon = save.honor === m.id && own;
      // Fond et cadre : or animé pour l'honneur, couleur du modèle pour le dernier choix, pointillés gris pour un modèle à acheter.
      ctx.save();
      roundRect(r.x, r.y, r.w, r.h, 12);
      if (hon) {
        const g = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
        g.addColorStop(0, 'rgba(255,209,102,0.30)'); g.addColorStop(0.55, 'rgba(255,209,102,0.12)'); g.addColorStop(1, 'rgba(255,160,60,0.24)');
        ctx.fillStyle = g;
      } else ctx.fillStyle = cur ? m.color + '1c' : own ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.02)';
      ctx.fill();
      if (hon) { ctx.shadowColor = GOLD; ctx.shadowBlur = (12 + 16 * pulse) * scale; }
      else if (cur) { ctx.shadowColor = m.color; ctx.shadowBlur = 8 * scale; }
      ctx.strokeStyle = hon ? GOLD : cur ? m.color : own ? m.color + '55' : 'rgba(255,255,255,0.14)';
      ctx.lineWidth = hon ? 2.5 : cur ? 2 : 1;
      if (!own) ctx.setLineDash([5, 4]);
      ctx.stroke();
      if (hon) { // reflet oblique qui balaie la case
        ctx.shadowBlur = 0;
        ctx.clip();
        const sx = r.x - 60 + ((now * 110) % (r.w + 200));
        const sg = ctx.createLinearGradient(sx - 30, 0, sx + 30, 0);
        sg.addColorStop(0, 'rgba(255,240,200,0)'); sg.addColorStop(0.5, 'rgba(255,240,200,0.14)'); sg.addColorStop(1, 'rgba(255,240,200,0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.moveTo(sx - 30 + 20, r.y); ctx.lineTo(sx + 30 + 20, r.y); ctx.lineTo(sx + 30 - 20, r.y + r.h); ctx.lineTo(sx - 30 - 20, r.y + r.h);
        ctx.fill();
      }
      ctx.restore();
      // Vaisseau, sur un socle lumineux (or à l'honneur)
      const zx = r.x + 48, zy = r.y + r.h / 2 - 2;
      if (own) {
        ctx.save();
        const rad = 34 + (hon ? 5 * pulse : 0);
        const rg = ctx.createRadialGradient(zx, zy, 2, zx, zy, rad);
        rg.addColorStop(0, hon ? 'rgba(255,209,102,0.5)' : m.color + '38'); rg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rg; ctx.fillRect(zx - rad, zy - rad, rad * 2, rad * 2);
        ctx.restore();
      }
      drawModelShip(m.id, zx, zy + (own ? Math.sin(now * 2 + r.y) * 2 : 0), 1.5, !own);
      if (hon) { // étincelles dorées qui tournent autour du vaisseau
        ctx.save();
        ctx.fillStyle = '#fff3c4'; ctx.shadowColor = GOLD; ctx.shadowBlur = 6 * scale;
        for (let i = 0; i < 4; i++) {
          const a = now * 1.2 + i * Math.PI / 2, tw = 0.5 + 0.5 * Math.sin(now * 5 + i * 1.7);
          ctx.globalAlpha = 0.4 + 0.6 * tw;
          sparkle(zx + Math.cos(a) * 33, zy + Math.sin(a) * 28, 1.5 + 2.5 * tw);
        }
        ctx.restore();
      }
      if (!own) { // cadenas sur la silhouette
        const lx = zx, ly = zy + 2;
        ctx.save();
        ctx.strokeStyle = 'rgba(255,90,110,0.85)'; ctx.fillStyle = 'rgba(255,90,110,0.85)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(lx, ly - 4, 5, Math.PI, 0); ctx.stroke();
        ctx.fillRect(lx - 7, ly - 4, 14, 11);
        ctx.fillStyle = '#05060f'; ctx.fillRect(lx - 1, ly, 2, 4);
        ctx.restore();
      }
      // Textes
      const tx = r.x + 92, tw = r.x + r.w - 12 - tx;
      text(m.name, tx, r.y + 22, 16, own ? m.color : 'rgba(255,255,255,0.35)', 'left', '800');
      if (cur && !hon) text('DERNIER CHOIX', r.x + r.w - 12, r.y + 22, 10, m.color, 'right', '800');
      const lines = wrap(m.desc, tw, 12, '500');
      const room = Math.max(1, Math.floor((r.h - 58) / 14)); // petits écrans : la fin est coupée (…), un chevron la déplie
      if (lines.length > room) lines[room - 1] = fit(lines.slice(room - 1).join(' '), tw - 34, 12, '500');
      lines.slice(0, room).forEach((l, k) => text(l, tx, r.y + 42 + k * 14, 12, own ? 'rgba(255,255,255,0.78)' : 'rgba(255,255,255,0.32)', 'left', '500'));
      if (c.tog) { // chevron : vers le bas pour déplier, vers le haut pour replier
        const t = c.tog, cx = t.x + t.w / 2, cy = t.y + t.h / 2, d = t.open ? -1 : 1;
        ctx.save();
        roundRect(t.x + 4, t.y + 3, t.w - 8, t.h - 6, 8);
        ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fill();
        ctx.strokeStyle = own ? m.color : 'rgba(255,255,255,0.4)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(cx - 5, cy - 2.5 * d); ctx.lineTo(cx, cy + 2.5 * d); ctx.lineTo(cx + 5, cy - 2.5 * d); ctx.stroke();
        ctx.restore();
      }
      const by = r.y + r.h - 14;
      if (!own) {
        text(unlockInfo(m.id).short, tx, by, 11, 'rgba(255,90,110,0.85)', 'left', '800');
      } else {
        const line = META.find((x) => x.id === m.line);
        text(`${line.name} ${metaLvl(line.id)}/${line.costs.length}`, tx, by, 11, 'rgba(255,255,255,0.5)', 'left', '700');
        if (cur && hon) text('DERNIER CHOIX', r.x + r.w - 12, by, 10, m.color, 'right', '800');
      }
      if (hon) { // ruban « À L'HONNEUR » à cheval sur le haut de la case
        const label = `SURPRIME +${pct} %`;
        setFont(11, '800', label);
        const bw = Math.ceil(ctx.measureText(label).width) + 34, bh = 20, bx = r.x + r.w - bw - 14, byy = r.y - bh / 2;
        ctx.save();
        ctx.shadowColor = GOLD; ctx.shadowBlur = (8 + 10 * pulse) * scale;
        roundRect(bx, byy, bw, bh, bh / 2);
        const bg = ctx.createLinearGradient(bx, byy, bx, byy + bh);
        bg.addColorStop(0, '#ffeab0'); bg.addColorStop(1, '#ffb23e');
        ctx.fillStyle = bg; ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#1a1000';
        sparkle(bx + 11, byy + bh / 2, 3.5);
        ctx.restore();
        text(label, bx + bw / 2 + 5, byy + bh / 2 + 0.5, 11, '#1a1000', 'center', '800');
      }
    }
    text('Retour', W / 2, L.back.y + L.back.h / 2, 14, 'rgba(255,255,255,0.55)', 'center', '600');
  }

  // Fin de partie : au bout du jeu, on compte les fins par niveau (le niveau 3 se débloque à la première
  // fin en niveau 2 ou 3, et 3 fins proposent le niveau du dessus) ; plus de 10 défaites de suite
  // dans le monde 1 proposent le niveau du dessous. Un abandon ne compte pas.
  function trackDifficulty(cause, beta) {
    diffOffer = null;
    const ds = save.dstats, d = runDiff.n;
    if (beta) {
      ds.w1 = 0;
      ds.ends[d] = (ds.ends[d] || 0) + 1;
      if (d >= 2 && !ds.geek) { ds.geek = true; showToast('« Geek galactique » débloqué !'); }
      if (d < 3 && save.diff === d && ds.ends[d] % END_OFFER === 0) diffOffer = { from: d, to: d + 1, why: 'ends', n: ds.ends[d] };
    } else if (worldOf(wave) > 1) ds.w1 = 0;
    else if (cause !== 'Abandon') {
      ds.w1 += 1;
      if (ds.w1 > W1_LOSS_OFFER && d > 1 && save.diff === d) { diffOffer = { from: d, to: d - 1, why: 'losses', n: ds.w1 }; ds.w1 = 0; }
    }
    writeSave();
  }

  // Phrase de suggestion selon le changement proposé (niveau de départ > niveau proposé).
  const OFFER_PITCH = {
    '2>1': 'Les enfants s\'en sortent très bien avec celui-ci :',
    '3>2': 'Aucune honte à retrouver son canapé :',
    '1>2': 'Vous pouvez enlever les moufles :',
    '2>3': 'Les boss ont une revanche à prendre :',
  };
  function offerLayout() {
    const w = Math.min(W - 40, 330), h = 360;
    const panel = { x: (W - w) / 2, y: Math.max(20, (H - h) / 2), w, h };
    return {
      panel,
      yes: { x: panel.x + 20, y: panel.y + h - 118, w: w - 40, h: 46 },
      no: { x: panel.x + 20, y: panel.y + h - 60, w: w - 40, h: 42 },
    };
  }

  function offerTap(p) {
    const D = offerLayout(), o = diffOffer;
    if (inRect(p, D.yes)) {
      setDifficulty(o.to);
      sfx('buy');
      showToast(`Niveau : ${DIFFS[o.to].name}`);
      diffOffer = null;
    } else if (inRect(p, D.no)) { sfx('click'); diffOffer = null; }
  }

  function drawOffer() {
    const o = diffOffer, d = DIFFS[o.to], D = offerLayout(), P = D.panel, cx = W / 2;
    ctx.fillStyle = 'rgba(5,6,15,0.82)';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    roundRect(P.x, P.y, P.w, P.h, 14);
    ctx.fillStyle = '#0d0f1f';
    ctx.fill();
    ctx.shadowColor = d.color; ctx.shadowBlur = 14 * scale;
    ctx.strokeStyle = d.color; ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
    const down = o.why === 'losses';
    text(down ? 'UN COUP DE POUCE ?' : 'TROP FACILE ?', cx, P.y + 30, 15, d.color, 'center', '800');
    // Pourquoi (trop dur, trop facile), puis la suggestion, propre au niveau d'arrivée.
    const why = down ? `Le monde 1 vous a battu ${o.n} fois de suite.` : `Vous avez atteint ${o.n} fois le bout du jeu.`;
    const pitch = OFFER_PITCH[o.from + '>' + o.to] || 'Essayez plutôt :';
    let y = P.y + 62;
    for (const l of wrap(why, P.w - 40, 13, '600')) { text(l, cx, y, 13, '#ffffff', 'center', '600'); y += 18; }
    y += 4;
    for (const l of wrap(pitch, P.w - 40, 13, '600')) { text(l, cx, y, 13, 'rgba(255,255,255,0.75)', 'center', '600'); y += 18; }
    y += 8;
    for (const l of wrap(d.name, P.w - 40, 16, '800')) { text(l, cx, y, 16, d.color, 'center', '800'); y += 20; }
    y += 2;
    for (const l of wrap(d.desc, P.w - 40, 12, '500').slice(0, 4)) { text(l, cx, y, 12, 'rgba(255,255,255,0.6)', 'center', '500'); y += 15; }
    button(D.yes, down ? 'OUI, ON SOUFFLE' : 'OUI, J\'Y VAIS', 14, d.color, '#05060f');
    button(D.no, 'NON, JE RESTE', 13, 'rgba(255,255,255,0.08)', '#ffffff');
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
      save = saveFrom(data.save, data.runs);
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
  // Mondes : 10 vagues, d'un boss au suivant (mini-boss en vague 5 du monde). Chaque monde a son décor.
  // ---------------------------------------------------------------------------
  const worldOf = (w) => Math.floor((w - 1) / 10) + 1;
  const WORLD_HUES = [215, 275, 168, 25, 325, 350];
  const WORLD_TITLES = { 1: 'LA LISIÈRE', 2: 'LES DÉCOMBRES', 3: 'LE LÉVIATHAN', 4: 'L\'ANNEAU', 5: 'L\'HORIZON DES ÉVÉNEMENTS' };
  // Une ligne sous le nom du monde : elle sous-entend, elle n'annonce pas (le trou noir du 4 se découvre).
  const WORLD_LINES = {
    1: 'Ici, rien ne vous arrivera. Plus loin, si.',
    2: 'Ce qui reste d\'un monde. Pas grand-chose.',
    3: 'Il a déjà mangé. Ses locataires aussi.',
    4: 'Les mineurs sont partis en hâte. Les machines, non.',
    5: 'Ici, même le temps hésite.',
  };
  // Un titre trop long pour une ligne passe sur deux, coupé au premier espace (L'HORIZON / DES ÉVÉNEMENTS).
  const worldTitleLines = (t) => (t.length > 16 && t.includes(' ') ? [t.slice(0, t.indexOf(' ')), t.slice(t.indexOf(' ') + 1)] : [t]);
  const nebula = { cur: null, prev: null, fade: 0, world: 0, y: 0, grid: null, gridLine: null, horizon: 0 };

  // ---------------------------------------------------------------------------
  // Rendu « néon pixel » : le monde est dessiné dans des calques basse résolution
  // (1 pixel = 2 unités logiques), agrandis sans lissage. Un halo additif (bloom,
  // obtenu par réductions successives du premier plan) et une trame CRT s'ajoutent.
  // ---------------------------------------------------------------------------
  const PW = W / 2;
  let PH = 320;
  const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const layer = { bg: null, fg: null, blur: [] };
  // Qualité adaptative : si le téléphone peine (moins de ~40 images/s), on allège le halo et la trame.
  const perf = { quality: 1, sum: 0, n: 0 };
  // Test de fluidité sur téléphone, par l'adresse du jeu (sans console) :
  //   ?fond=0 coupe le fond du monde 4 (anneau, trou noir, disque, matière aspirée) ;
  //   ?boss=torchere va droit au boss (mode dieu), avec &modele=escadrille et &arme=glace au besoin (canon, secondaire, escorte) ;
  //   ?fps=1 seul affiche le compteur, qui s'affiche aussi dès que fond ou boss est donné ;
  //   ?passage=5 (ou #passage) joue le passage vers le monde 5 (la géante avalée), avec &modele=… au besoin ;
  //   #torchere = ?boss=torchere (une page hébergée ailleurs, comme un artifact, ne transmet que le #).
  const urlTest = (() => {
    try {
      const q = new URLSearchParams(location.search), h = location.hash.slice(1);
      return { fond: q.get('fond') !== '0', boss: q.get('boss') || (h === 'torchere' || h === 'ouroboros' ? h : h === 'boost' || h === 'vrai' || h === 'horizon' || h === 'fin' ? 'ouroboros' : null), fin: q.has('fin') || h === 'fin', vrai: q.has('vrai') || h === 'vrai', horizon: q.has('horizon') || h === 'horizon', modele: q.get('modele'), arme: q.get('arme'), boost: q.has('boost') || h === 'boost' || h === 'vrai', passage: q.has('passage') || h === 'passage', fps: q.has('fps') || q.has('fond') || q.has('boss') || h === 'torchere' || h === 'ouroboros' || h === 'boost' };
    } catch (e) { return { fond: true, fps: false }; }
  })();
  // Compteur d'images (test) : sur la dernière seconde, images/s, pire image, images de plus de 20 ms (sauts visibles).
  const fpsMeter = { t: 0, n: 0, worst: 0, slow: 0, shown: null };
  function trackFps(dtMs) {
    if (dtMs > 500) return; // onglet en arrière-plan
    const m = fpsMeter;
    m.t += dtMs; m.n += 1; m.worst = Math.max(m.worst, dtMs); if (dtMs > 20) m.slow += 1;
    if (m.t >= 1000) { m.shown = { fps: Math.round(m.n * 1000 / m.t), worst: Math.round(m.worst), slow: m.slow }; m.t = 0; m.n = 0; m.worst = 0; m.slow = 0; }
  }
  function drawFps() {
    const m = fpsMeter.shown;
    const line = (m ? m.fps + ' img/s · pire ' + m.worst + ' ms · sauts ' + m.slow : '…') + (urlTest.fond ? '' : ' · SANS FOND') + (perf.quality ? '' : ' · QUALITÉ RÉDUITE');
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(0, H - 20, W, 20);
    text(line, W / 2, H - 10, 11, m && m.fps < 55 ? '#ff6a6a' : '#7dff9a', 'center', '700');
  }
  function trackFrame(dtMs) {
    if (perf.quality === 0 || dtMs > 200) return;
    perf.sum += dtMs; perf.n += 1;
    if (perf.n >= 180) {
      if (perf.sum / perf.n > 25) perf.quality = 0;
      perf.sum = 0; perf.n = 0;
    }
  }
  let bx = null, fx = null; // contextes du fond et du premier plan
  let overX = null; // calque d'un boss en surcharge (recoloré)
  let scanPattern = null;

  // Palette néon (les lettres servent dans les sprites ci-dessous)
  const NP = {
    c: '#3af2ff', C: '#0a86b8', w: '#ffffff', m: '#ff3fa4', M: '#9a1e66', r: '#ff3d6e', R: '#8e1438',
    o: '#ff9a1e', O: '#a84a08', y: '#ffe14d', v: '#c07bff', V: '#5a2aa0', g: '#5dff8a', G: '#1e8a44',
    k: '#14061c', p: '#ffd0e6', b: '#8ec5ff', B: '#2a5aa0', t: '#3affc2', d: '#2a1530', e: '#17472a',
    Y: '#8a6a10', i: '#8a96ff', I: '#2c348a', // monde 2 : rayures du Mineur, indigo du Gardien
    n: '#e6dcc2', N: '#8c7d62', a: '#ffb02e', A: '#8a5410', // monde 3 : os, ambre des ouvrières
    h: '#7dff9b', H: '#1e7a3e', // L'Hydre (Escadrille) : vert et son ombre
    D: '#5a2a0c', L: '#d98a45', q: '#b3123a', // skin de Noël : contour, pain d'épice, bouton en bonbon
  };
  const RECOLOR = {
    violet: { r: 'v', R: 'V' }, // Essaims du monde 2
    ambre: { r: 'a', R: 'A' },  // Essaims du monde 3 : les ouvrières de la Reine
    // Gelé (Glace) : tout vire au bleu glacier
    ice: { r: 'b', R: 'B', m: 'b', M: 'B', o: 'b', O: 'B', y: 'w', Y: 'B', v: 'b', V: 'B', p: 'w', g: 'b', G: 'B', i: 'b', I: 'B', t: 'b', n: 'w', N: 'B', a: 'b', A: 'B' },
    // Drones d'escorte aux couleurs de leur famille
    plasma: { b: 'o' }, glace: { b: 'c' }, foudre: { b: 'y' }, laser: { b: 'g' },
  };
  const BURN = { r: 'o', R: 'O', p: 'y', v: 'o', V: 'O', m: 'o', M: 'O', a: 'y', A: 'O' }; // ennemi en feu
  const STAR_COLORS = ['#262c52', '#46518a', '#8f9ee0'];
  const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

  // Chaque vaisseau a sa personnalité : Lance (le héros), Essaim (l'insecte à l'œil unique),
  // Frelon (le fou furieux aux yeux en colère), Sentinelle (le sniper à l'iris qui vise).
  const ESSAIM_BODY = [
    '....rRrRr....',
    '...rwwwwwr...',
    '...rwwwwwr...',
    '...rwwwwwr...',
    '....rwwwr....',
    '...r.rrr.r...',
    '...rr...rr...'];
  const SPRITES = {
    // Gagarine Y-1 (v3.0.3) : chasseur à aile delta et petit empennage, verrière blanche, arête rose, bouts d'aile roses.
    lance: [
      '.......w.......',
      '......cwc......',
      '......cCc......',
      '......cCc......',
      '.....cCwCc.....',
      '.....cCwCc.....',
      '....ccCmCcc....',
      '...cCCCmCCCc...',
      '..cCCCCmCCCCc..',
      '.cCCCCCmCCCCCc.',
      'mcccccCmCcccccm',
      '....ccCmCcc....',
      '...cCCc.cCCc...',
      '...m.cc.cc.m...'],
    // L'Hydre (modèle Escadrille), v3.0.1 : aile en flèche inversée, dont les pointes se tendent vers l'avant comme deux cous,
    // un feu jaune au bout ; ses ailiers, la même aile en petit.
    chevron: [
      '........w........',
      '.......hwh.......',
      'y......hyh......y',
      'hh.....hHh.....hh',
      '.hh...hHwHh...hh.',
      '.hHh..hHHHh..hHh.',
      '..hHh.hHyHh.hHh..',
      '..hHHhHHHHHhHHh..',
      '...hHHHeHeHHHh...',
      '....hHHHhHHHh....',
      '......hH.Hh......'],
    chevronAilier: [
      'y..w..y',
      'h.hyh.h',
      '.hhHhh.',
      '..hHh..'],
    // Skins (couleurs propres dans SHIP_PAL). Gagarine Y-1 « Fusée » (Vostok) : fusée d'autrefois, tôle grise, nez et ailerons rouges, un hublot.
    fusee: [
      '......w......',
      '.....rwr.....',
      '.....rRr.....',
      '....rRRRr....',
      '....oRRRo....',
      '....oOOOo....',
      '....oObOo....',
      '....oOOOo....',
      '...roOOOor...',
      '..rRoOOOoRr..',
      '.rRr.OOO.rRr.',
      'rRr..OOO..rRr',
      'rR..oO.Oo..Rr',
      'r...oo.oo...r'],
    // L'Hydre « Raie » : raie manta, deux cornes, longue queue à pointe jaune ; ses ailiers, de petites raies.
    raie: [
      '......s...s......',
      '......ss.ss......',
      '.......sws.......',
      '.....ssSySss.....',
      '...sssSSwSSsss...',
      '.sssSSSnSnSSSsss.',
      'ssSSSSSSSSSSSSSss',
      'yssSSSSSsSSSSSssy',
      '...sssSSSSSsss...',
      '......ssSss......',
      '........s........',
      '........s........',
      '........y........'],
    raieAilier: [
      '..s.s..',
      '.ssyss.',
      'ssSSSss',
      '...s...'],
    // Gagarine Y-1 « Petit Bonhomme » (Noël) : bonhomme en pain d'épice, sourire en glaçage, boutons en bonbon.
    bonhomme: [
      '.....DDDDD.....',
      '....DLLLLLD....',
      '....DLwLwLD....',
      '....DLLLLLD....',
      '....DLwwwLD....',
      '.....DLLLD.....',
      '.DDDDDLqLDDDDD.',
      'DLwLLLLLLLLLwLD',
      'DLwLLLLgLLLLwLD',
      '.DDDDLLLLLDDDD.',
      '....DLLqLLD....',
      '...DLLLDLLLD...',
      '..DwLwD.DwLwD..',
      '..DDDD...DDDD..'],
    // Gagarine Y-1 « Copie double » : avion en papier plié vu de dessus (fléchette), pli central, deux rabats du corps
    // et deux ailes ; papier quadrillé bleu pâle de cahier, aile gauche au jour, aile droite à l'ombre, marge rouge.
    papier: [
      '.......p.......',
      '.......q.......',
      '......oko......',
      '.....oqkQo.....',
      '.....oqkQo.....',
      '.....oqkQo.....',
      '....ofikjFo....',
      '...ogfqkQFho...',
      '...ogfqkQFho...',
      '...ofiikjjFo...',
      '..opfqqkQQFPo..',
      '.ompfqqkQQFPPo.',
      '.omgfiikjjFhho.',
      '.ompfqqkQQFPPo.',
      'oooooqqkQQooooo',
      '.....ookoo.....'],
    // L'Hydre « Vol d'oies » : oie sauvage ailes déployées vue de dessus (cou et tête noirs, joues blanches, dos gris-brun,
    // couvertures claires, croupion blanc), bouts d'ailes relevés pour laisser la place aux ailiers ; ses ailiers, de petites
    // oies : la formation fait un V migrateur.
    oie: [
      '........k........',
      '.......wkw.......',
      '.......wkw.......',
      '........k........',
      'dl......k......ld',
      'dbllll.lkl.llllbd',
      '.dbbbbllBllbbbbd.',
      '..dBBBbbBbbBBBd..',
      '......bbBbb......',
      '.......bBb.......',
      '.......wkw.......',
      '........k........'],
    oieAilier: [
      '...k...',
      '..wkw..',
      'dlbBbld',
      '.dbBbd.',
      '...k...'],
    essaimA: [ // ailes levées
      '.p.........p.',
      'ppR...r...Rpp',
      'pRRp.rRr.pRRp',
      '.pRRprRrpRRp.',
      '..ppRrrrRpp..', ...ESSAIM_BODY],
    essaimB: [ // ailes baissées
      '.............',
      '......r......',
      '.pp..rRr..pp.',
      'pRRpprRrppRRp',
      '.ppRRrrrRRpp.', ...ESSAIM_BODY],
    frelon: [
      'o.........o',
      'oo.......oo',
      '.oo.ooo.oo.',
      '.ow.ooo.wo.',
      '.owwooowwo.',
      '.oOwwowwOo.',
      '..oOOyOOo..',
      '...oyyyo...',
      '....oyo....',
      '.....o.....'],
    sentinelle: [
      '.....vvvvv.....',
      '...vvV...Vvv...',
      '..vV.......Vv..',
      '.vV..VVVVV..Vv.',
      '.v..VkkkkkV..v.',
      'v..V.kkkkk.V..v',
      'v..V.wwwww.V..v',
      'v..V.wwwww.V..v',
      'v..V.wwwww.V..v',
      'v..V..www..V..v',
      '.v..V.....V..v.',
      '.vV..VVVVV..Vv.',
      '..vV.......Vv..',
      '...vvV...Vvv...',
      '.....vvvvv.....'],
    gem: ['.g.', 'gwg', 'gGg', 'gGg', '.G.'],
    gemB: ['..g..', '.gwg.', 'gwggg', 'ggggg', 'gGgGg', '.gGg.', '..G..'],
    orb: ['..b..', '.bwb.', 'bwwwb', '.bwb.', '..b..'],
    ebul: ['.mmm.', 'mmwmm', 'mwwwm', 'mmwmm', '.mmm.'],
    ebulL: ['..mmm..', '.mmwmm.', 'mmwwwmm', 'mwwwwwm', 'mmwwwmm', '.mmwmm.', '..mmm..'],
    heart: ['.mm.mm.', 'mwmmmmm', 'mmmmmmm', '.mmmmm.', '..mmm..', '...m...'],
    heartE: ['.dd.dd.', 'd.dd..d', 'd.....d', '.d...d.', '..d.d..', '...d...'],
    // Monde 2
    grappe: [ // l'Amas : trois cellules, un œil chacune
      '.......mmm.......',
      '......mwwwm......',
      '.....mwwwwwm.....',
      '.....mwwwwwm.....',
      '.....mwwwwwm.....',
      '...mmmmwwwmmmm...',
      '..mwwwmmmmmwwwm..',
      '.mwwwwwmMmwwwwwm.',
      '.mwwwwwmMmwwwwwm.',
      '.mwwwwwm.mwwwwwm.',
      '..mwwwm...mwwwm..',
      '...mmm.....mmm...'],
    shard: ['.mmm.', 'mwwwm', 'mwwwm', 'mwwwm', '.mmm.'],
    mineur: [ // la Barge : coque rayée, visière qui scrute
      '....yyyyyyyyyyy....',
      '..yykykykykykykyy..',
      '.yYYYYYYYYYYYYYYYy.',
      'yYYwwwwwwwwwwwwwYYy',
      'yYYwwwwwwwwwwwwwYYy',
      '.yYYYYYYYYYYYYYYYy.',
      '..yyyyyY...Yyyyyy..',
      '....yY.......Yy....',
      '....y.........y....'],
    mine: ['y..y..y', '.yyyyy.', '.ykkky.', 'yykkkyy', '.ykkky.', '.yyyyy.', 'y..y..y'],
    gardien: [ // l'Anneau : halo au-dessus, émetteurs turquoise
      '.....iiiiiii.....',
      '...ii.......ii...',
      '.................',
      '......IIIII......',
      '....IIiiiiiII....',
      '...Iii.....iiI...',
      '..Iii.wwwww.iiI..',
      'ttIi.wwwwwww.iItt',
      '..Iii.wwwww.iiI..',
      '...Iii.....iiI...',
      '....IIiiiiiII....',
      '......IIIII......'],
    // Monde 3
    suceuse: [ // la Lamproie : bouche ronde garnie de dents, tête vers le haut
      '...rrrrr...',
      '..rwRwRwr..',
      '.rwRkkkRwr.',
      '.rRkkkkkRr.',
      '.rwRkkkRwr.',
      '..rrwRwrr..',
      '.rRRrrrRRr.',
      '.rR.RrR.Rr.',
      '.rRRRRRRRr.',
      '..rRRRRRr..',
      '...rRRRr...'],
    suceuseD: [ // la même, tête vers le bas (plongée)
      '...rRRRr...',
      '..rRRRRRr..',
      '.rRRRRRRRr.',
      '.rR.RrR.Rr.',
      '.rRRrrrRRr.',
      '..rrwRwrr..',
      '.rwRkkkRwr.',
      '.rRkkkkkRr.',
      '.rwRkkkRwr.',
      '..rwRwRwr..',
      '...rrrrr...'],
    sardH: ['M...mmmm..', 'MMmmmmmmwm', 'MMpppppppm', 'M...pppp..'], // sardine vers la droite
    sardD: ['MM......', 'MM.m....', '..mmm...', '..pmmm..', '...pmmw.', '....pmmm', '.....pm.', '........'], // en diagonale
    nautile: [ // coquille enroulée et rayée, ouverture en bas
      '.....wwwOwwn.....',
      '....wOnnOnnOO....',
      '..wwnOnOOnOOnnn..',
      '..wOnOnOnnOnOOO..',
      '.wnOnnOnNNNOOnnN.',
      '.wnnOnnNnnnNnOON.',
      '.wOnnnNnnnnnNnnO.',
      '.wOOOnNnkNnnNOnN.',
      '.wnnnnNnkNnnNOOO.',
      '..nnnnnNNnnnNnNO.',
      '..nnnnnnnnnNOON..',
      '...nnnnnnnNnNO...',
      '.....NNNNNNN.....',
      '.................',
      '.................'],
    refl: ['.ooo.', 'oowoo', 'owwwo', 'oowoo', '.ooo.'], // tir renvoyé par le Nautile
  };
  // Couleurs propres à un sprite (skins), qui priment sur la palette NP.
  const SHIP_PAL = {
    fusee: { o: '#c9ced6', O: '#6b717c', r: '#e8343c', R: '#8a1420', b: '#7fd6ff', w: '#ffffff' }, // tôle grise, nez et ailerons rouges, un hublot
    raie: { s: '#7a8cff', S: '#232a8c', n: '#0c1040', w: '#ffffff', y: '#ffe14d' },
    // papier blanc cassé (au jour / à l'ombre), rabats du corps, plis, quadrillage bleu pâle, marge rouge, pli central
    papier: { p: '#faf6ec', P: '#dcd5c6', q: '#ece6d9', Q: '#c4bcac', i: '#b8cdea', j: '#93a7c4', f: '#a69e8e', F: '#8e8676',
      g: '#bdd4f2', h: '#9db4d6', m: '#e8343c', k: '#6e6878', o: '#7a7e92' },
    oie: { k: '#45454f', w: '#f4f4f0', l: '#dccfb6', b: '#8e7c66', B: '#5c4c3e', d: '#5a4c40' }, // cou noir, joues blanches, dos gris-brun
  };
  SHIP_PAL.raieAilier = SHIP_PAL.raie;
  SHIP_PAL.oieAilier = SHIP_PAL.oie;
  const spriteCache = new Map();
  function sprite(name, variant = '') {
    const key = name + '|' + variant;
    let c = spriteCache.get(key);
    if (c) return c;
    const rows = SPRITES[name];
    c = mkCanvas(rows[0].length, rows.length);
    const g = c.getContext('2d');
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const ch = row[i];
        if (ch === '.') continue;
        g.fillStyle = variant === 'flash' ? '#ffffff' : (SHIP_PAL[name] && SHIP_PAL[name][ch]) || NP[(variant === 'burn' && BURN[ch]) || (RECOLOR[variant] && RECOLOR[variant][ch]) || ch];
        g.fillRect(i, j, 1, 1);
      }
    });
    spriteCache.set(key, c);
    return c;
  }
  // Dessin des vaisseaux : réacteurs (colonne, largeur, ligne de départ ; par défaut sous le sprite ; couleurs du bout
  // vers la queue) et feux qui clignotent (pixels blancs une demi-période sur deux).
  // flash : hauteur (unités logiques, au-dessus du centre) de l'éclair du canon.
  const SHIP_FX = {
    lance: { flames: [{ x: 5, w: 2 }, { x: 8, w: 2 }], fire: ['#ffffff', '#ffe14d', '#ff3fa4', '#ff3fa4', '#9a1e66'], lights: [[0, 10], [14, 10]], flash: 19 },
    chevron: { flames: [{ x: 7, w: 1, y: 11 }, { x: 9, w: 1, y: 11 }], fire: ['#ffffff', '#ffe14d', '#5dff8a', '#5dff8a', '#1e8a44'], lights: [[0, 2], [16, 2]], flash: 11 },
    chevronAilier: { flames: [{ x: 3, w: 1, y: 4 }], fire: ['#ffffff', '#ffe14d', '#5dff8a', '#1e8a44'], lights: [] },
    fusee: { flames: [{ x: 4, w: 2 }, { x: 7, w: 2 }], fire: ['#ffffff', '#ffe14d', '#ff9a1e', '#ff9a1e', '#a84a08'], lights: [[0, 13], [12, 13]], flash: 19 },
    raie: { flames: [{ x: 7, w: 1, y: 10 }, { x: 9, w: 1, y: 10 }], fire: ['#ffffff', '#ffe14d', '#7a8cff', '#7a8cff', '#232a8c'], lights: [[0, 7], [16, 7]], flash: 13 },
    bonhomme: { flames: [{ x: 3, w: 2 }, { x: 10, w: 2 }], fire: ['#ffffff', '#ffe14d', '#ff9a1e', '#ff9a1e', '#a84a08'], lights: [], flash: 19 },
    raieAilier: { flames: [{ x: 3, w: 1, y: 4 }], fire: ['#ffffff', '#ffe14d', '#7a8cff', '#232a8c'], lights: [] },
    papier: { flames: [{ x: 7, w: 1 }], fire: ['#ffffff', '#ffe14d', '#ff9a1e', '#a84a08'], lights: [], flash: 21 }, // une petite flamme sous le pli
    oie: { flames: [{ x: 8, w: 1 }], fire: ['#ffffff', '#ffe14d', '#ff9a1e', '#a84a08'], lights: [], flash: 12 },
    oieAilier: { flames: [{ x: 3, w: 1, y: 5 }], fire: ['#ffffff', '#ffe14d', '#ff9a1e'], lights: [] },
  };
  // Vaisseau en sprite sur n'importe quel contexte g : coin haut-gauche (ox, oy), u = taille d'un pixel du sprite.
  function paintShip(g, name, ox, oy, u, flames = true, variant = '') {
    const s = sprite(name, variant), d = SHIP_FX[name];
    if (flames) for (const f of d.flames) {
      const len = Math.max(1, d.fire.length - 3 + Math.floor(Math.random() * 3)), y0 = f.y != null ? f.y : s.height;
      for (let i = 0; i < len; i++) { g.fillStyle = d.fire[i]; g.fillRect(ox + f.x * u, oy + (y0 + i) * u, f.w * u, u); }
    }
    g.drawImage(s, ox, oy, s.width * u, s.height * u);
    if (flames && Math.floor(performance.now() / 320) % 2) {
      g.fillStyle = '#ffffff';
      for (const [lx, ly] of d.lights) g.fillRect(ox + lx * u, oy + ly * u, u, u);
    }
  }
  // Trompe-la-mort (modèle Frôleur) : soucoupe vue du dessus, rose et bleu, de SAUCER_N pixels de côté.
  // Tête de mort blanche sous une coupole sombre cerclée de bleu, tournée vers l'avant ; quatre feux sur la jante sombre,
  // qui tournent d'autant plus vite que l'Adrénaline monte (player.spin) et laissent une traînée bleue.
  const SAUCER_N = 19;
  const SAUCER_COL = { n: '#280a26', a: '#73305f', c: '#381730', A: '#ff6bd5', B: '#4dc8ff', b: '#a6e4ff', w: '#ffffff' };
  // Plan du sprite, une lettre par pixel (couleurs de SAUCER_COL) ; r : jante sombre où tournent les feux.
  const SAUCER_MAP = [
    '.......nnnnn.......',
    '.....nnAAAAAnn.....',
    '...nnAArrrrrAAnn...',
    '..nAArrrrrrrrrAAn..',
    '..nArrrBBBBBrrrAn..',
    '.nArrrBcccccBrrrAn.',
    '.nArrBbcwwwccBrrAn.',
    'nArrBccwwwwwccBrrAn',
    'nArrBcwwwwwwwcBrrAn',
    'nArrBcwccwccwcBrrAn',
    'nArrBcwccwccwcBrrAn',
    'nArrBccwwcwwccBrrAn',
    '.nArrBccwcwccBrrAn.',
    '.nArrrBcccccBrrrAn.',
    '..nArrrBBBBBrrrAn..',
    '..nAArrrrrrrrrAAn..',
    '...nnAArrrrrAAnn...',
    '.....nnAAAAAnn.....',
    '.......nnnnn.......',
  ];
  // Skin « Trompe-l'œil » (Hublots) : un œuf au plat. Jaune d'ambre au centre, blanc crème tout autour, où huit hublots
  // font de petites bulles ; deux feux les allument tour à tour et laissent derrière eux des bulles dorées, d'autant plus
  // nombreuses que l'Adrénaline monte. Bord grillé brun : le blanc reste net sous la lueur du jeu et sur son halo bleu.
  const HUBLOTS_MAP = [
    '.......nnnnn.......',
    '.....nnAAAAAnn.....',
    '...nnAAaaaaaAAnn...',
    '..nAAaaarrraaaAAn..',
    '..nArraaaaaaarrAn..',
    '.nAarraAAAAAarraAn.',
    '.nAaaaAABBBAAaaaAn.',
    'nAaaaAAwwbbBAAaaaAn',
    'nAaraABwbBBBBAaraAn',
    'nAaraABbBBBBBAaraAn',
    'nAaraABbBBBBBAaraAn',
    'nAaaaAABBBBBAAaaaAn',
    '.nAaaaAABBBAAaaaAn.',
    '.nAarraAAAAAarraAn.',
    '..nArraaaaaaarrAn..',
    '..nAAaaarrraaaAAn..',
    '...nnAAaaaaaAAnn...',
    '.....nnAAAAAnn.....',
    '.......nnnnn.......',
  ];
  // Skin « Face B » (Vinyle) : disque noir vu de dessus, tranche gris-bleu, deux sillons gris-bleu (r) où glissent deux
  // reflets opposés, plus vite avec l'Adrénaline, étiquette orange percée au centre.
  const VINYLE_MAP = [
    '.......eeeee.......',
    '.....eevvrvvee.....',
    '...eevrrrrrrrvee...',
    '..evrrvvvvvvvrrve..',
    '..errvvrrrrrvvrre..',
    '.evrvrrvvvvvrrvrve.',
    '.ervvrvvooovvrvvre.',
    'evrvrvvoOOOovvrvrve',
    'evrvrvoOOOOOovrvrve',
    'errvrvoOOnOOovrvrre',
    'evrvrvoOOOOOovrvrve',
    'evrvrvvoOOOovvrvrve',
    '.ervvrvvooovvrvvre.',
    '.evrvrrvvvvvrrvrve.',
    '..errvvrrrrrvvrre..',
    '..evrrvvvvvvvrrve..',
    '...eevrrrrrrrvee...',
    '.....eevvrvvee.....',
    '.......eeeee.......',
  ];
  // Plans de soucoupe (skins de Trompe-la-mort) : lights feux sur le tour ; bulbs : nombre d'ampoules (0 : la jante entière
  // s'allume au passage d'un feu) ; off : couleur d'une case r éteinte ; trail : traînée à l'Adrénaline pleine (radians).
  const SAUCERS = {
    crane: { map: SAUCER_MAP, col: SAUCER_COL, lights: 4, bulbs: 0, off: 'a', trail: 0.95 },
    hublots: { map: HUBLOTS_MAP, lights: 2, bulbs: 8, off: 'A', trail: 2.1,
      col: { n: '#6a3e1a', A: '#ecdcb8', a: '#fbf4e6', B: '#ffb02e', b: '#ffe08a', w: '#ffffff' } },
    vinyle: { map: VINYLE_MAP, lights: 2, bulbs: 0, off: 'g', trail: 1.6,
      col: { e: '#7a869e', v: '#141420', g: '#3a4560', o: '#d0500c', O: '#ff7a1a', n: '#000000', B: '#7f8fb2', b: '#c8d4ec', w: '#ffffff' } },
  };
  function saucerSprite(phase, rush, id = 'crane') {
    const S = SAUCERS[id] || SAUCERS.crane;
    const Q = 2 * Math.PI / S.lights, q = Math.floor(((phase % Q) + Q) % Q / Q * 24); // un écart entre deux feux suffit
    const key = 'saucer|' + id + '|' + q + '|' + rush;
    let c = spriteCache.get(key);
    if (c) return c;
    const N = SAUCER_N, C = (N - 1) / 2, K = S.col, ph = q / 24 * Q, T = 2 * Math.PI, trail = rush / 5 * S.trail;
    const step = S.bulbs ? T / S.bulbs : 0, lit = step ? step / 2 : 0.24; // une ampoule s'allume en entier (angle arrondi)
    c = mkCanvas(N, N);
    const g = c.getContext('2d');
    S.map.forEach((row, y) => {
      for (let x = 0; x < N; x++) {
        let ch = row[x];
        if (ch === '.') continue;
        if (ch === 'r') { // feu, puis traînée derrière lui (sens horaire) quand l'Adrénaline monte
          let a = Math.atan2(y - C, x - C);
          if (step) a = Math.round(a / step) * step;
          ch = S.off;
          for (let k = 0; k < S.lights; k++) {
            const da = (((k * Q + ph - a) % T) + T) % T;
            if (da < lit || da > T - lit) { ch = 'w'; break; }
            if (da < trail) { ch = da < trail / 2 ? 'b' : 'B'; break; }
          }
        }
        g.fillStyle = K[ch]; g.fillRect(x, y, 1, 1);
      }
    });
    spriteCache.set(key, c);
    return c;
  }
  // Hauteur (unités logiques, sous le centre du vaisseau) où naissent les particules du réacteur : sous le dessin du modèle.
  // Skin de la partie en cours (lu au décollage, player.skin).
  const runSkin = () => SKIN_BY_ID[player.skin] || baseSkin(player.model);
  function exhaustY() {
    const sk = runSkin();
    return player.model === 'froleur' ? SAUCER_N + 1 : player.model === 'intercepteur' ? sprite(sk.ship).height + 1 : sprite(sk.ship).height + 2;
  }
  // Vaisseau du joueur ou d'un ailier sur le calque basse résolution, centré en (x, y) unités logiques.
  function drawShipFx(name, x, y, alpha = 1) {
    const hk = name === 'chevron' ? 'hydre' : name === 'chevronAilier' ? 'ailier' : '';
    if (hk && hdDraw(hk, Math.floor(performance.now() / 70) % 3, x / 2, y / 2, alpha)) return;
    const s = sprite(name);
    fx.globalAlpha = alpha;
    paintShip(fx, name, Math.round(x / 2 - s.width / 2), Math.round(y / 2 - s.height / 2), 1);
    fx.globalAlpha = 1;
  }
  // Halo de Trompe-la-mort : la zone de frôlement, constante, dessinée sous les tirs ennemis.
  // Halo : une zone par palier ouvert par Réflexes ; le cœur au bleu franc, l'anneau du milieu plus transparent, le bord à peine visible.
  const HALO_ALPHA = [[0.10, 0.17, 0.26], [0.06, 0.09, 0.12], [0.025, 0.045, 0.045]];
  function drawSaucerHalo() {
    const zones = grazeZones(metaLvl('reflexes')), R = grazeR(metaLvl('reflexes')) / 2;
    const M = R * zones[zones.length - 1][0], cx = player.x / 2, cy = player.y / 2;
    const g = fx.createRadialGradient(cx, cy, 0, cx, cy, M);
    zones.forEach(([k], i) => {
      const s0 = i ? R * zones[i - 1][0] / M + 0.005 : 0, e = R * k / M, [a0, a1, a2] = HALO_ALPHA[i];
      const last = i === zones.length - 1, c = (a) => `rgba(77,200,255,${a})`; // le calque lumineux du jeu l'avive
      g.addColorStop(s0, c(a0)); g.addColorStop(s0 + (e - s0) * 0.88, c(a1)); g.addColorStop(e * 0.97, c(a2)); g.addColorStop(e, c(last ? 0 : a2));
    });
    fx.fillStyle = g;
    fx.fillRect(cx - M, cy - M, M * 2, M * 2);
  }

  // Rotation exacte par quarts de tour (les sardines ont 8 directions : 2 dessins × 4 rotations).
  function rotated(name, variant, q) {
    if (!q) return sprite(name, variant);
    const key = name + '|' + variant + '|r' + q;
    let c = spriteCache.get(key);
    if (c) return c;
    const src = sprite(name, variant), sw = src.width, sh = src.height;
    c = mkCanvas(q % 2 ? sh : sw, q % 2 ? sw : sh);
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2); g.rotate(q * Math.PI / 2); g.drawImage(src, -sw / 2, -sh / 2);
    spriteCache.set(key, c);
    return c;
  }
  // Dessine un sprite centré sur (x, y) en unités logiques ; k = agrandissement.
  function blit(c, x, y, k = 1) {
    const ox = Math.round(x / 2 - c.width * k / 2), oy = Math.round(y / 2 - c.height * k / 2);
    fx.drawImage(c, ox, oy, c.width * k, c.height * k);
    return [ox, oy];
  }


  // ---------------------------------------------------------------------------
  // Graphismes HD (version d'essai) : sprites redessinés sur une grille ×3
  // (1 pixel = 2/3 d'unité), sur leur propre calque `layer.hd`, composé sous le premier plan.
  // ?hd=0 : graphismes d'origine, pour comparer.
  // ---------------------------------------------------------------------------
  const HD_URL = (() => { try { return new URLSearchParams(location.search).get('hd') !== '0'; } catch (e) { return true; } })();
  const hdOn = () => HD_URL && settings.graphics === 'hd'; // réglage « Graphismes » des Options
  const HD_K = 3;
  const HD_FILES = {
    gagarine: ['gagarine_f0', 'gagarine_f1', 'gagarine_f2'],
    hydre: ['hydre_f0', 'hydre_f1', 'hydre_f2'],
    ailier: ['ailier_f0', 'ailier_f1', 'ailier_f2'],
    essaim: ['essaim_up', 'essaim_down', 'essaim_blink'],
    frelon: ['frelon_f0', 'frelon_f1', 'frelon_f2'],
    sentinelle: ['sentinelle_f0', 'sentinelle_f1', 'sentinelle_f2', 'sentinelle_f3', 'sentinelle_charge'],
    meduse: ['meduse_f0', 'meduse_f1', 'meduse_f2', 'meduse_f3', 'meduse_f4', 'meduse_f5', 'meduse_visee'],
    cuirasse: ['cuirasse_repos', 'cuirasse_canons', 'cuirasse_bouche', 'cuirasse_tir', 'cuirasse_repos_rage', 'cuirasse_canons_rage', 'cuirasse_bouche_rage', 'cuirasse_tir_rage'],
  };
  // Tirs et pouvoirs (hd/tirs/) : trois images chacun (flamme, crépitement, pulsation).
  const HD_F3 = (n) => [0, 1, 2].map((f) => 'tirs/' + n + '_f' + f);
  for (const f of ['none', 'plasma', 'glace', 'foudre', 'laser']) HD_FILES['canon_' + f] = HD_F3('canon_' + f);
  for (const f of ['plasma', 'glace', 'foudre']) HD_FILES['missile_' + f] = HD_F3('missile_' + f);
  for (const f of ['base', 'plasma', 'glace', 'foudre', 'laser']) HD_FILES['drone_' + f] = HD_F3('drone_' + f);
  for (const k of ['ebul', 'ebulL', 'refl', 'shard']) HD_FILES[k] = HD_F3(k);
  HD_FILES.eventail = ['tirs/eventail'];
  // Monde 2 (hd/monde2/) : regards précalculés (9 directions de lookDir), clignements, quarts de tour des astéroïdes.
  const HD_L9 = (n, suf = '') => [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => 'monde2/' + n + '_l' + i + suf);
  HD_FILES.grappe = HD_L9('grappe').concat([0, 1, 2].map((c) => 'monde2/grappe_b' + c));
  HD_FILES.gardien = HD_L9('gardien', '_a0').concat(HD_L9('gardien', '_a1'));
  HD_FILES.mineur = [0, 1].flatMap((m) => [0, 1, 2].map((l) => 'monde2/mineur_m' + m + '_l' + l));
  HD_FILES.mine = ['monde2/mine_on', 'monde2/mine_off'];
  HD_FILES.essaim_violet = ['monde2/essaim_violet_up', 'monde2/essaim_violet_down', 'monde2/essaim_violet_blink'];
  // Monde 3 (hd/monde3/) : tête de la Lamproie (vers le haut / le bas, morsure × clignement) et ses anneaux, Banc en 8 directions,
  // Nautile fermé (8 positions du reflet qui balaie la coquille) puis ouvert (9 regards × 4 temps des tentacules), Essaim ambre.
  HD_FILES.lamproie = ['u', 'd'].flatMap((d) => [0, 1].flatMap((c) => [0, 1].map((b) => 'monde3/lamproie_h_' + d + '_c' + c + '_b' + b)));
  HD_FILES.lamproie_a = [0, 1, 2, 3, 4, 5].map((k) => 'monde3/lamproie_a' + k);
  HD_FILES.sardine = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => 'monde3/sardine_d' + i);
  HD_FILES.nautile = [0, 1, 2, 3, 4, 5, 6, 7].map((f) => 'monde3/nautile_ferme_' + f)
    .concat([0, 1, 2, 3, 4, 5, 6, 7, 8].flatMap((l) => [0, 1, 2, 3].map((t) => 'monde3/nautile_l' + l + '_t' + t)));
  HD_FILES.essaim_ambre = ['monde3/essaim_ambre_up', 'monde3/essaim_ambre_down', 'monde3/essaim_ambre_blink'];
  for (const z of ['small', 'medium', 'large']) for (const sh of [0, 1]) HD_FILES['rock_' + z + '_' + sh] = [0, 1, 2, 3].map((q) => 'monde2/rock_' + z + '_' + sh + '_q' + q);
  const hdLook = (x, y) => { const [dx, dy] = lookDir(x, y); return (dy + 1) * 3 + dx + 1; };
  // Point d'ancrage de chaque dessin (en pixels HD) : le centre du sprite d'origine (le centre de l'image s'il n'est pas donné).
  const HD_ANCHOR = { gagarine: [22.5, 21], hydre: [25.5, 16.5], ailier: [10.5, 6], essaim: [19.5, 18], frelon: [16.5, 21], sentinelle: [22.5, 22.5], meduse: [60.5, 39], cuirasse: [81, 56] };
  const hdImg = {};
  if (HD_URL) for (const [k, list] of Object.entries(HD_FILES)) hdImg[k] = list.map((f) => { const im = new Image(); im.src = 'hd/' + f + '.png'; return im; });
  let hdX = null, hdMainFx = null, hdUsed = false;
  const hdTintCache = new Map();
  // Le dessin HD ne vaut que sur le premier plan du jeu (pas dans la baie du hangar ni sur le calque de surcharge).
  function hdReady(key, i) {
    if (!hdOn() || !hdX || fx !== hdMainFx) return null;
    const im = hdImg[key] && hdImg[key][i];
    return im && im.complete && im.naturalWidth ? im : null;
  }
  const HD_TINTS = { flash: ['#ffffff', 0.7], ice: ['#7fd8ff', 0.45], burn: ['#ff8a2a', 0.4] };
  function hdTinted(key, i, im, variant) {
    const t = HD_TINTS[variant];
    if (!t) return im;
    const id = key + i + variant;
    let c = hdTintCache.get(id);
    if (!c) {
      c = mkCanvas(im.naturalWidth, im.naturalHeight);
      const g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      g.globalCompositeOperation = 'source-atop'; g.globalAlpha = t[1]; g.fillStyle = t[0]; g.fillRect(0, 0, c.width, c.height);
      hdTintCache.set(id, c);
    }
    return c;
  }
  // (x, y) en pixels du premier plan ; suit le décalage de la secousse d'écran.
  function hdDraw(key, i, x, y, alpha = 1, variant = '') {
    const im = hdReady(key, i);
    if (!im) return false;
    const [ax, ay] = HD_ANCHOR[key] || [im.naturalWidth / 2, im.naturalHeight / 2], m = fx.getTransform();
    hdX.globalAlpha = alpha * fx.globalAlpha;
    hdX.drawImage(hdTinted(key, i, im, variant), Math.round((x + m.e) * HD_K - ax), Math.round((y + m.f) * HD_K - ay));
    hdX.globalAlpha = 1;
    hdUsed = true;
    return true;
  }
  // Même chose, tourné de `ang` (0 : pointe vers le haut) autour du point (ax, ay) de l'image ; ay < 0 : centre.
  function hdDrawRot(key, i, x, y, ang, ay = -1, alpha = 1, variant = '') {
    if (Math.abs(ang) < 0.04) { const im = hdReady(key, i); if (!im) return false; if (ay >= 0) { HD_ANCHOR[key] = [im.naturalWidth / 2, ay]; } return hdDraw(key, i, x, y, alpha, variant); }
    const im = hdReady(key, i);
    if (!im) return false;
    const m = fx.getTransform(), c = hdTinted(key, i, im, variant);
    hdX.save();
    hdX.imageSmoothingEnabled = false;
    hdX.globalAlpha = alpha * fx.globalAlpha;
    hdX.translate(Math.round((x + m.e) * HD_K), Math.round((y + m.f) * HD_K));
    hdX.rotate(ang);
    hdX.drawImage(c, -Math.round(im.naturalWidth / 2), -Math.round(ay >= 0 ? ay : im.naturalHeight / 2));
    hdX.restore();
    hdUsed = true;
    return true;
  }
  const hdFrame = (ms) => Math.floor(performance.now() / ms) % 3;


  // ---------------------------------------------------------------------------
  // Fond HD du monde 1 (version d'essai) : nébuleuse, étoiles et grille sur la grille ×3, sous le calque du fond.
  // ?fondhd=1 : itération 1 ; ?fondhd=0 : fond d'origine.
  // ---------------------------------------------------------------------------
  const HD_BG = (() => { try { const v = new URLSearchParams(location.search).get('fondhd'); return v === '0' ? 0 : v === '1' ? 1 : 2; } catch (e) { return 2; } })();
  const hdBg = { key: '', on: false, neb: null, c: null, g: null };
  // Bruit de valeur qui se répète (période px × py cases) : f(x, y) dans [0, 1].
  function hdNoise(seed, px, py) {
    let sd = seed; const r = () => { sd = (sd * 9301 + 49297) % 233280; return sd / 233280; };
    const v = []; for (let i = 0; i < px * py; i++) v.push(r());
    const at = (i, j) => v[(((j % py) + py) % py) * px + (((i % px) + px) % px)];
    const sm = (t) => t * t * (3 - 2 * t);
    return (x, y) => {
      const i = Math.floor(x), j = Math.floor(y), u = sm(x - i), w = sm(y - j);
      const a = at(i, j) + (at(i + 1, j) - at(i, j)) * u, b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
      return a + (b - a) * w;
    };
  }
  function makeNebulaHD(it) {
    const K = HD_K, th = Math.ceil(PH / 4) * 4, Wd = PW * K, Th = th * K;
    const c = mkCanvas(Wd, Th), g = c.getContext('2d'), img = g.createImageData(Wd, Th), d = img.data;
    const hue = WORLD_HUES[0];
    let seed = 7919; const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const blobs = []; // mêmes nuages que le fond d'origine, à la même place
    for (let i = 0; i < 6; i++) blobs.push({ x: rnd() * Wd, y: rnd() * Th, r: (40 + rnd() * 75) * K, a: 0.7 + rnd() * 0.6 });
    const cy = Math.max(2, Math.round(Th / 160)); // périodes verticales du bruit : la tuile se raccorde
    const n1 = hdNoise(11, 6, cy * 2), n2 = hdNoise(23, 12, cy * 4), n3 = hdNoise(37, 24, cy * 8), nh = hdNoise(51, 4, cy), nd = hdNoise(73, 8, cy * 2);
    const fbm = (x, y) => n1(x * 6, y * cy * 2) * 0.5 + n2(x * 12, y * cy * 4) * 0.3 + n3(x * 24, y * cy * 8) * 0.2;
    const L1 = [null, hslRgb(hue, 0.55, 0.085), hslRgb(hue, 0.6, 0.115), hslRgb(hue + 8, 0.63, 0.145), hslRgb(hue + 16, 0.67, 0.18), hslRgb(hue + 25, 0.72, 0.225)];
    const pal2 = new Map();
    for (let y = 0; y < Th; y++) {
      for (let x = 0; x < Wd; x++) {
        let v = 0;
        for (const b of blobs) for (const dy of [-Th, 0, Th]) { const dd = Math.hypot(x - b.x, y - b.y - dy); if (dd < b.r) v += (1 - dd / b.r) * b.a; }
        const t = BAYER[y & 3][x & 3] / 16;
        let col = null;
        if (it === 1) {
          const q = v + (t - 0.5) * 0.28;
          const lvl = q > 1.5 ? 5 : q > 1.15 ? 4 : q > 0.8 ? 3 : q > 0.5 ? 2 : (q > 0.26 && ((x + y) & 1)) ? 1 : 0;
          col = L1[lvl];
        } else {
          const u = x / Wd, w = y / Th, f = fbm(u, w);
          let v2 = v * 0.9 + (f - 0.45) * 0.7 * Math.min(1, v + 0.15); // volutes de gaz, seulement dans les nuages
          const lane = 1 - Math.abs(2 * nd(u * 8, w * cy * 2) - 1); // filets de poussière, discrets
          if (lane > 0.97 && v > 0.9) v2 *= 0.9; // (les crêtes du bruit dessinaient des vers : presque rien)
          const q = Math.floor(Math.max(0, v2) * 4 + t * 0.95); // niveaux tramés
          if (q <= 0 || (q === 1 && ((x + y) & 1))) { d[(y * Wd + x) * 4 + 3] = 0; continue; }
          const lv = Math.min(q, 8), hs = Math.round((nh(u * 4, w * cy) - 0.5) * 4); // teinte : sarcelle → bleu → violet, par paliers
          const key = lv * 100 + hs;
          col = pal2.get(key);
          if (!col) {
            const hh = hue + hs * 14 + (lv >= 6 ? 25 : 0), l = Math.min(0.42, 0.06 + lv * 0.03 + (lv >= 7 ? 0.05 : 0)), sat = lv >= 7 ? 0.6 : 0.68;
            col = hslRgb(hh, sat, l); pal2.set(key, col);
          }
        }
        if (!col) continue;
        const i = (y * Wd + x) * 4; d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }
  function hdBgReady() {
    const key = PW + 'x' + PH + ':' + HD_BG;
    if (hdBg.key === key) return true;
    hdBg.key = key; hdBg.neb = makeNebulaHD(HD_BG); hdBg.gridY = -1;
    hdBg.c = mkCanvas(PW * HD_K, PH * HD_K); hdBg.g = hdBg.c.getContext('2d');
    return true;
  }
  const HD_STAR_C = ['#9fb4ff', '#ffffff', '#ffe3b0', '#bfe8ff'];
  // Dessine le fond du monde 1 dans hdBg.c ; rend false si le fond d'origine doit servir.
  function drawBackgroundHD() {
    hdBg.on = false;
    if (!hdOn() || !HD_BG || nebula.world !== 1 || nebula.fade > 0 || !nebula.grid) return false;
    hdBgReady();
    const g = hdBg.g, K = HD_K, Wd = PW * K, Hd = PH * K, now = performance.now();
    g.globalAlpha = 1; g.fillStyle = WORLD_BASE[1]; g.fillRect(0, 0, Wd, Hd);
    const neb = hdBg.neb, th = neb.height, oy = Math.floor((nebula.y / 2 * K) % th);
    for (let y = oy - th; y < Hd; y += th) g.drawImage(neb, 0, y);
    // Étoiles : trois plans ; en itération 2, couleurs, scintillement, croix de diffraction et traînée des plus proches
    for (const s of stars) {
      const x = Math.floor(s.x * Wd), y = Math.floor(s.y * Hd);
      if (s.hc === undefined) { s.hc = Math.floor(Math.random() * 4); s.ph = Math.random() * 6.3; s.cross = Math.random() < 0.3; }
      if (HD_BG === 1) {
        g.fillStyle = ['#46518a', '#8f9ee0', '#c8d2ff'][s.layer];
        if (s.layer === 0) g.fillRect(x, y, 1, 1); else if (s.layer === 1) g.fillRect(x, y, 2, 2);
        else { g.fillRect(x - 1, y, 3, 1); g.fillRect(x, y - 1, 1, 4); g.fillStyle = '#ffffff'; g.fillRect(x, y, 1, 1); }
        continue;
      }
      const tw = 0.65 + 0.35 * Math.sin(now / 420 + s.ph);
      if (s.layer === 0) { g.globalAlpha = 0.6 * tw; g.fillStyle = HD_STAR_C[s.hc]; g.fillRect(x, y, 1, 1); }
      else if (s.layer === 1) { g.globalAlpha = 0.9 * tw; g.fillStyle = HD_STAR_C[s.hc]; g.fillRect(x, y, 2, 2); g.globalAlpha = 0.3 * tw; g.fillRect(x - 1, y - 1, 4, 4); }
      else {
        g.globalAlpha = 0.35; g.fillStyle = HD_STAR_C[s.hc]; g.fillRect(x, y - 5, 1, 4); // filé de la vitesse
        g.globalAlpha = 0.9 * tw; g.fillRect(x - 1, y - 1, 4, 4);
        if (s.cross) { g.globalAlpha = 0.45 * tw; g.fillRect(x - 4, y, 3, 2); g.fillRect(x + 3, y, 3, 2); g.fillRect(x, y - 4, 2, 3); g.fillRect(x, y + 3, 2, 3); }
        g.globalAlpha = 1; g.fillStyle = '#ffffff'; g.fillRect(x, y, 2, 2);
      }
    }
    g.globalAlpha = 1;
    // Grille de perspective : lignes fuyantes fixes et lignes horizontales qui défilent
    const y0 = nebula.horizon * K, hue = WORLD_HUES[0], ph = (now / 5000) % 1;
    if (HD_BG >= 2) { // lueur de l'horizon
      const gr = g.createLinearGradient(0, y0 - 18, 0, y0 + 30);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.4, `hsla(${hue + 40},80%,45%,0.16)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, y0 - 18, Wd, 48);
      g.fillStyle = `hsla(${hue + 40},90%,70%,0.35)`; g.fillRect(0, y0, Wd, 1);
    }
    if (hdBg.gridY !== y0) { // lignes fuyantes et ligne horizontale, calculées une fois
      hdBg.gridY = y0;
      const gc = mkCanvas(Wd, Hd), gg = gc.getContext('2d');
      for (let i = -8; i <= 8; i++) {
        for (let t = 0; t <= 1; t += 0.0035) {
          const x = Math.round((PW / 2 + i * 9 * (1 - t) + i * 45 * t) * K), y = Math.round(y0 + (Hd - y0) * t);
          if ((x + y) & 1) continue;
          gg.fillStyle = HD_BG === 1 ? `hsl(${hue},58%,24%)` : `hsla(${hue + 10},${65 + 25 * t}%,${30 + 28 * t}%,${0.5 + 0.5 * t})`;
          gg.fillRect(x, y, 1, 1);
        }
      }
      hdBg.grid = gc;
      const lc = mkCanvas(Wd, 2), lg = lc.getContext('2d');
      lg.fillStyle = HD_BG === 1 ? `hsl(${hue},58%,24%)` : `hsl(${hue + 10},85%,50%)`;
      for (let x = 0; x < Wd; x += 2) lg.fillRect(x, 0, 1, 2);
      hdBg.line = lc;
    }
    g.drawImage(hdBg.grid, 0, 0);
    for (let k = 0; k < 8; k++) {
      const t = (k + ph) / 8, y = Math.round(y0 + (Hd - y0) * t ** 1.8), dep = t ** 1.8;
      g.globalAlpha = HD_BG === 1 ? 1 : 0.3 + 0.7 * dep;
      g.drawImage(hdBg.line, 0, 0, Wd, HD_BG >= 2 && dep > 0.55 ? 2 : 1, 0, y, Wd, HD_BG >= 2 && dep > 0.55 ? 2 : 1);
    }
    g.globalAlpha = 1;
    hdBg.on = true;
    return true;
  }

  const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const hexA = (h, a) => { const [r, g, b] = hexRgb(h); return `rgba(${r},${g},${b},${a})`; };
  function hslRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    const f = (n) => { const k = (n + h * 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
  }

  // Primitives pixel, en coordonnées basse résolution, sans anticrénelage.
  function pxLine(x0, y0, x1, y1, col, dash = 0, phase = 0) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, n = 0;
    fx.fillStyle = col;
    for (let guard = 0; guard < 2000; guard++) {
      if (!dash || (n + phase) % (dash * 2) < dash) fx.fillRect(x0, y0, 1, 1);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
      n++;
    }
  }
  function pxPoly(pts, col) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      pxLine(a[0], a[1], b[0], b[1], col);
    }
  }
  function pxFillPoly(pts, col) {
    let y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    fx.fillStyle = col;
    for (let y = Math.ceil(y0); y <= Math.floor(y1); y++) {
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.round(xs[k]), xb = Math.round(xs[k + 1]);
        if (xb > xa) fx.fillRect(xa, y, xb - xa, 1);
      }
    }
  }
  function pxEllipse(cx, cy, rx, ry, col) {
    fx.fillStyle = col;
    cx = Math.round(cx); cy = Math.round(cy);
    for (let y = -Math.floor(ry); y <= ry; y++) {
      const w = Math.floor(rx * Math.sqrt(Math.max(0, 1 - (y / ry) ** 2)));
      fx.fillRect(cx - w, cy + y, w * 2 + 1, 1);
    }
  }
  function pxCircle(cx, cy, r, col) { // contour, algorithme du point milieu
    cx = Math.round(cx); cy = Math.round(cy); r = Math.round(r);
    fx.fillStyle = col;
    let x = r, y = 0, err = 1 - r;
    while (x >= y) {
      fx.fillRect(cx + x, cy + y, 1, 1); fx.fillRect(cx + y, cy + x, 1, 1);
      fx.fillRect(cx - y, cy + x, 1, 1); fx.fillRect(cx - x, cy + y, 1, 1);
      fx.fillRect(cx - x, cy - y, 1, 1); fx.fillRect(cx - y, cy - x, 1, 1);
      fx.fillRect(cx + y, cy - x, 1, 1); fx.fillRect(cx + x, cy - y, 1, 1);
      y++;
      if (err < 0) err += 2 * y + 1; else { x--; err += 2 * (y - x) + 1; }
    }
  }

  // Calques, trame et polices : recréés à chaque redimensionnement.
  function setupLayers() {
    PH = Math.ceil(H / 2);
    layer.bg = mkCanvas(PW, PH); bx = layer.bg.getContext('2d');
    layer.fg = mkCanvas(PW, PH); fx = layer.fg.getContext('2d');
    layer.over = mkCanvas(PW, PH); overX = layer.over.getContext('2d');
    layer.ouro = mkCanvas(Math.ceil(PW * OURO_K), Math.ceil(PH * OURO_K)); ouroX = layer.ouro.getContext('2d'); // le serpent, sur sa grille
    layer.blur = [2, 4, 8].map((d) => {
      const c = mkCanvas(Math.ceil(PW / d), Math.ceil(PH / d));
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = true;
      return { c, g };
    });
    layer.hd = mkCanvas(PW * HD_K, PH * HD_K); hdX = layer.hd.getContext('2d'); hdMainFx = fx; // graphismes HD (essai)
    layer.vig = mkCanvas(PW, PH);
    const v = layer.vig.getContext('2d');
    const grd = v.createRadialGradient(PW / 2, PH / 2, PH * 0.25, PW / 2, PH / 2, PH * 0.75);
    grd.addColorStop(0, 'rgba(0,0,0,0)');
    grd.addColorStop(1, 'rgba(0,0,0,0.55)');
    v.fillStyle = grd;
    v.fillRect(0, 0, PW, PH);
    const sc = mkCanvas(1, 2);
    const s = sc.getContext('2d');
    s.fillStyle = 'rgba(0,0,0,0.16)';
    s.fillRect(0, 1, 1, 1);
    scanPattern = ctx.createPattern(sc, 'repeat');
    nebula.prev = null;
    nebula.cur = null;
    if (nebula.world) { const w = nebula.world; nebula.world = 0; setWorld(w); }
  }

  // Nébuleuse tramée (matrice de Bayer), une teinte par monde ; hauteur multiple de 4
  // et taches recopiées en haut et en bas pour un défilement sans couture.
  function makeNebula(world) {
    if (world === 2) return makeField();
    if (world === 3) return makeFlesh();
    if (world === 4) return mkCanvas(PW, 4); // monde 4 : le ciel est dessiné avec l'anneau (drawRing4)
    const th = Math.ceil(PH / 4) * 4;
    const c = mkCanvas(PW, th);
    const g = c.getContext('2d');
    const hue = WORLD_HUES[(world - 1) % WORLD_HUES.length];
    let seed = world * 7919;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const blobs = [];
    for (let i = 0; i < 6; i++) blobs.push({ x: rnd() * PW, y: rnd() * th, r: 40 + rnd() * 75, a: 0.7 + rnd() * 0.6 });
    const levels = [null, hslRgb(hue, 0.55, 0.09), hslRgb(hue, 0.62, 0.14), hslRgb(hue + 25, 0.7, 0.22)];
    const img = g.createImageData(PW, th);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < PW; x++) {
        let v = 0;
        for (const b of blobs) {
          for (const dy of [-th, 0, th]) {
            const d = Math.hypot(x - b.x, y - b.y - dy);
            if (d < b.r) v += (1 - d / b.r) * b.a;
          }
        }
        const t = BAYER[y & 3][x & 3] / 16;
        const lvl = v > 1.2 + t * 0.5 ? 3 : v > 0.65 + t * 0.5 ? 2 : (v > 0.25 + t * 0.45 && ((x + y) & 1)) ? 1 : 0;
        if (!lvl) continue;
        const i = (y * PW + x) * 4, col = levels[lvl];
        img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  // Grille de perspective (lignes fuyantes fixes, lignes horizontales qui défilent).
  function makeGrid(world) {
    const hue = WORLD_HUES[(world - 1) % WORLD_HUES.length];
    const col = `hsl(${hue},55%,19%)`;
    const c = mkCanvas(PW, PH);
    const g = c.getContext('2d');
    const y0 = Math.round(PH * 0.56);
    g.fillStyle = col;
    for (let i = -8; i <= 8; i++) {
      for (let t = 0; t <= 1; t += 0.01) {
        const x = Math.round(PW / 2 + i * 9 * (1 - t) + i * 45 * t), y = Math.round(y0 + (PH - y0) * t);
        if ((x + y) & 1) g.fillRect(x, y, 1, 1);
      }
    }
    const line = mkCanvas(PW, 1);
    const lg = line.getContext('2d');
    lg.fillStyle = col;
    for (let x = 0; x < PW; x += 2) lg.fillRect(x, 0, 1, 1);
    nebula.horizon = y0;
    nebula.gridLine = line;
    return c;
  }

  // Monde 2 : poussière tramée et petits cailloux lointains (couche lente)…
  function makeField() {
    const th = Math.ceil(PH / 4) * 4;
    const c = mkCanvas(PW, th), g = c.getContext('2d');
    let seed = 4242;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const blobs = [];
    for (let i = 0; i < 5; i++) blobs.push({ x: rnd() * PW, y: rnd() * th, r: 35 + rnd() * 60 });
    const dust = [hslRgb(12, 0.35, 0.07), hslRgb(24, 0.45, 0.11)];
    const img = g.createImageData(PW, th);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < PW; x++) {
        let v = 0;
        for (const b of blobs) for (const dy of [-th, 0, th]) { const d = Math.hypot(x - b.x, y - b.y - dy); if (d < b.r) v += 1 - d / b.r; }
        const t = BAYER[y & 3][x & 3] / 16;
        if (v < 0.35 + t * 0.6 || ((x + y) & 1)) continue;
        const col = dust[v > 0.9 ? 1 : 0], i = (y * PW + x) * 4;
        img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    for (let i = 0; i < 26; i++) {
      const r = makeRock(0.8 + rnd() * 1.6, 77 + i * 131, ROCK_BG_PAL), x = Math.floor(rnd() * PW), y = Math.floor(rnd() * th);
      for (const dy of [-th, 0, th]) g.drawImage(r, x, y + dy);
    }
    return c;
  }
  // … et rochers plus proches, sombres et sans halo pour ne pas être confondus avec les vrais (couche rapide).
  function makeRockLayer() {
    const th = Math.ceil(PH / 4) * 4;
    const c = mkCanvas(PW, th), g = c.getContext('2d');
    let seed = 991;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    for (let i = 0; i < 9; i++) {
      const r = makeRock(3 + rnd() * 6, 501 + i * 977, ROCK_BG_PAL), x = Math.floor(rnd() * PW) - r.width / 2, y = Math.floor(rnd() * th);
      for (const dy of [-th, 0, th]) g.drawImage(r, x, y + dy);
    }
    return c;
  }

  // Monde 3 : la colonne vertébrale du Léviathan sur la gauche, ses côtes qui s'incurvent au fond (couche plus rapide).
  // Os sombres et chauds, sur la chair (fond : voir « l'intérieur du Léviathan » plus bas).
  const BONE_BG = ['#1e0c0b', '#301b17', '#47302a', '#5e463c'];
  // Côte de fond : x et y (dans sa tuile) à la fraction s de sa longueur ; une côte toutes les 22 lignes.
  const RIB_SP = 22, RIB_SCROLL = 0.9; // défilement du fond de la colonne : nebula.y × 1,8 / 2
  const ribX = (s) => 22 + s * (PW - 34), ribY = (s) => 11 + s * s * 46 + Math.sin(s * 3) * 4;
  function makeSpine() {
    const sp = RIB_SP, th = sp * 10;
    const c = mkCanvas(PW, th), g = c.getContext('2d');
    const put = (x, y, col) => { g.fillStyle = col; for (const dy of [-th, 0, th]) g.fillRect(Math.round(x), Math.round(y + dy), 1, 1); };
    for (let j = 0; j < 10; j++) { // côtes d'abord, sous les vertèbres
      const y0 = j * sp + 11;
      for (let s = 0; s <= 1; s += 0.005) {
        const x = ribX(s), y = y0 - 11 + ribY(s), hw = 2.6 * (1 - s * 0.7);
        for (let k = -hw; k <= hw; k++) put(x, y + k, k < -hw + 1 ? BONE_BG[2] : BONE_BG[1]);
      }
    }
    for (let j = 0; j < 10; j++) { // vertèbres : corps en sablier, apophyses, disque sombre entre deux
      const y = j * sp;
      for (let yy = 4; yy < 19; yy++) {
        const pinch = 1 - 0.28 * Math.sin((yy - 4) / 15 * Math.PI), half = Math.round(7 * (1.18 - pinch * 0.45) + 1);
        for (let x = 15 - half; x <= 15 + half; x++) put(x, y + yy, yy < 6 || x === 15 - half ? BONE_BG[3] : yy > 16 || x === 15 + half ? BONE_BG[0] : BONE_BG[2]);
      }
      for (let x = 2; x < 6; x++) { put(x, y + 10, BONE_BG[2]); put(x, y + 11, BONE_BG[1]); }
      for (let x = 25; x < 31; x++) { put(x, y + 10 + (x - 25) * 0.25, BONE_BG[3]); put(x, y + 11 + (x - 25) * 0.25, BONE_BG[1]); }
      for (let x = 10; x < 21; x++) { put(x, y + 20, '#140506'); put(x, y + 21, BONE_BG[0]); }
    }
    return c;
  }

  // ----- Monde 3 : l'intérieur du Léviathan -----
  // Brume de chair rouge très sombre, la colonne vertébrale (couleur os sur chair) et, dans le décor :
  // des épaves de vaisseaux avalés (deux par vague) et des amas d'œufs, de plus en plus nombreux
  // et de plus en plus vivants à l'approche de la Reine. Tout reste dans le fond, sans halo.
  const FLESH = ['#160407', '#21070b', '#2e0b10', '#3e1016'];
  const VEIN = ['#2a0619', '#3b0b25'];
  // Battement : « poum-poum » toutes les 1,5 s (deux bosses), de 0 à ~1. Le fond s'éclaire à peine.
  const heartbeat = (t) => { const p = t % 1.5; return Math.exp(-(((p - 0.05) / 0.07) ** 2)) + 0.6 * Math.exp(-(((p - 0.33) / 0.08) ** 2)); };
  const seeded = (seed) => () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  function makeFlesh() {
    const th = 260;
    const c = mkCanvas(PW, th), g = c.getContext('2d');
    const rnd = seeded(5151);
    const blobs = [];
    for (let i = 0; i < 8; i++) blobs.push({ x: rnd() * PW, y: rnd() * th, r: 35 + rnd() * 70 });
    const img = g.createImageData(PW, th), cols = FLESH.map(hexRgb);
    const put = (x, y, col) => {
      x = Math.round(x); y = ((Math.round(y) % th) + th) % th;
      if (x < 0 || x >= PW) return;
      const i = (y * PW + x) * 4; img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
    };
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < PW; x++) {
        let v = 0;
        for (const b of blobs) for (const dy of [-th, 0, th]) { const d = Math.hypot(x - b.x, y - b.y - dy); if (d < b.r) v += 1 - d / b.r; }
        const t = BAYER[y & 3][x & 3] / 16;
        const l = v > 1.15 + t * 0.5 ? 3 : v > 0.6 + t * 0.5 ? 2 : v > 0.25 + t * 0.45 ? 1 : ((x + y) & 1) ? 0 : -1;
        if (l >= 0) put(x, y, cols[l]);
      }
    }
    // Veines : marches aléatoires qui se ramifient, raccordées en haut et en bas.
    const vc = VEIN.map(hexRgb);
    for (let k = 0; k < 5; k++) {
      let x = 30 + rnd() * (PW - 40), y = rnd() * th, dx = (rnd() - 0.5) * 0.6;
      const len = 60 + rnd() * 120;
      for (let s = 0; s < len; s++) {
        put(x, y, vc[s % 9 === 0 ? 1 : 0]);
        if (s < len * 0.4) put(x + 1, y, vc[0]);
        y += 1; x += dx + (rnd() - 0.5) * 0.9; dx = clamp(dx + (rnd() - 0.5) * 0.15, -0.6, 0.6);
        if (rnd() < 0.025) {
          let bx2 = x, by = y;
          const bd = rnd() < 0.5 ? -1 : 1;
          for (let j = 0; j < 10 + rnd() * 16; j++) { bx2 += bd * (0.6 + rnd() * 0.6); by += rnd() < 0.6 ? 1 : 0; put(bx2, by, vc[0]); }
        }
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  // Épaves : 8 modèles × 4 coques, retournées ou non, dessinées une fois à l'apparition.
  const WRECK_PALS = [
    { hull: '#3b3436', light: '#5a5052', dark: '#1d191a' }, // acier
    { hull: '#45362a', light: '#66523c', dark: '#211912' }, // ocre rouillé
    { hull: '#4a4848', light: '#6e6a66', dark: '#232121' }, // blanc passé
    { hull: '#2e3442', light: '#4a5466', dark: '#161a22' }, // bleu marine
  ];
  const WRECK_RUST = '#5e2a1c', WRECK_GLASS = '#16282c', WRECK_PANEL = '#202a40';
  const WRECK_KINDS = ['chasseur', 'cargo', 'capsule', 'navette', 'moteur', 'sonde', 'citerne', 'anneau'];
  function makeWreck(kind, seed, pal) {
    const rnd = seeded(seed), P = pal;
    const dims = { chasseur: [34, 32], cargo: [62, 26], capsule: [40, 30], navette: [34, 34], moteur: [30, 34], sonde: [44, 28], citerne: [40, 30], anneau: [46, 30] }[kind];
    const c = mkCanvas(dims[0], dims[1]), g = c.getContext('2d');
    const keep = fx; fx = g;
    const cut = (pts) => { g.globalCompositeOperation = 'destination-out'; pxFillPoly(pts, '#000'); g.globalCompositeOperation = 'source-over'; };
    const shape = (pts) => { pxFillPoly(pts, P.hull); pxPoly(pts, P.light); };
    let light;
    if (kind === 'chasseur') { // chasseur, aile droite arrachée, verrière éteinte
      shape([[17, 1], [21, 11], [31, 23], [29, 27], [21, 23], [19, 30], [15, 30], [13, 23], [5, 27], [3, 23], [13, 11]]);
      pxLine(17, 4, 17, 28, P.dark);
      pxEllipse(17, 11, 2, 3, WRECK_GLASS); P1(16, 10, '#2e4a50'); pxLine(16, 12, 18, 9, '#0c1618');
      cut([[21, 13], [34, 18], [34, 32], [22, 25]]);
      for (let y = 13; y < 26; y++) { const x = 21 + Math.round((y - 13) * 0.08 + rnd() * 2); P1(x, y, P.dark); if (rnd() < 0.4) P1(x + 1, y, WRECK_RUST); }
      pxLine(23, 16, 27, 14, P.light); pxLine(24, 19, 29, 19, P.hull);
      light = [4, 24];
    } else if (kind === 'cargo') { // cargo cassé en deux, membrures à nu
      shape([[3, 7], [8, 3], [56, 3], [60, 8], [60, 18], [56, 22], [8, 22], [3, 18]]);
      pxFillPoly([[38, 0], [47, 0], [48, 4], [37, 4]], P.light); pxLine(40, 1, 45, 1, WRECK_GLASS);
      for (let x = 10; x < 54; x += 7) pxLine(x, 5, x, 20, P.dark);
      for (const [x, w] of [[10, 9], [42, 10]]) { const r = [[x, 8], [x + w, 8], [x + w, 16], [x, 16]]; pxFillPoly(r, WRECK_RUST); pxPoly(r, P.dark); }
      for (let y = 6; y < 20; y += 4) { P1(1, y, P.dark); P1(2, y, WRECK_RUST); P1(1, y + 1, P.dark); }
      const gap = [];
      for (let y = 0; y <= 26; y += 2) gap.push([24 + rnd() * 3, y]);
      for (let y = 26; y >= 0; y -= 2) gap.push([30 + rnd() * 3, y]);
      cut(gap);
      for (let y = 5; y < 21; y += 3) pxLine(25, y, 31, y + 1, P.light);
      light = [58, 9];
    } else if (kind === 'capsule') { // module rond, bras de panneau solaire tordu
      pxEllipse(14, 15, 11, 11, P.hull); pxCircle(14, 15, 11, P.light); pxCircle(14, 15, 7, P.dark);
      pxEllipse(14, 15, 3, 3, WRECK_GLASS); P1(13, 14, '#2e4a50');
      pxLine(24, 15, 29, 12, P.light); pxLine(24, 16, 29, 13, P.dark);
      const pan = [[28, 6], [39, 2], [40, 9], [30, 14]];
      pxFillPoly(pan, WRECK_PANEL); pxPoly(pan, P.dark);
      for (let k = 1; k < 4; k++) pxLine(28 + k * 3, 7 - k, 30 + k * 2.6, 14 - k * 1.3, P.dark);
      pxLine(32, 5, 36, 11, '#3a4a6a');
      light = [38, 3];
    } else if (kind === 'navette') { // navette à ailes delta, une tuyère arrachée, hublots éteints
      shape([[16, 0], [20, 6], [21, 17], [32, 26], [32, 29], [20, 27], [18, 32], [14, 32], [12, 27], [0, 29], [0, 26], [11, 17], [12, 6]]);
      for (let y = 5; y < 15; y += 3) { P1(14, y, WRECK_GLASS); P1(18, y, WRECK_GLASS); }
      pxLine(16, 2, 16, 30, P.dark);
      pxFillPoly([[13, 30], [15, 30], [15, 33], [13, 33]], P.dark); // tuyère restante
      cut([[17, 29], [22, 27], [24, 34], [17, 34]]);
      pxLine(2, 27, 10, 21, WRECK_RUST);
      light = [31, 27];
    } else if (kind === 'moteur') { // bloc moteur arraché, câbles qui pendent
      shape([[3, 8], [27, 8], [27, 24], [3, 24]]);
      for (let x = 6; x < 26; x += 5) pxLine(x, 10, x, 22, P.dark);
      for (const x of [5, 13, 21]) { const b = [[x, 24], [x + 4, 24], [x + 6, 32], [x - 2, 32]]; pxFillPoly(b, P.dark); pxPoly(b, P.light); }
      const tear = [];
      for (let x = 2; x <= 28; x += 2) tear.push([x, 8 + rnd() * 3]);
      tear.push([28, 0], [2, 0]);
      cut(tear);
      for (let k = 0; k < 4; k++) { let x = 6 + k * 6, y = 9; for (let s = 0; s < 8; s++) { P1(x, y, k % 2 ? WRECK_RUST : '#6a6a3a'); x += rnd() - 0.5; y -= 1; } }
      light = [26, 12];
    } else if (kind === 'sonde') { // sonde : corps hexagonal, grande antenne parabolique fendue, perche cassée
      shape([[8, 10], [14, 7], [20, 10], [20, 18], [14, 21], [8, 18]]);
      for (let a = -1.2; a <= 1.2; a += 0.04) { const x = 30 + Math.cos(a) * 12, y = 14 + Math.sin(a) * 12; P1(x, y, P.light); P1(x - 1, y, P.hull); }
      pxLine(20, 14, 28, 14, P.light);
      pxLine(36, 8, 33, 18, P.dark); // fissure de l'antenne
      pxLine(8, 14, 1, 4, P.light); pxLine(1, 4, 3, 2, P.dark); // perche tordue
      pxEllipse(14, 14, 2, 2, WRECK_PANEL);
      light = [14, 8];
    } else if (kind === 'citerne') { // trois réservoirs liés par une poutre, l'un éventré
      for (const y of [3, 12, 21]) { const r = [[4, y], [34, y], [36, y + 3], [34, y + 6], [4, y + 6], [2, y + 3]]; shape(r); pxLine(6, y + 1, 32, y + 1, P.light); }
      for (let x = 8; x < 34; x += 6) { pxLine(x, 2, x, 28, P.dark); }
      cut([[20, 11], [27, 10], [29, 15], [24, 19], [19, 17]]);
      for (let i = 0; i < 6; i++) P1(20 + rnd() * 9, 10 + rnd() * 9, WRECK_RUST);
      light = [35, 24];
    } else { // anneau : morceau de station circulaire, hublots morts, extrémités déchirées
      for (let a = Math.PI * 1.08; a <= Math.PI * 1.92; a += 0.01) {
        for (let r = 30; r <= 37; r++) P1(23 + Math.cos(a) * r, 38 + Math.sin(a) * r, r === 30 || r === 37 ? P.light : P.hull);
        if (Math.floor(a * 40) % 4 === 0) P1(23 + Math.cos(a) * 33.5, 38 + Math.sin(a) * 33.5, WRECK_GLASS);
      }
      for (const a of [Math.PI * 1.08, Math.PI * 1.92]) for (let r = 30; r <= 37; r++) P1(23 + Math.cos(a) * r + (rnd() - 0.5) * 2, 38 + Math.sin(a) * r, P.dark);
      light = [23, 2];
    }
    // Rouille, impacts noirs, et la chair qui commence à les recouvrir.
    for (let i = 0; i < 26; i++) { const x = rnd() * dims[0], y = rnd() * dims[1]; if (g.getImageData(Math.floor(x), Math.floor(y), 1, 1).data[3]) P1(x, y, rnd() < 0.5 ? WRECK_RUST : P.dark); }
    for (let k = 0; k < 2; k++) {
      let x = rnd() * dims[0], y = rnd() < 0.5 ? 0 : dims[1] - 1;
      const dx = (rnd() - 0.5) * 1.4, dy = y ? -0.8 : 0.8;
      for (let s = 0; s < 10 + rnd() * 10; s++) { P1(x, y, '#561a20'); P1(x + 1, y, FLESH[3]); x += dx + (rnd() - 0.5) * 0.8; y += dy; }
    }
    fx = keep;
    return { c, light };
  }

  // Amas d'œufs dans le décor : de 4 à 14 œufs collés sur une membrane. motion de 0 (immobile) à 1 (ça grouille).
  function makeEggCluster(motion) {
    const n = 4 + Math.floor(Math.random() * 6 + motion * 5), eggs = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * (1.5 + n * 0.4);
      eggs.push({ dx: Math.cos(a) * d * 1.3, dy: Math.sin(a) * d, rx: 2 + Math.random() * 0.8, ry: 2.6 + Math.random() * 1.1, ph: Math.random() * 7 });
    }
    eggs.sort((p, q) => p.dy - q.dy); // grappe serrée, dessinée du fond vers l'avant
    // Œufs agités : les premiers du tableau ; au moins un dès que l'amas bouge un peu.
    return { eggs, live: motion > 0 ? Math.max(1, Math.round(n * motion)) : 0, motion, span: 4 + n * 0.6 };
  }
  function drawEggCluster(k, now) {
    const keep = fx; fx = bx; // les primitives pixel dessinent ici dans le fond (pas de halo)
    const a = 1 - nebula.fade;
    fx.globalAlpha = a * 0.8;
    for (const e of k.eggs) pxEllipse(k.x + e.dx, k.y + e.dy + 1, e.rx + 1.5, e.ry + 1, '#2a080c'); // membrane
    const breathe = k.motion > 0.5 ? Math.round(Math.sin(now * 2.2 + k.seed) * (k.motion - 0.4)) : 0; // tout l'amas se soulève
    fx.globalAlpha = a;
    k.eggs.forEach((e, i) => {
      let ox = 0, oy = breathe;
      const live = i < k.live && !e.broken;
      if (live) { // œuf qui gigote : un pixel au début, plus fort et plus souvent quand l'amas s'anime
        const f = 1.6 + k.motion * 5, amp = 1 + Math.round(k.motion);
        if (Math.sin(now * f + e.ph) > 0.55 - k.motion * 0.6) ox = Math.round(Math.sin(now * f * 3.1 + e.ph) * amp);
        if (k.motion > 0.35 && Math.sin(now * f * 0.7 + e.ph * 2) > 0.6) oy += Math.round(Math.cos(now * f * 2.3 + e.ph) * amp);
      }
      const ex = k.x + e.dx + ox, ey = k.y + e.dy + oy;
      if (e.broken) { // coquille ouverte et vide
        pxEllipse(ex, ey, e.rx, e.ry, '#6e5a38');
        pxEllipse(ex, ey + 0.5, Math.max(0.6, e.rx - 0.8), Math.max(0.8, e.ry - 0.8), '#1a0406');
        P1(ex - 1, ey - Math.round(e.ry), '#a8946c'); P1(ex + 1, ey - Math.round(e.ry) - 1, '#a8946c');
        return;
      }
      pxEllipse(ex, ey, e.rx, e.ry, '#6e5a38');
      pxEllipse(ex, ey, Math.max(0.6, e.rx - 0.8), Math.max(0.8, e.ry - 0.8), '#a8946c');
      P1(ex - Math.round(e.rx * 0.5), ey - Math.round(e.ry * 0.5), '#d8c8a0'); // reflet
      // larve, qui se tortille dans les œufs agités
      P1(ex + (live ? Math.round(Math.sin(now * 4 + e.ph) * 0.8) : 0), ey + 1 + (live ? Math.round(Math.cos(now * 3 + e.ph) * 0.8) : 0), '#3a1a10');
    });
    fx.globalAlpha = 1;
    fx = keep;
  }

  // Apparitions dans le décor, planifiées à chaque vague du monde 3 (sauf la Reine) :
  // 2 épaves ; k amas d'œufs à la k-ième vague du monde. Chaque amas bouge un peu plus que le précédent :
  // vague 21 immobile ; vague 22, le second frémit à peine ; puis un cran de plus à chaque apparition.
  let wrecks = [], eggClusters = [], fleshPlan = [], fleshClock = 0, wreckBag = [], lastWreck = null, wasps = [];
  // Éclosion dans le décor : un amas au plein grouillement laisse sortir, au bout de 3 s, une petite guêpe
  // (silhouette sombre, pas un ennemi) qui fuit l'écran. Direction tirée au hasard, cap qui dérive
  // (marche aléatoire) et zigzag latéral (bruit brownien rappelé vers zéro : processus d'Ornstein-Uhlenbeck).
  const WASP_HATCH = 3;
  const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const WASP_PIX = [ // vue de dessus, tournée vers la droite ; b corps, s rayure, h tête, w ailes, a antennes
    ['.....ww....', '....www...a', 'bsbs.bbbh..', 'bsbsbbbbhh.', 'bsbs.bbbh..', '....www...a', '.....ww....'],
    ['...........', '.....ww...a', 'bsbs.bbbh..', 'bsbsbbbbhh.', 'bsbs.bbbh..', '.....ww...a', '...........'],
  ];
  const WASP_COL = { b: '#060102', s: '#2c0c0e', h: '#0c0204', w: '#a0585e', a: '#160405' };
  let waspSprites = null;
  function waspSprite(frame) {
    if (!waspSprites) waspSprites = WASP_PIX.map((rows) => {
      const c = mkCanvas(rows[0].length, rows.length), g = c.getContext('2d');
      rows.forEach((row, y) => [...row].forEach((ch, x) => {
        if (ch === '.') return;
        g.globalAlpha = ch === 'w' ? 0.65 : 1; // ailes translucides
        g.fillStyle = WASP_COL[ch];
        g.fillRect(x, y, 1, 1);
      }));
      return c;
    });
    return waspSprites[frame];
  }
  function hatchWasp(k) {
    const e = k.eggs[0]; // un œuf agité (les premiers du tableau le sont)
    e.broken = true;
    const h = Math.random() * Math.PI * 2;
    wasps.push({ x: k.x + e.dx, y: k.y + e.dy, h, sp: 12, lat: 0, t: 0, ph: Math.random() * 6, rot: h });
  }
  function updateWasps(dt) {
    for (const w of wasps) {
      w.t += dt;
      w.sp = Math.min(48, w.sp + 22 * dt); // décolle doucement, puis file
      w.h += gauss() * 0.35 * Math.sqrt(dt); // le cap dérive doucement
      w.lat += -3 * w.lat * dt + gauss() * 55 * Math.sqrt(dt); // zigzag : bruit brownien rappelé vers zéro
      const vx = Math.cos(w.h) * w.sp - Math.sin(w.h) * w.lat, vy = Math.sin(w.h) * w.sp + Math.cos(w.h) * w.lat;
      w.x += vx * dt; w.y += vy * dt;
      w.rot = Math.atan2(vy, vx);
    }
    wasps = wasps.filter((w) => w.t < 15 && w.x > -12 && w.x < PW + 12 && w.y > -12 && w.y < PH + 12);
  }
  function drawWasps(now) {
    for (const w of wasps) {
      const c = waspSprite(Math.floor(now * 24 + w.ph) % 2); // ailes qui battent vite
      bx.save();
      bx.translate(Math.round(w.x), Math.round(w.y));
      bx.rotate(w.rot);
      bx.globalAlpha = 1 - nebula.fade;
      bx.drawImage(c, -6, -3);
      bx.restore();
    }
  }
  const EGG_MOTION_STEPS = 15; // crans d'agitation jusqu'au plein grouillement (dernier amas de la vague 29)
  function spawnWreck(kind, y = null, x = null) {
    if (!kind) { // sac de 2 exemplaires par modèle : un modèle revient au plus 2 fois avant que tous aient été vus 2 fois
      if (!wreckBag.length) do wreckBag = shuffle([...WRECK_KINDS, ...WRECK_KINDS]); // jamais deux fois de suite le même modèle
      while (wreckBag.some((k, i) => k === (i === wreckBag.length - 1 ? lastWreck : wreckBag[i + 1])));
      kind = lastWreck = wreckBag.pop();
    }
    const pal = WRECK_PALS[Math.floor(Math.random() * WRECK_PALS.length)];
    const w = makeWreck(kind, 101 + Math.floor(Math.random() * 9000), pal);
    wrecks.push({ ...w, kind, t: Math.random() * 5, x: x === null ? rand(PW * 0.3, PW * 0.85) : x, y: y === null ? -Math.max(w.c.width, w.c.height) : y,
      rot: x === null ? rand(0, Math.PI * 2) : 0, vr: x === null ? rand(-0.12, 0.12) : 0, flip: Math.random() < 0.5 ? -1 : 1, speed: 7.5 });
  }
  // Les amas sont accrochés sous une côte : ils défilent avec la colonne et suivent la pente de l'os.
  const ribScroll = () => Math.floor(nebula.y * RIB_SCROLL);
  function spawnEggs(motion, y = null, x = null) {
    const k = makeEggCluster(motion);
    const s = x === null ? rand(0.14, 2 / 3) : clamp((x - 22) / (PW - 34), 0.14, 0.95); // sur les 2/3 de la côte côté colonne
    const slope = (92 * s + 12 * Math.cos(s * 3)) / (PW - 34); // pente de la côte à cet endroit
    for (const e of k.eggs) e.dy += e.dx * slope;
    k.eggs.sort((p, q) => p.dy - q.dy);
    const sc = ribScroll(), want = y === null ? -26 : y; // côte la plus proche de la hauteur voulue
    const ry = Math.round(ribY(s) + 3 + RIB_SP * Math.round((want - sc - ribY(s) - 3) / RIB_SP)); // l'amas pend sous l'os
    eggClusters.push({ ...k, x: Math.round(ribX(s)), off: ry, y: sc + ry, seed: Math.random() * 9 });
  }
  function planFlesh(n) {
    // Ce qui n'a pas eu le temps d'apparaître (vague finie vite) arrive au début de la suivante.
    const late = worldOf(n) === 3 ? fleshPlan.map((p, i) => ({ ...p, t: 0.5 + i * 1.5 })) : [];
    fleshClock = 0; fleshPlan = late;
    if (worldOf(n) !== 3 || isBossWave(n)) return;
    const k = n - 20;
    fleshPlan.push({ t: rand(1, 7), wreck: true }, { t: rand(14, 24), wreck: true });
    for (let j = 1; j <= k; j++) fleshPlan.push({ t: Math.max(0.5, (j - 0.5) * 22 / k + rand(-0.8, 0.8)), motion: Math.min(1, Math.max(0, j - 1 + Math.max(0, k - 2)) / EGG_MOTION_STEPS) });
    fleshPlan.sort((p, q) => p.t - q.t);
  }
  function updateFlesh(dt) {
    if (nebula.world !== 3) { wrecks = []; eggClusters = []; wasps = []; return; }
    fleshClock += dt;
    while (fleshPlan.length && fleshClock >= fleshPlan[0].t) { const p = fleshPlan.shift(); if (p.wreck) spawnWreck(); else spawnEggs(p.motion); }
    for (const w of wrecks) { w.y += w.speed * dt; w.rot += w.vr * dt; w.t += dt; }
    for (const k of eggClusters) {
      k.y = ribScroll() + k.off; k.age = (k.age || 0) + dt;
      if (k.motion >= 1 && !k.hatched && k.age >= WASP_HATCH) { k.hatched = true; hatchWasp(k); }
    }
    updateWasps(dt);
    wrecks = wrecks.filter((w) => w.y < PH + Math.max(w.c.width, w.c.height));
    eggClusters = eggClusters.filter((k) => k.y < PH + 20);
  }
  function drawWreck(w) {
    bx.save();
    bx.translate(Math.round(w.x), Math.round(w.y));
    bx.rotate(w.rot);
    bx.scale(w.flip, 1);
    bx.globalAlpha = 0.85 * (1 - nebula.fade);
    bx.drawImage(w.c, -Math.round(w.c.width / 2), -Math.round(w.c.height / 2));
    if (w.t % 1.7 < 0.16) { // feu de position qui clignote encore
      bx.globalAlpha = 0.9 * (1 - nebula.fade);
      bx.fillStyle = '#ff9a1e';
      bx.fillRect(w.light[0] - Math.round(w.c.width / 2), w.light[1] - Math.round(w.c.height / 2), 2, 1);
    }
    bx.restore();
  }
  // Dans drawBackground : épaves derrière la colonne ; amas (accrochés aux côtes) et guêpes devant, puis le battement par-dessus tout le fond.
  function drawFleshBack() {
    const now = performance.now() / 1000;
    for (const w of wrecks) drawWreck(w);
  }
  function drawFleshFront() { // amas accrochés aux côtes, et les guêpes qui en sortent
    const now = performance.now() / 1000;
    for (const k of eggClusters) drawEggCluster(k, now);
    drawWasps(now);
  }
  function drawHeartbeat() {
    bx.globalCompositeOperation = 'lighter';
    bx.globalAlpha = (1 - nebula.fade) * heartbeat(performance.now() / 1000) * 0.4;
    bx.fillStyle = '#1e0306';
    bx.fillRect(0, 0, PW, PH);
    bx.globalCompositeOperation = 'source-over';
    bx.globalAlpha = 1;
  }

  // Monde 2 : la planète éventrée d'où vient le champ d'astéroïdes. Croûte noire veinée de lave ;
  // un morceau arraché laisse voir les couches jusqu'au cœur en fusion, et flotte à côté, face brûlante
  // tournée vers elle. Plutôt lointaine et en haut à gauche, pour ne pas gêner la lecture des tirs.
  const PLANET = { R: 38, cx: 0.34, cy: 0.21, bite: { a: -0.35, d: 0.78, r: 0.66 }, light: [-0.7, -0.4], seed: 57, chunk: { a: -0.25, d: 1.95, r: 14 }, stream: { a: 0.15, spread: 0.9, n: 18, len: 80 } };
  const HOT_PAL = { body: '#24120f', shade: '#120808', light: '#9a3216', crater: '#ff7a1e' };
  const LAVA = ['#4a120c', '#7a1e10', '#b8401a', '#ff6a1a', '#ffb43a', '#fff0b0'];
  function makePlanet() {
    const P = PLANET;
    let seed = P.seed;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const R = P.R, cx = Math.round(PW * P.cx), cy = Math.round(PH * P.cy);
    const bx0 = cx + Math.cos(P.bite.a) * P.bite.d * R, by0 = cy + Math.sin(P.bite.a) * P.bite.d * R, br = P.bite.r * R;
    const dMin = P.bite.d * R - br, inner = 0.8 * R;
    const ll = Math.hypot(P.light[0], P.light[1], 0.6), L = [P.light[0] / ll, P.light[1] / ll, 0.6 / ll];
    const base = mkCanvas(PW, PH), glow = mkCanvas(PW, PH);
    const g = base.getContext('2d'), gg = glow.getContext('2d');
    const img = g.createImageData(PW, PH), gimg = gg.createImageData(PW, PH);
    const put = (im, x, y, col) => { if (x < 0 || y < 0 || x >= PW || y >= PH) return; const i = (y * PW + x) * 4, c = hexRgb(col); im.data[i] = c[0]; im.data[i + 1] = c[1]; im.data[i + 2] = c[2]; im.data[i + 3] = 255; };
    const kind = new Uint8Array(PW * PH); // 1 croûte, 2 intérieur
    for (let y = 0; y < PH; y++) {
      for (let x = 0; x < PW; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy);
        const db = Math.hypot(x + 0.5 - bx0, y + 0.5 - by0);
        const t = BAYER[y & 3][x & 3] / 16;
        if (d > R || (db < br && d > inner)) { // espace : une fine lueur au ras de la plaie, sinon le vide (la découpe se lit)
          const near = db < br + 1 ? d - inner : Infinity;
          if (near < 2.5 + t * 2 && ((x + y) & 1)) put(img, x, y, near < 1.5 ? '#4a160c' : '#2a0c09');
          continue;
        }
        if (db < br) { // plaie : couches concentriques jusqu'au cœur
          kind[y * PW + x] = 2;
          const heat = 1 - d / inner + (t - 0.5) * 0.1;
          const k = heat > 0.8 ? 5 : heat > 0.62 ? 4 : heat > 0.44 ? 3 : heat > 0.27 ? 2 : heat > 0.12 ? 1 : 0;
          put(img, x, y, k === 0 ? (((x * 7 + y * 3) % 4 === 0) ? '#3a100c' : '#1a0c0c') : LAVA[k]);
          if (k >= 4) put(gimg, x, y, LAVA[k]);
          continue;
        }
        kind[y * PW + x] = 1;
        const nx = dx / R, ny = dy / R, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        const lum = nx * L[0] + ny * L[1] + nz * L[2] + (t - 0.5) * 0.18;
        let col = lum < 0.12 ? '#040203' : lum < 0.4 ? '#150d10' : lum < 0.68 ? '#24181c' : '#3a2a2e';
        if (d > R - 1.5 && nx * L[0] + ny * L[1] > 0.35) col = '#5a4448'; // liseré éclairé
        const e = db - br; // lèvre de la plaie, encore rougeoyante
        if (e < 1.2) { col = LAVA[3]; put(gimg, x, y, LAVA[2]); }
        else if (e < 3) col = LAVA[1];
        else if (e < 7 && t < 0.5) col = '#3a100c';
        put(img, x, y, col);
      }
    }
    // Rivières de lave : des fissures qui partent de la plaie et se ramifient sur la croûte, plus quelques failles isolées.
    const walk = (x, y, a, len, hot) => {
      let da = 0;
      for (let i = 0; i < len; i++) {
        da = da * 0.5 + (rnd() - 0.5) * 0.34; a += da;
        x += Math.cos(a); y += Math.sin(a);
        const ix = Math.floor(x), iy = Math.floor(y);
        if (ix < 0 || iy < 0 || ix >= PW || iy >= PH || kind[iy * PW + ix] !== 1) return;
        const d = Math.hypot(ix + 0.5 - cx, iy + 0.5 - cy);
        if (d > R - 1.5) return;
        const h = hot * (1 - i / len);
        const k = h > 0.75 ? 3 : h > 0.45 ? 2 : h > 0.2 ? 1 : 0;
        put(img, ix, iy, LAVA[k]);
        if (k >= 3) put(gimg, ix, iy, LAVA[2]);
        if (rnd() < 0.018 && len - i > 10) walk(x, y, a + (rnd() < 0.5 ? 0.9 : -0.9), Math.floor((len - i) * 0.6), h);
      }
    };
    for (let i = 0; i < 9; i++) {
      const a = P.bite.a + Math.PI + (rnd() - 0.5) * 2.4; // sur le bord de la plaie, côté croûte
      walk(bx0 + Math.cos(a) * (br + 2), by0 + Math.sin(a) * (br + 2), a + (rnd() - 0.5) * 0.6, Math.floor(R * (0.5 + rnd() * 0.9)), 1);
    }
    for (let i = 0; i < Math.round(R / 14); i++) {
      const a = rnd() * Math.PI * 2, r = rnd() * R * 0.85;
      walk(cx + Math.cos(a) * r, cy + Math.sin(a) * r, rnd() * Math.PI * 2, Math.floor(R * (0.3 + rnd() * 0.5)), 0.45);
    }
    g.putImageData(img, 0, 0);
    gg.putImageData(gimg, 0, 0);
    // Débris qui s'échappent de la plaie : rochers brûlants près de la planète, éteints plus loin, et braises.
    const sx = cx + Math.cos(P.bite.a) * R * 0.95, sy = cy + Math.sin(P.bite.a) * R * 0.95;
    for (let i = 0; i < P.stream.n; i++) {
      const f = (i + rnd()) / P.stream.n, a = P.stream.a + (rnd() - 0.5) * P.stream.spread * (0.4 + f);
      const x = sx + Math.cos(a) * f * P.stream.len, y = sy + Math.sin(a) * f * P.stream.len;
      const rr = Math.max(0.8, (1 - f * 0.75) * (1.2 + rnd() * 3.2) * R / 66 * 1.4);
      const rock = makeRock(rr, 301 + i * 613, f < 0.4 ? HOT_PAL : ROCK_BG_PAL);
      g.drawImage(rock, Math.round(x - rock.width / 2), Math.round(y - rock.height / 2));
    }
    for (let i = 0; i < P.stream.n * 2; i++) {
      const f = rnd() ** 1.5, a = P.stream.a + (rnd() - 0.5) * P.stream.spread * (0.4 + f);
      const x = Math.round(sx + Math.cos(a) * f * P.stream.len * 0.7), y = Math.round(sy + Math.sin(a) * f * P.stream.len * 0.7);
      const col = f < 0.25 ? LAVA[3] : f < 0.5 ? LAVA[2] : LAVA[1];
      g.fillStyle = col; g.fillRect(x, y, 1, 1);
      if (f < 0.35) { gg.fillStyle = col; gg.fillRect(x, y, 1, 1); }
    }
    if (P.chunk) { // le morceau arraché, face en fusion tournée vers la planète
      const kx = cx + Math.cos(P.chunk.a) * P.chunk.d * R, ky = cy + Math.sin(P.chunk.a) * P.chunk.d * R;
      const rock = makeRock(P.chunk.r, 4441, ROCK_BG_PAL), hot = makeRock(P.chunk.r, 4441, HOT_PAL);
      const ox = Math.round(kx - rock.width / 2), oy = Math.round(ky - rock.height / 2);
      g.drawImage(rock, ox, oy);
      const to = Math.atan2(cy - ky, cx - kx), w = rock.width;
      // face chaude : les pixels du rocher du côté de la planète
      const hc = hot.getContext('2d').getImageData(0, 0, w, w), rc = g.getImageData(ox, oy, w, w);
      for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
        const k = (j * w + i) * 4;
        if (!hc.data[k + 3]) continue;
        const side = (i - w / 2) * Math.cos(to) + (j - w / 2) * Math.sin(to);
        if (side > w * 0.12) {
          const hotSide = side > w * 0.3;
          const col = hotSide ? hexRgb(LAVA[(i + j) % 3 === 0 ? 4 : 3]) : [hc.data[k], hc.data[k + 1], hc.data[k + 2]];
          rc.data[k] = col[0]; rc.data[k + 1] = col[1]; rc.data[k + 2] = col[2]; rc.data[k + 3] = 255;
          if (hotSide) { gg.fillStyle = LAVA[3]; gg.fillRect(ox + i, oy + j, 1, 1); }
        }
      }
      g.putImageData(rc, ox, oy);
    }
    return { base, glow };
  }

  // Monde 4 : on rase l'anneau d'une géante gazeuse. La géante, coupée au bord droit,
  // est vue de nuit : un mince croissant vert en contre-jour. L'anneau est au soleil (son ombre, qui
  // couvrait le milieu de l'écran, a été retirée en v2.6.1). Chaque bande de l'anneau défile à
  // sa vitesse (plus vite près de la géante : vitesse orbitale). Au loin, un trou noir dévie la lumière
  // des étoiles ; il grossit de vague en vague (étapes 1 à 10, vagues 31 à 40).
  // Variante B retenue : juste au-dessus du croissant (A, en haut à gauche, reste pour comparer).
  // Rendu : pour chaque pixel, on calcule une fois par étape d'où vient sa lumière (lentille
  // gravitationnelle) ; à chaque image, il ne reste qu'à décaler la texture de chaque bande.
  const RING4 = { Rp: 110, dx: 70, cy: 0.58, rin: 1.22, rout: 2.25, L: 1024, bhD: 1.32, rDmin: 30 }; // bhD : distance du trou noir (variante B), en rayons de la géante
  const BH4 = { // rayon de l'horizon et rayon d'Einstein (déviation) par étape, en pixels basse résolution
    r: [0, 0, 1, 1.6, 2.4, 3.2, 4.2, 5.4, 6.8, 8.4, 10],
    E: [0, 5, 6, 7, 8.5, 10, 12, 14.5, 17, 20, 23],
  };
  const RING4_PAL = [ // niveaux 1 à 4 de densité, puis reflet et ombre d'un bloc de glace
    ['#0a0f17', '#101824', '#172233', '#1f2d42', '#4a6282', '#06090e'], // dans l'ombre de la géante
    ['#15131a', '#211d24', '#2e2830', '#3d3540', '#8a7a8a', '#0b0a0e'], // pénombre
    ['#1c1912', '#29241a', '#383022', '#4a402c', '#b8a478', '#120f0a'], // au soleil
  ];
  const DISK4 = ['#2a1005', '#341407', '#3e1808', '#4a1d0a']; // disque naissant : orange très sombre
  // La matière chauffe en tombant : du rouge sombre à la lave du monde 2 (LAVA), jusqu'au jaune orangé.
  const HEAT4 = ['#2a1005', '#4a120c', '#7a1e10', '#b8401a', '#ff6a1a', '#ffb43a'];
  const heat4 = (h) => HEAT4[Math.max(0, Math.min(5, Math.round(h * 5)))];
  const hot4 = []; // pixels assez chauds pour briller (halo néon), redessinés dans le premier plan
  const ring4 = { key: '', variant: 'B', stage: null, tex: null };
  // Force de marée sur la géante, par étape (0 à 1) ; tip : allongement de la pointe (part du rayon)
  const TIDE4 = Object.assign([0, 0, 0, 0, 0, 0.3, 0.45, 0.6, 0.75, 0.88, 1], { tip: 0.14 });
  const GIANT4 = [['#0a1d15', '#0f281c', '#153424'], ['#1a2010', '#222a14', '#2c3319']]; // vert bouteille, vert-marron
  const rgba32 = (h) => { const [r, g, b] = hexRgb(h); return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0; };
  const hash2 = (a, b) => { let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

  // Bandes de l'anneau (une seule fois) : densité, vitesse, et texture le long de l'arc pour chaque rayon entier.
  function makeRingTex() {
    const { Rp, rin, rout, L } = RING4;
    const r0 = Math.floor(rin * Rp), r1 = Math.ceil(rout * Rp);
    const bandOf = new Uint8Array(r1 - r0 + 1), bands = [];
    let seed = 2025;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    // Régions (en rayons de la géante) : anneau intérieur pâle, anneau dense, division, anneau extérieur et sa fine lacune.
    const regions = [[rin, 1.48, 0.18, 0.36], [1.48, 1.84, 0.68, 1], [1.84, 1.89, 0, 0.04], [1.89, 2.13, 0.45, 0.7], [2.13, 2.145, 0, 0], [2.145, rout + 1, 0.4, 0.6]];
    for (let r = r0; r <= r1;) {
      const reg = regions.find((g) => r / Rp < g[1]);
      const w = Math.max(1, Math.min(Math.round(3 + rnd() * 9), Math.ceil(reg[1] * Rp) - r));
      const d = reg[2] + rnd() * (reg[3] - reg[2]);
      bands.push({ d, k: (1.85 / ((r + w / 2) / Rp)) ** 1.5, phase: rnd() * 6.28, k1: 1 + Math.floor(rnd() * 5), k2: 5 + Math.floor(rnd() * 9), r0: r, r1: r + w });
      for (let j = r; j < r + w && j <= r1; j++) bandOf[j - r0] = bands.length - 1;
      r += w;
    }
    const tex = new Uint8Array((r1 - r0 + 1) * L);
    for (let r = r0; r <= r1; r++) {
      const b = bands[bandOf[r - r0]], ripple = (hash2(r, 7) - 0.5) * 0.3;
      if (b.d <= 0.01) continue;
      for (let v = 0; v < L; v++) {
        const clump = 0.5 + 0.5 * Math.sin(6.2832 * v * b.k1 / L + b.phase) * Math.sin(6.2832 * v * b.k2 / L + b.phase * 2);
        const t = BAYER[r & 3][v & 3] / 16;
        let val = b.d * (0.7 + 0.45 * clump) + ripple * b.d + (t - 0.5) * 0.3;
        if (hash2(r * 31 + 1, v) < 0.025) val += 0.25;
        tex[(r - r0) * L + v] = val < 0.14 ? 0 : val < 0.36 ? 1 : val < 0.56 ? 2 : val < 0.78 ? 3 : 4;
      }
    }
    // Blocs de glace : quelques taches nettes dans les bandes denses (reflet d'un côté, ombre de l'autre).
    for (const b of bands) {
      if (b.d < 0.4 || b.r1 - b.r0 < 3) continue;
      const n = Math.round(L / 70 * b.d);
      for (let i = 0; i < n; i++) {
        const s = 0.8 + rnd() * 1.4, rc = b.r0 + s + rnd() * Math.max(0, b.r1 - b.r0 - 2 * s), vc = Math.round(rnd() * L);
        for (let r = Math.floor(rc - s); r <= Math.ceil(rc + s); r++) {
          if (r < b.r0 || r >= b.r1 || r > r1) continue;
          for (let dv = -Math.ceil(s); dv <= Math.ceil(s); dv++) {
            const dr = r - rc;
            if (dr * dr + dv * dv > s * s + 0.5) continue;
            tex[(r - r0) * L + ((vc + dv + L) % L)] = dv > 0 || (dv === 0 && dr > 0) ? 5 : 6;
          }
        }
      }
    }
    return { r0, r1, bands, bandOf, tex };
  }

  function bh4Pos(variant) {
    const { Rp, dx, cy } = RING4, cx = PW + dx, py = PH * cy;
    if (variant === 'B') { const a = Math.PI * 1.2; return [cx + Math.cos(a) * Rp * RING4.bhD, py + Math.sin(a) * Rp * RING4.bhD]; }
    // A : juste au-delà du bord de l'anneau, sous le HUD, quelle que soit la hauteur de l'écran.
    const D = RING4.rout * Rp + 16, y = Math.max(PH * 0.19, 46), ddy = py - y;
    return [cx - Math.sqrt(Math.max(0, D * D - ddy * ddy)), y];
  }

  // Ciel fixe derrière l'anneau : petites étoiles lointaines et une galaxie juste derrière le trou noir
  // (la lentille l'étire en arc, puis en anneau).
  const SKY4 = ['#232838', '#454d64', '#9aa6c0'], GAL4 = ['#141620', '#1c1f2d', '#282c40', '#383d58'];
  function sky4(sx, sy, gx, gy) {
    const ci = Math.floor(sx / 4), cj = Math.floor(sy / 4), h = hash2(ci + 1000, cj + 1000);
    if (h < 0.33) {
      const ox = ci * 4 + hash2(ci + 99, cj) * 4, oy = cj * 4 + hash2(ci, cj + 77) * 4;
      if ((sx - ox) ** 2 + (sy - oy) ** 2 < 0.45) return SKY4[h < 0.03 ? 2 : h < 0.12 ? 1 : 0];
    }
    const ux = sx - gx, uy = sy - gy, a = (ux * 0.8 + uy * 0.6) ** 2 / 70 + (-ux * 0.6 + uy * 0.8) ** 2 / 12;
    const val = Math.exp(-a) + (BAYER[Math.floor(sy) & 3][Math.floor(sx) & 3] / 16 - 0.5) * 0.3;
    return val > 0.8 ? GAL4[3] : val > 0.5 ? GAL4[2] : val > 0.28 ? GAL4[1] : val > 0.12 ? GAL4[0] : null;
  }

  function buildRing4(variant, stage) {
    if (!ring4.tex) ring4.tex = makeRingTex();
    const T = ring4.tex, { Rp, dx, cy, L } = RING4, cx = PW + dx, py = PH * cy, n = PW * PH;
    const near = new Uint8Array(n), ridx = new Int32Array(n).fill(-1), vv = new Int32Array(n), band = new Uint8Array(n), shade = new Uint8Array(n), base = new Uint32Array(n), pmask = new Uint8Array(n);
    const glow = mkCanvas(PW, PH), gg = glow.getContext('2d'), gimg = gg.createImageData(PW, PH), g32 = new Uint32Array(gimg.data.buffer);
    const [hx, hy] = bh4Pos(variant), hr = BH4.r[stage], E = BH4.E[stage], E2 = E * E;
    const gx = hx + 8, gy = hy - 4;
    const C = {}; const col = (h) => C[h] || (C[h] = rgba32(h));
    // Marée : la géante s'allonge vers le trou noir et prend une forme de goutte (pointe au point L1).
    // Le trou noir est derrière elle : la lentille ne dévie que le ciel du fond, jamais la géante ni l'anneau.
    const tid = TIDE4[stage], dhx = hx - cx, dhy = hy - py, dh = Math.hypot(dhx, dhy), ux = dhx / dh, uy = dhy / dh;
    const rimR = (c) => Rp * (1 + tid * (0.02 * c * c + TIDE4.tip * Math.max(0, c) ** 6));
    for (let y = 0; y < PH; y++) {
      for (let x = 0; x < PW; x++) {
        const i = y * PW + x, ex = x + 0.5 - hx, ey = y + 0.5 - hy, d2 = ex * ex + ey * ey;
        const t = BAYER[y & 3][x & 3] / 16;
        const qx = x + 0.5 - cx, qy = y + 0.5 - py, r = Math.hypot(qx, qy), th = Math.atan2(-qy, -qx);
        const c = (qx * ux + qy * uy) / r, Rb = rimR(c);
        // près de la pointe, le gaz s'effiloche : le bord devient une trame qui s'éclaircit
        const fray = tid * Math.max(0, (c - 0.9) / 0.1) * 5;
        if (r < Rb && !(r > Rb - fray && t > (Rb - r) / fray)) { // la géante, de nuit : bandes vert bouteille et vert-marron, croissant vert en contre-jour sur le bord gauche
          const e = Rb - r, rr = r * Rp / Rb, w = 3.4 * Math.max(0, Math.cos(th)) ** 2 + 0.5;
          let col0;
          // bord vert (jamais doré ni gris-bleu : il ne doit pas se confondre avec le bord du trou noir)
          if (e < w * 0.35 + fray * 0.3) { col0 = '#c6f2a4'; g32[i] = col('#6cb85a'); }
          else if (e < w * 0.7 + fray * 0.5) { col0 = '#78c066'; g32[i] = col('#2a4e22'); }
          else if (e < w + fray * 0.6) col0 = '#3e7034';
          else if (e < w + 2.5 && t < 0.5) col0 = '#1e3a1c';
          else {
            // bandes concentriques (on voit la géante par le pôle), de largeurs inégales, étirées par la marée ; plus sombres loin du bord
            const k = Math.floor((rr + 2.2 * Math.sin(rr * 0.17)) / 4.3), h = hash2(k, 5);
            const tone = Math.max(0, Math.min(2, Math.floor(hash2(k, 11) * 3) - (e > 14 + t * 10 ? 1 : 0) - (e > 30 + t * 12 ? 1 : 0)));
            col0 = GIANT4[h < 0.55 ? 0 : 1][tone];
            if (hash2(k, 23) < 0.18 && (rr + 2.2 * Math.sin(rr * 0.17)) % 4.3 < 0.9) col0 = '#08140e'; // fine ligne sombre entre deux bandes
          }
          base[i] = col(col0);
          pmask[i] = 1;
          continue;
        }
        if (d2 < hr * hr) base[i] = col('#000000');
        // anneau de photons : un fil de lumière déviée qui dessine le bord de l'horizon
        else if (hr >= 1 && d2 < (hr + 1.3) ** 2 && (x + y) % 3) base[i] = col(d2 < (hr + 0.6) ** 2 ? '#3a4460' : '#242b3e');
        else {
          const f = 1 - E2 / Math.max(d2, 0.25), s = sky4(hx + ex * f, hy + ey * f, gx, gy);
          if (s) base[i] = col(s);
        }
        // l'anneau, devant le trou noir, sans déviation. Autour de lui, on voit à travers : la poussière
        // fine (niveau 1, et un grain sur deux du niveau 2) laisse passer sa lumière, les grains denses passent devant.
        const nr = E * 1.5 + 8;
        if (d2 < (nr * (0.75 + 0.5 * t)) ** 2) near[i] = (x + y) & 1 ? 2 : 1;
        if (r >= T.r0 && r < T.r1 + 1) {
          const ri = Math.min(T.r1, Math.floor(r));
          let v = Math.round(r * th) % L; if (v < 0) v += L;
          ridx[i] = (ri - T.r0) * L; vv[i] = v; band[i] = T.bandOf[ri - T.r0];
          shade[i] = 2; // v2.6.1 : plus d'ombre de la géante sur l'anneau (elle se lisait comme une bande posée sur l'écran)
        }
      }
    }
    gg.putImageData(gimg, 0, 0);
    // Points de départ de la matière arrachée : le bord visible (donc déjà dévié) de la géante et de l'anneau,
    // trouvés en partant du trou noir vers eux.
    const march = (ang, hitTest, dMin = 0) => {
      for (let d = Math.max(hr + 1, dMin); d < 90; d += 0.5) {
        const x = Math.floor(hx + Math.cos(ang) * d), y = Math.floor(hy + Math.sin(ang) * d);
        if (x < 0 || y < 0 || x >= PW || y >= PH) return null;
        if (hitTest(y * PW + x)) return [x + 0.5, y + 0.5];
      }
      return null;
    };
    const aP = Math.atan2(py - hy, cx - hx), aR = variant === 'B' ? aP + Math.PI : aP, pStarts = [], rStarts = [];
    for (let j = -7; j <= 7; j++) {
      const sp = march(aP + j * 0.07, (k) => pmask[k] === 1); if (sp) pStarts.push(sp); // la pointe de la goutte, poreuse
      const sr = march(aR + j * 0.07, (k) => ridx[k] >= 0 && !pmask[k] && T.bands[band[k]].d >= 0.45, RING4.rDmin); if (sr) rStarts.push(sr); // depuis la partie dense, bien visible
    }
    const canvas = mkCanvas(PW, PH), g = canvas.getContext('2d'), img = g.createImageData(PW, PH);
    // Premier plan autour du trou noir : la géante et les grains de l'anneau, redessinés par-dessus
    // le disque et la matière arrachée (le trou noir est derrière eux).
    const front = mkCanvas(PW, PH), fg = front.getContext('2d'), fimg = fg.createImageData(PW, PH), fb = 52;
    const box = [Math.max(0, Math.floor(hx - fb)), Math.max(0, Math.floor(hy - fb)), Math.min(PW, Math.ceil(hx + fb)), Math.min(PH, Math.ceil(hy + fb))];
    Object.assign(ring4, { pStarts, rStarts, tid, pmask, near, front, fg, fimg, f32: new Uint32Array(fimg.data.buffer), box, fr: new Uint8Array(n),
      ridx, vv, band, shade, base, glow, canvas, g, img, out: new Uint32Array(img.data.buffer),
      off: new Int32Array(T.bands.length), pal: RING4_PAL.flat().map(rgba32), hx, hy, hr, E, st: stage,
    });
  }

  // Étoiles qui défilent, déviées par le trou noir : l'image principale s'étire en arc près de lui.
  function lensStar(x, y, big) {
    const { hx, hy, hr, E } = ring4, ex = x - hx, ey = y - hy, b = Math.hypot(ex, ey) || 0.01;
    const q = Math.sqrt(b * b + 4 * E * E), dp = (b + q) / 2, a0 = Math.atan2(ey, ex);
    const len = Math.min(18, Math.round(dp / b));
    for (let j = 0; j < len; j++) {
      const a = a0 + (j - (len - 1) / 2) / dp;
      bx.fillRect(Math.floor(hx + Math.cos(a) * dp), Math.floor(hy + Math.sin(a) * dp), 1, big ? 2 : 1);
    }
    const dm = (q - b) / 2; // seconde image, de l'autre côté, plus petite
    if (dm > hr + 0.8 && dm < E) bx.fillRect(Math.floor(hx - Math.cos(a0) * dm), Math.floor(hy - Math.sin(a0) * dm), 1, 1);
  }

  function drawRing4(alpha) {
    const st = ring4.stage || clamp(wave - 30, 1, 10), key = ring4.variant + st + 'x' + PH;
    if (ring4.key !== key) { buildRing4(ring4.variant, st); ring4.key = key; }
    const R = ring4, T = R.tex, L = RING4.L, out = R.out;
    for (let b = 0; b < T.bands.length; b++) R.off[b] = Math.floor(nebula.y * 1.6 * T.bands[b].k);
    for (let i = 0; i < out.length; i++) {
      const ri = R.ridx[i];
      if (ri >= 0) {
        const lv = T.tex[ri + ((R.vv[i] + R.off[R.band[i]]) & (L - 1))];
        if (lv && !(R.near[i] && (lv === 1 || (lv === 2 && R.near[i] === 1)))) { out[i] = R.pal[R.shade[i] * 6 + lv - 1]; R.fr[i] = 1; continue; }
      }
      R.fr[i] = R.pmask[i];
      out[i] = R.base[i];
    }
    R.g.putImageData(R.img, 0, 0);
    bx.globalAlpha = alpha;
    bx.drawImage(R.canvas, 0, 0);
    hot4.length = 0;
    if (R.st >= 5) drawStreams4(R.st);
    if (R.st >= 9) drawDisk4(R.st >= 10);
    if (R.st >= 5) { // la géante et l'anneau repassent devant ce qui tombe dans le trou noir
      const [x0, y0, x1, y1] = R.box, f = R.f32;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * PW + x; f[i] = R.fr[i] ? out[i] : 0; }
      R.fg.putImageData(R.fimg, 0, 0);
      bx.drawImage(R.front, 0, 0);
      let k = 0; // pas de halo pour la matière cachée derrière
      for (let j = 0; j < hot4.length; j += 3) if (!R.fr[hot4[j + 1] * PW + hot4[j]]) { hot4[k++] = hot4[j]; hot4[k++] = hot4[j + 1]; hot4[k++] = hot4[j + 2]; }
      hot4.length = k;
    }
    bx.globalAlpha = 1;
  }

  // Vagues 39-40 : un filet de glace arraché à l'anneau s'enroule autour du trou noir,
  // et le disque du monde 5 commence à se former (orange très sombre, à peine plus clair selon les zones).
  // Matière arrachée (le commentaire de l'utilisateur) : gaz vert de la géante dès la vague 35,
  // glace de l'anneau dès la vague 36, de plus en plus jusqu'à la vague 40. Elle s'enroule vers le trou noir ;
  // aux vagues 39-40, la fin de la spirale prend la couleur du disque.
  const STREAM4 = {
    planet: { n: [0, 0, 0, 0, 0, 8, 16, 28, 42, 60, 84], col: ['#5a9a4c', '#3e7034', '#2a4e22'], trail: 2 },
    ring: { n: [0, 0, 0, 0, 0, 0, 6, 12, 20, 30, 42], col: ['#c4d4ec', '#7a8cac', '#3c4860'], trail: 4 }, // glace : des grains plus clairs, en traits
  };
  function drawStreams4(st) {
    const { hx, hy, hr } = ring4, t = nebula.y / 10, rEnd = Math.max(hr * 2.1, 2.5);
    for (const [kind, starts, seed] of [['planet', ring4.pStarts, 1], ['ring', ring4.rStarts, 2]]) {
      const S = STREAM4[kind], N = S.n[st];
      if (!N || !starts.length) continue;
      for (let k = 0; k < N; k++) {
        const s0 = starts[Math.floor(hash2(k, seed * 17) * starts.length)];
        const d0 = Math.hypot(s0[0] - hx, s0[1] - hy), a0 = Math.atan2(s0[1] - hy, s0[0] - hx);
        const sp = 0.04 + hash2(k, seed * 29) * 0.03;
        for (let m = 0; m < S.trail; m++) { // un grain et sa petite traînée
          const lag = m * 0.012, u = (hash2(k, seed * 5) + t * sp - lag + 2) % 1;
          const rho = d0 + (rEnd - d0) * u ** 0.8, ang = a0 + u * 2.2;
          const j = (hash2(k, seed * 3) - 0.5) * 2.5 * (1 - u);
          const x = hx + Math.cos(ang) * (rho + j), y = hy + Math.sin(ang) * (rho + j) * (st >= 9 ? 1 - 0.65 * u ** 2 : 1);
          if ((x - hx) ** 2 + (y - hy) ** 2 < hr * hr) continue;
          // vert (ou glace) au départ ; en s'approchant du trou noir, elle vire au jaune orangé (plus chaud avec les vagues)
          const hu = (u - 0.5) / 0.5 * (0.55 + 0.09 * (st - 5)) - m * 0.12;
          let c = S.col[m >= 2 ? 2 : m === 1 || u > 0.4 ? 1 : 0];
          if (hu > 0.08) c = hu < 0.22 ? '#8a8a2a' : heat4(0.45 + hu * 0.6);
          bx.fillStyle = c;
          lensDot(x, y, hu > 0.45 ? c : null);
        }
      }
    }
  }

  // Un grain de matière arrachée, à sa place, plus son image secondaire : la lentille renvoie sa lumière
  // de l'autre côté du trou noir, en arc collé à l'horizon (la géante, loin devant, n'est pas déviée).
  function lensDot(x, y, hot) {
    const { hx, hy, hr, E } = ring4, ex = x - hx, ey = y - hy, b = Math.hypot(ex, ey) || 0.01;
    const px = Math.floor(x), py = Math.floor(y);
    bx.fillRect(px, py, 1, 1);
    if (hot) hot4.push(px, py, hot);
    const dm = (Math.sqrt(b * b + 4 * E * E) - b) / 2, a0 = Math.atan2(ey, ex) + Math.PI;
    if (dm < hr + 0.8) return;
    const len = Math.min(4, 1 + Math.round(dm / b * 3)); // un peu étirée le long de l'horizon
    for (let j = 0; j < len; j++) {
      const a = a0 + (j - (len - 1) / 2) / dm;
      bx.fillRect(Math.floor(hx + Math.cos(a) * dm), Math.floor(hy + Math.sin(a) * dm), 1, 1);
    }
  }

  function drawDisk4(full) {
    const { hx, hy, hr } = ring4, t = nebula.y / 10, base = full ? 0.52 : 0.3; // vague 39 : il rougeoit ; vague 40 : lave
    const put = (x, y, h) => { const c = heat4(h); bx.fillStyle = c; bx.fillRect(x, y, 1, 1); if (h > 0.76) hot4.push(x, y, c); };
    const rIn = full ? hr * 1.55 : hr * 2, rOut = hr * 2.7, span = full ? Math.PI * 2 : Math.PI * 1.3;
    for (let rx = rIn; rx <= rOut; rx += 0.8) {
      const steps = Math.ceil(rx * 7);
      for (let s = 0; s < steps; s++) {
        const ph = s / steps * span + (full ? 0 : 2.2), x = hx + Math.cos(ph) * rx, y = hy + Math.sin(ph) * rx * 0.16;
        if (Math.sin(ph) < 0 && (x - hx) ** 2 + (y - hy) ** 2 < (hr + 0.5) ** 2) continue; // moitié arrière, cachée par l'horizon
        const zone = Math.floor(ph * 3 - t * 0.6 + rx * 0.4), inner = 1 - (rx - rIn) / Math.max(1, rOut - rIn);
        put(Math.floor(x), Math.floor(y), base + inner * 0.3 + ((zone % 3 + 3) % 3 - 1) * 0.08); // plus chaud au bord intérieur
      }
    }
    if (full) { // l'arrière du disque, dévié par-dessus l'horizon (et un reflet plus fin par-dessous)
      for (const [from, to, rr, n] of [[1.02, 1.98, hr + 1.6, 80], [0.12, 0.88, hr + 0.9, 50]]) {
        for (let s = 0; s < n; s++) {
          const ph = Math.PI * (from + (to - from) * s / (n - 1));
          const h = base + 0.15 + (((Math.floor(s / 6 + t * 0.3) % 3) + 3) % 3 - 1) * 0.08;
          put(Math.floor(hx + Math.cos(ph) * rr), Math.floor(hy + Math.sin(ph) * rr), h);
          if (n === 80 && Math.abs(Math.cos(ph)) < 0.85) put(Math.floor(hx + Math.cos(ph) * (rr + 1)), Math.floor(hy + Math.sin(ph) * (rr + 1)), h - 0.15);
        }
      }
    }
  }

  function setWorld(world) {
    if (nebula.world === world && nebula.cur) return;
    nebula.prev = nebula.cur;
    nebula.prevGrid = nebula.grid;
    nebula.cur = makeNebula(world);
    nebula.rocks = world === 2 ? makeRockLayer() : null;
    nebula.prevPlanet = nebula.planet;
    nebula.planet = world === 2 ? makePlanet() : null;
    nebula.planetT = 0;
    nebula.prevWorld = nebula.world;
    nebula.spine = world === 3 ? makeSpine() : null;
    if (world !== 3) { wrecks = []; eggClusters = []; wasps = []; }
    nebula.grid = world >= 2 && world <= 4 ? null : makeGrid(world);
    nebula.world = world;
    nebula.fade = nebula.prev ? 1 : 0;
  }

  const WORLD_BASE = { 1: '#06041a', 2: '#0c0609', 3: '#120306', 4: '#04050a' };
  const WORLD_STARS = { 2: ['#2e2024', '#5c403c', '#caa48e'], 3: ['#2a0a0e', '#4a1418', '#8a4038'], 4: ['#1a1f2c', '#363f54', '#aab6cc'] }; // monde 3 : particules en suspension dans la chair
  function mixHex(a, b, t) {
    if (a === b || t >= 1) return b;
    const x = hexRgb(a), y = hexRgb(b);
    return 'rgb(' + x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',') + ')';
  }
  // La planète descend très lentement au fil du monde (repère lointain, sans boucle).
  const planetDrift = () => Math.round(Math.min(nebula.planetT * 0.12, 45));
  // Cœur et lave dans le premier plan, pour qu'ils reçoivent le halo ; la lueur respire.
  function drawPlanetGlow() {
    // sortie du Léviathan : la lueur de la géante reste cachée sous la chair jusqu'à ce qu'on ait plongé
    const veil = warp && warp.lev ? (warp.phase === 'reveal' ? clamp((warp.lev.z - 4) / 8, 0, 1) : 0) : 1;
    const sw = nebula.world === 4 && ['playing', 'paused', 'levelup', 'gameover', 'settings'].includes(state) ? (warp && warp.sw) || ouroBg : null;
    if (sw) { fx.globalAlpha = hzBgK(); if (fx.globalAlpha > 0) fx.drawImage(sw.gc, 0, 0); fx.globalAlpha = 1; } // passage vers le monde 5 : croissant de la géante et matière chauffée, calculés avec le décor
    else if (nebula.world === 4 && ring4.glow && veil > 0) { // croissant de la géante du monde 4
      fx.globalAlpha = (1 - nebula.fade) * 0.35 * veil;
      fx.drawImage(ring4.glow, 0, 0);
      fx.globalAlpha = (1 - nebula.fade) * 0.3 * veil; // matière chauffée autour du trou noir
      for (let k = 0; k < hot4.length; k += 3) { fx.fillStyle = hot4[k + 2]; fx.fillRect(hot4[k], hot4[k + 1], 1, 1); }
      fx.globalAlpha = 1;
    }
    const pl = nebula.planet || (nebula.fade > 0 ? nebula.prevPlanet : null);
    if (!pl) return;
    const vis = nebula.planet ? 1 - nebula.fade : nebula.fade;
    fx.globalAlpha = vis * (0.3 + 0.1 * Math.sin(performance.now() / 900));
    fx.drawImage(pl.glow, 0, planetDrift());
    fx.globalAlpha = 1;
  }
  function drawBackground() {
    const sw = ['playing', 'paused', 'levelup', 'gameover', 'settings'].includes(state) ? (warp && warp.sw) || ouroBg : null; // pas sur les écrans d'après partie ; Ouroboros : le décor de la fin du passage
    if (!nebula.cur) setWorld(nebula.world || 1);
    bx.globalAlpha = 1;
    if (!sw && drawBackgroundHD()) { // fond HD du monde 1 (essai) : le calque du fond ne garde que la vignette
      bx.clearRect(0, 0, PW, PH);
      drawSqualeShade();
      bx.drawImage(layer.vig, 0, 0);
      return;
    }
    const mixT = 1 - nebula.fade, pw = nebula.prevWorld || nebula.world;
    bx.fillStyle = mixHex(WORLD_BASE[pw] || WORLD_BASE[1], WORLD_BASE[nebula.world] || WORLD_BASE[1], mixT);
    bx.fillRect(0, 0, PW, PH);
    const tile = (c, a, speed = 1) => {
      const th = c.height, oy = Math.floor((nebula.y * speed / 2) % th);
      bx.globalAlpha = a;
      for (let y = oy - th; y < PH; y += th) bx.drawImage(c, 0, y); // autant de fois que la hauteur l'exige
    };
    if (nebula.prev && nebula.fade > 0) tile(nebula.prev, nebula.fade);
    tile(nebula.cur, 1 - nebula.fade);
    bx.globalAlpha = 1;
    const starPal = [0, 1, 2].map((k) => mixHex((WORLD_STARS[pw] || STAR_COLORS)[k], (WORLD_STARS[nebula.world] || STAR_COLORS)[k], mixT));
    const lens = nebula.world === 4 && ring4.key && nebula.fade < 1;
    for (const s of stars) { // les étoiles, au plus loin, passent derrière la planète
      bx.fillStyle = starPal[s.layer];
      if (lens) { lensStar(s.x * PW, s.y * PH, s.layer === 2); continue; }
      bx.fillRect(Math.floor(s.x * PW), Math.floor(s.y * PH), 1, s.layer === 2 ? 2 : 1);
    }
    const pl = nebula.planet || (nebula.fade > 0 ? nebula.prevPlanet : null);
    if (pl) {
      bx.globalAlpha = nebula.planet ? 1 - nebula.fade : nebula.fade;
      bx.drawImage(pl.base, 0, planetDrift());
    }
    if (nebula.rocks) tile(nebula.rocks, 1 - nebula.fade, 2.6);
    if (nebula.world === 3) drawFleshBack();
    if (nebula.spine) tile(nebula.spine, 1 - nebula.fade, RIB_SCROLL * 2);
    if (nebula.world === 3) { drawFleshFront(); drawHeartbeat(); }
    if (nebula.world === 4) { if (sw) { hot4.length = 0; drawSwallow5Back(sw); } else if (urlTest.fond) drawRing4(1 - nebula.fade); else { hot4.length = 0; ring4.key = ''; } } // passage vers le monde 5 ; ?fond=0 : test de fluidité
    drawSqualeShade();
    const grid = nebula.grid || (nebula.fade > 0 ? nebula.prevGrid : null);
    if (grid) {
      bx.globalAlpha = nebula.grid ? 1 : nebula.fade;
      bx.drawImage(grid, 0, 0);
      const y0 = nebula.horizon, ph = (performance.now() / 5000) % 1;
      for (let k = 0; k < 8; k++) bx.drawImage(nebula.gridLine, 0, Math.round(y0 + (PH - y0) * ((k + ph) / 8) ** 1.8));
    }
    bx.globalAlpha = 1;
    bx.drawImage(layer.vig, 0, 0);
  }

  // Assemblage final : fond, halo additif à trois rayons, premier plan net, trame CRT.
  function compose() {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const h2 = PH * 2;
    ctx.imageSmoothingEnabled = false;
    if (hdBg.on) ctx.drawImage(hdBg.c, 0, 0, W, h2); // fond HD du monde 1 (essai), sous le calque du fond
    ctx.drawImage(layer.bg, 0, 0, W, h2);
    if (ouro && ouro.drawn) ctx.drawImage(layer.ouro, 0, 0, layer.ouro.width * 2 / OURO_K, layer.ouro.height * 2 / OURO_K); // le serpent, net, sous le premier plan
    let src = layer.fg;
    for (const b of layer.blur) { // réductions successives : chaque étape moyenne 2×2 pixels
      b.g.globalCompositeOperation = 'source-over';
      b.g.clearRect(0, 0, b.c.width, b.c.height);
      b.g.drawImage(src, 0, 0, b.c.width, b.c.height);
      if (b === layer.blur[0] && hdUsed) b.g.drawImage(layer.hd, 0, 0, b.c.width, b.c.height); // les sprites HD brillent aussi
      if (b !== layer.blur[0]) { // la moyenne dilue les petits sprites : on ravive le halo
        b.g.globalCompositeOperation = 'lighter';
        b.g.drawImage(b.c, 0, 0);
      }
      src = b.c;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'lighter';
    const alphas = [0.45, 0.6, 0.75];
    layer.blur.forEach((b, i) => { if (perf.quality || i === 2) { ctx.globalAlpha = alphas[i]; ctx.drawImage(b.c, 0, 0, W, h2); } });
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = false;
    if (hdUsed) ctx.drawImage(layer.hd, 0, 0, W, h2); // sprites HD, sous les tirs et les effets
    ctx.drawImage(layer.fg, 0, 0, W, h2);
    if (perf.quality) {
      ctx.fillStyle = scanPattern;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.imageSmoothingEnabled = true;
  }

  // ---------------------------------------------------------------------------
  // Particules et effets
  // ---------------------------------------------------------------------------
  function explode(x, y, color, n, speed) {
    if (n >= 10) pops.push({ x, y, color, big: n >= 24, life: 0.24, max: 0.24 });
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
  // Ouroboros (boss du monde 5, vague OURO_WAVE)
  // Après le passage (la géante avalée), on arrive droit sur lui : le décor reste celui de la fin du passage
  // (ouroBg : le trou noir en haut au centre et son disque). Boss de monde : coque et boucliers réparés au début du combat.
  // Forme 1 (demande d'Edouard, 2026-12-17) : le serpent tourne en boucle autour du trou noir, quatre anneaux à détruire.
  // Un anneau abattu se reforme et déclenche un écho : le serpent rejoue le pattern d'un boss passé, en rage (phase 2) ;
  // seul cet anneau se touche alors, il faut le détruire une seconde fois. Le 1er anneau abattu rappelle le monde 1,
  // le 2e le monde 2… (quel que soit l'anneau visé). L'écho alterne le boss et le mini-boss du monde (OURO_SWAP s chacun).
  // Pendant un écho (Edouard, 2026-12-17) : le serpent continue de se mordre la queue, mais son corps et sa tête
  // redeviennent une traînée de fumée étoilée qui tourne plus vite que lui (OURO_SMOKE_K) ; une zone plus dense en
  // étoiles et colorée est l'anneau à toucher, et les attaques du boss rejoué en partent. Rien n'annonce l'écho :
  // on rejoue seulement les attaques. Le pattern tourne sur un pantin invisible (ouro.echo.p, une entité de boss hors
  // de la liste des ennemis) collé à la zone dense ; seul le Squale s'en détache pour charger, la zone le suit.
  // Hors écho : salves d'éventails visés depuis la gueule (les signatures de la maquette viendront ensuite).
  // Onde du trou noir (Edouard, 2026-12-17, à la place des rayons de la gueule) : le trou noir tressaille (ondes comme à
  // l'arrivée du boss, ombre qui se gonfle) pendant qu'un seul couloir est annoncé, puis un anneau laser s'étend depuis
  // le trou noir en emportant des éclats du disque, avec une seule brèche (2026-12-18 : un anneau et non des tirs, que les
  // drones électriques arrêtaient). Dès deux anneaux perdus, une réplique suit, sa brèche décalée. Aussi pendant les échos.
  // Dessin : son propre calque (layer.ouro), en HD (grille ×2 de celle du jeu, demande d'Edouard), sous le premier plan.
  // ---------------------------------------------------------------------------
  const OURO_WAVE = 41;
  const OURO_N = 72;                                   // plaques du corps
  const OURO_RINGS = [8, 24, 40, 56];                  // plaques des quatre anneaux
  const OURO_HP = { ring: 4000, again: 3000, geek: 1.6 }; // PV d'un anneau (niveau 2), puis de l'anneau reformé ; geek : en plus des ×1,25 du niveau (soit ×2)
  const OURO_WAIT = 2; // anneau abattu : fin de l'attaque en cours, puis la fumée tourne ce temps-là avant l'écho (Edouard)
  const OURO_SWAP = 10;                                // un boss rejoué, puis l'autre
  const OURO_SMOKE_T = 0.9;                            // le serpent se défait en fumée (et se reforme) en 0,9 s
  const OURO_SMOKE_K = 2.6;                            // la fumée tourne 2,6 fois plus vite que le serpent
  const OURO_ECHO = { 1: ['barrage', 'laser'], 2: ['eclipse', 'toile'], 3: ['alveoles', 'charge'], 4: ['torchere', 'broyeuse'] };
  const OURO_RING_C = { live: '#ffcf6a', lock: '#4a3c66' };
  // Apparition (maquette validée : ouroboros-passage-4-5, INTRO) : soubresauts du trou noir, fumée qui sort de l'ombre et
  // tourne autour de lui, s'étoile, puis se condense en serpent de la queue à la tête ; la morsure ouvre le combat (titre).
  // Les temps sont ceux de la maquette (elle démarrait à T0 = 2,2 s, à la fin du passage).
  const OURO_INTRO = { T0: 2.2, JOLTS: [2.5, 3.4, 4.1, 4.6, 5.0], OUT: 5.3, SMOKE_END: 8.6, STARS: 6.6, COND: 8.3, HOLD: 10.0, BITE: 10.6, TH_END: Math.PI * 2.5 };
  const OURO_SURGE = { n: 3, first: 0.8, cd: 5.5, echoCd: 9, warn: 1.5, again: 0.9, v: 210, w: 14, gap: 0.17, shift: [0.32, 0.5] };
  const OURO_FLAT = 0.24; // aplatissement du disque d'accrétion vu de la caméra (ondes couchées dans son plan)
  const OURO_K = 2;                                    // grille du serpent : ×2 celle du jeu (HD)
  let ouro = null, ouroBg = null, ouroX = null;

  const ouroHole = () => (ouroBg ? { x: ouroBg.hx * 2, y: ouroBg.hy * 2, r: ouroBg.hr * 2 } : { x: W / 2, y: Math.round(H * 0.1), r: 34 });
  const ouroRad = () => 200 + 10 * ouro.rings.filter((n) => n.st !== 'dead').length; // la boucle déborde des deux côtés, se resserre à chaque anneau perdu
  function ouroLoop(i) { // place de la plaque i sur la boucle ; z < 0 : derrière le trou noir
    const o = ouro, rx = ouroRad(), a = o.ph - i * Math.PI * 2 / OURO_N;
    return { x: o.bh.x + Math.cos(a) * rx, y: o.bh.y + 46 + Math.sin(a) * rx * 0.24, z: Math.sin(a) };
  }
  // La fumée de l'écho : même boucle, plus rapide (o.ph2), et resserrée dans l'écran pour que la zone dense reste visible.
  function ouroSmokeLoop(i, di = 0) {
    const o = ouro, rx = ouroRad(), rs = rx + (Math.min(rx, W / 2 - 24) - rx) * o.smoke, a = o.ph2 - (i + di) * Math.PI * 2 / OURO_N;
    return { x: o.bh.x + Math.cos(a) * rs, y: o.bh.y + 46 + 34 * o.smoke + Math.sin(a) * rs * (0.24 + 0.1 * o.smoke), z: Math.sin(a) }; // un peu plus bas et plus ouverte : loin du bandeau du haut
  }
  const ouroEchoKind = (p) => (Object.values(BOSS_PATTERNS.boss).includes(p) ? 'boss' : 'miniboss');

  function spawnOuro(intro = true) {
    const e = spawnEnemy('boss', W / 2, 120);
    e.boss = true; e.hidden = true; e.r = 15; e.entered = true; e.targetY = 0;
    e.pattern = 'ouroboros'; e.name = 'Ouroboros'; e.fem = false;
    e.def = { ...e.def, name: 'Ouroboros', color: BOSS_NAMES.ouroboros.color };
    const gk = runDiff.over ? OURO_HP.geek : 1; // Geek galactique : pas de renaissance pour lui, mais plus de vie (Edouard, v5.0.0)
    const ringHp = Math.round(OURO_HP.ring * runDiff.hp * gk), again = Math.round(OURO_HP.again * runDiff.hp * gk);
    e.maxHp = e.hp = 4 * (ringHp + again);
    e.credits = e.def.credits + 6 * wave; e.score = e.def.score + 40 * wave;
    if (ouroBg && ouroBg.hr0 == null) ouroBg.hr0 = ouroBg.hr; // l'ombre, avant qu'elle ne se gonfle aux ondes
    ouro = { e, t: 0, ph: 0, ph2: 0, smoke: 0, zone: null, bh: ouroHole(), segs: [], rings: [], down: 0, echo: null, head: null,
      fanT: 2.2, fanN: 0, surT: OURO_SURGE.first, surge: null, waves: [], banner: null, appear: 0, mouth: 0, ringHp, again, gone: 0, frame: 0 };
    for (let i = 0; i < OURO_N; i++) ouro.segs.push(ouroLoop(i));
    ouro.head = { x: ouro.segs[0].x, y: ouro.segs[0].y };
    for (const i of OURO_RINGS) {
      const n = spawnEnemy('ouroNode', ouro.segs[i].x, ouro.segs[i].y);
      n.hp = n.maxHp = ringHp; n.i = i; n.st = 'live'; n.hidden = true; n.ouro = true;
      ouro.rings.push(n);
    }
    if (intro) ouro.intro = { t: OURO_INTRO.T0, beat: 0, em: 0, puffs: [], jolt: 0, jk: 0 };
    else ouroBite(true);
  }
  // La morsure : la boucle se ferme, le titre tombe, le combat commence (barre de vie, réparation, musique du boss).
  function ouroBite(quiet) {
    const o = ouro, e = o.e, I = OURO_INTRO;
    o.intro = null; o.appear = 1; o.mouth = 0; o.ph = I.TH_END;
    if (ouroBg && ouroBg.hr0 != null) { ouroBg.hr = ouroBg.hr0; ouroBg.dirty = true; }
    activeBoss = e;
    bossFight = { wave, kind: 'boss', hp: e.maxHp, start: runTime };
    setTrack('boss', 5); // Last Credit Standing, à partir du titre
    // boss de monde : on l'affronte à neuf
    player.hp = player.maxHp;
    if (player.shieldLvl > 0) player.shieldCharges = player.shieldLvl;
    showToast('Boss de monde : coque et boucliers réparés');
    if (quiet) return;
    const h = ouroLoop(0);
    shake = Math.max(shake, 10); sfx('bigExplode'); sfx('levelUp'); vibrate([90, 40, 140]);
    rings.push({ x: h.x, y: h.y, r: 8, max: 50, life: 0.4, color: '#ffffff' }, { x: h.x, y: h.y, r: 10, max: 120, life: 0.85, color: '#d8c8ff' });
    explode(h.x, h.y, '#ffb050', 24, 200);
    o.banner = { text: "L'OUROBOROS", sub: ['Il a commencé par la fin, ou terminé le commencement…', 'Personne ne sait vraiment.'], c: '#d8c8ff', t: 3.2 };
    o.fanT = 3.2; o.surT = OURO_SURGE.first;
  }
  // L'apparition, image par image (le serpent tourne déjà sur sa boucle, invisible, au rythme du combat).
  const ouroPuffK = (p) => 1 - (1 - Math.min(1, p.age / 2.3)) ** 2;
  const ouroIntroC = (t) => clamp((t - OURO_INTRO.COND) / (OURO_INTRO.HOLD - OURO_INTRO.COND), 0, 1); // avancée de la condensation
  function ouroPuffPos(p, c) {
    const o = ouro, k = ouroPuffK(p), off = p.off * (1 - c), rx = ouroRad() * k * (1 + off), ry = rx * (0.24 + 0.4 * (1 - k));
    return { x: o.bh.x + Math.cos(p.th) * rx, y: o.bh.y + 46 * k + Math.sin(p.th) * ry * (1 + off * 0.6), k, z: Math.sin(p.th) };
  }
  function ouroIntroStep(e, dt) {
    const o = ouro, I = o.intro, X = OURO_INTRO;
    I.t += dt; const t = I.t;
    // soubresauts : l'ombre se gonfle d'un coup puis se rétracte, une onde court sur le disque
    while (I.beat < X.JOLTS.length && t >= X.JOLTS[I.beat]) {
      const k = I.beat++, f = k / (X.JOLTS.length - 1);
      I.jolt = 1; I.jk = 0.4 + 0.6 * f; shake = Math.max(shake, 4 + 6 * f); vibrate(Math.round(40 + 60 * f)); sfx('bigExplode');
      rings.push({ x: o.bh.x, y: o.bh.y, r: o.bh.r, max: 110 + 60 * f + o.bh.r, life: 0.8, color: f > 0.6 ? '#e0b8ff' : '#c07bff', flat: OURO_FLAT }); // violet, dans le plan du disque (Edouard)
    }
    I.jolt = Math.max(0, I.jolt - dt * 4.5);
    const sw = I.jolt > 0 ? Math.sin(Math.PI * Math.min(1, (1 - I.jolt) * 1.6)) * I.jk : 0, br = 0.5 + 0.5 * Math.sin(t * 5);
    const ej = clamp((t - X.T0 + 0.5) / 0.5, 0, 1) * (1 - clamp((t - X.OUT) / 0.6, 0, 1));
    I.sw = sw * ej;
    if (ouroBg && ouroBg.hr0 != null) { ouroBg.hr = ouroBg.hr0 * (1 + (0.025 * br + 0.32 * sw) * ej); ouroBg.dirty = true; }
    // fumée : un filet qui tourne en sortant de l'ombre, puis remplit tout le tour du trou noir
    if (t >= X.OUT && t < X.SMOKE_END) {
      I.em += dt * (70 + 80 * clamp((t - X.OUT) / 1.5, 0, 1));
      while (I.em >= 1) { I.em--; I.puffs.push({ th: X.TH_END + (t - X.OUT) * 3 + rand(-0.9, 0.9) * clamp((t - X.OUT) / 1.2, 0.3, 1), age: 0, off: rand(-0.28, 0.28), sz: rand(0.7, 1.3), st: Math.random(), tw: rand(0, Math.PI * 2) }); }
    }
    for (const p of I.puffs) { p.age += dt; p.th += dt * (0.45 + 2 * (1 - ouroPuffK(p))); }
    // le serpent, invisible, prend forme de la queue à la tête ; la gueule s'ouvre au ras de la queue, et attend
    o.ph = X.TH_END - 0.45 * (X.BITE - t);
    for (let i = 0; i < OURO_N; i++) Object.assign(o.segs[i], ouroLoop(i));
    o.head.x = o.segs[0].x; o.head.y = o.segs[0].y;
    o.appear = t < X.COND ? 0 : ouroIntroC(t);
    o.mouth = t > X.HOLD - 0.7 ? Math.min(1, (t - X.HOLD + 0.7) / 0.6) : 0;
    for (const n of o.rings) { n.x = o.segs[n.i].x; n.y = o.segs[n.i].y; n.hidden = true; }
    e.x = -999; e.y = -999; // rien ne mord avant la morsure
    if (t >= X.BITE - 0.6 && !I.music) { I.music = true; setTrack('boss', 5); } // le fondu de 1,2 s tombe sur le titre
    if (t >= X.BITE) ouroBite();
  }

  function updateOuro(e, dt) {
    const o = ouro;
    if (!o || o.e !== e) return;
    o.t += dt; o.frame += 1;
    if (o.banner && (o.banner.t -= dt) <= 0) o.banner = null;
    if (o.intro) { ouroIntroStep(e, dt); return; }
    if (o.hz) { hzStep(e, dt); return; }
    o.mouth = Math.max(0, o.mouth - dt * 1.5);
    if (ouroBg && o.frame % 3 === 0) ouroBg.dirty = true; // le disque tourne (rendu du décor une image sur trois)
    const live = o.rings.filter((n) => n.st !== 'dead').length;
    o.ph += dt * (0.45 + 0.18 * (4 - live));
    // le serpent garde sa boucle et se mord la queue, écho ou pas
    const ec = o.echo, loop0 = ouroLoop(0), hx = loop0.x, hy = loop0.y;
    o.head.x = hx; o.head.y = hy;
    const segs = o.segs;
    for (let i = 0; i < OURO_N; i++) Object.assign(segs[i], ouroLoop(i));
    // la fumée : se forme pendant l'écho, tourne plus vite que le serpent ; reformé, il reprend sa place
    const wt = o.wait; // anneau abattu : on laisse finir l'attaque en cours, puis la fumée tourne OURO_WAIT s, puis l'écho
    if (wt) {
      if (wt.T < 0) { if (!(o.surge || o.pre || o.suck || o.orbit)) wt.T = 0; } // le dernier anneau laser est parti : l'attaque est finie
      else if ((wt.T += dt) >= OURO_WAIT) {
        o.wait = null; wt.ring.st = 'echo';
        o.echo = { ring: wt.ring, world: wt.world, k: 0, T: 0, age: 0, p: null };
        ouroEchoSpawn(o.echo, OURO_ECHO[o.echo.world][0]);
      }
    }
    o.smoke = clamp(o.smoke + (ec || (wt && wt.T >= 0) ? dt : -dt) / OURO_SMOKE_T, 0, 1);
    if (o.smoke > 0) o.ph2 += dt * (0.45 + 0.18 * (4 - live)) * OURO_SMOKE_K; else o.ph2 = o.ph;
    if (ec) {
      ec.T += dt; ec.age += dt;
      if (ec.T >= OURO_SWAP) { // au tour de l'autre boss du monde
        ouroDismiss(ec.p);
        ec.k ^= 1; ec.T = 0; ec.age = 0;
        ouroEchoSpawn(ec, OURO_ECHO[ec.world][ec.k]);
      }
      // la zone dense suit la fumée ; le pantin y est collé, sauf le Squale qui s'en détache pour charger
      const zp = ouroSmokeLoop(ec.ring.i), p = ec.p, free = p.pattern === 'charge' && p.phase !== 'patrol';
      if (!o.zone) o.zone = { x: zp.x, y: zp.y, z: zp.z };
      if (!free) { p.x = o.zone.x; p.y = o.zone.y; }
      moveEnemy(p, dt);
      const tx = free ? p.x : zp.x, ty = free ? p.y : zp.y, kz = 1 - Math.exp(-dt * (free ? 14 : 10));
      o.zone.x += (tx - o.zone.x) * kz; o.zone.y += (ty - o.zone.y) * kz; o.zone.z = free ? 1 : zp.z;
      if (!free) { p.x = o.zone.x; p.y = o.zone.y; }
      e.x = o.zone.x; e.y = o.zone.y; // ce qui mord, c'est la zone dense (le Squale qui charge)
    } else {
      o.zone = null;
      e.x = hx; e.y = hy; // la gueule mord : le boss (invisible) est la tête
    }
    // les anneaux : seuls ceux de devant se touchent ; pendant un écho, seulement la zone dense (sauf derrière le trou noir)
    let hpLeft = 0;
    const bh = o.bh;
    for (const n of o.rings) {
      const zn = ec && n === ec.ring && o.zone, s = zn || segs[n.i];
      n.x = s.x; n.y = s.y;
      const behind = (zn ? zn.z : s.z) < 0 && Math.hypot(n.x - bh.x, n.y - bh.y) < bh.r + 6; // derrière, il reste touchable, sauf caché par l'ombre du trou noir (v4.0.27 : le dernier anneau n'était touchable que 26 % du temps)
      n.hidden = n.st === 'dead' || n.st === 'wait' || o.appear < 1 || behind || n.x < 12 || n.x > W - 12 || (ec ? n !== ec.ring : o.smoke > 0.3); // hors de l'écran : intouchable
      hpLeft += n.st === 'live' ? Math.max(0, n.hp) + o.again : n.st === 'echo' || n.st === 'wait' ? Math.max(0, n.hp) : 0;
    }
    e.hp = Math.max(1, hpLeft);
    // hors écho, serpent reformé : salves de six éventails visés depuis la gueule (Edouard : 6 au lieu de 3, cadence d'origine)
    if (!ec && !o.wait && o.smoke <= 0 && o.appear >= 1) {
      o.fanT -= dt;
      if (o.fanT <= 0) {
        const a0 = Math.atan2(player.y - hy, player.x - hx);
        for (let i = 0; i < 5; i++) bossBullet(e, a0 + (i - 2) * 0.2, 180); // la vitesse des éventails visés des autres boss (Edouard)
        sfx('bossShot'); o.mouth = 1;
        o.fanN = (o.fanN + 1) % 6;
        o.fanT = o.fanN ? 0.7 : sigCd(1.8);
      }
    }
    ouroSurge(e, dt);
    // braises de la partie chaude, givre de la queue
    if (Math.random() < 0.5 * (1 - o.smoke)) { const s = segs[Math.floor(Math.random() * 28)]; if (s.z >= 0) particles.push({ x: s.x + rand(-5, 5), y: s.y + rand(-5, 5), vx: rand(-12, 12), vy: rand(-28, -6), life: rand(0.4, 0.9), max: 0.9, color: '#ffb050', size: 1.5 }); }
    if (Math.random() < 0.3 * (1 - o.smoke)) { const s = segs[OURO_N - 1 - Math.floor(Math.random() * 16)]; if (s.z >= 0) particles.push({ x: s.x + rand(-5, 5), y: s.y + rand(-5, 5), vx: rand(-6, 6), vy: rand(-6, 6), life: rand(0.3, 0.6), max: 0.6, color: '#d8f8ff', size: 1.5 }); }
  }

  // Onde du trou noir : annonce (ondes, ombre gonflée, couloir), puis la vague d'éclats du disque à une seule brèche.
  function ouroSurge(e, dt) {
    const o = ouro, S = OURO_SURGE, bh = o.bh;
    // les anneaux laser lancés : ils s'étendent ; touché si le vaisseau est dans l'épaisseur, hors de la brèche
    const far = Math.hypot(Math.max(bh.x, W - bh.x), H - bh.y) + 30;
    for (const wv of o.waves) {
      wv.R += S.v * runDiff.shot * dt;
      const dx = player.x - bh.x, dy = player.y - bh.y, d = Math.hypot(dx, dy);
      if (player.inv <= 0 && Math.abs(d - wv.R) < S.w / 2 + 2 && Math.abs(angDiff(Math.atan2(dy, dx), wv.lane)) > S.gap) { damagePlayer("Onde de l'Ouroboros"); if (state !== 'playing') return; }
    }
    o.waves = o.waves.filter((wv) => wv.R < far);
    ouroSuckStep(dt); if (state !== 'playing') return;
    ouroOrbitStep(dt); if (state !== 'playing') return;
    let s = o.surge;
    if (!s) {
      if (o.appear < 1 || o.gone > 0 || o.echo || (o.wait && !o.pre) || o.smoke > 0) return; // pendant les échos, les attaques du serpent s'arrêtent (Edouard) ; anneau abattu : on finit seulement l'attaque en cours
      if (o.surT > 0 && (o.surT -= dt) > 0) return;
      if (!(o.pre && o.pre.done)) { // d'abord l'aspiration ou les orbites, l'une après l'autre
        if (!o.pre) { o.preK = (o.preK || 0) + 1; if (o.preK % 2) o.pre = o.suck = { T: 0, n: 0, comets: [], done: false }; else { ouroOrbitStart(); o.pre = o.orbit; } }
        return;
      }
      o.pre = null;
      o.surT = 0;
      s = o.surge = { T: 0, warn: sigWarn(S.warn), left: S.n, lane: 0, pulse: 0 }; // 3 anneaux laser à la suite (Edouard)
      ouroLane(s, 0);
    }
    s.T += dt;
    if (s.T < s.warn) { // le trou noir tressaille : une onde toutes les 0,4 s, de plus en plus forte
      const k = s.T / s.warn;
      if (s.T >= s.pulse) {
        s.pulse += 0.4;
        rings.push({ x: bh.x, y: bh.y, r: bh.r, max: 90 + 110 * k, life: 0.55, color: k > 0.6 ? '#e0b8ff' : '#c07bff', flat: OURO_FLAT }); // violet, dans le plan du disque
        shake = Math.max(shake, 2 + 4 * k); vibrate(Math.round(20 + 40 * k)); sfx('charge');
      }
      if (ouroBg) { ouroBg.hr = ouroBg.hr0 * (1 + 0.3 * k * (0.7 + 0.3 * Math.sin(s.T * 30))); ouroBg.dirty = true; }
      return;
    }
    // la vague : un anneau laser part du bord de l'ombre, sauf dans la brèche, et emporte des éclats du disque
    if (ouroBg) { ouroBg.hr = ouroBg.hr0; ouroBg.dirty = true; }
    o.waves.push({ R: bh.r + 6, lane: s.lane });
    for (let i = 0; i < 46; i++) {
      const a = -0.3 + Math.random() * (Math.PI + 0.6); if (Math.abs(angDiff(a, s.lane)) < S.gap) continue;
      const v = S.v * rand(0.85, 1), c = Math.cos(a), sn = Math.sin(a);
      particles.push({ x: bh.x + c * bh.r * 2.2, y: bh.y + sn * bh.r * 0.5, vx: c * v, vy: sn * v, life: rand(0.8, 1.6), max: 1.6, color: ['#ffffff', '#ffd27a', '#ff8a3a'][i % 3], size: rand(1.5, 3) });
    }
    rings.push({ x: bh.x, y: bh.y, r: bh.r, max: 320, life: 0.6, color: '#ffffff' });
    shake = Math.max(shake, 9); freeze = Math.max(freeze, 0.05); sfx('blast'); vibrate([80, 30, 60]);
    if (--s.left > 0) { // la réplique : brèche décalée, annonce plus courte
      s.T = 0; s.pulse = 0; s.warn = sigWarn(S.again);
      ouroLane(s, (Math.random() < 0.5 ? 1 : -1) * rand(S.shift[0], S.shift[1]));
    } else { o.surge = null; o.surT = sigCd(o.echo ? S.echoCd : S.cd); }
  }
  // ---------------------------------------------------------------------------
  // Aspiration (Edouard, 2026-12-18 : « l'immobilité doit être punie » ; « le trou noir qui aspire des particules qui nous
  // font mal, des trajectoires comme les comètes, en plasma, bleu puis jaune orangé juste avant d'être englouties ; 2 à la
  // fois, 3 vagues »). Avant chaque onde laser : 3 vagues de 3 traînées de plasma (2 à l'origine, 3 demandées par Edouard) qui partent de derrière le vaisseau (bas
  // et flancs) et filent en courbe vers le trou noir, en accélérant. Chaque vague est annoncée (bande pointillée) ; une des
  // deux passe par le vaisseau au début de l'annonce (règle des zones), l'autre ailleurs dans le bas de l'écran.
  // ---------------------------------------------------------------------------
  const OURO_SUCK = { waves: 3, n: 3, gap: 1.0, warn: 0.8, fly: 1.35, band: 30, hit: 9, tail: 16 };
  function ouroSuckLane(through) { // une courbe (Bézier) d'un bord bas vers le bord de l'ombre, qui passe par « through » à mi-chemin
    const bh = ouro.bh, side = Math.random();
    const S = side < 0.5 ? [rand(30, W - 30), H + 30] : side < 0.75 ? [-30, rand(H * 0.55, H - 30)] : [W + 30, rand(H * 0.55, H - 30)];
    const E = [bh.x + rand(-0.5, 0.5) * bh.r, bh.y + bh.r * 0.4];
    const C = [2 * through[0] - (S[0] + E[0]) / 2, 2 * through[1] - (S[1] + E[1]) / 2];
    const path = []; for (let k = 0; k <= 40; k++) path.push(ouroBez(S, C, E, k / 40));
    return { S, C, E, path };
  }
  function ouroBez(S, C, E, u) { const v = 1 - u; return [v * v * S[0] + 2 * v * u * C[0] + u * u * E[0], v * v * S[1] + 2 * v * u * C[1] + u * u * E[1]]; }
  function ouroSuckWave() {
    const o = ouro, sk = o.suck, warn = sigWarn(OURO_SUCK.warn);
    const a = ouroSuckLane([player.x, player.y]); // celle-ci passe par le vaisseau
    const lanes = [a], xs = [player.x]; // les autres : ailleurs dans le bas de l'écran, écartées les unes des autres
    for (let j = 1; j < OURO_SUCK.n; j++) {
      let p = [rand(30, W - 30), rand(H * 0.5, H - 60)];
      for (let k = 0; k < 12 && xs.some((x) => Math.abs(p[0] - x) < 70); k++) p = [rand(30, W - 30), rand(H * 0.5, H - 60)];
      xs.push(p[0]); lanes.push(ouroSuckLane(p));
    }
    for (const L of lanes) sk.comets.push({ ...L, t: -warn, warn, hist: [], x: L.S[0], y: L.S[1], u: 0, aim: L === a ? [player.x, player.y] : null });
    sfx('charge'); vibrate(30);
  }
  function ouroSuckStep(dt) {
    const o = ouro, sk = o.suck, S = OURO_SUCK, bh = o.bh;
    if (!sk) return;
    sk.T += dt;
    if (sk.n < S.waves && sk.T >= sk.n * S.gap) { sk.n += 1; ouroSuckWave(); }
    for (const c of sk.comets) {
      c.t += dt;
      if (c.t < 0) continue;
      if (!c.flying) { c.flying = true; sfx('whoosh'); }
      c.u = Math.min(1, (c.t / (S.fly / runDiff.shot)) ** 1.7); // lent au départ, de plus en plus vite vers le trou
      [c.x, c.y] = ouroBez(c.S, c.C, c.E, c.u);
      c.hist.unshift([c.x, c.y]); if (c.hist.length > S.tail) c.hist.pop();
      if (c.u >= 1) { // englouti
        c.dead = true; rings.push({ x: c.E[0], y: c.E[1], r: 4, max: 40, life: 0.4, color: '#ffd27a' }); explode(c.E[0], c.E[1], '#ff8a3a', 10, 120); shake = Math.max(shake, 3);
        if (ouroBg) { ouroBg.hr = ouroBg.hr0 * 1.06; ouroBg.dirty = true; }
        continue;
      }
      if (Math.random() < 0.6) particles.push({ x: c.x + rand(-3, 3), y: c.y + rand(-3, 3), vx: (bh.x - c.x) * 0.3, vy: (bh.y - c.y) * 0.3, life: rand(0.2, 0.4), max: 0.4, color: ouroPlasmaC(c.u, 0), size: 2 });
      if (player.inv <= 0) { // la tête et le début de la traînée brûlent
        let hit = (c.x - player.x) ** 2 + (c.y - player.y) ** 2 < (player.r + S.hit) ** 2;
        for (let k = 2; k < 8 && !hit && k < c.hist.length; k += 2) hit = (c.hist[k][0] - player.x) ** 2 + (c.hist[k][1] - player.y) ** 2 < (player.r + 2) ** 2;
        if (hit) { damagePlayer('Plasma aspiré'); if (state !== 'playing') return; }
      }
    }
    sk.comets = sk.comets.filter((c) => !c.dead);
    if (ouroBg && ouroBg.hr0 != null && ouroBg.hr > ouroBg.hr0 && !o.surge) { ouroBg.hr = Math.max(ouroBg.hr0, ouroBg.hr - dt * 4); ouroBg.dirty = true; }
    if (!sk.done && sk.n >= S.waves && sk.T >= (S.waves - 1) * S.gap + sigWarn(S.warn)) sk.done = true; // la dernière vague vole : l'onde laser peut s'annoncer
    if (sk.done && !sk.comets.length) o.suck = null;
  }
  // bleu de glace au départ, plasma jaune puis orangé juste avant l'horizon ; layer : 0 cœur, 1 bord
  function ouroPlasmaC(u, layer) {
    const st = layer ? [[0, '#3e7eb0'], [0.45, '#3e7eb0'], [0.8, '#d86a10'], [1, '#ff4a08']] : [[0, '#9fe8ff'], [0.45, '#9fe8ff'], [0.8, '#ffd27a'], [1, '#ff8a3a']];
    u = clamp(u, 0, 1); let i = 1; while (i < st.length - 1 && u > st[i][0]) i++;
    return mixHex(st[i - 1][1], st[i][1], clamp((u - st[i - 1][0]) / (st[i][0] - st[i - 1][0]), 0, 1));
  }
  function drawOuroSuck() {
    const sk = ouro && ouro.suck; if (!sk) return;
    const t = performance.now() / 1000, blink = Math.floor(t * 10) % 2;
    for (const c of sk.comets) {
      if (c.t < 0) { // annonce : la bande, ses bords en tirets, le cœur pointillé, le viseur sur le vaisseau
        const k = 1 + c.t / c.warn, P = c.path, hw = OURO_SUCK.band / 2;
        fx.globalAlpha = 0.25 + 0.35 * k;
        for (let i = 0; i + 1 < P.length; i += 2) {
          const q = P[i + 1], dx = q[0] - P[i][0], dy = q[1] - P[i][1], m = Math.hypot(dx, dy) || 1;
          for (const sg of [1, -1]) { fx.fillStyle = blink ? '#ffd27a' : '#9fe8ff'; fx.fillRect(Math.round((P[i][0] - sg * dy / m * hw) / 2), Math.round((P[i][1] + sg * dx / m * hw) / 2), 1, 1); }
        }
        fx.globalAlpha = 0.5 + 0.5 * k; dotted(P, blink ? '#ffffff' : '#9fe8ff', t, 5);
        if (c.aim) viseur(c.aim[0], c.aim[1], blink ? '#ffffff' : '#9fe8ff');
        fx.globalAlpha = 1;
        continue;
      }
      const h = c.hist; // traînée : plus large à la tête, la couleur suit la chaleur
      for (let i = h.length - 1; i >= 1; i--) { const f = 1 - i / h.length; fx.globalAlpha = 0.85 * f; pxEllipse(h[i][0] / 2, h[i][1] / 2, 0.8 + 3.6 * f, 0.8 + 3.6 * f, ouroPlasmaC(c.u - i * 0.01, i > 4 ? 1 : 0)); }
      fx.globalAlpha = 1;
      const X = c.x / 2, Y = c.y / 2;
      pxEllipse(X, Y, 6, 6, ouroPlasmaC(c.u, 1)); pxEllipse(X - 0.5, Y - 0.5, 4.4, 4.4, ouroPlasmaC(c.u, 0)); pxEllipse(X - 1, Y - 1, 2.2, 2.2, '#ffffff');
    }
    fx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------------------
  // Orbites (Edouard, 2026-12-18) : 3 comètes passent d'un bord à l'autre en arc de cercle autour du trou noir, 4 fois,
  // chaque passage sur un arc plus serré ; au dernier, l'arc plonge dans le trou. Elles partent l'une après l'autre : la
  // suivante prend l'arc que la précédente vient de quitter. Elles ne visent pas le vaisseau. Chaque arc est annoncé en
  // pointillé pendant que la comète fait demi-tour hors de l'écran.
  // ---------------------------------------------------------------------------
  const OURO_ORBIT = { n: 3, passes: 4, pass: 0.85, turn: 0.45, hit: 9, tail: 64, low: 60 };
  function ouroOrbitR(j) { // rayon de l'arc j : du bas de l'écran vers un peu plus d'un demi-écran
    const bh = ouro.bh, R0 = H - OURO_ORBIT.low - bh.y, R3 = W / 2 + 40;
    return R0 - (R0 - R3) * j / (OURO_ORBIT.passes - 1);
  }
  function ouroOrbitArc(R) { // angles d'entrée et de sortie (bord droit, bord gauche) d'un arc de rayon R
    const bh = ouro.bh;
    return [Math.acos(clamp((W + 30 - bh.x) / R, -1, 1)), Math.acos(clamp((-30 - bh.x) / R, -1, 1))];
  }
  function ouroOrbitPos(c, j, p) { // comète c au passage j, avancement p (0 à 1)
    const bh = ouro.bh, O = OURO_ORBIT, R = ouroOrbitR(j), [a0, a1] = ouroOrbitArc(R), dir = c.side ? -1 : 1; // toutes dans le même sens (Edouard)
    const a = dir > 0 ? a0 + (a1 - a0) * p : a1 + (a0 - a1) * p;
    let r = R;
    if (j === O.passes - 1) r = R - (R - bh.r * 0.5) * hzEase((p - 0.15) / 0.75); // le dernier arc plonge dans le trou noir
    return [bh.x + Math.cos(a) * r, bh.y + Math.sin(a) * r];
  }
  function ouroOrbitStart() {
    const O = OURO_ORBIT, side = Math.random() < 0.5 ? 0 : 1, step = (O.pass + O.turn) / runDiff.shot;
    ouro.orbit = { T: 0, done: false, comets: Array.from({ length: O.n }, (_, k) => ({ t: -k * step - O.turn, side, hist: [], x: -99, y: -99, j: 0, p: 0, on: false })) };
    sfx('charge');
  }
  function ouroOrbitStep(dt) {
    const o = ouro, ob = o.orbit, O = OURO_ORBIT;
    if (!ob) return;
    const step = (O.pass + O.turn) / runDiff.shot, pass = O.pass / runDiff.shot;
    for (const c of ob.comets) {
      c.t += dt;
      if (c.t < 0) { c.on = false; c.j = 0; c.p = 0; continue; } // pas encore là : son premier arc est annoncé
      c.j = Math.floor(c.t / step); const tt = c.t - c.j * step;
      if (c.j >= O.passes) { c.dead = true; continue; }
      c.on = tt < pass; c.p = Math.min(1, tt / pass);
      if (!c.on) { c.hist.length = 0; if (c.j === O.passes - 1) { c.dead = true; o.orbit.sunk = (o.orbit.sunk || 0) + 1; const bh = o.bh; rings.push({ x: bh.x, y: bh.y + bh.r * 0.4, r: 4, max: 50, life: 0.45, color: '#ffd27a' }); explode(bh.x, bh.y + bh.r * 0.4, '#ff8a3a', 12, 130); shake = Math.max(shake, 4); } continue; }
      if (tt < dt * 1.5) sfx('whoosh');
      c.heat = c.j === O.passes - 1 ? 0.8 + 0.2 * c.p : 0.45 + 0.35 * c.j / (O.passes - 1); // plus l'arc est serré, plus elle vire au jaune
      [c.x, c.y] = ouroOrbitPos(c, c.j, c.p);
      c.hist.unshift([c.x, c.y]); if (c.hist.length > O.tail) c.hist.pop();
      if (player.inv <= 0) {
        let hit = (c.x - player.x) ** 2 + (c.y - player.y) ** 2 < (player.r + O.hit) ** 2;
        for (let k = 2; k < 8 && !hit && k < c.hist.length; k += 2) hit = (c.hist[k][0] - player.x) ** 2 + (c.hist[k][1] - player.y) ** 2 < (player.r + 2) ** 2;
        if (hit) { damagePlayer('Comète en orbite'); if (state !== 'playing') return; }
      }
    }
    ob.comets = ob.comets.filter((c) => !c.dead);
    const last = ob.comets[ob.comets.length - 1];
    if (!ob.done && (!last || (last.j === O.passes - 1 && last.on))) ob.done = true; // la dernière plonge : l'onde laser peut s'annoncer
    if (!ob.comets.length) o.orbit = null;
  }
  function drawOuroOrbit() {
    const ob = ouro && ouro.orbit; if (!ob) return;
    const O = OURO_ORBIT, t = performance.now() / 1000, blink = Math.floor(t * 10) % 2;
    for (const c of ob.comets) { // l'arc à venir, en pointillé, pendant le demi-tour hors de l'écran
      if (c.on) continue;
      const j = c.t < 0 ? 0 : c.j + 1; if (j >= O.passes) continue;
      const P = []; for (let k = 0; k <= 48; k++) P.push(ouroOrbitPos(c, j, k / 48));
      fx.globalAlpha = 0.8; dotted(P, blink ? '#ffffff' : '#9fe8ff', t, 5); fx.globalAlpha = 1;
    }
    for (const c of ob.comets) {
      if (!c.on) continue;
      const h = c.hist;
      for (let i = h.length - 1; i >= 1; i--) { const f = 1 - i / h.length; fx.globalAlpha = 0.85 * f; pxEllipse(h[i][0] / 2, h[i][1] / 2, 0.8 + 3.6 * f, 0.8 + 3.6 * f, ouroPlasmaC(c.heat - i * 0.01, i > 4 ? 1 : 0)); }
      fx.globalAlpha = 1;
      const X = c.x / 2, Y = c.y / 2;
      pxEllipse(X, Y, 6, 6, ouroPlasmaC(c.heat, 1)); pxEllipse(X - 0.5, Y - 0.5, 4.4, 4.4, ouroPlasmaC(c.heat, 0)); pxEllipse(X - 1, Y - 1, 2.2, 2.2, '#ffffff');
    }
    fx.globalAlpha = 1;
  }

  // La brèche : décalée du vaisseau (il doit bouger), toujours dans l'écran ; d : décalage voulu par rapport à la précédente.
  function ouroLane(s, d) {
    const bh = ouro.bh, toShip = Math.atan2(player.y - bh.y, player.x - bh.x);
    let a = d ? s.lane + d : toShip + (Math.random() < 0.5 ? 1 : -1) * rand(0.3, 0.5);
    const lo = Math.atan2(H - 40 - bh.y, W - 30 - bh.x), hi = Math.atan2(H - 40 - bh.y, 30 - bh.x); // la brèche doit sortir par le bas de l'écran
    if (a < lo || a > hi) a = d ? s.lane - d : toShip - (a - toShip);
    s.lane = clamp(a, lo, hi);
  }

  // Un anneau tombe : la première fois il se reforme et l'écho commence ; la seconde, il est perdu pour de bon.
  function ouroRingDown(n) {
    const o = ouro;
    n.hp = 0;
    if (!o) { n.dead = true; return; }
    explode(n.x, n.y, n.st === 'echo' ? '#ffffff' : OURO_RING_C.live, 30, 260);
    rings.push({ x: n.x, y: n.y, r: 8, max: 90, life: 0.4, color: '#ffffff' });
    shake = Math.max(shake, 10); freeze = 0.08; sfx('bigExplode'); vibrate([60, 30, 90]);
    if (n.st === 'live') {
      o.down += 1; n.st = 'wait'; n.hp = n.maxHp = o.again;
      o.wait = { ring: n, world: Math.min(4, o.down), T: -1 }; // l'attaque en cours finit, la fumée tourne, puis l'écho (updateOuro)
    } else {
      n.st = 'dead'; n.dead = true; n.killed = true; n.hidden = true;
      if (o.wait && o.wait.ring === n) o.wait = null;
      ouroDismiss(o.echo && o.echo.p);
      o.echo = null; o.fanT = OURO_SMOKE_T + sigCd(1.5); o.surT = OURO_SMOKE_T + sigCd(1.5); // la fumée redevient serpent, puis il attaque
      o.banner = { text: 'ANNEAU BRISÉ', sub: o.rings.filter((r) => r.st !== 'dead').length + ' / 4', c: '#fff0c0', t: 1.6 };
      if (o.rings.every((r) => r.st === 'dead')) hzStart(); // forme 2 : dans l'horizon
    }
  }

  // Le pantin de l'écho : un boss du monde, en rage, que personne ne voit ni ne touche ; collé à la zone dense de la fumée.
  function ouroEchoSpawn(ec, pattern) {
    const z = ouro.zone || ec.ring, kind = ouroEchoKind(pattern), p = spawnEnemy(kind, clamp(z.x, 30, W - 30), 0);
    if (enemies[enemies.length - 1] === p) enemies.pop(); // hors de la liste : ni cible, ni dégâts, ni dessin
    const named = BOSS_NAMES[pattern];
    Object.assign(p, {
      boss: true, echo: true, entered: true, hp: 400, maxHp: 1000, credits: 0, score: 0, // en rage : moins de la moitié de sa vie
      targetY: kind === 'boss' ? 140 : 118, attackCd: 1.2, charge: 0, step: 0, burst: 0, burstT: 0,
      spiral: 0, spiralT: 0, spiralA: 0, arms: 2, pattern, name: 'Ouroboros', fem: false,
      phase: 'patrol', phaseT: 0, glow: 0, patrolT: 0, zoneCd: 1.5, shotCd: 2, escortCd: 0,
    });
    p.def = { ...p.def, color: (named && named.color) || p.def.color };
    if (runDiff.over) Object.assign(p, { over: true, overCd: 1.5, pinceCd: 0 }); // Geek galactique : l'écho joue aussi l'attaque de surcharge du boss (Edouard, v5.0.0)
    p.y = z.y;
    if (pattern === 'torchere') { // la station passe directement à sa deuxième forme
      p.targetY = p.y = TORCH_Y; p.r = 46;
      updateTorchere(p, 0, false);
      for (const m of enemies) if (m.owner === p) m.dead = true;
      Object.assign(p, { form: 2, broken: {}, tst: 'deploy', tT: 0, rot: 2, rotFrom: 2, rotTo: 2, lastSlot: -1 });
      spawnModules4(p);
    }
    ec.p = p; // pas de bandeau ni de sirène : on rejoue seulement les attaques (Edouard)
  }
  // Fin d'un pantin : ses zones annoncées et ses aides disparaissent avec lui (ses tirs déjà lancés restent).
  function ouroDismiss(p) {
    if (!p || p.dead) return;
    p.dead = true;
    hazards = hazards.filter((h) => h.owner !== p);
    for (const x of enemies) if (x.owner === p && !x.dead) { x.dead = true; explode(x.x, x.y, '#c07bff', 8, 120); }
    for (const x of enemies) if (x.float) x.float = false; // la glace en suspension retombe
  }
  function ouroDefeated() {
    const o = ouro, e = o.e;
    if (o.surge && ouroBg) { ouroBg.hr = ouroBg.hr0; ouroBg.dirty = true; }
    o.surge = null; o.waves = []; o.suck = null; o.orbit = null; o.pre = null;
    e.dead = true; e.killed = true;
    kills += 1; score += e.score; runCredits += e.credits;
    bossKilled(e);
    save.ouroWins = (save.ouroWins || 0) + 1; writeSave();
    for (const x of enemies) if (!x.dead && x !== e) { x.dead = true; explode(x.x, x.y, '#c07bff', 8, 140); } // ce qu'il a fait naître s'efface avec lui
    o.gone = 0.001;
    for (let i = 0; i < OURO_N; i += 4) explode(o.segs[i].x, o.segs[i].y, i % 8 ? '#ff9a3a' : '#d8c8ff', 6, 160);
  }

  // ---------------------------------------------------------------------------
  // Cinématique de fin (piste D « le saut dans le passé », validée par Edouard le 2026-12-11)
  // Dans le noir, le vaisseau seul : le Général félicite par radio. Puis le temps se distord, ralentit et s'arrête
  // (cadran de la Dilatation autour du vaisseau, poussière qui se fige, silence). Un point blanc, un trou blanc, grossit
  // jusqu'à remplir l'écran ; on en sort au hangar, avant la mission : le Général demande où on était passé (réplique
  // selon le nombre de victoires, GENERAL_LINES.dejavu), puis l'écran de victoire et la phrase de fin (FIN_PHRASE).
  // ---------------------------------------------------------------------------
  const FIN = { RADIO: 1.2, LOST: 2.2, FREE: 6, WHITE: 3.4, AFTER: 0.5, SIZE: 14, LH: 19 };
  // La radio du Général, de plus en plus lente : il cherche à joindre le pilote, puis plus de signal (Edouard, v4.0.31).
  const FIN_RADIO = "Pilote ! Bravo, il est tombé ! Pilote, tu me reçois ? … Pilote ? Réponds… Je n'ai plus de signal…";
  let fin = null;
  // Générique (v5.0.1, demandé par Edouard le 2026-12-18) : entre la radio perdue du Général et le noir où il ne se passe
  // rien. Les noms descendent vers le vaisseau, qui tire un double trait tant qu'on le pilote : chaque coup les rend plus transparents.
  // Les neuf Claude : l'humour de répétition est voulu (Edouard). Bande-son : Gemini. À la fin, les deux auteurs.
  const CREDITS = [
    ['titre', 'NÉBULEUSE'],
    ['role', 'Direction artistique', 'Claude Money'],
    ['role', 'Level design', 'Claude Level-Strauss'],
    ['role', 'Cinématiques', 'Claude Le Loop'],
    ['role', 'Saut dans le passé', 'Claude Sautet'],
    ['role', 'Débogage', 'Claude Debuggsy'],
    ['role', 'Combats', 'Claude Van Drame'],
    ['role', 'Équilibrage des PV', 'Claude Riche'],
    ['role', 'Effets de lumière', "Claude L'Or-rayon"],
    ['role', 'Distorsions du temps', "Claude Brasse-l'heure"],
    ['section', 'BANDE-SON'],
    ['role', '« Last Credit Standing »', 'Gemini Hendrix'],
    ['role', '« Under the Weight of Iron »', 'Gemini Page'],
    ['fin', 'Un jeu de', 'Claude', 'Edouard Kolf'],
  ];
  const CRED = { V: 80, GAP: { titre: 80, role: 62, section: 46 }, HOLD: 3, OUT: 1, HIT: 0.05, MIN: 0.12, FIRE: 0.1, SHOT: 640 }; // MIN : un nom ne s'efface jamais tout à fait
  function creditsStart() { // le rouleau : chaque entrée a sa place (dy, au-dessus de la précédente), sa boîte de tir et son opacité
    let dy = 0; const rows = [];
    for (const c of CREDITS) {
      const k = c[0];
      if (k === 'fin') dy += H * 0.6; // les deux noms arrivent seuls : la bande-son est sortie par le bas quand ils s'arrêtent
      setFont(k === 'titre' ? 30 : k === 'fin' ? 26 : 19, '800');
      const name = k === 'role' ? c[2] : k === 'fin' ? c[3] : c[1];
      rows.push({ c, dy, a: 1, hit: 0, hw: ctx.measureText(name).width / 2 + 8, hh: k === 'titre' ? 18 : k === 'section' ? 10 : k === 'role' ? 22 : 70 });
      dy += CRED.GAP[k] || 0;
    }
    const last = rows[rows.length - 1];
    return { rows, y: 0, stop: last.dy + 60 + H * 0.36, hold: 0, out: 0, shots: [], fire: 0 }; // y : défilement ; les deux noms s'arrêtent vers le tiers haut
  }
  const credY = (C, r) => -60 + C.y - r.dy; // l'entrée descend depuis le haut de l'écran
  function creditsStep(F, dt) {
    const C = F.cred, P = player;
    if (C.y < C.stop) C.y = Math.min(C.stop, C.y + CRED.V * dt * Math.min(1, F.t / 0.8));
    else if ((C.hold += dt) >= CRED.HOLD) C.out = Math.min(1, C.out + dt / CRED.OUT);
    C.fire -= dt;
    const touch = drag || ['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'a', 'd', 'w', 's', 'q', 'z'].some((k) => keys.has(k)); // il tire tant qu'on le pilote
    if (C.fire <= 0 && C.out <= 0 && touch) { C.fire = CRED.FIRE; C.shots.push({ x: P.x - 4, y: P.y - 8 }, { x: P.x + 4, y: P.y - 8 }); }
    for (let k = C.shots.length - 1; k >= 0; k--) {
      const s = C.shots[k]; s.y -= CRED.SHOT * dt;
      if (s.y < -10) { C.shots.splice(k, 1); continue; }
      for (const r of C.rows) {
        if (r.a <= CRED.MIN) continue;
        const y = credY(C, r), cy = r.c[0] === 'role' ? y + 4 : y;
        if (Math.abs(s.x - W / 2) > r.hw || Math.abs(s.y - cy) > r.hh) continue;
        if (r.c[0] === 'fin' && Math.abs(s.y - (y - 12)) > 16 && Math.abs(s.y - (y + 44)) > 16) continue; // les deux noms, pas le vide entre eux
        C.shots.splice(k, 1); r.a = Math.max(CRED.MIN, r.a - CRED.HIT); r.hit = 0.08;
        explode(s.x, s.y, '#e8dcff', 2, 50); sfx('hit');
        if (r.a <= CRED.MIN) { explode(s.x, cy, '#ffd166', 14, 110); sfx('explode'); } // le plus pâle possible
        break;
      }
    }
    for (const r of C.rows) r.hit = Math.max(0, r.hit - dt);
    return C.out >= 1;
  }
  function drawCredits(F) {
    const C = F.cred, fade = 1 - C.out;
    for (const r of C.rows) {
      const y = credY(C, r), c = r.c;
      if (y < -80 || y > H + 80) continue;
      ctx.save();
      ctx.globalAlpha = r.a * fade;
      const w = r.hit > 0 ? '#ffffff' : null; // un coup : l'entrée blanchit un instant
      if (c[0] === 'titre') text(c[1], W / 2, y, 30, w || '#4de8ff', 'center', '800');
      else if (c[0] === 'section') text(c[1], W / 2, y, 12, w || '#ffd166', 'center', '800');
      else if (c[0] === 'role') {
        text(fit(c[1], W - 40, 12, '600'), W / 2, y - 6, 12, 'rgba(232,220,255,0.65)', 'center', '600');
        text(fit(c[2], W - 30, 19, '800'), W / 2, y + 14, 19, w || '#ffffff', 'center', '800');
      } else {
        text(c[1], W / 2, y - 44, 13, 'rgba(232,220,255,0.65)', 'center', '600');
        text(c[2], W / 2, y - 12, 26, w || '#ffd166', 'center', '800');
        text('&', W / 2, y + 16, 14, 'rgba(232,220,255,0.65)', 'center', '600');
        text(c[3], W / 2, y + 44, 26, w || '#ffd166', 'center', '800');
      }
      ctx.restore();
    }
    for (const s of C.shots) { ctx.fillStyle = '#3fa9ff'; ctx.fillRect(s.x - 1, s.y, 2, 6); ctx.fillStyle = '#ffffff'; ctx.fillRect(s.x - 1, s.y, 2, 3); } // le double trait de l'∞
  }
  function finStart() {
    if (ouro) { ouro.banner = null; if (ouro.hz) ouro.hz.flash = 0; } // plus de bandeau ni de flash figé : le noir, le vaisseau seul
    const lines = wrap(FIN_RADIO, W - 70, FIN.SIZE, '500');
    fin = { ph: 'wait', t: 0, T: 0, msg: FIN_RADIO, lines, typed: 0, acc: 0, px: W / 2, py: Math.min(player.y, H * 0.62), fade: 0,
      dust: Array.from({ length: 70 }, () => ({ x: rand(0, W), y: rand(0, H), v: rand(6, 24), l: rand(0.5, 1) })) };
    setTrack('main', 5); // la musique d'intro du boss de fin (music5), qui repart du début
  }
  function finPhase(ph) { fin.ph = ph; fin.t = 0; }
  function finStep(dt) {
    const F = fin; F.t += dt; F.T += dt;
    const P = player; P.inv = Math.max(P.inv, 1); enemyBullets.length = 0; // plus rien ne le menace
    const z = ouro && ouro.hz; if (z) { z.sa += (0 - z.sa) * (1 - Math.exp(-dt * 1.6)); z.sh = 1; z.ss = 0; } // le vaisseau se remet droit (il était retourné depuis le miroir)
    if (F.ph === 'wait' || F.ph === 'type') { P.x += (F.px - P.x) * (1 - Math.exp(-dt * 2)); P.y += (F.py - P.y) * (1 - Math.exp(-dt * 2)); } // pendant la radio, il dérive ; ensuite, il est à toi
    if (F.ph === 'wait') { if (F.t >= FIN.RADIO) finPhase('type'); }
    else if (F.ph === 'type') { // chaque lettre arrive plus lentement que la précédente : le signal se perd
      F.acc += dt; const total = [...F.msg].length;
      while (F.typed < total) {
        const u = F.typed / total, prev = F.msg[F.typed - 1];
        const delay = (1 / 30) * (1 + 8 * u ** 2.2) + (/[.!?…]/.test(prev) && F.msg[F.typed] === ' ' ? 0.25 + 0.6 * u : 0);
        if (F.acc < delay) break; F.acc -= delay; F.typed++; if (F.msg[F.typed - 1] !== ' ') sfx('type');
      }
      if (F.typed >= total) finPhase('lost');
    } else if (F.ph === 'lost') { F.fade = clamp(F.t / FIN.LOST, 0, 1); if (F.t >= FIN.LOST) { finPhase('credits'); F.cred = creditsStart(); } }
    else if (F.ph === 'credits') { if (creditsStep(F, dt)) { F.cred = null; finPhase('free'); } } // le générique, puis le noir
    else if (F.ph === 'free') { if (F.t >= FIN.FREE) { finPhase('white'); sfx('world'); } } // il ne se passe rien
    else if (F.ph === 'white') { if (F.t >= FIN.WHITE) finPhase('out'); shake = Math.max(shake, 3 * clamp(F.t / FIN.WHITE, 0, 1)); }
    else if (F.ph === 'out' && F.t >= FIN.AFTER) finEnd();
    for (const d of F.dust) { d.y += d.v * dt; if (d.y > H + 4) { d.y = -4; d.x = rand(0, W); } }
  }
  function finEnd() {
    fin = null;
    endRun(BETA_CAUSE);
    lastRun.ouroWin = true;
    const n = Math.max(1, save.ouroWins || 1), L = GENERAL_LINES.dejavu;
    openBrief('dejavu', L[Math.min(n, L.length) - 1]);
  }
  function drawFin() {
    const F = fin;
    for (const d of F.dust) { ctx.fillStyle = `rgba(232,220,255,${0.3 * d.l})`; ctx.fillRect(d.x, d.y, 1.5, 1.5); } // la poussière d'étoiles dérive doucement
    // la radio du Général, qui perd le signal
    if ((F.ph !== 'wait' || F.t > FIN.RADIO - 0.4) && F.ph !== 'credits' && F.ph !== 'free' && F.ph !== 'white' && F.ph !== 'out') {
      const a = F.ph === 'wait' ? clamp((F.t - FIN.RADIO + 0.4) / 0.4, 0, 1) : 1 - F.fade;
      const top = Math.max(70, H * 0.16), hgt = 44 + F.lines.length * FIN.LH, u = F.typed / [...F.msg].length;
      ctx.save(); ctx.globalAlpha = a * (u > 0.5 && Math.random() < 0.25 * u ? 0.55 : 1); // la liaison grésille
      ctx.fillStyle = 'rgba(10,8,24,0.85)'; roundRect(20, top, W - 40, hgt, 10); ctx.fill();
      ctx.strokeStyle = 'rgba(255,209,102,0.35)'; ctx.lineWidth = 1; roundRect(20, top, W - 40, hgt, 10); ctx.stroke();
      drawGeneralAvatar(40, top + 20, 10);
      text(GENERAL.toUpperCase(), 58, top + 20, 12, '#ffd166', 'left', '800');
      const lost = F.ph === 'lost';
      text(lost ? 'SIGNAL PERDU' : 'RADIO', W - 32, top + 20, 10, lost ? '#ff6a6a' : 'rgba(255,255,255,0.4)', 'right', '700');
      for (let i = 0; i < 4; i++) { ctx.fillStyle = i < Math.ceil(4 * (1 - u)) && !lost ? '#5dff8a' : 'rgba(255,255,255,0.15)'; ctx.fillRect(W - 112 + i * 5, top + 23 - 3 * (i + 1), 3, 3 * (i + 1)); } // barres de réception
      let left = F.typed;
      F.lines.forEach((l, i) => {
        if (left <= 0) return; const ch = [...l];
        text(ch.slice(0, left).join(''), 34, top + 44 + i * FIN.LH, FIN.SIZE, '#ffffff', 'left', '500');
        left -= ch.length + 1;
      });
      ctx.restore();
    }
    if (F.ph === 'credits' && F.cred) drawCredits(F);
    // le trou blanc : un point qui grossit jusqu'à remplir l'écran
    if (F.ph === 'white' || F.ph === 'out') {
      const p = F.ph === 'out' ? 1 : clamp(F.t / FIN.WHITE, 0, 1), cx = W / 2, cy = H * 0.36;
      const R = 1.5 + Math.hypot(W, H) * 1.1 * p ** 3;
      ctx.save();
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 2.2 + 6);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(R / (R * 2.2 + 6), 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(232,220,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      if (p < 0.85) for (let i = 0; i < 8; i++) { // des rayons fins qui tournent lentement
        const an = i * Math.PI / 4 + F.t * 0.3, len = 20 + 260 * p;
        ctx.strokeStyle = `rgba(255,255,255,${0.35 * (1 - p)})`; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(an) * len, cy + Math.sin(an) * len); ctx.stroke();
      }
      if (p > 0.9) { ctx.fillStyle = `rgba(255,255,255,${(p - 0.9) * 10})`; ctx.fillRect(0, 0, W, H); }
      ctx.restore();
    }
  }


  // ---------------------------------------------------------------------------
  // Forme 2 : dans l'horizon (maquette validée ouroboros-forme2-horizon, idée d'Edouard du 2026-12-13 ; jeu 2026-12-18)
  // Le dernier anneau tombé, le serpent retourne en fumée et on tombe dans le trou noir. Dedans : un ∞ de fumée sur tout
  // l'écran, coupé en deux par une frontière qu'on ne traverse pas. Le serpent, plus petit, tourne dans la boucle d'en face
  // et ne se montre qu'après un flash ; 1 coup = 1 tir dans la tête (le corps arrête les tirs). 3 coups : le vaisseau est
  // aspiré vers la frontière et passe de l'autre côté comme dans un miroir (en haut, il tire vers le bas). 3 coups encore :
  // le serpent grandit, mange sa queue devenue fumée, le cercle se resserre ; écran noir, vaisseau seul, fin de la bêta.
  // Ici, les armes du vaisseau se taisent : il tire un double trait (hz.shots). Rien ne menace le vaisseau (maquette).
  // ---------------------------------------------------------------------------
  const hzCoups = () => runDiff.over ? 5 : HZ.COUPS; // coups de chaque côté de l'∞ : 5 en Geek galactique (Edouard, v5.0.0)
  const HZ = { SMOKE: 4, FALL: 9, OPEN: 4.5, MIRROR: 3, MORPH: 2.2, EAT: 5.2, BLACK: 3.5, COUPS: 3, N: 24, K: 0.55, SP: 9, V: 80, WARN: 0.75, IN: 0.3, ON: 2.6, OUT: 0.4, R0: 140, BODYF: 0.55,
    FAN: { first: 1.2, n: 5, spread: 0.2, v: 144, salvo: 4, gap: 0.6, pause: 1.6 } }; // FAN : éventails du reflet (v4.0.29)
  const hzBgK = () => { const z = ouro && ouro.hz; return !z || z.st === 'smoke' ? 1 : 0; }; // l'éclat du disque : dans la chute, il grossit avec le décor (hzDrawFall)
  const hzEase = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
  const hzLemA = () => H / 2 - 26;
  function hzLem(t) { const s = Math.sin(t), c = Math.cos(t), d = 1 + s * s, a = hzLemA(); return { x: W / 2 + 1.42 * a * s * c / d, y: H / 2 + a * c / d }; } // ∞ debout, croisement au milieu
  function hzLemN(t) { const p = hzLem(t - 0.002), q = hzLem(t + 0.002), dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1; return { x: -dy / d, y: dx / d }; }
  let hzLobe = null;
  function hzBuildLobe() { // la boucle du haut, resserrée vers son centre, parcourue à vitesse constante
    if (hzLobe && hzLobe.H === H) return hzLobe;
    const M = 360, pts = []; let cx = 0, cy = 0;
    for (let j = 0; j < M; j++) { const p = hzLem(Math.PI / 2 + Math.PI * j / M); pts.push(p); cx += p.x; cy += p.y; }
    cx /= M; cy /= M;
    const q = pts.map((p) => ({ x: cx + (p.x - cx) * 0.68, y: cy + (p.y - cy) * 0.68 }));
    const acc = [0]; for (let j = 1; j <= M; j++) { const a = q[j - 1], b = q[j % M]; acc.push(acc[j - 1] + Math.hypot(b.x - a.x, b.y - a.y)); }
    return (hzLobe = { H, q, acc, L: acc[M], M });
  }
  function hzLobeAt(d, side) {
    const L = hzBuildLobe(); d = ((d % L.L) + L.L) % L.L; let lo = 0, hi = L.M;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L.acc[m] <= d) lo = m; else hi = m; }
    const a = L.q[lo], b = L.q[(lo + 1) % L.M], u = (d - L.acc[lo]) / ((L.acc[lo + 1] - L.acc[lo]) || 1);
    const p = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }; if (side === 'bot') p.y = H - p.y; return p;
  }
  function hzStart() {
    const o = ouro;
    ouroDismiss(o.echo && o.echo.p); o.echo = null; o.wait = null; o.surge = null; o.waves = []; o.suck = null; o.orbit = null; o.pre = null;
    if (ouroBg && ouroBg.hr0 != null) { ouroBg.hr = ouroBg.hr0; ouroBg.dirty = true; }
    hazards = []; enemyBullets = []; bossFx = []; activeBoss = null;
    bullets = []; missiles = []; fields = []; beams = []; lines = []; vapors = []; fireCols = []; frostWaves = []; flames = []; sparks = []; superFx = { nova: 0, zero: 0, storm: 0, stormCd: 0, death: 0, deathCd: 0 }; // dans l'∞, on perd tout : plus rien de ses pouvoirs ne reste en vol
    const smoke = []; for (let k = 0; k < 420; k++) smoke.push({ u: Math.random(), off: Math.random() + Math.random() - 1, sz: rand(0.6, 1.35), st: Math.random(), tw: rand(0, Math.PI * 2), v: rand(0.008, 0.02), j: rand(0, Math.PI * 2), e: Math.random() });
    o.hz = { st: 'smoke', t: 0, side: 'top', coups: { top: 0, bot: 0 }, d: 0, vis: 'hidden', vt: 2, vd: 2, k: HZ.K, segs: [], puffs: [], smoke, shots: [], fire: 0, rev: 0, inside: 0, push: 0, hit: 0, next: 0, quake: 0, sa: 0, mir: null, E: null, ss: 0, sh: 1, caught: false, dust: [], boost: 0, flash: 0, flashC: '#ffffff', gone: new Array(OURO_N).fill(false) };
    const h = o.segs[0]; shake = Math.max(shake, 12); hzFlash(0.15, '#d8c8ff'); rings.push({ x: h.x, y: h.y, r: 8, max: 60, life: 0.5, color: '#ffffff' });
    hzSegs();
  }
  const hzFlash = (t, c) => { const z = ouro.hz; z.flash = Math.max(z.flash, t); z.flashC = c; };
  function hzSegs() { const z = ouro.hz, sp = HZ.SP * z.k / HZ.K; z.segs = []; for (let i = 0; i < HZ.N; i++) z.segs.push(hzLobeAt(z.d - i * sp, z.side)); }
  function hzAlpha() { const z = ouro.hz, u = 1 - z.vt / z.vd; return z.vis === 'in' ? u : z.vis === 'on' ? 1 : z.vis === 'out' ? 1 - u : 0; }
  function hzPuff(x, y, n) { const bh = ouro.bh; for (let k = 0; k < n; k++) { const dx = x + rand(-6, 6) - bh.x, dy = (y + rand(-5, 5) - bh.y) / 0.5; ouro.hz.puffs.push({ r: Math.hypot(dx, dy), a: Math.atan2(dy, dx), age: 0, sz: rand(0.7, 1.4), st: Math.random(), tw: rand(0, Math.PI * 2) }); } }
  function hzToPlay() {
    const z = ouro.hz; z.st = 'play'; z.t = 0; z.sh = 1; z.ss = 0; z.boost = 0; z.inside = 1; z.rev = 1; z.vis = 'hidden'; z.vt = z.vd = 1.6; z.puffs = []; z.quake = 0;
    if (z.side === 'top') { player.y = Math.max(player.y, H / 2 + 60); } // plus de bandeau dans l'∞ (Edouard, v4.0.32)
    hzSegs();
  }
  function hzCross() { // passage du miroir
    const z = ouro.hz; if (z.mir.crossed) return; z.mir.crossed = true; z.side = 'bot'; z.d = rand(0, 400); z.fanT = HZ.FAN.first; z.fanN = 0;
    for (const b of enemyBullets) if (!b.dead) { b.dead = true; explode(b.x, b.y, '#e8dcff', 3, 60); } // le miroir efface les tirs du reflet
    hzFlash(0.25, '#ffffff'); shake = Math.max(shake, 14); sfx('bigExplode'); vibrate([80, 40, 120]);
    rings.push({ x: player.x, y: H / 2, r: 8, max: 140, life: 0.7, color: '#ffffff' }, { x: player.x, y: H / 2, r: 8, max: 220, life: 1.1, color: '#c07bff' }); explode(player.x, H / 2, '#e8dcff', 30, 200);
  }
  function hzPuffSnake(n) { for (const s of ouro.hz.segs) for (let k = 0; k < n; k++) particles.push({ x: s.x + rand(-5, 5), y: s.y + rand(-5, 5), vx: rand(-25, 25), vy: rand(-25, 25), life: rand(0.3, 0.7), max: 0.7, color: Math.random() < 0.3 ? '#ffffff' : '#9a7ae0', size: 2 }); }
  function hzCoup() {
    const z = ouro.hz; if (z.next > 0 || z.st !== 'play') return;
    z.inv = 1.2; // deux tirs coup sur coup ne comptent qu'une fois (Edouard)
    const h = z.segs[0], n = ++z.coups[z.side];
    z.hit = 0.3; z.vis = 'out'; z.vt = z.vd = HZ.OUT; shake = Math.max(shake, 12); ouro.mouth = 1;
    rings.push({ x: h.x, y: h.y, r: 6, max: 70, life: 0.5, color: '#ffffff' }, { x: h.x, y: h.y, r: 6, max: 130, life: 0.8, color: '#c07bff' });
    explode(h.x, h.y, '#fff0c0', 26, 220); hzPuffSnake(2); sfx('bigExplode'); vibrate([60, 30, 90]);
    // (plus de bandeau « TOUCHÉ n/3 » : Edouard ne veut pas d'indication du nombre de coups)
    if (n >= hzCoups()) z.next = 1;
  }
  function hzBoom() {
    const z = ouro.hz, cx = W / 2, cy = H / 2;
    z.st = 'black'; z.t = 0; z.E = null; shake = Math.max(shake, 18); hzFlash(0.3, '#ffffff'); sfx('bigExplode'); vibrate([120, 60, 200]);
    rings.push({ x: cx, y: cy, r: 8, max: 90, life: 0.6, color: '#ffffff' }, { x: cx, y: cy, r: 8, max: 200, life: 1.2, color: '#d8c8ff' }, { x: cx, y: cy, r: 8, max: 300, life: 1.6, color: '#ff8a3d' });
    explode(cx, cy, '#ffffff', 50, 260);
  }
  function hzClamp() {
    const z = ouro.hz, m = H / 2, lim = 18; let f = false; player.x = clamp(player.x, 10, W - 10);
    if (z.side === 'top') { if (player.y < m + lim) { player.y = m + lim; f = true; } player.y = Math.min(player.y, H - 24); }
    else { if (player.y > m - lim) { player.y = m - lim; f = true; } player.y = Math.max(player.y, 34); }
    if (f && z.push <= 0) { // on bute contre la frontière
      z.push = 0.2; rings.push({ x: player.x, y: m, r: 4, max: 28, life: 0.45, color: '#c8a8ff' });
      for (let k = 0; k < 5; k++) particles.push({ x: player.x + rand(-8, 8), y: m, vx: rand(-60, 60), vy: rand(-15, 15), life: rand(0.2, 0.45), max: 0.45, color: '#e8dcff', size: 2 });
    }
  }
  function hzGeo(t) { const bh = ouro.bh, e = clamp(t / HZ.FALL, 0, 1), zm = Math.exp(Math.log(30) * e ** 2.2), cy = bh.y + (H / 2 - bh.y) * hzEase(e * 1.4); return { e, zm, cy, r: bh.r * zm }; }
  function hzStep(e, dt) {
    const o = ouro, z = o.hz, bh = o.bh; z.t += dt; const t = z.t, P = player;
    z.push -= dt; z.hit = Math.max(0, z.hit - dt); z.flash = Math.max(0, z.flash - dt); z.inv = Math.max(0, (z.inv || 0) - dt);
    z.refl = clamp((z.refl || 0) + (z.st === 'play' && !(z.next > 0) ? dt : -dt * 2) / 0.8, 0, 1); // le reflet n'existe que pendant le jeu
    o.mouth = Math.max(0, o.mouth - dt * 1.5); o.smoke = Math.max(0, o.smoke - dt / OURO_SMOKE_T);
    e.x = -999; e.y = -999; e.hidden = true;
    for (const p of z.smoke) p.u = (p.u + p.v * dt) % 1; // la fumée coule sans fin dans le ∞
    z.sa += ((z.st === 'fall' || z.side === 'bot' ? Math.PI : 0) - z.sa) * (1 - Math.exp(-dt * (z.st === 'fall' ? 2.5 : z.st === 'open' ? 1.8 : 10))); // dans la chute, il fait demi-tour pour fuir
    const fallK = z.st === 'fall' ? clamp(t / HZ.FALL, 0, 1) : 0;
    for (let k = z.puffs.length - 1; k >= 0; k--) { const p = z.puffs[k]; p.age += dt; p.a += dt * (0.6 + 50 / (p.r + 20)); p.r -= dt * (5 + 80 * fallK); if (p.r < bh.r * 0.8) z.puffs.splice(k, 1); }
    if (z.st === 'smoke') { // le serpent retourne en fumée, de la queue à la tête
      o.ph += dt * 0.6;
      for (let i = 0; i < OURO_N; i++) Object.assign(o.segs[i], ouroLoop(i));
      const cnt = Math.floor(OURO_N * clamp((t - 0.2) / (HZ.SMOKE - 0.5), 0, 1));
      for (let i = OURO_N - 1; i >= OURO_N - cnt; i--) if (!z.gone[i]) { z.gone[i] = true; const s = o.segs[i]; hzPuff(s.x, s.y, i ? 4 : 14); if (!i) { rings.push({ x: s.x, y: s.y, r: 6, max: 60, life: 0.5, color: '#ffffff' }); hzFlash(0.12, '#d8c8ff'); } }
      if (t >= HZ.SMOKE) { z.st = 'fall'; z.t = 0; }
    } else if (z.st === 'fall') { // le vaisseau fait demi-tour et pousse ses réacteurs ; le trou noir l'aspire et grossit malgré tout
      const G = hzGeo(t), yF = H - 40;
      shake = Math.max(shake, 2 + 8 * fallK * fallK);
      if (z.y0 == null) z.y0 = P.y;
      P.x += (W / 2 - P.x) * (1 - Math.exp(-dt * 0.6));
      z.boost = clamp(t / 0.8, 0, 1) * (z.caught ? Math.max(0, 1 - z.ss * 2) : 1);
      if (!z.caught) {
        const q = clamp((t - 1.4) / (HZ.FALL - 1.4), 0, 1) ** 1.8, fl = hzEase(t / 1.4); // il gagne un peu de terrain, puis le perd
        const base = z.y0 + (yF - z.y0) * fl;
        P.y = base - (yF - H / 2) * q + 9 * Math.sin(t * 2.6) * (1 - q) * fl + rand(-1, 1) * fallK * 2;
        if (P.y - G.cy < G.r * 1.04) { z.caught = true; shake = Math.max(shake, 12); hzFlash(0.12, '#ffffff'); }
      } else { z.ss = Math.min(1, z.ss + dt / 0.9); P.y += (G.cy - P.y) * (1 - Math.exp(-dt * 1.6 * (1 + 3 * z.ss))); z.sh = 1 - z.ss; } // pris : il s'étire vers le centre et disparaît
      for (let k = 0; k < 2 + 4 * fallK; k++) { const a = rand(0, Math.PI * 2), d = rand(G.r + 40, 520); z.dust.push({ x: bh.x + Math.cos(a) * d, y: G.cy + Math.sin(a) * d, px: null, py: null, v: rand(20, 50) }); }
      for (let k = z.dust.length - 1; k >= 0; k--) { const d = z.dust[k], dx = bh.x - d.x, dy = G.cy - d.y, dd = Math.hypot(dx, dy) || 1; d.px = d.x; d.py = d.y; d.v += dt * (60 + 9000 / (dd + 30)) * (0.5 + fallK); d.x += dx / dd * d.v * dt + dy / dd * d.v * dt * 0.25; d.y += dy / dd * d.v * dt - dx / dd * d.v * dt * 0.25; if (dd < G.r * 0.98 || z.dust.length > 260) z.dust.splice(k, 1); }
      if (t >= HZ.FALL) { z.st = 'open'; z.t = 0; z.dust = []; z.ss = 0; z.sh = 0; P.x = W / 2; P.y = H / 2; hzFlash(0.3, '#d8c8ff'); rings.push({ x: W / 2, y: H / 2, r: 8, max: 120, life: 0.8, color: '#ffffff' }, { x: W / 2, y: H / 2, r: 8, max: 260, life: 1.4, color: '#c07bff' }); }
    } else if (z.st === 'open') { // dedans : le ∞ de fumée naît au croisement et s'étend
      z.inside = hzEase(t / 2); z.rev = hzEase((t - 0.5) / 3.5);
      z.sh = clamp((t - 0.3) / 0.8, 0, 1); P.x = W / 2; P.y = t > 0.6 ? P.y + (H - 90 - P.y) * (1 - Math.exp(-dt * 1.2)) : H / 2; // il ressort du croisement
      if (t >= HZ.OPEN) hzToPlay();
    } else if (z.st === 'play') {
      hzClamp();
      z.fire -= dt; if (z.fire <= 0) { z.fire = 0.1; const dir = z.side === 'top' ? -1 : 1; z.shots.push({ x: P.x - 4, y: P.y + 8 * dir, v: 640 * dir }, { x: P.x + 4, y: P.y + 8 * dir, v: 640 * dir }); }
      z.d += HZ.V * dt; hzSegs();
      if (z.next > 0) { z.next -= dt; if (z.vis === 'hidden') z.vt = 9;
        if (z.next <= 0) {
          if (z.side === 'top') { z.st = 'mirror'; z.t = 0; z.mir = { y0: P.y, crossed: false }; z.shots = []; }
          else { z.st = 'eat'; z.t = 0; for (const b of enemyBullets) if (!b.dead) { b.dead = true; explode(b.x, b.y, '#e8dcff', 3, 60); } const h = z.segs[0]; z.E = { th: Math.atan2(h.y - H / 2, h.x - W / 2), R: HZ.R0, m: 0, p: 0 }; hzFlash(0.2, '#ffffff'); rings.push({ x: h.x, y: h.y, r: 6, max: 80, life: 0.6, color: '#ffffff' }); }
        }
      } else hzVis(dt);
    } else if (z.st === 'mirror') { // l'écran tremble, le vaisseau est aspiré vers la frontière et passe de l'autre côté
      const m = H / 2, y0 = z.mir.y0;
      z.quake = t < 1.6 ? clamp(t / 1.2, 0, 1) : Math.max(0, 1 - (t - 1.6) / 0.8);
      if (t < 1.4) { shake = Math.max(shake, 4 + 9 * t / 1.4); P.y = y0 + (m - y0) * (t / 1.4) ** 2.2; }
      else { hzCross(); P.y = m - (y0 - m) * hzEase((t - 1.4) / 1.1); }
      if (t >= HZ.MIRROR) { z.st = 'play'; z.t = 0; z.vis = 'hidden'; z.vt = z.vd = 1.4; z.mir = null; z.quake = 0; }
    } else if (z.st === 'eat') { // il grandit, le ∞ se referme en cercle, il mange sa queue devenue fumée
      const E = z.E, mo = hzEase(t / HZ.MORPH), p = clamp((t - HZ.MORPH * 0.7) / HZ.EAT, 0, 1);
      E.m = mo; E.p = p; E.R = HZ.R0 * (1 - p) ** 0.85;
      z.k = (HZ.K + (1.1 - HZ.K) * mo) * Math.max(0.03, E.R / HZ.R0);
      E.th += dt * Math.min(9, (40 + 140 * p) / Math.max(E.R, 12));
      z.d += HZ.V * dt * (1 - mo); if (p > 0) o.mouth = 1;
      const dth = HZ.BODYF * Math.PI * 2 / HZ.N; z.segs = [];
      for (let i = 0; i < HZ.N; i++) { const a = hzLobeAt(z.d - i * HZ.SP, 'bot'), an = E.th - i * dth, b = { x: W / 2 + Math.cos(an) * E.R, y: H / 2 + Math.sin(an) * E.R }; z.segs.push({ x: a.x + (b.x - a.x) * mo, y: a.y + (b.y - a.y) * mo }); }
      z.vis = 'on'; z.vt = z.vd = 1;
      shake = Math.max(shake, 1.5 + 5 * p);
      if (mo > 0.5 && Math.random() < 0.7) { const s = z.segs[HZ.N - 1]; particles.push({ x: s.x + rand(-4, 4), y: s.y + rand(-4, 4), vx: rand(-15, 15), vy: rand(-15, 15), life: rand(0.3, 0.6), max: 0.6, color: '#9a7ae0', size: 2 }); } // la queue part en fumée
      if (p >= 1) hzBoom();
    } else if (z.st === 'black') {
      z.inside = Math.max(0, 1 - t / 0.8);
      P.x += (W / 2 - P.x) * (1 - Math.exp(-dt * 0.8));
      if (t >= HZ.BLACK) { z.st = 'done'; ouroDefeated(); finStart(); }
    }
    if (z.st !== 'play') { P.x = clamp(P.x, 10, W - 10); }
    // le reflet : le serpent d'en face, en miroir dans la boucle du vaisseau ; il mord et arrête les tirs (Edouard, 2026-12-18)
    const R = z.refl > 0.5 ? hzRefl() : null, rb = 7 * z.k / HZ.K;
    if (R && z.refl >= 1 && P.inv <= 0) {
      let bite = (R[0].x - P.x) ** 2 + (R[0].y - P.y) ** 2 < (P.r + 6) ** 2;
      for (let i = 1; i < HZ.N && !bite; i++) bite = hzSegDist(P.x, P.y, R[i - 1].x, R[i - 1].y, R[i].x, R[i].y) < rb + P.r * 0.55;
      if (bite) { hzPuffRefl(P.x, P.y); damagePlayer("Reflet de l'Ouroboros"); if (state !== 'playing') return; }
    }
    // le reflet crache : salves d'éventails visés, comme la gueule en forme 1 (Edouard : « je ne suis pas en danger »)
    if (R && z.refl >= 1) {
      if (z.fanT == null) z.fanT = HZ.FAN.first;
      if ((z.fanT -= dt) <= 0) {
        const h = R[0], a0 = Math.atan2(P.y - h.y, P.x - h.x), src = { x: h.x, y: h.y, r: 0, name: "Reflet de l'Ouroboros" };
        for (let i = 0; i < HZ.FAN.n; i++) bossBullet(src, a0 + (i - (HZ.FAN.n - 1) / 2) * HZ.FAN.spread, HZ.FAN.v);
        sfx('bossShot'); hzPuffRefl(h.x, h.y);
        z.fanN = ((z.fanN || 0) + 1) % HZ.FAN.salvo;
        z.fanT = z.fanN ? HZ.FAN.gap : sigCd(HZ.FAN.pause);
      }
    } else if (z.st !== 'play') z.fanT = HZ.FAN.first;
    // tirs du vaisseau : ils traversent la frontière, eux (sauf à travers le reflet)
    const A = hzAlpha();
    for (let k = z.shots.length - 1; k >= 0; k--) {
      const s = z.shots[k]; s.y += s.v * dt;
      if (s.y < -10 || s.y > H + 10) { z.shots.splice(k, 1); continue; }
      if (R) { let blk = false; for (let i = 1; i < HZ.N && !blk; i++) blk = hzSegDist(s.x, s.y, R[i - 1].x, R[i - 1].y, R[i].x, R[i].y) < rb; if (blk) { z.shots.splice(k, 1); hzPuffRefl(s.x, s.y); continue; } }
      if (A < 0.5 || z.st !== 'play' || z.next > 0) continue;
      const h = z.segs[0], hr = 14 * z.k / HZ.K;
      if ((s.x - h.x) ** 2 + (s.y - h.y) ** 2 < hr * hr) { z.shots.splice(k, 1); if (z.inv <= 0) hzCoup(); continue; } // après un coup, la tête est invulnérable un moment
      const br = 7 * z.k / HZ.K; let hit2 = false;
      for (let i = 1; i < HZ.N && !hit2; i++) { const a = z.segs[i - 1], b = z.segs[i]; hit2 = hzSegDist(s.x, s.y, a.x, a.y, b.x, b.y) < br; }
      if (hit2) { z.shots.splice(k, 1); explode(s.x, s.y, '#9a7ae0', 2, 60); } // le corps arrête les tirs : il faut la tête
    }
  }
  function hzRefl() { return ouro.hz.segs.map((p) => ({ x: p.x, y: H - p.y })); } // le reflet : la même bête, de l'autre côté de la frontière
  function hzPuffRefl(x, y) { for (let k = 0; k < 4; k++) particles.push({ x: x + rand(-3, 3), y: y + rand(-3, 3), vx: rand(-40, 40), vy: rand(-40, 40), life: rand(0.25, 0.5), max: 0.5, color: Math.random() < 0.3 ? '#ffffff' : '#8a7ab8', size: 2 }); }
  function hzSegDist(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy || 1, u = clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1); return Math.hypot(px - ax - dx * u, py - ay - dy * u); }
  function hzVis(dt) { // caché → flash → il prend forme → visible → il redevient fumée
    const z = ouro.hz; z.vt -= dt; if (z.vt > 0) return;
    const nx = { hidden: ['warn', HZ.WARN], warn: ['in', HZ.IN], in: ['on', HZ.ON], on: ['out', HZ.OUT], out: ['hidden', rand(1.4, 2.6)] }[z.vis];
    z.vis = nx[0]; z.vt = z.vd = nx[1]; const h = z.segs[0];
    if (z.vis === 'warn') rings.push({ x: h.x, y: h.y, r: 4, max: 40, life: 0.5, color: '#ffffff' });
    if (z.vis === 'in') { hzFlash(0.14, '#e8dcff'); rings.push({ x: h.x, y: h.y, r: 6, max: 70, life: 0.45, color: '#ffffff' }, { x: h.x, y: h.y, r: 6, max: 130, life: 0.8, color: '#c07bff' }); hzPuffSnake(1); sfx('charge'); }
    if (z.vis === 'out') hzPuffSnake(1);
  }

  // ----- dessin de la forme 2 (calque du serpent, grille ×2 ; halos dans le premier plan) -----
  function hzDrawPuffs(g, front) {
    const z = ouro.hz, bh = ouro.bh, S = OURO_SMOKE;
    for (const p of z.puffs) {
      if ((Math.sin(p.a) >= 0) !== front) continue;
      const x = bh.x + Math.cos(p.a) * p.r, y = bh.y + Math.sin(p.a) * p.r * 0.5, r = 7 * p.sz, f = clamp(p.age / 0.3, 0, 1) * clamp((p.r - bh.r) / 30, 0, 1);
      g.globalAlpha = 0.55 * f; g.drawImage(S.dark, x - r, y - r, r * 2, r * 2);
      g.globalAlpha = 0.3 * f; g.drawImage(S.light, x - r * 0.6, y - r * 0.8, r, r);
      if (p.st < 0.4) { g.globalAlpha = f * (0.5 + 0.5 * Math.sin(ouro.t * 5 + p.tw * 3)); g.fillStyle = OURO_PUFF_STAR[Math.floor(p.st * 50) % 5]; g.fillRect(Math.round(x), Math.round(y), 2, 2); }
    }
    g.globalAlpha = 1;
  }
  function hzDrawFall(g) {
    const z = ouro.hz, bh = ouro.bh, { e, zm, cy } = hzGeo(z.t);
    g.fillStyle = '#000'; g.fillRect(-20, -20, W + 40, H + 40);
    if (ouroBg) { // le décor de la fin du passage grossit autour du trou noir, puis s'éteint
      g.save(); g.translate(bh.x, cy); g.scale(zm, zm); g.translate(-bh.x, -bh.y); g.imageSmoothingEnabled = zm > 3; // de près, le pixel se lisse
      g.globalAlpha = 1 - 0.8 * e; g.drawImage(ouroBg.c, 0, 0, ouroBg.c.width * 2, ouroBg.c.height * 2);
      g.globalAlpha = (1 - e) * 0.8; g.globalCompositeOperation = 'lighter'; g.drawImage(ouroBg.gc, 0, 0, ouroBg.gc.width * 2, ouroBg.gc.height * 2);
      g.restore();
    }
    g.lineCap = 'round'; g.strokeStyle = '#cfd8ff'; g.lineWidth = 1.2;
    for (const d of z.dust) { if (d.px == null) continue; g.globalAlpha = 0.35 + 0.4 * e; g.beginPath(); g.moveTo(d.px - (d.x - d.px) * 2, d.py - (d.y - d.py) * 2); g.lineTo(d.x, d.y); g.stroke(); } // la poussière file vers le trou
    g.lineCap = 'butt'; g.globalAlpha = 1;
    g.save(); g.translate(bh.x, cy); g.scale(zm, zm); g.translate(-bh.x, -bh.y);
    hzDrawPuffs(g, false);
    const gr = g.createRadialGradient(bh.x, bh.y, bh.r, bh.x, bh.y, bh.r * 2.4); gr.addColorStop(0, 'rgba(255,150,60,0.55)'); gr.addColorStop(0.4, 'rgba(160,60,140,0.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 1 - hzEase((e - 0.25) / 0.3) * 0.7; g.fillStyle = gr; g.fillRect(bh.x - bh.r * 2.5, bh.y - bh.r * 2.5, bh.r * 5, bh.r * 5); g.globalAlpha = 1; // l'éclat du disque, qui s'efface en grossissant
    g.fillStyle = '#000'; g.beginPath(); g.arc(bh.x, bh.y, bh.r * 0.99, 0, Math.PI * 2); g.fill(); // ombre nette
    g.globalAlpha = 0.9; g.strokeStyle = '#fff0d0'; g.lineWidth = 1.2 / Math.sqrt(zm); g.beginPath(); g.arc(bh.x, bh.y, bh.r + 1.2, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1; // anneau de photons
    hzDrawPuffs(g, true);
    g.restore();
  }
  function hzDrawFrontier(g, a) {
    if (a <= 0.01) return; const m = H / 2, T = ouro.t;
    for (let x = 0; x < W; x += 2) { const f = 0.5 + 0.5 * Math.sin(x * 0.09 + T * 2.2) * Math.sin(x * 0.031 - T * 1.3); g.globalAlpha = a * (0.2 + 0.45 * f); g.fillStyle = f > 0.72 ? '#e8dcff' : '#7a5ac0'; g.fillRect(x, m - 1, 2, 2); }
    for (let k = 0; k < 3; k++) { const gx = (((T * (50 + 20 * k) * (k % 2 ? 1 : -1) + k * 137) % W) + W) % W; g.globalAlpha = a * 0.9; g.fillStyle = '#ffffff'; g.fillRect(gx - 1, m - 1, 2, 2); g.globalAlpha = a * 0.45; g.fillStyle = '#d8c8ff'; g.fillRect(gx - 3, m - 1, 2, 2); g.fillRect(gx + 1, m - 1, 2, 2); }
    g.globalAlpha = 1;
  }
  function hzDrawSmoke(g) {
    const z = ouro.hz, E = z.E, A = z.inside, S = OURO_SMOKE, T = ouro.t; if (A <= 0.01) return;
    const mo = E ? E.m || 0 : 0, Rk = E ? E.R / HZ.R0 : 1, arc = Math.PI * 2 * (1 - HZ.BODYF) - 0.2;
    for (const p of z.smoke) {
      const dc = Math.min(Math.abs(p.u - 0.25), Math.abs(p.u - 0.75)); if (dc > z.rev * 0.26) continue;
      const t = p.u * Math.PI * 2, L = hzLem(t), n = hzLemN(t), w = Math.sin(T * 1.3 + p.j) * 3 + (z.quake ? Math.sin(T * 37 + p.j * 7) * 7 * z.quake : 0);
      let x = L.x + n.x * (p.off * 12 + w), y = L.y + n.y * (p.off * 12 + w), r = 6 + 7 * p.sz, al = A;
      if (E && mo > 0) { // le ∞ se referme en un cercle ; devant la gueule, la fumée est avalée
        const an = E.th + 0.1 + p.e * arc, rr = E.R + (p.off * 12 + w) * Rk, bx = W / 2 + Math.cos(an) * rr, by = H / 2 + Math.sin(an) * rr;
        x += (bx - x) * mo; y += (by - y) * mo; r *= 1 - mo + mo * (0.35 + 0.65 * Rk); al *= 1 - mo + mo * clamp(p.e * arc / 0.6, 0, 1);
      }
      g.globalAlpha = 0.45 * al; g.drawImage(S.dark, x - r, y - r, r * 2, r * 2);
      g.globalAlpha = 0.22 * al; g.drawImage(S.light, x - r * 0.6, y - r * 0.8, r, r);
      if (p.st < 0.32) { const tw = 0.5 + 0.5 * Math.sin(T * 4 + p.tw * 3); g.globalAlpha = Math.min(1, al * 1.4) * (0.35 + 0.65 * tw); g.fillStyle = OURO_PUFF_STAR[Math.floor(p.st * 50) % 5]; g.fillRect(Math.round(x + Math.cos(p.tw) * r * 0.4), Math.round(y + Math.sin(p.tw) * r * 0.3), 2, 2); }
    }
    g.globalAlpha = 1;
  }
  function hzDrawRefl(g) { // le reflet : pâle, en fumée, sans éclat doré ; toujours visible
    const z = ouro.hz; if (!(z.refl > 0.01) || !z.segs.length) return;
    const R = hzRefl(), k = z.k, n = HZ.N, T = ouro.t, S = OURO_SMOKE, light = { x: W / 2 / k, y: H / 2 / k, r: ouro.bh.r };
    for (let i = n - 1; i >= 0; i -= 1) { const p = R[i], r = (9 - 4 * i / n) * k / HZ.K * 1.6; g.globalAlpha = 0.35 * z.refl; g.drawImage(S.dark, p.x - r, p.y - r, r * 2, r * 2); g.globalAlpha = 0.28 * z.refl; g.drawImage(S.light, p.x - r * 0.7, p.y - r * 0.7, r * 1.4, r * 1.4); }
    g.save(); g.scale(k, k);
    for (let i = n - 1; i >= 1; i--) { const s = R[i], a = R[i - 1], b = R[Math.min(n - 1, i + 1)]; g.globalAlpha = 0.3 * z.refl; OURO_ART.plate(g, light, T, s.x / k, s.y / k, Math.atan2(a.y - b.y, a.x - b.x), i / (n - 1), true, i, '#8a7ab8'); }
    const h = R[0], n1 = R[1]; g.globalAlpha = 0.32 * z.refl; OURO_ART.head(g, h.x / k, h.y / k, h.x - n1.x, h.y - n1.y + 0.01, 0.3, T);
    g.restore(); g.globalAlpha = 1;
  }
  function hzDrawSerpent(g) {
    const z = ouro.hz, A = hzAlpha(); if (A <= 0.01 || !z.segs.length) return;
    const k = z.k, n = HZ.N, segs = z.segs, T = ouro.t, light = { x: W / 2 / k, y: H / 2 / k, r: ouro.bh.r }; // éclairé depuis le croisement
    g.save(); g.scale(k, k);
    for (let i = n - 1; i >= 1; i--) {
      const s = segs[i], a = segs[i - 1], b = segs[Math.min(n - 1, i + 1)];
      const tail = z.E && z.E.m > 0.5 ? clamp((n - 1 - i) / 5 + 0.1, 0, 1) : 1;
      g.globalAlpha = A * tail; OURO_ART.plate(g, light, T, s.x / k, s.y / k, Math.atan2(a.y - b.y, a.x - b.x), i / (n - 1), true, i, z.hit > 0 ? '#ffffff' : null);
    }
    const h = segs[0], n1 = segs[1]; g.globalAlpha = A; OURO_ART.head(g, h.x / k, h.y / k, h.x - n1.x, h.y - n1.y + 0.01, ouro.mouth, T);
    g.restore(); g.globalAlpha = 1;
    const r = 20 * k / HZ.K, gr = fx.createRadialGradient(h.x / 2, h.y / 2, 1, h.x / 2, h.y / 2, r); gr.addColorStop(0, z.hit > 0 ? '#ffffff' : '#b080ff'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    fx.globalAlpha = A * (z.hit > 0 ? 0.8 : 0.3); fx.fillStyle = gr; fx.fillRect(h.x / 2 - r, h.y / 2 - r, 2 * r, 2 * r); fx.globalAlpha = 1;
  }
  function hzDrawFx() { // premier plan : le flash d'annonce là où va surgir la tête, et les tirs du vaisseau
    const z = ouro.hz;
    if (z.vis === 'warn' && z.st === 'play') {
      const u = 1 - z.vt / z.vd, h = z.segs[0], X = Math.round(h.x / 2), Y = Math.round(h.y / 2), L = 2 + 8 * u, fl = 0.6 + 0.4 * Math.sin(ouro.t * 40);
      fx.globalAlpha = fl; fx.fillStyle = '#ffffff'; fx.fillRect(X - 1, Y - 1, 2, 2);
      for (let s = 1; s < L; s++) { fx.globalAlpha = fl * (1 - s / L); fx.fillStyle = s < L * 0.4 ? '#ffffff' : '#d8c8ff'; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) fx.fillRect(X + dx * s, Y + dy * s, 1, 1); }
      const r = 25 * u + 3, gr = fx.createRadialGradient(X, Y, 1, X, Y, r); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      fx.globalAlpha = 0.6 * u; fx.fillStyle = gr; fx.fillRect(X - r, Y - r, 2 * r, 2 * r); fx.globalAlpha = 1;
    }
    for (const s of z.shots) { const X = Math.round(s.x / 2), Y = Math.round(s.y / 2), dn = s.v > 0; fx.fillStyle = '#3fa9ff'; fx.fillRect(X, dn ? Y - 2 : Y, 1, 3); fx.fillStyle = '#aef6ff'; fx.fillRect(X, dn ? Y : Y - 1, 1, 2); fx.fillStyle = '#ffffff'; fx.fillRect(X, dn ? Y + 1 : Y - 1, 1, 1); }
  }
  function drawHz(g) { // sur le calque du serpent, transformé en unités du jeu
    const z = ouro.hz;
    if (z.st === 'smoke') { hzDrawPuffs(g, false); hzDrawPuffs(g, true); return false; } // le serpent se dessine encore (ses plaques partent en fumée)
    if (z.st === 'fall') hzDrawFall(g);
    else { g.fillStyle = '#000'; g.fillRect(-20, -20, W + 40, H + 40); hzDrawFrontier(g, z.inside * (z.E ? 1 - (z.E.m || 0) : 1)); hzDrawSmoke(g); if (z.st !== 'black' && z.st !== 'done') { hzDrawRefl(g); hzDrawSerpent(g); } }
    hzDrawFx();
    return true;
  }
  function drawHzHud() { // forme 2 : l'astuce du premier passage, le flash (plus de compteur de coups : Edouard, v4.0.31)
    const z = ouro && ouro.hz; if (!z) return;
    if (z.st === 'play' || z.st === 'mirror' || z.st === 'eat') {
      if (z.st === 'play' && z.t < 5 && z.coups.top === 0 && z.side === 'top') { ctx.globalAlpha = clamp(Math.min(z.t - 1.5, 5 - z.t), 0, 1); text("Il n'apparaît qu'après un flash : visez la tête", W / 2, H / 2 + 34, 13, '#d8c8ff', 'center', '700'); ctx.globalAlpha = 1; }
    }
    if (z.flash > 0) { ctx.globalAlpha = Math.min(0.6, z.flash * 3); ctx.fillStyle = z.flashC; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
  }

  // ----- Dessin du serpent (repris de la maquette validée : ouroboros-combat-embelli, tête bélier violet nuit) -----
  const OURO_ART = (() => {
    const TAU = Math.PI * 2, D = '#0d0604', Q = 2 / OURO_K; // Q : un pixel de la grille du serpent, en unités du jeu
    const rnd = (a, b) => a + Math.random() * (b - a);
    const STARC = ['#ffffff', '#ffffff', '#cfe0ff', '#ffe8c0', '#d8c8ff'];
    const SKY = Array.from({ length: 23 }, () => Array.from({ length: 2 + Math.floor(Math.random() * 4) }, () => [rnd(-0.85, 0.85), rnd(-0.9, 0.9), Math.random(), STARC[Math.floor(Math.random() * 5)], rnd(0.8, 3)]));
    const HEADSKY = Array.from({ length: 16 }, () => [rnd(-14, 18), rnd(-9, 9), Math.random(), STARC[Math.floor(Math.random() * 5)], rnd(0.8, 3)]);
    const HORN = { base: '#1c1528', tip: '#ff9a40', ring: '#ff6a1a' }; // obsidienne à anneaux de lave (validée)
    const poly = (g, pts) => { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let k = 1; k < pts.length; k++) g.lineTo(pts[k][0], pts[k][1]); g.closePath(); g.fill(); };
    const sc = (pts, k) => pts.map(([x, y]) => [x * k, y * k]);
    const mir = (pts) => pts.concat(pts.slice(1, -1).reverse().map(([x, y]) => [x, -y]));
    const segColor = (u) => `hsl(${265 - 30 * u},${45 - 15 * u}%,${9 - 1.5 * u}%)`;
    const segLight = (u) => `hsl(${262 - 30 * u},40%,${15 - 3 * u}%)`;
    // Une plaque du corps, orientée vers la tête ; bh : le trou noir (son disque éclaire le serpent) ; col : couleur d'un anneau.
    function plate(g, bh, time, x, y, ang, u, front, i, col) {
      const bk = 1 + Math.max(0.45, 1 - u * 2.2), w = (front ? 1 : 0.8) * (20 - 11 * u) * bk, L = 17 * (front ? 1 : 0.85) * Math.sqrt(bk), flip = i % 2 ? 1 : -1;
      const shape = [[-L * 0.62, 0], [-L * 0.32, -w * 0.6], [L * 0.42, -w * 0.52], [L * 0.62, 0], [L * 0.42, w * 0.52], [-L * 0.32, w * 0.6]];
      const dxb = bh.x - x, dyb = bh.y - y, db = Math.hypot(dxb, dyb) || 1, ca = Math.cos(ang), sa = Math.sin(ang);
      const lx = (dxb * ca + dyb * sa) / db, ly = (dyb * ca - dxb * sa) / db, rimK = clamp(1.3 - db / 300, 0.35, 1);
      g.save(); g.translate(x, y); g.rotate(ang);
      const sl = 3 + 6 * (1 - u), sp = i % 2 ? 1 : 0.7; // épines latérales, en alternance
      for (const s of [1, -1]) {
        g.fillStyle = D; poly(g, [[-L * 0.15, s * w * 0.48], [-L * 0.6, s * (w * 0.5 + sl * sp)], [L * 0.12, s * w * 0.42]]);
        g.fillStyle = u > 0.68 ? '#9fd8f0' : '#3a2850'; poly(g, [[-L * 0.2, s * w * 0.5], [-L * 0.5, s * (w * 0.5 + sl * sp * 0.75)], [L * 0.02, s * w * 0.46]]);
      }
      g.fillStyle = D; poly(g, sc(shape, 1.16));
      const la = 0.6 + 0.4 * Math.sin(time * 3.4 + i * 0.6), J = 0.22; // la lave, en fil fin dans la jointure
      const a0 = g.globalAlpha;
      g.fillStyle = col || '#ff4a08'; g.globalAlpha = a0 * (0.5 + 0.3 * la); poly(g, [[-L * (0.5 + 0.28 * J), -w * 0.5], [-L * 0.5, -w * 0.6], [-L * 0.5, w * 0.6], [-L * (0.5 + 0.28 * J), w * 0.5]]); g.globalAlpha = a0;
      g.fillStyle = col ? '#ffffff' : '#ffb048'; poly(g, [[-L * (0.5 + 0.2 * J), -w * 0.44], [-L * 0.5, -w * 0.54], [-L * 0.5, w * 0.54], [-L * (0.5 + 0.2 * J), w * 0.44]]);
      g.save(); g.translate(lx * 1.5, ly * 1.5); g.globalAlpha = a0 * rimK * 0.75; g.fillStyle = '#ff8a3a'; poly(g, shape); g.restore();
      g.save(); g.translate(-lx * 1.3, -ly * 1.3); g.globalAlpha = a0 * 0.9; g.fillStyle = '#2a3474'; poly(g, shape); g.restore();
      g.fillStyle = segColor(u); poly(g, shape);
      g.fillStyle = segLight(u); g.save(); g.translate(lx * w * 0.17, ly * w * 0.17); poly(g, sc(shape, 0.55)); g.restore();
      g.fillStyle = 'rgba(6,2,12,0.42)'; g.save(); g.translate(-lx * w * 0.22, -ly * w * 0.22); poly(g, sc(shape, 0.45)); g.restore();
      for (const [sx, sy, sb, sc_, spd] of SKY[i % SKY.length]) { // serpent du cosmos : des étoiles sur le dos
        const tw = 0.45 + 0.55 * Math.abs(Math.sin(time * spd + sb * 9)), z = Q * (sb > 0.92 ? 1.5 : 1);
        g.globalAlpha = a0 * tw; g.fillStyle = col || sc_; g.fillRect(sx * L * 0.5, sy * w * 0.42, z, z);
      }
      g.globalAlpha = a0;
      if (u > 0.66) for (const s of [1, -1]) { // éclats de glace sur la queue
        const bx = -L * 0.05 + s * L * 0.12, by = s * flip * w * 0.32, h = 3 + 5 * (u - 0.66) / 0.34;
        g.fillStyle = '#0d1a24'; poly(g, [[bx - 2.2, by], [bx, by - s * flip * (h + 1.5)], [bx + 2.2, by]]);
        g.fillStyle = '#d8faff'; poly(g, [[bx - 1.3, by], [bx, by - s * flip * h], [bx + 1.3, by]]);
      }
      const ds = 3 + 6 * (1 - u); // arête dorsale
      g.fillStyle = D; poly(g, [[-2.5, 0], [L * 0.1 - ds, -1.7], [L * 0.1 - ds, 1.7]]);
      g.fillStyle = u > 0.7 ? '#bfe8ff' : '#6a58a0'; poly(g, [[-1.5, 0], [L * 0.1 - ds + 1, -0.8], [L * 0.1 - ds + 1, 0.8]]);
      g.strokeStyle = col || '#ffcf7a'; g.globalAlpha = a0 * (0.55 + 0.45 * Math.sin(time * 6 + i * 0.7)); g.lineWidth = col ? 1.1 : 0.7; // jointure incandescente
      g.beginPath(); g.moveTo(-L * 0.55, -w * 0.45); g.lineTo(-L * 0.6, 0); g.lineTo(-L * 0.55, w * 0.45); g.stroke();
      g.restore();
      g.globalAlpha = a0;
    }
    // ----- tête : bélier violet nuit, cornes en spirale, masque (planche des têtes, F6 + F3 / G2) -----
    const VIPER = mir([[-17, 0], [-16, -4.2], [-12, -6], [-6, -10.5], [3, -12.5], [11, -9.8], [17, -5.8], [21, -2.2], [22.5, 0]]);
    const PAL = { base: '#120a22', mid: '#1c1236', spec: 'rgba(200,160,255,0.35)', brow: '#07040e' };
    function lit(g, shape) {
      g.fillStyle = D; poly(g, sc(shape, 1.1));
      g.save(); g.translate(0.7, -1.1); g.fillStyle = '#ff9a40'; poly(g, shape); g.restore();
      g.save(); g.translate(-0.5, 0.9); g.fillStyle = '#3a4a80'; poly(g, shape); g.restore();
      g.fillStyle = PAL.base; poly(g, shape);
      g.fillStyle = PAL.mid; poly(g, sc(shape, 0.8).map(([x, y]) => [x + 1, y - 0.6]));
    }
    function seams(g, lines, t) {
      const a = 0.55 + 0.45 * Math.sin(t * 4.2), a0 = g.globalAlpha;
      g.lineCap = 'round';
      g.strokeStyle = '#ff8a2a'; g.lineWidth = 1.6; g.globalAlpha = a0 * 0.35 * a; g.beginPath(); for (const l of lines) { g.moveTo(l[0][0], l[0][1]); for (const p of l.slice(1)) g.lineTo(p[0], p[1]); } g.stroke();
      g.strokeStyle = '#ffd890'; g.lineWidth = 0.6; g.globalAlpha = a0 * (0.6 + 0.4 * a); g.stroke();
      g.globalAlpha = a0; g.lineCap = 'butt';
    }
    function slit(g, x, y, s, len) { // œil réduit à une fente de feu, sous une arcade lourde
      g.fillStyle = D; poly(g, [[x - len * 0.7, (y + 1.6) * s], [x + len * 0.7, (y - 0.9) * s], [x + len * 0.7, (y - 0.1) * s], [x - len * 0.7, (y + 2.6) * s]]);
      g.strokeStyle = '#ff4a10'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(x - len / 2, (y + 0.9) * s); g.lineTo(x + len / 2, (y - 0.5) * s); g.stroke();
      g.strokeStyle = '#fff2b0'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(x - len * 0.35, (y + 0.7) * s); g.lineTo(x + len * 0.35, (y - 0.3) * s); g.stroke();
    }
    function fangs(g, mo, x) { if (mo > 0.2) for (const s of [1, -1]) { g.fillStyle = D; poly(g, [[x - 4, 2.2 * s], [x + 6 * mo, 1.2 * s], [x - 4, 3.8 * s]]); g.fillStyle = '#fff6e6'; poly(g, [[x - 3.5, 2.5 * s], [x - 0.5 + 6 * mo, 1.4 * s], [x - 3.5, 3.3 * s]]); } }
    function maw(g, mo, shape) { if (mo > 0.1) { const a0 = g.globalAlpha; g.fillStyle = '#ff6a1a'; g.globalAlpha = a0 * mo; poly(g, shape); g.globalAlpha = a0; } }
    function smoke(g, x, t) { const a0 = g.globalAlpha; for (let k = 0; k < 6; k++) { const p = (t * 0.6 + k / 6) % 1; g.globalAlpha = a0 * 0.35 * (1 - p); g.fillStyle = '#8a7a72'; g.beginPath(); g.arc(x + p * 12, (k % 2 ? 1 : -1) * (1 + p * 4), 0.8 + p * 2.2, 0, TAU); g.fill(); } g.globalAlpha = a0; }
    function horn(g, h, s) {
      const P = (u) => { const v = 1 - u, f = (k) => v * v * v * h.r[k] + 3 * v * v * u * h.c1[k] + 3 * v * u * u * h.c2[k] + u * u * u * h.t[k]; return [f(0), f(1) * s]; };
      const n = 12, L = [], R = [], mid = [];
      for (let k = 0; k <= n; k++) {
        const u = k / n, p = P(u), q = P(Math.min(1, u + 0.01)), o = P(Math.max(0, u - 0.01)), dx = q[0] - o[0], dy = q[1] - o[1], d = Math.hypot(dx, dy) || 1;
        const w = h.w * Math.pow(1 - u, 0.75) + 0.05;
        L.push([p[0] - dy / d * w, p[1] + dx / d * w]); R.push([p[0] + dy / d * w, p[1] - dx / d * w]); mid.push([p, -dy / d * w, dx / d * w]);
      }
      const shape = L.concat([P(1)], R.reverse());
      g.fillStyle = D; poly(g, shape.map(([x, y], k) => [x + (k < L.length ? -0.5 : 0.5) * 0.6, y]));
      g.lineWidth = 1.4; g.strokeStyle = D; g.beginPath(); g.moveTo(shape[0][0], shape[0][1]); for (const p of shape) g.lineTo(p[0], p[1]); g.closePath(); g.stroke();
      g.fillStyle = HORN.base; poly(g, shape);
      g.strokeStyle = 'rgba(255,170,90,0.55)'; g.lineWidth = 0.5; g.beginPath(); for (let k = 0; k < mid.length; k++) { const [p, nx, ny] = mid[k], x = p[0] + nx * 0.5, y = p[1] + ny * 0.5; if (k) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke();
      g.strokeStyle = HORN.ring; g.lineWidth = 0.6; for (let k = 2; k < n - 1; k += 2) { const [p, nx, ny] = mid[k]; g.beginPath(); g.moveTo(p[0] + nx, p[1] + ny); g.lineTo(p[0] - nx, p[1] - ny); g.stroke(); }
      const a = P(0.8), b = P(1), a0 = g.globalAlpha; g.strokeStyle = HORN.tip; g.lineWidth = 0.9; g.globalAlpha = a0 * 0.85; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); g.globalAlpha = a0;
    }
    const H3 = (r, c1, c2, t, w) => ({ r, c1, c2, t, w });
    const SPIRAL = [H3([-2, 9], [-19, 25], [7, 31], [5, 16], 3.6), H3([-10, 5], [-16, 7], [-21, 8], [-26, 8], 1.4)];
    const SEAMS = [[[-12, -5], [-4, -9.6]], [[-12, 5], [-4, 9.6]], [[-3, -10.6], [0, -2]], [[-3, 10.6], [0, 2]], [[6, -10], [8, -2.4]], [[6, 10], [8, 2.4]], [[-15, 0], [20, 0]]];
    function headArt(g, mo, t) {
      const tip = 21.5, ex = 11.5;
      for (const s of [1, -1]) for (const h of SPIRAL) horn(g, h, s);
      fangs(g, mo, tip); maw(g, mo, mir([[6, 0], [12, -9.8], [tip - 2.5, -4.4], [tip + 1, 0]]));
      lit(g, VIPER);
      g.save(); g.beginPath(); g.moveTo(VIPER[0][0], VIPER[0][1]); for (const p of VIPER) g.lineTo(p[0], p[1]); g.closePath(); g.clip();
      for (const s of [1, -1]) { // masque nuit
        g.fillStyle = '#04040a'; poly(g, [[ex + 5, 4.2 * s], [ex + 1, 8.8 * s], [-2, 11 * s], [-12, 8 * s], [-8, 6.4 * s], [2, 6.2 * s], [ex + 2, 3.6 * s]]);
        g.fillStyle = 'rgba(255,110,30,0.75)'; poly(g, [[ex + 4, 4.4 * s], [ex + 2, 5 * s], [-6, 6.8 * s], [-8, 6.4 * s], [2, 6 * s]]);
      }
      const a0 = g.globalAlpha;
      for (const [sx, sy, sb, sc_, sp] of HEADSKY) { const tw = 0.45 + 0.55 * Math.abs(Math.sin(t * sp + sb * 9)), q = Q / 2.1; g.globalAlpha = a0 * tw; g.fillStyle = sc_; g.fillRect(sx, sy, q, q); }
      g.globalAlpha = a0;
      g.restore();
      seams(g, SEAMS, t);
      g.fillStyle = PAL.spec; poly(g, [[-4, -7.6], [8, -9], [15, -5.6], [7, -5.6]]);
      for (const s of [1, -1]) { g.fillStyle = PAL.brow; poly(g, [[ex - 4.5, 8.6 * s], [ex + 4, 6.6 * s], [ex + 3.5, 5.4 * s], [ex - 3.5, 6.6 * s]].map(([x, y]) => [x, y * 0.92])); slit(g, ex, 6.2, s, 6); }
      g.fillStyle = D; for (const s of [1, -1]) g.fillRect(tip - 2, 1.3 * s - 0.4, 1.2, 0.8);
      smoke(g, tip + 0.5, t);
    }
    function head(g, x, y, dx, dy, mo, t) {
      g.save(); g.translate(x, y); g.rotate(Math.atan2(dy, dx)); g.scale(2.1, 2.1);
      headArt(g, mo, t);
      g.restore();
    }
    return { plate, head, Q };
  })();

  // La fumée étoilée des échos : bouffées pré-rendues (sombres et claires) et étoiles fixées le long de la boucle.
  const OURO_SMOKE = (() => {
    const puff = (inner, outer) => {
      const c = mkCanvas(32, 32), g = c.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, inner); gr.addColorStop(0.55, outer); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
      return c;
    };
    const rnd = (a, b) => a + Math.random() * (b - a), STARC = ['#ffffff', '#ffffff', '#cfe0ff', '#ffe8c0', '#d8c8ff'];
    return {
      dark: puff('rgba(70,40,130,0.85)', 'rgba(40,22,84,0.45)'),
      light: puff('rgba(205,180,255,0.7)', 'rgba(140,110,220,0.22)'),
      puffs: Array.from({ length: OURO_N * 2 }, (_, k) => ({ i: k / 2, off: rnd(-0.7, 0.7), r: rnd(0.75, 1.25), sp: rnd(0.6, 1.6), ph: rnd(0, 6.3), light: Math.random() < 0.35 })),
      stars: Array.from({ length: 170 }, () => ({ i: rnd(0, OURO_N), off: rnd(-1, 1), sp: rnd(0.8, 3), ph: rnd(0, 6.3), c: STARC[Math.floor(Math.random() * 5)], big: Math.random() < 0.12 })),
      dense: Array.from({ length: 90 }, () => ({ a: rnd(0, 6.3), d: Math.sqrt(Math.random()), sp: rnd(1, 4), ph: rnd(0, 6.3), big: Math.random() < 0.25, white: Math.random() < 0.45 })),
    };
  })();
  function drawOuroSmoke(g, a) {
    const o = ouro, bh = o.bh, t = o.t, S = OURO_SMOKE, Q = OURO_ART.Q, ec = o.echo;
    const hid = (p) => (p.x - bh.x) ** 2 + (p.y - bh.y) ** 2 < (bh.r + 1) ** 2;
    const zi = ec ? ec.ring.i : -99, zc = ec && ec.p ? ec.p.def.color : '#c07bff';
    for (const front of [false, true]) {
      for (const pf of S.puffs) {
        const p = ouroSmokeLoop(pf.i), q = ouroSmokeLoop(pf.i, 0.6);
        if ((p.z >= 0) !== front || hid(p)) continue;
        const u = pf.i / OURO_N, w = 20 - 9 * u, nx = -(q.y - p.y), ny = q.x - p.x, nd = Math.hypot(nx, ny) || 1;
        const off = pf.off + 0.25 * Math.sin(t * pf.sp + pf.ph), x = p.x + nx / nd * off * w * 0.6, y = p.y + ny / nd * off * w * 0.6;
        const r = w * pf.r * (1 + 0.15 * Math.sin(t * pf.sp * 1.3 + pf.ph)) * 1.2;
        g.globalAlpha = a * (front ? 0.85 : 0.45) * (pf.light ? 0.7 : 1);
        g.drawImage(pf.light ? S.light : S.dark, x - r, y - r, 2 * r, 2 * r);
      }
      for (const st of S.stars) {
        const p = ouroSmokeLoop(st.i);
        if ((p.z >= 0) !== front || hid(p)) continue;
        const u = st.i / OURO_N, w = 20 - 9 * u, tw = 0.35 + 0.65 * Math.abs(Math.sin(t * st.sp + st.ph)), z = Q * (st.big ? 2 : 1);
        g.globalAlpha = a * tw * (front ? 1 : 0.5); g.fillStyle = st.c;
        g.fillRect(Math.round((p.x + st.off * w * 0.7) / Q) * Q, Math.round((p.y + st.off * w * 0.35) / Q) * Q, z, z);
      }
      // la zone dense : l'anneau à toucher, d'où partent les attaques
      const zn = o.zone;
      if (ec && zn && (zn.z >= 0) === front && !hid(zn)) {
        const pulse = 1 + 0.12 * Math.sin(t * 5), R = 28 * pulse;
        g.globalAlpha = a; g.drawImage(S.dark, zn.x - R * 1.4, zn.y - R * 1.4, R * 2.8, R * 2.8);
        g.save(); g.globalCompositeOperation = 'lighter';
        const gr = g.createRadialGradient(zn.x, zn.y, 0, zn.x, zn.y, R);
        gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.18, zc); gr.addColorStop(0.55, zc + '55'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = a * (0.8 + 0.2 * Math.sin(t * 7)); g.fillStyle = gr; g.fillRect(zn.x - R, zn.y - R, 2 * R, 2 * R);
        g.restore();
        for (const d of S.dense) {
          const ang = d.a + t * 0.8 * (d.d < 0.5 ? 1.6 : 1), rr = d.d * R * 0.95, tw = 0.4 + 0.6 * Math.abs(Math.sin(t * d.sp + d.ph)), z = Q * (d.big ? 2 : 1);
          g.globalAlpha = a * tw; g.fillStyle = d.white ? '#ffffff' : zc;
          g.fillRect(Math.round((zn.x + Math.cos(ang) * rr) / Q) * Q, Math.round((zn.y + Math.sin(ang) * rr * 0.75) / Q) * Q, z, z);
        }
        if (front && ec.ring.flash > 0.03) { g.globalAlpha = a * 0.8; g.drawImage(S.light, zn.x - R, zn.y - R, 2 * R, 2 * R); }
      }
    }
    g.globalAlpha = 1;
  }

  // La fumée de l'apparition : bouffées (sombre et reflet clair) qui sortent de l'ombre en spirale, s'étoilent, puis se
  // resserrent sur la boucle et s'effacent à mesure que le serpent prend forme. Derrière le trou noir : cachées par l'ombre.
  const OURO_PUFF_STAR = ['#ffffff', '#ffffff', '#d8c8ff', '#ffe8c0', '#cfe0ff'];
  function drawOuroIntro(g) {
    const o = ouro, I = o.intro, X = OURO_INTRO, bh = o.bh, t = I.t, c = ouroIntroC(t), sv = clamp((t - X.STARS) / 1.4, 0, 1);
    const hr = ouroBg && ouroBg.hr0 != null ? bh.r * ouroBg.hr / ouroBg.hr0 : bh.r;
    for (const front of [false, true]) for (const p of I.puffs) {
      const q = ouroPuffPos(p, c), fr = q.k < 0.3 || q.z >= 0; if (fr !== front) continue;
      if (!front && (q.x - bh.x) ** 2 + (q.y - bh.y) ** 2 < (hr + 1) ** 2) continue;
      const fade = clamp(p.age / 0.5, 0, 1) * (1 - c) ** 1.3; if (fade <= 0.01) continue;
      const r = (5 + 20 * q.k) * p.sz * (1 - 0.55 * c);
      g.globalAlpha = 0.6 * fade; g.drawImage(OURO_SMOKE.dark, q.x - r, q.y - r, r * 2, r * 2);
      g.globalAlpha = 0.35 * fade; g.drawImage(OURO_SMOKE.light, q.x - r * 0.7, q.y - r * 0.85, r * 0.9, r * 0.9); // reflet du disque sur la fumée
      if (p.st < sv * 0.85) {
        const tw = 0.5 + 0.5 * Math.sin(o.t * 4 + p.tw * 3);
        g.globalAlpha = Math.min(1, fade * 1.6) * (0.35 + 0.65 * tw); g.fillStyle = OURO_PUFF_STAR[Math.floor(p.st * 50) % 5];
        g.fillRect(Math.round(q.x + Math.cos(p.tw) * r * 0.45), Math.round(q.y + Math.sin(p.tw) * r * 0.3), 2, 2);
      }
    }
    g.globalAlpha = 1;
    if (I.sw > 0.05) { // liseré chaud du soubresaut, au bord de l'ombre gonflée
      g.globalAlpha = 0.8 * I.sw; g.strokeStyle = '#ffb060'; g.lineWidth = 3;
      g.beginPath(); g.arc(bh.x, bh.y, hr + 2, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1;
    }
  }

  // Le serpent sur son calque (grille ×2, HD), et le halo des anneaux et des yeux dans le premier plan (il brille).
  function drawOuro() {
    const o = ouro, g = ouroX;
    if (!o || !g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, layer.ouro.width, layer.ouro.height);
    const k = OURO_K / 2, sx = shake > 0 ? rand(-shake, shake) * 0.6 : 0, sy = shake > 0 ? rand(-shake, shake) * 0.6 : 0;
    g.setTransform(k, 0, 0, k, sx * k, sy * k);
    if (o.hz && drawHz(g)) return; // forme 2 : dans l'horizon
    if (o.gone >= 1) return;
    const segs = o.segs, bh = o.bh, t = o.t, ec = o.echo, fade = 1 - o.gone, solid = 1 - o.smoke;
    const hid = (p) => (p.x - bh.x) ** 2 + (p.y - bh.y) ** 2 < (bh.r + 1) ** 2;
    const showA = (i) => (o.hz && o.hz.gone[i] ? 0 : 1) * clamp((o.appear * 1.3 - (1 - i / (OURO_N - 1))) / 0.3, 0, 1) * fade * solid; // apparition : la queue d'abord ; forme 2 : il part en fumée
    const ringCol = (n) => {
      if (n.st === 'dead') return null;
      if (n.flash > 0.03) return '#ffffff';
      if (ec || o.wait) return OURO_RING_C.lock;
      return OURO_RING_C.live;
    };
    if (o.smoke > 0) drawOuroSmoke(g, o.smoke * fade);
    if (o.intro) drawOuroIntro(g);
    for (const front of [false, true]) {
      if (solid > 0.01) for (let i = OURO_N - 1; i >= 1; i--) {
        const s = segs[i];
        if ((s.z >= 0) !== front || hid(s)) continue;
        const a = segs[i - 1], b = segs[Math.min(OURO_N - 1, i + 1)];
        let col = null;
        for (const n of o.rings) if (Math.abs(i - n.i) <= 2) col = ringCol(n);
        g.globalAlpha = (front ? 1 : 0.55) * showA(i);
        if (g.globalAlpha > 0.01) OURO_ART.plate(g, bh, t, s.x, s.y, Math.atan2(a.y - b.y, a.x - b.x), i / (OURO_N - 1), front, i, col);
      }
      g.globalAlpha = 1;
      for (const n of o.rings) { // vie de l'anneau, sous lui (pendant l'écho : sous la zone dense)
        const zn = ec && n === ec.ring ? o.zone : null, s = zn || segs[n.i];
        if (!front || !s || n.st === 'dead' || hid(s) || (ec ? !zn : n.hidden || showA(n.i) < 0.6)) continue;
        const Q = OURO_ART.Q, sn = (v) => Math.round(v / Q) * Q, bw = sn(26), bhh = sn(2), x0 = sn(s.x - bw / 2), y0 = sn(s.y + 28);
        g.globalAlpha = zn ? o.smoke : 1;
        g.fillStyle = '#05030a'; g.fillRect(x0 - Q, y0 - Q, bw + 2 * Q, bhh + 2 * Q);
        g.fillStyle = '#2a1530'; g.fillRect(x0, y0, bw, bhh);
        g.fillStyle = zn ? ec.p.def.color : OURO_RING_C.live; g.fillRect(x0, y0, Math.max(0, sn(bw * n.hp / n.maxHp)), bhh);
        g.globalAlpha = 1;
      }
      const h = segs[0], n1 = segs[1];
      if (solid > 0.01 && (h.z >= 0) === front && !hid(h)) {
        g.globalAlpha = (front ? 1 : 0.55) * showA(0);
        OURO_ART.head(g, h.x, h.y, h.x - n1.x, h.y - n1.y + 0.01, Math.max(o.mouth, Math.max(0, Math.sin(t * 1.1)) ** 3 * 0.35), t);
        g.globalAlpha = 1;
      }
    }
    // halos (premier plan : ils reçoivent le bloom)
    for (const n of o.rings) {
      const s = segs[n.i], c = ringCol(n);
      if (!c || c === OURO_RING_C.lock || n.hidden || hid(s) || showA(n.i) < 0.6) continue;
      const r = 13, gr = fx.createRadialGradient(s.x / 2, s.y / 2, 1, s.x / 2, s.y / 2, r);
      gr.addColorStop(0, c); gr.addColorStop(1, 'rgba(0,0,0,0)');
      fx.globalAlpha = (0.34 + 0.1 * Math.sin(t * 3 + n.i)) * solid * (s.z < 0 ? 0.6 : 1); // derrière : plus faible, mais touchable
      fx.fillStyle = gr; fx.fillRect(s.x / 2 - r, s.y / 2 - r, 2 * r, 2 * r);
    }
    const zn = o.zone;
    if (ec && zn && !hid(zn) && o.smoke > 0.2) { // la zone dense brille
      const r = 16, gr = fx.createRadialGradient(zn.x / 2, zn.y / 2, 1, zn.x / 2, zn.y / 2, r);
      gr.addColorStop(0, ec.p.def.color); gr.addColorStop(1, 'rgba(0,0,0,0)');
      fx.globalAlpha = o.smoke * (zn.z < 0 ? 0.3 : 0.6) * (0.85 + 0.15 * Math.sin(t * 5));
      fx.fillStyle = gr; fx.fillRect(zn.x / 2 - r, zn.y / 2 - r, 2 * r, 2 * r);
    }
    for (const wv of o.waves) { // l'anneau laser : halo orangé, cœur blanc, ouvert sur la brèche
      const g0 = wv.lane + OURO_SURGE.gap, g1 = wv.lane - OURO_SURGE.gap + Math.PI * 2, cx = bh.x / 2, cy = bh.y / 2, R = wv.R / 2, flick = Math.floor(t * 30) % 2 ? 1 : 0.85;
      fx.lineCap = 'butt';
      for (const [lw, col, al] of [[OURO_SURGE.w / 2 + 2, '#ff6a1a', 0.45], [OURO_SURGE.w / 2, '#ffb050', 0.8], [2, '#ffffff', 1]]) {
        fx.globalAlpha = al * flick; fx.strokeStyle = col; fx.lineWidth = lw;
        fx.beginPath(); fx.arc(cx, cy, R, g0, g1); fx.stroke();
      }
      fx.globalAlpha = 1;
    }
    drawOuroOrbit(); drawOuroSuck(); // les orbites ; l'aspiration : plasma qui file vers le trou noir
    const su = o.surge;
    if (su && su.T < su.warn && o.gone <= 0) { // la brèche annoncée : deux filets pointillés depuis le trou noir
      const blink = Math.floor(t * 10) % 2, p = su.T / su.warn;
      for (const sg of [-1, 1]) {
        const a = su.lane + sg * OURO_SURGE.gap * 0.8;
        for (let r = bh.r + 12; r < 900; r += 8) {
          const X = Math.round((bh.x + Math.cos(a) * r) / 2), Y = Math.round((bh.y + Math.sin(a) * r) / 2);
          if (Y > PH) break;
          fx.globalAlpha = 0.6 + 0.4 * p; fx.fillStyle = blink ? '#ffffff' : '#ffd090'; fx.fillRect(X, Y, 1, 1);
        }
      }
      fx.globalAlpha = 1;
    }
    if (showA(0) > 0.5 && segs[0].z >= 0) { // les yeux de feu
      const h = segs[0], n1 = segs[1], a = Math.atan2(h.y - n1.y, h.x - n1.x), c = Math.cos(a), s = Math.sin(a);
      fx.fillStyle = '#ff5a14';
      for (const sg of [1, -1]) { const ex = h.x + (11.5 * c - 6.2 * sg * s) * 2.1, ey = h.y + (11.5 * s + 6.2 * sg * c) * 2.1; fx.globalAlpha = 0.7 * solid; fx.fillRect(Math.round(ex / 2) - 1, Math.round(ey / 2) - 1, 2, 2); }
    }
    fx.globalAlpha = 1;
  }
  // « Anneau brisé », comme les bandeaux d'attaque de la maquette : entre deux filets (les échos, eux, ne s'annoncent pas).
  function drawOuroBanner() {
    const b = ouro && ouro.banner;
    if (!b) return;
    const a = clamp(Math.min(b.t * 3, 1), 0, 1), y = H * 0.42;
    ctx.globalAlpha = a;
    ctx.fillStyle = b.c; const nl = Array.isArray(b.sub) ? b.sub.length : 1;
    ctx.fillRect(W * 0.18, y - 22, W * 0.64, 1.5); ctx.fillRect(W * 0.18, y + 24 + 13 * (nl - 1), W * 0.64, 1.5);
    text(b.text, W / 2, y, 20, b.c, 'center', '800');
    if (b.sub) (Array.isArray(b.sub) ? b.sub : [b.sub]).forEach((l, k) => text(l, W / 2, y + 15 + 13 * k, 12, '#ffffff', 'center', '700'));
    ctx.globalAlpha = 1;
  }
  function ouroState() {
    const o = ouro;
    if (!o) return null;
    return { orbit: o.orbit && o.orbit.comets.map((c) => [Math.round(c.t * 10) / 10, c.j, Math.round(c.x), Math.round(c.y)]), suck: o.suck && o.suck.comets.map((c) => [Math.round(c.t * 10) / 10, Math.round(c.u * 100) / 100, Math.round(c.x), Math.round(c.y)]), down: o.down, appear: Math.round(o.appear * 100) / 100, head: [Math.round(o.head.x), Math.round(o.head.y)], hp: Math.round(o.e.hp), maxHp: o.e.maxHp, dead: !!o.e.dead,
      rings: o.rings.map((n) => ({ i: n.i, st: n.st, hp: Math.round(n.hp), hidden: !!n.hidden, x: Math.round(n.x), y: Math.round(n.y) })),
      echo: o.echo && { world: o.echo.world, pattern: o.echo.p.pattern, T: Math.round(o.echo.T * 10) / 10, p: [Math.round(o.echo.p.x), Math.round(o.echo.p.y)] },
      hazards: hazards.length, bullets: enemyBullets.length };
  }

  // ---------------------------------------------------------------------------
  // Passage d'un monde à l'autre (après le boss de la vague 10, 20…)
  // Tronc commun : le vaisseau se place, charge, saute en hyperespace (les étoiles s'étirent).
  // Puis une arrivée propre au monde : vers le monde 2, on sort du saut au milieu des rochers
  // arrachés à la planète ; vers le monde 3, les mâchoires du Léviathan se referment sur le vaisseau.
  // Vers le monde 4, pas de saut : la Reine morte, une plaie s'ouvre sous le vaisseau, qui y plonge et ressort face à la géante gazeuse.
  // ---------------------------------------------------------------------------
  const WARP_CHARGE = 0.7, WARP_JUMP = 1.5;
  const WARP_ARRIVAL = { 2: 1.6, 3: 3.1 };
  const WARP_TINT = { 1: [NP.c, NP.b, '#ffffff'], 2: [NP.o, NP.y, '#ffe0b0'], 3: [NP.t, '#7cc9b8', '#e8fff8'] };
  const WARP_ROCK_PAL = { body: '#3a2622', shade: '#1f1412', light: '#b0603a', crater: '#140c0b' };
  const easeInOut = (u) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);

  function startWarp(to) {
    const from = worldOf(wave);
    warp = { from, to, phase: 'align', t: 0, speed: 0, streaks: [], rocks: [], jaw: 0, black: 0, flash: 0, swapped: false, sx: player.x, sy: player.y };
    for (let i = 0; i < 26; i++) warp.streaks.push({ x: rand(0, W), y: rand(0, H), k: rand(0.5, 1), c: i % 3 });
    enemyBullets = []; fields = []; beams = []; hazards = []; rockWarnings = []; ribs = []; bossFx = [];
    flames = []; sparks = []; frostWaves = []; vapors = []; fireCols = [];
    for (const g of gems) g.pulled = true; // on ramasse tout avant de partir
    if (to === 4) nebula.fade = 0;
    if (to === 5) warp.prep = prepSwallow5(); // le passage vers le monde 5 se prépare pendant que le vaisseau se place
  }

  function updateWarp(dt) {
    const w = warp;
    w.t += dt;
    w.flash = Math.max(0, w.flash - dt * 2.5);
    player.inv = 0.2;
    moveDrones(dt, false);
    updateWings(dt, false);
    for (const b of bullets) { b.x += b.vx * dt; b.y += b.vy * dt; }
    bullets = bullets.filter((b) => b.y > -20 && b.y < H + 20 && b.x > -20 && b.x < W + 20);
    for (const m of missiles) { m.x += m.vx * dt; m.y += m.vy * dt; }
    missiles = missiles.filter((m) => m.y > -20 && m.y < H + 20 && m.x > -20 && m.x < W + 20);
    updateGems(dt);
    const homeX = W / 2, homeY = H * 0.74;

    if (w.phase === 'align') {
      // Le vaisseau glisse au centre ; on attend que les cristaux soient ramassés (et les niveaux pris).
      const u = easeInOut(Math.min(1, w.t / 0.9));
      player.x = w.sx + (homeX - w.sx) * u;
      player.y = w.sy + (homeY - w.sy) * u;
      if (w.to === 5) warmSwallow5(w);
      if (w.t >= 0.9 && gems.length === 0) { w.t = 0; if (w.to === 4) { w.phase = 'quake'; startQuake4(w); } else if (w.to === 5) { w.phase = 'swallow'; startSwallow5(w); } else { w.phase = 'charge'; sfx('warpCharge'); } }
    } else if (w.phase === 'swallow') { // monde 5 : la géante avalée ; la bêta s'arrête là (le monde 5 reste à faire)
      updateSwallow5(w, dt);
      if (w.sw.t >= SW5.TITLE && !w.over) { w.over = true; ouroBg = w.sw; warp = null; startWave(OURO_WAVE); } // le décor reste : l'Ouroboros arrive (sans titre du monde : Edouard, on attaque droit sur le boss)
      return;
    } else if (w.phase === 'quake') {
      updateQuake4(w, dt, homeX, homeY);
    } else if (w.phase === 'reveal') {
      updateReveal4(w, dt, homeX, homeY);
      if (w.t >= LEV_REVEAL) { endWarp(); return; }
    } else if (w.phase === 'charge') {
      // L'énergie converge vers le réacteur, le vaisseau tremble.
      player.x = homeX + rand(-1, 1) * w.t * 2;
      player.y = homeY + w.t * 10;
      const col = WARP_TINT[w.from][Math.floor(Math.random() * 3)];
      for (let i = 0; i < 3; i++) {
        const a = rand(0, Math.PI * 2), d = rand(50, 90);
        particles.push({ x: player.x + Math.cos(a) * d, y: player.y + Math.sin(a) * d, vx: -Math.cos(a) * d * 3, vy: -Math.sin(a) * d * 3, life: 0.3, max: 0.3, color: col, size: rand(1.5, 2.5) });
      }
      if (w.t >= WARP_CHARGE) { w.phase = 'jump'; w.t = 0; w.flash = 1; shake = 8; sfx('warpJump'); vibrate([60, 40, 200]); }
    } else if (w.phase === 'jump') {
      // Hyperespace : vitesse qui monte puis redescend, le vaisseau pique vers l'avant.
      const u = w.t / WARP_JUMP;
      w.speed = Math.sin(Math.min(1, u) * Math.PI) ** 0.6;
      player.x = homeX;
      player.y = homeY + 7 - Math.sin(Math.min(1, u) * Math.PI) * 60;
      if (!w.swapped && u >= 0.5) { // au plus fort du saut, on change de décor
        w.swapped = true;
        if (w.to !== 3) { setWorld(w.to); nebula.fade = 1; }
      }
      if (u >= 1) { w.phase = 'arrive'; w.t = 0; w.speed = w.to === 3 ? 0.35 : 0.5; if (w.to === 2) sfx('warpExit'); }
    } else if (w.phase === 'arrive') {
      if (w.to === 3) arriveMaw(w, dt, homeX, homeY);
      else arriveRocks(w, dt, homeX, homeY);
      if (w.t >= (WARP_ARRIVAL[w.to] || 1.2)) { endWarp(); return; }
    }

    // Étoiles filantes : leur couleur passe à celle du nouveau monde au moment du saut.
    nebula.y += 900 * w.speed * dt;
    for (const s of w.streaks) {
      s.y += (200 + 2600 * w.speed) * s.k * dt;
      if (s.y > H + 80) { s.y -= H + 160; s.x = rand(0, W); }
    }
    // Réacteur
    const flame = 0.8 + w.speed * 2;
    for (let i = 0; i < flame; i++) {
      particles.push({ x: player.x + rand(-3, 3), y: player.y + exhaustY(), vx: rand(-12, 12), vy: rand(90, 160) + w.speed * 300, life: 0.25, max: 0.3, color: Math.random() < 0.5 ? '#ff9d3a' : '#ffd166', size: rand(1.5, 2.8) });
    }
  }

  // Monde 2 : on sort du saut au milieu des éclats de la planète, qui filent de part et d'autre.
  function arriveRocks(w, dt, homeX, homeY) {
    const u = Math.min(1, w.t / 1.2);
    w.speed = 0.5 * (1 - u) ** 2;
    player.x = homeX;
    player.y = homeY - 0;
    if (w.rocks.length < 7 && w.t > w.rocks.length * 0.14) {
      const i = w.rocks.length, side = i % 2 ? 1 : -1;
      const x = homeX + side * rand(60, W / 2 - 10);
      w.rocks.push({ x, y: -40, vy: rand(700, 1000) * (1 - i * 0.07), R: rand(5, 12), spin: rand(-3, 3), a: 0, img: makeRock(Math.round(rand(5, 12)), 7001 + i * 433, WARP_ROCK_PAL) });
      if (i % 2 === 0) sfx('whoosh');
    }
    for (const r of w.rocks) {
      r.y += r.vy * dt; r.vy *= 1 - dt * 0.6; r.a += r.spin * dt;
      if (Math.random() < 0.5) particles.push({ x: r.x + rand(-6, 6), y: r.y - r.R * 2, vx: rand(-10, 10), vy: -rand(20, 60), life: 0.4, max: 0.4, color: Math.random() < 0.4 ? NP.o : '#5c403c', size: rand(1.5, 2.5) });
    }
    w.rocks = w.rocks.filter((r) => r.y < H + 60);
  }

  // Monde 3 : la gueule du Léviathan. Les mâchoires se referment autour du vaisseau,
  // tout devient noir (on est avalé), puis on se réveille à l'intérieur de la carcasse.
  function arriveMaw(w, dt, homeX, homeY) {
    const t = w.t;
    w.speed = Math.max(0, 0.35 - t * 0.5);
    player.x = homeX + Math.sin(t * 3) * 3;
    player.y = homeY;
    const CLOSE = 1.1, GULP = 1.55, DARK = 1.95;
    if (w.swapped3) w.jaw = 0;
    else if (t < CLOSE) w.jaw = easeInOut(t / CLOSE) * 0.86;
    else if (t < GULP) w.jaw = 0.86 + (t - CLOSE) / (GULP - CLOSE) * 0.14;
    else w.jaw = 1;
    if (!w.snap && t >= CLOSE - 0.05) { w.snap = true; shake = 14; sfx('jawSnap'); vibrate([40, 30, 160]); }
    if (t >= GULP) w.black = Math.min(1, (t - GULP) / (DARK - GULP));
    if (!w.swapped3 && t >= DARK) { w.swapped3 = true; setWorld(3); setTrack('main', 3); nebula.fade = 0; w.jaw = 0; sfx('gulp'); }
    if (t >= DARK + 0.35) w.black = Math.max(0, 1 - (t - DARK - 0.35) / 0.8);
  }

  // Monde 4 : la Reine morte, le Léviathan agonise. Son cœur s'emballe et, sous le vaisseau, la chair
  // se déchire : une plaie s'ouvre le long de sa route, par à-coups au rythme des battements (les fibres
  // tendues entre les lèvres cèdent une à une), et l'on voit l'espace au fond. Le vaisseau y plonge :
  // la chair grossit et passe de part et d'autre, puis on ressort face à la géante gazeuse.
  const LEV_QUAKE = 2.8, LEV_OPEN = 0.5, LEV_DIVE = 1.6, LEV_REVEAL = 2.5, LEV_N = 22;
  function startQuake4(w) {
    const C = { x: PW / 2, y: Math.round(player.y / 2) - 4 }, jit = [[], []], strands = [];
    for (let k = 0; k < 2; k++) for (let i = 0; i <= LEV_N; i++) jit[k].push(rand(-1, 1));
    for (let k = 0; k < 6; k++) strands.push({ u: 0.18 + k / 6 * 0.64 + rand(-0.04, 0.04), brk: rand(5, 20), sag: rand(1, 3) });
    // La chair est figée telle qu'à l'écran ; derrière elle, le vrai décor du monde 4, qu'on voit par la plaie
    const snap = mkCanvas(PW, PH); snap.getContext('2d').drawImage(layer.bg, 0, 0);
    setWorld(4); nebula.fade = 0;
    w.lev = { C, jit, strands, nextBeat: 0, pulse: 0, open: 0, z: 1, tt: 0, snap };
  }
  const woundLen = (L) => 8 + 62 * L.open, woundWid = (L) => 22 * L.open ** 1.3;
  // Contour de la plaie (px du calque), lèvres élargies de grow, agrandi de L.z autour du vaisseau :
  // lèvre gauche de haut en bas, puis lèvre droite de bas en haut.
  function woundPts(L, grow = 0) {
    const { C, jit } = L, Lh = woundLen(L) + grow, Wm = woundWid(L), pts = [];
    for (const side of [0, 1]) for (let k = 0; k <= LEV_N; k++) {
      const i = side ? LEV_N - k : k, u = i / LEV_N, sn = Math.sin(Math.PI * u);
      const hw = Math.max(0, Wm * sn ** 0.7 + grow * sn ** 0.3 + jit[side][i] * (0.6 + 1.2 * L.open) + Math.sin(L.tt * 6 + i * 1.7) * 0.4 * L.open);
      const x = C.x + (side ? hw : -hw), y = C.y - Lh + 2 * Lh * u;
      pts.push([C.x + (x - C.x) * L.z, C.y + (y - C.y) * L.z]);
    }
    return pts;
  }
  function updateQuake4(w, dt, homeX, homeY) {
    const L = w.lev, q = Math.min(1, w.t / LEV_QUAKE);
    L.tt += dt;
    player.x = homeX + rand(-1, 1) * q * 1.5; player.y = homeY;
    L.pulse = Math.max(0, L.pulse - dt * 4);
    if (w.t >= L.nextBeat) { // le cœur s'emballe : battements de plus en plus rapprochés
      L.pulse = 1; shake = Math.max(shake, 2 + q * 6); sfx('thump'); vibrate(Math.round(25 + q * 45));
      L.nextBeat = w.t + 0.85 - 0.6 * q;
    }
    const target = clamp((w.t - LEV_OPEN) / (LEV_QUAKE - LEV_OPEN), 0, 1);
    L.open = easeInOut(target) * (1 + 0.08 * L.pulse); // la plaie bâille à chaque battement
    if (target > 0 && !L.tore) { L.tore = true; sfx('tear'); }
    for (const st of L.strands) if (st.gone == null && 2 * woundWid(L) * Math.sin(Math.PI * st.u) ** 0.7 > st.brk) {
      st.gone = w.t; sfx('tear'); vibrate(20);
      const y = (L.C.y - woundLen(L) + 2 * woundLen(L) * st.u) * 2;
      for (let n = 0; n < 6; n++) particles.push({ x: L.C.x * 2 + rand(-6, 6), y: y + rand(-3, 3), vx: rand(-40, 40), vy: rand(-30, 30), life: 0.5, max: 0.5, color: Math.random() < 0.5 ? '#6a0c14' : '#a0202c', size: rand(1.2, 2.2) });
    }
    if (w.t >= LEV_QUAKE) dive4(w);
  }
  function dive4(w) { // le vaisseau plonge dans la plaie
    setTrack('main', 4);
    w.phase = 'reveal'; w.t = 0;
    sfx('gulp'); sfx('whoosh'); vibrate([40, 30, 140]);
  }
  function updateReveal4(w, dt, homeX, homeY) {
    const L = w.lev, u = Math.min(1, w.t / LEV_DIVE);
    L.tt += dt;
    L.z = Math.exp(u * u * 2.8); // on plonge : la plaie grandit jusqu'à couvrir l'écran
    player.x = homeX; player.y = homeY;
    if (w.t > LEV_DIVE && !L.out) { L.out = true; sfx('warpExit'); }
  }
  function drawWound4(L) { // lèvres de la plaie, en anneaux autour du creux (le décor du monde 4 se voit au fond)
    const hole = woundPts(L), path = (pts) => pts.forEach(([x, y], i) => (i ? fx.lineTo(x, y) : fx.moveTo(x, y)));
    for (const [grow, col] of [[4, '#3a0710'], [2, '#8a1a26']]) { // chair meurtrie, puis lèvre
      fx.fillStyle = col; fx.beginPath(); path(woundPts(L, grow)); fx.closePath(); path(hole); fx.closePath(); fx.fill('evenodd');
    }
    if (L.z < 1.5) pxPoly(hole, '#e04a5a'); // bord humide
    else { fx.strokeStyle = '#c83a4a'; fx.lineWidth = L.z * 0.8; fx.beginPath(); path(hole); fx.closePath(); fx.stroke(); }
    return hole;
  }
  // Dessiné dans le calque du fond (comme la chair du monde 3, sans halo) : on y bascule le temps du dessin.
  function drawLev4(w) {
    const L = w.lev, keep = fx;
    if (!L.snap || L.z > 40) return;
    fx = bx;
    try {
      // la chair, agrandie autour du vaisseau quand il plonge, percée par la plaie
      const hole = woundPts(L);
      fx.save();
      fx.beginPath(); fx.rect(0, 0, PW, PH);
      hole.forEach(([x, y], i) => (i ? fx.lineTo(x, y) : fx.moveTo(x, y))); fx.closePath();
      fx.clip('evenodd');
      fx.imageSmoothingEnabled = false;
      fx.translate(L.C.x, L.C.y); fx.scale(L.z, L.z); fx.translate(-L.C.x, -L.C.y);
      fx.drawImage(L.snap, 0, 0);
      fx.restore();
      if (w.phase === 'quake') { // chaque battement rougit la chair
        const q = Math.min(1, w.t / LEV_QUAKE);
        fx.save(); fx.beginPath(); fx.rect(0, 0, PW, PH); hole.forEach(([x, y], i) => (i ? fx.lineTo(x, y) : fx.moveTo(x, y))); fx.closePath(); fx.clip('evenodd');
        fx.globalCompositeOperation = 'lighter';
        fx.globalAlpha = L.pulse * (0.1 + 0.12 * q); fx.fillStyle = '#5a0610'; fx.fillRect(0, 0, PW, PH);
        fx.restore();
      }
      if (L.open < 0.01) return;
      drawWound4(L);
      if (w.phase !== 'quake') return;
      for (const st of L.strands) { // fibres tendues d'une lèvre à l'autre, qui cèdent en se rétractant
        const i = Math.round(st.u * LEV_N), a = hole[i], b = hole[LEV_N + 1 + LEV_N - i];
        if (st.gone == null) {
          const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2 + st.sag;
          pxLine(a[0], a[1], mx, my, '#b0303e'); pxLine(mx, my, b[0], b[1], '#b0303e');
        } else {
          const k = 1 - (w.t - st.gone) / 0.25;
          if (k <= 0) continue;
          const h = (b[0] - a[0]) / 2 * k * 0.6;
          pxLine(a[0], a[1], a[0] + h, a[1] + st.sag * k, '#b0303e'); pxLine(b[0], b[1], b[0] - h, b[1] + st.sag * k, '#b0303e');
        }
      }
    } finally { fx = keep; }
  }

  // Monde 5 : la géante avalée (vague 40, après la Torchère). Ni saut ni changement de décor : celui du monde 4 continue
  // et bascule. La marée du trou noir s'empare de la géante : elle s'étire, glisse vers lui et s'y vide en spirale ;
  // l'anneau se défait autour de lui. Le courant gagne le vaisseau : il se retourne, réacteurs à fond, et tient presque.
  // Ses sursauts lui font regagner un peu de terrain, de moins en moins ; ses réacteurs toussent et le courant l'emporte,
  // lentement d'abord, de plus en plus vite, sans jamais filer. Le trou noir grossit de ce qu'il avale et gagne le haut
  // de l'écran (sa place au monde 5). La géante engloutie, le courant tombe ; le temps hésite (tout ralentit), le titre
  // du monde 5 tombe, le vaisseau se remet face au trou noir. Validé sur maquette (2026-12-17) ; v4.0.12 : départ lent
  // puis accéléré, lutte à quasi égalité, décor du monde 4 sans fondu (demande d'Edouard).
  // Rendu : celui du monde 4 (buildRing4 puis drawRing4), refait à chaque image avec la géante, l'anneau et le trou noir
  // qui changent ; la première image redonne le décor du monde 4 au pixel près. Coût d'une image : celui de drawRing4.
  // Deux horloges : t, le temps vrai ; tau, celui de l'histoire, qui ralentit quand le temps hésite.
  const SW5 = {
    TUG: 0.25, TURN: 1.25, IGNITE: 1.95, // la marée tire ; le vaisseau se retourne (0,7 s) et met les réacteurs à fond
    SURGE: [4.0, 5.45, 6.75, 7.8], GAIN: [16, 10, 5, -4], // sursauts de poussée, et ce qu'ils font regagner (px/s au plus fort) : de moins en moins
    SPUTTER: 8.5, GULP: 9.7, // les réacteurs toussent ; la géante est engloutie
    HES: 9.85, HES_END: 11.5, TITLE: 10.0, // le temps hésite, le titre tombe (temps vrai)
    BACK: 11.3, END: 13.5, // le vaisseau se remet face au trou noir, là où le courant l'a laissé ; fin de la bêta (temps vrai)
    P0: 9, PM: 45, PK: 1.8, T0: 12, // courant (px/s : premier tiraillement, croissance, exposant) ; poussée des réacteurs
    HR: 17, E: 31, // horizon et rayon d'Einstein à la fin (basse résolution ; vague 40 : 10 et 23)
  };
  const sw5Smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
  const sw5Hump = (u) => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 2);
  const sw5Eaten = (tau) => clamp((tau - 0.3) / (SW5.GULP - 0.3), 0, 1) ** 1.75; // part de la géante déjà avalée
  // Le courant (px/s) : il tire doucement, puis de plus en plus fort ; il tombe quand la géante est avalée.
  const sw5Pull = (tau) => (SW5.P0 * sw5Smooth((tau - SW5.TUG) / 1.5) + SW5.PM * clamp((tau - 2.1) / (SW5.GULP - 2.1), 0, 1) ** SW5.PK) * (1 - sw5Smooth((tau - SW5.GULP) / 0.9));
  function sw5Thrust(tau) { // les réacteurs : à fond, plus les sursauts, moins la quinte de toux
    if (tau < SW5.IGNITE) return 0;
    let T = SW5.T0 * sw5Smooth((tau - SW5.IGNITE) / 0.35);
    SW5.SURGE.forEach((s, i) => { T += Math.max(0, sw5Pull(s) - SW5.T0 + SW5.GAIN[i]) * sw5Hump((tau - s) / 0.85); });
    return (T - 11 * sw5Hump((tau - SW5.SPUTTER) / 0.45)) * (1 - sw5Smooth((tau - SW5.GULP - 0.1) / 0.6)); // le courant tombé, il relâche
  }
  const sw5Hes = (t) => { const u = clamp((t - SW5.HES) / (SW5.HES_END - SW5.HES), 0, 1); return 1 - 0.85 * Math.sin(Math.PI * u) ** 0.7; }; // le temps hésite
  const SW5_GAS = ['#5a9a4c', '#3e7034', '#2a4e22'].map(rgba32), SW5_ICE = ['#c4d4ec', '#7a8cac', '#3c4860'].map(rgba32), SW5_OLIVE = rgba32('#8a8a2a');
  const SW5_HEAT = [...HEAT4, '#fff0c0'], SW5_HEAT32 = SW5_HEAT.map(rgba32); // la chaleur du monde 4, plus le blanc de la fin
  const SW5_FLOW = ['#7a8cac', '#3e7034', '#b8401a'];
  const sw5Glow = (h, a) => ((Math.round(a * 255) << 24) | (rgba32(h) & 0xffffff)) >>> 0; // couleur du halo, avec son intensité
  const sw5Mix = (a, b, t) => { const x = hexRgb(a), y = hexRgb(b), c = x.map((v, i) => Math.round(v + (y[i] - v) * t)); return ((255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0; };
  // Ce qui bouge pendant le passage, à son départ (startSwallow5)
  const SW5_START = { t: 0, tau: 0, ts: 1, v: 0, L: 0, flip: 1, stars: 1, starsB: 1, thrust: 0, pull: 0, strain: 0, cur: 0, emF: 0, eng: 0, flame: 0, lag: 0.012 };
  // Un grain de matière arrachée. Tous les grains ont la même forme d'objet, et le passage se rode à blanc avant de
  // partir (warmSwallow5) : le moteur JS n'a rien à recompiler en route, d'où pas de hoquet sur les téléphones lents.
  const sw5Grain = (kind, sp, u, w, j, d0, a0) => ({ kind, sp, u, w, j, d0, a0 });
  const SW5_WARM = [0.6, 2.6, 5.2, 8.1, 9.5, 10.3, 12]; // moments de l'histoire où le rendu se rode (tous ses chemins)

  // Le lourd (zones de l'anneau hors de l'écran, calques, tampons) se prépare dès la fin du combat, pendant que le vaisseau
  // se place et ramasse les cristaux ; le rendu du passage s'y rode à blanc, quelques lignes par image : pas de hoquet au départ.
  function prepSwallow5() {
    const key = ring4.variant + 10 + 'x' + PH;
    if (ring4.key !== key || !ring4.ridx) { buildRing4(ring4.variant, 10); ring4.key = key; }
    const R = ring4, T = R.tex, [bxw, byw] = bh4Pos(R.variant);
    const B1 = [PW / 2, H * 0.05]; // sa place au monde 5, en haut au centre
    const dX = bxw - B1[0], dY = byw - B1[1], ox = Math.min(0, Math.floor(dX)) - 1, oy = Math.min(0, Math.floor(dY)) - 1;
    const WW = PW + Math.ceil(Math.abs(dX)) + 3, WH = PH + Math.ceil(Math.abs(dY)) + 3;
    // L'anneau, calculé une fois sur une zone plus grande que l'écran (le cadre glisse avec le trou noir) :
    // l'écran du monde 4 est repris tel quel, le reste se calcule petit à petit (sw.mapY).
    const ridx = new Int32Array(WW * WH).fill(-1), vv = new Uint16Array(WW * WH), band = new Uint8Array(WW * WH);
    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) { const i = y * PW + x, j = (y - oy) * WW + x - ox; ridx[j] = R.ridx[i]; vv[j] = R.vv[i]; band[j] = R.band[i]; }
    const c = mkCanvas(PW, PH), cg = c.getContext('2d'), img = cg.createImageData(PW, PH);
    const gc = mkCanvas(PW, PH), gg = gc.getContext('2d'), gimg = gg.createImageData(PW, PH);
    const n = PW * PH, gx0 = PW + RING4.dx, gy0 = PH * RING4.cy, dh = Math.hypot(bxw - gx0, byw - gy0);
    sw5Palette();
    const sw = {
      beats: 0, warm: 0, wRows: 6, dirty: true, wy: 0, tex: T.tex, pal: R.pal, bandK: Float64Array.from(T.bands, (b) => b.k),
      ridx, vv, band, WW, WH, ox, oy, mapY: 0, bw: [bxw, byw], D: [dX, dY], pan: [0, 0],
      G0: [gx0, gy0], U: [(bxw - gx0) / dh, (byw - gy0) / dh], c, cg, img, out: new Uint32Array(img.data.buffer), gc, gg, gimg, g32: new Uint32Array(gimg.data.buffer),
      fr: new Uint8Array(n), pm: new Uint8Array(n), dn: new Uint8Array(n), off: new Int32Array(T.bands.length),
      hA: new Float32Array(n), hR: new Float32Array(n), hG: new Float32Array(n), hB: new Float32Array(n), hot: new Int32Array(n),
      dense: Uint8Array.from(T.bands, (b) => (b.d >= 0.45 ? 1 : 0)), clk: nebula.y / 10, grains: [], flow: [], starts: [[], []], n0: [0, 0],
      hr: BH4.r[10], E: BH4.E[10], x0: player.x, y0: player.y,
    };
    for (const k in SW5_START) sw[k] = SW5_START[k] + 0.5; // à virgule dès la création : l'objet ne change plus de forme ensuite
    sw5Scene(sw);
    return sw;
  }
  function warmSwallow5(w) { // pendant que le vaisseau se place : l'anneau hors de l'écran, et le rendu qui se rode
    const sw = w.prep;
    if (!sw) return;
    if (sw.mapY < sw.WH) sw5Map(sw, Math.max(4, Math.ceil(sw.WH / 40)));
    if (sw.warm++ === 0) return; // la première image a déjà tout préparé
    // à blanc, à différents moments de l'histoire (anneau rongé, géante étirée, disque chaud, géante avalée), avec
    // quelques grains, sur des lignes qui passent par la géante, par le trou noir, ou au hasard
    sw.tau = SW5_WARM[sw.warm % SW5_WARM.length]; sw.clk = nebula.y / 10;
    sw5Scene(sw);
    sw5Grains(sw, 1 / 60, 16);
    const k = sw.warm % 3, rows = sw.wRows;
    sw.wy = clamp(Math.round((k === 0 ? sw.giant.y - sw.pan[1] : k === 1 ? sw.hy : rand(0, PH)) - rows / 2), 0, PH - rows);
    const t0 = performance.now();
    renderSwallow5(sw, rows);
    const ms = performance.now() - t0; // moins de lignes sur un téléphone lent (le vaisseau doit rester fluide), plus sinon
    sw.wRows = clamp(Math.round(rows * (ms > 5 ? 0.6 : ms < 2 ? 1.5 : 1)), 4, 24);
  }
  function startSwallow5(w) {
    const sw = w.prep || prepSwallow5(), R = ring4, [bxw, byw] = sw.bw;
    w.prep = null;
    Object.assign(sw, SW5_START, { beats: 0, clk: nebula.y / 10, x0: player.x, y0: player.y, dirty: true, grains: [], flow: [] });
    // La matière déjà arrachée (vagues 35 à 40) reprend là où drawStreams4 l'a laissée.
    const phi = nebula.y / 10;
    for (const [kind, starts, seed, N] of [[0, R.pStarts, 1, STREAM4.planet.n[10]], [1, R.rStarts, 2, STREAM4.ring.n[10]]]) {
      if (!starts.length) continue;
      for (let k = 0; k < N; k++) {
        const s0 = starts[Math.floor(hash2(k, seed * 17) * starts.length)], sp = 0.04 + hash2(k, seed * 29) * 0.03;
        sw.grains.push(sw5Grain(kind, sp, (hash2(k, seed * 5) + phi * sp + 2) % 1, 2.2, (hash2(k, seed * 3) - 0.5) * 2.5, Math.hypot(s0[0] - bxw, s0[1] - byw), Math.atan2(s0[1] - byw, s0[0] - bxw)));
      }
    }
    sw.n0 = [STREAM4.planet.n[10], STREAM4.ring.n[10]];
    sw.starts = [R.pStarts.slice(), R.rStarts.slice()];
    R.key = 'passage'; // le décor du monde 4 sera recalculé à neuf la prochaine fois (le passage change ring4)
    w.sw = sw;
    sw5Scene(sw);
    sw5Lens(sw);
  }

  // L'anneau hors de l'écran du monde 4, quelques lignes par image (même calcul que buildRing4).
  function sw5Map(sw, rows) {
    const T = ring4.tex, L = RING4.L, [cx, py] = sw.G0;
    for (let k = 0; k < rows && sw.mapY < sw.WH; k++, sw.mapY++) {
      const Y = sw.mapY + sw.oy;
      for (let j = 0; j < sw.WW; j++) {
        const X = j + sw.ox;
        if (X >= 0 && X < PW && Y >= 0 && Y < PH) continue; // déjà repris du monde 4
        const qx = X + 0.5 - cx, qy = Y + 0.5 - py, r = Math.sqrt(qx * qx + qy * qy);
        if (r < T.r0 || r >= T.r1 + 1) continue;
        const ri = Math.min(T.r1, Math.floor(r)), i = sw.mapY * sw.WW + j;
        let v = Math.round(r * Math.atan2(-qy, -qx)) % L; if (v < 0) v += L;
        sw.ridx[i] = (ri - T.r0) * L; sw.vv[i] = v; sw.band[i] = T.bandOf[ri - T.r0];
      }
    }
  }

  // Ce que l'histoire dit à l'instant tau : géante, anneau, trou noir, cadre.
  function sw5Scene(sw) {
    const tau = sw.tau, g = sw5Eaten(tau), gk = g ** 0.85, [bxw, byw] = sw.bw;
    const m = sw5Smooth((tau - 2.4) / 8.2), p = m * m * (3 - 2 * m); // le cadre suit le trou noir : lent, puis plus vite, puis il se pose
    sw.pan = [Math.round(sw.D[0] * p), Math.round(sw.D[1] * p)];
    sw.g = g; sw.hr = BH4.r[10] + (SW5.HR - BH4.r[10]) * gk; sw.E = BH4.E[10] + (SW5.E - BH4.E[10]) * gk;
    sw.hx = bxw - sw.pan[0]; sw.hy = byw - sw.pan[1]; // le trou noir à l'écran
    // La géante : elle rétrécit (elle se vide), s'étire et glisse vers le trou noir sans jamais couvrir l'horizon.
    // Sa goutte s'allonge vers lui (ext) et s'amincit sur les flancs (sq) : elle finit en fuseau.
    const Rp = RING4.Rp * (1 - g) ** 0.75, tid = TIDE4[10] + 3 * g ** 0.8, ext = 0.3 * g ** 1.2, sq = 0.3 * g;
    const D = Rp * (1 + tid * (0.02 + TIDE4.tip + ext)) + sw.hr + 7.6 * (1 - g);
    sw.giant = { Rp, tid, ext, sq, x: bxw - sw.U[0] * D, y: byw - sw.U[1] * D, c0: 0.9 - 0.3 * g };
    // L'anneau se défait autour du trou noir, de plus en plus loin ; à la fin, ce qu'il en reste s'efface.
    sw.Rf = 300 * clamp((tau - 1) / (SW5.GULP - 0.7), 0, 1) ** 1.9;
    sw.dg = sw5Smooth((tau - SW5.GULP + 0.6) / 1.3);
    sw.heat = sw5Smooth((tau - 1) / (SW5.GULP - 1)) * 0.22 + 0.3 * sw5Hump((tau - SW5.GULP + 0.15) / 0.9); // le disque chauffe ; éclat quand la géante y tombe
  }
  const sw5Lens = (sw) => Object.assign(ring4, { hx: sw.hx, hy: sw.hy, hr: sw.hr, E: sw.E }); // les étoiles qui défilent se courbent autour de lui

  function updateSwallow5(w, dt) {
    const sw = w.sw;
    sw.t += dt;
    const t = sw.t, ts = t < SW5.HES ? 1 : sw5Hes(t), dd = dt * ts;
    sw.ts = ts; sw.tau += dd; sw.clk += dd * (1 + 2.5 * (sw.g || 0));
    const tau = sw.tau;
    if (sw.mapY < sw.WH) sw5Map(sw, Math.max(4, Math.ceil(sw.WH / 40)));
    sw5Scene(sw);
    sw5Lens(sw);
    // sons, vibrations et secousses aux étapes
    const at = (k, s, tt = tau) => { if (tt >= s && sw.beats < k) { sw.beats = k; return true; } return false; };
    if (at(1, SW5.TUG)) { sfx('thump'); vibrate(30); }
    if (at(2, SW5.TURN + 0.1)) sfx('whoosh');
    if (at(3, SW5.IGNITE)) { sfx('warpCharge'); vibrate(60); }
    for (let i = 0; i < SW5.SURGE.length; i++) if (at(4 + i, SW5.SURGE[i] + 0.1)) { sfx('surge'); vibrate(35 + 10 * i); }
    if (at(8, SW5.SPUTTER)) { sfx('sputter'); vibrate([20, 40, 20, 40, 30]); }
    if (at(9, SW5.GULP - 0.25)) { sfx('gulp'); sfx('thump'); vibrate([40, 30, 140]); }
    if (at(10, SW5.HES + 0.3, t)) sfx('warpExit');
    if (at(11, SW5.BACK, t)) sfx('whoosh');
    // la lutte : le courant contre les réacteurs ; v > 0, le vaisseau perd du terrain
    const pull = sw5Pull(tau), thrust = t < SW5.BACK ? sw5Thrust(tau) : 0;
    sw.pull = pull; sw.thrust = thrust;
    sw.strain = tau < SW5.IGNITE ? 0 : clamp((pull - 4) / 40, 0, 1);
    if (t < SW5.BACK) sw.v += (pull - thrust - sw.v) * Math.min(1, dd * 5);
    else sw.v *= Math.max(0, 1 - dt * 2.5); // face au trou noir, il amortit ce qui reste de son élan
    sw.L += sw.v * dd;
    if (tau > SW5.IGNITE && tau < SW5.GULP + 0.4) { // le grondement des réacteurs, plus rauque à mesure qu'ils peinent
      sw.eng -= dd;
      if (sw.eng <= 0 && thrust > 3) { sw.eng = 0.2; sfx('engine', clamp(thrust / SW5.T0, 0.3, 2.2) * (0.6 + 0.6 * sw.strain)); }
    }
    if (tau > SW5.TUG && tau < SW5.GULP + 0.2) shake = Math.max(shake, 0.4 + 2.2 * sw.strain + 3 * sw5Hump((tau - SW5.GULP + 0.5) / 1));
    // les étoiles : elles défilent (on avance), s'arrêtent presque quand le vaisseau tient, repartent quand il perd
    const cruise = 1 - sw5Smooth((tau - SW5.IGNITE) / 1.3);
    if (t < SW5.BACK) sw.stars = sw.starsB = (cruise + sw.v / 26) * ts;
    else sw.stars = sw.starsB + (1 - sw.starsB) * sw5Smooth((t - SW5.BACK) / 1.5); // face au trou noir, il reprend sa route
    // le vaisseau : il se retourne pour fuir et perd du terrain vers le trou noir ; le courant tombé, il se remet face à lui,
    // là où il a été emporté (il ne regagne pas sa place : le trou noir a gagné)
    const bhx = sw.hx * 2, bhy = sw.hy * 2;
    let dx = (bhx - sw.x0) * 0.5, dy = bhy - sw.y0; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
    sw.flip = t < SW5.BACK ? Math.cos(Math.PI * clamp((tau - SW5.TURN) / 0.7, 0, 1)) : -Math.cos(Math.PI * clamp((t - SW5.BACK) / 0.6, 0, 1));
    const a = t >= SW5.BACK ? 0 : tau < SW5.IGNITE ? 0.25 * sw5Smooth((tau - SW5.TUG) / 1) : 0.35 + 0.9 * sw.strain; // il vibre sous l'effort
    const q = Math.floor(sw.clk * 30);
    player.x = sw.x0 + dx * sw.L + (Math.sin(tau * 41) + 0.7 * Math.sin(tau * 23.3)) * a * 0.6 + (hash2(q, 3) - 0.5) * a * 0.5;
    player.y = sw.y0 + dy * sw.L + Math.sin(tau * 37 + 1) * a * 0.5;
    // flamme des réacteurs, vers le trou noir : plus longue aux sursauts, hachée quand ils toussent
    const fq = Math.floor(sw.clk * 24), sput = sw5Hump((tau - SW5.SPUTTER) / 0.45);
    sw.flame = sw.flip < 0 && t < SW5.BACK && thrust > 0.5 ? (sput > 0.15 && hash2(fq, 9) < 0.55 * sput + 0.2 ? 1 + 3 * hash2(fq, 4) : 8 + 7 * thrust / SW5.T0 + 3 * hash2(fq, 5)) : 0;
    if (sw.flame > 4) {
      const hot = thrust > SW5.T0 * 1.6, cur = 1 + pull / 20;
      for (const s of player.model === 'intercepteur' ? [-4, 4] : [0]) if (Math.random() < 0.9 * ts)
        particles.push({ x: player.x + s + rand(-1, 1), y: player.y - exhaustY(), vx: rand(-10, 10), vy: -rand(150, 240) * cur * ts, life: 0.22, max: 0.25, color: hot && Math.random() < 0.4 ? '#fff6d8' : Math.random() < 0.5 ? '#ff9d3a' : '#ffd166', size: rand(1.5, 2.6) });
    } else if (sw.flame > 0 && Math.random() < 0.3) particles.push({ x: player.x + rand(-3, 3), y: player.y - exhaustY(), vx: rand(-15, 15), vy: -rand(60, 120), life: 0.35, max: 0.4, color: Math.random() < 0.5 ? '#6a5a5a' : '#a04018', size: rand(1.5, 3) }); // fumée de la toux
    // le courant au premier plan : des débris qui filent vers le trou noir, rares et lents au début
    const cur = clamp(pull / 50, 0, 1.2);
    sw.cur = Math.min(1, cur);
    sw.emF += dd * 75 * cur;
    while (sw.emF >= 1) {
      sw.emF--;
      const side = Math.random(), x = side < 0.6 ? rand(0, W) : side < 0.8 ? -6 : W + 6, y = side < 0.6 ? H + 8 : rand(H * 0.35, H);
      sw.flow.push({ x, y, v: rand(0.7, 1.3), c: SW5_FLOW[Math.random() < 0.55 ? 0 : Math.random() < 0.6 ? 1 : 2], l: rand(5, 14) });
    }
    const fv = 120 + 560 * cur;
    for (const f of sw.flow) { const dx = bhx - f.x, dy = bhy - f.y, d = Math.hypot(dx, dy) || 1; f.x += dx / d * f.v * fv * dd; f.y += dy / d * f.v * fv * dd; f.d = d; f.s = f.v * fv; }
    sw.flow = sw.flow.filter((f) => f.d > sw.hr * 2 + 8);
    sw5Grains(sw, dd);
    sw.dirty = true;
  }

  // La matière arrachée : chaque grain garde le chemin de drawStreams4 (il part de sa source, s'enroule de 2,2 radians
  // en tombant et chauffe en approchant), mais il avance de plus en plus vite et repart de la source du moment.
  function sw5Grains(sw, dd, cap = Infinity) { // cap : nombre de grains au plus, par source (rodage)
    const g = sw.g, tau = sw.tau, mult = 1 + 7 * clamp((tau - 0.3) / 9, 0, 1) ** 1.6; // de plus en plus vite, et ça ne retombe pas
    const alive = [g < 0.995 && sw.giant.Rp > 1.5, sw.dg < 0.9]; // les sources tarissent : la géante avalée, l'anneau défait
    const want = [sw.n0[0] + Math.round(440 * sw5Smooth((tau - 0.6) / 7.5)), sw.n0[1] + Math.round(240 * sw5Smooth((tau - 1.5) / 7))].map((n) => Math.min(n, cap));
    const count = [0, 0], from = (kind, sp, u) => { // un grain qui part de la source du moment
      const S = sw.starts[kind];
      if (!S.length) return null;
      const s0 = S[Math.floor(Math.random() * S.length)];
      // départ un peu étalé autour du point trouvé, enroulement et écart propres au grain : un courant, pas un fil
      const d0 = Math.hypot(s0[0] - sw.hx, s0[1] - sw.hy) * (1 + (Math.random() - 0.5) * 0.12), a0 = Math.atan2(s0[1] - sw.hy, s0[0] - sw.hx) + (Math.random() - 0.5) * 0.12;
      return sw5Grain(kind, sp, u, 2.2 * (0.65 + 0.7 * Math.random()), (Math.random() - 0.5) * 2.5 * (1 + d0 / 40), d0, a0);
    };
    let n = 0;
    for (let gr of sw.grains) {
      gr.u += gr.sp * mult * dd;
      if (gr.u >= 1) { gr = alive[gr.kind] ? from(gr.kind, gr.sp, gr.u - 1) : null; if (!gr) continue; } // il repart de la source
      count[gr.kind]++;
      sw.grains[n++] = gr;
    }
    sw.grains.length = n;
    for (const kind of [0, 1]) {
      if (!alive[kind]) continue;
      for (let k = count[kind]; k < want[kind]; k++) {
        const gr = from(kind, 0.04 + Math.random() * 0.03, Math.random() * 0.04);
        if (gr) sw.grains.push(gr);
      }
    }
    sw.lag = 0.012 * (1 + (mult - 1) * 0.35); // traînées plus longues quand ça file
  }

  // Le décor du passage (dans bx), à la place de drawRing4 : même calcul, refait à chaque image.
  function drawSwallow5Back(sw) {
    if (sw.dirty) { renderSwallow5(sw); sw.dirty = false; }
    bx.globalAlpha = 1;
    bx.drawImage(sw.c, 0, 0);
  }
  function renderSwallow5(sw, warm) { // warm : à blanc, sur ce nombre de lignes seulement, rien n'est affiché
    const L = RING4.L, out = sw.out, fr = sw.fr, pm = sw.pm, dn = sw.dn, g32 = sw.g32, pal = sw.pal, tex = sw.tex, bandK = sw.bandK;
    const [px, py] = sw.pan, [hxw, hyw] = sw.bw, hr = sw.hr, E = sw.E, E2 = E * E, hr2 = hr * hr, pr1 = (hr + 1.3) ** 2, pr0 = (hr + 0.6) ** 2;
    const gx = hxw + 8, gy = hyw - 4, nr = E * 1.5 + 8, Rf = sw.Rf, dg = sw.dg, eroding = Rf > 0 || dg > 0, Wf = 40;
    const GI = sw.giant, Rp = GI.Rp, tid = GI.tid, tip = TIDE4.tip, ext = GI.ext, sq = GI.sq, [ux, uy] = sw.U, Rmax = Rp * (1 + tid * (0.02 + tip + ext)), Rm2 = Rmax * Rmax, c0 = GI.c0;
    const ridx = sw.ridx, vvA = sw.vv, bandA = sw.band, off = sw.off, denseA = sw.dense, WW = sw.WW, GX = GI.x, GY = GI.y;
    const P5 = sw5Palette(), sk = P5.sky, gal = P5.gal, giantPal = P5.giant, rimC = P5.rim, h5 = P5.h5, t11 = P5.t11, d23 = P5.d23, noise = P5.noise;
    const ph = sw.g; // le liseré de photons prend la couleur du disque qui chauffe
    const phA = sw5Mix('#3a4460', '#ffb070', clamp(ph * 1.4, 0, 1)), phB = sw5Mix('#242b3e', '#7a3a1a', clamp(ph * 1.4, 0, 1));
    for (let b = 0; b < bandK.length; b++) off[b] = Math.floor(nebula.y * 1.6 * bandK[b]);
    g32.fill(0);
    const ya = warm ? sw.wy : 0, yb = warm ? Math.min(PH, ya + warm) : PH;
    if (warm) sw.wy = yb % PH;
    for (let y = ya; y < yb; y++) {
      const Y = y + py, wy = Y + 0.5, brow = BAYER[Y & 3], ey = wy - hyw, ey2 = ey * ey, gqy = wy - GY, mrow = (Y - sw.oy) * WW - sw.ox + px;
      let gxa = 1, gxb = 0; // colonnes où la géante peut se trouver
      if (Rp > 0.5 && gqy * gqy < Rm2) { const hw = Math.sqrt(Rm2 - gqy * gqy); gxa = Math.floor(GX - hw - px) - 1; gxb = Math.ceil(GX + hw - px) + 1; }
      for (let x = 0; x < PW; x++) {
        const i = y * PW + x, X = x + px, wx = X + 0.5, bt = brow[X & 3] / 16, ex = wx - hxw, d2 = ex * ex + ey2;
        let c = 0, front = 0, giant = 0, dense = 0;
        if (x >= gxa && x <= gxb && d2 > pr1) { // la géante, de nuit : bandes sombres, croissant vert en contre-jour
          const qx = wx - GX, r2 = qx * qx + gqy * gqy;
          if (r2 < Rm2) {
            const r = Math.sqrt(r2), cc = (qx * ux + gqy * uy) / r, c6 = cc > 0 ? (cc * cc * cc) ** 2 : 0;
            const Rb = Rp * (1 + tid * (0.02 * cc * cc + tip * c6 + (cc > 0 ? ext * cc * cc * Math.sqrt(cc) : 0))) * (1 - sq * (1 - cc * cc)), fray = tid * Math.max(0, (cc - c0) / (1 - c0)) * 5;
            if (r < Rb && !(r > Rb - fray && bt > (Rb - r) / fray)) {
              const e = Rb - r, lx = Math.max(0, -qx / r), w = 3.4 * lx * lx + 0.5;
              giant = 1;
              if (e < w * 0.35 + fray * 0.3) { c = rimC[0]; g32[i] = rimC[4]; }
              else if (e < w * 0.7 + fray * 0.5) { c = rimC[1]; g32[i] = rimC[5]; }
              else if (e < w + fray * 0.6) c = rimC[2];
              else if (e < w + 2.5 && bt < 0.5) c = rimC[3];
              else {
                const rr = r * RING4.Rp / Rb, q = rr + 2.2 * Math.sin(rr * 0.17), k = Math.floor(q / 4.3) + 2;
                const tone = Math.max(0, Math.min(2, t11[k] - (e > 14 + bt * 10 ? 1 : 0) - (e > 30 + bt * 12 ? 1 : 0)));
                c = d23[k] && q % 4.3 < 0.9 ? giantPal[6] : giantPal[(h5[k] < 0.55 ? 0 : 3) + tone];
              }
            }
          }
        }
        const mi = mrow + x, ri = ridx[mi];
        if (ri >= 0) { // l'anneau, devant la géante (elle s'enfonce vers le trou noir) et devant le trou noir
          const b = bandA[mi], v = (vvA[mi] + off[b]) & (L - 1), lv = tex[ri + v];
          if (lv) {
            const nn = d2 < (nr * (0.75 + 0.5 * bt)) ** 2 ? ((X + Y) & 1 ? 2 : 1) : 0; // près du trou noir, on voit à travers la poussière fine
            if (!(nn && (lv === 1 || (lv === 2 && nn === 1)))) {
              let keep = true;
              if (eroding) { const dis = (Rf - Math.sqrt(d2)) / Wf + dg * 1.2; if (dis > 0 && noise[ri + v] < dis * 256) keep = false; }
              if (keep) { c = pal[12 + lv - 1]; front = 1; dense = denseA[b]; if (giant) g32[i] = 0; }
            }
          }
        }
        if (giant) front = 1;
        else if (!front) { // le trou noir, son liseré de photons, et le ciel qu'il dévie
          if (d2 < hr2) c = 0xff000000;
          else if (hr >= 1 && d2 < pr1 && (X + Y) % 3) c = d2 < pr0 ? phA : phB;
          else {
            const f = 1 - E2 / (d2 > 0.25 ? d2 : 0.25), sx = hxw + ex * f, sy = hyw + ey * f;
            const ci = Math.floor(sx / 4), cj = Math.floor(sy / 4), h = hash2(ci + 1000, cj + 1000);
            if (h < 0.33) {
              const ox = ci * 4 + hash2(ci + 99, cj) * 4 - sx, oy = cj * 4 + hash2(ci, cj + 77) * 4 - sy;
              if (ox * ox + oy * oy < 0.45) c = sk[h < 0.03 ? 2 : h < 0.12 ? 1 : 0];
            }
            if (!c) {
              const ax = sx - gx, ay = sy - gy, bs = BAYER[Math.floor(sy) & 3][Math.floor(sx) & 3];
              if (ax * ax + ay * ay > 500) c = bs === 15 ? gal[0] : 0; // loin d'elle : exp(-a) < 0,001
              else {
                const u1 = ax * 0.8 + ay * 0.6, u2 = -ax * 0.6 + ay * 0.8, a = u1 * u1 / 70 + u2 * u2 / 12, val = Math.exp(-a) + (bs / 16 - 0.5) * 0.3;
                c = val > 0.8 ? gal[3] : val > 0.5 ? gal[2] : val > 0.28 ? gal[1] : val > 0.12 ? gal[0] : 0;
              }
            }
          }
        }
        out[i] = c; fr[i] = front; pm[i] = giant; dn[i] = dense;
      }
    }
    sw5Starts(sw);
    // la matière qui tombe, puis le disque, derrière la géante et les grains de l'anneau
    // Comme drawRing4 : la géante et l'anneau repassent devant ce qui tombe, dans une boîte autour du trou noir
    // (elle s'étend à tout l'écran dans les deux premières secondes : la matière vient de plus loin).
    const hx = sw.hx, hy = sw.hy, fb = 52 + 400 * sw5Smooth(sw.tau / 2), b0x = Math.floor(hx - fb), b1x = Math.ceil(hx + fb), b0y = Math.floor(hy - fb), b1y = Math.ceil(hy + fb);
    // Halo de la matière chaude : comme les hot4 de drawRing4, chaque passage sur un pixel s'ajoute (opacité 0,3).
    const hA = sw.hA, hR = sw.hR, hG = sw.hG, hB = sw.hB, hot = sw.hot;
    let nh = 0;
    const put = (x, y, col, glow) => {
      if (x < 0 || y < 0 || x >= PW || y >= PH) return;
      const i = y * PW + x;
      if (fr[i] && x >= b0x && x < b1x && y >= b0y && y < b1y) return;
      out[i] = col;
      if (glow && !fr[i]) { // pas de halo pour la matière cachée derrière
        if (hA[i] === 0) hot[nh++] = i;
        hA[i] = hA[i] * 0.7 + 0.3; hR[i] = hR[i] * 0.7 + 0.3 * (glow & 255); hG[i] = hG[i] * 0.7 + 0.3 * ((glow >> 8) & 255); hB[i] = hB[i] * 0.7 + 0.3 * ((glow >> 16) & 255);
      }
    };
    const rEnd = Math.max(hr * 2.1, 2.5), huK = 0.55 + 0.09 * (5 + 3 * sw.g), lag = sw.lag;
    const kd = hr + 0.8, bLim = E2 > kd * kd ? ((E2 - kd * kd) / kd) ** 2 : -1; // au-delà, l'image secondaire reste sous l'horizon
    const lensDot5 = (x, y, col, glow) => { // un grain, et son image de l'autre côté du trou noir (comme lensDot)
      put(Math.floor(x), Math.floor(y), col, glow);
      const ex = x - hx, ey = y - hy, b2 = ex * ex + ey * ey;
      if (b2 >= bLim) return;
      const b = Math.sqrt(b2) || 0.01, dm = (Math.sqrt(b * b + 4 * E2) - b) / 2;
      if (dm < kd) return;
      const a0 = Math.atan2(ey, ex) + Math.PI, len = Math.min(4, 1 + Math.round(dm / b * 3));
      for (let j = 0; j < len; j++) { const a = a0 + (j - (len - 1) / 2) / dm; put(Math.floor(hx + Math.cos(a) * dm), Math.floor(hy + Math.sin(a) * dm), col, 0); }
    };
    for (const gr of sw.grains) {
      const S = gr.kind ? SW5_ICE : SW5_GAS, trail = gr.kind ? 4 : 2;
      for (let m = 0; m < trail; m++) {
        const u = (gr.u - m * lag + 2) % 1, rho = gr.d0 + (rEnd - gr.d0) * u ** 0.8, ang = gr.a0 + u * gr.w, jj = gr.j * (1 - u);
        const x = hx + Math.cos(ang) * (rho + jj), y = hy + Math.sin(ang) * (rho + jj) * (1 - 0.65 * u * u);
        if ((x - hx) ** 2 + (y - hy) ** 2 < hr2) continue;
        const hu = (u - 0.5) / 0.5 * huK - m * 0.12;
        let col = S[m >= 2 ? 2 : m === 1 || u > 0.4 ? 1 : 0], hi = -1;
        if (hu > 0.08) { if (hu < 0.22) col = SW5_OLIVE; else { hi = Math.max(0, Math.min(5, Math.round((0.45 + hu * 0.6) * 5))); col = SW5_HEAT32[hi]; } }
        lensDot5(x, y, col, hu > 0.45 ? col : 0);
      }
    }
    // le disque (drawDisk4) : il s'élargit, s'épaissit et chauffe de ce qu'il reçoit
    const g = sw.g, base = 0.52 + sw.heat, rIn = hr * 1.55, rOut = hr * (2.7 + 0.75 * g), flat = 0.16 + 0.07 * g, t = sw.clk;
    const heat = (x, y, h) => { const k = Math.max(0, Math.min(6, Math.round(h * 5))); put(x, y, SW5_HEAT32[k], h > 0.76 ? SW5_HEAT32[k] : 0); };
    const hh = (hr + 0.5) ** 2;
    for (let rx = rIn; rx <= rOut; rx += 0.8) {
      const steps = Math.ceil(rx * 7), inner = 1 - (rx - rIn) / Math.max(1, rOut - rIn), da = Math.PI * 2 / steps, cd = Math.cos(da), sd = Math.sin(da), h0 = base + inner * 0.3;
      let ca = 1, sa = 0;
      for (let s = 0; s < steps; s++) {
        if (s) { const c2 = ca * cd - sa * sd; sa = sa * cd + ca * sd; ca = c2; }
        const a = s / steps * Math.PI * 2, ox = ca * rx, oy = sa * rx * flat;
        if (sa < 0 && ox * ox + oy * oy < hh) continue; // moitié arrière, cachée par l'horizon
        const zone = Math.floor(a * 3 - t * 0.6 + rx * 0.4), zm = zone - 3 * Math.floor(zone / 3); // 0, 1 ou 2 (sans le -0 de -3 % 3, qui fait recompiler)
        heat(Math.floor(hx + ox), Math.floor(hy + oy), h0 + (zm - 1) * 0.08);
      }
    }
    const kk = Math.max(1, hr / BH4.r[10]);
    for (const [f0, f1, rr, n0] of [[1.02, 1.98, hr + 1.6, 80], [0.12, 0.88, hr + 0.9, 50]]) { // l'arrière du disque, dévié par-dessus l'horizon
      const n = Math.round(n0 * kk);
      for (let s = 0; s < n; s++) {
        const a = Math.PI * (f0 + (f1 - f0) * s / (n - 1)), h = base + 0.15 + (((Math.floor(s / (6 * kk) + t * 0.3) % 3) + 3) % 3 - 1) * 0.08;
        heat(Math.floor(hx + Math.cos(a) * rr), Math.floor(hy + Math.sin(a) * rr), h);
        if (n0 === 80 && Math.abs(Math.cos(a)) < 0.85) heat(Math.floor(hx + Math.cos(a) * (rr + 1)), Math.floor(hy + Math.sin(a) * (rr + 1)), h - 0.15);
      }
    }
    for (let k = 0; k < nh; k++) {
      const i = hot[k], a = hA[i];
      g32[i] = ((Math.round(a * 255) << 24) | (Math.round(hB[i] / a) << 16) | (Math.round(hG[i] / a) << 8) | Math.round(hR[i] / a)) >>> 0;
      hA[i] = hR[i] = hG[i] = hB[i] = 0;
    }
    sw.cg.putImageData(sw.img, 0, 0); // aussi à blanc : ces calques ne s'affichent qu'une fois le passage lancé
    sw.gg.putImageData(sw.gimg, 0, 0);
  }
  // Couleurs du monde 4 en entiers (une seule fois)
  let sw5Pal = null;
  function sw5Palette() {
    if (sw5Pal) return sw5Pal;
    const K = 80, kk = (f) => Float32Array.from({ length: K }, (_, k) => f(k - 2)); // bandes de la géante (k de -2 à 77), comme buildRing4
    const T = ring4.tex, noise = new Uint8Array(T.tex.length); // bruit propre à chaque grain de l'anneau : l'ordre dans lequel il s'efface
    for (let r = 0; r <= T.r1 - T.r0; r++) for (let v = 0; v < RING4.L; v++) noise[r * RING4.L + v] = Math.floor(hash2(r * RING4.L + 7, v) * 256);
    return (sw5Pal = {
      sky: SKY4.map(rgba32), gal: GAL4.map(rgba32), giant: [...GIANT4[0], ...GIANT4[1], '#08140e'].map(rgba32),
      rim: [...['#c6f2a4', '#78c066', '#3e7034', '#1e3a1c'].map(rgba32), sw5Glow('#6cb85a', 0.35), sw5Glow('#2a4e22', 0.35)],
      h5: kk((k) => hash2(k, 5)), t11: kk((k) => Math.floor(hash2(k, 11) * 3)), d23: kk((k) => (hash2(k, 23) < 0.18 ? 1 : 0)), noise,
    });
  }
  // Points de départ de la matière : le bord de la géante tourné vers le trou noir, et le bord de ce qui reste de l'anneau
  // (comme buildRing4 : on part du trou noir et on avance jusqu'à toucher).
  function sw5Starts(sw) {
    const hx = sw.hx, hy = sw.hy, hr = sw.hr, GI = sw.giant;
    const march = (ang, test, dMin) => {
      for (let d = Math.max(hr + 1, dMin); d < 200; d += 0.5) {
        const x = Math.floor(hx + Math.cos(ang) * d), y = Math.floor(hy + Math.sin(ang) * d);
        if (x < 0 || y < 0 || x >= PW || y >= PH) return null;
        if (test(y * PW + x)) return [x + 0.5, y + 0.5];
      }
      return null;
    };
    const aP = Math.atan2(GI.y - sw.pan[1] - hy, GI.x - sw.pan[0] - hx), aR = aP + Math.PI, wR = 0.07 * (1 + 4 * sw5Smooth((sw.tau - 1.5) / 6));
    const ps = [], rs = [];
    for (let j = -7; j <= 7; j++) {
      if (GI.Rp > 1.5) { const p = march(aP + j * 0.07 * (1 + sw.g), (k) => sw.pm[k] === 1, 0); if (p) ps.push(p); }
      const r = march(aR + j * wR, (k) => sw.dn[k] === 1, RING4.rDmin); if (r) rs.push(r);
    }
    sw.starts = [ps, rs];
  }

  function drawSwallow5Front(sw) { // le courant qui file vers le trou noir, au premier plan (il brille)
    const bhx = sw.hx * 2, bhy = sw.hy * 2;
    for (const f of sw.flow) {
      const dx = bhx - f.x, dy = bhy - f.y, d = Math.hypot(dx, dy) || 1, l = f.l * (0.5 + f.s / 500);
      fx.fillStyle = f.c;
      for (let k = 0; k < l; k += 2) { fx.globalAlpha = (0.3 + 0.25 * sw.cur) * (1 - k / l); fx.fillRect(Math.round((f.x - dx / d * k) / 2), Math.round((f.y - dy / d * k) / 2), 1, 1); }
    }
    fx.globalAlpha = 1;
  }
  // Le titre du monde 5, sur deux lignes, et sa phrase dessous ; orange comme le disque (validé sur maquette)
  function drawSwallow5Title(sw) {
    const age = sw.t - SW5.TITLE;
    if (age < 0) return;
    const a = clamp(Math.min(age * 2.5, (SW5.END + 0.4 - sw.t) * 1.5), 0, 1), hue = 30, e = 1 - (1 - clamp(age / 0.5, 0, 1)) ** 3;
    const lines = worldTitleLines(WORLD_TITLES[5]), big = Math.min(36, Math.floor((W - 24) / (Math.max(...lines.map((l) => l.length)) * 0.62)));
    let y = H * 0.3;
    ctx.globalAlpha = a;
    for (const l of lines) { text(l, W / 2 + (1 - e) * 10, y, big, `hsl(${hue},90%,72%)`, 'center', '800'); y += big + 6; }
    ctx.globalAlpha = a * clamp((age - 0.6) / 0.6, 0, 1);
    for (const l of bannerLines(WORLD_LINES[5], 13)) { text(l, W / 2, y + 4, 13, `hsl(${hue},70%,80%)`, 'center', '800'); y += 17; }
    ctx.globalAlpha = 1;
  }

  function endWarp() {
    const to = warp.to;
    warp = null;
    player.x = W / 2; player.y = H * 0.74;
    startWave((to - 1) * 10 + 1);
  }

  // Derrière le vaisseau : étoiles filantes, flamme allongée, rochers de passage.
  function drawWarpBack() {
    const w = warp;
    if (!w) return;
    if (w.to === 4) { if (w.lev) drawLev4(w); return; } // sortie du Léviathan : ni étoiles filantes ni flamme
    if (w.to === 5) { if (w.sw) { drawSwallow5Front(w.sw); if (w.sw.flame >= 1) warpFlame(Math.round(w.sw.flame), -1); } return; } // monde 5 : le courant, la flamme vers le trou noir
    const pal = WARP_TINT[w.swapped ? w.to : w.from] || WARP_TINT[1];
    const len = 2 + w.speed * 60;
    for (const s of w.streaks) {
      if (w.speed < 0.02 && s.c) continue;
      fx.globalAlpha = Math.min(1, 0.3 + w.speed * 1.5) * s.k;
      fx.fillStyle = pal[s.c];
      fx.fillRect(Math.round(s.x / 2), Math.round(s.y / 2 - len * s.k), 1, Math.max(1, Math.round(len * s.k)));
    }
    fx.globalAlpha = 1;
    if (w.speed > 0.1) warpFlame(Math.round(4 + w.speed * 18), 1); // flamme du réacteur qui s'allonge
    for (const r of w.rocks) {
      fx.save();
      fx.translate(Math.round(r.x / 2), Math.round(r.y / 2));
      fx.rotate(Math.round(r.a * 4) / 4);
      fx.drawImage(r.img, -Math.round(r.img.width / 2), -Math.round(r.img.height / 2));
      fx.restore();
    }
  }

  // Flamme du réacteur, longue de L pixels : vers le bas (dir = 1) ou, vaisseau retourné, vers le haut (dir = -1).
  function warpFlame(L, dir) {
    const sk = runSkin(), sp = sk.ship && sprite(sk.ship), cols = sk.warp || WARP_FIRE;
    const ox = Math.round(player.x / 2), half = player.model === 'froleur' ? SAUCER_N / 2 : player.model === 'escadrille' ? Math.floor(sp.height / 2) : sp.height / 2;
    const jw = player.model === 'intercepteur' ? SHIP_FX[sk.ship].flames.map((f) => [f.x - Math.floor(sp.width / 2), f.w, f.y != null ? f.y - sp.height : 0]) : [[-1, 2, 0]];
    const oy = Math.round(player.y / 2 + half * dir);
    for (const [col, cw, dy] of jw) for (let i = 0; i < L; i++) {
      fx.fillStyle = cols[Math.min(cols.length - 1, Math.floor(i / L * cols.length))];
      fx.fillRect(ox + col, dir > 0 ? oy + dy + i : oy - dy - i - 1, cw, 1);
    }
  }

  // Devant : les mâchoires du Léviathan. Dents d'os en quinconce, gencive sarcelle qui pulse,
  // palais strié au-delà. Fermée, les crocs s'arrêtent juste avant le vaisseau, qui reste visible.
  function drawWarpFront() {
    const w = warp;
    if (!w || w.jaw <= 0) return;
    const cy = player.y / 2, tooth = 26, n = 7, tw = PW / n, near = 11;
    const topOpen = -8, topShut = cy - near - tooth, botOpen = PH + 8, botShut = cy + near + tooth;
    const topBase = Math.round(topOpen + (topShut - topOpen) * w.jaw);
    const botBase = Math.round(botOpen + (botShut - botOpen) * w.jaw);
    // Palais : chair sombre, stries qui défilent comme si la gueule avançait sur nous
    const ridge = (y0, y1, dir) => {
      fx.fillStyle = '#04110f'; fx.fillRect(0, y0, PW, y1 - y0);
      const gumY = dir > 0 ? y1 : y0, ph = (w.t * 30) % 9;
      for (let d = 4 + ph; d < y1 - y0 + 30; d += 9) { // arches du palais, courbées vers la gencive
        const col = d < 20 ? '#0f3731' : '#0a2925', bend = 5 + d * 0.12;
        let px = 0, py = 0;
        for (let k = 0; k <= 12; k++) {
          const x = k / 12 * PW, u = (x - PW / 2) / (PW / 2), y = gumY - dir * (d - bend * u * u);
          if (k) pxLine(px, py, x, y, col);
          px = x; py = y;
        }
      }
    };
    fx.save();
    fx.beginPath(); fx.rect(0, 0, PW, Math.max(0, topBase)); fx.rect(0, botBase, PW, PH); fx.clip();
    if (topBase > 0) ridge(0, topBase, 1);
    if (botBase < PH) ridge(botBase, PH, -1);
    fx.restore();
    // Gencives : bourrelet avec un liseré lumineux qui pulse
    const pulse = 0.5 + 0.5 * Math.sin(w.t * 14);
    fx.fillStyle = '#0f3731'; fx.fillRect(0, topBase - 3, PW, 3); fx.fillRect(0, botBase, PW, 3);
    fx.globalAlpha = 0.45 + 0.55 * pulse;
    fx.fillStyle = NP.t; fx.fillRect(0, topBase - 1, PW, 1); fx.fillRect(0, botBase + 1, PW, 1);
    fx.globalAlpha = 1;
    const fang = (x0, base, dir, long) => {
      const L = tooth * (long ? 1 : 0.68), half = tw * (long ? 0.4 : 0.3), tip = base + dir * L;
      pxFillPoly([[x0 - half, base], [x0 + half, base], [x0 + 0.6, tip], [x0 - 0.6, tip]], NP.N);
      pxLine(x0 - half, base, x0, tip, NP.n);           // arête éclairée
      pxLine(x0 + half, base, x0 + 1, tip, '#4a4234');  // arête dans l'ombre
      fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x0), Math.round(tip) - (dir > 0 ? 1 : 0), 1, 1);
    };
    // En quinconce : un long croc du haut tombe entre deux crocs du bas, et inversement
    for (let i = 0; i < n; i++) fang(tw * (i + 0.5), topBase, 1, i % 2 === 0);
    for (let i = 0; i <= n; i++) fang(tw * i, botBase, -1, i % 2 === 1);
  }

  // Plein écran : éclair blanc du saut, noir quand on est avalé.
  function drawWarpOverlay() {
    if (!warp) return;
    if (warp.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${warp.flash * 0.7})`; ctx.fillRect(0, 0, W, H); }
    if (warp.black > 0) { ctx.fillStyle = `rgba(2,8,7,${warp.black})`; ctx.fillRect(0, 0, W, H); }
    // plus de titre du monde 5 (Edouard, 2026-12-18) : l'apparition de l'Ouroboros suit l'engloutissement
  }

  // ---------------------------------------------------------------------------
  // Mise à jour
  // ---------------------------------------------------------------------------
  let godMode = false; // debug uniquement
  // Banc d'équilibrage (debug) : compteurs d'une vague, pilote automatique, temps accéléré.
  let bench = null, turbo = 1;
  const newBench = (auto) => ({ auto, t: 0, invT: 0, hits: {}, shots: 0, kills: 0, escaped: 0, hpKilled: 0, hpEscaped: 0, esc: {}, kil: {}, xpDrop: 0, xpGot: 0, spawned: {} });
  // Pilote automatique, le même pour tous les mondes : il esquive en extrapolant tirs et ennemis sur 0,9 s
  // (vitesse latérale plafonnée à 420 px/s), sinon il se place sous l'ennemi le plus proche.
  // bench(true, 'aim') : il vise sans jamais esquiver (mesure la pression brute d'une vague).
  function botStep(dt) {
    const th = [];
    for (const b of enemyBullets) if (!b.dead) th.push([b.x, b.y, b.vx || 0, b.vy || 0, b.r || 5]);
    for (const e of enemies) {
      if (e.dead) continue;
      const vx = e.bpx != null ? (e.x - e.bpx) / Math.max(dt, 1e-3) : 0, vy = e.bpy != null ? (e.y - e.bpy) / Math.max(dt, 1e-3) : 0;
      e.bpx = e.x; e.bpy = e.y;
      th.push([e.x, e.y, clamp(vx, -400, 400), clamp(vy, -400, 400), e.r]);
    }
    let tgt = null, td = Infinity;
    for (const e of enemies) if (!e.dead && e.y > 0 && e.y < player.y - 40) { const d = Math.hypot(e.x - player.x, e.y - player.y); if (d < td) { td = d; tgt = e; } }
    const tX = tgt ? tgt.x : W / 2, py = player.y, S = 420;
    let best = player.x, bs = Infinity;
    for (let k = 0; k <= 16; k++) {
      const cx = 16 + k * (W - 32) / 16;
      let danger = 0;
      for (let t = 0.05; t <= 0.9; t += 0.05) {
        const px = player.x + clamp(cx - player.x, -S * t, S * t);
        for (const [x, y, vx, vy, r] of th) { const dx = px - x - vx * t, dy = py - y - vy * t, rr = r + player.r + 6; if (dx * dx + dy * dy < rr * rr) danger += 1 - t * 0.8; }
      }
      const sc = (bench.auto === 'aim' ? 0 : danger * 1000) + Math.abs(cx - tX) * 0.3 + Math.abs(cx - player.x) * 0.05;
      if (sc < bs) { bs = sc; best = cx; }
    }
    player.x = clamp(player.x + clamp(best - player.x, -S * dt, S * dt), player.r, W - player.r);
  }
  let debugHold = false; // debug : simulation figée, rendu actif
  let skinSide = null;   // debug : { model, y, u } skins d'un modèle côte à côte (drawSkinSide)
  function damagePlayer(cause) {
    if (bench && bench.invT <= 0 && player.inv <= 0) { bench.hits[cause] = (bench.hits[cause] || 0) + 1; bench.invT = 1.2; } // banc d'essai
    if (player.inv > 0 || godMode) return;
    if (player.shieldCharges > 0 && !(ouro && ouro.hz)) { // dans l'∞, on perd ses pouvoirs, boucliers compris : il ne reste que les cœurs (Edouard)
      player.shieldCharges -= 1;
      player.inv = 0.6;
      shake = 4;
      explode(player.x, player.y, '#5ef2c2', 18, 200);
      sfx('shield');
      vibrate(30);
      shieldEffect();
      return;
    }
    player.hp -= 1;
    player.inv = 1.2;
    if (player.model === 'froleur') player.rush = 0; // Trompe-la-mort : un coup reçu vide l'Adrénaline
    shake = 9;
    explode(player.x, player.y, '#4de8ff', 14, 180);
    sfx('playerHit');
    vibrate(90);
    freeze = 0.08;      // micro-pause : on sent l'impact
    damageFlash = 0.45; // écran rouge
    if (player.hp <= 0) endRun(cause);
  }

  // Effet de la famille du bouclier quand il absorbe un coup.
  function shieldEffect() {
    const s = player.slots.shield;
    if (!s) return;
    const p = slotP(s), d = player.dmgMult;
    if (s.fam === 'plasma') { // Couronne solaire
      blast(player.x, player.y, 100 + 15 * s.rar, 4 * p * d, '#ff9a1e', p * d);
    } else if (s.fam === 'glace') { // Stase
      stasis = 1.2 * p;
      rings.push({ x: player.x, y: player.y, r: 10, max: 160, life: 0.3, color: '#bff6ff' });
      for (const e of enemies) if (e.y > 0) applyFrost(e, 2, 0.6 * p);
    } else if (s.fam === 'foudre') { // Paratonnerre
      const near = enemies.filter((e) => !e.dead && e.y > -5).sort((a, b) => dist2(a, player) - dist2(b, player));
      for (const t of near.slice(0, 4 + s.rar)) zap(player.x, player.y, t, 5 * p * d);
    } else if (s.fam === 'laser') { // Miroir
      for (const b of enemyBullets) if (!b.dead && dist2(b, player) < 90 * 90) { b.dead = true; explode(b.x, b.y, '#5dff8a', 3, 80); }
      const n = 5 + 2 * s.rar;
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (i - (n - 1) / 2) * 0.22;
        bullets.push({ x: player.x, y: player.y - 10, vx: Math.cos(a) * 640, vy: Math.sin(a) * 640, r: 3,
          dmg: 2 * p * d, pierce: 3, fam: 'laser', p, arcs: 0, hits: new Set() });
      }
    }
  }

  function fire(sh = player) {
    if (sh === player) sfx('shoot');
    const n = sh === player ? player.shots : 1, k = sh === player ? player.canonK : sh.k;
    const spread = 0.1;
    const s = player.slots.canon, fam = s ? s.fam : null, p = s ? slotP(s) : 1;
    for (let i = 0; i < n; i++) {
      const off = i - (n - 1) / 2;
      const a = -Math.PI / 2 + off * spread;
      bullets.push({
        x: sh.x + off * 6, y: sh.y - 14,
        vx: Math.cos(a) * player.bulletSpeed, vy: Math.sin(a) * player.bulletSpeed,
        r: sh === player ? 3 : 2, dmg: player.dmgMult * player.canonMult * k, hits: new Set(),
        fam, p, pierce: fam === 'laser' ? 1 + s.rar : 0, arcs: fam === 'foudre' ? 1 + s.rar : 0,
      });
    }
  }

  // Effet de la famille d'un tir quand il touche e.
  function bulletEffect(b, e) {
    if (b.fam === 'plasma') applyBurn(e, 0.8 * b.p * player.dmgMult);
    else if (b.fam === 'glace') applyFrost(e, 1, 0.6 * b.p);
    else if (b.fam === 'foudre' && b.arcs > 0) arcChain(e.x, e.y, b.arcs, 0.4 * b.p * player.dmgMult, b.hits);
    else if (b.fam === 'laser') { applyFissure(e, 1); prismSplit(e, b.dmg); fusionPatch(e.x, e.y); }
  }
  // Fusion (Plasma + Laser) : un trait laser laisse une flaque de feu là où il frappe.
  function fusionPatch(x, y) {
    if (has('fusion') && fields.length < 40) fields.push({ fam: 'plasma', x, y, r: 26, t: 2, max: 2, p: 1 });
  }

  // Colonnes des rayons orbitaux : là où les ennemis sont les plus nombreux.
  function beamColumns(n) {
    const live = enemies.filter((e) => !e.dead && e.y > 0 && e.y < H);
    const scored = live.map((e) => ({ x: e.x, k: live.filter((o) => Math.abs(o.x - e.x) < 24).length + (e.boss ? 3 : 0) }))
      .sort((a, b) => b.k - a.k);
    const xs = [];
    for (const c of scored) if (xs.length < n && xs.every((x) => Math.abs(x - c.x) > 36)) xs.push(c.x);
    return xs;
  }

  function updateWeapons(dt) {
    // Canon principal : flux de base sans famille, sinon la forme de la famille
    player.fireCd -= dt;
    player.beamCols = null;
    if (player.slots.canon) updateCanon(player.slots.canon, dt);
    else if (player.fireCd <= 0) {
      player.fireCd += player.fireRate;
      fire();
    }
    updateWings(dt, true);

    // Secondaire : missiles à tête chercheuse, ou rayon orbital pour le Laser
    const sec = player.slots.second;
    if (sec && sec.fam === 'laser') {
      player.beamCd -= dt;
      if (player.beamCd <= 0 && enemies.length) {
        player.beamCd = 2.4;
        const p = slotP(sec);
        for (const x of beamColumns(player.missileCount)) {
          beams.push({ x, w: 16 + 4 * sec.rar, warn: 0.45, fire: 0.3, dmg: 5 * p * player.dmgMult, hit: new Set() });
        }
      }
    } else if (sec && sec.fam === 'glace') { // Onde de froid
      player.missileCd -= dt;
      if (player.missileCd <= 0 && enemies.length) {
        player.missileCd = 3;
        frostWaves.push({ x: player.x, y: player.y - 12, w: waveW(sec.lvl), chill: 1.5 * slotP(sec), p: slotP(sec), hit: new Set() });
        sfx('missile');
      }
    } else if (sec && sec.fam === 'foudre') { // Essaim d'étincelles
      player.missileCd -= dt;
      if (player.missileCd <= 0 && enemies.length) {
        player.missileCd = 1.8;
        const live = shuffle(enemies.filter((e) => !e.dead && !e.hidden && e.y > 0));
        const n = 2 + player.missileCount;
        for (let i = 0; i < n && live.length; i++) {
          const a = -Math.PI / 2 + (i - (n - 1) / 2) * 0.35;
          sparks.push({ x: player.x, y: player.y - 10, a, tg: live[i % live.length], t: 0, ph: rand(0, 6), p: slotP(sec), trail: [] });
        }
        sfx('zap');
      }
    } else if (sec) {
      player.missileCd -= dt;
      if (player.missileCd <= 0 && enemies.length) {
        player.missileCd = 1.6;
        sfx('missile');
        for (let i = 0; i < player.missileCount; i++) {
          const side = i % 2 ? 1 : -1;
          missiles.push({ x: player.x + side * 10, y: player.y, vx: side * rand(80, 160), vy: rand(-180, -100), r: 4,
            dmg: 3 * player.dmgMult * lvlF(sec.lvl), fam: sec.fam, p: slotP(sec), rar: sec.rar, life: 3, target: null });
        }
      }
    }
    for (const b of beams) {
      if (b.warn > 0) {
        b.warn -= dt;
        if (b.warn <= 0) { sfx('blast'); shake = Math.max(shake, 3); if (has('fusion')) fireCols.push({ x: b.x, top: 0, bottom: H, w: b.w, t: 2 }); }
        continue;
      }
      b.fire -= dt;
      for (const e of enemies) {
        if (e.dead || b.hit.has(e) || e.y < -e.r || Math.abs(e.x - b.x) > b.w / 2 + e.r) continue;
        b.hit.add(e);
        damageEnemy(e, b.dmg);
        applyFissure(e, 3);
        prismSplit(e, b.dmg * 0.5);
        explode(e.x, e.y, '#5dff8a', 5, 100);
      }
    }
    beams = beams.filter((b) => b.warn > 0 || b.fire > 0);
    const MCOL = { plasma: '#ff9d3a', glace: '#7ff6ff', foudre: '#ffe14d' };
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
      if (Math.random() < 0.6) particles.push({ x: m.x, y: m.y, vx: rand(-20, 20), vy: rand(-20, 20), life: 0.25, max: 0.3, color: MCOL[m.fam] || '#ff9d3a', size: 2 });
      for (const e of enemies) {
        if (e.dead || !hit(m, e)) continue;
        damageEnemy(e, m.dmg);
        explode(m.x, m.y, MCOL[m.fam] || '#ff9d3a', 8, 140);
        const d = player.dmgMult;
        if (m.fam === 'plasma') { // Missiles thermiques
          blast(m.x, m.y, 45, 1.5 * m.p * d, '#ff9a1e', 0.8 * m.p * d);
          fields.push({ fam: 'plasma', x: m.x, y: m.y, r: 40, t: 2, max: 2, p: m.p });
        } else if (m.fam === 'glace') { // Ogives cryo
          applyFrost(e, 2, 0.6 * m.p);
          fields.push({ fam: 'glace', x: m.x, y: m.y, r: 50 + 10 * m.rar, t: 2.5, max: 2.5, p: m.p, tick: 0.5 });
        } else if (m.fam === 'foudre') { // Missiles Tesla
          arcChain(m.x, m.y, 2 + m.rar, 2 * m.p * d, [e]);
        }
        m.life = 0;
        break;
      }
    }
    missiles = missiles.filter((m) => m.life > 0 && m.y > -60 && m.y < H + 60 && m.x > -60 && m.x < W + 60);
    updateSecondaryV17(dt);

    // Zones au sol : flaque de feu (Plasma), zone de givre (Glace)
    for (const f of fields) {
      f.t -= dt;
      if (f.fam === 'glace') f.tick -= dt;
      for (const e of enemies) {
        if (e.dead || (e.x - f.x) ** 2 + (e.y - f.y) ** 2 > (f.r + e.r) ** 2) continue;
        if (f.fam === 'plasma') applyBurn(e, 0.8 * f.p * player.dmgMult);
        else if (f.tick <= 0) applyFrost(e, 1, 0.6 * f.p);
      }
      if (f.fam === 'glace' && f.tick <= 0) f.tick = 0.5;
    }
    fields = fields.filter((f) => f.t > 0);

    updateShieldPassive(dt);

    // Escorte : chaque famille a son placement et sa façon d'agir
    const es = player.slots.escort;
    if (es) {
      const p = slotP(es), d = player.dmgMult, col = FAM_BY_ID[es.fam].color;
      moveDrones(dt, true);
      for (const o of player.drones) {
        if (o.mode !== 'ready') continue;
        for (const e of enemies) { // contact : tous les drones blessent ce qu'ils touchent
          if (e.dead || e.orbCd > 0 || !hit(o, e)) continue;
          damageEnemy(e, 1.5 * d * lvlF(es.lvl));
          if (es.fam === 'plasma') applyBurn(e, p * d);           // Braises
          else if (es.fam === 'glace') applyFrost(e, 2, 0.6 * p); // Cristaux
          e.orbCd = 0.35;
          explode(o.x, o.y, col, 4, 100);
        }
        for (const b of enemyBullets) {
          if (!b.dead && hit(o, b)) { b.dead = true; explode(b.x, b.y, col, 5, 90); }
        }
      }
      if (es.fam === 'plasma') { // Braises : un drone à la fois plonge sur un ennemi et explose
        player.diveCd -= dt;
        if (player.diveCd <= 0) {
          const o = player.drones.find((q) => q.mode === 'ready');
          const t = o && nearestEnemy(o.x, o.y, 340);
          if (t) {
            o.mode = 'dive'; o.target = t; o.t = 0;
            const a = Math.atan2(t.y - o.y, t.x - o.x);
            o.vx = Math.cos(a) * 160; o.vy = Math.sin(a) * 160;
            player.diveCd = diveCd(player.orbCount);
            sfx('missile');
          } else player.diveCd = 0.2;
        }
        for (const o of player.drones) {
          if (o.mode !== 'dive') continue;
          o.t += dt;
          if (!o.target || o.target.dead) o.target = nearestEnemy(o.x, o.y, 340);
          let a = Math.atan2(o.vy, o.vx);
          if (o.target) a += clamp(angleDiff(a, Math.atan2(o.target.y - o.y, o.target.x - o.x)), -9 * dt, 9 * dt);
          const sp = Math.min(560, Math.hypot(o.vx, o.vy) + 900 * dt);
          o.vx = Math.cos(a) * sp; o.vy = Math.sin(a) * sp;
          o.x += o.vx * dt; o.y += o.vy * dt;
          if (Math.random() < 0.8) particles.push({ x: o.x, y: o.y, vx: rand(-20, 20), vy: rand(-20, 20), life: 0.3, max: 0.3, color: Math.random() < 0.5 ? '#ff9a1e' : '#ffe14d', size: 2.5 });
          const touched = enemies.some((e) => !e.dead && !e.hidden && hit(o, e));
          if (touched || o.t > 1.4 || o.y < -30 || o.x < -30 || o.x > W + 30) {
            if (touched || o.t > 1.4) blast(o.x, o.y, 42 + 8 * es.rar, 3 * p * d, '#ff9a1e', p * d);
            o.mode = 'reform'; o.t = 1.4; // se reforme sur l'orbite
          }
        }
      } else if (es.fam === 'glace') { // Cristaux : éclats de givre tirés droit devant
        player.crystalCd -= dt;
        if (player.crystalCd <= 0 && enemies.length) {
          player.crystalCd = 0.75;
          for (const o of player.drones) {
            bullets.push({ x: o.x, y: o.y - 8, vx: 0, vy: -480, r: 3, dmg: 0.7 * p * d, hits: new Set(), // rareté et niveau : dégâts
              fam: 'glace', p, pierce: 0, arcs: 0 });
          }
        }
      } else if (es.fam === 'foudre') { // Relais : l'arc arrête les tirs et blesse ; il frappe aussi au loin
        for (const [a, b] of relaySegments()) {
          for (const e of enemies) {
            if (e.dead || e.relayCd > 0 || segDist2(e, a, b) > (e.r + 3) ** 2) continue;
            damageEnemy(e, 2.5 * p * d);
            e.relayCd = 0.3;
          }
          for (const q of enemyBullets) {
            if (!q.dead && segDist2(q, a, b) < (q.r + 3) ** 2) { q.dead = true; explode(q.x, q.y, '#ffe14d', 4, 90); }
          }
        }
        player.relayZapCd -= dt;
        if (player.relayZapCd <= 0) {
          player.relayZapCd = 1.4;
          const ds = player.drones, mid = ds.length > 1 ? { x: (ds[0].x + ds[ds.length - 1].x) / 2, y: (ds[0].y + ds[ds.length - 1].y) / 2 } : ds[0];
          if (mid) arcChain(mid.x, mid.y, 1 + es.rar, 2 * p * d);
        }
      } else if (es.fam === 'laser') { // Prismes
        player.prismCd -= dt;
        if (player.prismCd <= 0) {
          player.prismCd = 1.1;
          for (const o of player.drones) {
            const t = nearestEnemy(o.x, o.y, 260);
            if (!t) continue;
            lines.push({ x1: o.x, y1: o.y, x2: t.x, y2: t.y, life: 0.12, max: 0.12, color: '#5dff8a' });
            damageEnemy(t, 1.6 * p * d);
            applyFissure(t, 1);
            prismSplit(t, 1.6 * p * d);
            fusionPatch(t.x, t.y);
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Canon v1.7 : une forme par famille. Budget d'équilibre (cible unique, ×1 = canon de base,
  // 6,25 par seconde) : Faisceau ×1,4 (boss) ; Lance-flammes ×0,9 à 220, ×1,5 au contact (risque) ;
  // Décharge ×0,9 à 220, ×1,2 de près (confort) ; Éventail ×0,6 (vagues).
  // ---------------------------------------------------------------------------
  const nautileShut = (e) => e.type === 'nautile' && e.open < 0.5;
  // Une côte d'os entre le vaisseau et (x, y) ?
  function ribBetween(x, y, o = player) {
    if (!ribs.length) return false;
    const n = Math.ceil(Math.hypot(x - o.x, y - o.y) / 10);
    for (let k = 1; k < n; k++) if (ribBlocks(o.x + (x - o.x) * k / n, o.y + (y - o.y) * k / n)) return true;
    return false;
  }
  // ----- Super-pouvoirs : jauge à une charge, libérée au double tap (ou Espace) -----
  // n événements de la famille (ennemi tué en brûlant, gel, éclair, cumul de Fissure) ; SUPERS[].fill par événement.
  function superAdd(fam, n) {
    const id = player && player.superId;
    if (!id || BONUS_BY_ID[id].fam !== fam || player.superG >= 1 || superActive()) return;
    player.superG = Math.min(1, player.superG + n * BONUS_BY_ID[id].fill);
    if (player.superG >= 1) {
      player.superFull = true;
      sfx('levelUp'); vibrate(30);
      rings.push({ x: player.x, y: player.y, r: 8, max: 46, life: 0.35, color: PINK });
    }
  }
  const superActive = () => superFx.zero > 0 || superFx.storm > 0 || superFx.death > 0;
  function triggerSuper() {
    if (state !== 'playing' || !player.superId || player.superG < 1 || superActive() || warp || (ouro && ouro.hz)) return false; // pas de super-pouvoir dans l'∞
    const sp = BONUS_BY_ID[player.superId], P = famPower(sp.fam), d = player.dmgMult;
    player.superG = 0; player.superFull = false; player.superUsed = (player.superUsed || 0) + 1;
    tapStats.fired += 1;
    vibrate(60); shake = Math.max(shake, 8); sfx('blast');
    if (sp.id === 'supernova') {
      superFx.nova = 0.7;
      rings.push({ x: player.x, y: player.y, r: 10, max: Math.hypot(W, H), life: 0.5, color: '#ffe9a8' });
      for (const e of [...enemies]) {
        if (e.dead || e.hidden || e.y < -e.r) continue;
        damageEnemy(e, 110 * P * d);
        applyBurn(e, 3 * P * d);
      }
    } else if (sp.id === 'zero') {
      superFx.zero = 3;
      rings.push({ x: player.x, y: player.y, r: 10, max: Math.hypot(W, H), life: 0.4, color: '#bff6ff' });
    } else if (sp.id === 'tempete') {
      superFx.storm = 6; superFx.stormCd = 0;
    } else if (sp.id === 'mort') {
      superFx.death = 3; superFx.deathCd = 0;
    }
    return true;
  }
  function updateDuosSupers(dt) {
    if (player.supraCd > 0) player.supraCd -= dt;
    for (const v of vapors) v.t -= dt;
    vapors = vapors.filter((v) => v.t > 0);
    for (const c of fireCols) {
      c.t -= dt;
      for (const e of enemies) if (!e.dead && !e.hidden && Math.abs(e.x - c.x) < c.w / 2 + e.r && e.y > c.top - e.r && e.y < c.bottom + e.r) applyBurn(e, 1.2 * player.dmgMult);
    }
    fireCols = fireCols.filter((c) => c.t > 0);
    superFx.nova = Math.max(0, superFx.nova - dt);
    superFx.zero = Math.max(0, superFx.zero - dt);
    const sp = player.superId && BONUS_BY_ID[player.superId], P = sp ? famPower(sp.fam) : 1, d = player.dmgMult;
    if (superFx.storm > 0) { // Tempête : arcs sur tout ennemi à moins d'un tiers d'écran
      superFx.storm -= dt;
      if ((superFx.stormCd -= dt) <= 0) {
        superFx.stormCd = 0.3;
        for (const e of [...enemies]) if (!e.dead && !e.hidden && dist2(e, player) < (W / 3 + e.r) ** 2) zap(player.x, player.y - 6, e, 5 * P * d);
      }
    }
    if (superFx.death > 0) { // Rayon de la mort : colonne d'un cinquième d'écran au-dessus du vaisseau
      superFx.death -= dt;
      if ((superFx.deathCd -= dt) <= 0) {
        superFx.deathCd = 0.1;
        for (const e of [...enemies]) {
          if (e.dead || e.hidden || e.y > player.y || Math.abs(e.x - player.x) > W / 10 + e.r) continue;
          damageEnemy(e, 4.4 * P * d);
          if (!e.dead) { e.fis = Math.max(e.fis, Math.min(fisCap(), 10)); e.fisT = 3; }
        }
        shake = Math.max(shake, 2);
      }
    }
  }

  function updateCanon(s, dt, sh = player) {
    // sh : le tireur (le vaisseau ou un ailier de l'Escadrille), avec sa position, son délai de tir et sa part du canon.
    const p = slotP(s), d = player.dmgMult * (sh === player ? player.canonK : sh.k), T = canonTier(s.lvl), rf = player.fireRate / 0.16;
    if (s.fam === 'plasma') { // Lance-flammes
      const full = FLAME_FULL[T];
      for (let k = 0; k < (sh !== player ? 3 : perf.quality > 0 ? 9 : 4); k++) {
        const a = rand(-0.21, 0.21), v = rand(520, 760);
        flames.push({ x: sh.x + rand(-3, 3), y: sh.y - 14, vx: Math.sin(a) * v, vy: -Math.cos(a) * v, life: FLAME_R / v, max: FLAME_R / v });
      }
      if (sh.fireCd > 0) return;
      sh.fireCd += 0.1 * rf;
      for (const e of enemies) {
        if (e.dead || e.hidden || nautileShut(e)) continue;
        const fw = sh.y - 14 - e.y, lat = Math.abs(e.x - sh.x), dd = Math.hypot(e.x - sh.x, fw);
        if (fw < -e.r || dd - e.r > FLAME_R || lat > 10 + 0.2 * Math.max(0, fw) + e.r || ribBetween(e.x, e.y, sh)) continue;
        const k = dd <= full ? 1 : 1 - 0.45 * Math.min(1, (dd - full) / (FLAME_R - full));
        damageEnemy(e, FLAME_DPS / 10 * k * p * d);
        if (dd < 130) applyBurn(e, 0.8 * p * d);
      }
    } else if (s.fam === 'glace') { // Éventail de givre
      if (sh.fireCd > 0) return;
      sh.fireCd += 0.22 * rf;
      if (sh === player) sfx('shoot');
      const n = FAN_N[T], half = FAN_HALF[T] * Math.PI / 180;
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (n > 1 ? -half + 2 * half * i / (n - 1) : 0);
        bullets.push({ x: sh.x, y: sh.y - 14, vx: Math.cos(a) * 480, vy: Math.sin(a) * 480, r: 3, kind: 'ice',
          dmg: FAN_DMG * p * d, hits: new Set(), fam: 'glace', p, pierce: 1, arcs: 0 }); // traverse 1 ennemi : fort contre les vagues
      }
    } else if (s.fam === 'foudre') { // Décharge : cadence selon la distance de la cible la plus proche
      if (sh.fireCd > 0) return;
      const ts = enemies.filter((e) => !e.dead && !e.hidden && !nautileShut(e) && e.y > -5 && dist2(e, sh) < 380 * 380 && !ribBetween(e.x, e.y, sh))
        .sort((a, b) => dist2(a, sh) - dist2(b, sh));
      const rt = ruptureTarget(sh.x, sh.y, 380);
      if (rt && ts.includes(rt)) { ts.splice(ts.indexOf(rt), 1); ts.unshift(rt); } // Point de rupture : la cible fissurée d'abord
      if (!ts.length) { sh.fireCd = 0.1; return; }
      const dn = Math.sqrt(dist2(ts[0], sh)) - ts[0].r * 0.5;
      sh.fireCd = (dn < 120 ? 0.2 : 0.2 + 0.18 * Math.min(1, (dn - 120) / 230)) * rf;
      for (let k = 0; k < T + 1; k++) {
        const t = ts[k % ts.length], f = k < ts.length ? 1 : SAME_TARGET; // pas assez de cibles : un quart
        if (t.dead) continue;
        zap(sh.x, sh.y - 12, t, ZAP_DMG * f * p * d);
        arcChain(t.x, t.y, 1, 0.9 * p * d, [t]);
      }
      sfx('zap');
    } else if (s.fam === 'laser') { // Faisceau : 1 à 3 rayons continus, arrêtés par une côte ou un Nautile fermé
      const n = T + 1;
      sh.beamCols = [];
      for (let k = 0; k < n; k++) {
        const x = sh.x + (k - (n - 1) / 2) * (sh === player ? 14 : 8);
        let top = 0;
        for (const e of enemies) if (!e.dead && nautileShut(e) && Math.abs(e.x - x) < e.r && e.y < sh.y) top = Math.max(top, e.y + e.r * 0.6);
        if (ribs.length) for (let y = sh.y - 20; y > top; y -= 6) if (ribBlocks(x, y)) { top = y; break; }
        sh.beamCols.push({ x, top, y0: sh.y });
      }
      if (sh.fireCd > 0) return;
      sh.fireCd += 0.1 * rf;
      // Fusion : le Faisceau peint des colonnes de feu en se déplaçant
      if (has('fusion') && (sh.fusionCd = (sh.fusionCd || 0) - 0.1) <= 0) {
        sh.fusionCd = 0.25;
        for (const c of sh.beamCols) fireCols.push({ x: c.x, top: c.top, bottom: sh.y - 16, w: 12, t: 2 });
        if (fireCols.length > 40) fireCols.splice(0, fireCols.length - 40);
      }
      for (const e of enemies) {
        if (e.dead || e.hidden || e.y > sh.y || e.y < -e.r) continue;
        const n = sh.beamCols.filter((c) => Math.abs(e.x - c.x) < e.r + 3 && e.y + e.r > c.top).length;
        if (!n) continue;
        damageEnemy(e, BEAM_DPS / 10 * (1 + SAME_TARGET * (n - 1)) * p * d); // une grosse cible prend 2 ou 3 rayons, les suivants au quart
        prismSplit(e, 2 * p * d);
        e.beamFis = (e.beamFis || 0) + 0.1 * rf;
        if (e.beamFis >= 0.3) { e.beamFis -= 0.3; applyFissure(e, 1); }
        if (Math.random() < 0.5) particles.push({ x: e.x + rand(-3, 3), y: e.y + e.r * 0.5, vx: rand(-60, 60), vy: rand(20, 80), life: 0.25, max: 0.25, color: Math.random() < 0.5 ? '#ffffff' : NP.g, size: 2 });
      }
    }
  }

  // Escadrille : les ailiers suivent le vaisseau en formation (en V, un peu en retrait) et tirent son canon.
  // Au repos la formation s'écarte (elle couvre plus large), en mouvement elle se resserre derrière le vaisseau,
  // avec un retard de WING_LAG s : en pleine esquive, les ailiers traînent encore et peuvent arrêter des tirs.
  // attack = false pendant un passage entre les mondes.
  const WING_POS = [[-20, 10], [20, 10], [-36, 26], [36, 26]]; // V resserré : la formation tire dans une bande étroite, centrée sur la visée
  function updateWings(dt, attack) {
    if (!player.wings.length) return;
    const follow = 1 - Math.exp(-8 * dt);
    const v = player.wPrev && dt > 0 ? Math.hypot(player.x - player.wPrev.x, player.y - player.wPrev.y) / dt : 0;
    player.wPrev = { x: player.x, y: player.y };
    const want = 1 - (1 - WING_TIGHT) * clamp((v - 40) / 200, 0, 1); // 40 par seconde : repos ; 240 : pleine vitesse
    player.wSpread = (player.wSpread ?? 1) + (want - (player.wSpread ?? 1)) * (1 - Math.exp(-dt / WING_LAG));
    const k = player.wSpread, back = wingBack(metaLvl('ailiers'));
    // un seul ailier abattu revient à la fois : le premier tombé ; les autres attendent leur tour
    const next = player.wings.filter((w) => w.down > 0).sort((a, b) => a.downAt - b.downAt)[0];
    player.wings.forEach((w, i) => {
      const [ox, oy] = WING_POS[i % WING_POS.length];
      const tx = clamp(player.x + ox * k, 6, W - 6), ty = clamp(player.y + oy * (0.6 + 0.4 * k), 60, H - 8);
      w.tx = tx; w.ty = ty;
      w.beamCols = null;
      if (w.down > 0) { // abattu : un nouvel ailier arrive du bas de l'écran à la fin du délai
        if (w === next) w.down -= dt;
        if (w.down <= 0) { w.down = 0; w.x = tx; w.y = H + 20; w.fireCd = 0.3; }
        return;
      }
      w.x += (tx - w.x) * follow; w.y += (ty - w.y) * follow;
      w.fireCd -= dt;
      if (!attack) return;
      // Sacrifice : il arrête le tir ennemi (ou l'ennemi) qui le touche, et tombe
      let hitBy = enemyBullets.find((b) => !b.dead && !b.solid && hit(b, w));
      if (hitBy) hitBy.dead = true;
      else {
        hitBy = enemies.find((e) => !e.dead && !e.hidden && !e.boss && hit(e, w));
        if (hitBy && hitBy.type !== 'gunner' && hitBy.type !== 'asteroid' && hitBy.type !== 'glacon' && hitBy.type !== 'berger') killEnemy(hitBy);
      }
      if (hitBy) {
        w.down = back; w.downAt = runTime; w.lost = (w.lost || 0) + 1; player.wingsLost = (player.wingsLost || 0) + 1;
        explode(w.x, w.y, '#7dff9b', 12, 160);
        sfx('shield'); vibrate(20);
        return;
      }
      if (player.slots.canon) updateCanon(player.slots.canon, dt, w);
      else if (w.fireCd <= 0) { w.fireCd += player.fireRate; fire(w); }
    });
  }

  // Frôleur : un tir ennemi qui entre dans la zone de frôlement puis en ressort sans avoir touché donne 1 Adrénaline.
  function updateGraze(dt) {
    if (player.model !== 'froleur') return;
    const R = grazeR(metaLvl('reflexes'));
    const zones = grazeZones(metaLvl('reflexes')), Rmax = R * zones[zones.length - 1][0];
    const gain = (v) => {
      player.grazes += 1;
      player.rush = Math.min(rushCap(metaLvl('reflexes')), player.rush + RUSH_GAIN * v);
      player.rushT = 0; // la chute repart de sa vitesse la plus lente
      if (player.superId && player.superG < 1 && !superActive()) {
        player.superG = Math.min(1, player.superG + RUSH_SUPER * v);
        if (player.superG >= 1) { player.superFull = true; sfx('levelUp'); vibrate(30); }
      }
      rings.push({ x: player.x, y: player.y, r: 6, max: R * (0.5 + 0.5 * v), life: 0.22, color: v < 0.5 ? 'rgba(77,200,255,0.5)' : '#4dc8ff' });
    };
    for (const b of enemyBullets) { // un tir qui entre dans le halo puis en ressort sans toucher ; compte la zone la plus proche atteinte
      if (b.dead || b.froDone) continue;
      const d = Math.sqrt(dist2(b, player));
      if (d < Rmax) { b.froMin = Math.min(b.froMin ?? Infinity, d); continue; }
      if (b.froMin == null) continue;
      b.froDone = true;
      gain(grazeGain(b.froMin, R, zones));
    }
    for (const e of enemies) { // un ennemi dont le bord entre dans le halo puis en ressort sans avoir touché le vaisseau
      if (e.dead) continue;
      if (e.froCd > 0) e.froCd -= dt;
      const d = Math.sqrt(dist2(e, player)), er = e.r || 0;
      if (e.boss) { // coller au boss : un frôlement toutes les GRAZE_BOSS_T s tant qu'on reste dans sa zone
        const v = d < er + player.r ? 0 : grazeGain(d - er, R, zones);
        if (!v) { e.froT = 0; continue; }
        if ((e.froT = (e.froT || 0) + dt) >= GRAZE_BOSS_T) { e.froT -= GRAZE_BOSS_T; gain(v); }
        continue;
      }
      if (d < er + player.r) { e.froMin = null; e.froHit = true; continue; }
      if (d < Rmax + er) { if (!e.froHit) e.froMin = Math.min(e.froMin ?? Infinity, d - er); continue; }
      e.froHit = false;
      if (e.froMin == null) continue;
      const v = grazeGain(e.froMin, R, zones);
      e.froMin = null;
      if (e.froCd > 0) continue;
      e.froCd = GRAZE_FOE_CD;
      gain(v);
    }
    if (player.rush > 0) {
      player.rushT += dt;
      player.rush = Math.max(0, player.rush - RUSH_ACC * player.rushT * player.rushT * dt);
    }
    player.spin = ((player.spin || 0) + dt * (1.5 + 0.065 * player.rush)) % (2 * Math.PI); // les feux de la jante tournent avec l'Adrénaline
    player.dmgMult = player.dmgBase * rushMult();
  }

  // Particules du Lance-flammes, Onde de froid, Essaim d'étincelles.
  function updateSecondaryV17(dt) {
    for (const f of flames) {
      f.x += f.vx * dt; f.y += f.vy * dt; f.life -= dt;
      if (ribs.length && ribBlocks(f.x, f.y)) f.life = 0;
    }
    flames = flames.filter((f) => f.life > 0);
    for (const w of frostWaves) {
      w.y -= 300 * dt;
      for (const b of enemyBullets) if (!b.dead && Math.abs(b.y - w.y) < 10 && Math.abs(b.x - w.x) < w.w / 2) b.chill = Math.max(b.chill || 0, w.chill);
      for (const e of enemies) {
        if (e.dead || e.hidden || w.hit.has(e) || Math.abs(e.y - w.y) > e.r + 6 || Math.abs(e.x - w.x) > w.w / 2 + e.r) continue;
        w.hit.add(e);
        damageEnemy(e, w.p * player.dmgMult);
        applyFrost(e, 2, 0.6 * w.p);
      }
    }
    frostWaves = frostWaves.filter((w) => w.y > -12);
    for (const k of sparks) {
      k.t += dt;
      if (!k.tg || k.tg.dead) k.tg = ruptureTarget(k.x, k.y, 400) || nearestEnemy(k.x, k.y, 400);
      const want = k.tg ? Math.atan2(k.tg.y - k.y, k.tg.x - k.x) : k.a;
      k.a += clamp(angleDiff(k.a, want), -10 * dt, 10 * dt);
      const a = k.a + Math.sin(k.t * 28 + k.ph) * 0.7;
      k.trail.unshift({ x: k.x, y: k.y }); k.trail.length = Math.min(k.trail.length, 5);
      k.x += Math.cos(a) * 400 * dt; k.y += Math.sin(a) * 400 * dt;
      if (ribs.length && ribBlocks(k.x, k.y)) { k.dead = true; explode(k.x, k.y, NP.y, 3, 60); continue; }
      if (k.tg && hit({ x: k.x, y: k.y, r: 3 }, k.tg)) {
        k.dead = true;
        explode(k.x, k.y, NP.y, 4, 90);
        if (nautileShut(k.tg)) continue;
        damageEnemy(k.tg, 1.2 * k.p * player.dmgMult);
        arcChain(k.x, k.y, 1, 0.6 * k.p * player.dmgMult, [k.tg]);
      }
      if (k.t > 2.5) k.dead = true;
    }
    sparks = sparks.filter((k) => !k.dead);
  }

  // Effet permanent de la famille du bouclier (en plus de l'effet quand un coup est absorbé).
  function updateShieldPassive(dt) {
    const s = player.slots.shield;
    if (!s) return;
    const p = slotP(s), d = player.dmgMult;
    if (s.fam === 'plasma') { // Couronne solaire : une charge perdue se rallume
      if (player.shieldCharges < player.shieldLvl) {
        player.shieldRegen += dt;
        if (player.shieldRegen >= shieldRegenT(s)) {
          player.shieldRegen = 0;
          player.shieldCharges += 1;
          rings.push({ x: player.x, y: player.y, r: 26, max: 8, life: 0.3, color: '#ff9a1e' });
          explode(player.x, player.y, '#ff9a1e', 10, 120);
          sfx('shield');
        }
      } else player.shieldRegen = 0;
    } else if (s.fam === 'foudre') { // Paratonnerre : la foudre abat le tir le plus proche, puis saute sur un ennemi
      player.rodCd -= dt;
      if (player.rodCd <= 0) {
        let best = null, bestD = 115 * 115;
        for (const b of enemyBullets) { const q = dist2(b, player); if (!b.dead && q < bestD) { bestD = q; best = b; } }
        if (best) {
          best.dead = true;
          lines.push({ x1: player.x, y1: player.y - 4, x2: best.x, y2: best.y, life: 0.14, max: 0.14, color: '#ffe14d', jag: true });
          explode(best.x, best.y, '#ffe14d', 6, 110);
          sfx('zap');
          arcChain(best.x, best.y, 1, 2 * p * d);
          player.rodCd = rodCd(s);
        } else player.rodCd = 0.1;
      }
    } else if (s.fam === 'laser') { // Miroir : un tir qui frôle le vaisseau sans le toucher repart en trait laser
      for (const b of enemyBullets) {
        if (b.dead || b.mirrored) continue;
        const q = dist2(b, player);
        if (q < GRAZE_R * GRAZE_R) { b.grazed = true; continue; }
        if (!b.grazed) continue;
        b.mirrored = true;
        const t = nearestEnemy(player.x, player.y, 520);
        explode(b.x, b.y, '#5dff8a', 4, 90);
        if (!t) continue;
        lines.push({ x1: b.x, y1: b.y, x2: t.x, y2: t.y, life: 0.16, max: 0.16, color: '#5dff8a' });
        damageEnemy(t, 2 * p * d);
        applyFissure(t, 2);
      }
    }
    // Stase (Glace) : son halo agit dans le déplacement des tirs ennemis (voir update).
  }

  // Place les drones de l'Escorte selon leur famille. attack = false pendant un passage entre les mondes.
  //   Braises, Prismes : orbite autour du vaisseau ; Cristaux : à la queue leu leu sur sa trajectoire ;
  //   Relais : en barrière devant lui.
  const ORB_RADIUS = 60;
  const TRAIL_STEP = 6, TRAIL_GAP = 6; // un point de trajectoire tous les 6 px, un cristal tous les 6 points
  function moveDrones(dt, attack) {
    player.orbAngle += 3.2 * dt;
    const n = player.orbCount, fam = famOf('escort');
    const ds = player.drones;
    while (ds.length < n) ds.push({ x: player.x, y: player.y, mode: 'ready', t: 0, r: 7 });
    ds.length = n;
    // Trajectoire du vaisseau (Cristaux) : on ajoute un point quand il a bougé d'au moins TRAIL_STEP
    const tr = player.trail;
    if (!tr.length) for (let k = 0; k <= 4 * TRAIL_GAP; k++) tr.push({ x: player.x, y: player.y + k * TRAIL_STEP * 0.6 });
    if (dist2(tr[0], player) >= TRAIL_STEP * TRAIL_STEP) { tr.unshift({ x: player.x, y: player.y }); tr.length = Math.min(tr.length, 4 * TRAIL_GAP + 1); }
    const follow = 1 - Math.exp(-14 * dt);
    ds.forEach((o, i) => {
      o.r = fam === 'glace' ? 10 : 7;
      if (o.mode === 'dive') { if (attack && fam === 'plasma') return; o.mode = 'ready'; } // plongeon interrompu : retour en formation
      if (o.mode === 'reform') { o.t -= dt; if (o.t <= 0) { o.mode = 'ready'; rings.push({ x: o.x, y: o.y, r: 2, max: 14, life: 0.3, color: '#ff9a1e' }); } }
      let tx, ty;
      if (fam === 'glace') {
        const q = tr[Math.min(tr.length - 1, (i + 1) * TRAIL_GAP)];
        tx = q.x; ty = q.y;
      } else if (fam === 'foudre') {
        tx = player.x + (n === 1 ? 0 : (i - (n - 1) / 2) * 34);
        ty = player.y - 70 + Math.sin(player.orbAngle * 0.8 + i * 1.3) * 4;
      } else {
        const a = player.orbAngle + i * Math.PI * 2 / n;
        o.x = player.x + Math.cos(a) * ORB_RADIUS; o.y = player.y + Math.sin(a) * ORB_RADIUS;
        return;
      }
      o.x += (tx - o.x) * follow; o.y += (ty - o.y) * follow;
    });
  }

  // Segments de l'arc des Relais : de drone en drone, ou du vaisseau au drone s'il est seul.
  function relaySegments() {
    const pts = player.drones;
    if (!pts.length) return [];
    if (pts.length === 1) return [[player, pts[0]]];
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) segs.push([pts[i], pts[i + 1]]);
    return segs;
  }
  // Distance² du point e au segment [a, b].
  function segDist2(e, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1;
    const k = clamp(((e.x - a.x) * dx + (e.y - a.y) * dy) / L, 0, 1);
    return (e.x - a.x - k * dx) ** 2 + (e.y - a.y - k * dy) ** 2;
  }

  function update(dt) {
    if (debugHold) return;
    damageFlash = Math.max(0, damageFlash - dt);
    gemComboT -= dt;
    nebula.y += 10 * dt;
    nebula.planetT = (nebula.planetT || 0) + dt;
    nebula.fade = Math.max(0, nebula.fade - dt / 3);
    if (state === 'profiles' || state === 'title' || state === 'hub' || state === 'hangar' || state === 'atelier' || state === 'stats' || state === 'models' || (state === 'settings' && settingsReturn === 'title')) setWorld(1);
    if (state === 'hub') updateHub(dt);
    if (audio.ctx) {
      const ml = musicLevel();
      if (ml !== audio.lastMusic) { audio.music.gain.setTargetAtTime(ml, audio.ctx.currentTime, 0.4); audio.lastMusic = ml; }
    }
    if (freeze > 0) { freeze -= dt; return; }
    for (const f of floats) { f.y -= 30 * dt; f.life -= dt; }
    floats = floats.filter((f) => f.life > 0);
    const sf = warp && warp.sw ? warp.sw.stars : 1; // passage vers le monde 5 : elles s'arrêtent presque, reculent, repartent
    for (const s of stars) {
      s.y += s.speed * sf * dt / H;
      if (s.y > 1) { s.y -= 1; s.x = Math.random(); } else if (s.y < 0) { s.y += 1; s.x = Math.random(); }
    }
    for (const p of particles) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 0.96; p.vy *= 0.96;
      p.life -= dt;
    }
    particles = particles.filter((p) => p.life > 0);
    for (const p of pops) p.life -= dt;
    pops = pops.filter((p) => p.life > 0);
    for (const r of rings) { r.life -= dt; r.r += (r.max - r.r) * Math.min(1, dt * 20); }
    rings = rings.filter((r) => r.life > 0);
    for (const l of lines) l.life -= dt;
    lines = lines.filter((l) => l.life > 0);
    shake = Math.max(0, shake - 40 * dt);
    if (toast && (toast.t -= dt) <= 0) toast = null;
    if (hangarFlash && (hangarFlash.t -= dt) <= 0) hangarFlash = null;

    if (state === 'briefing') { updateBrief(dt); return; }
    if (state === 'gameover') {
      if (debriefWait > 0 && (debriefWait -= dt) <= 0) { openBrief('retour'); return; }
      gameoverDelay -= dt;
      for (const e of enemies) moveEnemy(e, dt * 0.3);
      return;
    }
    if (state === 'levelup') {
      levelupDelay -= dt;
      return;
    }
    if (state !== 'playing') return;
    if (exchangeDue) { exchangeDue = false; openExchange(); if (!exchangeMode) saveResume(); return; } // reprise : échange d'après boss pas encore joué
    if (pendingLevelUps > 0) { openLevelUp(); return; }
    probeResume();

    runTime += dt;
    if (warp) { updateWarp(dt); return; }
    // Traînée du réacteur
    if (Math.random() < 0.8) {
      particles.push({ x: player.x + rand(-2, 2), y: player.y + exhaustY(), vx: rand(-15, 15), vy: rand(70, 130), life: 0.28, max: 0.3, color: Math.random() < 0.5 ? '#ff9d3a' : '#ffd166', size: rand(1.5, 2.6) });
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
    if (defeatBanner && (defeatBanner.t -= dt) <= 0) defeatBanner = null;
    if (bossWarning > 0) {
      bossWarning -= dt;
      if (bossWarning <= 0) spawnBoss(bossKind);
    }
    if (spawnQueue.length) {
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        const next = spawnQueue.shift();
        if (next.formation === 'V') spawnFormationV();
        else if (next.formation === 'G') { const cx = spawnFormationV(); spawnEnemy('gardien', cx, -80); }
        else if (next.type === 'mineur') spawnMineur();
        else if (next.type === 'lamproie') spawnLamproie();
        else if (next.type === 'banc') spawnBanc();
        else if (next.type === 'ice') spawnIceGroup();
        else if (next.type === 'berger') { if (enemies.some((o) => o.type === 'berger' && !o.dead)) spawnIceGroup(); else spawnBerger(); } // un seul Berger à la fois
        else spawnEnemy(next.type);
        spawnTimer = spawnQueue.length ? spawnQueue[0].delay : 0;
      }
    } else if (enemies.length === 0 && bossWarning <= 0) {
      if (nextWaveTimer <= 0) nextWaveTimer = Math.max(1.2, defeatBanner ? defeatBanner.t : 0);
      nextWaveTimer -= dt;
      if (nextWaveTimer <= 0) {
        score += wave * 20;
        runCredits += 3 + wave;
        if (wave === OURO_WAVE) { if (fin) { nextWaveTimer = 1; return; } endRun(BETA_CAUSE); return; } // l'Ouroboros vaincu : la cinématique de fin finit la partie (finEnd)
        if (wave === BETA_LAST_WAVE) { save.mbeat = { ...save.mbeat, [player.model]: true }; startWarp(5); return; } // fin de la bêta après le boss du monde 4 : le passage vers le monde 5 (la géante avalée), puis la fin
        if (wave % 5 === 0) {
          // Après chaque boss et mini-boss (toutes les 5 vagues)
          const msgs = [];
          if (player.shieldLvl > 0 && player.shieldCharges < player.shieldLvl) {
            player.shieldCharges = player.shieldLvl;
            msgs.push('Bouclier rechargé');
          }
          const heal = wave % 10 === 0 ? runDiff.healBoss || 0 : runDiff.healMini || 0; // poussette : réparation après chaque boss
          if (heal && player.hp < player.maxHp) {
            const before = player.hp;
            player.hp = Math.min(player.maxHp, player.hp + heal);
            msgs.push(`Réparation : +${player.hp - before} PV`);
          }
          if (shipLvl('nanobots') && player.hp < player.maxHp) {
            player.hp += 1;
            msgs.push('Nanorobots : +1 PV');
          }
          if (msgs.length) showToast(msgs.join(' · '));
          // Après le boss d'un monde : l'échange d'abord, puis le passage vers le monde suivant.
          if (wave % 10 === 0) startWarp(worldOf(wave + 1));
          else startWave(wave + 1);
          openExchange(); // l'échange, seulement après les boss
          saveResume(wave % 10 === 0 ? wave + 1 : wave); // reprise : vague suivante (sans l'animation du passage), échange compris
          return;
        }
        startWave(wave + 1);
      }
    }

    for (const b of bullets) { b.x += b.vx * dt; b.y += b.vy * dt; if (ribs.length && ribBlocks(b.x, b.y)) { b.dead = true; explode(b.x, b.y + 4, '#e6dcc2', 2, 60); } }
    // Tirs ennemis : figés par la Stase, ralentis dans les zones de givre
    stasis = Math.max(0, stasis - dt);
    const halo = famOf('shield') === 'glace' ? haloR(player.slots.shield) : 0;
    const shotK = runDiff.shot; // niveau 1 : tirs ennemis deux fois moins rapides
    for (const b of enemyBullets) {
      b.slowed = stasis > 0 ? 0 : fields.some((f) => f.fam === 'glace' && (b.x - f.x) ** 2 + (b.y - f.y) ** 2 < f.r * f.r) ? 0.4
        : halo && dist2(b, player) < halo * halo ? 0.55 : 1; // halo de la Stase
      if (b.chill > 0) { b.chill -= dt; b.slowed = Math.min(b.slowed, 0.4); } // Onde de froid
      if (b.nova) moveNovaBullet(b, dt * b.slowed * shotK);
      else if (b.path) moveBloc(b, dt * b.slowed * shotK);
      else if (b.pend) { /* Boulet : la Broyeuse le mène au bout de son câble */ }
      else if (b.grav) { // Frondeur : courbé par le trou noir (même pas de temps que l'annonce, à l'échelle près)
        const [gx, gy] = bh4World(), G = gravK(), lim = BH4.r[stage4()] * 2 + 4;
        b.acc = (b.acc || 0) + dt * b.slowed * shotK; // pas fixe de 1/60 s : le tir suit exactement la courbe annoncée
        while (b.acc >= 1 / 60 && !b.dead) { b.acc -= 1 / 60; if (gravStep(b, 1 / 60, gx, gy, G) < lim) b.dead = true; }
      } else { b.x += b.vx * dt * b.slowed * shotK; b.y += b.vy * dt * b.slowed * shotK; }
      if (ribs.length && ribBlocks(b.x, b.y)) { b.dead = true; explode(b.x, b.y - 4, '#e6dcc2', 2, 60); }
      if (vapors.length && vapors.some((v) => (b.x - v.x) ** 2 + (b.y - v.y) ** 2 < v.r * v.r)) { b.dead = true; explode(b.x, b.y, '#e8f0ff', 3, 50); }
    }
    updateSchools(dt);
    // Givre : −15 % de vitesse par cumul (−5 % pour les boss), gel = immobile et sans tir
    // Zéro absolu : ennemis et boss figés (leurs tirs déjà lancés continuent)
    if (ouro && ouro.gone > 0) ouro.gone = Math.min(1, ouro.gone + dt / 1.5); // l'Ouroboros vaincu s'efface
    if (fin) finStep(dt);
    for (const e of enemies) moveEnemy(e, superFx.zero > 0 || e.frozen > 0 ? 0 : dt * (1 - (e.boss ? 0.05 : 0.15) * e.frost));
    updateRocks(dt);
    updateRibs(dt);
    updateFlesh(dt);
    if (worldOf(wave) === 4) updateIce4(dt);
    if (threats.length || tShots.length || threatPlan.length || threatAuto || impacts4.length || divers4.length) { updateThreats(dt); if (state !== 'playing') return; }
    if (bench) {
      bench.t += dt; bench.invT -= dt;
      for (const b of enemyBullets) if (!b.bc) { b.bc = 1; bench.shots++; }
      if (bench.auto && player) botStep(dt);
    }
    // Boucliers des Gardiens
    for (const e of enemies) { e.guarded = false; if (e.guardHit > 0) e.guardHit -= dt; }
    for (const g of enemies) if (g.type === 'gardien' && !g.dead) for (const o of g.links) if (!o.dead) o.guarded = true;
    for (const p of enemies) if (p.type === 'pince' && !p.dead && p.owner) p.owner.guarded = true; // Cuirassé en surcharge
    for (const b of enemies) if (b.pattern === 'torchere' && !b.dead && !torchOpen(b)) b.guarded = true; // Torchère : cœur fermé hors aspiration

    // Minuteurs des effets d'état
    for (const e of enemies) {
      if (e.frostT > 0 && (e.frostT -= dt) <= 0) e.frost = 0;
      if (e.frozen > 0) e.frozen -= dt;
      if (e.fisT > 0 && (e.fisT -= dt) <= 0) e.fis = 0;
      if (e.relayCd > 0) e.relayCd -= dt;
      if (e.prismCd > 0) e.prismCd -= dt;
      if (!e.dead && e.frost > 0 && Math.random() < dt * 6) particles.push({ x: e.x + rand(-e.r, e.r), y: e.y + rand(-e.r, e.r), vx: 0, vy: 15, life: 0.4, max: 0.4, color: '#bff6ff', size: 2 });
    }
    // Brûlure
    for (const e of enemies) {
      if (e.dead || e.burn <= 0 || e.guarded) continue;
      e.burn -= dt;
      e.hp -= e.burnDps * dt * takenMult(e);
      if (Math.random() < dt * 12) particles.push({ x: e.x + rand(-e.r, e.r), y: e.y + rand(-e.r, e.r), vx: rand(-10, 10), vy: rand(-50, -20), life: 0.4, max: 0.4, color: '#ff8c42', size: 2.5 });
      if (e.hp <= 0) killEnemy(e);
    }

    updateGraze(dt);
    if (!(ouro && ouro.hz)) { updateWeapons(dt); updateDuosSupers(dt); } // dans l'horizon, le vaisseau tire son double trait (hzStep)

    // Tirs du joueur → ennemis (effet de la famille, perforation du Laser)
    for (const b of bullets) {
      if (b.dead) continue;
      for (const e of enemies) {
        if (e.dead || e.hidden || b.hits.has(e) || !hit(b, e)) continue;
        if (e.type === 'nautile' && e.open < 0.5) { nautileReflect(e, b); b.dead = true; break; }
        b.hits.add(e);
        damageEnemy(e, b.dmg);
        bulletEffect(b, e);
        if (!e.boss && e.type !== 'asteroid' && !e.guarded && !(e.frozen > 0)) e.y -= e.type === 'gunner' ? 0.5 : 2.5; // léger recul
        explode(b.x, b.y, '#ffffff', 3, 90);
        if (b.pierce > 0) {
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
      if (e.type === 'mine') { e.dead = true; explode(e.x, e.y, '#ffe14d', 8, 120); } // percutée : pas de souffle
      else if (e.type !== 'gunner' && e.type !== 'asteroid' && e.type !== 'glacon' && e.type !== 'berger' && e.type !== 'module4' && !e.boss) killEnemy(e); // un module de la Torchère se percute comme le boss : le vaisseau prend le coup, le module reste
      damagePlayer(e.name || e.def.name);
      if (state !== 'playing') return;
    }
    updateHazards(dt);
    if (state !== 'playing') return;
    updateBossFx(dt);
    if (state !== 'playing') return;
    // Tirs ennemis → joueur
    for (const b of enemyBullets) {
      if (b.dead || !hit(b, player)) continue;
      if (player.inv > 0) continue;
      if (!b.solid) b.dead = true; // le bloc de la Broyeuse est indestructible : il continue sa course
      damagePlayer(b.source);
      if (state !== 'playing') return;
    }

    updateGems(dt);

    const inside = (b) => !b.dead && b.y > -20 && b.y < H + 20 && b.x > -20 && b.x < W + 20;
    bullets = bullets.filter(inside);
    enemyBullets = enemyBullets.filter(inside);
    if (bench) for (const e of enemies) if (e.dead && !e.bc && !e.boss) {
      e.bc = 1;
      if (e.killed) { bench.kills++; bench.hpKilled += e.maxHp; bench.kil[e.type] = (bench.kil[e.type] || 0) + 1; }
      else { bench.escaped++; bench.hpEscaped += e.maxHp; bench.esc[e.type] = (bench.esc[e.type] || 0) + 1; }
    }
    enemies = enemies.filter((e) => !e.dead);
  }

  // ---------------------------------------------------------------------------
  // Rendu
  // ---------------------------------------------------------------------------
  // Direction (-1, 0 ou 1 sur chaque axe) vers le joueur : sert aux yeux qui le suivent.
  function lookDir(x, y) {
    if (!player) return [0, 1];
    const dx = player.x - x, dy = player.y - y, d = Math.hypot(dx, dy) || 1;
    return [clamp(Math.round(dx / d * 1.4), -1, 1), clamp(Math.round(dy / d * 1.4), -1, 1)];
  }

  // Lance, le vaisseau du joueur : double réacteur qui crachote, feux d'aile qui clignotent.
  function drawLance(x, y, k = 1, alpha = 1, name = 'lance') { // name : sprite du skin de Gagarine Y-1
    if (k === 1 && name === 'lance' && hdDraw('gagarine', Math.floor(performance.now() / 70) % 3, x / 2, y / 2, alpha)) return;
    fx.globalAlpha = alpha;
    const s = sprite(name);
    const ox = Math.round(x / 2 - s.width * k / 2), oy = Math.round(y / 2 - s.height * k / 2);
    paintShip(fx, name, ox, oy, k); // réacteurs et feux : SHIP_FX
    fx.globalAlpha = 1;
  }

  // Essaim (drone) : ailes qui battent, un gros œil qui suit le joueur et cligne parfois.
  function drawEssaim(e, variant) {
    if (hdDraw(e.armored === 'ambre' ? 'essaim_ambre' : e.armored ? 'essaim_violet' : 'essaim', e.t % 3.4 < 0.13 ? 2 : Math.floor(e.t * 9) % 2, e.x / 2, e.y / 2, 1, variant)) return;
    const s = sprite(Math.floor(e.t * 9) % 2 ? 'essaimA' : 'essaimB', variant || e.armored || '');
    const [ox, oy] = blit(s, e.x, e.y);
    if (variant === 'flash') return;
    if (e.t % 3.4 < 0.13) {
      fx.fillStyle = variant === 'burn' ? NP.o : e.armored === 'ambre' ? NP.a : e.armored ? NP.v : NP.r;
      fx.fillRect(ox + 4, oy + 6, 5, 4);
      fx.fillStyle = NP.p;
      fx.fillRect(ox + 4, oy + 8, 5, 1);
    } else {
      const [dx, dy] = lookDir(e.x, e.y);
      fx.fillStyle = NP.k;
      fx.fillRect(ox + 6 + dx, oy + 7 + dy, 1, 2);
    }
  }

  // Frelon (kamikaze) : yeux en colère, flammes dentelées, il tremble de nervosité.
  function drawFrelon(e, variant) {
    const jitter = Math.random() < 0.3 ? (Math.random() < 0.5 ? -2 : 2) : 0;
    if (hdDraw('frelon', Math.floor(Math.random() * 3), (e.x + jitter) / 2, e.y / 2, 1, variant)) return;
    const [ox, oy] = blit(sprite('frelon', variant), e.x + jitter, e.y);
    for (let i = 0; i < 4; i++) {
      fx.fillStyle = i < 2 ? NP.y : NP.o;
      fx.fillRect(ox + 4 + Math.floor(Math.random() * 3), oy - 1 - i - Math.floor(Math.random() * 2), 1, 1);
    }
  }

  // Sentinelle (tourelle) : l'iris vise le joueur ; pendant la charge, la paupière s'ouvre
  // et un laser pointillé montre la ligne de tir.
  function drawSentinelle(e, variant) {
    const charging = e.charge > 0;
    if (charging && player && variant !== 'flash') {
      const late = e.charge < 0.2;
      pxLine(e.x / 2, e.y / 2, player.x / 2, player.y / 2, late ? NP.m : NP.M, 2, Math.floor(performance.now() / 50));
    }
    const s = sprite('sentinelle', variant);
    if (hdDraw('sentinelle', charging ? 4 : Math.floor(e.t * 6) % 4, e.x / 2, e.y / 2, 1, variant)) {
      const ox = Math.round(e.x / 2 - s.width / 2), oy = Math.round(e.y / 2 - s.height / 2);
      e.barAt = [ox, oy - 3, 15];
      if (e.hp < e.maxHp) { fx.fillStyle = NP.d; fx.fillRect(ox, oy - 3, 15, 1); fx.fillStyle = NP.v; fx.fillRect(ox, oy - 3, Math.max(0, Math.round(15 * e.hp / e.maxHp)), 1); }
      return;
    }
    const [ox, oy] = blit(s, e.x, e.y);
    if (variant !== 'flash') {
      if (charging) { fx.fillStyle = '#ffffff'; fx.fillRect(ox + 5, oy + 4, 5, 2); }
      const [dx, dy] = lookDir(e.x, e.y);
      const cx = ox + 7 + dx, cy = oy + 7 + dy;
      const inEye = (x, y) => {
        const i = x - ox, j = y - oy;
        return (j >= 6 && j <= 8 && i >= 5 && i <= 9) || (j === 9 && i >= 6 && i <= 8) || (charging && j >= 4 && j <= 5 && i >= 5 && i <= 9);
      };
      fx.fillStyle = charging && Math.floor(performance.now() / 70) % 2 ? NP.y : NP.m;
      for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) if (inEye(x, y)) fx.fillRect(x, y, 1, 1);
      fx.fillStyle = NP.k;
      fx.fillRect(cx, cy, 1, 1);
      // reflet qui tourne sur l'anneau blindé
      const a = e.t * 2.2;
      fx.fillStyle = '#ffffff';
      fx.fillRect(Math.round(ox + 7 + Math.cos(a) * 7), Math.round(oy + 7 + Math.sin(a) * 7), 1, 1);
    }
    e.barAt = [ox, oy - 3, 15];
    if (e.hp < e.maxHp) {
      fx.fillStyle = NP.d;
      fx.fillRect(ox, oy - 3, 15, 1);
      fx.fillStyle = NP.v;
      fx.fillRect(ox, oy - 3, Math.max(0, Math.round(15 * e.hp / e.maxHp)), 1);
    }
  }

  function mixWhite(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => Math.round(v + (255 - v) * k);
    return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
  }

  // ----- Boss conçus un par un (néon pixel) -----
  function bossCtx(e) {
    const h = hazards.find((z) => z.owner === e);
    return {
      x: e.x / 2, y: e.y / 2, t: e.t, rage: raging(e), flash: e.flash > 0.05,
      tele: !!(h && h.warn > 0), warnP: h && h.warn > 0 ? 1 - h.warn / h.warnMax : 0, firing: !!(h && h.warn <= 0), hz: h,
    };
  }
  const P1 = (x, y, c) => { fx.fillStyle = c; fx.fillRect(Math.round(x), Math.round(y), 1, 1); };
  const tint = (s) => (c) => (s.flash ? mixWhite(c, 0.55) : c);

  // Méduse (mini-boss I, rayon vertical) : somnolente au repos ; pour viser, elle ouvre l'œil
  // et ses tentacules extérieurs s'écartent jusqu'aux bords exacts de la colonne.
  function drawMeduse(e) {
    const s = bossCtx(e), { x, y, t } = s, col = tint(s);
    if (hdDraw('meduse', s.tele || s.firing || s.rage ? 6 : Math.floor(t * 8) % 6, x, y, 1, s.flash ? 'flash' : '')) {
      if (s.tele) pxEllipse(x, y + 3, 1 + s.warnP * 2.5, 1 + s.warnP * 1.5, '#ffffff');
      return;
    }
    const pink = s.rage ? '#ff2a4a' : '#ff4fa3';
    const align = e.phase === 'align';
    const colHalf = (s.hz ? s.hz.w : (s.rage ? 96 : 76)) / 4;
    const spread = s.firing ? 1 : s.tele ? Math.min(1, s.warnP * 1.6) : align ? 0.2 : 0;
    const roots = [-10, -6, -2, 2, 6, 10];
    roots.forEach((rx, i) => {
      const outer = i === 0 || i === 5, side = rx < 0 ? -1 : 1;
      const len = outer ? 17 : 11 + (i % 2) * 3;
      for (let k = 0; k < len; k++) {
        const f = k / len;
        let dx = Math.sin(t * (s.rage ? 7 : 3) + i * 1.3 + k * 0.45) * f * (s.rage ? 3 : 2);
        if (outer) dx = dx * (1 - spread) + side * (colHalf - Math.abs(rx)) * Math.min(1, f * 1.6) * spread;
        else dx = dx * (1 - spread) - side * f * 3 * spread;
        const tip = k >= len - 2;
        const c = tip ? (s.tele || s.firing ? '#ffffff' : '#ffd1ea') : (k % 3 === 2 ? '#a0206a' : pink);
        P1(x + rx + dx, y + 2 + k * (outer && spread > 0 ? 1 - 0.35 * spread : 1), col(c));
      }
    });
    // Cloche
    const hwOf = (dy) => (dy < -12 ? -1 : Math.floor(13 * Math.sqrt(Math.max(0, 1 - (dy / 12.5) ** 2))));
    for (let dy = -12; dy <= 0; dy++) {
      const hw = hwOf(dy), up = hwOf(dy - 1);
      for (let dx = -hw; dx <= hw; dx++) {
        const edge = Math.abs(dx) === hw || Math.abs(dx) > up;
        const shade = (dx + 13) / 26 * 0.55 + (dy + 12) / 12 * 0.45;
        const c = edge ? pink : (BAYER[(dy + 16) & 3][(dx + 16) & 3] / 16 > shade ? '#7a1850' : '#3a0a26');
        P1(x + dx, y + dy, col(c));
      }
    }
    [[-7, -10], [-9, -8], [-10, -6]].forEach(([a, b]) => P1(x + a, y + b, col('#ffd1ea')));
    // Volants du bord
    for (let dx = -13; dx <= 13; dx++) P1(x + dx, y + 1 + (((dx + 40 + Math.floor(t * 6)) % 4) < 2 ? 0 : 1), col(dx % 2 ? pink : '#ffd1ea'));
    // Œil : endormi au repos, grand ouvert quand il vise
    const open = s.tele || s.firing || s.rage ? 1 : align ? 0.75 : 0.4;
    const ex = x, ey = y - 5;
    const [lx, ly] = lookDir(e.x, e.y);
    for (let dy = -2; dy <= 2; dy++) {
      const hw = [2, 3, 4, 3, 2][dy + 2];
      const lid = dy < -2 + Math.round((1 - open) * 4);
      for (let dx = -hw; dx <= hw; dx++) P1(ex + dx, ey + dy, col(lid ? '#7a1850' : s.firing ? '#ffffff' : '#ffe9f4'));
    }
    if (!s.firing) {
      const pxx = ex + lx * 2, pyy = ey + Math.max(-2 + Math.round((1 - open) * 4), ly);
      if (s.rage) { fx.fillStyle = col('#ff2a4a'); fx.fillRect(Math.round(pxx) - 1, Math.round(pyy) - 1, 3, 3); }
      fx.fillStyle = NP.k; fx.fillRect(Math.round(pxx), Math.round(pyy), s.tele ? 1 : 2, s.tele ? 1 : 2);
    }
    if (s.rage) [[-6, -9], [-5, -8], [-4, -8], [6, -9], [5, -8], [4, -8]].forEach(([a, b]) => P1(x + a, y + b, col('#ffffff')));
    if (s.tele) pxEllipse(x, y + 3, 1 + s.warnP * 2.5, 1 + s.warnP * 1.5, '#ffffff');
  }

  // Cuirassé (boss I, barrage) : visage de fer aux sourcils froncés ; les canons de flanc pivotent
  // vers les bords pour annoncer le barrage, la mâchoire s'ouvre pour les tirs en éventail.
  function drawCuirasse(e) {
    const s = bossCtx(e), { x, y, t } = s, col = tint(s);
    const amber = '#ffb340', dark = '#3a1c06', seam = '#a8661a';
    // Réacteurs (vers le haut)
    for (const ex of [-8, 8]) for (let i = 0; i < 2 + Math.floor(Math.random() * 3); i++) P1(x + ex, y - 13 - i, ['#ffffff', NP.y, NP.o, NP.O][i]);
    { // graphismes HD : canons tournés pendant l'annonce du barrage, bouche ouverte pour les éventails
      const turned = s.firing || (s.tele && s.warnP > 0.25), cd = s.rage ? 1.3 : 1.8, open = e.shotCd > cd - 0.3 || e.shotCd < 0.15;
      if (hdDraw('cuirasse', (turned ? 1 : 0) + (open ? 2 : 0) + (s.rage ? 4 : 0), x, y, 1, s.flash ? 'flash' : '')) {
        for (const side of [-1, 1]) {
          const tx = x + side * 28, ty = y + 2;
          if (s.tele) pxEllipse(tx, ty, s.warnP * 2, s.warnP * 2, s.warnP > 0.6 && Math.floor(t * 20) % 2 ? '#ffffff' : NP.y);
          if (s.firing) pxEllipse(tx, ty, 3, 3, '#ffffff');
        }
        return;
      }
    }
    const hull = [[-23, -4], [-15, -12], [15, -12], [23, -4], [19, 7], [7, 13], [-7, 13], [-19, 7]].map(([a, b]) => [x + a, y + b]);
    pxFillPoly(hull, col(dark));
    for (let dy = -11; dy <= 0; dy++) for (let dx = -20; dx <= 20; dx++) if (BAYER[(dy + 16) & 3][(dx + 16) & 3] < 4 - dy / 4) P1(x + dx, y + dy, col('#5a2e0a'));
    pxLine(x - 18, y + 4, x + 18, y + 4, col(seam));
    pxLine(x - 10, y - 11, x - 10, y + 4, col(seam)); pxLine(x + 10, y - 11, x + 10, y + 4, col(seam));
    for (const rx of [-16, -13, 13, 16]) P1(x + rx, y - 3, col(amber));
    pxPoly(hull, col(s.rage && Math.floor(t * 8) % 2 ? '#ff2a4a' : amber));
    // Visière et yeux
    fx.fillStyle = NP.k; fx.fillRect(Math.round(x - 11), Math.round(y - 8), 23, 6);
    const [lx, ly] = lookDir(e.x, e.y);
    const look = s.tele ? [0, 1] : [lx, ly];
    for (const sx of [-5, 5]) {
      fx.fillStyle = col(s.rage ? '#ff2a4a' : '#ffe0b0'); fx.fillRect(Math.round(x + sx - 2), Math.round(y - 7), 5, 4);
      fx.fillStyle = s.rage ? '#ffffff' : '#2a1400'; fx.fillRect(Math.round(x + sx - 1 + look[0]), Math.round(y - 6 + Math.max(0, look[1])), 2, 2);
    }
    // Sourcils : froncés, plus bas en rage
    const b = s.rage ? 1 : 0;
    pxLine(x - 12, y - 10 + b, x - 2, y - 7 + b, col(amber)); pxLine(x - 12, y - 9 + b, x - 3, y - 7 + b, col(amber));
    pxLine(x + 12, y - 10 + b, x + 2, y - 7 + b, col(amber)); pxLine(x + 12, y - 9 + b, x + 3, y - 7 + b, col(amber));
    // Mâchoire : s'ouvre au moment des tirs en éventail
    const cd = s.rage ? 1.3 : 1.8, mouth = e.shotCd > cd - 0.3 || e.shotCd < 0.15;
    if (mouth) { pxEllipse(x, y + 8, 4, 2, '#ffffff'); fx.fillStyle = NP.y; fx.fillRect(Math.round(x - 5), Math.round(y + 6), 11, 1); }
    else for (const gx of [-4, -2, 0, 2, 4]) { fx.fillStyle = col(gx % 4 ? seam : amber); fx.fillRect(Math.round(x + gx), Math.round(y + 6), 1, 4); }
    // Canons de flanc : vers le bas au repos, pivotent vers l'extérieur pendant l'annonce du barrage
    const turn = s.firing ? 1 : s.tele ? Math.min(1, s.warnP * 2) : 0;
    for (const side of [-1, 1]) {
      const bx = x + side * 21, by = y + 2, a = Math.PI / 2 * (1 - turn);
      const ux = Math.cos(a) * side, uy = Math.sin(a), rec = s.firing ? -1.5 : 0;
      const L = 6;
      for (let k = 0; k <= L; k++) { const cx = bx + ux * (k + rec), cy = by + uy * (k + rec); P1(cx, cy, col('#ffe0b0')); P1(cx - Math.abs(uy), cy - Math.abs(ux), col(amber)); P1(cx + Math.abs(uy), cy + Math.abs(ux), col(seam)); }
      pxEllipse(bx, by, 3, 3, col(amber)); pxEllipse(bx, by, 1, 1, col(dark));
      const tx = bx + ux * (L + 1 + rec), ty = by + uy * (L + 1 + rec);
      if (s.tele) pxEllipse(tx, ty, s.warnP * 2, s.warnP * 2, s.warnP > 0.6 && Math.floor(t * 20) % 2 ? '#ffffff' : NP.y);
      if (s.firing) pxEllipse(tx, ty, 3, 3, '#ffffff');
    }
    if (s.rage) {
      pxLine(x - 17, y - 2, x - 13, y + 2, '#ff2a4a'); pxLine(x - 13, y + 2, x - 15, y + 6, '#ff2a4a');
      for (let i = 0; i < 4; i++) { const k = (t * 0.8 + i * 0.25) % 1; P1(x - 15 + Math.sin(i * 3 + t) * 2, y - 2 - k * 14, `rgba(150,140,160,${1 - k})`); }
    }
  }


  // ----- Boss des mondes 2 et 3 (néon pixel) -----
  // Tisseuse : araignée vert néon, six yeux qui vous suivent, sablier sur l'abdomen.
  // En alerte, les deux pattes avant se lèvent et la soie part des crochets vers le fil.
  function drawTisseuse(e) {
    const s = bossCtx(e), { x, y, t } = s, col = tint(s);
    const lime = NP.g, dark = '#0b2414', mid = '#17472a';
    const mark = s.rage ? (Math.floor(t * 6) % 2 ? '#ffffff' : '#ff2a4a') : '#ff3d6e';
    const lift = s.firing ? 1 : s.tele ? Math.min(1, s.warnP * 2) : 0;
    // Soie : des crochets vers chaque fil (pointillés pendant l'annonce, tendue pendant le tir)
    for (const h of hazards) {
      if (h.owner !== e) continue;
      const c = Math.cos(h.a), sn = Math.sin(h.a);
      const k = (e.x - h.x0) * c + (e.y - h.y0) * sn;
      const qx = (h.x0 + c * k) / 2, qy = (h.y0 + sn * k) / 2;
      if (h.warn > 0) pxLine(x, y + 11, qx, qy, '#ffffff', 2, Math.floor(t * 20));
      else { fx.globalAlpha = 0.6; pxLine(x, y + 11, qx, qy, lime); fx.globalAlpha = 1; }
    }
    // Pattes : 4 de chaque côté (de l'arrière, en haut, vers l'avant, en bas)
    const LEGS = [[[5, -1], [12, -9], [16, -15]], [[6, 2], [15, -3], [19, 1]], [[6, 5], [15, 7], [19, 12]], [[5, 8], [11, 14], [13, 21]]];
    for (const sd of [-1, 1]) LEGS.forEach(([r, k, f], i) => {
      const wig = Math.sin(t * (s.rage ? 13 : 6) + i * 1.7 + (sd > 0 ? 1.3 : 0)) * (s.rage ? 1.6 : 1);
      let kx = k[0], ky = k[1] + wig * 0.5, fx_ = f[0], fy = f[1] + wig;
      if (i === 3) { kx += (9 - kx) * lift; ky += (17 - ky) * lift; fx_ += (3 - fx_) * lift; fy += (23 - fy) * lift; }
      pxLine(x + sd * r[0], y + r[1], x + sd * kx, y + ky, col(lime));
      pxLine(x + sd * r[0], y + r[1] + 1, x + sd * kx, y + ky + 1, col(NP.G));
      pxLine(x + sd * kx, y + ky, x + sd * fx_, y + fy, col(lime));
      P1(x + sd * kx, y + ky, col('#ffffff'));
      if (i === 3 && lift > 0.5) P1(x + sd * fx_, y + fy, '#ffffff');
    });
    // Abdomen (en haut) : contour néon, trame, sablier ; filières au sommet
    pxEllipse(x, y - 7, 10, 8.5, col(lime));
    pxEllipse(x, y - 7, 9, 7.5, col(mid));
    [[-5, -12], [-6, -11], [-7, -10], [-4, -12], [-7, -9]].forEach(([a, b]) => P1(x + a, y + b, col('#3f9a5e'))); // reflet
    // Sablier rouge, comme les veuves noires (blanc clignotant en rage)
    pxFillPoly([[x - 2, y - 11], [x + 3, y - 11], [x + 0.5, y - 7.5]], col(mark));
    pxFillPoly([[x - 2, y - 4], [x + 3, y - 4], [x + 0.5, y - 7.5]], col(mark));
    P1(x, y - 16, col('#ffffff')); P1(x - 1, y - 16, col(lime)); P1(x + 1, y - 16, col(lime));
    // Céphalothorax (en bas) et yeux
    pxEllipse(x, y + 5, 6.5, 5.5, col(lime));
    pxEllipse(x, y + 5, 5.5, 4.5, col(dark));
    const [lx, ly] = lookDir(e.x, e.y);
    const eye = s.rage ? '#ff2a4a' : '#ffffff';
    for (const sx of [-2, 2]) {
      fx.fillStyle = col(eye); fx.fillRect(Math.round(x + sx - 1), Math.round(y + 4), 3, 3);
      fx.fillStyle = s.rage ? '#ffffff' : NP.k;
      fx.fillRect(Math.round(x + sx + (s.tele ? 0 : lx)), Math.round(y + 5 + (s.tele ? 0 : ly)), 1, 1);
    }
    const blink = Math.floor(t * 2.3) % 7 === 0;
    for (const [a, b] of [[-4, 2], [4, 2], [-5, 5], [5, 5]]) P1(x + a, y + b, col(s.tele || s.firing ? '#ffffff' : blink ? mid : eye));
    // Crochets : s'écartent pendant l'annonce, blancs pendant le tir
    const open = s.tele || s.firing ? 1 : 0;
    const fang = s.tele || s.firing ? '#ffffff' : lime;
    for (const sd of [-1, 1]) { P1(x + sd * (2 + open), y + 10, col(fang)); P1(x + sd * (1 + open), y + 11, col(fang)); }
    if (s.tele) pxEllipse(x, y + 11, 0.5 + s.warnP * 1.5, 0.5 + s.warnP * 1.5, '#ffffff');
  }

  // Squale : requin bleu électrique vu de dessus, nez vers le vaisseau. Dessiné dans une petite
  // image puis tourné dans le sens de la charge (au pas de 1/16 de tour, pour garder des pixels nets).
  const sqC = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (sqC) { sqC.width = 40; sqC.height = 46; }
  // Ombre du Squale quand il repasse au-dessus du vaisseau : sa silhouette agrandie et floue,
  // posée sur le fond (sous les tirs, qui restent lisibles).
  const sqShade = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (sqShade) { sqShade.width = 40; sqShade.height = 46; }
  function drawSqualeShade() {
    for (const e of enemies) {
      const sh = e.shade;
      if (!sh || sh.t >= sh.dur) continue;
      const g = sqShade.getContext('2d');
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, 40, 46);
      g.drawImage(sqC, 0, 0);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = '#000000'; g.fillRect(0, 0, 40, 46);
      const k = sh.t / sh.dur, x = (sh.x0 + (sh.x1 - sh.x0) * k) / 2, y = (sh.y0 + (sh.y1 - sh.y0) * k) / 2;
      const sc = SHADE_SIZE / 2 / 23 * (1 + 0.08 * Math.sin(k * Math.PI)); // plus grande au plus près
      const fade = Math.min(1, sh.t / 0.12);
      bx.save();
      bx.imageSmoothingEnabled = true;
      bx.translate(x, y); bx.rotate(sh.a - Math.PI / 2 + Math.sin(sh.t * 9) * 0.05); bx.scale(sc, sc);
      for (const [ox, oy, a] of [[0, 0, 0.42], [-1, 0, 0.12], [1, 0, 0.12], [0, -1, 0.12], [0, 1, 0.12]]) {
        bx.globalAlpha = a * fade; bx.drawImage(sqShade, -20 + ox * 0.8, -22 + oy * 0.8);
      }
      bx.restore();
    }
  }
  function drawSquale(e) {
    const s = bossCtx(e), { x, y, t } = s, col = tint(s);
    const g = sqC.getContext('2d');
    g.clearRect(0, 0, 40, 46);
    const cx = 20, cy = 22;
    const Q = (u, v, c) => { g.fillStyle = c; g.fillRect(Math.round(cx + u), Math.round(cy + v), 1, 1); };
    const aim = e.phase === 'aim', dash = e.phase === 'dash';
    const edge = col(s.rage && Math.floor(t * 8) % 2 ? '#ff3fa4' : '#7fa4ff');
    const base = col('#0f2260'), light = col('#2a4fb8');
    // Queue fourchue qui fouette (vite en alerte et en charge)
    const sw = Math.sin(t * (aim || dash ? 22 : 7)) * (aim ? 0.15 : 0.3);
    for (let k = 0; k < 7; k++) for (const sd of [-1, 1]) {
      const u = sd * (1 + k) + sw * k * 3, v = -13 - k;
      Q(u, v, k > 4 ? '#ffffff' : edge); if (k < 4) Q(u - sd, v, base);
    }
    // Nageoires pectorales
    for (const sd of [-1, 1]) {
      g.fillStyle = base;
      for (let k = 0; k <= 7; k++) for (let j = 0; j <= 7 - k; j++) Q(sd * (7 + k), 3 - k - j * 0.6, base);
      for (let k = 0; k <= 7; k++) Q(sd * (7 + k), 3 - k * 1.05, edge);
    }
    // Corps : profil fuselé, trame vers le dos, contour néon
    const hw = (v) => (v >= 6 ? Math.round(8 * Math.sqrt(Math.max(0, 1 - ((v - 6) / 11.5) ** 2))) : Math.round(2 + 6 * (v + 12) / 18));
    for (let v = -12; v <= 17; v++) {
      const w = hw(v);
      for (let u = -w; u <= w; u++) {
        const rim = Math.abs(u) === w || v === 17 || v === -12;
        Q(u, v, rim ? edge : Math.abs(u) <= Math.max(1, w * 0.4) ? light : base);
      }
    }
    for (let v = -6; v <= 6; v++) Q(0, v, col('#bcd0ff')); // arête dorsale
    for (const sd of [-1, 1]) for (const v of [4, 6, 8]) { Q(sd * 5, v, '#050a24'); Q(sd * 6, v + 1, '#050a24'); } // ouïes
    if (s.rage) [[-4, -3], [-3, -2], [-2, -1], [-5, 0], [-4, 1]].forEach(([u, v]) => Q(u, v, '#ffd0e6')); // balafre
    // Yeux : regardent le vaisseau dans le repère du requin
    const rot = Math.round((e.heading - Math.PI / 2) / (Math.PI / 8)) * (Math.PI / 8);
    let dx = player ? player.x - e.x : 0, dy = player ? player.y - e.y : 1;
    const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
    const lu = clamp(Math.round((Math.cos(rot) * dx + Math.sin(rot) * dy) * 1.4), -1, 1);
    const lv = clamp(Math.round((-Math.sin(rot) * dx + Math.cos(rot) * dy) * 1.4), -1, 1);
    for (const sd of [-1, 1]) {
      g.fillStyle = s.rage ? '#ff2a4a' : '#ffffff'; g.fillRect(cx + sd * 4 - 1, cy + 10, 3, 2);
      g.fillStyle = s.rage ? '#ffffff' : NP.k;
      g.fillRect(cx + sd * 4 + (aim ? 0 : lu), cy + 10 + (aim ? 0 : Math.max(0, lv)), 1, 1);
      if (aim || s.rage) { Q(sd * 4 - sd * 2, 9, edge); Q(sd * 4 - sd, 9 + (aim ? 1 : 0), edge); } // sourcils
    }
    // Gueule : un trait au repos, grande ouverte avec ses dents en alerte, en charge et en rage
    if (aim || dash || s.rage) {
      for (let u = -4; u <= 4; u++) for (let v = 13; v <= 16; v++) if ((u / 4.5) ** 2 + ((v - 14.5) / 2) ** 2 <= 1) Q(u, v, '#12020a');
      for (let u = -3; u <= 3; u += 2) { Q(u, 13, '#ffffff'); Q(u + 1, 16, '#ffffff'); }
    } else for (let u = -3; u <= 3; u++) Q(u, 14 + (Math.abs(u) === 3 ? -1 : 0), '#050a24');
    // Image tournée, avec des images fantômes pendant la charge
    const jx = aim ? Math.round(rand(-1, 1)) : 0;
    const put = (px, py, a) => {
      fx.save(); fx.imageSmoothingEnabled = false; fx.globalAlpha = a;
      fx.translate(Math.round(px) + jx, Math.round(py)); fx.rotate(rot); fx.drawImage(sqC, -cx, -cy);
      fx.restore();
    };
    if (dash) for (const [k, a] of [[14, 0.18], [7, 0.35]]) put(x - Math.cos(e.heading) * k, y - Math.sin(e.heading) * k, a);
    put(x, y, 1);
    if (aim) pxEllipse(x + Math.cos(e.heading) * 16, y + Math.sin(e.heading) * 16, s.warnP * 2.5, s.warnP * 2.5, s.warnP > 0.6 && Math.floor(t * 20) % 2 ? '#ffffff' : '#7fa4ff');
  }

  // Éclipse : disque noir cerclé d'une couronne de lumière et de 8 plaques qui tournent ; un œil
  // immense, mi-clos au repos. Pendant l'annonce, la couronne se resserre en anneau (totalité).
  function drawEclipse(e) {
    const s = bossCtx(e), { x, y, t } = s, col = tint(s);
    const vio = s.rage ? '#ff3fa4' : NP.v, deep = s.rage ? '#8e1438' : NP.V;
    const shrink = s.firing ? -1.4 : s.tele ? s.warnP : 0;
    // Couronne : rayons qui vacillent
    for (let k = 0; k < 56; k++) {
      const a = k * Math.PI * 2 / 56 + Math.sin(t * 0.5) * 0.05;
      const n = Math.sin(t * 7 + k * 2.3) * 0.5 + Math.sin(t * 3.1 + k * 5.1) * 0.5;
      const L = Math.max(0, (3.5 + n * 2.5 + (s.rage ? 2 : 0)) * (1 - shrink));
      for (let r = 0; r < L; r++) {
        const c = r < 1 ? '#ffffff' : r < 2.5 ? '#ecd2ff' : r < 4.5 ? vio : deep;
        P1(x + Math.cos(a) * (15 + r), y + Math.sin(a) * (15 + r), col(c));
      }
    }
    // Plaques en orbite
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 + t * (s.rage ? 0.6 : 0.25), r0 = s.rage ? 19 : 18, r1 = r0 + 5;
      const q = [[r0, a - 0.2], [r1, a - 0.14], [r1, a + 0.14], [r0, a + 0.2]].map(([r, b]) => [x + Math.cos(b) * r, y + Math.sin(b) * r]);
      pxFillPoly(q, col('#1c0f33'));
      pxPoly(q, col(s.rage && (i + Math.floor(t * 6)) % 3 === 0 ? '#ff2a4a' : vio));
      P1(x + Math.cos(a) * (r0 + 2.5), y + Math.sin(a) * (r0 + 2.5), col(s.tele || s.firing ? '#ffffff' : deep));
    }
    // Disque noir et bord : fin anneau blanc pendant l'annonce, avec sa perle (l'« anneau de diamant »)
    pxEllipse(x, y, 14, 14, '#05020c');
    pxCircle(x, y, 14, col(s.tele || s.firing ? '#ffffff' : deep));
    if (s.tele || s.firing) { const a = t * 2; pxEllipse(x + Math.cos(a) * 14, y + Math.sin(a) * 14, 1.5, 1.5, '#ffffff'); }
    // Œil
    const open = s.firing || s.tele || s.rage ? 1 : 0.45;
    const [lx, ly] = lookDir(e.x, e.y);
    const ex = x, ey = y + 1;
    const rows = [3, 5, 7, 7, 7, 5, 3];
    const lidTo = -3 + Math.round((1 - open) * 6);
    for (let dy = -3; dy <= 3; dy++) {
      const hw = rows[dy + 3];
      for (let dx = -hw; dx <= hw; dx++) P1(ex + dx, ey + dy, dy < lidTo ? col('#2a1240') : s.firing ? '#ffffff' : col('#f3e8ff'));
    }
    if (lidTo > -3) pxLine(ex - rows[lidTo + 3], ey + lidTo, ex + rows[lidTo + 3], ey + lidTo, col(vio)); // paupière
    if (!s.firing) {
      const ix = ex + lx * 2, iy = ey + Math.max(lidTo + 1, ly);
      pxEllipse(ix, iy, 2.5, Math.min(2.5, ey + 3 - lidTo), col(s.rage ? '#ff2a4a' : s.tele ? '#ffffff' : vio));
      fx.fillStyle = NP.k; fx.fillRect(Math.round(ix) - (s.tele ? 0 : 1), Math.round(iy) - (s.tele ? 0 : 1), s.tele ? 1 : 2, s.tele ? 1 : 2);
    }
    if (s.rage) [[-6, -2], [-5, -1], [6, 2], [5, 1], [-6, 2]].forEach(([a, b]) => P1(ex + a, ey + b, '#ff2a4a')); // veinules
  }

  // Lune (escorteur de l'Éclipse) : croissant pâle à l'œil endormi, qui s'ouvre et blanchit pour tirer.
  function drawLune(e, variant) {
    const x = e.x / 2, y = e.y / 2;
    const pale = variant === 'flash' ? '#ffffff' : variant === 'burn' ? NP.o : '#e8dcff';
    const side = e.x < (e.owner ? e.owner.x : W / 2) ? 1 : -1; // le creux tourné vers l'Éclipse
    for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
      if (dx * dx + dy * dy > 36) continue;
      if ((dx - side * 3.5) ** 2 + dy * dy < 22) continue;
      const rim = dx * dx + dy * dy > 25;
      P1(x + dx, y + dy, rim ? pale : (BAYER[(dy + 16) & 3][(dx + 16) & 3] < 6 ? '#9a86c8' : '#c9b8f0'));
    }
    if (variant === 'flash') return;
    const charging = e.charge > 0, ex = x - side * 3;
    if (charging) { pxEllipse(ex, y, 1.5, 1.5, '#ffffff'); P1(ex, y, NP.k); }
    else { P1(ex - 1, y, NP.V); P1(ex, y + 1, NP.V); P1(ex + 1, y, NP.V); }
    e.barAt = [Math.round(x - 7), Math.round(y - 10), 15];
    if (e.hp < e.maxHp) {
      fx.fillStyle = NP.d; fx.fillRect(Math.round(x - 7), Math.round(y - 10), 15, 1);
      fx.fillStyle = '#e8dcff'; fx.fillRect(Math.round(x - 7), Math.round(y - 10), Math.max(0, Math.round(15 * e.hp / e.maxHp)), 1);
    }
  }

  // Reine : guêpe parasite qui pond dans le Léviathan. Corps fin et anguleux, taille de guêpe, long abdomen
  // rayé recourbé, tarière qui se tend vers le bas pour pondre ses ouvrières ; ailes étroites fumées.
  // Garde le grand œil blanc des Essaims. En alerte, antennes qui clignotent ; en rage, ailes déchirées.
  function drawReine(e) {
    const s = bossCtx(e), { x, y, t } = s, col = tint(s);
    const red = NP.r, dark = '#3a0816', gold = NP.y, black = '#1a0610';
    const flap = s.tele ? 1 : (Math.floor(t * 9) % 2 ? 1 : 0);
    // Ailes étroites (deux paires), fumées, rebord rose
    for (const sd of [-1, 1]) for (const k of [0, 1]) {
      const root = [x + sd * 4, y - 3 + k * 2];
      const tip = [x + sd * (k ? 22 : 26), y + (k ? -6 : -14) + (flap ? -3 : 2)];
      const poly = [root, [tip[0] - sd * 6, tip[1] - 3], tip, [tip[0] - sd * 4, tip[1] + 3]];
      fx.globalAlpha = 0.55; pxFillPoly(poly, col('#3a1030')); fx.globalAlpha = 1;
      pxPoly(poly, col(NP.p));
      if (s.rage) P1(tip[0] - sd * 5, tip[1] + 1, '#05020c');
    }
    // Pattes fines qui pendent
    for (const sd of [-1, 1]) for (let k = 0; k < 3; k++) {
      const kx = x + sd * (5 + k * 2), ky = y + 1 + k * 2, sw = Math.sin(t * 6 + k) > 0 ? 1 : 0;
      pxLine(x + sd * 2, y + k * 2, kx, ky, col(gold));
      pxLine(kx, ky, kx + sd * 2, ky + 5 + sw, col(gold));
    }
    // Abdomen long, fin et rayé : monte puis se recourbe sur le côté, comme pour piquer
    const lay = e.layT > 0 ? 1 : 0;
    const bez = (p0, p1, p2, u) => [(1 - u) ** 2 * p0[0] + 2 * (1 - u) * u * p1[0] + u * u * p2[0], (1 - u) ** 2 * p0[1] + 2 * (1 - u) * u * p1[1] + u * u * p2[1]];
    const A = [x, y - 8], C = [x + 1, y - 25], B = [x + 12, y - 18];
    for (let i = 16; i >= 0; i--) {
      const u = i / 16, [px, py] = bez(A, C, B, u), r = 3.8 - 2.3 * u, band = Math.floor(u * 8) % 2;
      pxEllipse(px, py, r, r, col(band ? NP.y : NP.r));
      if (r > 2) P1(px - 1, py - 1, col(band ? '#ffffff' : '#ff9ab0'));
    }
    pxLine(x, y - 7, x, y - 4, col(NP.O)); // taille de guêpe
    // Tarière : très longue, du bout de l'abdomen jusque sous la tête ; se tend vers le vaisseau pour pondre
    const [lx] = lookDir(e.x, e.y);
    const end = lay ? [x + lx * 4, y + 26] : [x + 9, y + 18], mid = [x + 22, y - 6];
    let [qx, qy] = B;
    for (let i = 1; i <= 12; i++) {
      const [nx, ny] = bez(B, mid, end, i / 12);
      pxLine(qx, qy, nx, ny, col(NP.o)); pxLine(qx + 1, qy, nx + 1, ny, col(NP.O));
      qx = nx; qy = ny;
    }
    P1(end[0], end[1], '#ffffff');
    if (lay) pxEllipse(end[0], end[1] + 2, 1.5, 2, '#ffe9b0'); // un œuf qui sort
    // Thorax anguleux
    pxFillPoly([[x - 5, y - 4], [x + 5, y - 4], [x + 6, y + 1], [x, y + 4], [x - 6, y + 1]], col(red));
    pxFillPoly([[x - 4, y - 3], [x + 4, y - 3], [x + 4, y + 1], [x, y + 3], [x - 4, y + 1]], col(dark));
    P1(x - 2, y - 2, col(gold)); P1(x + 2, y - 2, col(gold));
    // Tête triangulaire, grand œil blanc qui suit le vaisseau
    pxFillPoly([[x - 7, y + 4], [x + 7, y + 4], [x + 3, y + 12], [x - 3, y + 12]], col(red));
    pxFillPoly([[x - 6, y + 5], [x + 6, y + 5], [x + 2, y + 11], [x - 2, y + 11]], col(dark));
    const [ex, ey] = lookDir(e.x, e.y);
    fx.fillStyle = col(s.rage ? '#ffd0d8' : '#ffffff');
    fx.fillRect(Math.round(x - 4), Math.round(y + 5), 9, 3); fx.fillRect(Math.round(x - 3), Math.round(y + 8), 7, 2);
    fx.fillStyle = s.tele ? NP.r : NP.k;
    fx.fillRect(Math.round(x + ex * 2), Math.round(y + 6 + Math.max(0, ey)), 2, 2);
    // Antennes très longues, coudées
    for (const sd of [-1, 1]) {
      const on = s.tele ? Math.floor(t * 16) % 2 : 0;
      pxLine(x + sd * 3, y + 6, x + sd * 9, y + 13, col(gold));
      pxLine(x + sd * 9, y + 13, x + sd * 17, y + 11 + Math.round(Math.sin(t * 3 + sd)), col(gold));
      P1(x + sd * 17, y + 11 + Math.round(Math.sin(t * 3 + sd)), on ? '#ffffff' : col(NP.o));
    }
    // Mandibules
    const cd = s.rage ? 1.3 : 1.7, open = e.shotCd > cd - 0.25 || e.shotCd < 0.15 ? 1 : 0;
    for (const sd of [-1, 1]) { P1(x + sd * (1 + open), y + 13, col(gold)); P1(x + sd * open, y + 14, col(open ? '#ffffff' : gold)); }
  }
  // Zones des prototypes : fil tendu (Tisseuse), écran inversé (Éclipse), alvéoles (Reine).
  function drawThreadFire(h) {
    const L = rayLen(h), c = Math.cos(h.a), sn = Math.sin(h.a), hw = h.w / 2;
    const P = (along, across) => [(h.x0 + c * along - sn * across) / 2, (h.y0 + sn * along + c * across) / 2];
    const age = h.fireMax - h.fire;
    const fade = h.fire < 0.6 && Math.floor(h.fire * 14) % 2 ? 0.35 : 1;
    fx.globalAlpha = (age < 0.12 ? 0.75 : 0.16) * fade;
    pxFillPoly([P(0, -hw), P(L, -hw), P(L, hw), P(0, hw)], age < 0.12 ? '#ffffff' : h.color);
    fx.globalAlpha = fade;
    const w0 = P(0, -2), w1 = P(L, -2), z0 = P(0, 2), z1 = P(L, 2), m0 = P(0, 0), m1 = P(L, 0);
    pxLine(w0[0], w0[1], w1[0], w1[1], h.color);
    pxLine(z0[0], z0[1], z1[0], z1[1], h.color);
    pxLine(m0[0], m0[1], m1[0], m1[1], '#ffffff');
    const off = (performance.now() / 40) % 36; // perles de rosée qui glissent le long du fil
    for (let k = off; k < L; k += 36) { const [px, py] = P(k, 0); pxEllipse(px, py, 1, 1, '#ffffff'); }
    fx.globalAlpha = 1;
  }
  function fillExcept(holes, style) { // tout le premier plan sauf des disques (coordonnées basse résolution)
    fx.fillStyle = style;
    for (let yy = 0; yy < PH; yy++) {
      const cuts = [];
      for (const r of holes) { const d = r.r * r.r - (yy + 0.5 - r.y) ** 2; if (d > 0) { const w = Math.sqrt(d); cuts.push([r.x - w, r.x + w]); } }
      cuts.sort((a, b) => a[0] - b[0]);
      let x0 = 0;
      for (const [a, b] of cuts) { if (a > x0) fx.fillRect(x0, yy, Math.round(a) - x0, 1); x0 = Math.max(x0, Math.round(b)); }
      if (x0 < PW) fx.fillRect(x0, yy, PW - x0, 1);
    }
  }
  function drawFlood(h) {
    const holes = h.refuges.map((r) => ({ x: r.x / 2, y: r.y / 2, r: r.r / 2 }));
    if (h.warn > 0) {
      const p = 1 - h.warn / h.warnMax;
      fx.globalAlpha = 0.2;
      fillExcept(holes, ditherPattern(h.color, 2 + Math.floor(p * 4)));
      fx.globalAlpha = 1;
      for (const r of holes) {
        const n = Math.ceil(r.r * 6.3);
        for (let i = 0; i < n; i++) {
          const a = i / n * Math.PI * 2 - Math.PI / 2;
          const on = i / n < p ? '#ffffff' : (Math.floor(i / 3 + h.warn * 10) % 2 ? h.color : null);
          if (on) P1(r.x + Math.cos(a) * r.r, r.y + Math.sin(a) * r.r, on);
        }
        pxEllipse(r.x, r.y, 1, 1, '#ffffff');
      }
    } else {
      const flick = 1; // pas de clignotement plein écran (photosensibilité)
      fx.globalAlpha = 0.3 * flick;
      fillExcept(holes, h.color);
      fx.globalAlpha = 1;
      for (const r of holes) pxCircle(r.x, r.y, r.r, '#ffffff');
    }
  }
  function drawCells(h) {
    const p = h.warn > 0 ? 1 - h.warn / h.warnMax : 1;
    for (const c of h.cells) {
      const x0 = c.x / 2 + 2, y0 = c.y / 2 + 2, x1 = (c.x + c.w) / 2 - 2, y1 = (c.y + c.h) / 2 - 2, b = 6;
      const poly = [[x0 + b, y0], [x1 - b, y0], [x1, y0 + b], [x1, y1 - b], [x1 - b, y1], [x0 + b, y1], [x0, y1 - b], [x0, y0 + b]];
      if (h.warn > 0) {
        fx.globalAlpha = 0.35;
        pxFillPoly(poly, ditherPattern(h.color, 2 + Math.floor(p * 5)));
        fx.globalAlpha = 0.75 + 0.25 * p;
        for (let i = 0; i < poly.length; i++) { const a = poly[i], q = poly[(i + 1) % poly.length]; pxLine(a[0], a[1], q[0], q[1], h.color, 3, Math.floor(h.warn * 20)); }
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, k = p;
        pxPoly(poly.map(([a, q]) => [cx + (a - cx) * k, cy + (q - cy) * k]), '#ffffff');
      } else {
        const flick = Math.floor(h.fire * 30) % 2 ? 1 : 0.8;
        fx.globalAlpha = 0.7 * flick;
        pxFillPoly(poly, h.color);
        fx.globalAlpha = flick;
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, k = 0.45 * Math.min(1, h.fire / 0.12);
        pxFillPoly(poly.map(([a, q]) => [cx + (a - cx) * k, cy + (q - cy) * k]), '#ffffff');
      }
      fx.globalAlpha = 1;
    }
  }

  // Boss : dessin propre à chaque pattern conçu, sinon design provisoire (formes géométriques tramées).
  function drawBoss(e) {
    if (e.pattern === 'laser') { drawMeduse(e); return; }
    if (e.pattern === 'barrage') { drawCuirasse(e); return; }
    if (e.pattern === 'toile') { drawTisseuse(e); return; }
    if (e.pattern === 'charge') { drawSquale(e); return; }
    if (e.pattern === 'eclipse') { drawEclipse(e); return; }
    if (e.pattern === 'alveoles') { drawReine(e); return; }
    if (e.pattern === 'broyeuse') { drawBroyeuse(e); return; }
    if (e.pattern === 'torchere') { drawTorchere(e); return; }
    const c = e.flash > 0.05 ? mixWhite(e.def.color, 0.45) : e.def.color; // touché : la coque s'éclaircit un instant
    const glow = e.charge > 0 ? 1 - e.charge / 0.55 : (e.glow || 0);
    const rage = raging(e);
    const x = e.x / 2, y = e.y / 2;
    if (e.type === 'miniboss') {
      const outer = [], inner = [];
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4 + e.t * 0.5;
        outer.push([x + Math.cos(a) * 15, y + Math.sin(a) * 15]);
        inner.push([x + Math.cos(a) * 13.5, y + Math.sin(a) * 13.5]);
      }
      pxFillPoly(outer, hexA(e.def.color, 0.16));
      pxPoly(outer, c);
      pxPoly(inner, c);
      const tri = [];
      for (let i = 0; i < 3; i++) {
        const a = i * Math.PI * 2 / 3 - e.t * 1.6;
        tri.push([x + Math.cos(a) * 9.5, y + Math.sin(a) * 9.5]);
      }
      pxFillPoly(tri, c);
    } else {
      const hull = [[-46, -8], [-30, -24], [30, -24], [46, -8], [38, 14], [14, 26], [-14, 26], [-38, 14]].map(([a, b]) => [x + a / 2, y + b / 2]);
      pxFillPoly(hull, '#3a1c06');
      pxPoly(hull, c);
      pxLine(x - 13, y - 9, x + 13, y - 9, hexA(e.def.color, 0.5));
      fx.fillStyle = e.flash > 0.05 ? mixWhite('#ffe0b0', 0.45) : '#ffe0b0';
      fx.fillRect(Math.round(x - 21), Math.round(y + 4), 4, 10);
      fx.fillRect(Math.round(x + 17), Math.round(y + 4), 4, 10);
      pxEllipse(x, y, 10, 6.5, '#2a1400');
    }
    // Noyau : grossit et blanchit pendant le télégraphe d'une attaque
    pxEllipse(x, y, (7 + glow * 7) / 2, (7 + glow * 7) / 2, glow > 0 ? '#ffffff' : (rage ? '#ff2a4a' : '#ffe9f4'));
    if (rage) {
      fx.globalAlpha = 0.45 + 0.3 * Math.sin(e.t * 10);
      pxCircle(x, y, (e.r + 8) / 2, '#ff2a4a');
      fx.globalAlpha = 1;
    }
  }

  // ----- Surcharge (niveau 3) -----
  // Boss en surcharge : dessiné à part, puis recopié avec une rotation de teinte (sa nouvelle couleur) ;
  // pendant la régénération, la teinte tourne peu à peu et le boss pulse en blanc.
  function drawBossTinted(e) {
    if (!e.over || !layer.over || !('filter' in fx)) { drawBoss(e); return; }
    const main = fx;
    overX.setTransform(1, 0, 0, 1, 0, 0);
    overX.clearRect(0, 0, PW, PH);
    fx = overX;
    try { drawBoss(e); } finally { fx = main; }
    const k = e.regen > 0 ? 1 - e.regen / OVER_REGEN : 1;
    const bright = e.regen > 0 ? 1 + 0.8 * Math.abs(Math.sin(e.regen * 9)) : 1;
    fx.save();
    fx.filter = `hue-rotate(${Math.round(overOf(e).hue * k)}deg) saturate(1.3) brightness(${bright.toFixed(2)})`;
    fx.drawImage(layer.over, 0, 0);
    fx.restore();
  }

  // Pince du Cuirassé : deux mâchoires qui s'ouvrent pendant l'annonce de l'arc, étincelle entre les pointes.
  function drawPince(e, variant) {
    const x = e.x / 2, y = e.y / 2, t = e.t;
    const c = variant === 'flash' ? '#ffffff' : e.def.color;
    const h = hazards.find((z) => z.owner === e);
    const open = h ? (h.warn > 0 ? 1 - h.warn / h.warnMax : 1) : 0.15 + 0.1 * Math.sin(t * 4);
    pxEllipse(x, y - 3, 5, 4.5, '#0d1430');
    pxCircle(x, y - 3, 5, c);
    pxEllipse(x, y - 3, 1.5, 1.5, h ? '#ffffff' : c);
    for (const sd of [-1, 1]) { // deux mâchoires épaisses
      const bx = x + sd * 3, by = y + 1, sp = 1.5 + open * 3.5;
      const mx = bx + sd * sp, my = y + 5, tx = x + sd * (0.5 + sp * 0.4), ty = y + 10;
      pxLine(bx, by, mx, my, c); pxLine(mx, my, tx, ty, c);
      pxLine(bx - sd, by, mx - sd, my, c); pxLine(mx - sd, my, tx - sd * 0.5, ty - 1, c);
      P1(tx, ty, '#ffffff');
    }
    if (h && h.warn > 0 && Math.floor(t * 24) % 2) pxLine(x - 1 - open * 2, y + 10, x + 1 + open * 2, y + 10, '#ffffff');
  }

  // Rémora : petit requin tourné dans le sens de sa charge.
  function drawRemora(e, variant) {
    const x = e.x / 2, y = e.y / 2, c = Math.cos(e.heading), sn = Math.sin(e.heading);
    const R = (a, b) => [x + c * a - sn * b, y + sn * a + c * b];
    const body = [R(5, 0), R(2, -2), R(-3, -1.5), R(-5, -3), R(-4, 0), R(-5, 3), R(-3, 1.5), R(2, 2)];
    const col = variant === 'flash' ? '#ffffff' : e.def.color;
    pxFillPoly(body, variant === 'flash' ? '#ffffff' : '#1a0a14');
    pxPoly(body, col);
    pxLine(...R(0, -2), ...R(-1, -4), col); pxLine(...R(0, 2), ...R(-1, 4), col); // nageoires
    P1(...R(2.5, -1), '#ffffff'); P1(...R(2.5, 1), '#ffffff');
  }

  // Arc électrique d'une Pince : un éclair qui vacille dans tout le couloir.
  function drawZapFire(h) {
    const L = rayLen(h), c = Math.cos(h.a), sn = Math.sin(h.a), hw = h.w / 2;
    const P = (along, across) => [(h.x0 + c * along - sn * across) / 2, (h.y0 + sn * along + c * across) / 2];
    fx.globalAlpha = 0.3;
    pxFillPoly([P(0, -hw), P(L, -hw), P(L, hw), P(0, hw)], h.color);
    fx.globalAlpha = 1;
    for (const [col, amp] of [[h.color, hw * 0.9], ['#ffffff', hw * 0.5]]) {
      let prev = P(0, 0);
      for (let d = 14; d < L + 14; d += 14) {
        const nxt = P(Math.min(d, L), d < L ? rand(-amp, amp) : 0);
        pxLine(prev[0], prev[1], nxt[0], nxt[1], col);
        prev = nxt;
      }
    }
  }

  // Liens électriques des Pinces vers le Cuirassé (il est invulnérable tant qu'elles vivent),
  // petites méduses, cocons de la Tisseuse, supernovae, œufs dans les alvéoles de la Reine.
  function drawBossFx() {
    const now = performance.now() / 1000;
    for (const f of bossFx) { // œufs de la Reine en vol
      if (f.kind !== 'ponte' || f.t < f.delay) continue;
      pxEllipse(f.x / 2, f.y / 2, 2, 2.5, '#c9a24a');
      pxEllipse(f.x / 2, f.y / 2, 1.5, 2, '#ffe9b0');
      P1(f.x / 2, f.y / 2 + (Math.floor(now * 8) % 2), '#5a2a10');
    }
    for (const p of enemies) {
      if (p.type !== 'pince' || p.dead || !p.owner || p.owner.dead) continue;
      const o = p.owner;
      let px = p.x / 2, py = p.y / 2 - 3;
      for (let k = 1; k <= 4; k++) {
        const nx = px + (o.x / 2 - px) / (5 - k) + (k < 4 ? rand(-2, 2) : 0);
        const ny = py + (o.y / 2 + 6 - py) / (5 - k) + (k < 4 ? rand(-2, 2) : 0);
        pxLine(px, py, nx, ny, k % 2 ? p.def.color : '#ffffff');
        px = nx; py = ny;
      }
    }
    for (const h of hazards) {
      if (!h.eggs || h.hatched) continue;
      const p = h.warn > 0 ? 1 - h.warn / h.warnMax : 1;
      for (const c of h.eggs) {
        const cx = (c.x + c.w / 2) / 2, cy = (c.y + c.h / 2) / 2, r = 3 + p * 2 + Math.sin(now * 10) * 0.5;
        pxEllipse(cx, cy, r, r * 1.3, '#1a2a06');
        pxEllipse(cx, cy, r * 0.6, r * 0.8, p > 0.7 && Math.floor(now * 16) % 2 ? '#ffffff' : h.color);
        pxCircle(cx, cy, r + 1, h.color);
      }
    }
    for (const f of bossFx) {
      const x = f.x / 2, y = f.y / 2;
      if (f.kind === 'meduson') {
        const on = Math.floor(f.t * f.t * 3.2) % 2 === 1; // clignote de plus en plus vite
        const c = on ? '#ffffff' : f.color;
        if (f.t > MEDUSON_LIFE - 1) { fx.globalAlpha = 0.35 + 0.35 * on; pxCircle(x, y, MEDUSON_R / 2, f.color); fx.globalAlpha = 1; }
        for (let dx = -5; dx <= 5; dx++) { // cloche
          const hgt = Math.max(1, Math.round(Math.sqrt(30 - dx * dx) * 0.85));
          for (let dy = 0; dy < hgt; dy++) P1(x + dx, y - dy, Math.abs(dx) === 5 || dy === hgt - 1 ? c : on ? '#ffffff' : '#0d2a2a');
        }
        for (const tx of [-4, -1.5, 1.5, 4]) for (let k = 1; k <= 5; k++) P1(x + tx + Math.round(Math.sin(f.t * 8 + tx + k) * 0.8), y + k, k === 5 ? '#ffffff' : c);
        fx.fillStyle = on ? f.color : '#ffffff'; fx.fillRect(Math.round(x) - 2, Math.round(y) - 3, 2, 2); fx.fillRect(Math.round(x) + 1, Math.round(y) - 3, 2, 2);
      } else if (f.kind === 'nova' && f.phase === 'blink') {
        const k = f.t / NOVA_BLINK, on = Math.floor(f.t * f.t * 10) % 2 === 1;
        fx.globalAlpha = 0.25 + 0.35 * k;
        pxCircle(x, y, NOVA_R / 2, f.color);
        fx.globalAlpha = 1;
        pxEllipse(x, y, 1 + k * 2, 1 + k * 2, on ? '#ffffff' : f.color);
        if (on) { P1(x - 3 - k * 2, y, '#ffffff'); P1(x + 3 + k * 2, y, '#ffffff'); P1(x, y - 3 - k * 2, '#ffffff'); P1(x, y + 3 + k * 2, '#ffffff'); }
      } else if (f.kind === 'nova') {
        fx.globalAlpha = 0.5;
        pxEllipse(x, y, 1.5, 1.5, f.color);
        fx.globalAlpha = 1;
      } else if (f.kind === 'egg' && f.t >= f.start) {
        const o = f.owner, r = f.r / 2;
        fx.globalAlpha = 0.7;
        pxLine(o.x / 2, o.y / 2 + 11, x, y, '#ffffff', 2, Math.floor(now * 20)); // soie
        fx.globalAlpha = 1;
        pxEllipse(x, y, r, r, '#2a0a24');
        pxCircle(x, y, Math.max(1, r), f.color);
        if (r > 2) { P1(x - r * 0.4, y - r * 0.4, '#ffffff'); P1(x + r * 0.3, y + r * 0.2, Math.floor(now * 8) % 2 ? '#ffffff' : f.color); }
      }
    }
  }

  // Escorteur du Cuirassé : écu doré, visière qui scrute, canon qui se charge en blanc.
  function drawEscorteur(e, variant) {
    const x = e.x / 2, y = e.y / 2;
    const gold = variant === 'flash' ? '#ffffff' : variant === 'burn' ? NP.o : e.def.color;
    const hull = [[0, 7], [6, 1], [4.5, -5], [-4.5, -5], [-6, 1]].map(([a, b]) => [x + a, y + b]);
    pxFillPoly(hull, variant === 'flash' ? '#ffffff' : '#3a2600');
    pxPoly(hull, gold);
    if (variant === 'flash') return;
    // Visière : un trait qui balaie de gauche à droite, comme un garde qui surveille
    const sx = Math.round(x - 2 + (Math.sin(e.t * 3) + 1) * 2);
    fx.fillStyle = NP.k; fx.fillRect(Math.round(x - 3), Math.round(y - 3), 7, 1);
    fx.fillStyle = NP.y; fx.fillRect(sx, Math.round(y - 3), 1, 1);
    // Canon : grossit et blanchit pendant la charge
    const charging = e.charge > 0;
    const r = charging ? 1 + Math.min(2, (0.4 - e.charge) * 5) : 1;
    pxEllipse(x, y + 1, r, r, charging ? '#ffffff' : gold);
    e.barAt = [Math.round(x - 7), Math.round(y - 9), 15];
    if (e.hp < e.maxHp) {
      fx.fillStyle = NP.d; fx.fillRect(Math.round(x - 7), Math.round(y - 9), 15, 1);
      fx.fillStyle = e.def.color; fx.fillRect(Math.round(x - 7), Math.round(y - 9), Math.max(0, Math.round(15 * e.hp / e.maxHp)), 1);
    }
  }

  // ----- Effets d'état lisibles sur l'ennemi (v1.3.3) -----
  // Fissure (Laser) : une barre verte sous la barre de vie, 1 pixel au premier cumul, pleine au maximum
  // (10 cumuls, 20 avec Focalisation) ; blanche qui pulse au maximum ; clignote dans la dernière 0,8 s avant de s'effacer.
  function fisBar(e, x, y, w) {
    const t = performance.now() / 1000;
    if (e.fisT < 0.8 && Math.sin(t * 18) < 0) return; // ~3 Hz, sur une petite surface (photosensibilité)
    const cap = has('focal') ? 20 : 10;
    fx.fillStyle = NP.e; fx.fillRect(x, y, w, 1);
    fx.fillStyle = e.fis >= cap && Math.sin(t * 10) > 0 ? '#ffffff' : NP.g;
    fx.fillRect(x, y, Math.max(1, Math.round(w * Math.min(1, e.fis / cap))), 1);
  }
  // Brûlure d'un boss : une petite flamme qui vacille, posée sur sa barre de vie là où en est sa vie.
  function bossBurnFlame(x, y) {
    const t = performance.now() / 1000;
    for (const [dx, h0] of [[-3, 2], [-2, 5], [-1, 8], [0, 10], [1, 8], [2, 5], [3, 2]]) {
      const h = Math.max(1, h0 + Math.round(Math.sin(t * 14 + dx * 1.7) * 1.5));
      for (let j = 0; j < h; j++) {
        fx.fillStyle = j < h * 0.4 ? NP.y : j < h * 0.75 ? NP.o : NP.r;
        fx.fillRect(x + dx, y - j, 1, 1);
      }
    }
  }
  function drawStatus(e) {
    if (e.dead || e.hidden || e.type === 'mine') return;
    if (e.fis > 0 && !e.boss) { // celle des boss est sous leur barre de vie, en haut de l'écran (drawHUDPixels)
      let b = e.barAt; // position de la barre de vie, notée par le dessin de l'ennemi
      if (!b) { // ennemi sans barre de vie : juste au-dessus du sprite
        const R = Math.max(4, e.r / 2), w = clamp(Math.round(R * 1.6), 7, 15);
        b = [Math.round(e.x / 2 - w / 2), Math.round(e.y / 2 - R - 4), w];
      }
      fisBar(e, b[0], b[1] + 2, b[2]);
    }
  }

  // ----- Monde 4 (prototype) -----
  // Bloc de glace : polygone à facettes, intérieur translucide tramé (le fond passe au travers),
  // arêtes claires côté lumière (en haut à gauche), une étincelle. Seize angles en cache par forme.
  const ICE_PAL = ['#16324e', '#24527a', '#3e7eb0', '#76b8e4'];
  const iceCache = new Map();
  function iceFrame(size, shape, fr, flash, cold) {
    const key = size + shape + fr + (flash ? 'f' : '') + (cold ? 'c' : '');
    let c = iceCache.get(key);
    if (c) return c;
    const R = ICE_SIZES[size].r / 2;
    let sd = 4242 + shape * 977 + Math.round(R * 13);
    const rnd = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
    const n = R > 6 ? 7 : R > 4 ? 6 : 5, rot = fr / 16 * Math.PI * 2;
    const vs = Array.from({ length: n }, (_, i) => { const a = (i + rnd() * 0.5) / n * Math.PI * 2 + rot, rr = R * (0.8 + rnd() * 0.22); return [a, rr]; });
    const size2 = Math.ceil(R * 2) + 3, cc = size2 / 2;
    const P = vs.map(([a, rr]) => [cc + Math.cos(a) * rr, cc + Math.sin(a) * rr]);
    const core = [cc - R * 0.18, cc - R * 0.2];
    const inside = (x, y) => { let k = false; for (let i = 0, j = n - 1; i < n; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) k = !k; } return k; };
    const facet = (x, y) => { // facette = secteur entre deux sommets vu du cœur ; éclairage selon sa normale
      const a = Math.atan2(y - core[1], x - core[0]);
      let best = 0, bd = 9;
      for (let i = 0; i < n; i++) { const m = Math.atan2((P[i][1] + P[(i + 1) % n][1]) / 2 - core[1], (P[i][0] + P[(i + 1) % n][0]) / 2 - core[0]); const d = Math.abs(Math.atan2(Math.sin(a - m), Math.cos(a - m))); if (d < bd) { bd = d; best = i; } }
      const [ax, ay] = P[best], [bx, by] = P[(best + 1) % n];
      let nx = by - ay, ny = -(bx - ax); const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      return -0.6 * nx - 0.8 * ny; // lumière venant d'en haut à gauche
    };
    const nearSeg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy), 0, 1); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) < 0.55; };
    c = mkCanvas(size2, size2);
    const g = c.getContext('2d');
    const put = (i, j, col, al) => { g.globalAlpha = flash ? 1 : al; g.fillStyle = flash ? '#ffffff' : col; g.fillRect(i, j, 1, 1); };
    for (let j = 0; j < size2; j++) for (let i = 0; i < size2; i++) {
      const x = i + 0.5, y = j + 0.5;
      if (!inside(x, y)) continue;
      const lit = facet(x, y);
      if (!inside(x - 1, y) || !inside(x, y - 1) || !inside(x + 1, y) || !inside(x, y + 1)) {
        const top = !inside(x - 1, y) || !inside(x, y - 1);
        put(i, j, top ? (cold ? '#ffffff' : '#d8f2ff') : '#5a96c8', top ? 1 : 0.9);
        continue;
      }
      if (R > 4 && P.some((p, k) => k % 2 === 0 && nearSeg(x, y, core, p))) { put(i, j, '#a8dcfa', 0.7); continue; }
      const lv = clamp(Math.round(1.5 + lit * 1.6), 0, 3);
      put(i, j, ICE_PAL[lv], (i + j) % 2 ? 0.75 : 0.35); // trame : la moitié des pixels presque transparents
    }
    if (!flash) { const gx = Math.round(core[0] - R * 0.3), gy = Math.round(core[1] - R * 0.25); if (inside(gx + 0.5, gy + 0.5)) put(gx, gy, '#ffffff', 1); }
    iceCache.set(key, c);
    return c;
  }
  function drawGlacon(e, variant) {
    const fr = ((Math.floor(e.spin / (Math.PI * 2) * 16) % 16) + 16) % 16;
    const [ox, oy] = blit(iceFrame(e.size, e.shape, fr, variant === 'flash', variant === 'ice'), e.x, e.y);
    if (e.size === 'big' && Math.floor(e.t * 3 + e.shape) % 5 === 0 && variant !== 'flash') { // éclat qui court sur une arête
      fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(e.x / 2 - 3 + ((e.t * 9) % 6)), Math.round(e.y / 2 - ICE_SIZES.big.r / 2 * 0.7), 1, 1);
    }
    if (e.size === 'big' && !e.herd) hpBar(ox + 3, oy + 1, 10, e, '#bfe4ff');
  }

  // Berger : lune « raviolo » aplatie, à bourrelet équatorial (comme les vraies lunes bergères), un œil dans le bourrelet,
  // et un sillage de petites vagues dans l'anneau.
  function drawBerger(e, variant) {
    const flash = variant === 'flash', ice = variant === 'ice';
    const cx = e.x / 2, cy = e.y / 2;
    const rx = 9, ry = 5.5;
    pxEllipse(cx, cy, rx, ry, flash ? '#ffffff' : '#8c7d62');
    if (!flash) {
      pxEllipse(cx - 1, cy - 1.5, rx - 2, ry - 2.5, '#b8ab8e');
      fx.fillStyle = '#e6dcc2'; fx.fillRect(Math.round(cx - 5), Math.round(cy - 4), 5, 1);
      fx.fillStyle = '#d8d2c4'; fx.fillRect(Math.round(cx - rx - 2), Math.round(cy), Math.round(rx * 2 + 5), 1); // bourrelet équatorial
      fx.fillStyle = '#5e5440'; fx.fillRect(Math.round(cx - rx - 1), Math.round(cy + 1), Math.round(rx * 2 + 3), 1);
      const [dx] = lookDir(e.x, e.y), blink = (e.t % 3.4) < 0.12;
      fx.fillStyle = NP.k; fx.fillRect(Math.round(cx - 2 + dx), Math.round(cy - 1), 5, 3);
      if (!blink) { fx.fillStyle = ice ? NP.b : NP.y; fx.fillRect(Math.round(cx + dx), Math.round(cy), 1, 1); }
      // sillage : petites vagues dans l'anneau de part et d'autre
      for (const side of [-1, 1]) for (let k = 0; k < 3; k++) {
        const wx = cx + side * (12 + k * 2), wy = cy + 3 + k * 2 + Math.sin(e.t * 5 + k) * 0.6;
        fx.fillStyle = k ? '#3c4860' : '#7a8cac'; fx.fillRect(Math.round(wx), Math.round(wy), 1, 1);
      }
    }
    e.barAt = null; hpBar(Math.round(cx - 7), Math.round(cy - ry - 1), 15, e, NP.n);
  }
  // Bulle : cellule molle de gaz vert, au contour qui ondule, des noyaux clairs dedans. Touchée, seule la membrane flashe.
  // Gonflée, elle pâlit vers le jaune-vert, clignote de plus en plus vite et des fissures de lumière gagnent la membrane.
  function drawBulle(e, variant) {
    const hitFx = variant === 'flash', cx = e.x / 2, cy = e.y / 2, R = e.r / 2;
    const sw = e.swell >= 0 ? Math.min(1, e.swell / BULLE_T) : 0;
    const blinkOn = sw > 0 && Math.floor(e.swell * (3 + sw * 12)) % 2 === 0;
    const edge = hitFx ? '#ffffff' : blinkOn ? '#eaffc8' : sw > 0.5 ? '#c6f2a4' : '#78c066';
    const N = Math.max(18, Math.round(R * 6)), pts = [];
    for (let i = 0; i < N; i++) {
      const a = i / N * Math.PI * 2, rr = R * (1 + 0.1 * Math.sin(a * 3 + e.t * 3) + 0.06 * Math.sin(a * 5 - e.t * 4.4));
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
    pxFillPoly(pts, sw > 0.6 ? 'rgba(90,138,42,0.55)' : 'rgba(30,58,28,0.6)');
    for (let k = 0; k < 3; k++) {
      const a = e.t * (0.8 + k * 0.3) + k * 2.1, d = R * 0.45;
      fx.fillStyle = k ? '#6cb85a' : '#c6f2a4'; fx.fillRect(Math.round(cx + Math.cos(a) * d), Math.round(cy + Math.sin(a) * d * 0.8), 2, 2);
    }
    pxPoly(pts, edge);
    if (sw > 0.3) { // fissures de lumière qui gagnent la membrane
      const nC = Math.floor(sw * 6);
      fx.fillStyle = '#ffffff';
      for (let k = 0; k < nC; k++) { const p = pts[(k * 7 + 3) % N]; fx.fillRect(Math.round(p[0]), Math.round(p[1]), 1, 1); }
    }
    e.barAt = [Math.round(cx - 5), Math.round(cy - R - 3), 11];
  }

  // Frondeur : un noyau qui fait tourner une pierre au bout d'un bras, de plus en plus vite pendant l'annonce.
  // L'annonce : la trajectoire courbe en pointillé orange, qui défile vers le vaisseau.
  function drawFrondeur(e, variant) {
    const flash = variant === 'flash', ice = variant === 'ice', cx = e.x / 2, cy = e.y / 2;
    const body = flash ? '#ffffff' : ice ? NP.b : NP.o, dark = flash ? '#ffffff' : ice ? NP.B : NP.O;
    const charge = e.aim > 0 ? 1 - e.aim / FR_WARN : 0;
    if (e.path && e.aim > 0 && !flash) {
      const pts = e.path, ph = Math.floor(e.t * 24), blink = e.aim < 0.3 && Math.floor(e.t * 16) % 2;
      for (let i = 0; i + 1 < pts.length; i += 2) {
        const k = (i >> 1) - ph;
        if (((k % 3) + 3) % 3) continue;
        fx.fillStyle = blink ? '#ffe14d' : '#ff9a1e';
        fx.fillRect(Math.round(pts[i] / 2) - 1, Math.round(pts[i + 1] / 2) - 1, 2, 2);
      }
      const [tx, ty] = e.target; // le point visé : petit viseur
      fx.fillStyle = '#ffb43a';
      for (const [ax, ay] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) fx.fillRect(Math.round(tx / 2 + ax * 4), Math.round(ty / 2 + ay * 4), 1, 1);
    }
    pxEllipse(cx, cy, 4.5, 4.5, dark);
    pxEllipse(cx - 0.5, cy - 0.5, 3, 3, body);
    if (!flash) { fx.fillStyle = NP.k; fx.fillRect(Math.round(cx - 1), Math.round(cy - 1), 2, 2); fx.fillStyle = NP.y; fx.fillRect(Math.round(cx), Math.round(cy - 1), 1, 1); }
    const L = 8, ax = cx + Math.cos(e.armA) * L, ay = cy + Math.sin(e.armA) * L * 0.7;
    if (!flash) pxLine(cx, cy, ax, ay, '#8a6a10', 1, 0);
    if (!flash && charge > 0.3) for (let k = 1; k <= 3; k++) { fx.fillStyle = '#a84a08'; fx.fillRect(Math.round(cx + Math.cos(e.armA - k * 0.35) * L), Math.round(cy + Math.sin(e.armA - k * 0.35) * L * 0.7), 1, 1); }
    pxEllipse(ax, ay, 1.5, 1.5, flash ? '#ffffff' : charge > 0 ? '#ffe14d' : '#ffb43a');
    e.barAt = null; hpBar(Math.round(cx - 6), Math.round(cy - 8), 12, e, NP.o);
  }
  // ----- Broyeuse, mini-boss du monde 4 (vague 35) -----
  // Broyeuse : une machine de mineurs ronde, couronne de dents qui tourne (plus vite en rage),
  // un hublot orange pour œil, deux pinces qui tiennent le bloc de glace sous elle.
  function drawForeuse(cx, cy, t, rage) {
    const R = 12, spin = t * (rage ? 5 : 2.4);
    for (const s of [-1, 1]) { // pinces : bras articulés épais, griffes orange autour du bloc
      for (let w = 0; w < 3; w++) pxLine(cx + s * (6 + w), cy + 7, cx + s * (11 + w), cy + 14, w === 1 ? '#8d9ab2' : '#3a4258');
      pxLine(cx + s * 12, cy + 14, cx + s * 8, cy + 20, '#b8c4d8'); pxLine(cx + s * 13, cy + 14, cx + s * 9, cy + 20, '#6a7690');
      fx.fillStyle = '#ff9a1e'; fx.fillRect(Math.round(cx + s * 8) - (s > 0 ? 1 : 0), Math.round(cy + 19), 2, 2);
    }
    for (let k = 0; k < 10; k++) { // dents triangulaires de la couronne
      const a = spin + k / 10 * Math.PI * 2, b = 0.22;
      pxFillPoly([[cx + Math.cos(a - b) * (R - 1), cy + Math.sin(a - b) * (R - 1)], [cx + Math.cos(a + b) * (R - 1), cy + Math.sin(a + b) * (R - 1)], [cx + Math.cos(a) * (R + 4), cy + Math.sin(a) * (R + 4)]], '#b8c4d8');
      fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(cx + Math.cos(a) * (R + 3)), Math.round(cy + Math.sin(a) * (R + 3)), 1, 1);
    }
    pxEllipse(cx, cy, R, R, '#2a3044');
    pxEllipse(cx - 1, cy - 1, R - 2, R - 2, '#3a4258');
    for (let k = 0; k < 24; k++) { // anneau rayé jaune et noir des engins de chantier
      const a = spin + k / 24 * Math.PI * 2;
      for (const rr of [R - 1.5, R - 2.5]) { fx.fillStyle = k % 2 ? '#ffb02e' : '#1c2232'; fx.fillRect(Math.round(cx + Math.cos(a) * rr), Math.round(cy + Math.sin(a) * rr), 1, 1); }
    }
    pxCircle(cx, cy, R - 4, '#1c2232');
    for (let k = 0; k < 6; k++) { // rayons du tambour qui tournent avec la couronne
      const a = -spin * 0.5 + k / 6 * Math.PI * 2;
      pxLine(cx + Math.cos(a) * 5, cy + Math.sin(a) * 5, cx + Math.cos(a) * (R - 4), cy + Math.sin(a) * (R - 4), '#4a5468');
    }
    fx.fillStyle = '#6a7690'; fx.fillRect(Math.round(cx - 8), Math.round(cy - 8), 3, 1); fx.fillRect(Math.round(cx - 9), Math.round(cy - 7), 1, 2); // reflet
    // hublot : œil orange qui suit le vaisseau, rouge en rage
    const [dx, dy] = lookDir(cx * 2, cy * 2);
    pxEllipse(cx, cy, 4, 4, '#1c2232');
    pxCircle(cx, cy, 4, '#8d9ab2');
    pxEllipse(cx + dx, cy + dy, 2, 2, rage ? NP.r : NP.o);
    fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(cx + dx - 1), Math.round(cy + dy - 1), 1, 1);
    for (const s of [-1, 1]) { // propulseurs latéraux
      fx.fillStyle = Math.floor(t * 12 + (s > 0 ? 1 : 0)) % 2 ? NP.c : NP.C; fx.fillRect(Math.round(cx + s * (R + 3)), Math.round(cy - 2), 1, 3);
    }
  }
  function dotted(pts, col, t, step = 3) { // pointillé qui défile, en coordonnées logiques
    let acc = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], L = Math.hypot(x1 - x0, y1 - y0);
      for (let s = (step * 2 - (acc + t * 40) % (step * 2)); s < L; s += step * 2) { fx.fillStyle = col; fx.fillRect(Math.round((x0 + (x1 - x0) * s / L) / 2) - 1, Math.round((y0 + (y1 - y0) * s / L) / 2) - 1, 2, 2); }
      acc += L;
    }
  }
  function viseur(x, y, col) { fx.fillStyle = col; for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) { fx.fillRect(Math.round(x / 2 + a * 5), Math.round(y / 2 + b * 5), 1, 1); fx.fillRect(Math.round(x / 2 + a * 4), Math.round(y / 2 + b * 4), 1, 1); } }
  // Trajectoire de la Carambole : un rebond sur un bord (miroir), qui passe par le vaisseau.
  function caramboleLine(bx, by, px, py, side) {
    const wx = side < 0 ? 8 : W - 8, mx = 2 * wx - px; // vaisseau reflété dans le bord
    const k = (wx - bx) / (mx - bx), hy = by + (py - by) * k;
    const ex = px + (px - wx) * 0.6, ey = py + (py - hy) * 0.6;
    return [[bx, by], [wx, hy], [px, py], [ex, ey]];
  }
  // Sonde : une mini-broyeuse ; plus elle est profonde dans l'anneau, plus elle est petite et sombre.
  function drawSonde(e, variant) {
    const x = e.x / 2, y = e.y / 2, d = e.depth || 0, t = e.t, blink = Math.floor(t * 6) % 2;
    if (e.blockK > 0.04) { // le petit bloc remonte sous elle
      fx.globalAlpha = 0.25 + 0.75 * e.blockK;
      blit(iceFrame('small', e.side > 0 ? 2 : 0, Math.floor(t * 8) % 16, false, false), e.x, e.y + 14, 1.3 * e.blockK);
      fx.globalAlpha = 1;
    }
    if (d > 0.7) { fx.fillStyle = blink ? '#4a5468' : '#2a3044'; fx.fillRect(Math.round(x), Math.round(y), 1, 1); return; }
    if (d > 0.35) {
      pxEllipse(x, y, 3, 3, '#2a3044');
      for (let k = 0; k < 4; k++) { const a = t * 4 + k * Math.PI / 2; fx.fillStyle = '#6a7690'; fx.fillRect(Math.round(x + Math.cos(a) * 4), Math.round(y + Math.sin(a) * 4), 1, 1); }
      fx.fillStyle = '#a84a08'; fx.fillRect(Math.round(x), Math.round(y), 1, 1);
      return;
    }
    const R = 5, spin = t * 4, flash = variant === 'flash';
    for (const sd of [-1, 1]) pxLine(x + sd * 3, y + 4, x + sd * 4, y + 7, '#8d9ab2'); // pinces
    for (let k = 0; k < 6; k++) { // dents
      const a = spin + k / 6 * Math.PI * 2, b = 0.3;
      pxFillPoly([[x + Math.cos(a - b) * (R - 1), y + Math.sin(a - b) * (R - 1)], [x + Math.cos(a + b) * (R - 1), y + Math.sin(a + b) * (R - 1)], [x + Math.cos(a) * (R + 3), y + Math.sin(a) * (R + 3)]], flash ? '#ffffff' : '#b8c4d8');
    }
    pxEllipse(x, y, R, R, flash ? '#8d9ab2' : '#2a3044');
    for (let k = 0; k < 12; k++) { const a = spin + k / 12 * Math.PI * 2; fx.fillStyle = k % 2 ? '#ffb02e' : '#1c2232'; fx.fillRect(Math.round(x + Math.cos(a) * 3.5), Math.round(y + Math.sin(a) * 3.5), 1, 1); }
    const [dx, dy] = lookDir(e.x, e.y);
    fx.fillStyle = NP.o; fx.fillRect(Math.round(x - 1 + dx * 0.5), Math.round(y - 1 + dy * 0.5), 2, 2);
    if (e.hp < e.maxHp) { // vie : barre sous la sonde
      fx.fillStyle = NP.d; fx.fillRect(Math.round(x - 6), Math.round(y - 11), 13, 1);
      fx.fillStyle = e.def.color; fx.fillRect(Math.round(x - 6), Math.round(y - 11), Math.max(0, Math.round(13 * e.hp / e.maxHp)), 1);
    }
  }
  // Broyeuse : câble, bloc hissé, annonces (Carambole bleue, Débâcle orange).
  function drawBroyeuse(e) {
    const t = e.t, rage = raging(e), x = e.x / 2, y = e.y / 2, blink = Math.floor(t * 6) % 2;
    if (e.paths) for (const p of e.paths) { // annonce figée au début : elle passe par la position du vaisseau
      dotted(p.P.slice(0, 3), blink ? '#d8f2ff' : '#76b8e4', t, 6);
      const [wx, hy] = p.P[1];
      fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(wx / 2) - (p.side < 0 ? 0 : 1), Math.round(hy / 2) - 3, 2, 7);
      if (p.split) for (const br of p.branches) dotted(br, blink ? '#ffb43a' : '#a84a08', t, 6);
      viseur(p.P[2][0], p.P[2][1], '#d8f2ff');
    }
    const g = e.grab;
    if (g && e.phase !== 'aim') { // câble en perspective : maillons de plus en plus serrés et sombres vers le fond de l'anneau
      const x0 = e.x, y0 = e.y + 28, CAB = ['#b8c4d8', '#8d9ab2', '#4a5468', '#2a3044', '#1c2232'], n = 18, d = g.depth;
      const ey = g.tipY - (e.phase === 'hoist' ? 26 * g.k : 0); // le câble s'arrête au sommet du bloc (glace translucide)
      for (let i = 0; i <= n; i++) {
        const q = i / n, f = Math.sin(q * Math.PI / 2); // raccourci : les maillons se tassent en s'éloignant
        const c = Math.min(4, Math.floor(q * d * 3.99) + (i % 2)), cy = y0 + (ey - y0) * f;
        if (cy > y0 - 1) { fx.fillStyle = CAB[c]; fx.fillRect(Math.round((x0 + (g.tipX - x0) * f) / 2), Math.round(cy / 2), 1, 1); }
      }
      if (e.phase === 'dive' || g.k < 0.15) { // grappin : rétrécit et s'éteint en profondeur
        const w = d > 0.85 ? 0 : d > 0.45 ? 1 : 2;
        fx.fillStyle = d > 0.7 ? '#7a3a08' : '#ffb02e';
        fx.fillRect(Math.round(g.tipX / 2) - w, Math.round(g.tipY / 2) - 1, w * 2 + 1, 1);
      }
      if (e.phase === 'hoist') {
        if (g.k < 0.04) { if (blink) { fx.fillStyle = '#76b8e4'; fx.fillRect(Math.round(g.tipX / 2), Math.round(g.tipY / 2) + 1, 1, 1); } } // reflet du bloc au fond
        else {
          fx.globalAlpha = 0.25 + 0.75 * g.k; // il sort de l'ombre de l'anneau
          blit(iceFrame('big', 1, Math.floor(t * 8) % 16, false, false), g.tipX, g.tipY, 1.4 * g.k);
          fx.globalAlpha = 1;
        }
      }
    }
    if (g && e.phase === 'aim') { // le bloc dans les pinces, secoué par la couronne
      const x0 = e.x, y0 = e.y + 28;
      for (let s = 0; s < g.tipY - 26 - y0; s += 5) { fx.fillStyle = (s / 5) % 2 ? '#8d9ab2' : '#3a4258'; fx.fillRect(Math.round(x0 / 2), Math.round((y0 + s) / 2), 1, 1); }
      blit(iceFrame('big', 1, Math.floor(t * 24) % 16, false, false), g.tipX + (blink ? 1 : -1), g.tipY, 1.4);
    }
    const bo = e.boulet;
    if (bo) { // Boulet : arc annoncé en double pointillé, câble jusqu'au grappin, bloc mordu au bord
      const [Dx, Dy] = bo.D, A = bo.arc[0];
      if (e.phase === 'reach') {
        const band = (dr) => bo.arc.map(([px, py]) => [Dx + (px - Dx) * (bo.R + dr) / bo.R, Dy + (py - Dy) * (bo.R + dr) / bo.R]);
        dotted(band(-16), blink ? '#d8f2ff' : '#76b8e4', t, 6); dotted(band(16), blink ? '#d8f2ff' : '#76b8e4', t, 6);
        viseur(bo.P[0], bo.P[1], '#d8f2ff');
        msCable(Dx, Dy, Dx + (A[0] + bo.side * 14 - Dx) * bo.k, Dy + (A[1] - Dy) * bo.k);
        if (bo.k >= 1) {
          blit(iceFrame('big', 1, Math.floor(t * 24) % 16, false, false), A[0] + (blink ? 1 : -1), A[1], 1.4); // le bloc mordu, secoué
          fx.fillStyle = '#ffb02e'; fx.fillRect(Math.round(A[0] / 2) - 1, Math.round(A[1] / 2) - 9, 3, 2); // grappin
        }
        msChevrons(A[0] - bo.side * 18, A[1], -bo.side, 0, 2, blink ? '#ffffff' : '#76b8e4');
      } else if (e.phase === 'swing' && bo.blk && !bo.blk.dead) {
        msCable(Dx, Dy, bo.blk.x, bo.blk.y);
        fx.fillStyle = '#ff9a1e'; fx.fillRect(Math.round(bo.blk.x / 2) - 1, Math.round(bo.blk.y / 2) - 9, 3, 2);
      } else if (e.phase === 'retract') { const k = e.phaseT / 0.4, [ex, ey] = bo.arc[bo.arc.length - 1]; msCable(Dx, Dy, Dx + (ex - Dx) * k * 0.5, Dy + (ey - Dy) * k * 0.5); }
    }
    drawForeuse(x, y, t * (e.phase === 'aim' ? 2.2 : 1), rage);
  }
  // ----- Menaces naturelles du monde 4 (v2.7) : elles viennent d'ailleurs que de devant, avec une annonce courte -----
  // Carambolage : deux gros blocs entrent par les côtés et se percutent sur le vaisseau (cible rouge), puis 24 éclats
  //   sur deux vitesses au niveau Geek galactique, un seul disque de 12 en dessous (v4.0.2).
  // Comète : deux comètes de glace arrivent par derrière en suivant l'anneau, sur un arc qui passe par le vaisseau
  //   (annoncé une seconde par toute la bande balayée, v4.0.2 ; 0,5 s avant) ;
  //   certaines plongent ensuite dans la géante (impact dans le décor).
  // Programmées à chaque vague, réparties sur le temps d'apparition des ennemis (donc pas moins nombreuses avec un bon build) :
  //   comètes dès la vague 31, carambolages dès la 33, de plus en plus nombreux jusqu'à la 39.
  let threats = [], tShots = [], threatPlan = [], threatClock = 0, threatAuto = null, threatHits = 0, threatHitCd = 0;
  const THREAT_P = { collision: 3.4, comete: 2.8 }; // écart en boucle (debug.threat)
  const THREAT_SRC = { collision: 'Carambolage', comete: 'Comète' };
  const THREAT_IDS = Object.keys(THREAT_P);
  function threatCounts(n) { // [paires de comètes, carambolages] de la vague n
    if (worldOf(n) !== 4 || isBossWave(n)) return [0, 0];
    return [1 + Math.floor((n - 31) / 3), n >= 36 ? 2 : n >= 33 ? 1 : 0]; // comètes 1 / 2 / 3 (31, 34, 37) ; carambolages 1 / 2 (33, 36)
  }
  function planThreats(n, queue) {
    threatClock = 0; threatPlan = [];
    const [nC, nK] = threatCounts(n), list = shuffle([...Array(nC).fill('comete'), ...Array(nK).fill('collision')]);
    if (!list.length) return;
    const span = Math.max(10, queue.reduce((t, q) => t + q.delay, 0) - 2), step = span / list.length;
    list.forEach((id, j) => threatPlan.push({ t: 3 + j * step + rand(0, step * 0.5), id }));
  }
  function tShot(x, y, vx, vy, r, kind, source, life = 6) { tShots.push({ x, y, vx, vy, r, kind, source, life }); }
  function threatHit(src) { // coup reçu (compté aussi en invincible pour le banc d'essai, une fois par 0,6 s)
    if (threatHitCd > 0 || player.inv > 0) return;
    threatHits++; threatHitCd = 0.6; damagePlayer(src);
  }
  function startThreat(id) {
    const px = player.x, py = player.y;
    if (id === 'collision') {
      const C = [clamp(px, 50, W - 50), clamp(py, 140, H - 50)];
      threats.push({ id, t: 0, T: sigWarn(0.9), C, A: [-34, C[1] - rand(70, 170)], B: [W + 34, C[1] - rand(70, 170)] });
      sfx('whoosh');
    } else if (id === 'comete') threats.push({ id, t: 0, n: 0 });
  }
  function updateThreats(dt) {
    threatHitCd = Math.max(0, threatHitCd - dt);
    for (const m of impacts4) m.t += dt;
    if (divers4.length) updateDivers4(dt);
    impacts4 = impacts4.filter((m) => m.t < IMPACT4_T);
    if (threatPlan.length) { // la vague finie, ce qui n'est pas parti est oublié (pas de menace entre deux vagues)
      threatClock += dt;
      if (!spawnQueue.length && !enemies.length) threatPlan = [];
      while (threatPlan.length && threatClock >= threatPlan[0].t) startThreat(threatPlan.shift().id);
    }
    if (threatAuto) { threatAuto.cd -= dt; if (threatAuto.cd <= 0) { threatAuto.cd = THREAT_P[threatAuto.id]; startThreat(threatAuto.id); } }
    const shotK = runDiff.shot;
    for (const h of threats) {
      h.t += dt;
      if (h.id === 'collision') {
        const u = Math.min(1, h.t / h.T);
        for (const P of [h.A, h.B]) { const x = P[0] + (h.C[0] - P[0]) * u, y = P[1] + (h.C[1] - P[1]) * u; if ((x - player.x) ** 2 + (y - player.y) ** 2 < (15 + player.r) ** 2) threatHit(THREAT_SRC.collision); }
        if (u >= 1) {
          h.done = true;
          const [cx, cy] = h.C;
          if ((cx - player.x) ** 2 + (cy - player.y) ** 2 < (34 + player.r) ** 2) threatHit(THREAT_SRC.collision);
          // Geek galactique : 24 éclats sur deux vitesses (double éjection) ; en dessous (v4.0.2), un seul disque de 12 éclats
          const two = runDiff.n >= 3, n = two ? 24 : 12, a0 = rand(0, 6.28);
          for (let k = 0; k < n; k++) { const a = a0 + k * 6.2832 / n + rand(-0.08, 0.08), sp = (two && k % 2 ? rand(150, 190) : rand(220, 260)); tShot(cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 5, 'debris', THREAT_SRC.collision, 1.8); }
          explode(cx, cy, '#d8f2ff', 26, 220); rings.push({ x: cx, y: cy, r: 8, max: 52, life: 0.35, color: '#d8f2ff' });
          shake = Math.max(shake, 9); sfx('blast'); vibrate(60);
        }
      } else if (h.id === 'comete') { // deux comètes ; au moins une plonge dans la géante si l'impact tombe sur sa partie visible
        if (h.n < 2 && h.t >= h.n * 0.7) {
          const c = cometPlan(h.n === 1 && !h.plunged ? 1 : 0.5);
          if (c.plunge) h.plunged = true;
          threats.push(c); h.n++; sfx('charge');
        }
        if (h.n >= 2) h.done = true;
      } else if (h.id === 'comet') updateComet(h, dt * shotK);
    }
    threats = threats.filter((h) => !h.done);
    for (const b of tShots) {
      b.x += b.vx * dt * shotK; b.y += b.vy * dt * shotK; b.life -= dt;
      if (hit(b, player)) { threatHit(b.source); b.life = 0; }
    }
    tShots = tShots.filter((b) => b.life > 0 && b.x > -60 && b.x < W + 60 && b.y > -60 && b.y < H + 60);
  }
  function clearThreats() { threats = []; tShots = []; threatPlan = []; impacts4 = []; divers4 = []; threatAuto = null; }
  // Comète : un bloc de glace sur une orbite qui suit l'anneau (cercle centré sur la géante, à peine elliptique).
  // Elle arrive par derrière (bas ou bord droit de l'écran) et passe par la position du vaisseau au début de l'annonce.
  // Certaines plongent ensuite vers la géante, qui est dans le décor : elles quittent d'abord le plan du jeu,
  //   'dessous'   : elle s'enfonce sous l'anneau (rapetisse, s'assombrit, ralentit, devient inoffensive) puis descend lentement ;
  //   'horsecran' : elle sort de l'écran, et 0,5 s plus tard on la voit, petite et lente, plonger sous nous vers la géante.
  // Impact dans le décor : point bleu → blanc → jaune → orange → il redevient vert.
  let impacts4 = [], divers4 = [], cometDive = 'mix'; // 'mix' : chaque comète tire au sort sa façon de plonger
  const IMPACT4_T = 3.4, COMET_V = 640, COMET_VBG = 105, COMET_U1 = 0.3;
  const giant4 = () => ({ x: (PW + RING4.dx) * 2, y: PH * RING4.cy * 2, r: RING4.Rp * 2 });
  const smooth01 = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
  function cometR(c, a) { // rayon de l'orbite à l'angle a : u < 0 avant le vaisseau, u > 0 après
    const u = c.s * (a - c.th0);
    if (u <= 0) return c.R * (1 + 0.05 * u);
    if (!c.plunge || c.mode !== 'dessous' || u <= COMET_U1) return c.R * (1 + 0.12 * u);
    const r1 = c.R * (1 + 0.12 * COMET_U1); // à partir de là, la spirale se resserre doucement vers la géante
    return r1 + (c.G.r * 0.8 - r1) * smooth01((u - COMET_U1) / (c.plunge - COMET_U1));
  }
  const cometXY = (c, a) => { const r = cometR(c, a); return [c.G.x + Math.cos(a) * r, c.G.y + Math.sin(a) * r]; };
  const visible4 = (G, x, y) => x > G.x - G.r + 16 && x < W - 14 && y > 80 && y < H - 50; // sur la partie visible de la géante
  function cometPlan(pPlunge) {
    const G = giant4(), px = player.x, py = player.y;
    const R = Math.hypot(px - G.x, py - G.y), th0 = Math.atan2(py - G.y, px - G.x);
    const s = Math.cos(th0) < 0 ? 1 : -1; // sens qui la fait remonter l'écran au passage du vaisseau
    const c = { id: 'comet', t: 0, G, R, th0, s, plunge: 0, mode: cometDive === 'mix' ? (Math.random() < 0.5 ? 'dessous' : 'horsecran') : cometDive, warn: sigWarn(1), hist: [], fly: false, sink: 0 };
    let a = th0;
    for (let k = 0; k < 600; k++) { a -= s * 0.01; const [x, y] = cometXY(c, a); if (x < -24 || x > W + 24 || y < -24 || y > H + 24) break; }
    c.a0 = a; c.a = a;
    if (Math.random() < pPlunge) {
      if (c.mode === 'dessous') {
        for (let d = COMET_U1 + 0.75; d <= COMET_U1 + 2.4; d += 0.05) { const b = th0 + s * d, ix = G.x + Math.cos(b) * G.r * 0.8, iy = G.y + Math.sin(b) * G.r * 0.8; if (visible4(G, ix, iy)) { c.plunge = d; break; } }
      } else c.plunge = 1;
    }
    // Annonce (v4.0.2) : toute la bande que la comète va balayer, de son entrée à sa sortie de l'écran
    //   (ou jusqu'à ce qu'elle s'enfonce sous l'anneau), comme la colonne de la Lamproie.
    c.path = [];
    for (let b = a, k = 0; k < 800; k++, b += s * 0.015) {
      const u = s * (b - th0), [x, y] = cometXY(c, b);
      c.path.push([x, y]);
      if (c.plunge && c.mode === 'dessous' && u > COMET_U1 + 0.04) break;
      if (u > 0 && (x < -30 || x > W + 30 || y < -30 || y > H + 30)) break;
    }
    return c;
  }
  function updateComet(c, dt) {
    if (c.t < c.warn) return;
    if (!c.fly) { c.fly = true; sfx('whoosh'); }
    const u0 = c.s * (c.a - c.th0), sinking = c.plunge && c.mode === 'dessous' && u0 > COMET_U1;
    if (sinking) c.sink += dt;
    const v = sinking ? COMET_VBG + (COMET_V - COMET_VBG) * Math.exp(-c.sink / 0.3) : COMET_V; // ralentit en s'enfonçant
    const [x0, y0] = cometXY(c, c.a);
    c.a += c.s * v * dt / cometR(c, c.a);
    const [x, y] = cometXY(c, c.a), u = c.s * (c.a - c.th0);
    c.hist.unshift([x0, y0]); if (c.hist.length > 18) c.hist.pop();
    c.x = x; c.y = y; c.depth = Math.min(1, c.sink / 0.8); // 0 : dans le plan du jeu ; 1 : sous l'anneau, dans le décor
    if (c.depth < 0.3 && (x - player.x) ** 2 + (y - player.y) ** 2 < (9 + player.r) ** 2) threatHit(THREAT_SRC.comete);
    if (c.plunge && c.mode === 'dessous' && u >= c.plunge) { c.done = true; impacts4.push({ x, y, t: 0 }); sfx('thump'); return; }
    if (u > 0.2 && (x < -40 || x > W + 40 || y < -40 || y > H + 40)) {
      c.done = true;
      if (c.plunge && c.mode === 'horsecran') { // on la revoit 0,5 s plus tard, sous nous, qui plonge vers la géante
        const G = c.G, b = Math.PI + rand(-0.4, 0.4), I = [G.x + Math.cos(b) * G.r * 0.8, G.y + Math.sin(b) * G.r * 0.8];
        if (!visible4(G, I[0], I[1])) { I[0] = clamp(I[0], G.x - G.r + 20, W - 18); I[1] = clamp(I[1], 90, H - 60); }
        const S = [clamp(x, 4, W - 4), clamp(y, 4, H - 4)], L = Math.hypot(I[0] - S[0], I[1] - S[1]);
        const C = [(S[0] + I[0]) / 2 - (I[1] - S[1]) * 0.35 * c.s, (S[1] + I[1]) / 2 + (I[0] - S[0]) * 0.35 * c.s]; // courbe douce
        divers4.push({ t: -0.5, S, C, I, dur: Math.max(1.6, L / COMET_VBG), hist: [] });
      }
    }
  }
  function updateDivers4(dt) {
    for (const d of divers4) {
      d.t += dt;
      if (d.t < 0) continue;
      const e = smooth01(d.t / d.dur) * 0.85 + (d.t / d.dur) * 0.15, q = 1 - e; // lente, régulière
      const x = q * q * d.S[0] + 2 * q * e * d.C[0] + e * e * d.I[0], y = q * q * d.S[1] + 2 * q * e * d.C[1] + e * e * d.I[1];
      if (d.x != null) { d.hist.unshift([d.x, d.y]); if (d.hist.length > 14) d.hist.pop(); }
      d.x = x; d.y = y; d.k = Math.min(1, d.t / d.dur);
      if (d.t >= d.dur) { d.done = true; impacts4.push({ x: d.I[0], y: d.I[1], t: 0 }); sfx('thump'); }
    }
    divers4 = divers4.filter((d) => !d.done);
  }
  function cometTail(x, y, hist, sc, dim) { // traîne : voile bleu transparent, large à la tête, effilé vers l'arrière
    const n = Math.min(hist.length, 12); if (n < 2) return;
    const P = [[x / 2, y / 2]]; for (let i = 0; i < n; i++) P.push([hist[i][0] / 2, hist[i][1] / 2]);
    for (const [col, k, a] of [['#3e7eb0', 1, 0.3], ['#76b8e4', 0.5, 0.28]]) {
      const L = [], R = [];
      for (let i = 0; i <= n; i++) {
        const p = P[i], q = P[Math.min(n, i + 1)], o = P[Math.max(0, i - 1)], dx = q[0] - o[0], dy = q[1] - o[1], m = Math.hypot(dx, dy) || 1;
        const w = 4.5 * sc * k * (1 - i / n) ** 0.8;
        L.push([p[0] - dy / m * w, p[1] + dx / m * w]); R.push([p[0] + dy / m * w, p[1] - dx / m * w]);
      }
      fx.globalAlpha = a * (dim > 0.5 ? 0.75 : 1); pxFillPoly(L.concat(R.reverse()), col);
    }
    fx.globalAlpha = 1;
  }
  function drawCometBody(x, y, hist, sc, dim) { // dim : 0 dans le plan du jeu, 1 dans le décor (plus sombre, sans éclat)
    cometTail(x, y, hist, sc, dim); // plus de points blancs dans la queue (retour du joueur) : la traîne seule
    const X = x / 2, Y = y / 2;
    if (dim > 0.5) { pxEllipse(X, Y, 3.5 * sc, 3.5 * sc, '#3e7eb0'); pxEllipse(X, Y, 2.4 * sc, 2.4 * sc, '#9fe8ff'); fx.fillStyle = '#d8f2ff'; fx.fillRect(Math.round(X), Math.round(Y), 1, 1); return; }
    pxEllipse(X, Y, 5 * sc, 5 * sc, '#3e7eb0'); pxEllipse(X - 0.5, Y - 0.5, 3.8 * sc, 3.8 * sc, '#9fe8ff'); pxEllipse(X - 1, Y - 1, 2 * sc, 2 * sc, '#ffffff');
  }
  // Bande de la comète, dessinée comme la colonne de la Lamproie mais plus transparente : trame de glace légère qui se
  // densifie, bords en tirets, et le cœur de la trajectoire en pointillé qui défile.
  const COMET_BAND = 30;
  function cometBand(c, k, blink, t) {
    const P = c.path, n = P.length; if (n < 2) return;
    const L = [], R = [], hw = COMET_BAND / 2;
    for (let i = 0; i < n; i++) {
      const q = P[Math.min(n - 1, i + 1)], o = P[Math.max(0, i - 1)], dx = q[0] - o[0], dy = q[1] - o[1], m = Math.hypot(dx, dy) || 1;
      L.push([(P[i][0] - dy / m * hw) / 2, (P[i][1] + dx / m * hw) / 2]); R.push([(P[i][0] + dy / m * hw) / 2, (P[i][1] - dx / m * hw) / 2]);
    }
    fx.globalAlpha = 0.14;
    pxFillPoly(L.concat(R.slice().reverse()), ditherPattern('#9fe8ff', 2 + Math.floor(k * 4)));
    fx.globalAlpha = 0.3 + 0.2 * k;
    const phase = Math.floor((c.warn - c.t) * 20);
    for (const E of [L, R]) for (let i = 0; i + 1 < n; i++) pxLine(E[i][0], E[i][1], E[i + 1][0], E[i + 1][1], '#9fe8ff', 3, phase);
    fx.globalAlpha = 1;
    dotted(P, blink ? '#ffffff' : '#9fe8ff', t, 5);
  }
  function drawComet(c, t, blink) {
    if (!c.fly) { // annonce : l'arc en pointillé, une lueur de glace au bord par où elle entre, la cible sur le vaisseau
      const k = c.t / c.warn, [ex, ey] = cometXY(c, c.a0), X = clamp(ex, 0, W) / 2, Y = clamp(ey, 0, H) / 2;
      cometBand(c, k, blink, t);
      const rr = 4 + 8 * k;
      pxEllipse(X, Y, rr + 2, rr + 2, '#2a4a70'); pxEllipse(X, Y, rr, rr, blink ? '#9fe8ff' : '#3e7eb0'); pxEllipse(X, Y, rr * 0.5, rr * 0.5, '#ffffff');
      const [vx, vy] = cometXY(c, c.th0); viseur(vx, vy, blink ? '#ffffff' : '#9fe8ff');
      return;
    }
    if (c.depth > 0.5) return; // sous l'anneau : dessinée avec le décor (drawImpacts4)
    drawCometBody(c.x, c.y, c.hist, 1 - 0.5 * c.depth, 0);
  }
  function drawImpacts4() { // décor : comètes qui plongent sous nous, puis impact sur la géante
    for (const c of threats) if (c.id === 'comet' && c.fly && c.depth > 0.5) drawCometBody(c.x, c.y, c.hist, 0.75 - 0.4 * smooth01((c.depth - 0.5) * 2 + c.sink / 3), 1);
    for (const d of divers4) if (d.t >= 0 && d.x != null) drawCometBody(d.x, d.y, d.hist, 0.85 - 0.4 * d.k, 1);
    for (const m of impacts4) {
      const X = m.x / 2, Y = m.y / 2, t = m.t;
      let col, r;
      if (t < 0.15) { col = '#9fe8ff'; r = 1; }
      else if (t < 0.5) { col = '#ffffff'; r = 1 + 3 * (t - 0.15) / 0.35; }
      else if (t < 1.1) { col = '#ffe14d'; r = 4; }
      else if (t < 1.9) { col = '#ff9a1e'; r = 4 - (t - 1.1) * 1.5; }
      else { col = '#5dff8a'; r = 2.8 - (t - 1.9) * 1.2; }
      if (t > 0.15 && t < 1.4) { const q = (t - 0.15) / 1.25; fx.globalAlpha = 1 - q; pxCircle(X, Y, 3 + 16 * q, t < 0.5 ? '#ffffff' : '#ffe14d'); fx.globalAlpha = 1; } // onde de choc
      if (t > 1.9) { const q = (t - 1.9) / (IMPACT4_T - 1.9); fx.globalAlpha = 0.6 * (1 - q); pxCircle(X, Y, 6 + 10 * q, '#1e8a44'); fx.globalAlpha = 1 - q; } // nuages qui se referment
      if (t >= 1.1 && t < 1.9) pxEllipse(X, Y, r + 1, r + 1, '#a84a08');
      pxEllipse(X, Y, Math.max(0.5, r), Math.max(0.5, r), col);
      if (t >= 0.15 && t < 1.1) { fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(X), Math.round(Y), 1, 1); }
      fx.globalAlpha = 1;
    }
  }
  function drawThreats() {
    const t = performance.now() / 1000, blink = Math.floor(t * 10) % 2;
    for (const h of threats) {
      if (h.id === 'collision') {
        const u = Math.min(1, h.t / h.T), [cx, cy] = h.C, r = (40 - 18 * u) / 2;
        pxCircle(cx / 2, cy / 2, r, blink ? '#ffffff' : '#ff3d6e'); pxCircle(cx / 2, cy / 2, r + 2, '#8e1438');
        for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) pxLine(cx / 2 + a * (r - 3), cy / 2 + b * (r - 3), cx / 2 + a * (r + 4), cy / 2 + b * (r + 4), '#ff3d6e');
        for (const P of [h.A, h.B]) {
          const x = P[0] + (cx - P[0]) * u, y = P[1] + (cy - P[1]) * u, L = Math.hypot(cx - P[0], cy - P[1]);
          msBlock(x, y, 'big', (cx - P[0]) / L, (cy - P[1]) / L, Math.floor(t * 10));
        }
      } else if (h.id === 'comet') drawComet(h, t, blink);
    }
    for (const b of tShots) debris4(b);
  }
  // Éclat de glace : gros, avec un halo bleu pour bien se voir sur l'anneau. Depuis la v2.8, tous les petits tirs
  // clairs du monde 4 (copeaux de la Broyeuse, éclats de la grue et de l'Éruption) sont dessinés ainsi.
  function debris4(b) {
    const X = Math.round(b.x / 2), Y = Math.round(b.y / 2), sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp;
    fx.fillStyle = '#2a4a70'; fx.fillRect(Math.round(X - ux * 3), Math.round(Y - uy * 3), 2, 2);
    pxEllipse(X, Y, 2.6, 2.6, '#3e7eb0'); fx.fillStyle = '#9fe8ff'; fx.fillRect(X - 1, Y - 1, 3, 3); fx.fillStyle = '#ffffff'; fx.fillRect(X, Y - 1, 1, 2);
  }
  // Morceau du disque d'accrétion (onde de l'Ouroboros) : braise brûlante à traînée, lisible sur le fond noir.
  const DISC5_C = [['#ffffff', '#ffb050', '#a0401a'], ['#fff0c0', '#ff8a3a', '#7a2a12'], ['#ffffff', '#ffd27a', '#b0561c']];
  function discShard5(b) {
    const X = Math.round(b.x / 2), Y = Math.round(b.y / 2), sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp, C = DISC5_C[b.hue || 0];
    for (let k = 4; k >= 1; k--) { fx.fillStyle = k > 2 ? C[2] : C[1]; fx.fillRect(Math.round(X - ux * k * 2), Math.round(Y - uy * k * 2), 2, 2); }
    pxEllipse(X, Y, 2.6, 2.6, C[2]); fx.fillStyle = C[1]; fx.fillRect(X - 1, Y - 1, 3, 3); fx.fillStyle = C[0]; fx.fillRect(X, Y - 1, 1, 2);
  }
  // ----- Maquettes v2.6.1 : menaces par les côtés et par derrière (monde 4), dessin seul : debug.mockS(id, f, x, y) -----
  // Vagues : 'convoi' (train de glace sur une bande de l'anneau), 'patineur' (glisse le long d'un bord, tire en travers),
  // 'meteore' (bloc chauffé qui double le vaisseau par derrière), 'flanc' (Berger qui entre par le côté, files horizontales).
  // Broyeuse : 'base1' (Carambole à 2 blocs), 'base2' (Débâcle en 3 éclats), 'boulet' (bloc au bout du câble, en pendule),
  // 'ricochet' (rebond sur le bas de l'écran, retour par derrière), 'foret' (laser vertical qui balaie, fin annoncée).
  // f : avancement, de 0 (annonce) à 1. Le reste du jeu est figé avec hold().
  let mockS = null;
  function msBlock(x, y, sz, ux, uy, fr = 3) { // bloc lancé, avec sa traînée de givre (comme la Carambole)
    const X = x / 2, Y = y / 2;
    for (let k = 1; k <= 7; k++) { fx.fillStyle = k < 3 ? '#d8f2ff' : k < 5 ? '#76b8e4' : '#2a4a70'; fx.fillRect(Math.round(X - ux * k * 3), Math.round(Y - uy * k * 3), 2, 2); }
    blit(iceFrame(sz, 1, fr % 16, false, false), x, y, sz === 'big' ? 1.4 : 1.3);
  }
  function msChevrons(x, y, dx, dy, n, col) { // flèches d'annonce au bord de l'écran (coordonnées logiques)
    for (let i = 0; i < n; i++) {
      const cx = x / 2 + dx * i * 5, cy = y / 2 + dy * i * 5, px = -dy, py = dx;
      pxLine(cx - dx * 3 + px * 3, cy - dy * 3 + py * 3, cx, cy, col);
      pxLine(cx - dx * 3 - px * 3, cy - dy * 3 - py * 3, cx, cy, col);
    }
  }
  function msCable(x0, y0, x1, y1) { // câble tendu : maillons alternés
    const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 5));
    for (let i = 0; i <= n; i++) { const q = i / n; fx.fillStyle = i % 2 ? '#8d9ab2' : '#3a4258'; fx.fillRect(Math.round((x0 + (x1 - x0) * q) / 2), Math.round((y0 + (y1 - y0) * q) / 2), 1, 1); }
  }
  function msPatineur(x, y, side, firing) { // Patineur : coque fuselée verticale, lame de glace côté bord, canon vers l'intérieur
    const X = x / 2, Y = y / 2, s = -side;
    for (let k = 1; k <= 8; k++) { fx.fillStyle = k < 3 ? '#ffffff' : k < 6 ? '#76b8e4' : '#2a4a70'; fx.fillRect(Math.round(X - s * (6 + (k % 2))), Math.round(Y - 14 - k * 2), 1, 2); } // gerbe de givre : il patine sur le bord
    pxLine(X - s * 6, Y - 14, X - s * 6, Y + 14, '#ffffff'); pxLine(X - s * 7, Y - 11, X - s * 7, Y + 11, '#76b8e4'); // lame
    const hull = [[X - s * 5, Y - 14], [X + s * 3, Y - 8], [X + s * 6, Y + 4], [X + s * 2, Y + 10], [X - s * 5, Y + 14]];
    pxFillPoly(hull, '#4a5468'); pxPoly(hull, '#d8f2ff');
    for (let k = -8; k <= 8; k += 4) { fx.fillStyle = NP.o; fx.fillRect(Math.round(X - s * 3), Math.round(Y + k), 1, 2); } // rayures de chantier
    fx.fillStyle = '#8d9ab2'; fx.fillRect(Math.round(X + s * 5) - (s < 0 ? 5 : 0), Math.round(Y) - 1, 6, 3); // canon
    fx.fillStyle = '#1c2232'; fx.fillRect(Math.round(X) - 1, Math.round(Y - 6), 4, 4); fx.fillStyle = NP.o; fx.fillRect(Math.round(X + s), Math.round(Y - 5), 2, 2); fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(X + s), Math.round(Y - 5), 1, 1); // œil
    if (firing) { fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(X + s * 12) - 1, Math.round(Y) - 1, 3, 3); }
  }
  function msBolt(x, y, dir) { // tir horizontal du Patineur
    const X = Math.round(x / 2), Y = Math.round(y / 2);
    for (let k = 1; k <= 4; k++) { fx.fillStyle = k < 2 ? '#d8f2ff' : '#3e7eb0'; fx.fillRect(X - dir * k * 2, Y, 2, 1); }
    fx.fillStyle = '#ffffff'; fx.fillRect(X - 1, Y - 1, 3, 3); fx.fillStyle = '#9fe8ff'; fx.fillRect(X, Y - 1, 1, 3);
  }
  function msMeteor(x, y, ux, uy) { // bloc chauffé par le trou noir : orange, longue traînée
    const X = x / 2, Y = y / 2;
    for (let k = 1; k <= 16; k++) { fx.fillStyle = k < 3 ? '#ffb43a' : k < 6 ? '#ff6a1a' : k < 11 ? '#b8401a' : '#4a120c'; const w = k < 7 ? 3 : 2; fx.fillRect(Math.round(X - ux * k * 2.5) - 1, Math.round(Y - uy * k * 2.5) - 1, w, w); }
    pxEllipse(X, Y, 5, 5, '#7a1e10'); pxEllipse(X, Y, 4, 4, '#b8401a'); pxEllipse(X - 1, Y - 1, 2.5, 2.5, '#ff6a1a'); pxEllipse(X - 1, Y - 1, 1, 1, '#ffb43a');
    fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(X) - 1, Math.round(Y) - 2, 1, 1);
  }
  function msIce(x, y, sz, fr = 0) { blit(iceFrame(sz, fr % 3, fr % 16, false, false), x, y, 1); }
  function setupMockS() { // placements figés selon f (le Berger et la Broyeuse sont de vrais ennemis)
    enemies = enemies.filter((o) => !o.mockS);
    if (!mockS) return;
    const { id, f } = mockS, e = activeBoss;
    if (id === 'flanc') {
      const b = spawnEnemy('berger', W + 6 - (f < 0.5 ? 0 : (f - 0.5) * 2 * 60), player.y);
      b.mockS = true; b.entered = true; b.vx = -40; b.vy = 0;
    }
    if (e && e.pattern === 'broyeuse') {
      e.x = mockS.bx ?? W / 2; e.phase = 'patrol'; e.grab = null; e.paths = null; e.glow = 0;
      if (id === 'base1' || id === 'base2' || (id === 'ricochet' && f < 0.5)) {
        e.phase = 'aim'; e.glow = 0.6;
        e.grab = { x: e.x, y: e.y + 100, tipX: e.x, tipY: e.y + BROY_HOLD, depth: 0, k: 1 };
      }
      if (id === 'base2') e.hp = e.maxHp * 0.4;
      const bx = e.x, by = e.y + BROY_HOLD, px = player.x, py = player.y;
      if (id === 'base1') e.paths = [-1, 1].map((side) => ({ side, P: caramboleLine(bx, by, px, py, side), split: false }));
      if (id === 'base2') {
        const side = px > W / 2 ? -1 : 1, P = caramboleLine(bx, by, px, py, side), [wx, hy] = P[1];
        const a = Math.atan2(py - hy, px - wx);
        e.paths = [{ side, P, split: true, branches: [-0.42, 0.42].map((o) => [[wx, hy], [wx + Math.cos(a + o) * 900, hy + Math.sin(a + o) * 900]]) }];
      }
    }
  }
  function drawMockS() {
    const { id, f } = mockS, t = performance.now() / 1000, blink = Math.floor(t * 6) % 2;
    const px = player.x, py = player.y, ly = mockS.ly ?? py, e = activeBoss;
    if (id === 'convoi') { // un train de blocs porté par une bande de l'anneau traverse l'écran à hauteur du vaisseau
      const top = ly - 32, bot = ly + 32;
      dotted([[0, top], [W, top]], f < 0.4 && blink ? '#d8f2ff' : '#3e7eb0', t, 6);
      dotted([[0, bot], [W, bot]], f < 0.4 && blink ? '#d8f2ff' : '#3e7eb0', t, 6);
      if (f < 0.4) { msChevrons(10, ly, 1, 0, 3, blink ? '#ffffff' : '#76b8e4'); fx.fillStyle = '#d8f2ff'; for (let k = 0; k < 5; k++) fx.fillRect(0, Math.round(ly / 2) - 8 + k * 4, 1 + (k % 2), 2); }
      else {
        const head = -40 + (f - 0.4) / 0.6 * (W + 420);
        for (let i = 0; i < 6; i++) { const x = head - i * 66; if (x > -30 && x < W + 30) msBlock(x, ly + [0, -7, 5, -3, 7, -6][i], i % 3 === 1 ? 'mid' : 'big', 1, 0, i * 5); }
      }
    } else if (id === 'patineur') { // deux Patineurs glissent le long des bords en tirant en travers : un rideau qui descend
      const yL = mockS.yL ?? (py - 160 + f * 140);
      if (f >= 0.5) { // tirs déjà partis, en escalier (il descend en tirant)
        for (let k = 1; k <= 3; k++) msBolt(20 + k * 85 * (f + 0.1), yL - k * 26, 1);
      }
      dotted([[40, yL], [W, yL]], blink ? '#9fe8ff' : '#3e7eb0', t, 4); // visée du prochain tir
      msPatineur(16, yL, -1, f >= 0.5);
      const yR = (mockS.yR ?? 70) + f * 60;
      dotted([[0, yR], [W - 40, yR]], '#2a4a70', t, 4);
      msPatineur(W - 16, yR, 1, false);
      if (f < 0.5) msChevrons(W - 16, yR - 50, 0, 1, 2, blink ? '#ffffff' : '#76b8e4');
    } else if (id === 'meteore') { // un bloc chauffé par le trou noir double le vaisseau par derrière
      const sx = mockS.sx ?? px - 150, sy = H + 20, P = mockS.P ?? [px, py], ex = P[0] + (P[0] - sx) * 1.6, ey = P[1] + (P[1] - sy) * 1.6;
      const ux = (P[0] - sx) / Math.hypot(P[0] - sx, P[1] - sy), uy = (P[1] - sy) / Math.hypot(P[0] - sx, P[1] - sy);
      if (f < 0.5) {
        dotted([[sx, sy], P, [ex, ey]], blink ? '#ffb43a' : '#a84a08', t, 6);
        viseur(P[0], P[1], '#ffb43a');
        msChevrons(sx, H - 8, 0, -1, 3, blink ? '#ffffff' : '#ff6a1a');
        fx.fillStyle = blink ? '#ff6a1a' : '#7a1e10'; for (let k = -8; k <= 8; k++) fx.fillRect(Math.round(sx / 2) + k, Math.round(H / 2) - 1 - (Math.abs(k) < 4 ? 1 : 0), 1, 1 + (Math.abs(k) < 4 ? 1 : 0));
      } else {
        const u = (f - 0.5) / 0.5 * 1.3, mx = sx + (P[0] - sx) * u, my = sy + (P[1] - sy) * u;
        dotted([[mx, my], [ex, ey]], '#7a1e10', t, 6);
        msMeteor(mx, my, ux, uy);
      }
    } else if (id === 'flanc') { // le Berger entre par le côté : ses deux files de glace, horizontales, encadrent le vaisseau
      const bx = W + 6 - (f < 0.5 ? 0 : (f - 0.5) * 2 * 60), gap = 34;
      for (const sd of [-1, 1]) {
        const y = ly + sd * gap;
        if (f < 0.5) { dotted([[0, y], [W, y]], blink ? '#d8d2c4' : '#6a6458', t, 6); msChevrons(W - 10, y, -1, 0, 3, blink ? '#ffffff' : '#d8d2c4'); }
        else for (let j = 0; j < 4; j++) msIce(bx - 40 - j * 52 - (f - 0.5) * 2 * 120, y + (j % 2 ? 3 : -3), j === 3 ? 'big' : 'small', j + (sd > 0 ? 3 : 0));
      }
    } else if (id === 'boulet' && e) { // bloc accroché au câble, lâché du bord : il fauche en pendule à travers le vaisseau
      const D = [e.x, e.y + 20], P = mockS.P ?? [px, py], R = Math.hypot(P[0] - D[0], P[1] - D[1]);
      const side = P[0] < D[0] ? -1 : 1, wx = side < 0 ? 8 : W - 8, dyA = Math.sqrt(Math.max(0, R * R - (wx - D[0]) ** 2));
      const a0 = Math.atan2(dyA, wx - D[0]), a1 = Math.PI - a0; // du bord du vaisseau au bord opposé, en passant par le bas
      const arc = (r, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [D[0] + Math.cos(a) * r, D[1] + Math.sin(a) * r]; });
      if (f < 0.5) {
        dotted(arc(R - 16), blink ? '#d8f2ff' : '#76b8e4', t, 6); dotted(arc(R + 16), blink ? '#d8f2ff' : '#76b8e4', t, 6);
        viseur(P[0], P[1], '#d8f2ff');
        const A = [D[0] + Math.cos(a0) * R, D[1] + Math.sin(a0) * R];
        msCable(D[0], D[1], A[0] + side * 20, A[1]);
        msChevrons(wx + side * -4, A[1], -side, 0, 2, blink ? '#ffffff' : '#76b8e4');
        fx.fillStyle = '#ffb02e'; fx.fillRect(Math.round(wx / 2) - (side < 0 ? 1 : 0), Math.round(A[1] / 2) - 1, 2, 3); // le grappin mord le bloc, hors écran
      } else {
        const u = (f - 0.5) / 0.5 * 0.75, a = a0 + (a1 - a0) * u, bx = D[0] + Math.cos(a) * R, by = D[1] + Math.sin(a) * R;
        dotted(arc(R - 16).slice(Math.round(u * 40)), '#2a4a70', t, 6); dotted(arc(R + 16).slice(Math.round(u * 40)), '#2a4a70', t, 6);
        msCable(D[0], D[1], bx, by);
        const s = Math.sign(a1 - a0);
        msBlock(bx, by, 'big', -Math.sin(a) * s, Math.cos(a) * s, 7);
        fx.fillStyle = '#ff9a1e'; fx.fillRect(Math.round(bx / 2) - 1, Math.round(by / 2) - 10, 3, 2); // grappin
      }
    } else if (id === 'ricochet' && e) { // la Carambole rebondit sur le bas de l'écran et revient sur le vaisseau par derrière
      const bx = e.x, by = e.y + BROY_HOLD, P = mockS.P ?? [px, py], fy = H - 8, my = 2 * fy - P[1];
      const hx = bx + (P[0] - bx) * (fy - by) / (my - by), ex = P[0] + (P[0] - hx) * 0.8, ey = P[1] + (P[1] - fy) * 0.8;
      if (f < 0.5) {
        dotted([[bx, by], [hx, fy], P], blink ? '#d8f2ff' : '#76b8e4', t, 6);
        fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(hx / 2) - 3, Math.round(fy / 2), 7, 2);
        viseur(P[0], P[1], '#d8f2ff');
        msChevrons(hx, fy - 14, 0, 1, 2, blink ? '#ffffff' : '#76b8e4');
      } else {
        const u = (f - 0.5) / 0.5 * 0.8, x = hx + (P[0] - hx) * u, y = fy + (P[1] - fy) * u, L = Math.hypot(P[0] - hx, P[1] - fy);
        dotted([[x, y], P, [ex, ey]], '#2a4a70', t, 6);
        msBlock(x, y, 'big', (P[0] - hx) / L, (P[1] - fy) / L, 9);
        for (let k = 0; k < 7; k++) { fx.fillStyle = k % 2 ? '#d8f2ff' : '#76b8e4'; fx.fillRect(Math.round(hx / 2) - 6 + k * 2, Math.round(fy / 2) - (k % 3), 1, 1); } // givre soulevé au rebond
      }
    } else if (id === 'foret' && e) { // laser de forage vertical : la Broyeuse glisse sur le côté, fin de course annoncée
      const x0 = mockS.x0 ?? 70, x1 = mockS.x1 ?? 260, top = e.y + 30, dir = Math.sign(x1 - x0);
      if (f < 0.5) {
        for (const x of [x0, x1]) dotted([[x, top], [x, H]], blink ? '#ffb43a' : '#a84a08', t, 6);
        fx.globalAlpha = 0.07; fx.fillStyle = '#ff6a1a'; fx.fillRect(Math.round(Math.min(x0, x1) / 2), Math.round(top / 2), Math.round(Math.abs(x1 - x0) / 2), Math.round((H - top) / 2)); fx.globalAlpha = 1;
        for (let k = 0; k < 3; k++) msChevrons(x0 + dir * (40 + k * 50), top + 20, dir, 0, 2, blink ? '#ffffff' : '#ff6a1a');
        fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x0 / 2) - 1, Math.round(top / 2) - 1, 3, 3);
      } else {
        const x = e.x;
        dotted([[x1, top], [x1, H]], '#a84a08', t, 6);
        fx.globalAlpha = 0.07; fx.fillStyle = '#ff6a1a'; fx.fillRect(Math.round(Math.min(x, x1) / 2), Math.round(top / 2), Math.round(Math.abs(x1 - x) / 2), Math.round((H - top) / 2)); fx.globalAlpha = 1;
        const X = Math.round(x / 2);
        fx.fillStyle = '#7a1e10'; fx.fillRect(X - 3, Math.round(top / 2), 7, Math.round((H - top) / 2));
        fx.fillStyle = '#ff6a1a'; fx.fillRect(X - 2, Math.round(top / 2), 5, Math.round((H - top) / 2));
        fx.fillStyle = '#ffb43a'; fx.fillRect(X - 1, Math.round(top / 2), 3, Math.round((H - top) / 2));
        fx.fillStyle = '#ffffff'; fx.fillRect(X, Math.round(top / 2), 1, Math.round((H - top) / 2));
        for (let k = 0; k < 14; k++) { fx.fillStyle = k % 3 ? '#ffb43a' : '#ffffff'; fx.fillRect(X - dir * (3 + (k * 7) % 9), Math.round(top / 2) + 20 + k * 23 % Math.round((H - top) / 2), 1, 1); } // étincelles derrière le faisceau
      }
    }
  }
  // ----- Maquettes du boss du monde 4 (vague 40), dessin seul, sans logique : debug.mockD(dessin, scène) -----
  // dessin 1 « Derrick » (tour en treillis vue d'en haut, livrée violette) ; 2 « Torchère » (plateforme hexagonale, livrée de chantier comme la Broyeuse).
  // scènes : 'idle' (modules amarrés), 'p1' (modules détachés, cœur fermé), 'exit' (un module détruit, les deux autres plongent), 'p2' (cœur ouvert), 'rage'.
  let mockD = null;
  let decoupeAim = null; // angle imposé au canon laser de la découpe (il suit le faisceau de la Coupe), sinon il regarde le vaisseau
  const MODC = { grue: '#ffe14d', decoupe: '#ff3d6e', raffinerie: '#78c066' }; // une couleur par module : on lit son métier de loin
  const CAB4 = ['#b8c4d8', '#8d9ab2', '#4a5468', '#2a3044', '#1c2232'];
  function cable4(x0, y0, x1, y1) { // câble qui plonge dans l'anneau : maillons tassés et sombres vers le fond
    const n = 14;
    for (let i = 0; i <= n; i++) {
      const q = i / n, f = Math.sin(q * Math.PI / 2), c = Math.min(4, Math.floor(q * 4.99));
      fx.fillStyle = CAB4[c]; fx.fillRect(Math.round(x0 + (x1 - x0) * f), Math.round(y0 + (y1 - y0) * f), 1, 1);
    }
  }
  function blinkLight(x, y, on, col) { fx.fillStyle = on ? col : '#2a3044'; fx.fillRect(Math.round(x), Math.round(y), 1, 1); if (on) { fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x), Math.round(y) - 1, 1, 1); } }
  // Coques des modules (statiques, en cache) : forme pleine, tranche visible en dessous, arêtes éclairées du haut à gauche, tôles rivetées.
  const modCache = {};
  function bake4(key, w, h, inside, fill, thick = 3) {
    if (modCache[key]) return modCache[key];
    const c = document.createElement('canvas'); c.width = w; c.height = h + thick;
    const g = c.getContext('2d'), px = (x, y, col) => { g.fillStyle = col; g.fillRect(x, y, 1, 1); };
    for (let y = 0; y < h + thick; y++) for (let x = 0; x < w; x++) {
      if (!inside(x, y)) {
        for (let k = 1; k <= thick; k++) if (inside(x, y - k)) { px(x, y, k === thick ? '#0a0c14' : x % 3 === 0 ? '#1c2232' : '#121624'); break; }
        continue;
      }
      if (!inside(x - 1, y) || !inside(x, y - 1)) px(x, y, '#8d9ab2');
      else if (!inside(x + 1, y) || !inside(x, y + 1)) px(x, y, '#3a4258');
      else px(x, y, fill(x, y));
    }
    return (modCache[key] = c);
  }
  const plate4 = (x, y, pw, ph, ox = 0) => { const row = Math.floor(y / ph), xx = x + (row % 2) * ox; if (y % ph === 0 || xx % pw === 0) return '#171b28'; if (xx % pw === 1 && y % ph === 1) return '#4a5468'; return ['#232a3c', '#262d40', '#29304a'][(Math.floor(xx / pw) * 7 + row * 3) % 3]; };
  const hazard4 = (x, y, rage, col = '#ffb02e') => (Math.floor((x + y) / 2) % 2 ? (rage ? '#ff3d6e' : col) : '#1c2232'); // rayures du métier : jaune grue, rouge découpe, vert raffinerie
  function sphere4(x, y, r, lit = '#6a7690') { // volume rond éclairé du haut à gauche, avec ombre portée
    pxEllipse(x + 1, y + 2, r, r, '#0a0c14'); pxEllipse(x, y, r, r, '#2a3044'); pxEllipse(x - r * 0.2, y - r * 0.2, r * 0.75, r * 0.75, '#3a4258');
    pxEllipse(x - r * 0.4, y - r * 0.4, r * 0.4, r * 0.4, lit); fx.fillStyle = '#b8c4d8'; fx.fillRect(Math.round(x - r * 0.5), Math.round(y - r * 0.55), 1, 1);
  }
  function rim4(x, y, r, n) { // couronne de boulons éclairés d'un côté
    for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2, lit = Math.cos(a + Math.PI * 0.75); fx.fillStyle = lit > 0.3 ? '#b8c4d8' : lit > -0.4 ? '#6a7690' : '#1c2232'; fx.fillRect(Math.round(x + Math.cos(a) * r), Math.round(y + Math.sin(a) * r), 1, 1); }
  }
  function truss4(x0, y0, x1, y1, w0, w1, n) { // poutre en treillis : deux membrures et un zigzag, qui s'affine
    const L = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / L, ny = (x1 - x0) / L;
    for (let k = 0; k < n; k++) { const q0 = k / n, q1 = (k + 1) / n, s = k % 2 ? 1 : -1, a = w0 + (w1 - w0) * q0, b = w0 + (w1 - w0) * q1; pxLine(x0 + (x1 - x0) * q0 + nx * s * a, y0 + (y1 - y0) * q0 + ny * s * a, x0 + (x1 - x0) * q1 - nx * s * b, y0 + (y1 - y0) * q1 - ny * s * b, '#6a7690'); }
    for (const s of [-1, 1]) pxLine(x0 + nx * s * w0, y0 + ny * s * w0, x1 + nx * s * w1, y1 + ny * s * w1, (nx + ny) * s < 0 ? '#b8c4d8' : '#8d9ab2');
  }
  function port4(x, y, col) { // hublot qui suit le vaisseau
    const [dx, dy] = lookDir(x * 2, y * 2);
    pxEllipse(x, y, 2, 2, '#14061c'); rim4(x, y, 2.5, 12);
    fx.fillStyle = col; fx.fillRect(Math.round(x + dx * 0.8), Math.round(y + dy * 0.8), 1, 1);
  }
  // Module : la grue (bloc de glace au crochet), la découpe (canon à lentille), la raffinerie (cuve de gaz). side : côté de la station.
  function drawModule4(kind, x, y, t, side, free, depth = 0, rage = false) {
    const col = MODC[kind], blink = Math.floor(t * 6) % 2, dark = { grue: '#8a6a10', decoupe: '#8e1438', raffinerie: '#3e7034' }[kind];
    if (depth > 0.7) { fx.fillStyle = blink ? '#4a5468' : '#2a3044'; fx.fillRect(Math.round(x), Math.round(y), 1, 1); return; }
    if (depth > 0.3) { pxEllipse(x, y, 4, 4, '#2a3044'); fx.fillStyle = dark; fx.fillRect(Math.round(x) - 1, Math.round(y), 3, 1); return; }
    if (free) for (const s of [-1, 1]) { // tuyères à l'arrière
      const nx = Math.round(x + s * 6) - (s < 0 ? 1 : 0), ny = Math.round(y - 9);
      fx.fillStyle = '#4a5468'; fx.fillRect(nx, ny + 1, 2, 1);
      const f = 1 + Math.floor((t * 14 + (s > 0 ? 1 : 0)) % 3); for (let k = 0; k < f; k++) { fx.fillStyle = [NP.w, NP.c, NP.C][Math.min(2, k)]; fx.fillRect(nx, ny - k, 2, 1); }
    }
    if (kind === 'grue') {
      // caisson à pans coupés, bande de chantier en tête
      blit(bake4('grue' + rage, 17, 13, (a, b) => a >= 0 && a < 17 && b >= 0 && b < 13 && a + b > 1 && (16 - a) + b > 1 && a + (12 - b) > 1 && (16 - a) + (12 - b) > 1,
        (a, b) => b >= 1 && b <= 2 ? hazard4(a, b, rage, MODC.grue) : plate4(a, b - 3, 5, 4, 2)), x * 2, (y + 1.5) * 2);
      // contrepoids de l'autre côté de la flèche
      const cwx = x - side * 6; pxFillPoly([[cwx - 2, y - 2], [cwx + 2, y - 2], [cwx + 2, y + 3], [cwx - 2, y + 3]], '#2a3044');
      for (let k = -2; k < 2; k++) { fx.fillStyle = hazard4(k, 0, rage, MODC.grue); fx.fillRect(Math.round(cwx + k), Math.round(y + 2), 1, 1); }
      fx.fillStyle = '#8d9ab2'; fx.fillRect(Math.round(cwx - 2), Math.round(y - 2), 4, 1);
      // couronne d'orientation et cabine
      pxEllipse(x, y + 1, 4, 4, '#1c2232'); rim4(x, y + 1, 4, 16);
      // flèche en treillis, câble, moufle et bloc
      const jx = x + side * 17, jy = y + 8;
      truss4(x + side * 3, y, jx, jy, 2.5, 1.2, 7);
      fx.fillStyle = '#b8c4d8'; fx.fillRect(Math.round(jx) - 1, Math.round(jy) - 1, 2, 2);
      pxLine(jx, jy + 1, jx, jy + 5, '#6a7690');
      fx.fillStyle = rage ? '#ff3d6e' : '#ffb02e'; fx.fillRect(Math.round(jx) - 1, Math.round(jy + 5), 3, 2); fx.fillStyle = '#5a3c08'; fx.fillRect(Math.round(jx) - 1, Math.round(jy + 6), 3, 1);
      const cab = [[x - 3, y - 4], [x + 3, y - 4], [x + 3, y + 1], [x - 3, y + 1]];
      pxFillPoly(cab.map(([a, b]) => [a + 1, b + 1]), '#0a0c14'); pxFillPoly(cab, '#3a4258'); pxLine(x - 3, y - 4, x + 3, y - 4, '#b8c4d8'); pxLine(x - 3, y - 4, x - 3, y + 1, '#8d9ab2');
      const [dx] = lookDir(x * 2, y * 2); fx.fillStyle = '#14061c'; fx.fillRect(Math.round(x) - 2, Math.round(y) - 2, 5, 2); // vitre de la cabine : le grutier regarde le vaisseau
      fx.fillStyle = col; fx.fillRect(Math.round(x + dx * 1.5), Math.round(y) - 2, 1, 1); fx.fillStyle = dark; fx.fillRect(Math.round(x + dx * 1.5), Math.round(y) - 1, 1, 1);
    } else if (kind === 'decoupe') {
      // socle octogonal, coins rayés
      blit(bake4('decoupe' + rage, 19, 17, (a, b) => a >= 0 && a < 19 && b >= 0 && b < 17 && a + b > 3 && (18 - a) + b > 3 && a + (16 - b) > 3 && (18 - a) + (16 - b) > 3,
        (a, b) => (a + b < 8 || (18 - a) + b < 8 || a + (16 - b) < 8 || (18 - a) + (16 - b) < 8) ? hazard4(a, b, rage, MODC.decoupe) : plate4(a, b, 6, 5, 3)), x * 2, (y + 1.5) * 2);
      for (const s of [-1, 1]) for (let k = -3; k <= 3; k++) { // ailettes de refroidissement
        fx.fillStyle = k % 2 ? '#4a5468' : '#1c2232'; fx.fillRect(Math.round(x + s * 7) - (s < 0 ? 1 : 0), Math.round(y + k), 2, 1);
        fx.fillStyle = blink && k === 0 ? col : (k % 2 ? '#6a7690' : '#232a3c'); fx.fillRect(Math.round(x + s * 9) - (s < 0 ? 0 : 0), Math.round(y + k), 1, 1);
      }
      sphere4(x, y, 5.5); rim4(x, y, 5.5, 24);
      const [dx, dy] = decoupeAim != null ? [Math.cos(decoupeAim), Math.sin(decoupeAim)] : lookDir(x * 2, y * 2), d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, nx = -uy, ny = ux;
      for (let k = -1; k <= 1; k++) pxLine(x + ux * 3 + nx * k, y + uy * 3 + ny * k, x + ux * 11 + nx * k, y + uy * 11 + ny * k, k === (nx + ny > 0 ? -1 : 1) ? '#b8c4d8' : k ? '#2a3044' : '#6a7690');
      for (const q of [6, 8]) for (let k = -1; k <= 1; k++) { fx.fillStyle = '#1c2232'; fx.fillRect(Math.round(x + ux * q + nx * k), Math.round(y + uy * q + ny * k), 1, 1); } // bagues
      for (let k = -2; k <= 2; k++) { fx.fillStyle = Math.abs(k) === 2 ? '#4a5468' : '#8d9ab2'; fx.fillRect(Math.round(x + ux * 11 + nx * k), Math.round(y + uy * 11 + ny * k), 1, 1); } // manchon
      pxEllipse(x + ux * 12.5, y + uy * 12.5, 1.5, 1.5, blink ? col : dark);
      fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x + ux * 12.5), Math.round(y + uy * 12.5), 1, 1);
      fx.fillStyle = '#14061c'; fx.fillRect(Math.round(x - ux * 3) - 1, Math.round(y - uy * 3) - 1, 2, 2); fx.fillStyle = col; fx.fillRect(Math.round(x - ux * 3), Math.round(y - uy * 3), 1, 1); // capteur de visée
      { // tourelle d'appoint sur l'épaule du socle : deux petits canons pour les rafales, toujours sur le vaisseau
        const tx = x + 7, ty = y - 6, a = player ? Math.atan2(player.y - ty * 2, player.x - tx * 2) : Math.PI / 2, vx = Math.cos(a), vy = Math.sin(a);
        pxEllipse(tx + 0.5, ty + 1, 3, 3, '#0a0c14'); pxEllipse(tx, ty, 3, 3, '#4a5468'); pxEllipse(tx - 0.5, ty - 0.5, 2, 2, '#6a7690');
        for (const k of [-1, 1]) { pxLine(tx - vy * k, ty + vx * k, tx + vx * 6 - vy * k, ty + vy * 6 + vx * k, '#b8c4d8'); fx.fillStyle = col; fx.fillRect(Math.round(tx + vx * 6 - vy * k), Math.round(ty + vy * 6 + vx * k), 1, 1); }
        fx.fillStyle = '#d8e2f0'; fx.fillRect(Math.round(tx) - 1, Math.round(ty) - 1, 1, 1); fx.fillStyle = blink ? col : dark; fx.fillRect(Math.round(tx), Math.round(ty), 1, 1);
      }
    } else {
      // châssis à angles arrondis, bande de chantier en pied
      blit(bake4('raff' + rage, 23, 13, (a, b) => a >= 0 && a < 23 && b >= 0 && b < 13 && Math.hypot(Math.max(0, Math.abs(a - 11) - 8.5), Math.max(0, Math.abs(b - 6) - 3.5)) < 3,
        (a, b) => b >= 10 ? hazard4(a, b, rage, MODC.raffinerie) : plate4(a, b, 6, 4, 3)), x * 2, (y + 1.5) * 2);
      // cuve sous pression couchée : cylindre éclairé par le haut, cordons de soudure
      const C = ['#b8c4d8', '#8d9ab2', '#6a7690', '#4a5468', '#3a4258', '#2a3044', '#1c2232'], x0 = x - 9, x1 = x + 3;
      pxEllipse(x0 + 1, y + 1, 3, 4, '#0a0c14'); fx.fillStyle = '#0a0c14'; fx.fillRect(Math.round(x0), Math.round(y + 4), x1 - x0 + 3, 1);
      for (let dy = -3; dy <= 3; dy++) { fx.fillStyle = C[dy + 3]; fx.fillRect(Math.round(x0), Math.round(y + dy), x1 - x0, 1); }
      for (const ex of [x0, x1]) for (let dy = -3; dy <= 3; dy++) { const w = Math.round(Math.sqrt(1 - (dy / 3.6) ** 2) * 2.5); fx.fillStyle = C[dy + 3]; fx.fillRect(Math.round(ex === x0 ? x0 - w : x1), Math.round(y + dy), w, 1); }
      for (const wx of [x0 + 3, x1 - 3]) for (let dy = -3; dy <= 3; dy++) { fx.fillStyle = dy < 0 ? '#4a5468' : '#14182a'; fx.fillRect(Math.round(wx), Math.round(y + dy), 1, 1); }
      // jauge : verre où bouillonne le gaz de la géante
      fx.fillStyle = '#14182a'; fx.fillRect(Math.round(x0 + 4), Math.round(y - 1), 5, 3);
      fx.fillStyle = '#2e5a2a'; fx.fillRect(Math.round(x0 + 4), Math.round(y), 5, 2);
      for (let k = 0; k < 2; k++) { fx.fillStyle = k ? col : '#eaffc8'; fx.fillRect(Math.round(x0 + 4 + (Math.floor(t * (4 + k * 3)) + k * 2) % 5), Math.round(y + (k ? 1 : 0) - (Math.floor(t * 5) % 2)), 1, 1); }
      // colonne de distillation : cylindre debout vu d'en haut, collerette, évent qui fume
      const kx = x + 8, ky = y - 1;
      pipe4([[x1 + 2, y - 2], [kx - 2, ky]]);
      sphere4(kx, ky, 3.5); rim4(kx, ky, 3.5, 14); pxEllipse(kx, ky, 1.5, 1.5, '#14182a');
      for (let k = 0; k < 4; k++) { const q = (t * 0.9 + k / 4) % 1; fx.fillStyle = q < 0.3 ? col : q < 0.6 ? dark : '#1e3424'; fx.fillRect(Math.round(kx + q * 3 * side), Math.round(ky - 1 - q * 9), q < 0.4 ? 1 : 2, 1); }
      fx.fillStyle = '#8d9ab2'; pxCircle(x - 1, y + 5, 1, '#b8c4d8'); fx.fillStyle = col; fx.fillRect(Math.round(x - 1), Math.round(y + 5), 1, 1); // volant de vanne
      port4(x0 - 1, y, col); // hublot au bout de la cuve
    }
  }
  function pipe4(pts) { for (let i = 0; i + 1 < pts.length; i++) { pxLine(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], '#4a5468'); pxLine(pts[i][0], pts[i][1] - 1, pts[i + 1][0], pts[i + 1][1] - 1, '#8d9ab2'); } }
  function socket4(x, y, a, state, t, acc) { // pince d'amarrage : ouverte, tenue, ou arrachée (étincelles)
    const ux = Math.cos(a), uy = Math.sin(a), px = -uy, py = ux;
    for (const s of [-1, 1]) pxLine(x + px * s * 3, y + py * s * 3, x + px * s * 3 + ux * (state === 'open' ? 4 : 3), y + py * s * 3 + uy * (state === 'open' ? 4 : 3) + (state === 'open' ? s * 0 : 0), state === 'broken' && s > 0 ? '#3a4258' : '#8d9ab2');
    fx.fillStyle = state === 'broken' ? '#1c2232' : acc; fx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
    if (state === 'broken') { // moignon fumant, étincelles
      for (let k = 0; k < 3; k++) { const q = (t * 2.3 + k * 0.37) % 1; if (q < 0.5) { fx.fillStyle = q < 0.2 ? '#ffffff' : '#ffe14d'; fx.fillRect(Math.round(x + ux * (2 + q * 8) + Math.sin(k * 7 + t) * 2), Math.round(y + uy * (2 + q * 8) + Math.cos(k * 5 + t) * 2), 1, 1); } }
      for (let k = 0; k < 3; k++) { const q = (t * 0.6 + k / 3) % 1; fx.fillStyle = q < 0.5 ? '#4a5468' : '#2a3044'; fx.fillRect(Math.round(x + ux * 3 + q * 2), Math.round(y - 2 - q * 9), 1, 1); }
    }
  }
  // Cœur : iris fermé (invulnérable, bouclier des modules) ou ouvert (œil qui suit le vaisseau).
  // Cœur : un œil qui suit le vaisseau, derrière un iris de six lames en spirale. open : 0 fermé … 1 ouvert (ou booléen) ;
  // en s'ouvrant, les lames tournent et dégagent un trou hexagonal. guard : bouclier en pointillé (invulnérable).
  function core4(x, y, t, open, col, rage, guard) {
    const ap = open === true ? 1 : !open ? 0 : clamp(open, 0, 1), R = 7, X = Math.round(x), Y = Math.round(y);
    if (guard === undefined) guard = ap === 0;
    const [dx, dy] = lookDir(x * 2, y * 2);
    pxEllipse(x, y, R, R, '#14061c'); // l'œil, dessous
    pxEllipse(x + dx * 2, y + dy * 2, 3.5, 3.5, rage ? NP.R : (col === NP.m ? NP.M : NP.C));
    pxEllipse(x + dx * 2, y + dy * 2, 2.5, 2.5, col);
    fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x + dx * 2 - 1), Math.round(y + dy * 2 - 1), 1, 1);
    if (ap < 1) {
      const hole = ap * (R + 0.5), rot = t * 0.35 + ap * 1.4, S = Math.PI / 3;
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
        const d = Math.hypot(i, j); if (d > R - 0.4) continue;
        const a = Math.atan2(j, i) - rot, m = ((a % S) + S) % S;
        if (d * Math.cos(m - S / 2) < hole) continue; // le trou hexagonal
        const sp = ((a + (R - d) * 0.6) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2), b = Math.floor(sp / S), f = sp / S - b; // lames en spirale
        const lit = Math.cos(Math.atan2(j, i) + Math.PI * 0.75) > 0.2; // lumière en haut à gauche
        fx.fillStyle = f < 0.12 ? '#e4ecf8' : f > 0.76 ? '#10141f' : b % 2 ? (lit ? '#7c8aa6' : '#5e6a84') : (lit ? '#9aa8c2' : '#74829e');
        fx.fillRect(X + i, Y + j, 1, 1);
      }
      if (ap < 0.1) { fx.fillStyle = col; fx.fillRect(X, Y, 1, 1); } // un point de lumière filtre au centre
    }
    pxCircle(x, y, R, '#b8c4d8');
    if (guard) { // bouclier : hexagone en pointillé
      const r = R + 3 + Math.floor(t * 4) % 2;
      for (let k = 0; k < 36; k++) { if ((k + Math.floor(t * 8)) % 3 === 0) continue; const a = k / 36 * Math.PI * 2, h = Math.cos(Math.PI / 6) / Math.cos(((a % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3) - Math.PI / 6); fx.fillStyle = col; fx.fillRect(Math.round(x + Math.cos(a) * r * h), Math.round(y + Math.sin(a) * r * h), 1, 1); }
    } else if (rage && ap > 0.5 && Math.floor(t * 10) % 2) pxCircle(x, y, R + 2, NP.r);
  }
  // Pont de la Torchère (statique, en cache) : épaisseur visible, bord rayé de chantier en diagonale, tôles rivetées, caillebotis autour du puits.
  const torchCache = {};
  function torchDeck(rage) {
    if (torchCache[rage]) return torchCache[rage];
    const Wd = 66, Hd = 64, c = document.createElement('canvas'); c.width = Wd; c.height = Hd;
    const g = c.getContext('2d'), ox = 33, oy = 30, R = 30, V = [];
    for (let k = 0; k < 6; k++) { const a = Math.PI / 2 + k * Math.PI / 3; V.push([ox + Math.cos(a) * R, oy + Math.sin(a) * R * 0.9]); }
    const E = V.map((a, k) => { const b = V[(k + 1) % 6], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy), nx = dy / l, ny = -dx / l; return { a, nx, ny }; }); // normale extérieure
    const dist = (x, y) => { let d = 1e9, e0 = null; for (const e of E) { const v = -((x - e.a[0]) * e.nx + (y - e.a[1]) * e.ny); if (v < d) { d = v; e0 = e; } } return [d, e0]; };
    const hz = rage ? ['#ff3d6e', '#8e1438'] : ['#ffb02e', '#a86a10'];
    const px = (x, y, col) => { g.fillStyle = col; g.fillRect(x, y, 1, 1); };
    for (let y = 0; y < Hd; y++) for (let x = 0; x < Wd; x++) {
      const [d, e] = dist(x + 0.5, y + 0.5);
      if (d < 0) { // flanc : le pont a de l'épaisseur, on voit sa tranche en dessous
        for (let k = 1; k <= 4; k++) { const [d2] = dist(x + 0.5, y + 0.5 - k); if (d2 >= 0) { px(x, y, k === 4 ? '#0a0c14' : x % 4 === 0 ? '#1c2232' : '#121624'); break; } }
        continue;
      }
      const lit = -(e.nx + e.ny) * 0.7071; // bords tournés vers le haut à gauche : éclairés
      if (d < 1) { px(x, y, lit > 0.2 ? '#8d9ab2' : lit > -0.2 ? '#4a5468' : '#2a3044'); continue; }
      if (d < 4.2) { px(x, y, d > 3.4 ? '#14182a' : (Math.floor((x + y) / 2) % 2 ? (lit > -0.2 ? hz[0] : hz[1]) : '#1c2232')); continue; }
      const r = Math.hypot(x + 0.5 - ox, (y + 0.5 - oy)), row = Math.floor((y - 2) / 6), col = Math.floor((x + (row % 2) * 4) / 8);
      if (r > 12.5 && r < 16) { px(x, y, (x + y) % 2 ? '#2a3044' : '#181c2a'); continue; } // caillebotis
      const hsh = (col * 7 + row * 13) % 5, base = ['#232a3c', '#262d40', '#252c3e', '#29304a', '#242b3d'][hsh];
      const seamX = (x + (row % 2) * 4) % 8 === 0, seamY = (y - 2) % 6 === 0;
      if (seamX || seamY) px(x, y, '#171b28');
      else if ((x + (row % 2) * 4) % 8 === 1 && (y - 2) % 6 === 1) px(x, y, '#4a5468'); // rivet
      else px(x, y, base);
    }
    // repères de pont : chevrons jaunes vers les trois amarrages
    for (const k of [0, 2, 4]) { const [vx, vy] = V[k], x = Math.round(ox + (vx - ox) * 0.7), y = Math.round(oy + (vy - oy) * 0.7); px(x, y, hz[0]); px(x - 1, y - 1, hz[1]); px(x + 1, y - 1, hz[1]); }
    return (torchCache[rage] = c);
  }
  // Attaques du boss du monde 4, en maquettes animées (dessin seul, sans logique de jeu : le vaisseau suit un trajet écrit d'avance).
  const ATK4 = { banquise: ['p1x', 8], coupe: ['p1x', 5.2], degazage: ['p1x', 5.6], pompage: ['p2', 6], eruption: ['rage', 6.5], surcharge: ['rage', 6] };
  const ease4 = (q) => { q = clamp(q, 0, 1); return q * q * (3 - 2 * q); };
  const seg4 = (T, a, b) => ease4((T - a) / (b - a));
  function ship4(x, y) { if (player) { player.x = x * 2; player.y = y * 2; } }
  function link4(x, y, cx, cy, col, t) { for (let s = 0; s < 1; s += 0.06) { if ((s * 17 + t * 3) % 1 < 0.5) continue; fx.fillStyle = col; fx.fillRect(Math.round(cx + (x - cx) * s), Math.round(cy + (y - cy) * s), 1, 1); } }
  function shot4(x, y, col) { pxEllipse(x, y, 1.5, 1.5, col); fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x), Math.round(y), 1, 1); }
  function suction4(cx, cy, t, k, cols) { // traînées de glace aspirées en spirale vers le puits, anneaux qui se resserrent
    for (let i = 0; i < 90; i++) {
      if ((i % 10) / 10 > k) continue;
      const q = (t * 0.55 + i / 90 * 7.31) % 1, a = i * 2.39996 + q * 2.6, r = 16 + 140 * (1 - q) * (0.55 + (i % 5) * 0.12);
      for (let j = 0; j < 4; j++) { // traînée : du plus vif (devant) au plus sombre
        const rr = r + j * (2 + q * 3), aa = a - j * 0.05;
        fx.fillStyle = cols[Math.min(2, j === 0 ? (q > 0.6 ? 0 : 1) : j < 3 ? 1 : 2)];
        fx.fillRect(Math.round(cx + Math.cos(aa) * rr), Math.round(cy + Math.sin(aa) * rr * 0.9), 1, 1);
      }
    }
    for (const r0 of [40, 68]) { const r = r0 - (t * 18) % 26; for (let i = 0; i < 32; i++) { if ((i + Math.floor(t * 10)) % 3 === 0) continue; const a = i / 32 * Math.PI * 2 + t * 1.5; fx.fillStyle = cols[1]; fx.fillRect(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r * 0.9), 1, 1); } }
  }
  function drawAttack4(sc, T, t, cx, cy, coreCol) {
    const G = [cx - 58, cy + 44 + Math.sin(t * 1.3) * 2], Dp = [cx + 60, cy + 14 + Math.sin(t * 1.1 + 1) * 2], Rp = [cx - 8, cy + 66 + Math.sin(t * 0.9) * 2];
    const blink = Math.floor(t * 8) % 2;
    const idleMods = (skip) => { for (const [k, p, sd] of [['grue', G, -1], ['decoupe', Dp, 1], ['raffinerie', Rp, 1]]) { if (k === skip) continue; link4(p[0], p[1], cx, cy, coreCol, t); drawModule4(k, p[0], p[1], t, sd, true); } };
    if (sc === 'banquise') {
      const N = 8, X = (i) => 13 + 22 * i, gap = 1, hit = 4, y0 = 168, ry = T < 2 ? y0 : y0 + (T - 2) * 24;
      ship4(X(hit), 272 + Math.sin(t * 3) * 1.5);
      idleMods('grue');
      let gx, gy;
      if (T < 1.8) { gx = -12 + T / 1.8 * 190; gy = y0 - 20; } else { const q = seg4(T, 1.8, 3); gx = 178 + (G[0] - 178) * q; gy = y0 - 20 + (G[1] - y0 + 20) * q; }
      if (T < 2) { // annonce : la ligne de la rangée, et le couloir de la brèche jusqu'au vaisseau
        for (let x = 2; x < 178; x += 3) if (blink || x % 2) { fx.fillStyle = '#76b8e4'; fx.fillRect(x, Math.round(y0), 1, 1); }
        for (let y = y0 + 12; y < 300; y += 4) { fx.fillStyle = blink ? '#ffffff' : '#9be08a'; fx.fillRect(X(gap) - 10, y, 1, 2); fx.fillRect(X(gap) + 10, y, 1, 2); }
      }
      for (let i = 0; i < N; i++) {
        if (i === gap) continue;
        const ti = (X(i) + 12 - 17) / 190 * 1.8; if (T < ti) continue; // la grue pose les blocs en passant
        if (i === hit && T > 3.6) continue;
        const flash = i === hit && T > 3 && T < 3.6 && blink;
        blit(iceFrame('big', i % 3, Math.floor(t * 3 + i * 5) % 16, flash, false), X(i) * 2, ry * 2, 1);
      }
      if (T > 3.6) { // le bloc touché se fend : deux petits blocs partent sur les côtés
        const u = T - 3.6;
        for (const s of [-1, 1]) blit(iceFrame('small', s > 0 ? 2 : 0, Math.floor(t * 10) % 16, false, false), (X(hit) + s * (8 + u * 34)) * 2, (ry - 4 - u * 6) * 2, 1);
        if (u < 0.4) for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; fx.fillStyle = u < 0.2 ? '#ffffff' : '#76b8e4'; fx.fillRect(Math.round(X(hit) + Math.cos(a) * u * 40), Math.round(ry + Math.sin(a) * u * 40), 1, 1); }
      }
      link4(gx, gy, cx, cy, coreCol, t); drawModule4('grue', gx, gy, t, 1, true);
    } else if (sc === 'coupe') {
      const y = 270, sx = T < 0.7 ? 80 : T < 3 ? 80 + 60 * seg4(T, 0.7, 1.5) : 140 - 60 * seg4(T, 3, 4.6);
      ship4(sx, y);
      idleMods('decoupe');
      const c = Math.atan2(270 - Dp[1], 80 - Dp[0]), h = 0.26, a0 = c + h, a1 = c - h, L = 340;
      if (T > 0.2 && T < 1.5) { // annonce : l'éventail qui contient le vaisseau, et le sens du balayage
        for (const a of [a0, a1]) for (let r = 12; r < L; r += 4) { fx.fillStyle = blink ? '#ff3d6e' : '#8e1438'; fx.fillRect(Math.round(Dp[0] + Math.cos(a) * r), Math.round(Dp[1] + Math.sin(a) * r), 2, 2); }
        for (let r = 20; r < L; r += 9) for (let a = a1; a < a0; a += 6 / r) { fx.fillStyle = '#5a1430'; fx.fillRect(Math.round(Dp[0] + Math.cos(a) * r), Math.round(Dp[1] + Math.sin(a) * r), 1, 1); }
        const ar = 70, sweep = ((t * 0.8) % 1); // flèches qui courent dans le sens du balayage
        for (let k = 0; k < 3; k++) { const a = a0 + (a1 - a0) * ((sweep + k / 3) % 1); fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(Dp[0] + Math.cos(a) * ar), Math.round(Dp[1] + Math.sin(a) * ar), 2, 2); fx.fillStyle = '#ffd0e6'; fx.fillRect(Math.round(Dp[0] + Math.cos(a - 0.04) * ar), Math.round(Dp[1] + Math.sin(a - 0.04) * ar), 1, 1); }
      }
      if (T > 1.5 && T < 2.6) { // le faisceau balaie l'éventail
        const a = a0 + (a1 - a0) * seg4(T, 1.5, 2.6), ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
        for (const [o, col] of [[2, '#8e1438'], [1, '#ff3d6e'], [0, '#ffffff']]) for (const s of o ? [-1, 1] : [1]) pxLine(Dp[0] + ux * 12 + nx * o * s, Dp[1] + uy * 12 + ny * o * s, Dp[0] + ux * L + nx * o * s, Dp[1] + uy * L + ny * o * s, col);
        for (let k = 0; k < 6; k++) { const q = (t * 7 + k / 6) % 1; fx.fillStyle = q < 0.5 ? '#ffffff' : '#ffb43a'; fx.fillRect(Math.round(Dp[0] + ux * 12 + (Math.sin(k * 9 + t * 30)) * q * 6), Math.round(Dp[1] + uy * 12 + (Math.cos(k * 7 + t * 30)) * q * 6), 1, 1); }
      }
      drawModule4('decoupe', Dp[0], Dp[1], t, 1, true);
      if (T > 2.6 && T < 3.4) { const [dx, dy] = lookDir(Dp[0] * 2, Dp[1] * 2); fx.fillStyle = blink ? '#ff3d6e' : '#ffb43a'; fx.fillRect(Math.round(Dp[0] + dx * 8), Math.round(Dp[1] + dy * 8), 2, 2); } // canon chauffé
    } else if (sc === 'degazage') {
      const tx = 88, ty = 262, sx = T < 0.9 ? tx : T < 4 ? tx - 52 * seg4(T, 0.9, 1.7) : tx - 52 + 52 * seg4(T, 4, 5.2);
      ship4(sx, ty);
      idleMods('raffinerie');
      const kx = Rp[0] + 8, ky = Rp[1] - 1;
      if (T > 0.3 && T < 1) for (let k = 0; k < 14; k++) { // jet de gaz vers le vaisseau
        const q = ((t * 1.6 + k / 14) % 1), x = kx + (tx - kx) * q, y = ky + (ty - ky) * q - Math.sin(q * Math.PI) * 20;
        fx.fillStyle = q < 0.5 ? '#9be08a' : '#5aa04a'; fx.fillRect(Math.round(x), Math.round(y), 2, 2);
      }
      const R = 30;
      if (T > 0.6 && T < 2.3) { // nappe : gaz qui tourbillonne, bord annoncé en pointillé
        const r = R * seg4(T, 0.6, 1.3);
        for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
          const d = Math.hypot(x, y); if (d > r) continue;
          const n = Math.sin(x * 0.7 + t * 3) + Math.cos(y * 0.8 - t * 2.5) + Math.sin((x + y) * 0.4 + t);
          if (((x * 7 + y * 13) & 3) !== 0 || n < 0.2) continue;
          fx.fillStyle = n > 1.6 ? '#9be08a' : n > 0.9 ? '#5aa04a' : '#2e5a2a'; fx.fillRect(Math.round(tx + x), Math.round(ty + y), 1, 1);
        }
        for (let k = 0; k < 40; k++) { if ((k + Math.floor(t * 12)) % 3 === 0) continue; const a = k / 40 * Math.PI * 2; fx.fillStyle = blink ? '#eaffc8' : '#78c066'; fx.fillRect(Math.round(tx + Math.cos(a) * r), Math.round(ty + Math.sin(a) * r), 1, 1); }
      }
      if (T > 1.9 && T < 2.3) { // étincelle partie de la torchère
        const q = seg4(T, 1.9, 2.3), fxp = cx + 30, fyp = cy - 42;
        for (let k = 0; k < 6; k++) { const qq = Math.max(0, q - k * 0.03), x = fxp + (tx - fxp) * qq + Math.sin(qq * Math.PI) * 40, y = fyp + (ty - fyp) * qq; fx.fillStyle = k ? (k < 3 ? '#ffe14d' : '#8a6a10') : '#ffffff'; fx.fillRect(Math.round(x), Math.round(y), k ? 1 : 2, k ? 1 : 2); }
      }
      if (T > 2.3 && T < 3.4) { // embrasement : flammes de gaz vert-blanc
        const u = T - 2.3, r = R * (1 + u * 0.15);
        if (u < 0.12) pxCircle(tx, ty, r + 2, '#ffffff');
        for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
          const d = Math.hypot(x, y) / r; if (d > 1) continue;
          const n = Math.sin(x * 0.9 + t * 17) + Math.cos(y * 1.1 + t * 13) + (1 - d) * 2 - u * 1.6 + Math.sin((x - y) * 0.5 + t * 9);
          if (n < 0.3) continue;
          fx.fillStyle = n > 2.6 ? '#ffffff' : n > 1.9 ? '#eaffc8' : n > 1.2 ? '#9be08a' : '#3e7034'; fx.fillRect(Math.round(tx + x), Math.round(ty + y - u * 4 * (1 - d)), 1, 1);
        }
      }
      if (T > 3.2 && T < 4.8) for (let k = 0; k < 16; k++) { // fumée
        const u = (T - 3.2) / 1.6, a = k * 2.4, r = 6 + u * 26 + (k % 3) * 4;
        if ((k / 16) < u * 0.9) continue;
        fx.fillStyle = k % 2 ? '#2a3044' : '#1e3424'; fx.fillRect(Math.round(tx + Math.cos(a) * r), Math.round(ty + Math.sin(a) * r * 0.7 - u * 14), 2, 2);
      }
      drawModule4('raffinerie', Rp[0], Rp[1], t, 1, true);
    } else if (sc === 'pompage' || sc === 'eruption') {
      const er = sc === 'eruption', cols = er ? ['#ffffff', '#ff7a9a', NP.R] : ['#ffffff', '#9fd8ff', '#3e7eb0'];
      const pullEnd = er ? 2.6 : 3.8, k = seg4(T, 0.3, 1.0) * (1 - seg4(T, pullEnd, pullEnd + 0.3));
      if (!er) for (const [x, y, sd] of [[cx - 52, cy + 48, -1], [cx + 50, cy + 56, 1]]) drawSonde({ x: x * 2 + Math.sin(t + sd) * 8, y: y * 2 + Math.cos(t * 1.3 + sd) * 6, depth: 0, t, blockK: 0, side: sd, hp: 1, maxHp: 1, def: { color: '#ffb02e' } }, '');
      if (k > 0.02) suction4(cx, cy, t, k, cols);
      for (let i = 0; i < 4; i++) { const a = t * (2 + k * 8) + i * Math.PI / 2; fx.fillStyle = coreCol; fx.fillRect(Math.round(cx + Math.cos(a) * 14), Math.round(cy + Math.sin(a) * 14), 1, 1); } // le puits tourne
      // trajet du vaisseau : aspiré vers la station, il lutte, puis se dégage
      const bx = 95, by = 282, pull = er ? Math.min(1, seg4(T, 0.5, 2.6)) * 0.5 : seg4(T, 0.8, 2.2) * 0.42 - seg4(T, 3.8, 5) * 0.42;
      let sx = bx + (cx - bx) * pull + Math.sin(t * 5) * 2 * k, sy = by + (cy + 40 - by) * pull + Math.sin(t * 7) * 2 * k;
      if (er) { // il se place dans une brèche avant l'éclatement, puis redescend
        const lane = Math.atan2(sy - cy, sx - cx) + 0.38, dist = Math.hypot(sx - cx, sy - cy), q = seg4(T, 2.6, 3.2), back = seg4(T, 5, 6.3);
        const lx = cx + Math.cos(lane) * dist, ly = cy + Math.sin(lane) * dist;
        sx = sx + (lx - sx) * q; sy = sy + (ly - sy) * q; sx = sx + (bx - sx) * back; sy = sy + (by - sy) * back;
        const L0 = Math.atan2(by + (cy + 40 - by) * 0.5 - cy, bx + (cx - bx) * 0.5 - cx) + 0.38, lanes = [L0, L0 + 2.1, L0 - 2.1];
        if (T > 2.6 && T < 3.3) { // annonce : couronne rouge et trois couloirs de sortie
          pxCircle(cx, cy, 16 + (blink ? 1 : 0), NP.r);
          for (const a of lanes) for (const s of [-1, 1]) for (let r = 20; r < 260; r += 4) { fx.fillStyle = blink ? '#ffffff' : '#ffd0e6'; fx.fillRect(Math.round(cx + Math.cos(a + s * 0.1) * r), Math.round(cy + Math.sin(a + s * 0.1) * r), 1, 1); }
        }
        if (T > 3.3 && T < 5.4) { // éclatement : anneau d'éclats de glace chauffés, avec trois brèches
          const r = 16 + (T - 3.3) * 120;
          if (T < 3.45) pxCircle(cx, cy, 20, '#ffffff');
          for (let i = 0; i < 72; i++) {
            const a = i / 72 * Math.PI * 2; if (lanes.some((l) => Math.abs(Math.atan2(Math.sin(a - l), Math.cos(a - l))) < 0.12)) continue;
            const rr = r + (i % 2) * 4, x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
            for (let j = 1; j <= 4; j++) { fx.fillStyle = j < 3 ? '#ff7a9a' : NP.R; fx.fillRect(Math.round(x - Math.cos(a) * j * 2), Math.round(y - Math.sin(a) * j * 2), 1, 1); }
            fx.fillStyle = '#ffd0e6'; fx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 3, 2); fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x), Math.round(y) - 1, 1, 1);
          }
        }
      } else for (const tf of [1.2, 2.0, 2.8, 3.6]) { // rafales visées depuis le puits
        const u = T - tf; if (u < 0 || u > 2) continue;
        const ap = Math.atan2(by + (cy + 40 - by) * 0.3 - cy, bx + (cx - bx) * 0.3 - cx);
        for (const o of [-0.15, 0, 0.15]) shot4(cx + Math.cos(ap + o) * (8 + u * 120), cy + Math.sin(ap + o) * (8 + u * 120), NP.c);
      }
      ship4(sx, sy);
    } else if (sc === 'surcharge') {
      suction4(cx, cy, t, 0.5, ['#ffd0e6', NP.r, NP.R]);
      [['grue', -1], ['decoupe', 1], ['raffinerie', 1]].forEach(([kd, sd], i) => {
        const a = t * 0.7 + i * Math.PI * 2 / 3, x = cx + Math.cos(a) * 66, y = cy + 14 + Math.sin(a) * 56;
        link4(x, y, cx, cy, NP.r, t); drawModule4(kd, x, y, t, sd, true, 0, true);
        if (blink) pxCircle(x, y, 9, NP.R);
      });
      ship4(95 + Math.sin(t * 0.8) * 30, 282);
    }
  }
  function drawMockD() { drawStation4(mockD); }
  // La station (maquettes et vrai boss) ; m.cx/m.cy, m.rage, m.open, m.sock (pinces d'amarrage) et m.struts (bras) pour le boss.
  function drawStation4(m) {
    const t = performance.now() / 1000, sc0 = m.scene, sc = ATK4[sc0] ? ATK4[sc0][0] : sc0, rage = m.rage ?? sc === 'rage', blink = Math.floor(t * 3) % 2;
    if (sc === 'mods') { // gros plan des trois modules sur fond neutre
      fx.fillStyle = '#05060c'; fx.fillRect(0, 150, W / 2, 70);
      [['grue', 34, -1], ['decoupe', 90, 1], ['raffinerie', 146, 1]].forEach(([k, x, sd]) => drawModule4(k, x + (k === 'grue' ? 8 : 0), 180, t, sd, true));
      return;
    }
    const cx = m.cx ?? W / 4, cy = m.cy ?? (m.look === 2 ? 84 : 64);
    const coreCol = rage ? NP.r : m.look === 1 ? NP.m : NP.c;
    const acc = rage ? NP.r : m.look === 1 ? '#c07bff' : '#ffb02e', accD = rage ? '#8e1438' : m.look === 1 ? '#5a2aa0' : '#1c2232';
    // docks : [module, x, y, angle vers l'extérieur, côté]
    const D = m.look === 1
      ? [['grue', cx - 35, cy, Math.PI, -1], ['decoupe', cx + 35, cy, 0, 1], ['raffinerie', cx, cy + 16, Math.PI / 2, 1]]
      : [['grue', cx - 26, cy - 15, Math.PI * 7 / 6, -1], ['decoupe', cx + 26, cy - 15, -Math.PI / 6, 1], ['raffinerie', cx, cy + 30, Math.PI / 2, 1]];
    const state = (k) => m.sock ? m.sock[k] : sc === 'idle' ? 'held' : sc === 'p1' || sc === 'p1x' ? 'open' : rage ? 'broken' : (k === 1 ? 'broken' : 'open');
    if (m.look === 1) {
      for (const s of [-1, 1]) { cable4(cx + s * 28, cy + 16, cx + s * 44, cy + 44); cable4(cx + s * 30, cy - 16, cx + s * 46, cy - 40); }
      const deck = [[cx - 30, cy - 16], [cx + 30, cy - 16], [cx + 34, cy - 12], [cx + 34, cy + 12], [cx + 30, cy + 16], [cx - 30, cy + 16], [cx - 34, cy + 12], [cx - 34, cy - 12]];
      pxFillPoly(deck, '#1c2232');
      for (let y = cy - 12; y <= cy + 12; y += 6) { fx.fillStyle = '#232a3c'; fx.fillRect(Math.round(cx - 33), Math.round(y), 66, 1); }
      pxPoly(deck, '#4a5468');
      for (let x = -29; x <= 29; x++) { fx.fillStyle = (Math.floor((x + 40) / 2)) % 2 ? acc : accD; fx.fillRect(Math.round(cx + x), Math.round(cy - 15), 1, 1); fx.fillRect(Math.round(cx + x), Math.round(cy + 15), 1, 1); }
      for (const s of [-1, 1]) { // tuyauteries et fûts sur le pont
        for (let k = 0; k < 3; k++) pxEllipse(cx + s * (22 + (k % 2) * 4), cy - 8 + k * 7, 2, 2, k === 1 ? '#3a4258' : '#2a3044');
        pxLine(cx + s * 17, cy - 11, cx + s * 17, cy + 11, '#3a4258');
      }
      // tour en treillis vue d'en haut : base carrée, sommet resserré, croisillons
      const B = 17, Bv = 13, A = 5;
      const base = [[cx - B, cy - Bv], [cx + B, cy - Bv], [cx + B, cy + Bv], [cx - B, cy + Bv]], top = [[cx - A, cy - A], [cx + A, cy - A], [cx + A, cy + A], [cx - A, cy + A]];
      const FACE = ['#3a4258', '#2a3044', '#14182a', '#232a3c']; // faces de la pyramide, éclairées du haut à gauche : la tour monte vers nous
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; pxFillPoly([base[i], base[j], top[j], top[i]], FACE[i === 0 ? 0 : i === 1 ? 2 : i === 2 ? 3 : 1]); }
      pxPoly(base, '#3a4258');
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; pxLine(base[i][0], base[i][1], top[j][0], top[j][1], '#4a5468'); pxLine(base[j][0], base[j][1], top[i][0], top[i][1], '#4a5468'); }
      pxPoly(base.map(([x, y]) => [cx + (x - cx) * 0.6, cy + (y - cy) * 0.6]), '#4a5468');
      for (let i = 0; i < 4; i++) pxLine(base[i][0], base[i][1], top[i][0], top[i][1], '#8d9ab2');
      for (let i = 0; i < 4; i++) blinkLight(base[i][0], base[i][1], (blink + i) % 2, acc);
      for (const [x, y] of deck) if (Math.floor(t * 2 + x) % 3 === 0) blinkLight(x, y, 1, rage ? NP.r : '#ffffff');
    } else {
      const R = 30, V = []; for (let k = 0; k < 6; k++) { const a = Math.PI / 2 + k * Math.PI / 3; V.push([cx + Math.cos(a) * R, cy + Math.sin(a) * R * 0.9]); }
      if (m.struts) m.struts(); // bras d'acier sous le pont : on ne voit pas leurs attaches
      for (const k of [1, 5]) cable4(V[k][0], V[k][1] + 2, V[k][0] + (k === 1 ? -16 : 16), V[k][1] + 28);
      // torchère : flèche en treillis (deux membrures et un zigzag), brûleur, flamme de gaz de la géante
      const fx0 = cx + 4, fy0 = cy - 20, tx = cx + 30, ty = cy - 42, L = Math.hypot(tx - fx0, ty - fy0), ux = (tx - fx0) / L, uy = (ty - fy0) / L, nx = -uy, ny = ux;
      for (const s of [-1, 1]) pxLine(fx0 + nx * s * 2, fy0 + ny * s * 2, tx + nx * s * 1, ty + ny * s * 1, s < 0 ? '#8d9ab2' : '#3a4258');
      for (let k = 0; k < 9; k++) { const q0 = k / 9, q1 = (k + 1) / 9, s0 = k % 2 ? 1 : -1, w0 = 2 - q0, w1 = 2 - q1; pxLine(fx0 + (tx - fx0) * q0 + nx * s0 * w0, fy0 + (ty - fy0) * q0 + ny * s0 * w0, fx0 + (tx - fx0) * q1 - nx * s0 * w1, fy0 + (ty - fy0) * q1 - ny * s0 * w1, '#4a5468'); }
      fx.fillStyle = '#b8c4d8'; fx.fillRect(Math.round(tx) - 2, Math.round(ty), 4, 1); fx.fillStyle = '#4a5468'; fx.fillRect(Math.round(tx) - 1, Math.round(ty) + 1, 3, 1);
      const FL = rage ? ['#ffd0e6', '#ff7a9a', NP.r, NP.R, '#3a1020'] : ['#eaffc8', '#9be08a', '#5aa04a', '#2e5a2a', '#1e3424'], fh = (rage ? 15 : 11) + Math.floor(t * 9) % 3;
      for (let k = 0; k < 6; k++) { const q = (t * 0.5 + k / 6) % 1; fx.fillStyle = FL[4]; fx.fillRect(Math.round(tx + 2 + q * 10 + Math.sin(t * 2 + k) * 2), Math.round(ty - fh - q * 12), q < 0.5 ? 2 : 1, 1); } // fumée tirée par le vent de l'anneau
      for (let k = 0; k < fh; k++) {
        const q = k / fh, w = Math.max(0, Math.round(Math.sin(Math.min(1, q * 2.2 + 0.25) * Math.PI) * (rage ? 4 : 3) * (1 - q * 0.5))), wob = Math.round(Math.sin(t * 13 + k * 0.8) * q * 2 + q * q * 3);
        fx.fillStyle = FL[Math.min(3, Math.floor(q * 4))]; fx.fillRect(Math.round(tx - w + wob), Math.round(ty - 1 - k), w * 2 + 1, 1);
        if (q < 0.3 && w > 1) { fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(tx + wob), Math.round(ty - 1 - k), 1, 1); }
      }
      blit(torchDeck(rage), cx * 2, (cy + 1.5) * 2);
      // tuyauteries : des cuves à la tête de puits, et vers la torchère
      const pipe = (pts) => { for (let i = 0; i + 1 < pts.length; i++) { pxLine(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], '#4a5468'); pxLine(pts[i][0], pts[i][1] - 1, pts[i + 1][0], pts[i + 1][1] - 1, '#8d9ab2'); } for (const [x, y] of pts) { fx.fillStyle = '#b8c4d8'; fx.fillRect(Math.round(x), Math.round(y) - 1, 1, 2); } };
      pipe([[cx - 17, cy + 9], [cx - 12, cy + 9], [cx - 9, cy + 6]]); pipe([[cx + 17, cy + 9], [cx + 12, cy + 9], [cx + 9, cy + 6]]);
      pipe([[cx + 6, cy - 9], [cx + 6, cy - 16], [cx + 4, cy - 19]]);
      for (const s of [-1, 1]) { // cuves sphériques ombrées, cerclage jaune
        const x = cx + s * 19, y = cy + 11;
        pxEllipse(x + 1, y + 1, 5, 5, '#0a0c14'); pxEllipse(x, y, 5, 5, '#3a4258'); pxEllipse(x - 1, y - 1, 4, 4, '#4a5468'); pxEllipse(x - 2, y - 2, 2, 2, '#6a7690');
        fx.fillStyle = '#b8c4d8'; fx.fillRect(Math.round(x - 3), Math.round(y - 3), 1, 1);
        for (let k = -4; k <= 4; k++) { fx.fillStyle = k % 2 ? acc : '#5a3c08'; fx.fillRect(Math.round(x + k), Math.round(y), 1, 1); }
      }
      // tête de puits : brides empilées vues d'en haut (la plus haute est la plus claire), boulons, volants de vanne
      pxEllipse(cx + 1, cy + 2, 12, 12, '#0e1120'); pxEllipse(cx, cy, 12, 12, '#2a3044');
      for (let k = 0; k < 48; k++) { const a = k / 48 * Math.PI * 2, lit = Math.cos(a + Math.PI * 0.75); fx.fillStyle = lit > 0.3 ? '#8d9ab2' : lit > -0.4 ? '#4a5468' : '#1c2232'; fx.fillRect(Math.round(cx + Math.cos(a) * 12), Math.round(cy + Math.sin(a) * 12), 1, 1); }
      for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2 + 0.26; fx.fillStyle = '#0e1120'; fx.fillRect(Math.round(cx + Math.cos(a) * 10.5) + 1, Math.round(cy + Math.sin(a) * 10.5) + 1, 1, 1); fx.fillStyle = '#b8c4d8'; fx.fillRect(Math.round(cx + Math.cos(a) * 10.5), Math.round(cy + Math.sin(a) * 10.5), 1, 1); }
      pxEllipse(cx, cy, 8.5, 8.5, '#3a4258');
      for (let k = 0; k < 40; k++) { const a = k / 40 * Math.PI * 2, lit = Math.cos(a + Math.PI * 0.75); fx.fillStyle = lit > 0.3 ? '#b8c4d8' : lit > -0.4 ? '#6a7690' : '#2a3044'; fx.fillRect(Math.round(cx + Math.cos(a) * 8.5), Math.round(cy + Math.sin(a) * 8.5), 1, 1); }
      for (const s of [-1, 1]) { // volants de vanne : roue à rayons
        const x = cx + s * 13, y = cy - 8;
        pxEllipse(x + 1, y + 1, 2.5, 2.5, '#0e1120'); pxCircle(x, y, 2, '#b8c4d8'); pxLine(x - 1, y, x + 1, y, '#6a7690'); pxLine(x, y - 1, x, y + 1, '#6a7690');
        fx.fillStyle = acc; fx.fillRect(Math.round(x), Math.round(y), 1, 1);
      }
      V.forEach(([x, y], k) => { if (k !== 0 && k !== 2 && k !== 4) blinkLight(x, y + 1, (blink + k) % 2, rage ? NP.r : '#ffffff'); });
    }
    D.forEach(([kind, x, y, a, side], k) => {
      const st = state(k); socket4(x, y, a, st, t, acc);
      if (st === 'held') drawModule4(kind, x + Math.cos(a) * 11, y + Math.sin(a) * 11, t, side, false);
    });
    core4(cx, cy, t, m.open ?? (sc === 'p2' || sc === 'rage' || sc === 'exit'), coreCol, rage, m.guard);
    if (sc === 'p1') { // modules en vol, reliés au bouclier du cœur
      const P = [[cx - 58, cy + 52 + Math.sin(t * 1.3) * 3], [cx + 56, cy + 40 + Math.sin(t * 1.1 + 1) * 3], [cx + 8 + Math.sin(t * 0.9) * 6, cy + 78]];
      D.forEach(([kind, , , , side], k) => {
        const [x, y] = P[k];
        for (let s = 0; s < 1; s += 0.06) { if ((s * 17 + t * 3) % 1 < 0.5) continue; fx.fillStyle = coreCol; fx.fillRect(Math.round(cx + (x - cx) * s), Math.round(cy + (y - cy) * s), 1, 1); }
        drawModule4(kind, x, y, t, side, true);
      });
    }
    if (sc === 'exit') { // la découpe a sauté ; la grue et la raffinerie plongent dans l'anneau
      for (let k = 0; k < 8; k++) { const q = (t * 0.7 + k / 8) % 1, a = k * 2.4; fx.fillStyle = q < 0.3 ? '#ffe14d' : q < 0.6 ? '#8d9ab2' : '#3a4258'; fx.fillRect(Math.round(cx + 56 + Math.cos(a) * q * 14), Math.round(cy + 40 + Math.sin(a) * q * 14 + q * q * 6), 1, 1); }
      drawModule4('grue', cx - 50, cy + 66, t, -1, true, 0.45);
      drawModule4('raffinerie', cx + 14, cy + 92, t, 1, true, 0.8);
    }
    if (ATK4[sc0]) drawAttack4(sc0, ((performance.now() - m.t0) / 1000) % ATK4[sc0][1], t, cx, cy, coreCol);
  }
  function bubble4(x, y, r, t) { // bulle de gaz : membrane verte, remous, reflet (coordonnées de la couche basse résolution)
    const ry = r * (1 + 0.08 * Math.sin(t * 9)), rx = r * (1 - 0.06 * Math.sin(t * 9));
    pxEllipse(x, y, rx, ry, '#24461f');
    for (let k = 0; k < 6; k++) { const a = t * 2 + k * 1.7, d = r * 0.55 * ((k * 0.37 + t * 0.3) % 1); fx.fillStyle = k % 2 ? '#78c066' : '#3e7034'; fx.fillRect(Math.round(x + Math.cos(a) * d), Math.round(y + Math.sin(a) * d), 2, 1); }
    pxCircle(x, y, Math.round(r), '#9be08a');
    fx.fillStyle = '#eaffc8'; fx.fillRect(Math.round(x - r * 0.45), Math.round(y - r * 0.5), 2, 1); fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x - r * 0.45), Math.round(y - r * 0.5), 1, 1);
  }
  function drawBubble4(b, T, t, blink) { // vol en cloche, puis posée : gonfle dans son cercle de danger, puis explose
    const u = T - b.t0; if (u < 0) return;
    const R = T4_GAS_R / 2, tx = b.x / 2, ty = b.y / 2;
    if (u < b.fl) { const q = u / b.fl; bubble4((b.sx + (b.x - b.sx) * q) / 2, (b.sy + (b.y - b.sy) * q) / 2 - Math.sin(q * Math.PI) * 30, 4 + q * 2, t); return; }
    const w = u - b.fl;
    if (w < b.sw) {
      const late = w > b.sw * 0.6;
      for (let y = -R; y <= R; y += 2) for (let x = -R + ((y / 2) & 1); x <= R; x += 2) if (Math.hypot(x, y) < R && ((x * 3 + y * 5) & 7) === 0) { fx.fillStyle = '#1e3424'; fx.fillRect(Math.round(tx + x), Math.round(ty + y), 1, 1); }
      for (let k = 0; k < 48; k += 2) { const a = k / 48 * Math.PI * 2 + t * 0.6; fx.fillStyle = late ? (blink ? '#ffffff' : '#ffe14d') : '#9be08a'; fx.fillRect(Math.round(tx + Math.cos(a) * R), Math.round(ty + Math.sin(a) * R), 1, 1); }
      bubble4(tx + (late ? (blink ? 1 : -1) : 0), ty, 6 + w / b.sw * 5, t);
      return;
    }
    const f = w - b.sw;
    if (f < 0.55) {
      if (f < 0.1) pxCircle(tx, ty, R + 2, '#ffffff');
      for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const d = Math.hypot(x, y) / R; if (d > 1) continue; const n = Math.sin(x * 0.9 + t * 17) + Math.cos(y * 1.1 + t * 13) + (1 - d) * 2 - f * 2.6 + Math.sin((x - y) * 0.5 + t * 9); if (n < 0.3) continue; fx.fillStyle = n > 2.6 ? '#ffffff' : n > 1.9 ? '#eaffc8' : n > 1.2 ? '#9be08a' : '#3e7034'; fx.fillRect(Math.round(tx + x), Math.round(ty + y), 1, 1); }
    }
    if (f > 0.4 && f < 1.4) for (let k = 0; k < 14; k++) { const v = f - 0.4, a = k * 2.4, r = 6 + v * 24 + (k % 3) * 4; if (k / 14 < v * 0.9) continue; fx.fillStyle = k % 2 ? '#2a3044' : '#1e3424'; fx.fillRect(Math.round(tx + Math.cos(a) * r), Math.round(ty + Math.sin(a) * r * 0.7 - v * 14), 2, 2); }
  }
  // ----- Torchère (boss du monde 4) : la station, ses bras d'acier, ses modules et leurs attaques -----
  function strut4(cx, cy, x, y) { // double barre d'acier qui passe sous le pont et sous le module : on ne voit pas les attaches
    const L = Math.hypot(x - cx, y - cy) || 1, ux = (x - cx) / L, uy = (y - cy) / L, nx = -uy, ny = ux;
    for (const sg of [-1, 1]) {
      const o = sg * 3, ax = cx + nx * o, ay = cy + ny * o, bx = x + nx * o, by = y + ny * o;
      pxLine(ax, ay + 1, bx, by + 1, '#0a0c14'); // ombre portée
      pxLine(ax + nx * sg, ay + ny * sg, bx + nx * sg, by + ny * sg, '#2a3044');
      pxLine(ax, ay, bx, by, '#8d9ab2');
      pxLine(ax - nx * sg * 0.6, ay - ny * sg * 0.6 - 0.5, bx - nx * sg * 0.6, by - ny * sg * 0.6 - 0.5, sg < 0 ? '#b8c4d8' : '#6a7690'); // arête éclairée
    }
    for (let q = 0.2; q < 0.95; q += 0.12) { const px = cx + (x - cx) * q, py = cy + (y - cy) * q; pxLine(px - nx * 2, py - ny * 2, px + nx * 2, py + ny * 2, '#4a5468'); fx.fillStyle = '#b8c4d8'; fx.fillRect(Math.round(px - nx * 3), Math.round(py - ny * 3), 1, 1); fx.fillRect(Math.round(px + nx * 3), Math.round(py + ny * 3), 1, 1); } // entretoises rivetées
  }
  function drawTorchere(e) {
    const t = e.clock || 0, cx = e.x / 2, cy = e.y / 2, blink = Math.floor(t * 8) % 2, rage = raging(e), p = e.pump;
    const broken = e.broken || {};
    drawStation4({ look: 2, scene: 'boss', cx, cy, rage, open: iris4(e), guard: !torchOpen(e), sock: MOD4.map((k) => (broken[k] ? 'broken' : 'open')),
      struts: () => { for (const m of mods4(e)) if (!m.away && m.depth < 0.6) strut4(cx, cy, m.x / 2, m.y / 2); } });
    if (e.flash > 0.05) pxCircle(cx, cy, 13, '#ffffff'); // le cœur touché
    if (p) {
      const cols = p.er ? ['#ffffff', '#ff7a9a', NP.R] : ['#ffffff', '#9fd8ff', '#3e7eb0'];
      if (p.k > 0.02) suction4(cx, cy, t, p.k, cols);
      for (let i = 0; i < 4; i++) { const a = t * (2 + (p.k || 0) * 8) + i * Math.PI / 2; fx.fillStyle = rage ? NP.r : NP.c; fx.fillRect(Math.round(cx + Math.cos(a) * 14), Math.round(cy + Math.sin(a) * 14), 1, 1); }
      if (p.s.edges) for (const g of p.s.edges) if (p.T >= g.t0 && p.T < g.t0 + g.tw) edgeWarn4(g, p.T, blink); // glace des bords, annoncée
      if (p.er && p.s.lanes && !p.s.burst) { // les trois couloirs de l'Éruption, annoncés
        pxCircle(cx, cy, 16 + (blink ? 1 : 0), NP.r);
        for (const a of p.s.lanes) for (const sg of [-1, 1]) for (let r = 20; r < 300; r += 4) { fx.fillStyle = blink ? '#ffffff' : '#ffd0e6'; fx.fillRect(Math.round(cx + Math.cos(a + sg * 0.1) * r), Math.round(cy + Math.sin(a + sg * 0.1) * r), 1, 1); }
      }
    }
    if (e.gulp > 0) pxCircle(cx, cy, 8 + (0.25 - e.gulp) * 40, '#ffffff');
    if (e.flare > 0) { const r = 2 + (0.15 - e.flare) * 30; pxEllipse(cx + 30, cy - 40, r * 0.7, r * 0.7, '#eaffc8'); pxCircle(cx + 30, cy - 40, Math.round(r) + 1, '#9be08a'); } // la torchère crache
    for (const b of e.bubs || []) drawBubble4(b, e.clock, t, blink);
  }
  function drawMod4(m) {
    const e = m.owner; if (!e || m.away) return;
    const t = e.clock || 0, x = m.x / 2, y = m.y / 2, sd = m.x < e.x ? -1 : 1, blink = Math.floor(t * 8) % 2;
    const a = e.atk && e.atk.m === m && e.atk.T >= 0 ? e.atk : null, s = a ? a.s : null, T = a ? a.T : 0;
    if (a && m.kind === 'grue' && s.loads) winch4(x, y, sd, s, T, t, blink);
    if (m.kind === 'decoupe' && a) cut4(x, y, s, T, t, blink);
    decoupeAim = m.kind === 'decoupe' && a ? (s.a != null ? s.a : s.c != null && T < s.w0 ? s.a0 : null) : null;
    drawModule4(m.kind, x, y, t, sd, true, m.depth, m.over4 || e.form === 2);
    decoupeAim = null;
    if (m.flash > 0) pxCircle(x, y + 1, 9, '#ffffff');
    if (m.hp < m.maxHp && m.depth < 0.3) { // ses PV, sous lui
      const w = 16, f = Math.max(0, m.hp / m.maxHp);
      fx.fillStyle = NP.d; fx.fillRect(Math.round(x - w / 2), Math.round(y + 11), w, 1);
      fx.fillStyle = m.def.color; fx.fillRect(Math.round(x - w / 2), Math.round(y + 11), Math.round(w * f), 1);
    }
  }
  function winch4(gx, gy, sd, s, T, t, blink) { // le câble plonge dans l'anneau, le glaçon remonte en grossissant, se fissure, le vide est annoncé
    const hx = gx + sd * 17, hy = gy + 8, by = hy + 32, L = s.loads[s.loads.length - 1], u = T - L.t0;
    const TA = T4_BQ.TA, TB = T4_BQ.TB, TC = TB + T4_BQ.TC * sigWarn(1), aiming = u > TB && !L.burst;
    if (L.burst) return;
    if (u < TA + T4_BQ.TH) {
      const q = ease4(u / TA), ty = hy + 8 + 30 * q; cable4(hx, hy + 6, hx, ty);
      const w = q > 0.85 ? 0 : q > 0.45 ? 1 : 2; fx.fillStyle = q > 0.7 ? '#7a3a08' : '#ffb02e'; fx.fillRect(Math.round(hx) - w, Math.round(ty) - 1, w * 2 + 1, 1);
      if (u > TA && blink) { fx.fillStyle = '#76b8e4'; fx.fillRect(Math.round(hx), Math.round(ty) + 1, 1, 1); }
      return;
    }
    const q = clamp((u - TA - T4_BQ.TH) / (TB - TA - T4_BQ.TH), 0, 1), k = (Math.exp(3 * q) - 1) / (Math.exp(3) - 1), sc = Math.max(0.15, 2.2 * k), yb = hy + 38 + (by - hy - 38) * ease4(q);
    const jx = aiming ? (blink ? 1 : -1) * (u > TB + (TC - TB) * 0.55 ? 2 : 1) : 0;
    cable4(hx, hy + 6, hx + jx, yb - 11.5 * sc);
    fx.globalAlpha = 0.25 + 0.75 * k; blit(iceFrame('big', 1, Math.floor(t * (aiming ? 20 : 3)) % 16, aiming && u > TC - 0.2 && blink, false), (hx + jx) * 2, yb * 2, sc); fx.globalAlpha = 1;
    if (aiming && L.gap != null) {
      const c = (u - TB) / (TC - TB);
      for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.3, l = 22 * Math.min(1, c * (1 + (i % 3) * 0.3)); pxLine(hx + jx, yb, hx + jx + Math.cos(a) * l, yb + Math.sin(a) * l, '#ffffff'); }
      for (const sg of [-1, 1]) { const a = L.gap + sg * 0.17; for (let r = 30; r < 320; r += 4) { fx.fillStyle = blink ? '#ffffff' : '#9fd8ff'; fx.fillRect(Math.round(hx + Math.cos(a) * r), Math.round(by + Math.sin(a) * r), 1, 1); } }
    }
  }
  function cut4(dx, dy, s, T, t, blink) { // la Coupe : coin annoncé (aller-retour), puis le faisceau
    const L = 340;
    if (s.c != null && T < s.w0) {
      for (const a of [s.a0, s.a1]) for (let r = 12; r < L; r += 4) { fx.fillStyle = blink ? '#ff3d6e' : '#8e1438'; fx.fillRect(Math.round(dx + Math.cos(a) * r), Math.round(dy + Math.sin(a) * r), 2, 2); }
      const lo = Math.min(s.a0, s.a1), hi = Math.max(s.a0, s.a1);
      for (let r = 20; r < L; r += 9) for (let a = lo; a < hi; a += 6 / r) { fx.fillStyle = '#5a1430'; fx.fillRect(Math.round(dx + Math.cos(a) * r), Math.round(dy + Math.sin(a) * r), 1, 1); }
      for (let k = 0; k < 3; k++) { const ph = (t * 0.8 + k / 3) % 1, a = s.a0 + (s.a1 - s.a0) * (ph < 0.5 ? ph * 2 : 2 - ph * 2); fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(dx + Math.cos(a) * 70), Math.round(dy + Math.sin(a) * 70), 2, 2); }
    }
    if (s.a != null) {
      const ux = Math.cos(s.a), uy = Math.sin(s.a), nx = -uy, ny = ux;
      for (const [o, col] of [[2, '#8e1438'], [1, '#ff3d6e'], [0, '#ffffff']]) for (const sg of o ? [-1, 1] : [1]) pxLine(dx + ux * 12 + nx * o * sg, dy + uy * 12 + ny * o * sg, dx + ux * L + nx * o * sg, dy + uy * L + ny * o * sg, col);
    }
  }
  function drawBulletT4(b) { // tirs de la Torchère et de ses modules
    const x = b.x / 2, y = b.y / 2, sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp, cold = b.slowed < 1;
    if (b.kind === 'cyan4' || b.kind === 'rouge4') shot4(x, y, cold ? NP.b : b.kind === 'cyan4' ? NP.c : NP.r);
    else if (b.kind === 'brandon') { // boule de gaz de la torchère
      for (let j = 1; j <= 4; j++) { fx.fillStyle = j < 3 ? '#78c066' : '#3e7034'; fx.fillRect(Math.round(x - ux * (j * 2 + 1)) - (j < 3), Math.round(y - uy * (j * 2 + 1)) - (j < 3), j < 3 ? 2 : 1, j < 3 ? 2 : 1); }
      pxEllipse(x, y, 3, 3, cold ? NP.b : '#5aa04a'); pxEllipse(x, y, 2.2, 2.2, '#9be08a'); fx.fillStyle = '#eaffc8'; fx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 3, 2); fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 1);
    } else if (b.kind === 'eclat4' || b.kind === 'eru4') debris4(b); // éclats de la grue et de l'Éruption : halo bleu, lisibles
    else if (b.kind === 'disc5') discShard5(b); // morceaux du disque arrachés par l'onde de l'Ouroboros
    else if (b.kind === 'trait4') { pxLine(x - ux * 5, y - uy * 5, x, y, cold ? NP.b : '#ff3d6e'); fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(x), Math.round(y), 1, 1); }
    else if (b.kind === 'banq') { // éclat de la Banquise : glaçon moyen qui tourne, traînée bleue
      b.fr = (b.fr || 0) + (b.spin || 0) / 60;
      pxLine(x - ux * 7, y - uy * 7, x, y, '#3e7eb0');
      blit(iceFrame('mid', b.sh || 0, ((Math.floor(b.fr) % 16) + 16) % 16, false, false), b.x, b.y, 1);
    }
  }
  function drawBullet4(b) {
    const x = Math.round(b.x / 2), y = Math.round(b.y / 2);
    if (b.kind === 'gaz') { // bulle de gaz lente : anneau vert, cœur clair
      pxCircle(x, y, 2, b.slowed < 1 ? NP.b : '#78c066');
      fx.fillStyle = '#eaffc8'; fx.fillRect(x - 1, y - 1, 1, 1);
      fx.fillStyle = '#3e7034'; fx.fillRect(x, y, 1, 1);
    } else if (b.kind === 'bloc') { // bloc de la Broyeuse : traînée de givre, il tourne vite
      const sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp;
      for (let k = 1; k <= 7; k++) { fx.fillStyle = k < 3 ? '#d8f2ff' : k < 5 ? '#76b8e4' : '#2a4a70'; fx.fillRect(Math.round(x - ux * k * 3), Math.round(y - uy * k * 3), 2, 2); }
      blit(iceFrame(b.sz, 1, Math.floor(performance.now() / 50) % 16, false, false), b.x, b.y, b.sz === 'big' ? 1.4 : 1.3);
    } else if (b.kind === 'copeau') debris4(b); // copeau de glace : halo bleu, comme les débris du Carambolage
    else { // pierre de fronde : orange chauffé, avec sa traînée courbe
      const sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp;
      for (let k = 1; k <= 4; k++) { fx.fillStyle = k < 3 ? '#ff6a1a' : '#7a1e10'; fx.fillRect(Math.round(x - ux * k * 1.3), Math.round(y - uy * k * 1.3), 1, 1); }
      pxEllipse(x, y, 1.5, 1.5, b.slowed < 1 ? NP.b : '#ffb43a');
      fx.fillStyle = '#ffffff'; fx.fillRect(x, y - 1, 1, 1);
    }
  }

  function drawEnemy(e) {
    if (e.type === 'ouroNode' || e.pattern === 'ouroboros') return; // dessinés avec le serpent (drawOuro)
    if (e.boss) { drawBossTinted(e); drawStatus(e); return; }
    const variant = e.flash > 0 ? 'flash' : e.frozen > 0 ? 'ice' : (e.burn > 0 ? 'burn' : '');
    if (e.type === 'drone') drawEssaim(e, variant);
    else if (e.type === 'chaser') drawFrelon(e, variant);
    else if (e.type === 'gunner') drawSentinelle(e, variant);
    else if (e.type === 'escort') (e.style === 'lune' ? drawLune : drawEscorteur)(e, variant);
    else if (e.type === 'grappe') drawGrappe(e, variant);
    else if (e.type === 'mineur') drawMineur(e, variant);
    else if (e.type === 'mine') drawMine(e);
    else if (e.type === 'gardien') drawGardien(e, variant);
    else if (e.type === 'asteroid') drawRock(e, variant);
    else if (e.type === 'lamproie') drawLamproie(e, variant);
    else if (e.type === 'sardine') drawSardine(e, variant);
    else if (e.type === 'nautile') drawNautile(e, variant);
    else if (e.type === 'pince') drawPince(e, variant);
    else if (e.type === 'sonde') drawSonde(e, variant);
    else if (e.type === 'module4') drawMod4(e);
    else if (e.type === 'remora') drawRemora(e, variant);
    else if (e.type === 'glacon') drawGlacon(e, variant);
    else if (e.type === 'berger') drawBerger(e, variant);
    else if (e.type === 'bulle') drawBulle(e, variant);
    else if (e.type === 'frondeur') drawFrondeur(e, variant);
    drawStatus(e);
    if (e.guarded) drawGuard(e);
  }

  // ----- Monde 3 -----
  const tintOf = (variant) => (ch) => (variant === 'flash' ? '#ffffff' : NP[(variant === 'burn' && BURN[ch]) || (RECOLOR[variant] && RECOLOR[variant][ch]) || ch]);
  // Lamproie : tête dentée, corps en anneaux qui ondule derrière elle et s'enroule quand elle se retourne.
  function drawLamproie(e, variant) {
    if (e.hidden) return;
    const col = tintOf(variant), dir = e.dir, segs = [4, 3.5, 3, 2.5, 2, 1.5], curl = e.curl || 0;
    const segAt = (k) => [e.x / 2 + Math.sin(e.t * 9 - k * 0.9) * (0.6 + k * 0.35) + curl * (k + 1) * (k + 1) * 0.18,
      e.y / 2 - dir * (5 + (k + 1) * 4.5) * (1 - Math.abs(curl) * 0.25)];
    // HD : anneaux renflés, pincés à la jonction (de la queue vers la tête), puis la tête dans le sens de la nage.
    const hdHead = (dir > 0 ? 4 : 0) + (Math.floor(e.t * 6) % 2) * 2 + ((e.t * 3) % 3 < 0.1 ? 1 : 0);
    if (hdReady('lamproie', hdHead) && hdReady('lamproie_a', 0)) {
      for (let k = segs.length - 1; k >= 0; k--) { const [sx, sy] = segAt(k); hdDraw('lamproie_a', k, sx, sy, 1, variant); }
      hdDraw('lamproie_a', 0, e.x / 2, e.y / 2 - dir * 7.5, 1, variant); // la nuque relie la tête au premier anneau
      hdDraw('lamproie', hdHead, e.x / 2, e.y / 2, 1, variant);
      return;
    }
    for (let k = segs.length - 1; k >= 0; k--) {
      const [sx, sy] = segAt(k), rr = segs[k];
      pxEllipse(sx, sy, rr, rr * 0.8, col('R'));
      if (variant !== 'flash') {
        fx.fillStyle = col('r'); fx.fillRect(Math.round(sx - rr * 0.5), Math.round(sy - 0.5), 1, 1);
        if (k < 3) { fx.fillStyle = col('p'); fx.fillRect(Math.round(sx + rr * 0.4), Math.round(sy), 1, 1); }
      }
    }
    const flip = dir > 0, [ox, oy] = blit(sprite(flip ? 'suceuseD' : 'suceuse', variant), e.x, e.y);
    if (variant === 'flash') return;
    const ey = flip ? 3 : 7;
    fx.fillStyle = (e.t * 3) % 3 < 0.1 ? NP.R : NP.y;
    fx.fillRect(ox + 3, oy + ey, 1, 1); fx.fillRect(ox + 7, oy + ey, 1, 1);
    if (Math.floor(e.t * 6) % 2) { fx.fillStyle = NP.w; fx.fillRect(ox + 5, oy + (flip ? 8 : 2), 1, 1); } // les dents claquent
  }
  // Sardine : 8 directions (dessins droit et diagonal, tournés par quarts de tour), sillage blanc quand elle esquive.
  function drawSardine(e, variant) {
    const a = e.heading ?? Math.PI / 2;
    const i = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
    if (!hdDraw('sardine', i, e.x / 2, e.y / 2, 1, variant)) blit(rotated(i % 2 ? 'sardD' : 'sardH', variant, Math.floor(i / 2)), e.x, e.y);
    if (e.dodgeFx > 0) {
      const ux = Math.cos(a), uy = Math.sin(a);
      fx.fillStyle = NP.w; fx.fillRect(Math.round(e.x / 2 - ux * 6), Math.round(e.y / 2 - uy * 6), 1, 1);
      fx.fillStyle = NP.p; fx.fillRect(Math.round(e.x / 2 - ux * 8), Math.round(e.y / 2 - uy * 8), 1, 1);
    }
  }
  // Nautile : fermé, un reflet balaie la coquille (il renvoie les tirs) ; ouvert, un grand œil et des tentacules.
  function drawNautile(e, variant) {
    // HD : fermé, le reflet balaie la coquille (il renvoie les tirs) ; ouvert, l'œil suit le joueur, les tentacules ondulent.
    const hdN = e.open < 0.5 ? Math.floor(((e.t * 10) % 30) / 30 * 8) : 8 + hdLook(e.x, e.y) * 4 + Math.floor(e.t * 6 / (Math.PI * 2) * 4) % 4;
    if (hdDraw('nautile', hdN, e.x / 2, (e.y - 3) / 2, 1, variant)) { hpBar(Math.round(e.x / 2 - 8.5), Math.round((e.y - 3) / 2 - 8), 17, e, NP.o); return; }
    const [ox, oy] = blit(sprite('nautile', variant), e.x, e.y - 3);
    if (variant !== 'flash') {
      const bx = ox + 8, by = oy + 13;
      if (e.open < 0.5) {
        fx.fillStyle = variant === 'ice' ? NP.B : NP.O;
        fx.fillRect(bx - 6, by, 13, 1); fx.fillRect(bx - 5, by + 1, 11, 1);
        const sw = Math.floor((e.t * 10) % 30) - 6;
        fx.fillStyle = '#ffffff';
        for (let j = 1; j < 12; j++) { const x = ox + sw + Math.floor(j * 0.5); if (x > ox + 1 && x < ox + 15) fx.fillRect(x, oy + j, 1, 1); }
      } else {
        fx.fillStyle = NP.k; fx.fillRect(bx - 5, by, 11, 2);
        const [dx, dy] = lookDir(e.x, e.y);
        fx.fillStyle = NP.w; fx.fillRect(bx - 2, by - 1, 5, 3);
        fx.fillStyle = NP.k; fx.fillRect(bx + dx, by + Math.max(0, dy), 1, 1);
        for (let k = 0; k < 5; k++) {
          const tx = bx - 4 + k * 2, len = 3 + (k % 2) * 2 + Math.round(Math.sin(e.t * 7 + k));
          for (let j = 0; j < len; j++) { fx.fillStyle = j === len - 1 ? NP.p : NP.r; fx.fillRect(tx + Math.round(Math.sin(e.t * 6 + k + j * 0.7) * 0.8), by + 2 + j, 1, 1); }
        }
      }
    }
    hpBar(ox, oy, 17, e, NP.o);
  }
  // Côtes : os clair, liseré éclairé en haut, nœud au bout, quelques pores.
  function drawRibs() {
    for (const rb of ribs) {
      const L = Math.round(rb.len / 2);
      for (let i = 0; i <= L; i++) {
        const x = rb.side < 0 ? i : PW - 1 - i, sg = ribAt(rb, x * 2 + 1);
        if (!sg) continue;
        const top = Math.round((sg.cy - sg.hh) / 2), bot = Math.round((sg.cy + sg.hh) / 2);
        fx.fillStyle = NP.N; fx.fillRect(x, top, 1, bot - top + 1);
        fx.fillStyle = NP.n; fx.fillRect(x, top, 1, 1);
        if (bot - top > 3) { fx.fillStyle = '#b8ab8e'; fx.fillRect(x, top + 1, 1, 1); }
        fx.fillStyle = '#4a4234'; fx.fillRect(x, bot, 1, 1);
        if (i % 7 === 3) { fx.fillStyle = '#5e5440'; fx.fillRect(x, Math.round(sg.cy / 2) + 1, 1, 1); }
      }
      const tipX = rb.side < 0 ? L : PW - 1 - L, sg = ribAt(rb, rb.side < 0 ? rb.len - 1 : W - rb.len + 1), ty = sg ? sg.cy / 2 : rb.y / 2;
      pxEllipse(tipX, ty, 3.5, 3.5, NP.N);
      fx.fillStyle = NP.n; fx.fillRect(Math.round(tipX) - 2, Math.round(ty) - 2, 1, 1); fx.fillRect(Math.round(tipX) - 1, Math.round(ty) - 3, 2, 1);
    }
  }

  // ----- Monde 2 -----
  function hpBar(ox, oy, w, e, col) {
    e.barAt = [ox, oy - 3, w];
    if (e.hp >= e.maxHp) return;
    fx.fillStyle = NP.d; fx.fillRect(ox, oy - 3, w, 1);
    fx.fillStyle = col; fx.fillRect(ox, oy - 3, Math.max(0, Math.round(w * e.hp / e.maxHp)), 1);
  }

  // Grappe (Amas) : trois cellules dont les yeux suivent le joueur et clignent chacun à leur tour.
  function drawGrappe(e, variant) {
    const blinkC = [0, 1, 2].find((i) => (e.t + i * 1.1) % 3.2 < 0.12);
    if (hdDraw('grappe', blinkC !== undefined ? 9 + blinkC : hdLook(e.x, e.y), e.x / 2, e.y / 2, 1, variant)) {
      hpBar(Math.round(e.x / 2 - 8.5), Math.round(e.y / 2 - 6), 17, e, NP.m);
      return;
    }
    const [ox, oy] = blit(sprite('grappe', variant), e.x, e.y);
    if (variant !== 'flash') {
      const [dx, dy] = lookDir(e.x, e.y);
      [[8, 3], [4, 8], [12, 8]].forEach(([cx, cy], i) => {
        if ((e.t + i * 1.1) % 3.2 < 0.12) { fx.fillStyle = NP.m; fx.fillRect(ox + cx - 2, oy + cy, 5, 1); }
        else { fx.fillStyle = NP.k; fx.fillRect(ox + cx + dx, oy + cy + dy, 1, 2); }
      });
    }
    hpBar(ox, oy, 17, e, NP.m);
  }

  // Mineur (Barge) : la visière balaie le sol ; la prochaine mine pend sous la coque.
  function drawMineur(e, variant) {
    if (hdDraw('mineur', (e.drops < 4 ? 3 : 0) + 1 + Math.round(Math.sin(e.t * 2.2)), e.x / 2, e.y / 2, 1, variant)) return;
    const [ox, oy] = blit(sprite('mineur', variant), e.x, e.y);
    if (variant === 'flash') return;
    const sweep = Math.round(Math.sin(e.t * 2.2) * 2);
    fx.fillStyle = NP.k;
    fx.fillRect(ox + 6 + sweep, oy + 3, 1, 2);
    fx.fillRect(ox + 12 + sweep, oy + 3, 1, 2);
    if (e.drops < 4) {
      fx.fillStyle = NP.y; fx.fillRect(ox + 8, oy + 7, 3, 3);
      fx.fillStyle = Math.sin(e.t * 8) > 0 ? NP.r : NP.k; fx.fillRect(ox + 9, oy + 8, 1, 1);
    }
  }

  // Mine : le cœur clignote de plus en plus vite ; les points rouges autour sont le compte à rebours.
  function drawMine(e) {
    const on = Math.sin(e.t * (6 + 18 * (1 - e.life / 5))) > -0.2;
    const hdM = hdDraw('mine', on ? 0 : 1, e.x / 2, e.y / 2, 1, e.flash > 0 ? 'flash' : '');
    const [ox, oy] = hdM ? [Math.round(e.x / 2 - 3.5), Math.round(e.y / 2 - 3.5)] : blit(sprite('mine', e.flash > 0 ? 'flash' : ''), e.x, e.y);
    if (!hdM) { fx.fillStyle = on ? NP.r : NP.k; fx.fillRect(ox + 3, oy + 3, 1, 1); }
    const n = 14, lit = Math.ceil(n * Math.max(0, e.life) / 5);
    fx.fillStyle = NP.R;
    for (let k = 0; k < lit; k++) {
      const a = -Math.PI / 2 + k * Math.PI * 2 / n;
      fx.fillRect(Math.round(ox + 3 + Math.cos(a) * 6), Math.round(oy + 3 + Math.sin(a) * 6), 1, 1);
    }
  }

  // Gardien (Anneau) : halo qui flotte, œil qui s'éclaire quand on le touche.
  function drawGardien(e, variant) {
    if (hdDraw('gardien', hdLook(e.x, e.y) + (e.t - e.alertT < 1.2 ? 9 : 0), e.x / 2, e.y / 2 + Math.round(Math.sin(e.t * 2.5)) / 3, 1, variant)) {
      hpBar(Math.round(e.x / 2 - 7.5), Math.round(e.y / 2 - 7), 15, e, NP.i);
      return;
    }
    const [ox, oy] = blit(sprite('gardien', variant), e.x, e.y);
    if (variant === 'flash') return;
    const bob = Math.round(Math.sin(e.t * 2.5));
    if (bob) {
      fx.clearRect(ox, oy, 17, 2);
      fx.drawImage(sprite('gardien'), 0, 0, 17, 2, ox, oy + bob, 17, 2);
    }
    const [dx, dy] = lookDir(e.x, e.y);
    const cx = ox + 8 + dx, cy = oy + 7 + dy;
    fx.fillStyle = e.t - e.alertT < 1.2 ? NP.w : NP.i; fx.fillRect(cx - 1, cy - 1, 3, 3);
    fx.fillStyle = NP.k; fx.fillRect(cx, cy, 1, 1);
    hpBar(ox + 1, oy - 1, 15, e, NP.i);
  }

  // Bouclier d'un allié du Gardien : trois arcs qui tournent, plus vifs quand un tir rebondit.
  function drawGuard(e) {
    const cx = Math.round(e.x / 2), cy = Math.round(e.y / 2), R = Math.round((e.r + 7) / 2), t = performance.now() / 1000;
    for (let s = 0; s < 3; s++) {
      for (let a = 0; a < 0.9; a += 0.08) {
        const b = t * 2.4 + s * Math.PI * 2 / 3 + a;
        fx.fillStyle = a > 0.8 || e.guardHit > 0 ? '#ffffff' : NP.i;
        fx.fillRect(Math.round(cx + Math.cos(b) * R), Math.round(cy + Math.sin(b) * R), 1, 1);
      }
    }
  }
  // Liens du Gardien vers ses protégés : trait indigo, une impulsion qui court dessus.
  function drawGardienLinks() {
    const t = performance.now() / 1000;
    for (const g of enemies) {
      if (g.type !== 'gardien' || g.dead) continue;
      for (const o of g.links) {
        if (o.dead) continue;
        const sx = g.x / 2 + (o.x < g.x ? -9 : 9), sy = g.y / 2 + 1, ex = o.x / 2, ey = o.y / 2;
        pxLine(sx, sy, ex, ey, NP.I);
        const f = (t * 1.5) % 1;
        fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(sx + (ex - sx) * f), Math.round(sy + (ey - sy) * f), 1, 1);
      }
    }
  }

  // Astéroïdes : rochers générés une fois (2 formes par taille), qui roulent par quarts de tour.
  const ROCK_PAL = { body: '#7a7298', shade: '#4a4466', light: '#c4bde6', crater: '#2e2944' };
  const ROCK_BG_PAL = { body: '#1c1215', shade: '#110a0d', light: '#2e2022', crater: '#0b0608' };
  function makeRock(R, seed, pal) {
    let s = seed;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const n = 7, bumps = Array.from({ length: n }, () => 0.74 + rnd() * 0.26);
    const rad = (a) => {
      const f = (a / (Math.PI * 2)) * n, i = Math.floor(f), t = f - i, u = t * t * (3 - 2 * t);
      return R * (bumps[((i % n) + n) % n] * (1 - u) + bumps[(i + 1) % n] * u);
    };
    const size = Math.ceil(R * 2) + 3, c = size / 2;
    const inside = (i, j) => { const x = i + 0.5 - c, y = j + 0.5 - c; return Math.hypot(x, y) <= rad(Math.atan2(y, x) + Math.PI); };
    const craters = Array.from({ length: R > 9 ? 4 : R > 5 ? 2 : 1 }, () => ({ x: c + (rnd() - 0.5) * R, y: c + (rnd() - 0.5) * R, r: 0.9 + rnd() * R * 0.2 }));
    const cv = mkCanvas(size, size), g = cv.getContext('2d');
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        if (!inside(i, j)) continue;
        let col = pal.body;
        if (!inside(i - 1, j) || !inside(i, j - 1)) col = pal.light;
        else if (!inside(i + 1, j) || !inside(i, j + 1) || !inside(i + 1, j + 1)) col = pal.shade;
        for (const k of craters) {
          const d = Math.hypot(i + 0.5 - k.x, j + 0.5 - k.y);
          if (d < k.r) col = pal.crater;
          else if (d < k.r + 1 && i + 0.5 > k.x && j + 0.5 > k.y) col = pal.light;
        }
        g.fillStyle = col; g.fillRect(i, j, 1, 1);
      }
    }
    return cv;
  }
  const rockCache = new Map();
  function rockFrame(size, shape, quarter, flash) {
    const key = size + shape + quarter + (flash ? 'f' : '');
    let c = rockCache.get(key);
    if (c) return c;
    const base = makeRock(ROCK_SIZES[size].r / 2, 1000 + shape * 7717 + ROCK_SIZES[size].r * 31, ROCK_PAL);
    c = mkCanvas(base.width, base.height);
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2);
    g.rotate(quarter * Math.PI / 2);
    g.drawImage(base, -base.width / 2, -base.height / 2);
    if (flash) { g.globalCompositeOperation = 'source-in'; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height); }
    rockCache.set(key, c);
    return c;
  }
  function drawRock(e, variant) {
    const q = ((Math.floor(e.spin) % 4) + 4) % 4;
    if (hdDraw('rock_' + e.size + '_' + (e.shape ? 1 : 0), q, e.x / 2, e.y / 2, 1, variant === 'flash' ? 'flash' : '')) {
      const R = ROCK_SIZES[e.size].r / 2;
      if (e.size !== 'small') hpBar(Math.round(e.x / 2 - R) + 2, Math.round(e.y / 2 - R) + 1, Math.max(6, Math.round(e.r * 0.8)), e, '#c4bde6');
      return;
    }
    const [ox, oy] = blit(rockFrame(e.size, e.shape, q, variant === 'flash'), e.x, e.y);
    if (e.size !== 'small') hpBar(ox + 2, oy + 1, Math.max(6, Math.round(e.r * 0.8)), e, '#c4bde6');
  }
  // Annonce d'un astéroïde : chevron rouge qui clignote au bord, dans le sens de sa course.
  function drawRockWarnings() {
    for (const w of rockWarnings) {
      if (Math.floor(w.t * 8) % 2) continue;
      const sp = Math.hypot(w.vx, w.vy) || 1, ux = w.vx / sp, uy = w.vy / sp, nx = -uy, ny = ux;
      const cx = w.wx / 2 + ux * 3, cy = w.wy / 2 + uy * 3;
      const tipX = cx + ux * 3, tipY = cy + uy * 3;
      pxLine(tipX, tipY, cx - ux * 2 + nx * 3, cy - uy * 2 + ny * 3, NP.r);
      pxLine(tipX, tipY, cx - ux * 2 - nx * 3, cy - uy * 2 - ny * 3, NP.r);
      fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(tipX), Math.round(tipY), 1, 1);
    }
  }

  // Trame ordonnée (Bayer 4 × 4) d'une couleur, à une densité donnée : la « transparence
  // pointillée » des zones annoncées, sans fondu flou.
  const ditherCache = new Map();
  function ditherPattern(color, level) {
    const key = color + level;
    if (ditherCache.has(key)) return ditherCache.get(key);
    const c = mkCanvas(4, 4), g = c.getContext('2d');
    g.fillStyle = color;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (BAYER[y][x] < level) g.fillRect(x, y, 1, 1);
    const pat = fx.createPattern(c, 'repeat');
    ditherCache.set(key, pat);
    return pat;
  }

  // Zones de tir : trame pointillée de plus en plus dense pendant l'annonce, bords en tirets
  // qui défilent et jauge centrale ; puis rayon plein, cœur blanc, pendant le tir.
  function drawHazards() {
    for (const h of hazards) {
      if (h.kind === 'flood') { drawFlood(h); continue; }
      if (h.kind === 'cells') { drawCells(h); continue; }
      if (h.style === 'thread' && h.warn <= 0) { drawThreadFire(h); continue; }
      if (h.style === 'zap' && h.warn <= 0) { drawZapFire(h); continue; }
      if (h.noHit && h.warn <= 0) continue;
      // Zone en coordonnées basse résolution : polygone (rayon orienté ou bande pleine largeur),
      // bords, jauge (de l'origine vers le bout pour un rayon, du centre vers les bords pour une bande).
      let poly, edges, gauge;
      if (h.kind === 'ray') {
        const L = rayLen(h), c = Math.cos(h.a), sn = Math.sin(h.a), hw = h.w / 2;
        const P = (along, across) => [(h.x0 + c * along - sn * across) / 2, (h.y0 + sn * along + c * across) / 2];
        poly = [P(0, -hw), P(L, -hw), P(L, hw), P(0, hw)];
        edges = [[P(0, -hw), P(L, -hw)], [P(0, hw), P(L, hw)]];
        gauge = (p) => [P(0, 0), P(L * p, 0)];
      } else {
        const y0 = Math.round(h.y / 2), y1 = Math.round((h.y + h.h) / 2), cy = Math.round((y0 + y1) / 2);
        poly = [[0, y0], [PW, y0], [PW, y1], [0, y1]];
        edges = [[[0, y0], [PW, y0]], [[0, y1 - 1], [PW, y1 - 1]]];
        gauge = (p) => [[PW / 2 - PW / 2 * p, cy], [PW / 2 + PW / 2 * p, cy]];
      }
      if (h.warn > 0) {
        const p = 1 - h.warn / h.warnMax; // avancement de l'annonce
        fx.globalAlpha = 0.55;
        pxFillPoly(poly, ditherPattern(h.color, 3 + Math.floor(p * 5)));
        fx.globalAlpha = 0.75 + 0.25 * p;
        const phase = Math.floor(h.warn * 20);
        for (const [a, b] of edges) pxLine(a[0], a[1], b[0], b[1], h.flashT > 0 ? '#ffffff' : h.color, 3, phase);
        const [g0, g1] = gauge(p);
        if (p > 0.01) pxLine(g0[0], g0[1], g1[0], g1[1], '#ffffff');
      } else {
        const flick = Math.floor(h.fire * 30) % 2 ? 1 : 0.8;
        const shrink = Math.min(1, h.fire / 0.12); // le rayon s'amincit à la fin
        fx.globalAlpha = 0.7 * flick;
        pxFillPoly(poly, h.color);
        fx.globalAlpha = flick;
        // Cœur blanc : même zone, rétrécie autour de l'axe
        const k = 0.45 * shrink;
        if (h.kind === 'ray') {
          const L = rayLen(h), c = Math.cos(h.a), sn = Math.sin(h.a), hw = Math.max(1.5, h.w / 2 * k);
          const P = (along, across) => [(h.x0 + c * along - sn * across) / 2, (h.y0 + sn * along + c * across) / 2];
          pxFillPoly([P(0, -hw), P(L, -hw), P(L, hw), P(0, hw)], '#ffffff');
        } else {
          const y0 = poly[0][1], y1 = poly[2][1], ch = Math.max(1, Math.round((y1 - y0) * k));
          fx.fillStyle = '#ffffff';
          fx.fillRect(0, Math.round((y0 + y1) / 2 - ch / 2), PW, ch);
        }
      }
      fx.globalAlpha = 1;
    }
  }

  // Petite explosion tramée (éclair blanc puis anneau qui s'élargit), images précalculées.
  function popFrame(color, big, f) {
    const key = 'pop|' + color + '|' + big + '|' + f;
    let c = spriteCache.get(key);
    if (c) return c;
    const R = (big ? 13 : 8) * (0.4 + 0.6 * f / 5), core = R * 0.6 * (1 - f / 5);
    const n = Math.ceil(R) * 2 + 3, mid = (n - 1) / 2;
    c = mkCanvas(n, n);
    const g = c.getContext('2d');
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const d = Math.hypot(x - mid, y - mid), t = BAYER[y & 3][x & 3] / 16;
        let col = null;
        if (d <= core) col = '#ffffff';
        else if (d <= core + 1.2 + t * 1.5 && f < 4) col = '#ffe9f4';
        else if (d >= R - 1.3 && d <= R + 0.2 && t < 0.8 - f * 0.12) col = color;
        if (col) { g.fillStyle = col; g.fillRect(x, y, 1, 1); }
      }
    }
    spriteCache.set(key, c);
    return c;
  }

  function drawEntities() {
    const tw = performance.now() / 90;
    for (const g of gems) {
      fx.globalAlpha = 0.75 + 0.25 * Math.sin(tw + g.x);
      blit(sprite(g.r > 5 ? 'gemB' : 'gem'), g.x, g.y);
    }
    fx.globalAlpha = 1;
    // Zones au sol : flaque de feu (Plasma), zone de givre (Glace)
    for (const f of fields) {
      fx.globalAlpha = Math.min(1, f.t / 0.4) * 0.8;
      pxCircle(f.x / 2, f.y / 2, f.r / 2, f.fam === 'plasma' ? NP.o : '#bff6ff');
      if (Math.random() < 0.5) {
        const a = rand(0, Math.PI * 2), d = rand(0, f.r);
        particles.push({ x: f.x + Math.cos(a) * d, y: f.y + Math.sin(a) * d, vx: 0, vy: f.fam === 'plasma' ? -40 : 10, life: 0.35, max: 0.35, color: f.fam === 'plasma' ? '#ff9a1e' : '#bff6ff', size: 2 });
      }
    }
    fx.globalAlpha = 1;
    // Rayons orbitaux (Secondaire Laser) : bords en pointillés pendant l'annonce, puis colonne pleine
    for (const b of beams) {
      const x0 = (b.x - b.w / 2) / 2, x1 = (b.x + b.w / 2) / 2;
      if (b.warn > 0) {
        const ph = Math.floor(performance.now() / 60);
        pxLine(x0, 0, x0, H / 2, NP.g, 3, ph);
        pxLine(x1, 0, x1, H / 2, NP.g, 3, ph);
      } else {
        fx.globalAlpha = 0.75 * Math.min(1, b.fire / 0.15);
        fx.fillStyle = NP.g; fx.fillRect(Math.round(x0), 0, Math.round(x1 - x0), Math.ceil(H / 2));
        fx.fillStyle = '#ffffff'; fx.fillRect(Math.round(b.x / 2) - 1, 0, 2, Math.ceil(H / 2));
        fx.globalAlpha = 1;
      }
    }
    drawWeaponsV17();
    drawRibs();
    // Tirs du joueur : tête blanche, traînée à la couleur de la famille du canon (cyan sans famille)
    const TRAILS = {
      none: ['#ffffff', NP.c, NP.c, NP.C], plasma: ['#ffffff', NP.y, NP.o, NP.O], glace: ['#ffffff', '#bff6ff', NP.b, NP.B],
      foudre: ['#ffffff', NP.y, NP.y, NP.Y], laser: ['#ffffff', NP.g, NP.g, NP.g, NP.G, NP.G],
    };
    for (const b of bullets) {
      const sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp;
      if (b.kind === 'ice' ? hdDraw('eventail', 0, b.x / 2, b.y / 2) : hdDrawRot('canon_' + (b.fam || 'none'), b.fam === 'plasma' || b.fam === 'foudre' ? Math.floor(Math.random() * 3) : 0, b.x / 2, b.y / 2, Math.atan2(uy, ux) + Math.PI / 2, 6)) continue;
      if (b.kind === 'ice') { // Éventail : losange de givre, traînée bleue
        const cx = Math.round(b.x / 2), cy = Math.round(b.y / 2);
        fx.fillStyle = NP.B; fx.fillRect(Math.round(cx - ux * 3), Math.round(cy - uy * 3), 1, 1);
        fx.fillStyle = NP.b; fx.fillRect(Math.round(cx - ux * 2), Math.round(cy - uy * 2), 1, 1);
        fx.fillStyle = '#bff6ff'; fx.fillRect(cx - 1, cy, 3, 1); fx.fillRect(cx, cy - 1, 1, 3);
        fx.fillStyle = '#ffffff'; fx.fillRect(cx, cy, 1, 1);
        continue;
      }
      const trail = TRAILS[b.fam || 'none'];
      for (let k = 0; k < trail.length; k++) {
        fx.fillStyle = trail[k];
        fx.fillRect(Math.round(b.x / 2 - ux * k), Math.round(b.y / 2 - uy * k), 1, 1);
      }
    }
    // Missiles : ogive blanche, corps doré de 2 pixels, ailerons et flamme qui crachote,
    // orientés dans le sens de la course.
    const MBODY = { plasma: [NP.y, '#ffe0b0', NP.o], glace: ['#bff6ff', '#ffffff', NP.b], foudre: [NP.y, '#ffffff', NP.Y] };
    for (const m of missiles) {
      const [body, tip, fin] = MBODY[m.fam] || MBODY.plasma;
      const sp = Math.hypot(m.vx, m.vy) || 1, ux = m.vx / sp, uy = m.vy / sp, nx = -uy, ny = ux;
      if (hdDrawRot('missile_' + (MBODY[m.fam] ? m.fam : 'plasma'), Math.floor(Math.random() * 3), m.x / 2, m.y / 2, Math.atan2(uy, ux) + Math.PI / 2, 13)) continue;
      const cx = m.x / 2, cy = m.y / 2;
      const dot = (a, b, col, s = 1) => {
        fx.fillStyle = col;
        fx.fillRect(Math.round(cx + ux * a + nx * b - s / 2), Math.round(cy + uy * a + ny * b - s / 2), s, s);
      };
      const flame = 2 + Math.floor(Math.random() * 3);
      for (let k = 0; k < flame; k++) dot(-3.5 - k, 0, [NP.y, NP.o, NP.o, NP.r][k], k ? 1 : 2);
      for (const side of [-1, 1]) dot(-2.5, side * 1.8, fin);
      for (let a = -2.5; a <= 1.5; a += 0.5) dot(a, 0, a > 0 ? tip : body, 2);
      dot(2.5, 0, '#ffffff', 2);
      dot(3.5, 0, '#ffffff');
    }
    if (impacts4.length || divers4.length || threats.length) drawImpacts4();
    drawHazards();
    drawBossFx();
    drawGardienLinks();
    for (const e of enemies) drawEnemy(e);
    if (mockD) drawMockD();
    if (mockS) drawMockS();
    if (threats.length || tShots.length) drawThreats();
    if (player && player.model === 'froleur' && state !== 'gameover') drawSaucerHalo(); // sous les tirs ennemis : ils restent lisibles
    for (const b of enemyBullets) {
      if (b.kind === 'shard') { // éclat de Grappe : une cellule qui fixe le joueur, avec sa traînée
        const sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp;
        for (let k = 1; k <= 3; k++) { fx.fillStyle = k === 1 ? NP.m : NP.M; fx.fillRect(Math.round(b.x / 2 - ux * (2 + k)), Math.round(b.y / 2 - uy * (2 + k)), 1, 1); }
        const hdS = hdDraw('shard', 0, b.x / 2, b.y / 2, 1, b.slowed < 1 ? 'ice' : '');
        const [ox, oy] = hdS ? [Math.round(b.x / 2 - 2.5), Math.round(b.y / 2 - 2.5)] : blit(sprite('shard'), b.x, b.y);
        const [dx, dy] = lookDir(b.x, b.y);
        fx.fillStyle = NP.k; fx.fillRect(ox + 2 + dx, oy + 2 + dy, 1, 1);
      } else if (b.kind === 'gaz' || b.kind === 'fronde' || b.kind === 'bloc' || b.kind === 'copeau') drawBullet4(b);
      else if (b.kind === 'cyan4' || b.kind === 'rouge4' || b.kind === 'brandon' || b.kind === 'eclat4' || b.kind === 'trait4' || b.kind === 'banq' || b.kind === 'eru4' || b.kind === 'disc5') drawBulletT4(b);
      else {
        const k = b.kind === 'refl' ? 'refl' : b.r >= 6 ? 'ebulL' : 'ebul';
        if (!hdDraw(k, (Math.floor(performance.now() / 110) + Math.round(b.x)) % 3, b.x / 2, b.y / 2, 1, b.slowed < 1 ? 'ice' : '')) blit(sprite(k, b.slowed < 1 ? 'ice' : ''), b.x, b.y);
      }
    }
    // Éclairs (Foudre) et traits (Laser)
    for (const l of lines) {
      fx.globalAlpha = Math.max(0, l.life / l.max);
      if (l.jag) {
        let px = l.x1 / 2, py = l.y1 / 2;
        for (let k = 1; k <= 3; k++) {
          const nx = (l.x1 + (l.x2 - l.x1) * k / 3) / 2 + (k < 3 ? rand(-4, 4) : 0);
          const ny = (l.y1 + (l.y2 - l.y1) * k / 3) / 2 + (k < 3 ? rand(-4, 4) : 0);
          pxLine(px, py, nx, ny, k === 2 ? '#ffffff' : l.color);
          px = nx; py = ny;
        }
      } else pxLine(l.x1 / 2, l.y1 / 2, l.x2 / 2, l.y2 / 2, l.color);
    }
    fx.globalAlpha = 1;
    drawRockWarnings();
    if (state !== 'gameover') {
      const blink = player.inv > 0 && Math.floor(player.inv * 12) % 2 === 0, sk = runSkin();
      const hz = ouro && ouro.hz, flip = warp && warp.sw ? warp.sw.flip : hz ? Math.cos(hz.sa) : 1; // passage vers le monde 5, chute dans l'horizon : le vaisseau se retourne
      if (hz && hz.boost > 0.05) warpFlame(Math.round(4 + 6 * hz.boost + rand(0, 2)), -1); // chute : réacteurs à fond pour fuir le trou noir
      if (flip !== 1 || (hz && hz.ss > 0)) { const py = Math.round(player.y / 2), ss = hz ? hz.ss : 0; fx.save(); fx.translate(player.x / 2, py); fx.scale(1 - 0.6 * ss, (Math.abs(flip) < 0.15 ? 0.15 * (flip < 0 ? -1 : 1) : flip) * (1 + 2.5 * ss)); fx.translate(-player.x / 2, -py); }
      for (const w of (hz ? [] : player.wings)) { // Escadrille : ailiers (aucun dans l'∞ : on y perd tout) ; un ailier abattu laisse sa place en pointillés
        if (w.down > 0) {
          const f = 1 - w.down / wingBack(metaLvl('ailiers'));
          fx.globalAlpha = 0.25 + 0.35 * f;
          fx.fillStyle = sk.color;
          for (let j = 0; j < 10; j++) if (j / 10 < f + 0.1) {
            const a = j * Math.PI / 5 - Math.PI / 2;
            fx.fillRect(Math.round(w.tx / 2 + Math.cos(a) * 4), Math.round(w.ty / 2 + Math.sin(a) * 4), 1, 1);
          }
          fx.globalAlpha = 1;
        } else drawShipFx(sk.wing, w.x, w.y, (blink ? 0.3 : 0.9) * (hz ? hz.sh : 1));
      }
      if (player.model === 'froleur') { fx.globalAlpha = (blink ? 0.3 : 1) * (hz ? hz.sh : 1); fx.drawImage(saucerSprite(player.spin || 0, Math.ceil(5 * player.rush / rushCap(metaLvl('reflexes'))), sk.saucer), Math.round(player.x / 2 - SAUCER_N / 2), Math.round(player.y / 2 - SAUCER_N / 2)); fx.globalAlpha = 1; }
      else if (player.model === 'escadrille') drawShipFx(sk.ship, player.x, player.y, (blink ? 0.3 : 1) * (hz ? hz.sh : 1));
      else drawLance(player.x, player.y, 1, (blink ? 0.3 : 1) * (hz ? hz.sh : 1), sk.ship);
      if (flip !== 1 || (hz && hz.ss > 0)) fx.restore();
      fx.globalAlpha = 1;
      if (state === 'playing' && !warp && !hz && player.fireCd > player.fireRate * 0.55) {
        fx.fillStyle = '#ffffff';
        const top = player.model === 'froleur' ? 19 : SHIP_FX[sk.ship].flash;
        fx.fillRect(Math.round(player.x / 2) - 1, Math.round((player.y - top) / 2) - 1, 2, 2);
      }
      // Un hexagone par charge de bouclier, à la couleur de sa famille
      const sh = player.slots.shield;
      const shCol = sh ? FAM_BY_ID[sh.fam].color : NP.t;
      const hexAt = (i, col) => {
        const R = (22 + i * 5) / 2, pts = [];
        for (let j = 0; j < 6; j++) {
          const a = j * Math.PI / 3 + Math.PI / 6;
          pts.push([player.x / 2 + Math.cos(a) * R, player.y / 2 + 0.5 + Math.sin(a) * R]);
        }
        pxPoly(pts, col);
      };
      if (!hz) for (let i = 0; i < player.shieldCharges; i++) hexAt(i, shCol); // dans l'∞, plus de boucliers (v4.0.34)
      if (!hz && sh && sh.fam === 'plasma' && player.shieldRegen > 0) { // Couronne solaire : la charge qui se rallume
        const k = player.shieldRegen / shieldRegenT(sh);
        fx.globalAlpha = 0.15 + 0.45 * k * (0.75 + 0.25 * Math.sin(performance.now() / 90));
        hexAt(player.shieldCharges, shCol);
        fx.globalAlpha = 1;
      }
      if (!hz && sh && sh.fam === 'glace') { // Stase : halo en pointillés qui tourne lentement
        const R = haloR(sh) / 2, ph = performance.now() / 2600;
        fx.globalAlpha = 0.6;
        fx.fillStyle = '#bff6ff';
        for (let j = 0; j < 40; j++) {
          if (j % 5 === 4) continue; // arcs en pointillés
          const a = ph + j * Math.PI * 2 / 40;
          fx.fillRect(Math.round(player.x / 2 + Math.cos(a) * R), Math.round(player.y / 2 + Math.sin(a) * R), 1, 1);
        }
        fx.globalAlpha = 1;
      }
      const esFam = hz ? null : famOf('escort'); // dans l'∞, plus de drones
      if (esFam === 'foudre') { // Relais : l'arc qui relie les drones
        for (const [a, b] of relaySegments()) {
          const mx = (a.x + b.x) / 4 + rand(-3, 3), my = (a.y + b.y) / 4 + rand(-3, 3);
          pxLine(a.x / 2, a.y / 2, mx, my, NP.y);
          pxLine(mx, my, b.x / 2, b.y / 2, '#ffffff');
        }
      }
      if (esFam === 'glace') { // Cristaux : une traînée de givre relie le vaisseau au premier cristal
        fx.globalAlpha = 0.35;
        let prev = player;
        for (const o of (hz ? [] : player.drones)) { pxLine(prev.x / 2, prev.y / 2, o.x / 2, o.y / 2, '#bff6ff', 1, 0); prev = o; }
        fx.globalAlpha = 1;
      }
      for (const o of (hz ? [] : player.drones)) {
        if (o.mode === 'reform') { // Braises : le drone se reforme, braises qui se rassemblent
          if (Math.random() < 0.5) {
            fx.fillStyle = Math.random() < 0.5 ? NP.o : NP.y;
            fx.fillRect(Math.round(o.x / 2 + rand(-3, 3)), Math.round(o.y / 2 + rand(-3, 3)), 1, 1);
          }
          continue;
        }
        const dv = o.mode === 'dive' && Math.floor(performance.now() / 60) % 2;
        if (hdDraw('drone_' + (esFam || 'base'), hdFrame(esFam === 'foudre' ? 60 : 140), o.x / 2, o.y / 2, 1, dv ? 'flash' : '')) continue;
        blit(sprite('orb', esFam || ''), o.x, o.y, esFam === 'glace' ? 2 : 1);
        if (dv) blit(sprite('orb', 'flash'), o.x, o.y, 1);
      }
    }
  }

  // Armes v1.7 dessinées sous les zones annoncées des boss : Faisceau, Lance-flammes, Onde de froid, étincelles.
  function drawWeaponsV17() {
    const now = performance.now();
    // Fusion : colonnes de feu au sol, langues orange qui vacillent
    for (const c of fireCols) {
      const x0 = Math.round((c.x - c.w / 2) / 2), w = Math.max(2, Math.round(c.w / 2)), y0 = Math.max(0, Math.round(c.top / 2)), y1 = Math.round(c.bottom / 2);
      fx.globalAlpha = 0.35 * Math.min(1, c.t / 0.5);
      fx.fillStyle = NP.O; fx.fillRect(x0, y0, w, y1 - y0);
      fx.globalAlpha = 0.8 * Math.min(1, c.t / 0.5);
      for (let k = 0; k < 4; k++) { fx.fillStyle = Math.random() < 0.5 ? NP.o : NP.y; fx.fillRect(x0 + Math.floor(Math.random() * w), y0 + Math.floor(Math.random() * Math.max(1, y1 - y0)), 1, 2); }
    }
    fx.globalAlpha = 1;
    // Rideau de vapeur : nuage pâle en damier, qui s'efface
    for (const v of vapors) {
      const cx = Math.round(v.x / 2), cy = Math.round(v.y / 2), r = Math.round(v.r / 2);
      fx.globalAlpha = 0.55 * Math.min(1, v.t / 0.6);
      fx.fillStyle = '#e8f0ff';
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r && ((x + y + Math.floor(now / 160)) & 1)) fx.fillRect(cx + x, cy + y, 1, 1);
      fx.globalAlpha = 0.8 * Math.min(1, v.t / 0.6);
      pxCircle(cx, cy, r, '#ffd0f4');
    }
    fx.globalAlpha = 1;
    // Rayon de la mort : colonne verte d'un cinquième d'écran, cœur blanc et liseré rose
    if (player && superFx.death > 0) {
      const x0 = Math.round((player.x - W / 10) / 2), w = Math.round(W / 10), y1 = Math.round((player.y - 14) / 2), a = Math.min(1, superFx.death / 0.3);
      fx.globalAlpha = 0.45 * a; fx.fillStyle = NP.G; fx.fillRect(x0, 0, w, y1);
      fx.globalAlpha = 0.85 * a; fx.fillStyle = NP.g; fx.fillRect(x0 + 3, 0, w - 6, y1);
      fx.fillStyle = '#ffffff'; fx.fillRect(x0 + Math.round(w / 2) - 3 + (Math.random() < 0.5 ? 1 : 0), 0, 6, y1);
      fx.fillStyle = PINK; fx.fillRect(x0, 0, 1, y1); fx.fillRect(x0 + w - 1, 0, 1, y1);
      fx.globalAlpha = 1;
    }
    // Tempête : anneau d'arcs qui crépite autour du vaisseau
    if (player && superFx.storm > 0) {
      const r = Math.round(W / 6);
      for (let k = 0; k < 14; k++) {
        const a = Math.random() * Math.PI * 2, rr = r * (0.85 + Math.random() * 0.15);
        fx.fillStyle = Math.random() < 0.3 ? '#ffffff' : Math.random() < 0.5 ? NP.y : PINK;
        fx.fillRect(Math.round(player.x / 2 + Math.cos(a) * rr), Math.round(player.y / 2 + Math.sin(a) * rr), 1, 1);
      }
    }
    if (player && state !== 'gameover') for (const c of [player, ...player.wings].flatMap((o) => o.beamCols || [])) {
      const y1 = Math.round((c.y0 - 16) / 2);
      const top = Math.max(0, Math.round(c.top / 2)), x = Math.round(c.x / 2), wob = Math.sin(now / 45 + c.x) > 0.6 ? 1 : 0;
      fx.globalAlpha = 0.5 + 0.12 * Math.sin(now / 30);
      fx.fillStyle = NP.G; fx.fillRect(x - 2 - wob, top, 5 + 2 * wob, y1 - top);
      fx.globalAlpha = 0.85;
      fx.fillStyle = NP.g; fx.fillRect(x - 1, top, 3, y1 - top);
      fx.fillStyle = '#ffffff'; fx.fillRect(x, top, 1, y1 - top);
      fx.globalAlpha = 1;
      fx.fillStyle = '#ffffff'; fx.fillRect(x - 1, y1 - 1, 3, 2); // bouche du rayon
      if (top > 0) for (let k = 0; k < 3; k++) { fx.fillStyle = k ? NP.g : '#ffffff'; fx.fillRect(x + Math.round(rand(-3, 3)), top + Math.round(rand(-1, 2)), 1, 1); }
    }
    // Lance-flammes : blanc-jaune et dense près de la buse, puis orange, rouge et pâle au bout du jet
    for (const f of flames) {
      const u = f.life / f.max;
      fx.globalAlpha = Math.min(1, 0.15 + u * 1.1);
      fx.fillStyle = u > 0.82 ? '#fff6c0' : u > 0.6 ? NP.y : u > 0.32 ? NP.o : u > 0.15 ? '#c2410c' : NP.R;
      const z = u > 0.55 ? 2 : 1;
      fx.fillRect(Math.round(f.x / 2 - z / 2), Math.round(f.y / 2 - z / 2), z, z);
    }
    fx.globalAlpha = 1;
    // Onde de froid : crête de cristaux dentelée, voile givré derrière
    for (const w of frostWaves) {
      const x0 = Math.round((w.x - w.w / 2) / 2), n = Math.round(w.w / 2), y = Math.round(w.y / 2);
      fx.globalAlpha = 0.28; fx.fillStyle = NP.b; fx.fillRect(x0, y + 1, n, 3);
      fx.globalAlpha = 1;
      for (let i = 0; i < n; i++) {
        const peak = (i + Math.floor(w.y / 6)) % 5 === 0;
        fx.fillStyle = peak ? '#ffffff' : '#bff6ff';
        fx.fillRect(x0 + i, y - (peak ? 2 : i % 2), 1, peak ? 3 : 1);
      }
    }
    // Essaim d'étincelles : tête blanche qui crépite, traînée jaune en zigzag
    for (const k of sparks) {
      k.trail.forEach((q, i) => { fx.fillStyle = i < 2 ? NP.y : NP.Y; fx.fillRect(Math.round(q.x / 2), Math.round(q.y / 2), 1, 1); });
      fx.fillStyle = Math.random() < 0.5 ? '#ffffff' : NP.y; fx.fillRect(Math.round(k.x / 2), Math.round(k.y / 2), 1, 1);
    }
  }

  function drawEffects() {
    for (const r of rings) {
      fx.globalAlpha = Math.max(0, r.life / 0.3);
      if (r.flat) { // onde couchée dans le plan d'un disque (trou noir de l'Ouroboros) : ellipse d'un pixel
        const rx = r.r / 2, ry = rx * r.flat, n = Math.max(24, Math.round(rx * 2.4)); fx.fillStyle = r.color || '#c07bff';
        for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2; fx.fillRect(Math.round(r.x / 2 + Math.cos(a) * rx), Math.round(r.y / 2 + Math.sin(a) * ry), 2, 1); }
      } else pxCircle(r.x / 2, r.y / 2, r.r / 2, r.color || '#ff8c42');
    }
    for (const p of pops) {
      fx.globalAlpha = 1;
      const f = Math.min(5, Math.floor((1 - p.life / p.max) * 6));
      const c = popFrame(p.color, p.big, f);
      fx.drawImage(c, Math.round(p.x / 2 - c.width / 2), Math.round(p.y / 2 - c.height / 2));
    }
    for (const p of particles) {
      fx.globalAlpha = Math.max(0, p.life / p.max);
      fx.fillStyle = p.color;
      const s = p.size > 2.6 ? 2 : 1;
      fx.fillRect(Math.round(p.x / 2 - s / 2), Math.round(p.y / 2 - s / 2), s, s);
    }
    fx.globalAlpha = 1;
  }

  // Éléments pixel du HUD (dans le calque du premier plan, donc avec halo, mais sans tremblement).
  function drawHUDPixels() {
    // Bouton pause
    const px0 = (W - 42) / 2, py0 = 4;
    fx.fillStyle = NP.C;
    fx.fillRect(px0 + 1, py0, 12, 1); fx.fillRect(px0 + 1, py0 + 13, 12, 1);
    fx.fillRect(px0, py0 + 1, 1, 12); fx.fillRect(px0 + 13, py0 + 1, 1, 12);
    fx.fillStyle = NP.c;
    fx.fillRect(px0 + 4, py0 + 4, 2, 6); fx.fillRect(px0 + 8, py0 + 4, 2, 6);
    // Barre d'expérience en segments
    const bx0 = 7, bw = PW - 14, n = 20, ratio = Math.min(1, player.xp / player.xpNext) * n;
    for (let i = 0; i < n; i++) {
      const x0 = bx0 + Math.round(i * bw / n), x1 = bx0 + Math.round((i + 1) * bw / n) - 1;
      fx.fillStyle = NP.e;
      fx.fillRect(x0, 20, x1 - x0, 2);
      const fill = clamp(ratio - i, 0, 1);
      if (fill > 0) { fx.fillStyle = NP.g; fx.fillRect(x0, 20, Math.max(1, Math.round((x1 - x0) * fill)), 2); }
    }
    // Adrénaline de Trompe-la-mort, sous l'expérience, à la couleur du halo : une barre de 0 à +100 % (pleine : ×2),
    // avec un repère tous les 25 %.
    if (player.model === 'froleur') {
      const w = 50, f = player.rush / rushCap(metaLvl('reflexes'));
      fx.fillStyle = 'rgba(77,200,255,0.22)'; fx.fillRect(7, 24, w, 2);
      if (f > 0) { fx.fillStyle = f >= 0.995 ? '#ffffff' : '#4dc8ff'; fx.fillRect(7, 24, Math.max(1, Math.round(w * f)), 2); }
      fx.fillStyle = '#06041a';
      for (let k = 1; k < 4; k++) fx.fillRect(7 + Math.round(w * k / 4), 24, 1, 2);
    }
    // Points de vie : cœurs
    for (let i = 0; i < player.maxHp; i++) {
      const s = sprite(i < player.hp ? 'heart' : 'heartE');
      fx.drawImage(s, Math.round((W - 20 - i * 18) / 2 - 3.5), 24);
    }
    // Barre de vie du boss
    const e = activeBoss;
    if (e && !e.dead && e.y >= e.targetY - 40) {
      const w = PW - 14, f = torchBeast(e);
      fx.fillStyle = NP.d;
      fx.fillRect(7, 43, w, 3);
      fx.fillStyle = (e.pattern === 'torchere' ? raging(e) && !e.over : e.hp < e.maxHp / 2) ? '#ff2a4a' : e.def.color;
      fx.fillRect(7, 43, Math.round(w * f), 3);
      fx.fillStyle = '#06041a';
      for (let x = 7 + 10; x < 7 + w; x += 10) fx.fillRect(x, 43, 1, 3);
      if (e.pattern === 'torchere' && !e.over && e.beast) { // un cran par module, un à l'ouverture du cœur ; le grand, à la moitié : deuxième phase
        let left = e.beast; const steps = [e.modHp, e.modHp, e.modHp, e.maxHp / 2, e.modHp, e.modHp, e.modHp];
        steps.forEach((v, k) => { left -= v; fx.fillStyle = '#ffffff'; fx.fillRect(7 + Math.round(w * left / e.beast), k === 3 ? 41 : 42, 1, k === 3 ? 7 : 5); });
      }
      if (e.burn > 0) bossBurnFlame(7 + Math.round(w * f), 45); // le boss brûle : flamme au bout de sa vie
      if (e.fis > 0) fisBar(e, 7, 47, w); // Fissure du boss, juste sous sa vie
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
    const card = bossCard;
    if (card && card.line) {
      // Boss conçu : son nom à sa couleur et sa ligne, entre les deux bandeaux.
      text('ALERTE  ·  ' + (isBoss ? 'BOSS' : 'MINI-BOSS'), W / 2, cy - 44, 14, blink ? '#ff5a6e' : 'rgba(255,90,110,0.45)', 'center', '800');
      text(card.name.toUpperCase(), W / 2, cy - 10, 36, card.color, 'center', '800');
      const sub = bannerLines(card.line, 14);
      sub.forEach((l, i) => text(l, W / 2, cy + 24 + i * 17 - (sub.length - 1) * 4, 14, 'rgba(255,255,255,0.85)', 'center', '600'));
    } else {
      text('ALERTE', W / 2, cy - 40, 14, blink ? '#ff5a6e' : 'rgba(255,90,110,0.45)', 'center', '800');
      text(isBoss ? 'BOSS' : 'MINI-BOSS', W / 2, cy - 4, 42, '#ffffff', 'center', '800');
      text(isBoss ? 'IMMINENT' : 'EN APPROCHE', W / 2, cy + 32, 20, '#ff5a6e', 'center', '800');
    }
    ctx.globalAlpha = 1;
  }

  // « Méduse vaincue » : nom à la couleur du boss, accordé au féminin si besoin.
  function drawDefeatBanner() {
    const b = defeatBanner;
    ctx.globalAlpha = Math.max(0, Math.min(1, (DEFEAT_BANNER - b.t) * 6, b.t * 5));
    const cy = H * 0.38;
    text(b.name.toUpperCase(), W / 2, cy, 34, b.color, 'center', '800');
    text(b.fem ? 'VAINCUE' : 'VAINCU', W / 2, cy + 34, 20, '#ffffff', 'center', '800');
    ctx.globalAlpha = 1;
  }

  // Ligne d'un bandeau : une seule si elle tient, sinon coupée à la fin de la première phrase.
  function bannerLines(str, size, maxW = W - 32) {
    if (!str) return [];
    setFont(size, '600', str);
    if (ctx.measureText(str).width <= maxW) return [str];
    // Une phrase par ligne (à la première phrase), chaque morceau trop long passé à la ligne lui-même.
    const cut = str.indexOf('. ');
    if (cut > 0) return [str.slice(0, cut + 1), str.slice(cut + 2)].flatMap((p) => wrap(p, maxW, size, '600'));
    return wrap(str, maxW, size, '600');
  }

  // Nom du boss (la barre elle-même est dessinée en pixels dans drawHUDPixels).
  function drawBossBar() {
    const e = activeBoss;
    if (!e || e.dead || e.y < e.targetY - 40) return;
    text(e.name.toUpperCase(), 14, 78, 11, e.def.color, 'left', '800');
  }

  // Polices pixel : Press Start 2P pour les titres en capitales et les nombres,
  // Jersey 10 pour les textes courants (chiffres lisibles, accents complets, une seule graisse).
  const DISPLAY_FONT = '"Press Start 2P", monospace';
  const BODY_FONT = '"Jersey 10", system-ui, sans-serif';
  const isDisplay = (size, weight, str) => parseInt(weight, 10) >= 800 && size >= 16 && !(str && /[a-zà-ÿ]/.test(str));
  function setFont(size, weight, str) {
    ctx.font = isDisplay(size, weight, str)
      ? `${Math.round(size * 0.62)}px ${DISPLAY_FONT}`
      : `400 ${Math.round(size * 1.3)}px ${BODY_FONT}`;
  }

  // Press Start 2P dessine ses capitales accentuées comme des minuscules : on trace la lettre
  // de base, puis l'accent en pixels (grille de 8 × 8 de la police).
  const ACCENT_PIXELS = {
    acute: [[4, -3], [3, -2]], grave: [[2, -3], [3, -2]], circ: [[3, -3], [2, -2], [4, -2]],
    trema: [[2, -2], [4, -2]], cedilla: [[3, 7], [3, 8], [2, 8]],
  };
  const ACCENT_OF = { 'É': 'acute', 'È': 'grave', 'À': 'grave', 'Ù': 'grave', 'Ê': 'circ', 'Â': 'circ', 'Î': 'circ', 'Ô': 'circ', 'Û': 'circ', 'Ë': 'trema', 'Ï': 'trema', 'Ü': 'trema', 'Ç': 'cedilla' };
  function fillDisplay(str, x, y, px) {
    const base = str.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (base === str) { ctx.fillText(str, x, y); return; }
    const w = ctx.measureText(base).width, adv = w / base.length;
    const x0 = ctx.textAlign === 'center' ? x - w / 2 : ctx.textAlign === 'right' ? x - w : x;
    const align = ctx.textAlign;
    ctx.textAlign = 'left';
    ctx.fillText(base, x0, y);
    ctx.textAlign = align;
    const top = y - ctx.measureText('E').actualBoundingBoxAscent, u = px / 8;
    for (let i = 0; i < str.length; i++) {
      const acc = ACCENT_PIXELS[ACCENT_OF[str[i]]];
      if (acc) for (const [cx, cy] of acc) ctx.fillRect(x0 + i * adv + cx * u, top + cy * u, u, u);
    }
  }

  const isDark = (c) => c.startsWith('#0') || c.startsWith('#1');
  // Numéro de version en bas à droite des écrans d'accueil, en retrait des coins arrondis des téléphones.
  function drawVersion() { text(VERSION, W - 18, H - 20, 12, 'rgba(255,255,255,0.4)', 'right', '500'); }
  function text(str, x, y, size, color, align = 'center', weight = '700') {
    str = String(str);
    setFont(size, weight, str);
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    const glow = parseInt(weight, 10) >= 800 && !isDark(color);
    if (glow) { ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = Math.min(12, size * 0.45) * scale; }
    if (isDisplay(size, weight, str)) fillDisplay(str, x, y, Math.round(size * 0.62));
    else ctx.fillText(str, x, y);
    if (glow) ctx.restore();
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

  // Texte riche des cartes : {…} marque une valeur qui dépend de la rareté ou du niveau (gras, couleur, halo) ;
  // \n force un retour à la ligne. Une ligne = liste de mots, un mot = liste de morceaux { t, hl } et sa largeur w.
  // La police n'a pas de graisse : le gras est un second passage décalé de BOLD_DX.
  const CARD_LH = 15, BOLD_DX = 0.6;
  function richWrap(str, maxW, size) {
    setFont(size, '500');
    const sp = ctx.measureText(' ').width;
    const lines = [];
    for (const para of str.split('\n')) {
      const words = [[]];
      let hl = false;
      for (const part of para.split(/([{}])/)) {
        if (part === '{' || part === '}') { hl = part === '{'; continue; }
        // Espaces insécables : dans une valeur, entre un nombre et le mot qui suit (« 3 dégâts », « 1 Givre »),
        // devant : ; % (typographie française).
        const glued = words[words.length - 1].length > 0; // la valeur précédente touche ce texte
        const t = hl ? part.replace(/ /g, '\u00a0') : part
          .replace(/ ([:;%])/g, '\u00a0$1')
          .replace(/(\d) (?=[^ →])/g, '$1\u00a0')
          .replace(/^ (?=[^ →])/, glued ? '\u00a0' : ' ');
        t.split(' ').forEach((w, i) => { if (i) words.push([]); if (w) words[words.length - 1].push({ t: w, hl }); });
      }
      let line = [], lw = 0;
      for (const runs of words) {
        if (!runs.length) continue;
        const w = runs.reduce((a, r) => a + ctx.measureText(r.t).width + (r.hl ? BOLD_DX : 0), 0);
        if (line.length && lw + sp + w > maxW) { lines.push(line); line = []; lw = 0; }
        lw += (line.length ? sp : 0) + w;
        line.push({ runs, w });
      }
      if (line.length) lines.push(line);
    }
    return lines;
  }
  // Coupe la ligne pour qu'elle tienne avec « … » au bout.
  function richEllipsis(line, maxW, size) {
    setFont(size, '500');
    const sp = ctx.measureText(' ').width, dots = ctx.measureText('…').width;
    const width = () => line.reduce((a, w, i) => a + w.w + (i ? sp : 0), 0);
    while (line.length > 1 && width() + dots > maxW) line.pop();
    const last = line[line.length - 1];
    last.runs.push({ t: '…', hl: false }); last.w += dots;
  }
  function drawRich(line, x, y, size, color, hlColor) {
    setFont(size, '500');
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const sp = ctx.measureText(' ').width;
    for (const word of line) {
      let cx = x;
      for (const r of word.runs) {
        if (r.hl) {
          ctx.save();
          ctx.fillStyle = hlColor; ctx.shadowColor = hlColor; ctx.shadowBlur = 5 * scale;
          ctx.fillText(r.t, cx, y); ctx.fillText(r.t, cx + BOLD_DX, y);
          ctx.restore();
          cx += ctx.measureText(r.t).width + BOLD_DX;
        } else {
          ctx.fillStyle = color;
          ctx.fillText(r.t, cx, y);
          cx += ctx.measureText(r.t).width;
        }
      }
      x += word.w + sp;
    }
  }

  // Rectangle à coins crantés (look pixel) ; r garde le rôle d'un rayon pour la taille du cran.
  function roundRect(x, y, w, h, r) {
    const n = Math.min(r >= 10 ? 4 : r >= 5 ? 3 : 2, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + n, y);
    ctx.lineTo(x + w - n, y); ctx.lineTo(x + w - n, y + n); ctx.lineTo(x + w, y + n);
    ctx.lineTo(x + w, y + h - n); ctx.lineTo(x + w - n, y + h - n); ctx.lineTo(x + w - n, y + h);
    ctx.lineTo(x + n, y + h); ctx.lineTo(x + n, y + h - n); ctx.lineTo(x, y + h - n);
    ctx.lineTo(x, y + n); ctx.lineTo(x + n, y + n);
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
    const label = String(amount);
    setFont(size, '800', label);
    const iw = size * 0.75;
    const total = iw * 2 + 5 + ctx.measureText(label).width;
    const x0 = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
    drawCredit(x0 + iw, y, size * 0.5);
    text(label, x0 + iw * 2 + 5, y, size, color, 'left', '800');
  }

  // Bouton : plein (action principale) ou contour lumineux.
  function button(r, label, size, fill, color) {
    const solid = !fill.startsWith('rgba');
    ctx.save();
    roundRect(r.x, r.y, r.w, r.h, 12);
    ctx.fillStyle = fill;
    ctx.shadowColor = solid ? fill : color;
    ctx.shadowBlur = 10 * scale;
    ctx.fill();
    if (!solid) { ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.restore();
    text(label, r.x + r.w / 2, r.y + r.h / 2, size, color, 'center', '800');
  }

  // Icônes des pouvoirs (game-icons.net) : tracé SVG rasterisé en 24 × 24 puis seuillé,
  // pour des pixels nets, et teinté à la couleur du pouvoir.
  const iconCache = new Map();
  // Icônes pixel propres à un pouvoir (v1.7), dessinées en 24 × 24 : c = couleur, w = blanc, o = couleur atténuée.
  // Le coin bas-droit reste libre pour le pictogramme de la famille.
  const POWER_PIX = { 'canon.plasma': 'flame', 'canon.glace': 'fan', 'canon.foudre': 'arc', 'canon.laser': 'beam',
    'second.glace': 'wave', 'second.foudre': 'swarm' };
  const PIX_ICONS = {
    flame(d) { // jet en diagonale, de la buse (bas gauche) vers le haut droit
      for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
        const u = ((x - 4) - (y - 19)) / Math.SQRT2, v = ((x - 4) + (y - 19)) / Math.SQRT2, a = Math.abs(v);
        if (u < 3 || u > 23 || a > 0.8 + u * 0.36) continue;
        if (u > 17 && (Math.round(v) + 20) % 3 === 0) continue;   // langues de feu au bout
        if (a > u * 0.36 - 0.4 && (x * 5 + y * 3) % 4 === 0) continue; // bord effiloché
        d.px(x, y, a < 0.7 + u * 0.06 && u < 13 ? 'w' : a > u * 0.36 - 0.6 ? 'o' : 'c');
      }
      d.rect(1, 19, 4, 3, 'o'); d.rect(3, 18, 3, 3, 'o'); d.px(5, 18, 'w'); d.px(4, 17, 'w');
    },
    fan(d) {
      d.rect(10, 19, 5, 2, 'o'); d.rect(11, 18, 3, 1, 'w');
      for (const deg of [-38, -19, 0, 19, 38]) {
        const a = deg * Math.PI / 180, P = (r) => [Math.round(12 + Math.sin(a) * r), Math.round(18 - Math.cos(a) * r)];
        for (let r = 3; r <= 11; r += 2) d.px(...P(r), 'o');
        const [x, y] = P(15);
        d.px(x, y, 'w'); d.px(x - 1, y, 'c'); d.px(x + 1, y, 'c'); d.px(x, y - 1, 'c'); d.px(x, y + 1, 'c');
      }
    },
    arc(d) {
      d.rect(15, 3, 6, 4, 'o'); d.px(17, 4, 'w'); d.px(18, 4, 'w');
      const bolt = [[5, 17], [9, 12], [7, 11], [12, 7], [10, 6], [15, 5]];
      for (let i = 0; i < bolt.length - 1; i++) { d.line(...bolt[i], ...bolt[i + 1], i === 2 ? 'w' : 'c'); d.line(bolt[i][0] + 1, bolt[i][1], bolt[i + 1][0] + 1, bolt[i + 1][1], i === 2 ? 'w' : 'c'); }
      d.line(19, 7, 20, 9, 'o'); d.line(20, 9, 19, 11, 'o'); d.line(19, 11, 21, 13, 'o'); d.rect(20, 13, 3, 2, 'o');
      d.rect(3, 17, 4, 4, 'c'); d.rect(4, 18, 2, 2, 'w');
    },
    beam(d) {
      for (let y = 0; y <= 17; y++) { d.px(10, y, 'c'); d.px(13, y, 'c'); d.px(11, y, 'w'); d.px(12, y, 'w'); if (y % 2) { d.px(9, y, 'o'); d.px(14, y, 'o'); } }
      d.rect(5, 4, 4, 4, 'o'); d.rect(15, 4, 4, 4, 'o'); d.px(6, 5, 'w'); d.px(17, 5, 'w');
      d.rect(6, 11, 3, 3, 'o'); d.rect(15, 11, 3, 3, 'o');
      d.px(7, 2, 'w'); d.px(16, 9, 'w'); d.px(8, 15, 'c');
      d.rect(9, 18, 6, 1, 'w'); d.rect(9, 19, 6, 2, 'o');
    },
    wave(d) {
      for (let x = 1; x <= 22; x++) {
        const up = x % 4 === 0 ? 2 : x % 2 === 0 ? 1 : 0, y = 11 - up;
        d.px(x, y, up === 2 ? 'w' : 'c');
        if (up === 2) d.px(x, y + 1, 'c');
        if ((x + 1) % 2) d.px(x, 12, 'o'); else d.px(x, 13, 'o');
      }
      for (let x = 4; x <= 17; x++) if (x % 2 === 0) d.px(x, 17 - (x % 4 === 0 ? 1 : 0), 'o');
      for (const [x, y] of [[5, 4], [12, 2], [18, 5]]) { d.rect(x, y, 2, 2, 'c'); d.px(x, y, 'w'); d.px(x + 1, y + 3, 'o'); }
    },
    swarm(d) {
      d.rect(3, 18, 4, 4, 'c'); d.rect(4, 19, 2, 2, 'w');
      for (const [hx, hy] of [[9, 3], [16, 5], [20, 11]]) {
        const n = 9;
        for (let i = 1; i < n; i++) {
          const t = i / n, x = 5 + (hx - 5) * t, y = 19 + (hy - 19) * t, nx = -(hy - 19), ny = hx - 5, L = Math.hypot(nx, ny), z = (i % 2 ? 1 : -1) * 1.2;
          d.px(Math.round(x + nx / L * z), Math.round(y + ny / L * z), t > 0.6 ? 'c' : 'o');
        }
        d.px(hx, hy, 'w'); d.px(hx - 1, hy, 'c'); d.px(hx + 1, hy, 'c'); d.px(hx, hy - 1, 'c'); d.px(hx, hy + 1, 'c');
      }
    },
  };
  function powerIcon(id, color) {
    const key = id + color;
    if (iconCache.has(key)) return iconCache.get(key);
    const d = window.NEBULA_ICONS && window.NEBULA_ICONS[id];
    let c = null;
    if (PIX_ICONS[id]) {
      c = mkCanvas(24, 24);
      const g = c.getContext('2d'), col = { c: color, w: '#ffffff', o: hexA(color, 0.45) };
      const px = (x, y, k) => { if (x < 0 || y < 0 || x > 23 || y > 23) return; g.fillStyle = col[k]; g.clearRect(x, y, 1, 1); g.fillRect(x, y, 1, 1); };
      PIX_ICONS[id]({
        px,
        rect: (x, y, w, h, k) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(x + i, y + j, k); },
        line: (x0, y0, x1, y1, k) => { const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) || 1; for (let i = 0; i <= n; i++) px(Math.round(x0 + (x1 - x0) * i / n), Math.round(y0 + (y1 - y0) * i / n), k); },
      });
    } else if (d && typeof Path2D !== 'undefined') {
      const N = 24;
      c = mkCanvas(N, N);
      const g = c.getContext('2d');
      g.scale(N / 512, N / 512);
      g.fillStyle = '#ffffff';
      g.fill(new Path2D(d));
      const img = g.getImageData(0, 0, N, N);
      const [r, gg, b] = hexRgb(color);
      for (let i = 0; i < img.data.length; i += 4) {
        const on = img.data[i + 3] > 100;
        img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = on ? 255 : 0;
      }
      g.putImageData(img, 0, 0);
    }
    iconCache.set(key, c);
    return c;
  }
  function drawIcon(id, color, x, y, size, glow = true) {
    const c = powerIcon(id, color);
    if (!c) return;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = 8 * scale; }
    ctx.drawImage(c, x, y, size, size);
    ctx.restore();
  }

  // Raccourcit un texte avec « … » pour qu'il tienne dans maxW.
  function fit(str, maxW, size, weight) {
    setFont(size, weight);
    if (ctx.measureText(str).width <= maxW) return str;
    while (str.length > 1 && ctx.measureText(str + '…').width > maxW) str = str.slice(0, -1);
    return str + '…';
  }

  // Pastille crantée (look pixel) avec l'initiale du pilote.
  function drawAvatar(p, x, y, r) {
    const c = profileColor(p);
    ctx.save();
    roundRect(x - r, y - r, r * 2, r * 2, r >= 15 ? 10 : 6);
    ctx.fillStyle = c + '33';
    ctx.fill();
    ctx.shadowColor = c; ctx.shadowBlur = 8 * scale;
    ctx.strokeStyle = c;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
    text(p.name.charAt(0).toUpperCase(), x, y + 1, Math.round(r * 1.05), c, 'center', '800');
  }

  function drawProfiles() {
    ctx.fillStyle = 'rgba(5,6,15,0.55)';
    ctx.fillRect(0, 0, W, H);
    text('QUI JOUE ?', W / 2, 52, 28, '#4de8ff', 'center', '800');
    const sub = profileManage ? 'Renommer ou supprimer un pilote'
      : profiles.list.length ? 'Chaque pilote a son hangar, ses crédits et son record' : 'Créez votre pilote pour commencer';
    text(fit(sub, W - 30, 12, '500'), W / 2, 84, 12, 'rgba(255,255,255,0.6)', 'center', '500');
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
        button(s.del, 'SUPPRIMER', 11, 'rgba(255,90,110,0.15)', '#ff5a6e');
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
    drawVersion();
    if (deleteArmed) drawDeleteDialog();
  }

  // Confirmation de suppression : ce que le pilote va perdre, et un bouton qui se charge avant d'être actif.
  function drawDeleteDialog() {
    const p = profiles.list.find((q) => q.id === deleteArmed);
    if (!p) { deleteArmed = null; return; }
    const info = profileInfo[p.id] || {}, D = deleteDialogLayout(), P = D.panel;
    ctx.fillStyle = 'rgba(5,6,15,0.82)';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    roundRect(P.x, P.y, P.w, P.h, 14);
    ctx.fillStyle = '#0d0f1f';
    ctx.fill();
    ctx.shadowColor = '#ff5a6e'; ctx.shadowBlur = 14 * scale;
    ctx.strokeStyle = '#ff5a6e'; ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
    const cx = W / 2;
    text('SUPPRIMER CE PILOTE ?', cx, P.y + 30, 14, '#ff5a6e', 'center', '800');
    // Avatar et nom
    setFont(18, '800');
    const name = fit(p.name, P.w - 90, 18, '800');
    const nw = ctx.measureText(name).width, ar = 15, gx = cx - (nw + ar * 2 + 12) / 2;
    drawAvatar(p, gx + ar, P.y + 68, ar);
    text(name, gx + ar * 2 + 12, P.y + 69, 18, '#ffffff', 'left', '800');
    // Ce qui sera perdu
    const rows = [
      ['Crédits', null],
      ['Hangar', `${info.hangar || 0}/${HANGAR_MAX}`],
      ['Parties', info.runs ? `${info.runs} · record ${info.best} · vague ${info.maxWave}` : 'aucune'],
    ];
    const lx = P.x + 26, rx = P.x + P.w - 26;
    rows.forEach(([label, value], i) => {
      const y = P.y + 108 + i * 24;
      text(label, lx, y, 13, 'rgba(255,255,255,0.6)', 'left', '600');
      if (value === null) creditText(info.credits || 0, rx, y, 13, 'right');
      else text(fit(value, rx - lx - 70, 13, '700'), rx, y, 13, '#ffffff', 'right', '700');
    });
    text('Tout sera effacé, sans retour possible.', cx, P.y + 186, 12, 'rgba(255,90,110,0.9)', 'center', '600');
    // Bouton SUPPRIMER : se remplit pendant le délai, puis devient plein.
    const t = Math.min(1, (performance.now() - deleteArmedAt) / DELETE_DELAY), b = D.del;
    if (t < 1) {
      button(b, 'SUPPRIMER', 13, 'rgba(255,90,110,0.12)', 'rgba(255,90,110,0.55)');
      ctx.save();
      roundRect(b.x, b.y, b.w, b.h, 12);
      ctx.clip();
      ctx.fillStyle = 'rgba(255,90,110,0.28)';
      ctx.fillRect(b.x, b.y, b.w * t, b.h);
      ctx.restore();
    } else {
      button(b, 'SUPPRIMER', 13, '#ff5a6e', '#05060f');
    }
    button(D.cancel, 'ANNULER', 13, 'rgba(255,255,255,0.08)', '#ffffff');
  }

  // Build enregistré dans le journal : { slots: { canon: { fam, rar, lvl }, … }, talents: [ids], mods: { id: niveau } }.
  function buildRecord() {
    const slots = {};
    for (const c of CATS) { const s = player.slots[c.id]; if (s) slots[c.id] = { fam: s.fam, rar: RARITIES[s.rar].id, lvl: s.lvl }; }
    return { slots, talents: Object.keys(player.talents), mods: { ...player.powers } };
  }
  function buildSummary(b) {
    if (!b || !b.slots) return '';
    const parts = CATS.filter((c) => b.slots[c.id]).map((c) => { const s = b.slots[c.id]; return `${boonOf(c.id, s.fam).name} ${s.rar}${s.lvl}`; });
    for (const id of b.talents || []) if (BONUS_BY_ID[id]) parts.push(BONUS_BY_ID[id].name);
    for (const m of MODULES) if (b.mods && b.mods[m.id]) parts.push(`${m.name} ${b.mods[m.id]}`);
    return parts.join(' · ');
  }

  function drawHUD() {
    text(String(score), 14, 22, 20, '#ffffff', 'left', '800');
    const stage = isBossWave(wave) ? (bossKindOf(wave) === 'boss' ? 'BOSS' : 'MINI-BOSS') : 'VAGUE ' + wave;
    text(`MONDE ${worldOf(wave)} · ${stage}`, W / 2 + 10, 22, 12, 'rgba(200,210,255,0.7)', 'center', '600');
    const fro = player.model === 'froleur', ny = fro ? 64 : 54; // Trompe-la-mort : la ligne de l'Adrénaline passe avant
    const cap = rushCap(metaLvl('reflexes')), top = player.rush >= cap - 0.5; // barre pleine : le plafond du niveau de Réflexes
    if (fro) text(top && cap >= 100 ? 'ADRÉNALINE ×2' : `ADRÉNALINE +${Math.round(player.rush)}\u00a0%${top ? ' MAX' : ''}`, 122, 50, 10, player.rush >= 1 ? '#4dc8ff' : 'rgba(77,200,255,0.5)', 'left', '700');
    text('NIV ' + player.level, 14, ny, 11, NP.g, 'left', '700');
    creditText(Math.floor(runCredits * creditMult), 62, ny, 11);
    drawBossBar();
    drawSuperGauge();
  }
  // Jauge du super-pouvoir, en bas au centre : rose, une seule charge ; pleine, elle pulse et dit quoi faire.
  function drawSuperGauge() {
    if (!player || !player.superId) return;
    const sp = BONUS_BY_ID[player.superId], w = 120, h = 5, x = (W - w) / 2, y = H - 12;
    const full = player.superG >= 1, act = superActive();
    const pulse = full ? 0.6 + 0.4 * Math.sin(performance.now() / 110) : 1;
    ctx.fillStyle = 'rgba(255,94,200,0.18)'; ctx.fillRect(x, y, w, h);
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.shadowColor = PINK; ctx.shadowBlur = (full ? 10 : 4) * scale;
    ctx.fillStyle = act ? '#ffffff' : PINK;
    ctx.fillRect(x, y, Math.round(w * (act ? 1 : player.superG)), h);
    ctx.restore();
    drawGlyph(sp.fam, x - 13, y - 4, 10);
    if (full) text(player.superUsed ? sp.name.toUpperCase() : 'DOUBLE TAP : ' + sp.name.toUpperCase(), W / 2, y - 9, 10, PINK, 'center', '700');
  }

  // Pictogrammes 7 × 7 des familles (flamme, flocon, éclair, losange).
  const FAM_GLYPHS = {
    plasma: ['...x...', '..xx...', '..xxx..', '.xxxxx.', '.xx.xx.', '.xx.xx.', '..xxx..'],
    glace: ['...x...', '.x.x.x.', '..xxx..', 'xxxxxxx', '..xxx..', '.x.x.x.', '...x...'],
    foudre: ['....xx.', '...xx..', '..xx...', '.xxxxx.', '...xx..', '..xx...', '.xx....'],
    laser: ['...x...', '..xxx..', '.xx.xx.', 'xx...xx', '.xx.xx.', '..xxx..', '...x...'],
  };
  const glyphCache = new Map();
  function drawGlyph(fam, x, y, size) {
    let c = glyphCache.get(fam);
    if (!c) {
      c = mkCanvas(7, 7);
      const g = c.getContext('2d');
      g.fillStyle = FAM_BY_ID[fam].color;
      FAM_GLYPHS[fam].forEach((row, j) => { for (let i = 0; i < 7; i++) if (row[i] === 'x') g.fillRect(i, j, 1, 1); });
      glyphCache.set(fam, c);
    }
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.shadowColor = FAM_BY_ID[fam].color; ctx.shadowBlur = 6 * scale;
    ctx.drawImage(c, Math.round(x), Math.round(y), size, size);
    ctx.restore();
  }

  // Ce qu'affiche une carte : titre, couleurs (famille au texte, rareté au cadre), sous-titre, badge, texte, icône.
  function cardView(c) {
    if (c.kind === 'new' || c.kind === 'level' || c.kind === 'swap') {
      const s = player.slots[c.cat];
      const fam = c.kind === 'level' ? s.fam : c.fam;
      const rar = c.kind === 'new' ? c.rar : s.rar;
      const lv = c.kind === 'new' ? 1 : c.kind === 'level' ? s.lvl + 1 : s.lvl;
      const boon = boonOf(c.cat, fam), F = FAM_BY_ID[fam], R = RARITIES[rar];
      const v = { title: boon.name, color: F.color, edge: R.color, icon: POWER_PIX[c.cat + '.' + fam] || CAT_BY_ID[c.cat].icon, glyphs: [fam],
        sub: `${CAT_BY_ID[c.cat].name} · ${F.name} · ${R.name}`.toUpperCase(), subCol: R.color, hl: R.color, desc: boonDesc(boon, { rar, lvl: lv }) };
      if (c.kind === 'new') { v.badge = 'NOUVEAU'; v.badgeCol = NP.y; }
      else if (c.kind === 'level') {
        v.badge = `NIV ${s.lvl} → ${lv}`; v.badgeCol = 'rgba(200,210,255,0.6)';
        v.desc = boonLevelDesc(boon, s, { rar, lvl: lv });
      } else {
        v.badge = `ÉCHANGE · NIV ${s.lvl}`; v.badgeCol = '#ffd166'; // garde rareté (sous-titre) et niveau ; la carte Garder montre l'ancien
      }
      return v;
    }
    if (c.kind === 'talent') {
      const T = BONUS_BY_ID[c.id];
      // Le cadre est réservé à la rareté : les talents (sans rareté) ont un cadre neutre.
      return { title: T.name, color: FAM_BY_ID[T.fam].color, edge: '#8890b0', icon: null, glyphs: [T.fam],
        sub: 'TALENT · ' + FAM_BY_ID[T.fam].name.toUpperCase(), subCol: 'rgba(200,210,255,0.6)', badge: 'NOUVEAU', badgeCol: NP.y, desc: T.desc() };
    }
    if (c.kind === 'duo') { // rose : ni rareté ni niveau
      const T = BONUS_BY_ID[c.id];
      return { title: T.name, color: PINK, edge: PINK, icon: null, glyphs: T.fams,
        sub: 'DUO · ' + T.fams.map((f) => FAM_BY_ID[f].name).join(' + ').toUpperCase(), subCol: PINK, badge: 'NOUVEAU', badgeCol: NP.y, hl: PINK, desc: T.desc() };
    }
    if (c.kind === 'super') {
      const T = BONUS_BY_ID[c.id];
      return { title: T.name, color: PINK, edge: PINK, icon: null, glyphs: [T.fam],
        sub: 'SUPER-POUVOIR · ' + FAM_BY_ID[T.fam].name.toUpperCase(), subCol: PINK, badge: 'NOUVEAU', badgeCol: NP.y, hl: PINK, desc: T.desc(famPower(T.fam)) };
    }
    if (c.kind === 'mod') {
      const M = MODULE_BY_ID[c.id], n = lvl(c.id);
      return { title: M.name, color: M.color, edge: '#8890b0', icon: c.id, glyphs: [], sub: 'MODULE', subCol: 'rgba(200,210,255,0.5)',
        badge: n ? `NIV ${n} → ${n + 1}` : 'NOUVEAU', badgeCol: n ? 'rgba(200,210,255,0.6)' : NP.y, hl: M.color, desc: n ? moduleLevelDesc(M, n) : M.desc() };
    }
    if (c.kind === 'keep') { // refuser l'échange : on montre ce qu'on garde
      const sw = choices.find((x) => x.kind === 'swap'), s = sw && player.slots[sw.cat];
      if (!s) return { title: 'Garder mon arsenal', color: '#e9fdff', edge: '#8890b0', icon: null, glyphs: [], sub: '', desc: 'Aucun changement' };
      const F = FAM_BY_ID[s.fam], R = RARITIES[s.rar];
      return { title: boonOf(sw.cat, s.fam).name, color: F.color, edge: '#8890b0', icon: POWER_PIX[sw.cat + '.' + s.fam] || CAT_BY_ID[sw.cat].icon, glyphs: [s.fam],
        sub: `${CAT_BY_ID[sw.cat].name} · ${F.name} · ${R.name}`.toUpperCase(), subCol: R.color, badge: 'GARDER', badgeCol: '#e9fdff', hl: R.color,
        desc: boonDesc(boonOf(sw.cat, s.fam), s) };
    }
    const F = FILLERS.find((x) => x.id === c.id);
    return { title: F.name, color: F.color, edge: F.color, icon: F.id, glyphs: [], sub: '', desc: F.desc() };
  }

  function drawLevelUp() {
    ctx.fillStyle = 'rgba(6,4,26,0.86)';
    ctx.fillRect(0, 0, W, H);
    const top = cardRect(0).y;
    const title = exchangeMode ? 'ÉCHANGE' : startPicks > 0 ? 'ARSENAL DE DÉPART' : 'NIVEAU ' + (player.level - pendingLevelUps + 1);
    text(title, W / 2, top - 62, startPicks > 0 ? 24 : 28, exchangeMode ? '#ffd166' : startPicks > 0 ? '#ff9d3a' : NP.g, 'center', '800');
    text(banishMode ? 'Touchez la famille ou le module à bannir' : exchangeMode ? 'Boss vaincu : changer de famille ?' : 'Choisissez une amélioration', W / 2, top - 30, 13,
      banishMode ? '#ff5a6e' : 'rgba(200,210,255,0.7)', 'center', '500');
    const ready = levelupDelay <= 0;
    choices.forEach((c, i) => {
      const r = cardRect(i);
      const v = cardView(c);
      const banishable = banishMode && !!banKey(c);
      const edge = banishable ? '#ff5a6e' : v.edge;
      ctx.globalAlpha = ready ? (banishMode && !banishable ? 0.35 : 1) : 0.5;
      roundRect(r.x, r.y, r.w, r.h, 12);
      ctx.fillStyle = hexA(edge, 0.08);
      ctx.fill();
      ctx.save();
      ctx.shadowColor = edge; ctx.shadowBlur = 10 * scale;
      ctx.strokeStyle = edge; ctx.lineWidth = (c.kind === 'new' && c.rar > 0) || c.kind === 'duo' || c.kind === 'super' ? 3 : 2;
      ctx.stroke();
      ctx.restore();
      // Boîte de l'icône : catégorie à la couleur de la famille, pictogramme de la famille en coin
      const ib = Math.min(56, r.h - 16), ix = r.x + 10, iy = r.y + (r.h - ib) / 2;
      ctx.fillStyle = '#06041a';
      ctx.fillRect(ix, iy, ib, ib);
      ctx.strokeStyle = hexA(v.color, 0.55); ctx.lineWidth = 1.5;
      ctx.strokeRect(ix + 0.75, iy + 0.75, ib - 1.5, ib - 1.5);
      if (v.icon) {
        drawIcon(v.icon, v.color, ix + 5, iy + 5, ib - 10);
        if (v.glyphs[0]) drawGlyph(v.glyphs[0], ix + ib - 17, iy + ib - 17, 14);
      } else if (v.glyphs.length === 1) drawGlyph(v.glyphs[0], ix + ib / 2 - 14, iy + ib / 2 - 14, 28);
      else v.glyphs.forEach((f, k) => drawGlyph(f, ix + 5 + k * (ib - 31), iy + 5 + k * (ib - 31), 21));
      const tx = ix + ib + 12, tw = r.x + r.w - 12 - tx;
      text(fit(v.title, tw, 17, '800'), tx, r.y + 20, 17, v.color, 'left', '800');
      if (v.badge) text(v.badge, r.x + r.w - 12, r.y + 38, 10, v.badgeCol, 'right', '700');
      if (v.sub) text(fit(v.sub, tw - 80, 10, '700'), tx, r.y + 38, 10, v.subCol, 'left', '700');
      const y0 = r.y + (v.sub ? 56 : 44);
      const hasBroker = c.kind === 'swap' && brokerLeft > 0;
      const maxLines = Math.max(0, Math.floor((r.y + r.h - (hasBroker ? 30 : 6) - y0 + 8) / CARD_LH));
      const all = richWrap(v.desc, tw, 13);
      const shown = all.slice(0, maxLines);
      if (all.length > shown.length && shown.length) richEllipsis(shown[shown.length - 1], tw, 13);
      shown.forEach((l, k) => drawRich(l, tx, y0 + k * CARD_LH, 13, 'rgba(205,212,240,0.8)', v.hl || '#ffffff'));
      if (hasBroker) {
        const b = brokerRect(i);
        ctx.fillStyle = 'rgba(255,225,77,0.12)';
        roundRect(b.x, b.y, b.w, b.h, 8);
        ctx.fill();
        text('COURTIER', b.x + b.w / 2, b.y + b.h / 2, 11, '#ffe14d', 'center', '800');
      }
      ctx.globalAlpha = 1;
    });
    // Troisième emplacement verrouillé tant que le bonus du hangar n'est pas acheté (aucune zone cliquable)
    if (!exchangeMode && !banishMode && choices.length < 3 && !metaLvl('fourth')) {
      const r = cardRect(2);
      ctx.globalAlpha = 0.55;
      ctx.save();
      ctx.setLineDash([6, 5]);
      roundRect(r.x, r.y, r.w, r.h, 12);
      ctx.strokeStyle = 'rgba(180,107,255,0.45)'; ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      // Cadenas en pixels (grille 10×11, pixel de 2 unités) : anse puis corps plein avec trou de serrure
      const px = 2, lx = Math.round(W / 2 - 5 * px), ly = Math.round(r.y + r.h / 2 - 34);
      const LOCK = ['..XXXXXX..', '.XX....XX.', '.XX....XX.', '.XX....XX.', 'XXXXXXXXXX', 'XXXXXXXXXX', 'XXXX..XXXX', 'XXXX..XXXX', 'XXXXXXXXXX', 'XXXXXXXXXX'];
      ctx.fillStyle = '#b46bff';
      ctx.shadowColor = '#b46bff'; ctx.shadowBlur = 6 * scale;
      LOCK.forEach((row, ry) => { for (let rx = 0; rx < row.length; rx++) if (row[rx] === 'X') ctx.fillRect(lx + rx * px, ly + ry * px, px, px); });
      ctx.shadowBlur = 0;
      text('TROISIÈME CARTE', W / 2, r.y + r.h / 2 + 12, 12, '#b46bff', 'center', '800');
      text('à débloquer au hangar', W / 2, r.y + r.h / 2 + 30, 10, 'rgba(200,210,255,0.6)', 'center', '500');
      ctx.globalAlpha = 1;
    }
    // Boutons Relancer / Bannir (débloqués au hangar)
    const b = levelupButtons();
    if (metaLvl('reroll') && !exchangeMode) {
      ctx.globalAlpha = rerollsLeft > 0 ? 1 : 0.35;
      button(b.reroll, `RELANCER · ${rerollsLeft}`, 14, 'rgba(58,242,255,0.1)', NP.c);
    }
    if (metaLvl('banish') && !exchangeMode) {
      ctx.globalAlpha = banishesLeft > 0 || banishMode ? 1 : 0.35;
      if (banishMode) button(b.banish, 'ANNULER', 14, '#ff5a6e', '#05060f');
      else button(b.banish, `BANNIR · ${banishesLeft}`, 14, 'rgba(255,90,110,0.1)', '#ff5a6e');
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
    text('NÉBULEUSE', W / 2, H * 0.24, 38, '#4de8ff', 'center', '800');
    text('space shooter roguelite', W / 2, H * 0.24 + 34, 13, 'rgba(255,255,255,0.55)', 'center', '500');
    if (best > 0) text('Meilleur score : ' + best, W / 2, H * 0.24 + 58, 13, 'rgba(255,255,255,0.7)', 'center', '600');
    const b = titleButtons();
    if (pilot) { // niveau de difficulté : une pastille discrète (il se changeait au hangar)
      const d = DIFFS[save.diff], r = b.diff;
      ctx.save(); roundRect(r.x, r.y, r.w, r.h, 5); ctx.fillStyle = d.color + '14'; ctx.fill();
      ctx.strokeStyle = d.color + '55'; ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
      text(fit(d.name, r.w - 34, 12, '700'), r.x + r.w / 2 - 6, r.y + r.h / 2, 12, d.color, 'center', '700');
      ctx.save(); ctx.strokeStyle = d.color; ctx.lineWidth = 2;
      const ax = r.x + r.w - 12, ay = r.y + r.h / 2;
      ctx.beginPath(); ctx.moveTo(ax - 3, ay - 4); ctx.lineTo(ax + 1, ay); ctx.lineTo(ax - 3, ay + 4); ctx.stroke(); ctx.restore();
    }
    button(b.play, hasResume() ? 'REPRENDRE' : 'DÉCOLLAGE', 22, '#4de8ff', '#05060f');
    button(b.hangar, '', 16, 'rgba(255,209,102,0.14)', '#ffd166');
    text('HANGAR', b.hangar.x + 22, b.hangar.y + b.hangar.h / 2, 16, '#ffd166', 'left', '800');
    creditText(save.credits, b.hangar.x + b.hangar.w - 20, b.hangar.y + b.hangar.h / 2, 15, 'right');
    const hy = b.hangar.y + b.hangar.h + 26, sb = titleSettingsBtn();
    if (hy + 18 < sb.y - 8) { // aide de jeu, seulement s'il reste de la place
      text('Glissez le doigt n\'importe où pour piloter', W / 2, hy, 11, 'rgba(255,255,255,0.45)', 'center', '500');
      text('Ramassez les cristaux verts pour monter de niveau', W / 2, hy + 18, 11, 'rgba(255,255,255,0.45)', 'center', '500');
    }
    text('Exporter', b.exp.x + b.exp.w / 2, b.exp.y + b.exp.h / 2, 12, 'rgba(255,255,255,0.4)', 'center', '600');
    text('Importer', b.imp.x + b.imp.w / 2, b.imp.y + b.imp.h / 2, 12, 'rgba(255,255,255,0.4)', 'center', '600');
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    roundRect(sb.x, sb.y, sb.w, sb.h, 10);
    ctx.fill();
    text('RÉGLAGES', W / 2, sb.y + sb.h / 2, 13, 'rgba(255,255,255,0.7)', 'center', '700');
    drawVersion();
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
      const ts = sliderDrag === sl ? 24 : 18;
      ctx.fillRect(sl.x + sl.w * v - ts / 2, sl.y - ts / 2, ts, ts);
    }
    const vb = L.vib;
    text('Vibrations', vb.x + 10, vb.y + vb.h / 2, 15, '#ffffff', 'left', '700');
    const sx = vb.x + vb.w - 62, sy = vb.y + vb.h / 2 - 14;
    ctx.fillStyle = settings.vibration ? '#5ef2c2' : 'rgba(255,255,255,0.15)';
    roundRect(sx, sy, 52, 28, 14);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect((settings.vibration ? sx + 38 : sx + 14) - 10, sy + 4, 20, 20);
    const gb = L.gfx || vb; // Graphismes : deux pastilles, CLASSIQUE et HD
    if (L.gfx) {
    text('Graphismes', gb.x + 10, gb.y + gb.h / 2, 15, '#ffffff', 'left', '700');
    const gR = gb.x + gb.w - 10;
    [['classique', 'CLASSIQUE', gR - 164, 100], ['hd', 'HD', gR - 56, 56]].forEach(([id, lab, x, w]) => {
      const on = settings.graphics === id;
      ctx.fillStyle = on ? '#5ef2c2' : 'rgba(255,255,255,0.12)';
      roundRect(x, gb.y + gb.h / 2 - 14, w, 28, 14); ctx.fill();
      text(lab, x + w / 2, gb.y + gb.h / 2, 11, on ? '#05060f' : 'rgba(255,255,255,0.6)', 'center', '800');
    });
    }
    const hintY = L.gfx ? gb.y + gb.h + 30 : vb.y + 90;
    if (hintY + 20 < L.back.y) wrap('Un son d\'essai joue quand on relâche le curseur des effets.', W - 80, 12, '500')
      .forEach((l, i) => text(l, W / 2, hintY + i * 17, 12, 'rgba(255,255,255,0.4)', 'center', '500'));
    button(L.back, 'RETOUR', 17, '#4de8ff', '#05060f');
    const cy = L.back.y + L.back.h + 26;
    text('Crédits : icônes game-icons.net (Lorc, Delapouite,', W / 2, cy, 10, 'rgba(255,255,255,0.35)', 'center', '500');
    text('Caro Asercion, sbed), CC BY 3.0 · polices OFL · musique Gemini', W / 2, cy + 14, 10, 'rgba(255,255,255,0.35)', 'center', '500');
  }

  // Dessin d'un modèle dans le hangar, sur un fond lumineux à sa couleur ; l'Hydre avec autant d'ailiers que sa ligne
  // du hangar en donne. (x, y) : centre ; k : échelle comme drawLance (un pixel du sprite = 2k unités logiques) ;
  // alpha : modèle verrouillé.
  function drawHangarShip(id, x, y, k = 2, alpha = 1, sk = skinOf(id)) {
    const u = 2 * k, rad = 12 * u;
    ctx.save();
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(x, y, 2, x, y, rad);
    g.addColorStop(0, sk.color + '40'); g.addColorStop(1, sk.color + '00'); // lueur à la couleur du skin
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    paintModel(id, x, y, id === 'escadrille' ? u * 0.75 : u, wingCount(metaLvl('ailiers')), false, 1, sk);
    ctx.restore();
  }

  // Cadenas en transparence, centré en (x, y), de hauteur ~2,2 s.
  function drawPadlock(x, y, s, alpha = 0.8) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#e9fdff'; ctx.lineWidth = s * 0.28;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.55, y);
    ctx.lineTo(x - s * 0.55, y - s * 0.55);
    ctx.arc(x, y - s * 0.55, s * 0.55, Math.PI, 0);
    ctx.lineTo(x + s * 0.55, y);
    ctx.stroke();
    ctx.fillStyle = '#e9fdff';
    roundRect(x - s * 0.9, y - s * 0.1, s * 1.8, s * 1.3, 5);
    ctx.fill();
    ctx.fillStyle = '#05060f';
    ctx.fillRect(x - s * 0.12, y + s * 0.25, s * 0.24, s * 0.5);
    ctx.restore();
  }

  // Une ligne du hangar : nom, pastilles de niveau, description (selon la hauteur), bouton d'achat.
  // off : ligne d'un modèle verrouillé (grisée, sans bouton).
  function drawMetaRow(row, off) {
    const m = row.item;
    const n = metaLvl(m.id);
    const maxed = n >= m.costs.length;
    const locked = metaLocked(m) || (m.req && !metaLvl(m.req));
    const flash = hangarFlash && hangarFlash.id === m.id ? hangarFlash : null;
    if (flash) {
      ctx.fillStyle = flash.ok ? 'rgba(125,255,155,0.12)' : 'rgba(255,90,110,0.12)';
      roundRect(10, row.y + 2, W - 20, row.h - 4, 10);
      ctx.fill();
    }
    const nl = row.h >= 50 ? 2 : row.h >= 32 ? 1 : 0;
    const ny = row.y + row.h / 2 - (nl ? (18 + (nl - 1) * 15) / 2 : 0);
    ctx.globalAlpha = off ? 0.45 : 1;
    text(m.name, 22, ny, 15, m.color, 'left', '800');
    setFont(15, '800');
    const px = 22 + ctx.measureText(m.name).width + 10;
    for (let k = 0; k < m.costs.length; k++) {
      if (locked && !off && k === n) {
        ctx.strokeStyle = 'rgba(255,255,255,0.3)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px + k * 11 + 0.5, ny - 3.5, 7, 7);
        continue;
      }
      ctx.fillStyle = k < n ? m.color : 'rgba(255,255,255,0.14)';
      ctx.fillRect(px + k * 11, ny - 4, 8, 8);
    }
    if (nl) {
      const pm = hangarTab === 'ship' && MODEL_BY_ID[hangarModel], idle = pm && maxed && shipLvl(m.id, pm.id) < n; // dernier niveau inactif pour ce modèle
      const desc = !off && locked ? (m.req && !metaLvl(m.req) ? m.desc(n + 1) : metaLockText(m))
        : idle ? `Dernier niveau inactif : ${pm.name} n'a pas vaincu le boss IV` : m.desc(maxed ? n : n + 1);
      const lines = wrap(desc, W - 134, 12, '500');
      if (lines.length > nl) lines[nl - 1] = fit(lines[nl - 1] + ' ' + lines[nl], W - 134, 12, '500'); // trop long : coupé par fit (…)
      lines.slice(0, nl).forEach((l, k) => text(l, 22, ny + 18 + k * 15, 12, 'rgba(255,255,255,0.6)', 'left', '500'));
    }
    ctx.globalAlpha = 1;
    if (off) return;
    const r = row.btn;
    if (maxed) {
      text('MAX', r.x + r.w / 2, r.y + r.h / 2, 14, 'rgba(255,255,255,0.4)', 'center', '800');
    } else if (locked) {
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      roundRect(r.x, r.y, r.w, r.h, 10);
      ctx.fill();
      creditText(m.costs[n], r.x + r.w / 2, r.y + r.h / 2 - 7, 12, 'center', 'rgba(255,255,255,0.3)');
      text(m.req && !metaLvl(m.req) ? 'MODÈLE' : UNLOCK_LABEL, r.x + r.w / 2, r.y + r.h / 2 + 10, 10, 'rgba(255,90,110,0.75)', 'center', '800');
    } else {
      const cost = m.costs[n];
      const ok = save.credits >= cost;
      ctx.fillStyle = ok ? 'rgba(255,209,102,0.2)' : 'rgba(255,255,255,0.05)';
      roundRect(r.x, r.y, r.w, r.h, 10);
      ctx.fill();
      creditText(cost, r.x + r.w / 2, r.y + r.h / 2, 14, 'center', ok ? '#ffd166' : 'rgba(255,255,255,0.35)');
    }
  }

  // Petit titre d'un groupe de lignes, suivi d'un filet jusqu'au bord.
  function hangarCaption(label, y, color) {
    text(label, 22, y, 10, color, 'left', '800');
    setFont(10, '800');
    const x = 22 + ctx.measureText(label).width + 8;
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.fillRect(x, Math.round(y), W - 16 - x, 1);
  }

  // Flèche de navigation entre modèles (dir −1 : gauche, 1 : droite).
  function drawHangarArrow(r, dir) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    roundRect(r.x + 4, r.y, r.w - 8, r.h, 10);
    ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.lineJoin = 'miter';
    ctx.beginPath();
    ctx.moveTo(cx - 5 * dir, cy - 11);
    ctx.lineTo(cx + 6 * dir, cy);
    ctx.lineTo(cx - 5 * dir, cy + 11);
    ctx.stroke();
  }

  // En-tête d'une salle du hangar : ‹ retour au couloir, nom de la salle, crédits, sous-titre.
  function drawRoomHeader(L, title, color, sub) {
    ctx.save(); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
    const bx = L.close.x + 20, by = 24;
    ctx.beginPath(); ctx.moveTo(bx + 5, by - 10); ctx.lineTo(bx - 5, by); ctx.lineTo(bx + 5, by + 10); ctx.stroke(); ctx.restore();
    text(title, W / 2, 24, 16, color, 'center', '800');
    if (sub) text(sub, W / 2, 43, 10, 'rgba(255,255,255,0.45)', 'center', '800');
    creditText(save.credits, W - 14, 24, 13, 'right');
  }
  // Bouton du bas des salles : « ‹ HANGAR » (retour au couloir, sur la même porte).
  function drawRoomBack(r) {
    button(r, '', 16, 'rgba(255,209,102,0.14)', '#ffd166');
    setFont(16, '800', 'HANGAR'); const hw = ctx.measureText('HANGAR').width, hx = W / 2 - (hw + 18) / 2, hy = r.y + r.h / 2;
    ctx.save(); ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(hx + 7, hy - 7); ctx.lineTo(hx, hy); ctx.lineTo(hx + 7, hy + 7); ctx.stroke(); ctx.restore();
    text('HANGAR', hx + 18, hy, 16, '#ffd166', 'left', '800');
  }
  function drawHangar() {
    ctx.fillStyle = 'rgba(5,6,15,0.9)';
    ctx.fillRect(0, 0, W, H);
    const L = hangarLayout();
    if (hangarTab === 'tactic') drawRoomHeader(L, 'SALLE TACTIQUE', '#ffd166', 'COMMUNE À TOUS LES VAISSEAUX');
    else drawRoomHeader(L, 'ATELIER MÉCANIQUE', '#4de8ff');
    if (L.model) {
      const md = L.model, own = L.own, S = L.ship;
      // Page du modèle : nom, marque du prochain départ, dessin (cadenas s'il n'est pas acheté), position parmi les modèles.
      text(md.name.toUpperCase(), W / 2, S.y + 12, 16, own ? md.color : 'rgba(255,255,255,0.5)', 'center', '800');
      if (!own && S.h >= 80) text('VERROUILLÉ', W / 2, S.y + 28, 10, 'rgba(255,90,110,0.85)', 'center', '800');
      // Dessin centré entre le nom et les pastilles (hauteur du sprite + ~3 rangées de flammes), échelle selon la place.
      const top = S.y + (S.h >= 80 ? (own ? 28 : 38) : 22), room = S.y + S.h - 14 - top;
      const sh = md.id === 'intercepteur' ? sprite(skinOf(md.id).ship).height : 12, need = (sh + 3) * 2; // hauteur du sprite dessiné, flammes comprises
      const k = room >= need * 2 ? 2 : room >= need * 1.5 ? 1.5 : 1, cy = top + (room - need * k) / 2 + sh * k;
      drawHangarShip(md.id, W / 2, cy, k, own ? 1 : 0.3);
      if (!own) drawPadlock(W / 2, cy, Math.min(16, S.h * 0.15));
      MODELS.forEach((m, i) => {
        ctx.fillStyle = m.id === md.id ? md.color : 'rgba(255,255,255,0.2)';
        ctx.fillRect(W / 2 + (i - (MODELS.length - 1) / 2) * 14 - 3, S.y + S.h - 6, 6, 6);
      });
      drawHangarArrow(L.prev, -1);
      drawHangarArrow(L.next, 1);
      if (L.unlock) { // condition de déblocage : un exploit, avec son avancement (pastilles)
        const r = L.unlock, u = unlockInfo(md.id);
        button(r, '', 15, 'rgba(255,90,110,0.08)', 'rgba(255,90,110,0.5)');
        text('POUR LE DÉBLOQUER', r.x + 16, r.y + 16, 11, 'rgba(255,90,110,0.9)', 'left', '800');
        for (let k = 0; k < u.of; k++) {
          ctx.fillStyle = k < u.n ? md.color : 'rgba(255,255,255,0.18)';
          ctx.fillRect(r.x + r.w - 16 - (u.of - k) * 13 + 3, r.y + 12, 9, 9);
        }
        const ul = wrap(u.text, r.w - 32, 13, '600').slice(0, 2); // la condition de la Reine tient sur deux lignes
        ul.forEach((l, i) => text(l, r.x + 16, r.y + (ul.length > 1 ? 34 : 39) + i * 16, 13, 'rgba(255,255,255,0.85)', 'left', '600'));
      }
      if (L.pitch) { // modèle verrouillé : sa description en entier, à la place des lignes du hangar
        wrap(md.desc, W - 64, 14, '500').forEach((l, i) => text(l, W / 2, L.pitch + i * 19, 14, 'rgba(255,255,255,0.8)', 'center', '500'));
      } else {
        hangarCaption(`PROPRE ${MODEL_OF[md.id] || md.name}`.toUpperCase(), L.capOwn, own ? md.color : 'rgba(255,255,255,0.4)');
        hangarCaption(`ÉQUIPEMENT ${MODEL_DE[md.id] || md.name}`.toUpperCase(), L.capCommon, 'rgba(255,255,255,0.45)');
      }
    }
    for (const row of L.rows) drawMetaRow(row, L.model && !L.own);
    drawRoomBack(L.back);
  }

  function drawCheck(x, y, s, color) {
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineCap = 'square';
    ctx.beginPath(); ctx.moveTo(x - s, y); ctx.lineTo(x - s * 0.3, y + s * 0.7); ctx.lineTo(x + s, y - s * 0.7); ctx.stroke();
    ctx.restore();
  }
  function drawAtelier() {
    const md = MODEL_BY_ID[atelierModel], list = atelierList(md.id), K = atelierLayout(), now = performance.now() / 1000;
    if (!list.some((x) => x.id === atelierSkin)) atelierSkin = skinOf(md.id).id; // le skin regardé a disparu (fin d'événement)
    const sk = SKIN_BY_ID[atelierSkin], st = skinState(sk), owned = st === 'eq' || st === 'own';
    ctx.fillStyle = 'rgba(5,6,15,0.92)'; ctx.fillRect(0, 0, W, H);
    // En-tête : retour, titre, modèle, crédits
    ctx.save(); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
    const bx = K.close.x + 20, by = K.close.y + K.close.h / 2;
    ctx.beginPath(); ctx.moveTo(bx + 5, by - 10); ctx.lineTo(bx - 5, by); ctx.lineTo(bx + 5, by + 10); ctx.stroke(); ctx.restore();
    text('ATELIER PEINTURE', W / 2, 24, 16, '#ffffff', 'center', '800');
    creditText(save.credits, W - 14, 24, 13, 'right');
    // Sélecteur de modèle : vignette (le modèle et son skin équipé) et nom ; le choisi encadré à sa couleur,
    // les autres atténués, ceux pas encore débloqués grisés sous cadenas
    for (const t of K.tabs) {
      const m = MODEL_BY_ID[t.id], own = modelOwned(m.id), sel = m.id === md.id;
      ctx.save(); roundRect(t.x, t.y, t.w, t.h, 8);
      ctx.fillStyle = sel ? m.color + '26' : 'rgba(255,255,255,0.03)'; ctx.fill();
      ctx.lineWidth = sel ? 2 : 1; ctx.strokeStyle = sel ? m.color : own ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.1)';
      if (sel) { ctx.shadowColor = m.color; ctx.shadowBlur = 8 * scale; }
      ctx.stroke(); ctx.restore();
      const iu = t.h >= 54 ? 1.6 : 1.3, iq = m.id === 'escadrille' ? iu * 0.8 : m.id === 'froleur' ? iu * 0.85 : iu, iy = t.y + (t.h - 14) / 2;
      ctx.save(); ctx.globalAlpha = sel ? 1 : own ? 0.45 : 1;
      paintModel(m.id, t.x + t.w / 2, iy, iq, 2, !own, m.id === 'escadrille' ? 0.6 : 1, skinOf(m.id));
      ctx.restore();
      if (!own) drawPadlock(t.x + t.w / 2, iy, 8);
      text(fit(m.name, t.w - 10, 11, '800'), t.x + t.w / 2, t.y + t.h - 9, 11, sel ? m.color : own ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.28)', 'center', '800');
    }
    // Scène : étoiles qui défilent, lueur à la couleur du skin, le vaisseau en vol
    const r = K.stage;
    ctx.fillStyle = 'rgba(255,255,255,0.03)'; ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.fillStyle = md.color + '33'; ctx.fillRect(0, r.y, W, 1); ctx.fillRect(0, r.y + r.h - 1, W, 1);
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    for (let i = 0; i < 26; i++) {
      const sx = r.x + ((i * 97.3) % r.w), sp = 30 + (i * 37) % 60, sy = r.y + ((i * 53.7 + now * sp) % r.h);
      ctx.fillStyle = `rgba(200,220,255,${0.15 + (i % 3) * 0.12})`;
      ctx.fillRect(Math.round(sx), Math.round(sy), 1 + (i % 3 === 0), 2 + (i % 3 === 0) * 2);
    }
    const u = Math.min(6, r.h / 34), cx = r.x + r.w / 2, cy = r.y + r.h / 2, rad = Math.min(r.h * 0.55, 18 * u);
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
    g.addColorStop(0, sk.color + '40'); g.addColorStop(1, sk.color + '00');
    ctx.fillStyle = g; ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    ctx.globalAlpha = owned ? 1 : 0.85;
    const q = md.id === 'escadrille' ? u * 0.75 : md.id === 'froleur' ? u * 0.85 : u;
    paintModel(md.id, cx + Math.sin(now * 1.3) * 3, cy + Math.sin(now * 2) * 2 - u * 1.5, q, 2, false, md.id === 'escadrille' ? 0.7 : 1, sk);
    ctx.restore();
    if (list.length > 1) { drawHangarArrow(K.prev, -1); drawHangarArrow(K.next, 1); }
    // Pastilles de position : pleine = possédé (couleur du modèle si équipé), contour doré = en vente
    list.forEach((x, i) => {
      const s2 = skinState(x), px = W / 2 + (i - (list.length - 1) / 2) * 14, py = K.dots;
      if (x === sk) { ctx.fillStyle = '#ffffff'; ctx.fillRect(px - 4, py - 4, 8, 8); }
      else if (s2 === 'eq' || s2 === 'own') { ctx.fillStyle = s2 === 'eq' ? md.color : md.color + '88'; ctx.fillRect(px - 3, py - 3, 6, 6); }
      else { ctx.strokeStyle = s2 === 'buy' ? 'rgba(255,209,102,0.7)' : 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1; ctx.strokeRect(px - 2.5, py - 2.5, 5, 5); }
    });
    // Fiche : nom, étiquettes, description
    text(sk.name, W / 2, K.info, 19, md.color, 'center', '700');
    const tags = [];
    if (st === 'eq') tags.push(['ÉQUIPÉ', md.color]); else if (st === 'own') tags.push(['POSSÉDÉ', 'rgba(255,255,255,0.6)']);
    if (sk.get === 'base') tags.push(['DE SÉRIE', 'rgba(255,255,255,0.6)']);
    if (sk.get === 'event') tags.push([`OFFERT JUSQU'AU ${eventEnd(sk)}`, '#ff8a8a']);
    let yy = K.info + 20;
    if (tags.length) {
      setFont(10, '800');
      const tw = tags.reduce((a, [t]) => a + ctx.measureText(t).width, 0) + 16 * (tags.length - 1);
      let tx = W / 2 - tw / 2;
      tags.forEach(([t, c], i) => {
        if (i) { ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fillRect(tx + 6, yy - 1, 3, 3); tx += 16; }
        setFont(10, '800'); const ww = ctx.measureText(t).width;
        text(t, tx, yy, 10, c, 'left', '800'); tx += ww;
      });
      yy += 18;
    }
    const maxL = Math.max(2, Math.floor((K.act.y - 16 - yy) / 15)), lines = wrap(sk.desc, W - 48, 13, '500');
    if (lines.length > maxL) lines[maxL - 1] = fit(lines.slice(maxL - 1).join(' '), W - 48, 13, '500');
    lines.slice(0, maxL).forEach((l, i) => text(l, W / 2, yy + 2 + i * 15, 13, 'rgba(255,255,255,0.72)', 'center', '500'));
    // Action : ÉQUIPÉ (rien à faire), ÉQUIPER, ACHETER → CONFIRMER, IL MANQUE
    const a = K.act, ay = a.y + a.h / 2;
    if (st === 'eq') {
      button(a, '', 16, 'rgba(255,255,255,0.03)', 'rgba(255,255,255,0.25)');
      text('ÉQUIPÉ', a.x + a.w / 2 + 10, ay, 14, md.color, 'center', '800');
      drawCheck(a.x + a.w / 2 - 44, ay, 5, md.color);
    } else if (st === 'own') button(a, 'ÉQUIPER', 16, md.color, '#05060f');
    else if (st === 'buy') {
      const t = buyArmed === sk.id ? Math.min(1, (performance.now() - buyArmedAt) / BUY_DELAY) : -1;
      if (t < 0) {
        button(a, '', 16, 'rgba(255,209,102,0.16)', '#ffd166');
        text('ACHETER', a.x + 20, ay, 14, '#ffd166', 'left', '800');
        creditText(sk.cost, a.x + a.w - 18, ay, 15, 'right');
      } else if (t < 1) {
        button(a, '', 16, 'rgba(255,209,102,0.10)', 'rgba(255,209,102,0.55)');
        ctx.save(); roundRect(a.x, a.y, a.w, a.h, 12); ctx.clip();
        ctx.fillStyle = 'rgba(255,209,102,0.3)'; ctx.fillRect(a.x, a.y, a.w * t, a.h); ctx.restore();
        text('CONFIRMER ?', a.x + 20, ay, 14, 'rgba(255,230,160,0.8)', 'left', '800');
        creditText(sk.cost, a.x + a.w - 18, ay, 15, 'right', 'rgba(255,230,160,0.8)');
      } else {
        button(a, '', 16, '#ffd166', '#05060f');
        text('CONFIRMER', a.x + 20, ay, 14, '#05060f', 'left', '800');
        creditText(sk.cost, a.x + a.w - 18, ay, 15, 'right', '#05060f');
      }
    } else if (st === 'poor') {
      button(a, '', 16, 'rgba(255,255,255,0.04)', 'rgba(255,255,255,0.18)');
      text('IL MANQUE', a.x + 20, ay, 13, 'rgba(255,255,255,0.5)', 'left', '800');
      creditText(sk.cost - save.credits, a.x + a.w - 18, ay, 15, 'right', 'rgba(255,209,102,0.55)');
    }
    drawRoomBack(K.back);
  }

  // Journal de bord : voir statsLayout.
  function statsCaption(label, y, legend = []) {
    const M = 18;
    text(label, M, y, 10, 'rgba(255,255,255,0.55)', 'left', '800');
    setFont(10, '800');
    const x = M + ctx.measureText(label).width + 8;
    let xr = W - M;
    for (let i = legend.length - 1; i >= 0; i--) {
      const [t, c] = legend[i];
      text(t, xr, y, 10, c, 'right', '800');
      setFont(10, '800'); xr -= ctx.measureText(t).width + 10;
    }
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.fillRect(x, Math.round(y), xr + (legend.length ? 2 : 0) - x, 1);
  }
  // Morceaux de tailles différentes sur une ligne, centrés en x : [texte, grand ?].
  function statsValue(parts, cx, y, big, small, color) {
    const w = parts.reduce((a, [s, b]) => { setFont(b ? big : small, '800', s); return a + ctx.measureText(s).width; }, 0);
    let x = cx - w / 2;
    for (const [s, b] of parts) {
      text(s, x, y + (b ? 0 : 1), b ? big : small, b ? color : 'rgba(255,255,255,0.6)', 'left', '800');
      setFont(b ? big : small, '800', s); x += ctx.measureText(s).width;
    }
  }
  function drawStats() {
    const d = statsData, L = statsLayout(d), M = 18, now = performance.now() / 1000;
    ctx.fillStyle = 'rgba(5,6,15,0.92)'; ctx.fillRect(0, 0, W, H);
    // En-tête : retour, titre, pilote
    ctx.save(); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
    const bx = L.close.x + 20, by = L.title;
    ctx.beginPath(); ctx.moveTo(bx + 5, by - 10); ctx.lineTo(bx - 5, by); ctx.lineTo(bx + 5, by + 10); ctx.stroke(); ctx.restore();
    text('JOURNAL DE BORD', W / 2, L.title, 16, '#ffffff', 'center', '800');
    text(d.pilot.toUpperCase(), W / 2, L.pilot, 11, d.color, 'center', '800');
    // Bandeau : trois chiffres
    const tw = (W - 2 * M - 12) / 3, T = L.tiles;
    [['PARTIES', [[String(d.runs), 1]], '#4de8ff'], ['TEMPS DE VOL', flightTime(d.time), '#ffd166'],
      ['PLUS LOIN', [['VAGUE ', 0], [String(d.far), 1]], '#ff6bd5']].forEach(([label, parts, c], i) => {
      const x = M + i * (tw + 6);
      ctx.save(); roundRect(x, T.y, tw, T.h, 8);
      ctx.fillStyle = c + '14'; ctx.fill(); ctx.strokeStyle = c + '55'; ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
      text(label, x + tw / 2, T.y + 11, 10, c, 'center', '800');
      statsValue(parts, x + tw / 2, T.y + T.h * 0.66, 18, 12, '#ffffff');
    });
    const recent = statsRecent(d);
    if (L.note) text(recent ? `Temps de vol et détails : sur les ${recent} dernières parties` : 'Détails à partir de la prochaine partie', W / 2, L.note, 11, 'rgba(255,255,255,0.45)', 'center', '500');
    // Vaisseau préféré : le plus joué, avec son skin ; une barre par modèle possédé
    statsCaption('VAISSEAU PRÉFÉRÉ', L.capShip);
    if (!MODELS.some((m) => d.models[m.id] != null)) d.models[save.model || 'intercepteur'] = 0;
    const owned = MODELS.filter((m) => d.models[m.id] != null).sort((a, b) => d.models[b.id] - d.models[a.id]);
    const fav = owned[0], skinFor = (id) => SKIN_BY_ID[(d.skins || {})[id]] || skinOf(id), fsk = skinFor(fav.id);
    const S = L.ship, scx = M + 38, scy = S.y + S.h / 2, u = S.h / 25;
    const rad = S.h * 0.55, g = ctx.createRadialGradient(scx, scy, 2, scx, scy, rad);
    g.addColorStop(0, fsk.color + '38'); g.addColorStop(1, fsk.color + '00');
    ctx.fillStyle = g; ctx.fillRect(scx - rad, scy - rad, rad * 2, rad * 2);
    const q = fav.id === 'escadrille' ? u * 0.72 : fav.id === 'froleur' ? u * 0.85 : u;
    paintModel(fav.id, scx + Math.sin(now * 1.3) * 2, scy + Math.sin(now * 2) * 2 - (fav.id === 'escadrille' ? q * 3 : q), q, 2, false, fav.id === 'escadrille' ? 0.6 : 1, fsk);
    const rx = M + 88, rw = W - M - rx, n = d.models[fav.id];
    text(fav.name.toUpperCase(), rx, S.y + 8, 16, fav.color, 'left', '800');
    text(recent ? `${n} partie${n > 1 ? 's' : ''} · ${Math.round(100 * n / recent)} %` : 'Aucune partie pour l\'instant', rx, S.y + 25, 13, 'rgba(255,255,255,0.75)', 'left', '600');
    const by0 = S.y + 37, bh = Math.min(13, (S.h - 37) / Math.max(1, owned.length));
    if (owned.length > 1) owned.forEach((m, i) => {
      const y = by0 + i * bh + bh / 2, share = recent ? d.models[m.id] / recent : 0, c = skinFor(m.id).color;
      text(fit(m.name, 86, 11, '600'), rx, y, 11, m === fav ? '#ffffff' : 'rgba(255,255,255,0.6)', 'left', '600');
      const x0 = rx + 90, x1 = W - M - 34;
      ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(x0, Math.round(y - 2), x1 - x0, 4);
      ctx.fillStyle = c; ctx.fillRect(x0, Math.round(y - 2), Math.max(2, (x1 - x0) * share), 4);
      text(Math.round(100 * share) + ' %', W - M, y, 11, 'rgba(255,255,255,0.6)', 'right', '600');
    });
    // Boss : victoires et défaites, dans l'ordre de rencontre ; jamais affronté : « ??? »
    statsCaption('BOSS', L.capBoss, [['VICTOIRES', '#7dff9b'], ['DÉFAITES', '#ff5a6e']]);
    statsBossRows(d).forEach((row, i) => {
      const { b, rec } = row, y = L.boss.y + i * L.boss.rh + L.boss.rh / 2;
      const x0 = M + 76, x1 = W - M - 78, nx = W - M - 46;
      if (row.more) { text(`+ ${row.more} à découvrir`, M, y, 12, 'rgba(255,255,255,0.35)', 'left', '600'); return; }
      if (!rec) {
        text('???', M, y, 13, 'rgba(255,255,255,0.25)', 'left', '700');
        ctx.strokeStyle = 'rgba(255,255,255,0.1)'; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, Math.round(y - 3) + 0.5, x1 - x0 - 1, 5);
        text('—', nx, y, 13, 'rgba(255,255,255,0.2)', 'right', '700');
        text('—', W - M - 4, y, 13, 'rgba(255,255,255,0.2)', 'right', '700');
        return;
      }
      const [v, l] = rec, f = v / Math.max(1, v + l);
      text(b.name, M, y, 13, b.color, 'left', '700');
      ctx.fillStyle = '#7dff9b'; ctx.fillRect(x0, Math.round(y - 3), Math.round((x1 - x0) * f), 6);
      ctx.fillStyle = '#ff5a6e'; ctx.fillRect(x0 + Math.round((x1 - x0) * f), Math.round(y - 3), x1 - x0 - Math.round((x1 - x0) * f), 6);
      text(String(v), nx, y, 14, v ? '#7dff9b' : 'rgba(125,255,155,0.35)', 'right', '700');
      text(String(l), W - M - 4, y, 14, l ? '#ff5a6e' : 'rgba(255,90,110,0.35)', 'right', '700');
    });
    // Armes préférées : par catégorie, l'arme la plus choisie et son taux quand elle est proposée ; barre : répartition des familles
    statsCaption('ARMES PRÉFÉRÉES', L.capArms);
    CATS.forEach((c, i) => {
      const rec = d.weapons[c.id] || {}, y = L.arms.y + i * L.arms.rh, rh = L.arms.rh;
      const fams = FAMS.filter((f) => rec[f.id] && rec[f.id][0] > 0), total = fams.reduce((a, f) => a + rec[f.id][0], 0);
      const best = fams.slice().sort((a, b) => rec[b.id][0] - rec[a.id][0])[0];
      const y1 = y + rh * 0.34, y2 = y + rh * 0.76, tx = M + 32, bx0 = M + 100, bx1 = W - M;
      if (!best) {
        drawIcon(c.icon, '#4a4f78', M, y + rh / 2 - 12, 24, false);
        text('—', tx, y1, 14, 'rgba(255,255,255,0.3)', 'left', '700');
        text('jamais choisie', W - M, y1, 12, 'rgba(255,255,255,0.3)', 'right', '500');
        text(c.name.toUpperCase(), tx, y2, 10, 'rgba(255,255,255,0.3)', 'left', '800');
        ctx.strokeStyle = 'rgba(255,255,255,0.1)'; ctx.lineWidth = 1; ctx.strokeRect(bx0 + 0.5, Math.round(y2 - 2) + 0.5, bx1 - bx0 - 1, 4);
        return;
      }
      const F = best, [pk, of] = rec[F.id];
      const k = of >= 10 ? Math.round(10 * pk / of) : pk, on = of >= 10 ? 10 : of;
      drawIcon(POWER_PIX[c.id + '.' + F.id] || c.icon, F.color, M, y + rh / 2 - 12, 24, true);
      const rate = `choisie ${k} fois sur ${on}`;
      setFont(12, '500'); const rwid = ctx.measureText(rate).width;
      text(rate, W - M, y1, 12, 'rgba(255,255,255,0.7)', 'right', '500');
      text(fit(boonOf(c.id, F.id).name, W - M - rwid - 8 - tx, 14, '700'), tx, y1, 14, F.color, 'left', '700');
      text(c.name.toUpperCase(), tx, y2, 10, 'rgba(255,255,255,0.5)', 'left', '800');
      let x = bx0;
      for (const f of FAMS) {
        if (!rec[f.id] || !rec[f.id][0]) continue;
        const w = (bx1 - bx0) * rec[f.id][0] / total;
        ctx.fillStyle = f === F ? f.color : f.color + '50';
        ctx.fillRect(Math.round(x), Math.round(y2 - (f === F ? 3 : 2)), Math.max(1, Math.round(x + w) - Math.round(x) - 1), f === F ? 6 : 4);
        x += w;
      }
    });
    drawRoomBack(L.back); // retour au couloir du hangar
  }

  // Hub du hangar : voir hubLayout. Tout est dessiné en blocs nets, à la façon des sprites du jeu.
  // Grille de caractères → blocs de u unités ; pal : couleur de chaque caractère ('.' : vide).
  function drawGrid(rows, pal, x, y, u) {
    for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) {
      const c = pal[rows[j][i]];
      if (!c) continue;
      ctx.fillStyle = c;
      ctx.fillRect(Math.round(x + i * u), Math.round(y + j * u), Math.ceil(u), Math.ceil(u));
    }
  }
  // Traîneau du père Noël (easter egg de décembre), de profil vers la droite : le traîneau, puis trois rennes ;
  // le premier a le nez rouge qui clignote. (x, y) : coin haut gauche du traîneau ; t : temps (galop).
  const SLEIGH = ['......w.........', '.....rrr........', '..gg.rrrr.......', '.gggg.sss.......', '.gggg.www.......',
    '.gggrrwwwr.....Y', 'RRRRRRRRRRRRR..Y', 'RYYYYYYYYYYYRRY.', '.RRRRRRRRRRRRR..', '..Y.......Y.....', 'YYYYYYYYYYYYYYY.'];
  const DEER = [['.......a.a..', '........a...', '........bbb.', '........bbbN', '.......bb...', 'bbbbhbbbb...', '.bbbbbbbb...', '.b.b...b.b..', 'b...b.b...b.'],
    ['.......a.a..', '........a...', '........bbb.', '........bbbN', '.......bb...', 'bbbbhbbbb...', '.bbbbbbbb...', '..bb...bb...', '..b.b..b.b..']];
  function drawSleigh(x, y, u, t) {
    const pal = { w: '#ffffff', r: '#ff3b4e', g: '#3fcf6a', s: '#ffc9a0', R: '#d0213f', Y: '#ffd166' };
    ctx.save();
    ctx.shadowColor = '#ff6b7a'; ctx.shadowBlur = 6 * scale;
    drawGrid(SLEIGH, pal, x, y, u);
    const dx0 = x + 16 * u + 6;
    for (let k = 0; k < 3; k++) {
      const front = k === 2, dy = Math.sin(t * 9 + k * 1.3) * u;
      const nose = front ? (Math.sin(t * 6) > 0 ? '#ff2040' : '#7a1020') : '#3a2010';
      ctx.shadowColor = front && Math.sin(t * 6) > 0 ? '#ff2040' : '#c08050';
      drawGrid(DEER[Math.floor(t * 8 + k) % 2], { a: '#f0dfb8', b: '#b5763f', h: '#ffd166', N: nose }, dx0 + k * (12 * u + 4), y + 2 * u + dy, u);
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,209,102,0.7)'; ctx.lineWidth = 1; // rênes
    ctx.beginPath(); ctx.moveTo(x + 9 * u, y + 5 * u); ctx.lineTo(dx0 + 2 * (12 * u + 4) + 4 * u, y + 7 * u + Math.sin(t * 9 + 2.6) * u); ctx.stroke();
  }
  // Guirlande lumineuse le long d'un bord (x0 → x1, en y), qui pend en festons et clignote.
  function drawGarland(x0, x1, y, now, seed = 0) {
    const n = 3, sag = 5, wy = (x) => y + sag * Math.abs(Math.sin(Math.PI * n * (x - x0) / (x1 - x0)));
    ctx.strokeStyle = 'rgba(40,90,50,0.9)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = x0; x <= x1; x += 3) ctx[x === x0 ? 'moveTo' : 'lineTo'](x, wy(x));
    ctx.stroke();
    const cols = ['#ff3b4e', '#ffd166', '#3fcf6a', '#4de8ff'];
    let k = 0;
    ctx.save();
    for (let x = x0 + 6; x < x1 - 3; x += 11, k++) {
      const on = (Math.floor(now * 2) + k + seed) % 3 !== 0, c = cols[(k + seed) % 4];
      ctx.fillStyle = on ? c : c + '44'; ctx.shadowColor = c; ctx.shadowBlur = on ? 7 * scale : 0;
      ctx.fillRect(Math.round(x - 1.5), Math.round(wy(x) + 1), 3, 3);
    }
    ctx.restore();
  }
  // Pastille « À LA UNE » (porte de l'atelier peinture), centrée en (x, y).
  function drawUneBadge(x, y, now) {
    setFont(10, '800'); const w = ctx.measureText('À LA UNE').width + 14;
    ctx.save();
    roundRect(x - w / 2, y - 8, w, 16, 5);
    ctx.fillStyle = '#ffd166'; ctx.shadowColor = '#ffd166'; ctx.shadowBlur = (6 + 4 * Math.sin(now * 4)) * scale; ctx.fill();
    ctx.restore();
    text('À LA UNE', x, y + 0.5, 10, '#05060f', 'center', '800');
  }
  // Aperçu derrière une porte : le décor fixe de chaque salle (mur du fond, meubles, outils, projections) est dessiné une
  // fois par taille de porte dans un petit calque (doorBack, en cache) ; par-dessus, à chaque image, le sujet de la salle
  // (vaisseau, table, registre…) et des animations sobres (bras de soudure, holo, radar, brume, lampe).
  const doorBackCache = new Map();
  const DOOR_GLYPH = { // pictogrammes des salles, 7 × 7, sur le montant droit
    meca: ['....x.x', '....x.x', '...xxx.', '..xx...', '.xx....', 'xx.....', 'x......'],
    tactic: ['..xxx..', '.x...x.', 'x..x..x', 'x.xxx.x', 'x..x..x', '.x...x.', '..xxx..'],
    paint: ['...x...', '..xxx..', '.xxxxx.', 'xxxxxxx', 'xx.xxxx', '.x.xxx.', '..xxx..'],
    journal: ['xx...xx', 'x.x.x.x', 'x..x..x', 'x..x..x', 'x..x..x', 'xx.x.xx', '..xxx..'],
  };
  // Cadres du journal de bord (médaille, photo du vaisseau préféré) et guéridon de la lampe : partagés entre le décor fixe
  // et ce qui est peint par-dessus.
  const jrnGeo = (w, h) => ({ medal: { x: w * 0.53, y: h * 0.05, w: w * 0.13, h: h * 0.19 }, photo: { x: w * 0.69, y: h * 0.05, w: w * 0.19, h: h * 0.19 },
    side: { x: w * 0.82, y: h * 0.7, w: Math.max(10, w * 0.08) } });
  function doorBack(d, w, h) {
    const key = d.id + '|' + w + '|' + h + '|' + scale;
    let cv = doorBackCache.get(key);
    if (cv) return cv;
    if (doorBackCache.size > 16) doorBackCache.clear();
    cv = mkCanvas(Math.ceil(w * scale), Math.ceil(h * scale));
    const g = cv.getContext('2d'); g.setTransform(scale, 0, 0, scale, 0, 0);
    const R = (x, y, ww, hh, col) => { g.fillStyle = col; g.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(ww)), Math.max(1, Math.round(hh))); };
    const base = h - 6, c = d.color, cx = w / 2;
    const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#0b0a1e'); bg.addColorStop(1, c + '30');
    R(0, 0, w, h, '#0b0a1e'); g.fillStyle = bg; g.fillRect(0, 0, w, h);
    R(0, base, w, h - base, c + '22'); R(0, base, w, 1, c + '55');
    if (d.id === 'meca') {
      for (let x = w * 0.2; x < w * 0.9; x += w * 0.2) R(x, 0, 1, base, c + '12'); // joints des tôles du fond
      // panneau d'outils au mur (clé, marteau, tournevis en silhouettes), au-dessus d'un établi avec son étau
      const bx = w * 0.12, by = h * 0.07, bw = w * 0.26, bh = h * 0.24, T = '#8fb4c8';
      R(bx, by, bw, bh, '#132634'); R(bx, by, bw, 1, c + '55'); R(bx, by + bh - 1, bw, 1, c + '33');
      for (let y = by + 3; y < by + bh - 2; y += 4) for (let x = bx + 3; x < bx + bw - 2; x += 4) R(x, y, 1, 1, '#0a1520');
      const tx = (f) => bx + bw * f, ty = (f) => by + bh * f;
      R(tx(0.18), ty(0.34), 2, bh * 0.52, T); R(tx(0.18) - 2, ty(0.16), 6, 4, T); R(tx(0.18), ty(0.16), 2, 2, '#132634');
      R(tx(0.47), ty(0.36), 2, bh * 0.5, '#a87c4a'); R(tx(0.47) - 4, ty(0.18), 10, 4, T);
      R(tx(0.77), ty(0.18), 1, bh * 0.36, T); R(tx(0.77) - 1, ty(0.54), 3, bh * 0.3, '#ff5a6e');
      const ey = h * 0.4;
      R(w * 0.11, ey, w * 0.25, 3, '#4a5a6c'); R(w * 0.11, ey + 3, w * 0.25, 1, '#1c2530');
      R(w * 0.13, ey + 4, 2, base - ey - 4, '#2e3a48'); R(w * 0.33, ey + 4, 2, base - ey - 4, '#2e3a48');
      R(w * 0.25, ey - 5, 7, 5, '#7f92a8'); R(w * 0.25 + 2, ey - 7, 3, 2, '#7f92a8');
      // câbles qui pendent du plafond
      g.strokeStyle = '#2a3c4c'; g.lineWidth = 1.5;
      for (const [fx, sag] of [[0.58, 0.14], [0.66, 0.24], [0.74, 0.1]]) { g.beginPath(); g.moveTo(w * fx - 7, 0); g.quadraticCurveTo(w * fx, h * sag * 2, w * fx + 7, 0); g.stroke(); }
      // bidon d'huile, bande de danger
      const kw = Math.max(9, w * 0.07), kh = Math.max(14, h * 0.15), kx = w * 0.12;
      R(kx, base - kh, kw, kh, '#34506a'); R(kx, base - kh, kw, 2, '#5c7a96'); R(kx + kw - 2, base - kh, 1, kh, 'rgba(0,0,0,0.3)');
      for (let i = 0; i < kw; i += 4) R(kx + i, base - kh * 0.55, Math.min(2, kw - i), 3, '#ffd166');
      // pont élévateur à ciseaux (le vaisseau et les feux sont peints par-dessus)
      const pw = w * 0.62, lh = h * 0.2, py = base - lh, ym = py + lh / 2 + 2;
      const cone = g.createLinearGradient(0, 0, 0, py); cone.addColorStop(0, 'rgba(77,232,255,0.16)'); cone.addColorStop(1, 'rgba(77,232,255,0)');
      g.fillStyle = cone; g.beginPath(); g.moveTo(cx - 10, 0); g.lineTo(cx + 10, 0); g.lineTo(cx + pw / 2, py); g.lineTo(cx - pw / 2, py); g.fill();
      g.strokeStyle = 'rgba(160,190,220,0.55)'; g.lineWidth = 2; g.beginPath();
      g.moveTo(cx - pw * 0.35, py + 5); g.lineTo(cx + pw * 0.35, ym); g.lineTo(cx - pw * 0.35, base);
      g.moveTo(cx + pw * 0.35, py + 5); g.lineTo(cx - pw * 0.35, ym); g.lineTo(cx + pw * 0.35, base); g.stroke();
      for (let i = 0; i < pw; i += 8) R(cx - pw / 2 + i, py, Math.min(8, pw - i), 5, (i / 8) % 2 ? '#1a1a26' : '#ffd166');
    } else if (d.id === 'tactic') {
      // deux écrans au mur du fond (radar à gauche, courbes à droite, animés par-dessus)
      for (const sx of [0.12, 0.64]) {
        const x = w * sx, y = h * 0.07, sw = w * 0.24, sh = h * 0.22;
        R(x - 2, y - 2, sw + 4, sh + 4, '#2b2142'); R(x, y, sw, sh, '#0a1626'); R(x - 2, y - 2, sw + 4, 1, c + '55'); R(x + sw / 2 - 1, y + sh + 2, 2, 3, '#2b2142');
        for (let k = 1; k < 4; k++) R(x + 1, y + sh * k / 4, sw - 2, 1, c + '10');
      }
      // deux chaises derrière la table (la table les cache à moitié)
      const tw = w * 0.78, ty = h * 0.56;
      for (const k of [-1, 1]) { const x = cx + k * tw * 0.3; R(x - 6, ty - 12, 12, 14, '#2b2142'); R(x - 6, ty - 12, 12, 2, c + '44'); R(x - 4, ty - 8, 8, 1, '#3a2d58'); R(x - 4, ty - 5, 8, 1, '#3a2d58'); }
    } else if (d.id === 'paint') {
      // cabine de peinture : bouche d'aspiration au plafond, mur filtrant derrière le vaisseau
      R(w * 0.1, 0, w * 0.8, h * 0.05, '#24183a'); for (let x = w * 0.12; x < w * 0.88; x += 4) R(x, 1, 2, h * 0.05 - 2, c + '22');
      const fx0 = w * 0.3, fw = w * 0.4, fy0 = h * 0.1, fh = h * 0.66;
      R(fx0, fy0, fw, fh, '#160f2a'); g.strokeStyle = c + '33'; g.lineWidth = 1; g.strokeRect(Math.round(fx0) + 0.5, Math.round(fy0) + 0.5, Math.round(fw) - 1, Math.round(fh) - 1);
      for (let x = fx0 + 6; x < fx0 + fw - 2; x += 6) R(x, fy0 + 2, 1, fh - 4, c + '14');
      // projections de peinture sur les murs (toujours les mêmes), hors du mur filtrant et du coin de la pastille
      let sd = 11; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
      const P = ['#ff6bd5', '#4de8ff', '#ffd166', '#7dff9b'];
      for (let i = 0; i < 18; i++) {
        let x = w * (0.1 + rnd() * 0.8), y = h * (0.08 + rnd() * 0.72);
        if (x > fx0 - 4 && x < fx0 + fw + 4) x = rnd() < 0.5 ? w * (0.1 + rnd() * 0.17) : w * (0.73 + rnd() * 0.16);
        if (x > w * 0.62 && y < h * 0.3) y += h * 0.32;
        const col = P[i % 4] + '77', sz = 1 + Math.floor(rnd() * 3);
        R(x, y, sz + 1, sz, col); if (rnd() < 0.6) R(x + sz + 2, y + 1, 1, 1, col); if (rnd() < 0.5) R(x + Math.floor(sz / 2), y + sz, 1, 2 + rnd() * 5, col);
      }
      // étagère de pots de couleur (à gauche)
      const sy = h * 0.52; R(w * 0.1, sy, w * 0.19, 2, '#4a3a5c'); R(w * 0.1, sy + 2, w * 0.19, 1, '#160f2a');
      P.forEach((pc, i) => { const x = w * 0.11 + i * Math.max(6, w * 0.045); R(x, sy - 6, 5, 6, '#6a6f8a'); R(x, sy - 6, 5, 2, pc); R(x + 4, sy - 5, 1, 4, 'rgba(0,0,0,0.3)'); });
    } else if (d.id === 'journal') {
      // boiseries, étagère de vieux journaux de bord et de classeurs, cadres (médaille ; la photo est peinte par-dessus)
      R(0, h * 0.56, w, base - h * 0.56, '#13241a'); for (let x = w * 0.1; x < w; x += w * 0.16) R(x, h * 0.56, 1, base - h * 0.56, '#0b160f'); R(0, h * 0.56, w, 1, c + '33');
      const shY = h * 0.25, x0 = w * 0.11, x1 = w * 0.47, cols = ['#2f6b46', '#6b4a2f', '#3b4f7a', '#7a3b3b', '#2f6b46', '#6b5a2f', '#4a3b6b', '#2f5a6b'];
      R(x0, shY, x1 - x0, 2, '#4a3524'); R(x0, shY + 2, x1 - x0, 1, '#21160e');
      for (let x = x0 + 1, k = 0; x < x1 - 4; k++) {
        const bw = 3 + (k % 3), bh = Math.min(h * 0.17, 16) - (k % 2) * 2 - ((k * 5) % 3);
        if (k === 5) { R(x, shY - bh * 0.7, bh * 0.7, 3, cols[k % 8]); x += bh * 0.7 + 1; continue; } // un registre couché
        R(x, shY - bh, bw, bh, cols[k % 8]); R(x, shY - bh + 2, bw, 1, '#d9c98a88'); R(x, shY - 4, bw, 1, '#d9c98a55'); x += bw + 1;
      }
      const G = jrnGeo(w, h), M = G.medal, F = G.photo;
      for (const fr of [M, F]) { R(fr.x - 2, fr.y - 2, fr.w + 4, fr.h + 4, '#6b4628'); R(fr.x - 2, fr.y - 2, fr.w + 4, 1, '#9a6a3c'); R(fr.x, fr.y, fr.w, fr.h, '#0d1a14'); }
      const mx = M.x + M.w / 2; R(mx - 3, M.y + 1, 2, M.h * 0.42, '#ff5a6e'); R(mx + 1, M.y + 1, 2, M.h * 0.42, '#4d8cff');
      const sr = Math.min(M.w, M.h) * 0.3, sy0 = M.y + M.h * 0.64; g.fillStyle = '#ffd166'; g.beginPath();
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? sr * 0.45 : sr; g[i ? 'lineTo' : 'moveTo'](mx + Math.cos(a) * rr, sy0 + Math.sin(a) * rr); }
      g.fill();
      R(F.x, F.y, F.w, F.h, '#0e1a2e'); // fond de la photo : l'espace
      // guéridon de la lampe (la lampe et sa lumière sont peintes par-dessus)
      const S = G.side; R(S.x, S.y, S.w, 2, '#6b4628'); R(S.x + S.w / 2 - 1, S.y + 2, 2, base - S.y - 2, '#4a3524'); R(S.x + 1, base - 2, S.w - 2, 2, '#4a3524');
    }
    doorBackCache.set(key, cv);
    return cv;
  }
  function drawDoorInside(d, r, now) {
    const cx = r.x + r.w / 2, base = r.y + r.h - 6, c = d.color;
    const bk = doorBack(d, r.w, r.h);
    ctx.save(); ctx.imageSmoothingEnabled = false; ctx.drawImage(bk, r.x, r.y, bk.width / scale, bk.height / scale); ctx.restore();
    const id = modelOwned(save.model) ? save.model : 'intercepteur';
    const shipU = clamp(r.h / 58, 1.5, 3);
    const qOf = (m, u) => (m === 'escadrille' ? u * 0.75 : m === 'froleur' ? u * 0.85 : u);
    if (d.id === 'meca') { // le vaisseau du prochain départ sur le pont élévateur ; un bras robotisé le soude
      const pw = r.w * 0.62, lh = r.h * 0.2, py = base - lh;
      const blink = Math.sin(now * 5) > 0;
      ctx.fillStyle = blink ? '#ff5a6e' : '#5a1a24'; ctx.fillRect(Math.round(cx - pw / 2 - 3), Math.round(py - 2), 3, 3); ctx.fillRect(Math.round(cx + pw / 2), Math.round(py - 2), 3, 3);
      const u = qOf(id, shipU);
      paintModel(id, cx, py - 11 * u - (id === 'escadrille' ? 5 * u : 0), u, 2, false, id === 'escadrille' ? 0.6 : 1);
      // bras robotisé : socle au plafond à droite, deux segments, la buse sur le point de soudure
      const tx = cx + 8 * u + 3 + Math.sin(now * 1.3) * 2, ty = py - 8 * u + Math.cos(now * 1.1) * 2; // la buse contre l'aile droite
      const ax = r.x + r.w * 0.8, ay = r.y, ex = r.x + r.w * 0.87, ey = r.y + (ty - r.y) * 0.5 + Math.sin(now * 0.9) * 2;
      ctx.fillStyle = '#3a4456'; ctx.fillRect(Math.round(ax - 6), r.y, 12, 4);
      ctx.save(); ctx.lineCap = 'round';
      ctx.strokeStyle = '#4f5f72'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(ax, ay + 3); ctx.lineTo(ex, ey); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.strokeStyle = c + '88'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(ax, ay + 3); ctx.lineTo(ex, ey); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#8fa3b8'; ctx.fillRect(Math.round(ex - 2), Math.round(ey - 2), 5, 5); ctx.fillRect(Math.round(ax - 2), Math.round(ay + 1), 5, 5);
      ctx.fillStyle = '#c4d2e2'; ctx.fillRect(Math.round(tx - 1), Math.round(ty - 1), 3, 3);
      if (Math.sin(now * 7) > 0.5) { // étincelles de soudure, et l'éclat de la buse
        const gl = ctx.createRadialGradient(tx, ty, 0, tx, ty, 10); gl.addColorStop(0, 'rgba(255,240,180,0.55)'); gl.addColorStop(1, 'rgba(255,240,180,0)');
        ctx.fillStyle = gl; ctx.fillRect(tx - 10, ty - 10, 20, 20);
        ctx.fillStyle = '#ffe08a';
        for (let k = 0; k < 5; k++) ctx.fillRect(Math.round(tx + Math.sin(now * 40 + k) * 6), Math.round(ty + 2 + k * 2 + Math.cos(now * 33 + k) * 3), 1.5, 1.5);
      }
    } else if (d.id === 'tactic') { // une table sous une lampe, trois cartes posées, une carte holographique au-dessus
      const tw = r.w * 0.78, ty = r.y + r.h * 0.56, th = r.h * 0.17;
      // écrans du fond : radar qui balaie (à gauche), courbes qui défilent (à droite)
      const sw = r.w * 0.24, sh = r.h * 0.22, sy = r.y + r.h * 0.07;
      const rx = r.x + r.w * 0.12 + sw / 2, ry = sy + sh / 2, rr = Math.min(sw, sh) * 0.42, a = now * 2.2;
      ctx.save(); ctx.beginPath(); ctx.rect(r.x + r.w * 0.12, sy, sw, sh); ctx.clip();
      ctx.strokeStyle = c + '55'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(rx, ry, rr, 0, Math.PI * 2); ctx.moveTo(rx + rr * 0.5, ry); ctx.arc(rx, ry, rr * 0.5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = c + '30'; ctx.beginPath(); ctx.moveTo(rx, ry); ctx.arc(rx, ry, rr, a - 0.7, a); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx + Math.cos(a) * rr, ry + Math.sin(a) * rr); ctx.stroke();
      for (const [ba, bd] of [[1.1, 0.7], [3.6, 0.45], [5.2, 0.85]]) { const age = ((a - ba) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2); if (age < 2.5) { ctx.fillStyle = `rgba(255,90,110,${1 - age / 2.5})`; ctx.fillRect(Math.round(rx + Math.cos(ba) * rr * bd - 1), Math.round(ry + Math.sin(ba) * rr * bd - 1), 2, 2); } }
      ctx.restore();
      const gx = r.x + r.w * 0.64;
      ctx.save(); ctx.beginPath(); ctx.rect(gx, sy, sw, sh); ctx.clip(); ctx.lineWidth = 1;
      for (const [col, f, amp, ph] of [[c, 0.35, 0.28, 0], ['#4de8ff', 0.6, 0.18, 2]]) {
        ctx.strokeStyle = col; ctx.beginPath();
        for (let x = 0; x <= sw; x += 2) { const y = sy + sh * (0.5 + amp * Math.sin((x * f) / 2 + now * 2 + ph) + 0.08 * Math.sin(x * 1.7 + now * 5)); ctx[x ? 'lineTo' : 'moveTo'](gx + x, y); }
        ctx.stroke();
      }
      ctx.restore();
      const cone = ctx.createLinearGradient(0, r.y, 0, ty + th);
      cone.addColorStop(0, 'rgba(255,209,102,0.22)'); cone.addColorStop(1, 'rgba(255,209,102,0.02)');
      ctx.fillStyle = cone; ctx.beginPath(); ctx.moveTo(cx - 6, r.y + 10); ctx.lineTo(cx + 6, r.y + 10); ctx.lineTo(cx + tw / 2, ty + th); ctx.lineTo(cx - tw / 2, ty + th); ctx.fill();
      ctx.fillStyle = '#ffd166'; ctx.fillRect(Math.round(cx - 9), Math.round(r.y + 6), 18, 4); ctx.fillRect(Math.round(cx - 1), r.y, 2, 6);
      ctx.fillStyle = '#2b2142'; ctx.fillRect(Math.round(cx - tw * 0.4), Math.round(ty + th), 5, base - ty - th); ctx.fillRect(Math.round(cx + tw * 0.4 - 5), Math.round(ty + th), 5, base - ty - th);
      ctx.beginPath(); ctx.moveTo(cx - tw * 0.4, ty); ctx.lineTo(cx + tw * 0.4, ty); ctx.lineTo(cx + tw / 2, ty + th); ctx.lineTo(cx - tw / 2, ty + th); ctx.closePath();
      ctx.fillStyle = '#3a2d58'; ctx.fill(); ctx.strokeStyle = 'rgba(255,209,102,0.5)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#241a3a'; ctx.fillRect(Math.round(cx - tw / 2), Math.round(ty + th), Math.round(tw), 4);
      // carte holographique : un terrain en losange quadrillé qui flotte au-dessus de la table, des points ennemis
      const hy = ty - r.h * 0.16, ha = r.w * 0.2, hb = r.h * 0.065, fl = 0.75 + 0.15 * Math.sin(now * 9) + 0.1 * Math.sin(now * 23);
      ctx.save(); ctx.globalAlpha *= fl;
      const beam = ctx.createLinearGradient(0, hy, 0, ty + th * 0.4); beam.addColorStop(0, 'rgba(127,246,255,0.14)'); beam.addColorStop(1, 'rgba(127,246,255,0.02)');
      ctx.fillStyle = beam; ctx.beginPath(); ctx.moveTo(cx - ha, hy); ctx.lineTo(cx + ha, hy); ctx.lineTo(cx + 4, ty + th * 0.4); ctx.lineTo(cx - 4, ty + th * 0.4); ctx.fill();
      const P = (u, v) => [cx + (u - v) * ha, hy + (u + v - 1) * hb];
      ctx.strokeStyle = 'rgba(127,246,255,0.55)'; ctx.lineWidth = 1; ctx.beginPath();
      for (let k = 0; k <= 4; k++) { const f = k / 4; let [x0, y0] = P(f, 0), [x1, y1] = P(f, 1); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); [x0, y0] = P(0, f); [x1, y1] = P(1, f); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
      ctx.stroke();
      const sc = (now * 0.5) % 1, [s0x, s0y] = P(sc, 0), [s1x, s1y] = P(sc, 1); // ligne de balayage
      ctx.strokeStyle = 'rgba(220,255,255,0.8)'; ctx.beginPath(); ctx.moveTo(s0x, s0y); ctx.lineTo(s1x, s1y); ctx.stroke();
      for (const [u, v, col] of [[0.25, 0.7, '#ff5a6e'], [0.7, 0.35, '#ff5a6e'], [0.55, 0.8, '#ffd166'], [0.3, 0.25, '#7ff6ff']]) {
        if (Math.sin(now * 4 + u * 9) > -0.3) { const [x, y] = P(u, v); ctx.fillStyle = col; ctx.fillRect(Math.round(x - 1), Math.round(y - 2), 2, 2); }
      }
      ctx.restore();
      const cw = Math.min(30, tw * 0.2), ch = cw * 0.62;
      [['canon', 'plasma', -1], ['second', 'foudre', 0], ['shield', 'glace', 1]].forEach(([cat, fam, k]) => {
        const F = FAM_BY_ID[fam], x = cx + k * cw * 1.25, y = ty + th * 0.5 - Math.abs(k) * 1;
        ctx.save(); ctx.translate(x, y); ctx.rotate(k * 0.12);
        ctx.fillStyle = '#110c26'; ctx.fillRect(-cw / 2, -ch / 2, cw, ch);
        ctx.strokeStyle = F.color; ctx.lineWidth = 1.5; ctx.shadowColor = F.color; ctx.shadowBlur = 6 * scale; ctx.strokeRect(-cw / 2, -ch / 2, cw, ch);
        ctx.restore();
        drawIcon(POWER_PIX[cat + '.' + fam] || CAT_BY_ID[cat].icon, F.color, Math.round(x - ch * 0.4), Math.round(y - ch * 0.4), Math.round(ch * 0.8), false);
      });
    } else if (d.id === 'paint') { // le vaisseau du prochain départ dans sa peinture, un pistolet, des pots, un nuancier
      const sk = skinOf(id), u = qOf(id, shipU), sy = r.y + r.h * 0.46 + Math.sin(now * 2) * 2;
      // nuancier en éventail : les couleurs des skins du pilote
      const sw = skinsOfOwned().slice(0, 6), nx0 = r.x + r.w * 0.13, ny0 = r.y + r.h * 0.34, L0 = Math.max(12, r.h * 0.13);
      sw.forEach((x, i) => {
        ctx.save(); ctx.translate(nx0, ny0); ctx.rotate(-Math.PI / 2 - 0.55 + i * 0.22);
        ctx.fillStyle = '#e9e1c8'; ctx.fillRect(0, -2, L0, 4); ctx.fillStyle = x.color; ctx.fillRect(2, -1, L0 - 4, 2); ctx.restore();
      });
      ctx.fillStyle = '#9aa3c0'; ctx.fillRect(Math.round(nx0 - 1), Math.round(ny0 - 1), 3, 3);
      const glow = ctx.createRadialGradient(cx, sy, 2, cx, sy, r.h * 0.4);
      glow.addColorStop(0, sk.color + '40'); glow.addColorStop(1, sk.color + '00');
      ctx.fillStyle = glow; ctx.fillRect(r.x, r.y, r.w, r.h);
      // brume de peinture qui flotte bas, à la couleur du skin
      for (let k = 0; k < 3; k++) {
        const mx = cx + Math.sin(now * 0.4 + k * 2.1) * r.w * 0.22, my = base - r.h * (0.1 + 0.06 * k), mr = r.w * (0.16 + 0.04 * k);
        const m = ctx.createRadialGradient(mx, my, 0, mx, my, mr); m.addColorStop(0, sk.color + '1c'); m.addColorStop(1, sk.color + '00');
        ctx.fillStyle = m; ctx.fillRect(mx - mr, my - mr, 2 * mr, 2 * mr);
      }
      paintModel(id, cx, sy - (id === 'escadrille' ? 4 * u : 0), u, 2, false, id === 'escadrille' ? 0.6 : 1, sk);
      const nx = r.x + r.w * 0.91 - 18, ny = r.y + r.h * 0.26; // pistolet à peinture (à gauche du battant) et son nuage
      ctx.fillStyle = '#9aa3c0'; ctx.fillRect(Math.round(nx), Math.round(ny), 14, 5); ctx.fillRect(Math.round(nx + 8), Math.round(ny + 5), 4, 7);
      ctx.fillStyle = '#ff6bd5'; ctx.fillRect(Math.round(nx - 3), Math.round(ny + 1), 3, 3);
      ctx.strokeStyle = '#3a3050'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(nx + 10, ny + 12); ctx.quadraticCurveTo(nx + 14, base, r.x + r.w * 0.91, base - 2); ctx.stroke(); // tuyau
      for (let k = 0; k < 9; k++) {
        const f = ((now * 1.4 + k / 9) % 1), px = nx - 4 - f * (nx - cx - 14), py = ny + 2 + f * (sy - ny - 4) + Math.sin(k * 7.1) * 6 * f;
        ctx.fillStyle = sk.color; ctx.globalAlpha = 0.8 * (1 - f); ctx.fillRect(Math.round(px), Math.round(py), 2, 2);
      }
      ctx.globalAlpha = 1;
      [[0.18, '#ff6bd5'], [0.3, '#4de8ff'], [0.74, '#ffd166']].forEach(([fx, pc]) => {
        const px = r.x + r.w * fx;
        ctx.fillStyle = '#6a6f8a'; ctx.fillRect(Math.round(px), Math.round(base - 9), 10, 9);
        ctx.fillStyle = pc; ctx.fillRect(Math.round(px), Math.round(base - 9), 10, 3);
        ctx.fillStyle = pc + '88'; ctx.fillRect(Math.round(px + 2), Math.round(base - 6), 1, 3); // coulure
      });
    } else if (d.id === 'journal') { // un registre ouvert sur un pupitre : le nombre de parties
      const n = hubStats().runs, bw = Math.min(r.w * 0.62, 130), bh = Math.min(r.h * 0.4, 76), by = r.y + r.h * 0.32;
      ctx.fillStyle = '#2b2142'; ctx.fillRect(Math.round(cx - 4), Math.round(by + bh), 8, base - by - bh); ctx.fillRect(Math.round(cx - 16), Math.round(base - 4), 32, 4);
      ctx.fillStyle = '#5a3a24'; ctx.fillRect(Math.round(cx - bw / 2 - 3), Math.round(by - 2), Math.round(bw + 6), Math.round(bh + 6));
      ctx.fillStyle = '#e9e1c8'; ctx.fillRect(Math.round(cx - bw / 2), Math.round(by), Math.round(bw / 2 - 1), Math.round(bh));
      ctx.fillStyle = '#f4edd6'; ctx.fillRect(Math.round(cx + 1), Math.round(by), Math.round(bw / 2 - 1), Math.round(bh));
      ctx.fillStyle = 'rgba(60,70,110,0.35)';
      for (let k = 1; k < 7; k++) ctx.fillRect(Math.round(cx - bw / 2 + 6), Math.round(by + k * bh / 7.5), Math.round(bw / 2 - 14), 1);
      for (let k = 0; k < 4; k++) { ctx.fillStyle = ['#7dff9b', '#ff5a6e', '#7dff9b', '#7dff9b'][k]; ctx.fillRect(Math.round(cx - 12), Math.round(by + (k + 1.4) * bh / 7.5 - 2), 4, 3); }
      ctx.fillStyle = '#c0392b'; ctx.fillRect(Math.round(cx - 1), Math.round(by + bh), 2, 6); // signet
      const big = Math.round(clamp(bh * 0.36, 14, 20));
      text(String(n), cx + bw / 4, by + bh * 0.42, big, '#1a5a32', 'center', '800');
      text('PARTIES', cx + bw / 4, by + bh * 0.76, bh < 50 ? 8 : 10, '#3a4a6a', 'center', '800');
      // photo encadrée du vaisseau préféré, dans son skin
      const G = jrnGeo(r.w, r.h), F = G.photo, S = G.side;
      ctx.save(); ctx.beginPath(); ctx.rect(r.x + F.x, r.y + F.y, F.w, F.h); ctx.clip();
      for (let k = 0; k < 5; k++) { ctx.fillStyle = 'rgba(220,232,255,0.6)'; ctx.fillRect(Math.round(r.x + F.x + ((k * 37) % 100) / 100 * F.w), Math.round(r.y + F.y + ((k * 61) % 100) / 100 * F.h), 1, 1); }
      const pu = Math.max(0.6, F.h / 24);
      paintModel(id, r.x + F.x + F.w / 2, r.y + F.y + F.h / 2, qOf(id, pu), 2, false, id === 'escadrille' ? 0.5 : 1);
      ctx.restore();
      // lampe de bureau sur le guéridon : abat-jour vert, lumière chaude
      const lx = r.x + S.x + S.w / 2, ly = r.y + S.y, lh = Math.max(10, r.h * 0.11);
      const lg = ctx.createRadialGradient(lx, ly - 2, 0, lx, ly - 2, r.h * 0.22); lg.addColorStop(0, 'rgba(255,214,140,0.28)'); lg.addColorStop(1, 'rgba(255,214,140,0)');
      ctx.fillStyle = lg; ctx.fillRect(lx - r.h * 0.22, ly - 2 - r.h * 0.22, r.h * 0.44, r.h * 0.44);
      ctx.fillStyle = '#b8954a'; ctx.fillRect(Math.round(lx - 3), Math.round(ly - 2), 6, 2); ctx.fillRect(Math.round(lx), Math.round(ly - lh), 1, lh - 2);
      ctx.fillStyle = '#2f8f56'; ctx.beginPath(); ctx.moveTo(lx - 6, ly - lh + 4); ctx.lineTo(lx + 6, ly - lh + 4); ctx.lineTo(lx + 4, ly - lh); ctx.lineTo(lx - 4, ly - lh); ctx.fill();
      ctx.fillStyle = '#ffe6a8'; ctx.fillRect(Math.round(lx - 4), Math.round(ly - lh + 4), 8, 1);
    }
  }
  // Montants blindés d'une porte (rect r) : à gauche un vérin, à droite le voyant d'état (vert, il respire), le pictogramme
  // de la salle, un boîtier de commande et sa fente à carte ; un conduit longe le montant droit jusqu'au sol s'il y a la place.
  function drawDoorJambs(d, r, L, now) {
    const jw = 9, jy = r.y - 3, jh = r.h + 4, c = d.color, k = HUB_DOORS.indexOf(d);
    for (const [jx, side] of [[r.x - jw - 2, -1], [r.x + r.w + 2, 1]]) {
      ctx.fillStyle = '#232a36'; ctx.fillRect(jx, jy, jw, jh);
      ctx.fillStyle = '#3d4759'; ctx.fillRect(side < 0 ? jx : jx + jw - 1, jy, 1, jh);
      ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(side < 0 ? jx + jw - 1 : jx, jy, 1, jh);
      drawRivet(jx + 3, jy + 3); drawRivet(jx + 3, jy + jh - 6);
    }
    const lx = r.x - jw; // vérin
    ctx.fillStyle = '#5a6576'; ctx.fillRect(lx, Math.round(jy + jh * 0.12), 5, 3); ctx.fillRect(lx, Math.round(jy + jh * 0.84), 5, 3);
    ctx.fillStyle = '#46526a'; ctx.fillRect(lx + 1, Math.round(jy + jh * 0.12 + 3), 3, Math.round(jh * 0.42));
    ctx.fillStyle = '#6a788e'; ctx.fillRect(lx + 1, Math.round(jy + jh * 0.12 + 3), 1, Math.round(jh * 0.42));
    ctx.fillStyle = '#c4d2e2'; ctx.fillRect(lx + 2, Math.round(jy + jh * 0.12 + 3 + jh * 0.42), 1, Math.round(jh * 0.84 - jh * 0.12 - 3 - jh * 0.42));
    const rx = r.x + r.w + 3; // montant droit
    const on = 0.55 + 0.45 * Math.sin(now * 1.8 + k * 1.3);
    ctx.save(); ctx.fillStyle = `rgba(125,255,155,${0.35 + 0.65 * on})`; ctx.shadowColor = '#7dff9b'; ctx.shadowBlur = 6 * on * scale;
    ctx.fillRect(rx + 1, jy + 9, 5, 3); ctx.restore();
    ctx.fillStyle = c; (DOOR_GLYPH[d.id] || []).forEach((row, j) => { for (let i = 0; i < 7; i++) if (row[i] === 'x') ctx.fillRect(rx + i, jy + 16 + j, 1, 1); });
    const ky = Math.round(r.y + r.h * 0.42); // boîtier de commande
    ctx.fillStyle = '#11151d'; ctx.fillRect(rx, ky, 7, 14);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) { ctx.fillStyle = (Math.floor(now * 1.5) % 6) === j * 2 + i ? c : '#3a4456'; ctx.fillRect(rx + 1 + i * 3, ky + 2 + j * 3, 2, 2); }
    ctx.fillStyle = '#05080d'; ctx.fillRect(rx + 1, ky + 18, 5, 1);
    ctx.fillStyle = Math.sin(now * 3 + k) > 0.6 ? '#ff5a6e' : '#4a1a24'; ctx.fillRect(rx + 3, ky + 21, 1, 1);
    const cxp = r.x + r.w + 2 + jw + 1; // conduit
    if (L.step / 2 - 7 - (r.w / 2 + 2 + jw) >= 4) {
      ctx.fillStyle = '#1a1f29'; ctx.fillRect(cxp, jy + 8, 2, L.floor + 4 - jy - 8);
      ctx.fillStyle = '#4a5566'; ctx.fillRect(cxp, jy + 8, 1, L.floor + 4 - jy - 8);
      ctx.fillStyle = '#5a6576'; for (let y = jy + 14; y < L.floor; y += 22) ctx.fillRect(cxp - 1, y, 4, 2);
    }
  }
  const skinsOfOwned = () => ownedModels().flatMap((m) => atelierList(m.id));
  // Une porte du couloir, centrée en cx : fronton (nom), encadrement néon, aperçu de la salle, battants entrouverts.
  function drawHubDoor(d, cx, L, now, noel, focus) {
    const r = { x: Math.round(cx - L.door.w / 2), y: L.door.y, w: L.door.w, h: L.door.h }, c = d.color;
    ctx.save();
    ctx.globalAlpha = 0.45 + 0.55 * focus;
    // fronton
    const fw = r.w + 14, fx = Math.round(cx - fw / 2), fy = L.fr.y;
    ctx.save(); roundRect(fx, fy, fw, L.fr.h, 5); ctx.fillStyle = '#0d0b20'; ctx.fill();
    ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.shadowColor = c; ctx.shadowBlur = 8 * scale; ctx.stroke(); ctx.restore();
    text(d.name, cx, fy + L.fr.h / 2 + 0.5, 13, c, 'center', '800');
    // encadrement et intérieur
    ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    drawDoorInside(d, r, now);
    // battants coulissants entrouverts, rayés comme des portes de hangar
    const pw = Math.round(r.w * 0.09);
    for (const [px, dir] of [[r.x, 1], [r.x + r.w - pw, -1]]) {
      ctx.fillStyle = '#1b1834'; ctx.fillRect(px, r.y, pw, r.h);
      ctx.fillStyle = c + '30'; for (let y = r.y + 6; y < r.y + r.h; y += 12) ctx.fillRect(px + 2, y, pw - 4, 2);
      ctx.fillStyle = c + '66'; ctx.fillRect(dir > 0 ? px + pw - 1 : px, r.y, 1, r.h);
      const hx = dir > 0 ? px + pw - 5 : px + 2; // bande de danger sur le bord intérieur du battant
      for (let y = r.y, i = 0; y < r.y + r.h; y += 3, i++) { ctx.fillStyle = (i % 2) ? '#15131f' : '#c9a23a'; ctx.fillRect(hx, y, 3, 3); }
    }
    ctx.restore();
    drawDoorJambs(d, r, L, now);
    ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.shadowColor = c; ctx.shadowBlur = 10 * scale;
    ctx.strokeRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2); ctx.restore();
    // seuil
    ctx.fillStyle = c + '44'; ctx.fillRect(r.x - 6, r.y + r.h + 1, r.w + 12, 3);
    if (noel) drawGarland(fx - 2, fx + fw + 2, fy - 1, now, HUB_DOORS.indexOf(d));
    if (d.id === 'paint' && skinPromo() && focus > 0.5) drawUneBadge(r.x + r.w - 30, r.y + 12, now);
    ctx.restore();
  }
  // Planète de la baie : une planète inventée qui tourne sur elle-même en HUB_PLANET_TURN secondes.
  // Sa carte (longitude × latitude) a une couleur de JOUR (océans, continents, nuages) et une de NUIT (sombre, villes qui
  // scintillent, aurores). Le jour est là où regarde le soleil : on fait le tour de la planète en SUN_TURN secondes, donc le
  // soleil (et la ligne de crépuscule) tournent autour d'elle à ce rythme, comme les étoiles, pendant que son sol tourne
  // sur lui-même. Quand on voit sa face de nuit, le soleil est devant nous, derrière elle, et le croissant éclairé est de
  // son côté. Rendu en blocs de PLANET_PX unités, comme les calques basse résolution du jeu. debug.planet('jour' | 'nuit').
  const HUB_PLANET_TURN = 75, PLANET_PX = 2, PTW = 256, PTH = 128;
  const CLOUD_T = 0.59; // seuil des nuages dans le bruit (plus haut : moins de nuages)
  const PLANET_D = 0.3; // diamètre : part de la largeur de la vitre (planète lointaine)
  let planetTex = null, planetGeo = null, planetCv = null, planetShift = 0, sunShift = 0;
  // Direction du soleil vue de la baie : angle autour de la planète (0 : derrière nous, face de jour ; π : derrière elle).
  const sunAngle = (now) => Math.PI * 2 * (sunShift - now / SUN_TURN);
  function planetTexture() {
    if (planetTex) return planetTex;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const G = 32, grid = Array.from({ length: 4 }, (_, o) => Float32Array.from({ length: (G << o) * (G << o) }, rnd));
    // bruit de valeur lissé, raccordé en longitude (la carte fait le tour) ; o : octave
    const noise = (u, v, o) => {
      const n = 4 << o, x = u * n, y = v * n * 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, g = grid[o], s = G << o;
      const at = (i, j) => g[((j % s) + s) % s * s + ((i % n) + n) % n];
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      return (at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx) * (1 - sy) + (at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx) * sy;
    };
    const fbm = (u, v, k = 0) => { const w = v + k * 0.37; return noise(u, w, 0) * 0.5 + noise(u, w, 1) * 0.27 + noise(u, w, 2) * 0.15 + noise(u, w, 3) * 0.08; };
    const col = new Uint8ClampedArray(PTW * PTH * 3), colN = new Uint8ClampedArray(PTW * PTH * 3), city = new Float32Array(PTW * PTH), cloud = new Float32Array(PTW * PTH);
    const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
    // nuages : bruit plus fin que le relief (plusieurs petits nuages étirés en longitude plutôt qu'une grosse masse)
    const cloudN = (u, v) => { const w = v + 4.07; return noise(u, w, 1) * 0.2 + noise(u, w, 2) * 0.5 + noise(u, w, 3) * 0.3; };
    let nLand = 0, nCloud = 0;
    for (let j = 0; j < PTH; j++) for (let i = 0; i < PTW; i++) {
      const u = i / PTW, v = j / PTH, lat = Math.abs(v - 0.5) * 2, h = fbm(u, v), k = j * PTW + i;
      const SEA = 0.385, land = h > SEA, coast = Math.abs(h - SEA) < 0.014, ice = lat > 0.86 - fbm(u, v, 3) * 0.1;
      // jour : la terre domine, ocre et marron (relief plus sombre), quelques zones vertes ; mers petites, bleues ;
      // plages sable ; glace aux pôles
      const m = fbm(u, v, 5);
      let day = land ? (m > 0.565 && h < 0.6 ? [96, 172, 84] : h > 0.62 ? [112, 70, 46] : h > 0.54 ? [158, 100, 56] : m < 0.44 ? [232, 184, 104] : [208, 146, 70])
        : h > 0.335 ? [64, 142, 196] : [36, 72, 150];
      if (coast) day = [236, 214, 160];
      if (ice) day = [224, 240, 248];
      let night = land ? [46, 36, 54] : [12, 18, 48];
      if (ice) night = [34, 40, 66];
      col[k * 3] = day[0]; col[k * 3 + 1] = day[1]; col[k * 3 + 2] = day[2];
      colN[k * 3] = night[0]; colN[k * 3 + 1] = night[1]; colN[k * 3 + 2] = night[2];
      if (land && !ice && fbm(u, v, 7) > 0.47 && rnd() < 0.5) city[k] = 0.3 + rnd() * 0.8; // villes (allumées la nuit)
      cloud[k] = clamp((cloudN(u, v) - CLOUD_T - Math.max(0, lat - 0.4) * 0.45) * 30, 0, 1); // quelques nuages : opaques, bord fondu
      // très court ; plus rares vers les pôles (ils ne se confondent pas avec la glace)
      if (land) nLand++; if (cloud[k] > 0.5) nCloud++;
    }
    return (planetTex = { col, colN, city, cloud, land: nLand / (PTW * PTH), clouds: nCloud / (PTW * PTH) });
  }
  // Géométrie de la sphère pour un rayon donné (en blocs) : longitude, latitude et bord de chaque bloc, gardés en cache.
  function planetGeometry(n) {
    if (planetGeo && planetGeo.n === n) return planetGeo;
    const lon = new Float32Array(n * n), v = new Float32Array(n * n), sx = new Float32Array(n * n), edge = new Float32Array(n * n).fill(-1);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const nx = (x + 0.5) / n * 2 - 1, ny = (y + 0.5) / n * 2 - 1, q = nx * nx + ny * ny, k = y * n + x;
      if (q > 1) continue;
      const nz = Math.sqrt(1 - q);
      lon[k] = Math.atan2(nx, nz) / (Math.PI * 2); v[k] = Math.asin(ny) / Math.PI + 0.5; edge[k] = nz; sx[k] = nx;
    }
    planetCv = document.createElement('canvas'); planetCv.width = planetCv.height = n;
    return (planetGeo = { n, lon, v, sx, edge, img: planetCv.getContext('2d').createImageData(n, n) });
  }
  // Place de la planète dans la baie r : centre et rayon (unités logiques).
  function planetPlace(r) {
    const R = Math.round(Math.min(r.w * PLANET_D / 2, r.h * 0.3));
    return { x: r.x + r.w * 0.7, y: r.y + Math.max(R * 1.4, r.h * 0.36), R };
  }
  const CLOUD_SPEED = 0.92; // les nuages tournent 8 % moins vite que le sol (réglé par l'utilisateur)
  const planetPhase = (now) => ((now / HUB_PLANET_TURN + planetShift) % 1 + 1) % 1; // longitude face à nous (0,25 : plein jour, 0,75 : pleine nuit)
  function drawPlanet(cx, cy, R, now) {
    const T = planetTexture(), n = Math.max(8, Math.round(2 * R / PLANET_PX)), P = planetGeometry(n), d = P.img.data, ph = planetPhase(now);
    const a = sunAngle(now), lx = Math.sin(a), lz = Math.cos(a); // direction du soleil
    for (let k = 0; k < n * n; k++) {
      const e = P.edge[k];
      if (e < 0) { d[k * 4 + 3] = 0; continue; }
      const u = ((P.lon[k] + ph) % 1 + 1) % 1, i = Math.min(PTW - 1, Math.floor(u * PTW)), j = Math.min(PTH - 1, Math.floor(P.v[k] * PTH)), t = j * PTW + i;
      const lt = clamp(0.5 + (P.sx[k] * lx + e * lz) * 1.4, 0, 1), day = lt * lt * (3 - 2 * lt), dusk = day * (1 - day) * 4;
      const uc = ((u + now / HUB_PLANET_TURN * (CLOUD_SPEED - 1)) % 1 + 1) % 1, cl = T.cloud[j * PTW + Math.min(PTW - 1, Math.floor(uc * PTW))];
      const rim = 0.72 + 0.28 * Math.min(1, e * 1.6); // bord un peu plus sombre (rondeur), sans source de lumière
      const mixC = (q) => T.colN[t * 3 + q] + (T.col[t * 3 + q] - T.colN[t * 3 + q]) * day;
      let r = (mixC(0) + (235 - mixC(0)) * dusk * 0.22) * rim, g = (mixC(1) + (120 - mixC(1)) * dusk * 0.22) * rim, b = (mixC(2) + (64 - mixC(2)) * dusk * 0.22) * rim;
      // nuages : couvrent le sol (opaques), blancs le jour, gris-bleu sombre la nuit ; le bord du disque les assombrit un peu
      r += ((246 * day + 50 * (1 - day)) * rim - r) * cl; g += ((248 * day + 58 * (1 - day)) * rim - g) * cl; b += ((255 * day + 86 * (1 - day)) * rim - b) * cl;
      const c = T.city[t] * (1 - cl) * (1 - day); // villes allumées la nuit seulement, pas sous un nuage
      if (c > 0) { const tw = c * (0.55 + 0.45 * Math.sin(now * (2 + c * 3) + t)); r += 255 * tw; g += 200 * tw; b += 90 * tw; }
      const lat = Math.abs(P.v[k] - 0.5) * 2;
      if (day < 0.5 && lat > 0.62 && lat < 0.9) { // aurores, côté nuit
        const a = (1 - day * 2) * Math.max(0, Math.sin(P.lon[k] * 40 + now * 0.8 + Math.sin(now * 0.5 + lat * 9) * 2)) * (1 - Math.abs(lat - 0.76) / 0.14) * 0.6;
        g += 220 * a; b += 120 * a; r += 60 * a * Math.max(0, Math.sin(now * 0.7));
      }
      d[k * 4] = r; d[k * 4 + 1] = g; d[k * 4 + 2] = b; d[k * 4 + 3] = 255;
    }
    planetCv.getContext('2d').putImageData(P.img, 0, 0);
    const halo = ctx.createRadialGradient(cx, cy, R * 0.95, cx, cy, R * 1.12); // atmosphère, fine (planète lointaine)
    halo.addColorStop(0, 'rgba(150,200,255,0.3)'); halo.addColorStop(1, 'rgba(150,200,255,0)');
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, R * 1.12, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(planetCv, Math.round(cx - n * PLANET_PX / 2), Math.round(cy - n * PLANET_PX / 2), n * PLANET_PX, n * PLANET_PX);
    ctx.restore();
  }
  // Contour blindé de la baie : une bande d'acier bleui, plus sombre que le mur, rivetée tout autour (rivets tous les ~16 unités).
  const BAY_BAND = 9;
  function drawRivet(x, y) {
    x = Math.round(x); y = Math.round(y);
    ctx.fillStyle = '#05080d'; ctx.fillRect(x - 1, y - 1, 4, 4);
    ctx.fillStyle = '#7f92a8'; ctx.fillRect(x - 1, y - 1, 3, 3);
    ctx.fillStyle = '#c4d2e2'; ctx.fillRect(x - 1, y - 1, 1, 1);
  }
  function drawBayFrame(r) {
    const b = BAY_BAND, o = { x: r.x - b, y: r.y - b, w: r.w + 2 * b, h: r.h + 2 * b };
    ctx.save(); roundRect(o.x, o.y, o.w, o.h, 10); ctx.fillStyle = '#16202c'; ctx.fill();
    ctx.strokeStyle = '#46586e'; ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; ctx.fillRect(o.x + 4, o.y + 1, o.w - 8, 1); // arête éclairée du haut
    ctx.fillStyle = '#0b1118'; ctx.fillRect(r.x - 2, r.y - 2, r.w + 4, 2); ctx.fillRect(r.x - 2, r.y + r.h, r.w + 4, 2);
    ctx.fillRect(r.x - 2, r.y, 2, r.h); ctx.fillRect(r.x + r.w, r.y, 2, r.h);
    const m = b / 2 - 1, nx = Math.max(2, Math.round(o.w / 16)), ny = Math.max(2, Math.round(o.h / 16));
    for (let i = 0; i <= nx; i++) { const x = o.x + 5 + (o.w - 11) * i / nx; drawRivet(x, o.y + m); drawRivet(x, o.y + o.h - m - 2); }
    for (let j = 1; j < ny; j++) { const y = o.y + 5 + (o.h - 11) * j / ny; drawRivet(o.x + m, y); drawRivet(o.x + o.w - m - 2, y); }
  }
  // La baie vitrée : une seule grande vitre ; l'espace, la planète qui tourne, les départs (devant elle).
  function drawBay(L, now) {
    const r = L.bay, B = hubBay || initHubBay();
    drawBayFrame(r);
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
    g.addColorStop(0, '#03041a'); g.addColorStop(1, '#0d0f38');
    ctx.fillStyle = g; ctx.fillRect(r.x, r.y, r.w, r.h);
    for (const [fx, fy, rad, col] of [[0.22, 0.32, 0.5, '120,60,200'], [0.82, 0.7, 0.45, '40,160,200']]) {
      const n = ctx.createRadialGradient(r.x + r.w * fx, r.y + r.h * fy, 2, r.x + r.w * fx, r.y + r.h * fy, r.h * rad);
      n.addColorStop(0, `rgba(${col},0.22)`); n.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = n; ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    for (const s of B.stars) {
      ctx.fillStyle = `rgba(220,232,255,${s.a * (0.65 + 0.35 * Math.sin(now * s.tw + s.ph))})`;
      ctx.fillRect(Math.round(r.x + s.x * r.w), Math.round(r.y + s.y * r.h), s.s, s.s);
    }
    const pl = planetPlace(r), sp = sunPlace(r, pl, now);
    if (sp) drawSun(sp.x, sp.y, r.h, now); // derrière la planète (elle le cache quand il passe derrière elle)
    // la planète, lointaine : diamètre PLANET_D de la largeur de la vitre, en haut à droite (le tiers gauche et le bas
    // restent du ciel pour les attaques) ; elle tourne (jour puis nuit)
    drawPlanet(pl.x, pl.y, pl.R, now);
    for (const f of B.flights) {
      const P = hubFlightPos(f, r);
      for (const q of f.trail) { ctx.globalAlpha = Math.max(0, q.life / 1.2); ctx.fillStyle = q.c; ctx.fillRect(Math.round(q.x), Math.round(q.y), 1.5, 1.5); }
      ctx.globalAlpha = 1;
      if (f.t < f.dur) drawSleigh(P.x, P.y, P.u, f.t);
    }
    if (B.raid) drawRaid(B.raid, r);
    ctx.restore();
    // montants de la baie (les vaisseaux passent derrière), reflet, bord néon
    ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip(); // reflets : c'est du verre
    for (const [a, w, k] of [[0.1, 0.1, 0.045], [0.24, 0.035, 0.03], [0.78, 0.05, 0.025]]) {
      ctx.fillStyle = `rgba(200,230,255,${k})`;
      ctx.beginPath(); ctx.moveTo(r.x + r.w * a, r.y); ctx.lineTo(r.x + r.w * (a + w), r.y); ctx.lineTo(r.x + r.w * (a + w) - r.h * 0.55, r.y + r.h); ctx.lineTo(r.x + r.w * a - r.h * 0.55, r.y + r.h); ctx.fill();
    }
    ctx.fillStyle = 'rgba(220,240,255,0.08)'; ctx.fillRect(r.x, r.y, r.w, 1);
    ctx.restore();
    ctx.strokeStyle = 'rgba(77,232,255,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  }
  // Mur du hangar : des tôles d'acier gris rivetées (rangées décalées), décalées de off pour suivre les portes.
  function drawPlates(y0, y1, off, pw = 72, ph = 34) {
    ctx.fillStyle = '#2a2f3a'; ctx.fillRect(0, y0, W, y1 - y0);
    ctx.save(); ctx.beginPath(); ctx.rect(0, y0, W, y1 - y0); ctx.clip();
    for (let row = 0, y = y0; y < y1; row++, y += ph) {
      const sh = row % 2 ? pw / 2 : 0, k0 = Math.floor((off - sh) / pw) - 1;
      for (let k = k0; k < k0 + Math.ceil(W / pw) + 3; k++) {
        const x = Math.round(k * pw + sh - off), tone = ((k * 7 + row * 13) % 5 + 5) % 5;
        ctx.fillStyle = ['#2c313d', '#292e39', '#2f3440', '#272b36', '#2d3241'][tone]; ctx.fillRect(x + 1, y + 1, pw - 2, ph - 2);
        ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fillRect(x + 1, y + 1, pw - 2, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(x + 1, y + ph - 2, pw - 2, 1); ctx.fillRect(x + pw - 2, y + 1, 1, ph - 2);
        ctx.fillStyle = '#555d6d';
        for (const [rx, ry] of [[4, 4], [pw - 6, 4], [4, ph - 6], [pw - 6, ph - 6]]) ctx.fillRect(x + rx, y + ry, 2, 2);
      }
    }
    ctx.restore();
  }
  // Poutre verticale (profilé en I) entre deux portes, boulonnée, avec un feu de balisage ambre.
  function drawBeam(x, y0, y1, now, k) {
    x = Math.round(x);
    ctx.fillStyle = '#1a1e27'; ctx.fillRect(x - 7, y0, 14, y1 - y0);
    ctx.fillStyle = '#3b4250'; ctx.fillRect(x - 7, y0, 3, y1 - y0); ctx.fillRect(x + 4, y0, 3, y1 - y0);
    ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fillRect(x - 7, y0, 1, y1 - y0);
    ctx.fillStyle = '#6a7384';
    for (let y = y0 + 8; y < y1 - 4; y += 18) { ctx.fillRect(x - 6, y, 1, 1); ctx.fillRect(x + 5, y, 1, 1); }
    const on = Math.sin(now * 3 + k) > 0.3;
    ctx.save(); ctx.fillStyle = on ? '#ffb02e' : '#5a3a10'; if (on) { ctx.shadowColor = '#ffb02e'; ctx.shadowBlur = 8 * scale; }
    ctx.fillRect(x - 2, y0 + 6, 4, 3); ctx.restore();
  }
  function drawHub() {
    const L = hubLayout(), now = performance.now() / 1000, noel = hubSeason() === 'noel';
    const pos = hubDrag && hubDrag.zone ? hubPos - hubDrag.dx / L.step : hubPos;
    // intérieur de hangar : tôles d'acier rivetées (fixes autour de la baie, qui suivent les portes dans le couloir),
    // poutres entre les portes, bandeau d'en-tête plus sombre, sol en caillebotis sombre (lisibilité des boutons)
    const wallY = L.bay.y + L.bay.h + BAY_BAND + 4;
    drawPlates(0, wallY, 0);
    drawPlates(wallY, L.floor + 4, pos * L.step);
    ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(0, wallY, W, 3); // ombre portée sous la baie
    ctx.fillStyle = '#1b1f28'; ctx.fillRect(0, 0, W, L.bay.y - BAY_BAND - 3); // bandeau d'en-tête
    ctx.fillStyle = 'rgba(77,232,255,0.25)'; ctx.fillRect(0, L.bay.y - BAY_BAND - 4, W, 1);
    for (let i = Math.floor(pos) - 2; i <= Math.floor(pos) + 3; i++) drawBeam(W / 2 + (i + 0.5 - pos) * L.step, wallY, L.floor + 4, now, i);
    ctx.fillStyle = '#16191f'; ctx.fillRect(0, L.floor + 4, W, H - L.floor - 4);
    for (let x = -((pos * L.step) % 16 + 16) % 16 - 16; x < W; x += 16) { // bande de sécurité au bord du sol
      ctx.fillStyle = '#c9a23a'; ctx.beginPath(); ctx.moveTo(x, L.floor + 4); ctx.lineTo(x + 8, L.floor + 4); ctx.lineTo(x + 5, L.floor + 8); ctx.lineTo(x - 3, L.floor + 8); ctx.fill();
    }
    ctx.fillStyle = 'rgba(77,232,255,0.3)'; ctx.fillRect(0, L.floor + 8, W, 1);
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    for (let k = -2; k < 8; k++) { const x = ((k * 70 - pos * L.step) % 70 + 70) % 70 + (k - 2) * 70; ctx.beginPath(); ctx.moveTo(x, L.floor + 9); ctx.lineTo(x + 6, L.floor + 9); ctx.lineTo((x - W / 2) * 2.2 + W / 2 + 13, H); ctx.lineTo((x - W / 2) * 2.2 + W / 2, H); ctx.fill(); }
    // en-tête
    text('HANGAR', 16, 26, 24, '#ffd166', 'left', '800');
    creditText(save.credits, W - 16, 26, 18, 'right');
    drawBay(L, now);
    for (let i = Math.floor(pos) - 2; i <= Math.floor(pos) + 3; i++) { // le mur boucle : la porte i est HUB_DOORS[i modulo 4]
      const cx = W / 2 + (i - pos) * L.step;
      if (cx + L.door.w / 2 + 20 < 0 || cx - L.door.w / 2 - 20 > W) continue;
      drawHubDoor(HUB_DOORS[hubMod(i)], cx, L, now, noel, clamp(1 - Math.abs(i - pos) * 1.4, 0, 1));
    }
    // flèches et noms des portes voisines
    const mid = L.door.y + L.door.h / 2;
    const before = HUB_DOORS[hubMod(hubDoor - 1)], after = HUB_DOORS[hubMod(hubDoor + 1)];
    drawHangarArrow({ x: 0, y: mid - 30, w: 40, h: 60 }, -1); text(before.short, 18, L.dots, 10, before.color, 'center', '800');
    drawHangarArrow({ x: W - 40, y: mid - 30, w: 40, h: 60 }, 1); text(after.short, W - 18, L.dots, 10, after.color, 'center', '800');
    HUB_DOORS.forEach((d, i) => {
      ctx.fillStyle = i === hubIdx() ? d.color : 'rgba(255,255,255,0.2)';
      ctx.fillRect(Math.round(W / 2 + (i - (HUB_DOORS.length - 1) / 2) * 14 - 3), Math.round(L.dots - 3), 6, 6);
    });
    button(L.play, hasResume() ? 'REPRENDRE' : 'DÉCOLLAGE', 20, '#4de8ff', '#05060f');
    text('Retour', W / 2, L.back.y + L.back.h / 2, 14, 'rgba(255,255,255,0.55)', 'center', '600');
  }

  function drawGameover() {
    ctx.fillStyle = 'rgba(5,6,15,0.82)';
    ctx.fillRect(0, 0, W, H);
    const beta = !!lastRun.beta;
    const y0 = Math.max(60, H * 0.12) + (beta ? 40 : 0);
    if (beta && lastRun.ouroWin) { // le jeu est fini : l'Ouroboros vaincu, retour avant la mission
      text('VICTOIRE', W / 2, y0 - 46, 30, '#ffd166', 'center', '800');
      wrap(FIN_PHRASE, W - 60, 14, '600').forEach((l, i) => text(l, W / 2, y0 - 12 + i * 18, 14, 'rgba(232,220,255,0.9)', 'center', '600'));
    } else if (beta) {
      text('VERSION BÊTA', W / 2, y0 - 46, 26, '#4de8ff', 'center', '800');
      wrap('Je travaille sur la suite mais j\'ai pas assez de crédit Claude pour aller plus vite.', W - 60, 14, '600')
        .forEach((l, i) => text(l, W / 2, y0 - 14 + i * 18, 14, 'rgba(255,255,255,0.85)', 'center', '600'));
    } else text(lastRun.cause === 'Abandon' ? 'ABANDON' : 'DÉTRUIT', W / 2, y0, 34, '#ff5a6e', 'center', '800');
    text(String(lastRun.score), W / 2, y0 + 56, 44, '#ffffff', 'center', '800');
    if (lastRun.score >= best && lastRun.score > 0) text('Nouveau record !', W / 2, y0 + 92, 14, '#4de8ff', 'center', '700');
    setFont(18, '800');
    creditText('+' + lastRun.credits, W / 2, y0 + 124, 18, 'center');
    const lines = [
      ['Vague atteinte', String(lastRun.wave)],
      ['Niveau', String(lastRun.level)],
      ['Ennemis détruits', String(lastRun.kills)],
      ['Durée', formatTime(lastRun.duration)],
      beta ? ['Monde ' + worldOf(Math.max(BETA_LAST_WAVE, lastRun.wave || 0)), 'terminé !'] : ['Abattu par', lastRun.cause],
      ['Niveau', fit(DIFFS[lastRun.diff || DIFF_DEFAULT].name, 150, 14, '700')],
      ['Meilleur score', String(best)],
    ].filter(Boolean);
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
    const top = 128;
    const sb = pauseSettingsBtn();
    const bottom = sb.y - 14;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    roundRect(sb.x, sb.y, sb.w, sb.h, 10);
    ctx.fill();
    text('RÉGLAGES', W / 2, sb.y + sb.h / 2, 13, 'rgba(255,255,255,0.7)', 'center', '700');
    text(`Doubles taps : ${tapStats.doubles} · super-pouvoirs libérés : ${tapStats.fired}`, W / 2, 112, 10, 'rgba(255,255,255,0.35)', 'center', '500');
    // Les 4 catégories, puis talents, duos et super-pouvoirs, puis modules
    const rh = Math.min(46, (bottom - top - 60) / CATS.length);
    CATS.forEach((c, i) => {
      const y = top + i * rh, s = player.slots[c.id];
      if (!s) {
        drawIcon(c.icon, '#4a4f78', 22, y + 2, 20, false);
        text(c.name, 50, y + 12, 14, 'rgba(255,255,255,0.35)', 'left', '800');
        if (rh >= 36) text('Pas encore de famille', 50, y + 30, 12, 'rgba(255,255,255,0.3)', 'left', '500');
        return;
      }
      const F = FAM_BY_ID[s.fam], R = RARITIES[s.rar];
      drawIcon(c.icon, F.color, 22, y + 2, 20, false);
      text(boonOf(c.id, s.fam).name, 50, y + 12, 14, F.color, 'left', '800');
      for (let k = 0; k < SLOT_MAX; k++) { // pastilles de niveau
        const x = W - 24 - (SLOT_MAX - 1 - k) * 14 - 10;
        ctx.fillStyle = k < s.lvl ? F.color : 'rgba(255,255,255,0.12)';
        ctx.fillRect(x, y + 7, 10, 10);
      }
      if (rh >= 36) text(`${c.name} · ${F.name} · ${R.name}`, 50, y + 30, 12, R.color, 'left', '600');
    });
    const extras = [
      ...Object.keys(player.talents).map((id) => BONUS_BY_ID[id].name + (player.bonusOff[id] ? ' (éteint)' : '')),
      ...MODULES.filter((m) => lvl(m.id)).map((m) => `${m.name} ${lvl(m.id)}`),
    ].join(' · ');
    if (extras) wrap(extras, W - 44, 12, '600').slice(0, 3)
      .forEach((l, k) => text(l, 22, top + CATS.length * rh + 14 + k * 17, 12, 'rgba(200,210,255,0.75)', 'left', '600'));
    const b = pauseButtons();
    ctx.fillStyle = '#4de8ff';
    roundRect(b.resume.x, b.resume.y, b.resume.w, b.resume.h, 12);
    ctx.fill();
    text('REPRENDRE', W / 2, b.resume.y + b.resume.h / 2, 17, '#05060f', 'center', '800');
    text(abandonArmed ? 'Touchez encore pour abandonner' : 'Abandonner la partie', W / 2, b.quit.y + b.quit.h / 2, 13,
      abandonArmed ? '#ff5a6e' : 'rgba(255,255,255,0.45)', 'center', '600');
  }

  function render() {
    const fromPause = state === 'settings' && settingsReturn === 'paused';
    const inRun = player && (['playing', 'levelup', 'paused', 'gameover'].includes(state) || fromPause);
    const onTitle = state === 'title' || (state === 'settings' && !fromPause);
    const hudOn = player && !onTitle && !['hub', 'hangar', 'atelier', 'stats', 'briefing', 'difficulty', 'profiles', 'models'].includes(state);

    // 1. Calques basse résolution : fond, puis premier plan (tout ce qui brille)
    drawBackground();
    fx.setTransform(1, 0, 0, 1, 0, 0);
    fx.clearRect(0, 0, PW, PH);
    if (hdUsed) { hdX.clearRect(0, 0, layer.hd.width, layer.hd.height); hdUsed = false; }
    drawPlanetGlow();
    if (shake > 0) fx.setTransform(1, 0, 0, 1, Math.round(rand(-shake, shake) * 0.3), Math.round(rand(-shake, shake) * 0.3));
    if (inRun) drawWarpBack();
    if (ouro) { ouro.drawn = inRun; if (inRun) drawOuro(); }
    if (inRun) drawEntities();
    if (onTitle) { const b = titleButtons(); drawLance(W / 2, (b.diff.y + b.diff.h + b.play.y) / 2 + 4 + Math.sin(performance.now() / 500) * 5, 2); } // entre le niveau et DÉCOLLAGE
    drawEffects();
    if (inRun) drawWarpFront();
    fx.setTransform(1, 0, 0, 1, 0, 0);
    if (hudOn) drawHUDPixels();

    // 2. Assemblage : agrandissement net, halo additif, trame
    compose();

    // 3. Textes et interface en pleine résolution
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    for (const f of floats) {
      ctx.globalAlpha = Math.min(1, f.life * 2);
      text(f.text, f.x, f.y, 13, f.color, 'center', '800');
    }
    ctx.globalAlpha = 1;
    if (damageFlash > 0) {
      ctx.fillStyle = `rgba(255,40,70,${damageFlash * 0.5})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (inRun) drawWarpOverlay();
    if (inRun && superFx.zero > 0) { // Zéro absolu : voile givré, bords blancs
      ctx.fillStyle = `rgba(170,230,255,${0.12 + 0.06 * Math.sin(performance.now() / 120)})`;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(230,250,255,0.7)'; ctx.lineWidth = 3; ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
    }
    if (inRun && superFx.nova > 0) { ctx.fillStyle = `rgba(255,235,190,${superFx.nova * 0.6})`; ctx.fillRect(0, 0, W, H); }

    if (state === 'title') drawTitle();
    else if (state === 'profiles') drawProfiles();
    else if (state === 'hub') drawHub();
    else if (state === 'hangar') drawHangar();
    else if (state === 'atelier') drawAtelier();
    else if (state === 'stats') drawStats();
    else if (state === 'difficulty') drawDifficulty();
    else if (state === 'models') drawModels();
    else if (state === 'briefing') drawBrief();
    else if (state === 'settings') {
      if (fromPause) drawHUD(); else drawTitle();
      drawSettingsScreen();
    }
    else {
      drawHUD();
      if (state === 'playing' && waveBanner > 0) {
        ctx.globalAlpha = Math.min(1, waveBanner);
        if ((wave - 1) % 10 === 0) {
          const hue = WORLD_HUES[(worldOf(wave) - 1) % WORLD_HUES.length];
          // Le nom du monde en grand (le HUD dit déjà « MONDE N »), sa ligne au format du sous-titre.
          const tl = worldTitleLines(WORLD_TITLES[worldOf(wave)] || 'MONDE ' + worldOf(wave));
          const big = Math.min(36, Math.floor((W - 24) / (Math.max(...tl.map((l) => l.length)) * 0.62)));
          tl.forEach((l, i) => text(l, W / 2, H * 0.38 + i * (big + 6), big, `hsl(${hue},90%,72%)`, 'center', '800'));
          let y = H * 0.38 + 34 + (tl.length - 1) * (big + 6);
          for (const l of bannerLines(WORLD_LINES[worldOf(wave)] || '', 13)) {
            text(l, W / 2, y, 13, `hsl(${hue},70%,80%)`, 'center', '800'); y += 17;
          }
          text('VAGUE ' + wave, W / 2, y + 12, 16, 'rgba(255,255,255,0.8)', 'center', '800');
        } else {
          text('VAGUE ' + wave, W / 2, H * 0.4, 30, '#ffffff', 'center', '800');
        }
        ctx.globalAlpha = 1;
      }
      if (state === 'playing' && bossWarning > 0) drawBossWarning();
      if (state === 'playing' && defeatBanner) drawDefeatBanner();
      if (state === 'playing' && ouro) { drawOuroBanner(); drawHzHud(); }
      if (state === 'playing' && fin) drawFin();
      if (state === 'levelup') drawLevelUp();
      if (state === 'paused') drawPause();
      if (state === 'gameover' && lastRun && debriefWait <= 0) {
        drawGameover();
        if (diffOffer && gameoverDelay <= 0) drawOffer();
      }
    }

    if (toast) {
      ctx.globalAlpha = Math.min(1, toast.t * 2);
      const tw = Math.min(W - 40, wrap(toast.text, W - 60, 13, '600').length > 1 ? W - 40 : (setFont(13, '600'), ctx.measureText(toast.text).width + 32));
      roundRect(W / 2 - tw / 2, 8, tw, 36, 10);
      ctx.fillStyle = 'rgba(14,10,40,0.95)';
      ctx.fill();
      ctx.strokeStyle = NP.c; ctx.lineWidth = 1.5;
      ctx.stroke();
      text(toast.text, W / 2, 26, 13, '#ffffff', 'center', '600');
      ctx.globalAlpha = 1;
    }
    if (skinSide) drawSkinSide();
    if (urlTest.fps) drawFps();
  }
  // Debug : skins d'un modèle côte à côte (base à gauche), par-dessus l'écran en cours (debug.skinSide).
  function drawSkinSide() {
    const list = SKINS.filter((s) => s.model === skinSide.model && skinAvailable(s.id)), y = skinSide.y * H, cw = W / list.length;
    ctx.fillStyle = 'rgba(5,6,15,0.85)';
    ctx.fillRect(0, y - 70, W, 150);
    list.forEach((sk, i) => {
      const x = cw * (i + 0.5);
      paintModel(sk.model, x, y, skinSide.u, 2, false, 1, sk);
      text(sk.name, x, y + 64, 13, sk.color, 'center', '800');
    });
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
    trackFrame(now - last);
    if (urlTest.fps) trackFps(now - last);
    const dt = Math.min(1 / 30, (now - last) / 1000);
    last = now;
    for (let k = 0; k < turbo; k++) update(dt); // turbo > 1 : banc d'essai seulement
    render();
    requestAnimationFrame(frame);
  }

  // Pilote d'essai, pour tester sur téléphone sans console : adresse terminée par ?essai=min ou ?essai=max.
  // Crée (ou reprend) le pilote « Essai min » / « Essai max » : tous les modèles débloqués, améliorations du hangar
  // toutes à 0 (min) ou toutes au maximum avec le boss IV vaincu par chaque modèle (max). Remis à zéro à chaque ouverture du lien.
  (function essai() {
    let mode = null;
    try { mode = new URLSearchParams(location.search).get('essai'); } catch (e) { return; }
    if (mode !== 'min' && mode !== 'max') return;
    const name = 'Essai ' + mode;
    let p = profiles.list.find((q) => q.name === name);
    if (!p) {
      if (profiles.list.length >= MAX_PROFILES) return;
      p = { id: 'p' + profiles.next++, name, color: mode === 'max' ? 1 : 0, created: new Date().toISOString() };
      profiles.list.push(p);
    }
    selectProfile(p.id);
    const meta = {};
    for (const m of META) meta[m.id] = m.tab === 'unlock' ? 1 : mode === 'max' ? m.costs.length : 0;
    save.meta = meta;
    save.ship = shipFrom({ ship: Object.fromEntries(MODELS.map((md) => [md.id, meta])) });
    for (const id of GEAR) delete save.meta[id];
    save.mbeat = mode === 'max' ? Object.fromEntries(MODELS.map((m) => [m.id, true])) : {};
    writeSave();
    state = 'title';
  })();
  resize();
  refreshProfileInfo();
  if (state === 'profiles' && activeProfile() && readResume()) resumeRun(); // l'appli a été tuée en pleine partie : on y retourne, en pause
  if (document.fonts) ['16px "Press Start 2P"', '16px "Jersey 10"'].forEach((f) => document.fonts.load(f).catch(() => {}));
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
    // Outils de test : nebuleuse.debug.grant('second', 'foudre', 'E', 4), nebuleuse.debug.wave(8)
    debug: {
      // grant('canon', 'glace', 'R', 3) pour une catégorie, grant('rate', 2) pour un module, grant('hiver') pour un talent ou une réaction
      grant(id, a, b, c) {
        if (!player) return;
        if (CAT_BY_ID[id] && FAM_BY_ID[a]) player.slots[id] = { fam: a, rar: Math.max(0, RARITIES.findIndex((r) => r.id === b)), lvl: clamp(c || 1, 1, SLOT_MAX) };
        else if (MODULE_BY_ID[id]) player.powers[id] = Math.min(MODULE_BY_ID[id].max, lvl(id) + (a || 1));
        else if (BONUS_BY_ID[id]) player.talents[id] = true;
        applyPowers();
        player.shieldCharges = player.shieldLvl;
        return buildSummary(buildRecord());
      },
      // Icône d'un pouvoir en image (maquettes) : icon('flame', '#ff9a1e')
      icon(id, color) { const c = powerIcon(id, color); return c && c.toDataURL(); },
      // Propose un tirage tout de suite (test des cartes).
      levelUp() { if (player && state === 'playing') { pendingLevelUps += 1; } },
      // Tir ennemi de test (boucliers et drones) : shoot(180, 300, 0, 200)
      shoot(x, y, vx = 0, vy = 200) { enemyBullets.push({ x, y, vx, vy, r: 5, source: 'Test' }); return enemyBullets.length; },
      bullets: () => enemyBullets.filter((b) => !b.dead).map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), slowed: b.slowed })),
      drones: () => player && player.drones.map((o) => ({ x: Math.round(o.x), y: Math.round(o.y), mode: o.mode })),
      hurt() { if (player) { player.inv = 0; const g = godMode; godMode = false; damagePlayer('Test'); godMode = g; } },
      draft: () => choices.map(cardKey),
      fx: () => ({ beams: beams.length, fields: fields.length, lines: lines.length, stasis, frozen: enemies.filter((e) => e.frozen > 0).length, fissured: enemies.filter((e) => e.fis > 0).length, burning: enemies.filter((e) => e.burn > 0).length }),
      // Pose Brûlure (sans dégâts) et Fissure sur tous les ennemis, pour voir les signaux : afflict(2, 5)
      afflict(burn = 2, fis = 5) { for (const e of enemies) if (!e.dead) { if (burn) { e.burn = burn; e.burnDps = 0; } if (fis) { e.fis = fis; e.fisT = 3; } } },
      setChoices(list) { choices = list; },
      // Super-pouvoir : remplir la jauge (0 à 1), le libérer, état ; compteurs de doubles taps.
      superFill(f = 1) { if (player) { player.superG = f; player.superFull = f >= 1; } },
      superGo: () => triggerSuper(),
      superState: () => player && { id: player.superId, g: Math.round(player.superG * 100) / 100, fx: { ...superFx }, off: Object.keys(player.bonusOff) },
      taps: () => ({ ...tapStats }),
      duoFx: () => ({ vapors: vapors.length, fireCols: fireCols.length, fields: fields.length }),
      // Texte d'une carte et nombre de lignes qu'il prend (pour vérifier que tout tient) ; c comme dans setChoices.
      cardText(c) {
        const r = cardRect(0), ib = Math.min(56, r.h - 16), tw = r.w - 34 - ib, v = cardView(c);
        return { desc: v.desc, lines: richWrap(v.desc, tw, 13).length, max: Math.floor((r.h - 6 - (v.sub ? 56 : 44) + 8) / CARD_LH) };
      },
      // Bandeaux de monde et de boss, lignes telles qu'affichées (pour vérifier que tout tient).
      banners: () => ({
        worlds: Object.keys(WORLD_TITLES).map((w) => ({ w: +w, title: WORLD_TITLES[w], lines: bannerLines(WORLD_LINES[w] || '', 13) })),
        bosses: Object.keys(BOSS_LINES).map((p) => ({ p, name: (BOSS_NAMES[p] || ENEMY.boss).name, lines: bannerLines(BOSS_LINES[p], 14) })),
        defeat: defeatBanner && { ...defeatBanner },
      }),
      wave(n) { if (player) { defeatBanner = null; clearThreats(); enemies = []; enemyBullets = []; hazards = []; bossFx = []; wrecks = []; eggClusters = []; wasps = []; rockWarnings = []; ribs = []; schools = []; activeBoss = null; bossFight = null; bossWarning = 0; warp = null; ouro = null; startWave(n); } },
      // Passage vers un monde (2 ou 3), comme après le boss du monde précédent : warp(3)
      warp(to = 2) { if (player) { this.wave((to - 1) * 10); bossWarning = 0; spawnQueue = []; startWarp(to); } },
      warpState: () => warp && { phase: warp.phase, t: Math.round(warp.t * 100) / 100, speed: Math.round(warp.speed * 100) / 100, jaw: Math.round(warp.jaw * 100) / 100, black: Math.round(warp.black * 100) / 100 },
      state: () => state,
      enemies: () => enemies.filter((e) => !e.dead).map((e) => e.type + (e.armored ? '+' : '') + (e.guarded ? '*' : '')),
      enemyPos: () => enemies.filter((e) => !e.dead && !e.hidden).map((e) => ({ type: e.type, x: Math.round(e.x), y: Math.round(e.y) })),
      music: () => ({
        current: activeTrack(),
        ...Object.fromEntries(Object.entries(tracks).map(([k, t]) => [k, { ready: t.ready, playing: !!t.el && !t.el.paused, gain: t.gain ? Math.round(t.gain.gain.value * 100) / 100 : null }])),
        master: audio.music ? Math.round(audio.music.gain.value * 100) / 100 : null,
      }),
      boss: () => activeBoss && { kind: activeBoss.type, pattern: activeBoss.pattern, phase: activeBoss.phase, y: Math.round(activeBoss.y), entered: !!activeBoss.entered, hzP: hazards.map((h) => (h.warn > 0 ? 1 - h.warn / h.warnMax : -1 - (h.fireMax - h.fire))), x: Math.round(activeBoss.x), hz: hazards.map((h) => (h.warn > 0 ? 'warn' : 'fire')).join(','), escorts: enemies.filter((x) => x.type === 'escort' && !x.dead).length, hp: Math.round(activeBoss.hp), maxHp: activeBoss.maxHp },
      player: () => player && { x: Math.round(player.x), y: Math.round(player.y), hp: player.hp, maxHp: player.maxHp, shield: player.shieldCharges, wave },
      credits(n) { save.credits += n; writeSave(); },
      // bwins(boss, modèle, n) : victoires sur 'eclipse' ou 'alveoles' (déblocage des modèles) ; débloque ce qui doit l'être
      bwins(boss, model, n) { if (boss) { save.bwins[boss] = { ...save.bwins[boss], [model]: n }; checkUnlocks(); writeSave(); } return { bwins: save.bwins, owned: ownedModels().map((m) => m.id) }; },
      // rush(n, t) : Adrénaline de Trompe-la-mort à +n %, t secondes après le dernier frôlement (jauge du HUD)
      rush(n, t = 0) { if (player && n != null) { player.rush = n; player.rushT = t; } return player && { rush: player.rush, depuis: player.rushT }; },
      // wingsDown() : abat tous les ailiers de l'Hydre (ils reviennent un par un) ; rend le nombre d'ailiers en vol
      wingsDown() { if (player) player.wings.forEach((w, i) => { w.down = wingBack(metaLvl('ailiers')); w.downAt = runTime + i * 1e-3; }); return player && player.wings.filter((w) => !(w.down > 0)).length; },
      // niveau d'une ligne du hangar ; équipement : modèle (sinon celui de la page du hangar ou de la partie)
      meta(id, n, model) { if (id) { setMetaLvl(id, n, model); writeSave(); } return { ...save.meta, ship: save.ship }; },
      // Change d'écran sans passer par les menus : screen('hangar', 'froleur', 'tactic') ouvre le hangar sur la page
      // du Frôleur (ou sur l'onglet Tactique) ; screen('title'). Rend l'état du hangar.
      screen(name, model, tab) {
        if (name === 'hub') return this.hub(model);
        if (name === 'hangar') { // salle du hangar : Atelier mécanique (onglet 'ship') ou Salle tactique ('tactic')
          openRoom(tab === 'tactic' ? 'tactic' : 'ship');
          if (MODEL_BY_ID[model]) hangarModel = model;
        } else if (name === 'atelier') { // screen('atelier', modèle, skin) : atelier peinture sur ce skin
          openAtelier(MODEL_BY_ID[model] ? model : save.model, tab);
        } else if (name === 'stats') return this.statsMock(model);
        else if (name) state = name;
        if (state === 'atelier') {
          const K = atelierLayout(), sk = SKIN_BY_ID[atelierSkin];
          return { state, model: atelierModel, skin: atelierSkin, list: atelierList(atelierModel).map((x) => x.id), etat: skinState(sk),
            armed: buyArmed, credits: save.credits, prev: K.prev, next: K.next, act: K.act, back: K.back, close: K.close, stage: K.stage,
            tabs: K.tabs.map((t) => ({ ...t, own: modelOwned(t.id) })) };
        }
        if (state !== 'hangar') return { state };
        const L = hangarLayout(); // zones à toucher (rangées : id de la ligne et bouton d'achat)
        return { state, hangarTab, hangarModel, own: modelOwned(hangarModel), credits: save.credits,
          prev: L.prev, next: L.next, unlock: L.unlock, ship: L.ship, close: L.close, back: L.back,
          rows: L.rows.map((r) => ({ id: r.item.id, lvl: metaLvl(r.item.id), y: Math.round(r.y), h: Math.round(r.h), btn: r.btn })) };
      },
      // Journal de bord : journal() rend les chiffres du pilote en cours (ceux de l'écran) ; statsMock(données) ouvre l'écran
      // avec des données fictives (voir statsLayout) ;
      // statsMock('debutant') : 3 parties, un modèle, un boss rencontré. Rend les zones à toucher.
      journal: () => hubStats(),
      statsMock(data) {
        const full = { pilot: 'Comète', runs: 147, time: 33120, far: 34,
          models: { intercepteur: 58, escadrille: 29, froleur: 13 }, skins: { intercepteur: 'fusee', escadrille: 'oies' },
          bosses: { laser: [94, 6], barrage: [80, 14], toile: [61, 11], eclipse: [38, 17], charge: [24, 6], alveoles: [9, 9] },
          weapons: { canon: { plasma: [52, 74], glace: [18, 60], foudre: [21, 58], laser: [9, 49] },
            second: { plasma: [12, 40], glace: [30, 44], foudre: [27, 39], laser: [8, 31] },
            shield: { plasma: [6, 35], glace: [14, 36], foudre: [9, 33], laser: [33, 41] },
            escort: { plasma: [11, 38], glace: [7, 34], foudre: [22, 37], laser: [15, 36] } } };
        const rookie = { pilot: 'Bleu', runs: 3, time: 840, far: 6, models: { intercepteur: 3 },
          bosses: { laser: [1, 2] }, weapons: { canon: { plasma: [2, 3], laser: [1, 2] }, second: { glace: [1, 1] } } };
        const p = activeProfile();
        const d = data === 'debutant' ? rookie : { ...full, ...(data || {}) };
        openStats({ color: p ? profileColor(p) : '#4de8ff', ...d });
        const L = statsLayout();
        return { state, H, close: L.close, back: L.back, end: Math.round(L.end), tiles: L.tiles, boss: L.boss, arms: L.arms };
      },
      // Hub du hangar : hub(porte) ouvre le couloir sur une porte (indice ou id : 'meca', 'tactic', 'paint',
      // 'journal') ; rend la porte, les zones à toucher, les départs en cours dans la baie, la saison et le skin à la une.
      hub(door) {
        if (door != null) { const i = typeof door === 'number' ? hubMod(door) : HUB_DOORS.findIndex((d) => d.id === door); if (i >= 0) hubDoor = i; }
        if (door != null || state !== 'hub') openHangar();
        const L = hubLayout(), pr = skinPromo();
        return { state, door: HUB_DOORS[hubIdx()].id, doors: HUB_DOORS.map((d) => d.id), hit: L.hit, prev: L.prev, next: L.next, play: L.play, back: L.back, bay: L.bay,
          flights: hubBay ? hubBay.flights.map((f) => f.kind + ':' + f.id) : [], season: hubSeason(), promo: pr && pr.id, H,
          une: pr && HUB_DOORS[hubIdx()].id === 'paint' ? hubUneRect(L) : null, promoModel: pr && pr.model, model: save.model,
          pos: Math.round(hubPos * 100) / 100, planet: Math.round(planetPhase(performance.now() / 1000) * 100) / 100,
          nb: [HUB_DOORS[hubMod(hubDoor - 1)].id, HUB_DOORS[hubMod(hubDoor + 1)].id] };
      },
      // Carrousel figé en cours de glissement (captures) : hubSlide(p) fige la position p (ex. 3.5 : entre le journal
      // et l'atelier mécanique, en passant par la boucle) ; hubSlide() relâche, le carrousel se recale sur sa porte.
      hubSlide(p) {
        if (p == null) { if (hubDrag && hubDrag.id === -1) hubDrag = null; return Math.round(hubPos * 100) / 100; }
        hubDrag = { id: -1, sx: 0, sy: 0, dx: 0, zone: false }; hubPos = +p; return hubPos;
      },
      // Planète de la baie : planet('jour' | 'nuit' | phase de 0 à 1) la tourne tout de suite sur cette face ; planet() rend la phase.
      // Parts de la carte de la planète : terre (le reste est mer) et nuages.
      planetMix() { const T = planetTexture(); return { terre: Math.round(T.land * 100), mer: Math.round((1 - T.land) * 100), nuages: Math.round(T.clouds * 100) }; },
      // Soleil de la baie : hubSun(degrés) le place autour de la planète (0 : derrière nous, face de jour ; 180 : derrière
      // elle ; 160 : à sa gauche, 200 : à sa droite) ; hubSun() rend l'angle.
      hubSun(deg) {
        const now = performance.now() / 1000;
        if (deg != null) sunShift += deg / 360 - sunAngle(now) / (Math.PI * 2);
        return Math.round(((sunAngle(now) / (Math.PI * 2) % 1 + 1) % 1) * 360);
      },
      planet(f) {
        if (f === 'jour' || f === 'nuit') this.hubSun(f === 'jour' ? 0 : 200); // le jour suit le soleil
        else if (f != null) planetShift += +f - planetPhase(performance.now() / 1000);
        return Math.round(planetPhase(performance.now() / 1000) * 1000) / 1000;
      },
      // Attaque de la base : hubRaid() en lance une tout de suite (monde tiré comme d'habitude) ; hubRaid(2) force le monde,
      // hubRaid('nautile') l'ennemi,
      // hubRaid(null, 'haut' | 'bas' | 'gauche' | 'droite', modèle ou skin) le bord d'entrée et le vaisseau ;
      // hubRaid('figer') / hubRaid('reprendre') fige l'attaque en cours (captures) ; rend l'attaque en cours (monde, ennemi, PV, abattu, vaisseau) et le délai avant la suivante.
      hubRaid(force, side, model) {
        if (state !== 'hub') openHangar();
        if (force === 'figer' || force === 'reprendre') { (hubBay || initHubBay()).raidHold = force === 'figer'; force = undefined; }
        if (force !== undefined) startRaid(force === true || force === null ? undefined : force, side, model);
        const B = hubBay || initHubBay(), R = B.raid;
        return { raid: R && { world: R.world, enemy: R.e.type + (R.e.armored ? ':' + R.e.armored : ''), hp: R.e.hp, flash: R.e.flash > 0, killed: R.killed, model: R.ship.model, skin: R.ship.sk.id, locked: !raidUnlocked(R.ship.sk),
          side: R.side, t: Math.round(R.t * 100) / 100,
          overPlanet: (() => { const r = hubLayout().bay, pl = planetPlace(r); return Math.hypot(r.x + R.e.x * RAID_K - pl.x, r.y + R.e.y * RAID_K - pl.y) < pl.R * 0.8; })(), run: Math.round(R.s / R.len * 100) / 100, e: [Math.round(R.e.x), Math.round(R.e.y)], ship: [Math.round(R.ship.x), Math.round(R.ship.y)], VW: Math.round(R.VW), VH: Math.round(R.VH) }, next: Math.round(B.raidIn * 10) / 10 };
      },
      // Tire n mondes d'attaque pour le pilote en cours : fréquences en %, mondes permis, vague atteinte ; skins : fréquence de chaque skin du vaisseau qui défend (locked : pas encore débloqué ; ensemble, ils sortent 2 fois moins qu'un skin débloqué).
      raidOdds(n = 10000) {
        const c = {}; for (let i = 0; i < n; i++) { const w = raidWorld(); c[w] = (c[w] || 0) + 1; }
        const freq = {}; for (const k of Object.keys(c)) freq[k] = Math.round(c[k] / n * 1000) / 10;
        const sc = {}; for (let i = 0; i < n; i++) { const id = raidSkin().id; sc[id] = (sc[id] || 0) + 1; }
        const skins = Object.fromEntries(Object.keys(sc).map((id) => [id, { pct: Math.round(sc[id] / n * 1000) / 10, locked: !raidUnlocked(SKIN_BY_ID[id]) }]));
        return { pilot: activeProfile() && activeProfile().name, reached: save.reached, worlds: raidWorlds(), freq, skins };
      },
      // Passage forcé du traîneau dans la baie : hubFlight('traineau'), en vidant ceux en cours (et l'attaque).
      hubFlight(kind = 'traineau') { if (!hubBay) initHubBay(); hubBay.flights = []; spawnHubFlight(kind); return hubBay.flights.map((f) => f.kind); },
      // État du hub et des salles (tests) : pilote, saison, date (forcée ?), écran, porte en face, zones de l'écran de départ, crédits,
      // salle, modèle et skin regardés.
      hubState: () => ({ pilot: activeProfile() ? activeProfile().name : null, season: hubSeason(), date: today().toISOString().slice(0, 10), forced: !!debugDate,
        state, H, door: HUB_DOORS[hubIdx()].id, title: titleButtons(), credits: save.credits, hangarTab, hangarModel, atelierModel, atelierSkin }),
      reset() { save = saveFrom({ diff: save.diff }, []); writeSave(); },
      reached(n) { if (n != null) { save.reached = n; writeSave(); } return save.reached; },
      // beat(modèle, oui) : ce modèle a-t-il vaincu le boss de la vague 40 (dernier niveau des améliorations du vaisseau) ?
      beat(id, v = true) { if (id) { save.mbeat = { ...save.mbeat, [id]: !!v }; writeSave(); if (player) applyPowers(); } return save.mbeat; },
      god(on = true) { godMode = on; },
      // Reprise de partie : resume() rend la partie écrite (vague, PV, échange en attente, essais) ; resume('cacher') fait comme
      // l'arrière-plan (PV reportés) ; resume('oublier') l'efface ; resume('reprendre') la relance comme au démarrage de l'appli.
      resume(what) {
        if (what === 'cacher') saveResumeHp();
        else if (what === 'oublier') pstore.set('resume', null);
        else if (what === 'reprendre') resumeRun();
        const r = readResume();
        return r && { wave: r.wave, hp: r.player.hp, level: r.player.level, exchange: r.exchange, tries: r.tries, diff: r.diff, model: r.player.model,
          slots: Object.fromEntries(Object.entries(r.player.slots).filter(([, x]) => x).map(([k, x]) => [k, x.fam + ' ' + x.lvl])), version: r.version };
      },
      // Niveau de difficulté (1 à 3), appliqué tout de suite ; surcharge forcée du boss en cours ; fin de partie de test.
      diff(n) { if (n) { save.diff = n; writeSave(); runDiff = DIFFS[n]; } return { diff: save.diff, run: runDiff.n, ...save.dstats, offer: diffOffer }; },
      surcharge() { if (activeBoss && !activeBoss.over) startSurcharge(activeBoss); return activeBoss && { over: !!activeBoss.over, regen: activeBoss.regen }; },
      // Monde 3 : épave immédiate (kind parmi WRECK_KINDS, sinon au hasard), amas d'œufs d'agitation motion (0 à 1),
      // et état du décor (épaves, amas avec leur agitation, apparitions encore prévues dans la vague).
      wreck: (kind, y = 60, x = null) => { spawnWreck(kind, y, x); return wrecks.length; },
      eggs: (motion = 0, y = 80, x = null) => { spawnEggs(motion, y, x); return eggClusters.length; },
      fleshStep(dt = 1 / 30) { nebula.y += 10 * dt; updateFlesh(dt); }, // fait avancer le seul décor du monde 3 (avec hold() : écran figé)
      flesh: () => ({ wrecks: wrecks.map((w) => w.kind), wasps: wasps.map((w) => [Math.round(w.x * 2), Math.round(w.y * 2)]), eggs: eggClusters.map((k) => Math.round(k.motion * 100) / 100), plan: fleshPlan.map((p) => (p.wreck ? 'épave' : 'œufs ' + Math.round(p.motion * 100) / 100)) }),
      bossFx: () => ({ fx: bossFx.map((f) => f.kind), pos: bossFx.map((f) => [Math.round(f.x), Math.round(f.y), Math.round(f.t * 10) / 10]), pinces: enemies.filter((e) => e.type === 'pince' && !e.dead).length, remoras: enemies.filter((e) => e.type === 'remora' && !e.dead).length, guarded: !!(activeBoss && activeBoss.guarded), eggs: hazards.filter((h) => h.eggs).length, nova: enemyBullets.filter((b) => b.nova && !b.dead).length }),
      end(beta = false) { if (player && state === 'playing') endRun(beta ? BETA_CAUSE : 'Test'); },
      bossHp(f) { if (activeBoss) activeBoss.hp = activeBoss.maxHp * f; },
      sondeHp(f) { for (const e of enemies) if (e.type === 'sonde' && !e.dead) e.hp = e.maxHp * f; },
      killSondes() { for (const e of enemies) if (e.type === 'sonde' && !e.dead) killEnemy(e); },
      sondes: () => enemies.filter((e) => e.type === 'sonde' && !e.dead).map((e) => ({ phase: e.phase, x: Math.round(e.x), y: Math.round(e.y), hp: Math.round(e.hp), maxHp: e.maxHp, hidden: !!e.hidden })),
      hazards: () => hazards.map((h) => ({ kind: h.kind, warn: Math.round(h.warn * 100) / 100 })), // zones annoncées en cours
      quality(q) { if (q != null) perf.quality = q; return perf.quality; },
      // Torchère (boss du monde 4) : bossTest('torchere') ; torch() : son état ; torchKill('grue'|'decoupe'|'raffinerie') : détruit un module
      torch: () => { const e = activeBoss; if (!e || e.pattern !== 'torchere') return null; return { tst: e.tst, form: e.form, beast: Math.round(torchBeast(e) * 100) + ' %', kills: e.kills4, hp: Math.round(e.hp), maxHp: e.maxHp, floor: Math.round(e.floor || 0), guarded: !!e.guarded, atk: e.atk && { kind: e.atk.kind, T: Math.round(e.atk.T * 10) / 10 }, pump: e.pump && { er: e.pump.er, T: Math.round(e.pump.T * 10) / 10, on: !!e.pump.on }, mods: mods4(e).map((m) => ({ kind: m.kind, x: Math.round(m.x), y: Math.round(m.y), out: num(m.out), hp: Math.round(m.hp), away: !!m.away, hidden: !!m.hidden, over: !!m.over4 })), ice: enemies.filter((o) => o.float && !o.dead).length, bubs: (e.bubs || []).length }; },
      torchKill(kind) { const m = activeBoss && mods4(activeBoss).find((o) => o.kind === kind && !o.away); if (m) killEnemy(m); return !!m; },
      // Combat direct contre un boss : nebuleuse.debug.bossTest('toile' | 'eclipse' | 'charge' | 'alveoles' | 'laser' | 'barrage')
      bossTest(pattern) {
        this.start();
        testPattern = pattern;
        const slot = Object.entries(BOSS_PATTERNS).flatMap(([k, m]) => Object.entries(m).map(([i, p]) => ({ k, i: +i, p }))).find((x) => x.p === pattern);
        this.wave(!slot ? 15 : slot.k === 'boss' ? slot.i * 10 : slot.i * 10 - 5);
        bossWarning = 0.01;
      },
      // Partie de test sans passer par les menus (pilote « Test » créé au besoin, sans gain d'XP).
      start(fresh = false) {
        if (!activeProfile()) { const id = 'p' + profiles.next++; profiles.list.push({ id, name: 'Test', color: 0, created: new Date().toISOString() }); writeProfiles(); selectProfile(id); }
        if (!player || state !== 'playing' || fresh) newRun();
        pendingLevelUps = 0; player.xpMult = 0; testPattern = null;
      },
      hold(on = true) { debugHold = on; },
      // Modèles (v2.9) : model('froleur', 3) achète le modèle, met sa ligne au niveau 3 et le choisit pour la prochaine partie
      // (start(true) ensuite) ; model() lit l'état du modèle de la partie en cours.
      model(id, line) {
        if (id) {
          const m = MODEL_BY_ID[id];
          if (m.unlock) save.meta[m.unlock] = 1;
          if (line != null) save.meta[m.line] = line;
          save.model = id; writeSave();
        }
        return player && { model: player.model, r: player.r, rush: player.rush, grazes: player.grazes, dmgMult: num(player.dmgMult),
          wings: player.wings.map((w) => ({ x: Math.round(w.x), y: Math.round(w.y), k: num(w.k), down: num(w.down) })),
          wingsUp: player.wings.filter((w) => !(w.down > 0)).length, wingsLost: player.wingsLost || 0, spread: num(player.wSpread ?? 1), honor: save.honor, runHonor, creditMult: num(creditMult) };
      },
      // Écran « Modèle » : models('froleur', ['intercepteur', 'froleur'], 'intercepteur') achète les modèles listés
      // (et seulement eux), met le premier à l'honneur, le dernier en « dernier choix », puis ouvre l'écran (Retour : titre).
      models(honor = 'intercepteur', own = MODELS.map((m) => m.id), last = null, line = null) {
        if (!activeProfile()) { const id = 'p' + profiles.next++; profiles.list.push({ id, name: 'Test', color: 0, created: new Date().toISOString() }); writeProfiles(); selectProfile(id); }
        for (const m of MODELS) if (m.unlock) save.meta[m.unlock] = own.includes(m.id) ? 1 : 0;
        save.honor = honor;
        if (line != null) save.honorLine = line;
        if (last) save.model = last;
        writeSave();
        state = 'title';
        openModels();
        return { honor: save.honor, line: save.honorLine, text: honorText(), lines: honorWrap(), model: save.model, owned: ownedModels().map((m) => m.id),
          toggles: modelsLayout().cards.map((c) => c.tog && { id: c.m.id, x: c.tog.x + c.tog.w / 2, y: c.tog.y + c.tog.h / 2 }) };
      },
      // Skins : skin('raie') donne le skin, l'équipe sur son modèle et choisit ce modèle (start(true) ensuite) ; skin('raie', true)
      // le met aussi tout de suite sur la partie en cours ; skin() rend l'état (possédés, équipés, skin de la partie, crédits).
      skinModel: (id) => (SKIN_BY_ID[id] ? SKIN_BY_ID[id].model : null), // modèle d'un skin
      skin(id, now = false) {
        if (id) {
          const sk = SKIN_BY_ID[id];
          if (!sk) return null;
          if (!activeProfile()) { const pid = 'p' + profiles.next++; profiles.list.push({ id: pid, name: 'Test', color: 0, created: new Date().toISOString() }); writeProfiles(); selectProfile(pid); }
          const m = MODEL_BY_ID[sk.model];
          if (m.unlock) save.meta[m.unlock] = 1;
          if (sk.get === 'event') save.skinOn = { ...save.skinOn, [sk.model]: id }; // choisi même hors période (il ne s'applique pas)
          else { if (!skinOwned(id)) save.skins = [...save.skins, id]; equipSkin(id); }
          save.model = sk.model; writeSave();
          if (now && player && player.model === sk.model) player.skin = id;
        }
        return { owned: SKINS.filter((s) => skinOwned(s.id)).map((s) => s.id), on: Object.fromEntries(MODELS.map((m) => [m.id, skinOf(m.id).id])),
          chosen: { ...save.skinOn }, shown: SKINS.filter((s) => skinAvailable(s.id)).map((s) => s.id), run: player ? player.skin : null, credits: save.credits };
      },
      // date('2026-11-15') : date forcée pour les skins d'événement (lue au décollage, comme la vraie) ; date() : vraie date.
      date(d) { debugDate = d || null; return { date: today().toISOString().slice(0, 10), events: SKINS.filter((s) => s.get === 'event').map((s) => ({ id: s.id, now: skinAvailable(s.id) })) }; },
      buySkin: (id) => buySkin(id), equipSkin: (id) => equipSkin(id), // achat (rend { ok, why }) et équipement, sans interface
      // skinSide('escadrille') : tous les skins du modèle côte à côte par-dessus l'écran (y : part de la hauteur, u : taille
      // d'un pixel du sprite) ; skinSide() l'enlève.
      skinSide(model, y = 0.3, u = 4) { skinSide = MODEL_BY_ID[model] ? { model, y, u } : null; return skinSide; },
      planetT(t) { nebula.planetT = t; }, // fond du monde 2 : avance la descente de la planète
      // Maquette du monde 4 : variante du trou noir ('A' en face de la géante, 'B' au-dessus de son croissant)
      // et étape forcée (1 à 10 ; null = selon la vague). ring4('B', 9)
      // Vide l'écran (ennemis, tirs, effets) : captures du décor seul, avec hold().
      clear() { enemies = []; enemyBullets = []; bullets = []; particles = []; gems = []; missiles = []; rings = []; pops = []; waveBanner = 0; },
      // Monde 4 (prototype) : apparition à la demande
      spawn4(type, x, y) {
        if (type === 'berger') return !!spawnBerger();
        if (type === 'ice') { spawnIceGroup(); return true; }
        if (type === 'big' || type === 'small' || type === 'mid') return !!spawnIce(type, x ?? rand(30, W - 30), y ?? -20);
        return !!spawnEnemy(type, x, y);
      },
      // Banc d'équilibrage : bench(true) remet les compteurs à zéro (avec pilote automatique), bench() les lit.
      bench(reset, auto = true) { if (reset) bench = newBench(auto); return bench && { ...bench, wave, queue: spawnQueue.length, alive: enemies.filter((e) => !e.dead).length, state }; },
      benchOff() { bench = null; turbo = 1; },
      turbo(k = 1) { turbo = clamp(Math.round(k), 1, 8); return turbo; },
      calm() { spawnQueue = [{ type: 'ice', delay: 1e9 }]; spawnTimer = 1e9; return true; }, // gèle la file d'apparition de la vague
      w4() { return enemies.filter((o) => o.def.world === 4 && o.type !== 'glacon' && !o.dead).map((o) => ({ type: o.type, x: Math.round(o.x), y: Math.round(o.y), hp: Math.round(o.hp), maxHp: Math.round(o.maxHp), swell: o.swell, aim: o.aim, hold: o.hold, path: o.path ? o.path.length : 0 })); },
      kill4(type, size) { const e = enemies.find((o) => o.type === type && !o.dead && (!size || o.size === size)); if (e) killEnemy(e); return !!e; },
      gaz4() { return enemyBullets.filter((b) => b.kind === 'gaz').length; },
      fronde() { return { shots: enemyBullets.filter((b) => b.grav).map((b) => [Math.round(b.x), Math.round(b.y)]), aims: enemies.filter((o) => o.type === 'frondeur' && o.target).map((o) => o.target.map(Math.round)), bh: bh4World().map(Math.round) }; },
      ice4() { return enemies.filter((o) => o.type === 'glacon' && !o.dead).map((o) => ({ size: o.size, x: Math.round(o.x), y: Math.round(o.y), vx: Math.round(o.vx), vy: Math.round(o.vy), herd: !!o.herd })); },
      // Passage vers le monde 5 (la géante avalée) : comme après la Torchère, depuis la vague 40 ; la partie finit ensuite (fin de la bêta)
      passage5() { if (!player) return null; startWave(BETA_LAST_WAVE); clearThreats(); enemies = []; enemyBullets = []; hazards = []; bossFx = []; spawnQueue = []; bossWarning = 0; activeBoss = null; bossFight = null; waveBanner = 0; setTrack('main', 5); startWarp(5); return { wave, phase: warp.phase }; },
      passage5State() {
        const w = warp, sw = w && w.sw, r = (v, k = 10) => Math.round(v * k) / k;
        return sw ? { phase: w.phase, t: r(sw.t, 100), tau: r(sw.tau, 100), flip: r(sw.flip, 100), x: r(player.x), y: r(player.y), perte: r(sw.L), v: r(sw.v), courant: r(sw.pull), poussee: r(sw.thrust), etoiles: r(sw.stars, 100),
          geante: r(sw.giant.Rp), horizon: r(sw.hr), cadre: sw.pan.slice(), grains: sw.grains.length, debris: sw.flow.length, state } : { warp: !!w, phase: w && w.phase, state };
      },
      // Passage figé à l'instant t (en secondes) : la simulation avance pas à pas jusque-là, puis s'arrête (hold) ; passage5At() relâche.
      // Ouroboros (monde 5) : ouro() saute à la fin du passage, le combat commence ; ouro('vite') : sans l'écran d'alerte ;
      // ouro() pendant le combat : son état (anneaux, écho en cours) ; ouroRing(k) : abat l'anneau k (0 à 3) ;
      // ouroEcho(monde, 0|1) : force l'écho d'un monde (boss 0, mini-boss 1) sur le premier anneau encore en vie.
      ouro(cmd) {
        if (cmd == null && ouro) return ouroState();
        if ((cmd === 'orbites' || cmd === 'aspiration') && ouro && !ouro.intro) { ouro.surT = 0; ouro.surge = null; ouro.preK = cmd === 'orbites' ? 1 : 0; ouro.pre = null; ouro.suck = null; ouro.orbit = null; return ouroState(); } // prochaine attaque avant l'onde laser
        if (!player) this.start(true);
        if (!ouro || ouro.e.dead) { this.passage5At(SW5.TITLE - 0.02); debugHold = false; for (let k = 0; k < 5 && wave !== OURO_WAVE; k++) update(1 / 60); }
        if (cmd === 'vite' && ouro && ouro.intro) ouroBite(true); // sans l'apparition
        return ouroState() || { wave, bossWarning };
      },
      music: () => ({ demandee: currentTrack, jouee: activeTrack(), chargees: Object.keys(tracks).filter((k) => tracks[k].el) }), // musique demandée, jouée (chargée), morceaux chargés
      // ouroHz() : saute à la forme 2 (dans l'horizon), en tuant les 4 anneaux ; ouroHz(st) : état ; ouroHz('coup') : touche la tête
      ouroHz(cmd) {
        if (!ouro) return null;
        if (cmd === 'coup' && ouro.hz) hzCoup();
        if (!ouro.hz && !cmd) { ouro.intro = null; if (!activeBoss) ouroBite(true); for (const n of ouro.rings) { n.st = 'echo'; } for (const n of ouro.rings) killEnemy(n); }
        const z = ouro.hz; return z && { st: z.st, t: Math.round(z.t * 10) / 10, side: z.side, coups: { ...z.coups }, vis: z.vis, player: [Math.round(player.x), Math.round(player.y)], gone: ouro.gone };
      },
      fin(phase) { // cinématique de fin : fin() saute au noir de la forme 2 ; fin('x') rend l'état ; fin('blanc') saute au trou blanc ; fin('generique') saute au générique, fin('gx') rend son état
        if (phase === 'x') return fin && { ph: fin.ph, t: Math.round(fin.t * 10) / 10, player: [Math.round(player.x), Math.round(player.y)], typed: fin.typed, msg: fin.msg, state, brief: brief && brief.msg, wins: save.ouroWins };
        if (fin && phase === 'generique') { fin.typed = [...fin.msg].length; finPhase('credits'); fin.cred = creditsStart(); return true; }
        if (phase === 'gx') return fin && fin.cred && { ph: fin.ph, y: Math.round(fin.cred.y), stop: Math.round(fin.cred.stop), out: fin.cred.out, shots: fin.cred.shots.length, rows: fin.cred.rows.map((r) => [r.c[r.c[0] === 'role' ? 2 : r.c[0] === 'fin' ? 3 : 1], Math.round(credY(fin.cred, r)), Math.round(r.a * 100) / 100]) };
        if (fin && phase === 'blanc') { fin.typed = [...fin.msg].length; finPhase('white'); return true; }
        const D = window.nebuleuse.debug;
        if (!ouro) D.ouro('vite');
        if (!ouro.hz) D.ouroHz();
        const z = ouro.hz; z.st = 'black'; z.t = HZ.BLACK - 0.05; z.side = 'bot'; z.sa = Math.PI; return true; // comme en vrai : après le miroir, vaisseau retourné
      },
      ouroRing(k = 0) { const n = ouro && ouro.rings[k]; if (!n || n.st === 'dead') return null; killEnemy(n); return ouroState(); },
      ouroEcho(world = 1, k = 0) {
        const o = ouro; if (!o) return null;
        const n = (o.echo && o.echo.ring) || o.rings.find((r) => r.st === 'live'); if (!n) return null;
        if (o.echo) ouroDismiss(o.echo.p);
        n.st = 'echo'; n.hp = n.maxHp = o.again; o.down = Math.max(o.down, world);
        o.echo = { ring: n, world, k, T: 0, age: 0, p: null }; o.appear = 1;
        ouroEchoSpawn(o.echo, OURO_ECHO[world][k]);
        return ouroState();
      },
      passage5At(t) {
        if (t == null) { debugHold = false; return this.passage5State(); }
        debugHold = false;
        if (!(warp && warp.sw) || warp.sw.t > t) this.passage5();
        for (let k = 0; k < 4000 && !(warp && warp.sw && warp.sw.t >= t) && state === 'playing'; k++) update(1 / 60);
        debugHold = true;
        return this.passage5State();
      },
      ring4(variant = 'B', stage = null) { ring4.variant = variant; ring4.stage = stage; ring4.key = ''; return { variant, stage }; },
      // Maquettes du boss du monde 4 : mockD(1|2, 'idle'|'p1'|'exit'|'p2'|'rage'|'mods') ; mockD() éteint
      // Maquettes v2.6.1 (menaces latérales du monde 4) : mockS(id, f, opts) ; opts : x, y (vaisseau), et réglages de la scène ; mockS() éteint
      // Prototypes v2.6.1 : menaces du monde 4 venues d'ailleurs que de devant. threat(id) une fois, threat(id, true) en boucle,
      // threat() arrête tout ; threatHits(true) remet le compteur de coups à zéro. Ids : 'collision' (Carambolage), 'comete'
      threat(id, loop = false) { if (!id) { clearThreats(); return true; } if (!THREAT_P[id]) return false; threatAuto = loop ? { id, cd: THREAT_P[id] } : threatAuto; startThreat(id); return true; },
      threatOpt(o = {}) { if (o.dive) cometDive = o.dive; return { dive: cometDive, plan: threatPlan.map((p) => p.id + '@' + p.t.toFixed(1)), counts: threatCounts(wave) }; }, // plongeon des comètes : 'mix' (par défaut) | 'dessous' | 'horsecran' ; plan de la vague
      threatHits(reset) { const n = threatHits; if (reset) threatHits = 0; return n; },
      threatIds: () => THREAT_IDS.slice(),
      mockS(id, f = 0.3, o = {}) { if (o.x != null) { player.x = o.x; player.y = o.y; } mockS = id ? { id, f, ...o } : null; setupMockS(); return !!mockS; },
      mockD(look, scene = 'idle') { mockD = look ? { look, scene, t0: performance.now() } : null; return mockD; }, // attaques animées : 'banquise', 'coupe', 'degazage', 'pompage', 'eruption', 'surcharge'
      move(x, y) { if (player) { player.x = clamp(x, player.r, W - player.r); if (y != null) player.y = y; } },
    },
  };

  // ?boss=torchere (&modele=…, &arme=…) : droit au boss pour tester la fluidité sur téléphone (voir urlTest).
  if (urlTest.boss) {
    const D = window.nebuleuse.debug;
    if (readResume()) { pstore.set('resume', null); D.start(true); } // une adresse de test passe avant une partie à reprendre (sinon on retombait sur la vague mémorisée)
    if (MODEL_BY_ID[urlTest.modele]) { D.start(); save.model = urlTest.modele; writeSave(); D.start(true); }
    if (urlTest.boss === 'ouroboros') D.ouro(); else D.bossTest(urlTest.boss); // ?boss=ouroboros ou #ouroboros : le passage fini, l'Ouroboros
    if (urlTest.fin) setTimeout(() => { D.ouro('vite'); D.ouroHz(); setTimeout(() => D.fin(), 200); }, 300); // #fin : droit à la cinématique de fin
    else if (urlTest.horizon) setTimeout(() => { D.ouro('vite'); D.ouroHz(); }, 300); // #horizon (ou &horizon) : droit à la forme 2, dans l'horizon
    if (!urlTest.vrai) D.god(true); // &vrai (ou #vrai : l'Ouroboros, vaisseau boosté) : le vrai combat, sans mode dieu
    if (FAM_BY_ID[urlTest.arme]) { D.grant('canon', urlTest.arme, 'E', 6); D.grant('second', urlTest.arme, 'E', 4); D.grant('escort', urlTest.arme, 'R', 4); }
    // &boost (ou #boost : l'Ouroboros) : vaisseau au maximum, les quatre emplacements de la famille (foudre sans &arme)
    // en épique niveau 6, Cadence, Puissance, Coque et Aimant au maximum, le talent et le super-pouvoir de la famille.
    if (urlTest.boost) {
      const f = FAM_BY_ID[urlTest.arme] ? urlTest.arme : 'foudre';
      for (const c of ['canon', 'second', 'shield', 'escort']) D.grant(c, f, 'E', SLOT_MAX);
      for (const m of MODULES) D.grant(m.id, m.max);
      for (const b of [...TALENTS, ...SUPERS]) if (b.fam === f) D.grant(b.id);
      player.hp = player.maxHp;
    }
  }
  // ?passage=5 ou #passage : le passage vers le monde 5, comme après la Torchère (voir urlTest).
  else if (urlTest.passage) {
    const D = window.nebuleuse.debug;
    if (readResume()) pstore.set('resume', null);
    D.start(); if (MODEL_BY_ID[urlTest.modele]) save.model = urlTest.modele; writeSave(); D.start(true);
    D.god(true); D.passage5();
  }
})();
