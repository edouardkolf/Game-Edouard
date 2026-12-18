// Tests de fumée : `node tests/smoke.js`
// Statique (cohérence des fichiers) puis navigateur sans interface (Playwright) :
// le jeu doit se charger, démarrer, traverser des vagues, des boss et des passages de monde sans erreur.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 1. Contrôles statiques
// ---------------------------------------------------------------------------
function staticChecks() {
  console.log('Contrôles statiques');
  const game = read('game.js');
  const sw = read('sw.js');
  const html = read('index.html');

  const version = (game.match(/const VERSION = '(v[\d.]+)'/) || [])[1];
  const cache = (sw.match(/const CACHE = 'nebuleuse-(v[\d.]+)'/) || [])[1];
  ok(version && version === cache, `VERSION de game.js (${version}) = CACHE de sw.js (${cache})`);

  const assets = [...sw.matchAll(/^\s+'\.\/([^']+)',?$/gm)].map((m) => m[1]).filter(Boolean);
  const missing = assets.filter((a) => !fs.existsSync(path.join(ROOT, a)));
  ok(missing.length === 0, `tous les ASSETS de sw.js existent${missing.length ? ' (manquants : ' + missing.join(', ') + ')' : ''}`);

  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  const unlisted = scripts.filter((s) => !assets.includes(s));
  ok(unlisted.length === 0, `tous les <script> d'index.html sont dans le cache hors-ligne${unlisted.length ? ' (absents : ' + unlisted.join(', ') + ')' : ''}`);

  // Doublons de déclaration au niveau de l'IIFE (typique après une fusion de branches).
  const names = {};
  for (const m of game.matchAll(/^ {2}(?:async )?function\s+([A-Za-z_$][\w$]*)/gm)) names[m[1]] = (names[m[1]] || 0) + 1;
  const dupes = Object.keys(names).filter((n) => names[n] > 1);
  ok(dupes.length === 0, `aucune fonction déclarée deux fois${dupes.length ? ' : ' + dupes.join(', ') : ''}`);
}

// ---------------------------------------------------------------------------
// 2. Serveur statique minimal
// ---------------------------------------------------------------------------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
function serve() {
  const server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---------------------------------------------------------------------------
// 3. Parcours dans le navigateur
// ---------------------------------------------------------------------------
async function browserChecks() {
  console.log('Navigateur');
  const server = await serve();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 780 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });

  const dbg = (expr) => page.evaluate(`(() => { const d = window.nebuleuse.debug; return ${expr}; })()`);
  const noErrors = (label) => ok(errors.length === 0, `${label}: aucune erreur JS${errors.length ? ' → ' + errors.slice(0, 3).join(' | ') : ''}`);

  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.nebuleuse && window.nebuleuse.debug, null, { timeout: 5000 });
    noErrors('chargement');

    // Partie de base
    await dbg('d.start()');
    await dbg('d.god(true)');
    ok((await dbg('d.state()')) === 'playing', 'debug.start() lance une partie (state = playing)');
    await sleep(2500);
    const p = await dbg('d.player()');
    ok(p && p.hp > 0 && p.wave === 1, 'joueur vivant en vague 1');
    ok((await dbg('d.enemies().length')) > 0, 'des ennemis apparaissent');
    noErrors('vague 1');

    // Une vague par type d'ennemi nouveau + les boss, à travers les 3 mondes
    for (const w of [2, 8, 11, 12, 13, 16, 21, 22, 23, 26]) {
      await dbg(`d.wave(${w})`);
      await sleep(2500);
      ok((await dbg('d.state()')) === 'playing', `vague ${w} : la partie tourne`);
    }
    noErrors('vagues 1 à 26');

    // Boss : chaque pattern, en combat direct
    for (const pattern of ['laser', 'barrage', 'toile', 'eclipse', 'charge', 'alveoles']) {
      await dbg(`d.bossTest('${pattern}')`);
      await dbg('d.god(true)');
      await sleep(6500);
      const b = await dbg('d.boss()');
      ok(b && b.kind, `boss « ${pattern} » présent${b ? ' (' + b.kind + ')' : ''}`);
      await sleep(3000); // laisse passer une salve du pattern
      ok((await dbg('d.state()')) === 'playing', `boss « ${pattern} » : la partie tourne`);
    }
    noErrors('boss');

    // Niveaux de difficulté : niveau 1 (tirs ralentis), niveau 3 (surcharge de chaque boss et son attaque en plus)
    await dbg('d.start(true)'); await dbg('d.diff(1)'); await dbg('d.god(true)');
    await dbg('d.shoot(20, 100, 0, 200)');
    const s0 = (await dbg('d.bullets()')).find((b) => b.x === 20);
    await sleep(500);
    const s1 = (await dbg('d.bullets()')).find((b) => b.x === 20);
    ok(s0 && s1 && s1.y - s0.y < 75, `niveau 1 : tirs ennemis ralentis (${s0 && s1 ? s1.y - s0.y : '?'} en 0,5 s au lieu de ~100)`);
    await dbg('d.diff(3)');
    const extra = { laser: (f) => f.fx.includes('meduson'), barrage: (f) => f.pinces > 0 && f.guarded, toile: (f) => f.fx.includes('egg'),
      eclipse: (f) => f.nova > 0, charge: (f) => f.remoras > 0, alveoles: (f) => f.eggs > 0 };
    for (const [pattern, seen] of Object.entries(extra)) {
      await dbg(`d.bossTest('${pattern}')`);
      await dbg('d.god(true)');
      await sleep(4000);
      await dbg('d.surcharge()');
      await sleep(2000);
      const b = await dbg('d.boss()');
      ok(b && b.hp >= b.maxHp * 0.45, `surcharge « ${pattern} » : le boss se régénère`);
      let hit = false;
      for (let i = 0; i < 40 && !hit; i++) { await sleep(250); hit = seen(await dbg('d.bossFx()')); }
      ok(hit, `surcharge « ${pattern} » : son attaque en plus apparaît`);
    }
    await dbg('d.diff(2)');
    noErrors('niveaux de difficulté');

    // Passages entre mondes
    for (const to of [2, 3, 4]) {
      await dbg(`d.warp(${to})`);
      await sleep(7000);
      ok((await dbg('d.state()')) === 'playing', `passage vers le monde ${to} : la partie reprend`);
    }
    noErrors('passages de monde');

    // Ouroboros (monde 5) : arrivée après le passage, échos des huit boss, anneaux à abattre deux fois, fin de la bêta
    await dbg("d.start(true)"); await dbg('d.god(true)');
    const o0 = await dbg("d.ouro('vite')");
    ok(o0 && o0.rings && o0.rings.length === 4 && o0.down === 0, 'Ouroboros : le combat commence avec 4 anneaux');
    for (const w of [1, 2, 3, 4]) for (const k of [0, 1]) {
      const o = await dbg(`d.ouroEcho(${w}, ${k})`);
      await sleep(1500);
      ok(o && o.echo && o.echo.world === w, `Ouroboros : écho du monde ${w} (${o && o.echo && o.echo.pattern})`);
    }
    for (const k of [0, 1, 2, 3]) { await dbg(`d.ouroRing(${k})`); await dbg(`d.ouroRing(${k})`); }
    await sleep(1000);
    const z0 = await dbg('d.ouroHz()');
    ok(z0 && z0.st && z0.st !== 'done' && (await dbg('d.state()')) === 'playing', `Ouroboros : les quatre anneaux perdus, forme 2 dans l'horizon (${z0 && z0.st})`);
    let z = z0;
    for (let i = 0; i < 120 && z && z.st !== 'play'; i++) { await sleep(250); z = await dbg("d.ouroHz('x')"); }
    ok(z && z.st === 'play', "Ouroboros : chute dans l'horizon, le ∞ s'ouvre");
    for (let i = 0; i < 3; i++) await dbg("d.ouroHz('coup')");
    for (let i = 0; i < 40 && z.side !== 'bot'; i++) { await sleep(250); z = await dbg("d.ouroHz('x')"); }
    ok(z.side === 'bot', 'Ouroboros : trois coups, passage du miroir');
    for (let i = 0; i < 20 && z.st !== 'play'; i++) { await sleep(250); z = await dbg("d.ouroHz('x')"); }
    for (let i = 0; i < 3; i++) await dbg("d.ouroHz('coup')");
    let st = 'playing', fz = null;
    for (let i = 0; i < 60 && !fz; i++) { await sleep(250); fz = await dbg("d.fin('x')"); }
    ok(fz && fz.msg, 'Ouroboros : trois coups en bas, il se mange, la cinématique de fin commence');
    let gx = null;
    for (let i = 0; i < 80 && !gx; i++) { await sleep(250); gx = await dbg("d.fin('gx')"); }
    ok(gx && gx.rows && gx.rows.length === 14, `Ouroboros : le générique défile après la radio du Général (${gx && gx.rows && gx.rows.length} entrées)`);
    for (let i = 0; i < 260 && st !== 'briefing'; i++) { await sleep(250); st = await dbg('d.state()'); }
    const fb = await dbg("d.fin('x')") || {};
    ok(st === 'briefing', 'Ouroboros : temps figé, trou blanc, puis le Général au hangar');
    await sleep(7000);
    const vp = page.viewportSize() || { width: 360, height: 640 };
    await page.mouse.click(vp.width / 2, vp.height / 2);
    for (let i = 0; i < 20 && st !== 'gameover'; i++) { await sleep(250); st = await dbg('d.state()'); }
    ok(st === 'gameover', 'Ouroboros : un toucher et c\'est l\'écran de victoire');
    noErrors('Ouroboros');

    // Reprise de partie : l'appli tuée en arrière-plan reprend au début de la vague, en pause, PV perdus compris
    const reload = async () => { await page.reload(); await page.waitForFunction(() => window.nebuleuse && window.nebuleuse.debug, null, { timeout: 5000 }); await sleep(300); };
    await dbg('d.diff(1)'); await dbg('d.start(true)'); await dbg('d.god(false)');
    await dbg("d.grant('canon', 'plasma', 'commun', 2)"); await dbg("d.grant('second', 'foudre', 'rare', 1)");
    await dbg('d.wave(6)'); await sleep(400);
    let r = await dbg('d.resume()');
    ok(r && r.wave === 6 && Object.keys(r.slots).length === 2, `reprise : vague 6 et pouvoirs écrits au début de la vague${r ? ' (' + JSON.stringify(r.slots) + ')' : ''}`);
    const pl = await dbg('d.player()');
    await dbg(`d.shoot(${pl.x}, ${pl.y - 40}, 0, 300)`);
    await sleep(800);
    const hpHit = (await dbg('d.player()')).hp;
    await dbg("d.resume('cacher')");
    await reload();
    const back = await dbg('d.player()');
    ok((await dbg('d.state()')) === 'paused' && back && back.wave === 6, 'reprise : au relancement, la partie revient en pause sur la vague 6');
    ok(hpHit < pl.hp && back && back.hp === hpHit, `reprise : les PV perdus restent perdus (${pl.hp} → ${hpHit}, repris à ${back && back.hp})`);
    await page.keyboard.press('Escape'); await sleep(300);
    ok((await dbg('d.state()')) === 'playing', 'reprise : REPRENDRE relance la vague');
    await dbg('d.god(true)'); await dbg('d.wave(5)'); await sleep(5000); await dbg('d.bossHp(0.001)');
    for (let i = 0; i < 40 && !(r && r.exchange); i++) { await sleep(250); r = await dbg('d.resume()'); }
    ok(r && r.exchange && r.wave === 6, 'reprise : après le boss, la vague suivante est écrite avec l\'échange à jouer');
    await reload();
    await page.keyboard.press('Escape'); await sleep(300);
    ok((await dbg('d.state()')) === 'levelup', 'reprise : l\'échange d\'après boss est proposé à la reprise');
    await sleep(600); // délai anti-toucher accidentel de l'écran d'échange
    await page.keyboard.press('2'); await sleep(300);
    r = await dbg('d.resume()');
    ok((await dbg('d.state()')) === 'playing' && r && !r.exchange, 'reprise : échange joué, il n\'est plus en attente');
    await dbg('d.end()'); await sleep(200);
    ok(!(await dbg('d.resume()')), 'reprise : une partie finie ne laisse rien à reprendre');
    await dbg('d.diff(2)');
    noErrors('reprise de partie');
  } catch (e) {
    ok(false, 'exception du test : ' + e.message);
  } finally {
    await browser.close();
    server.close();
  }
}

(async () => {
  staticChecks();
  await browserChecks();
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est vert');
  process.exit(failures ? 1 : 0);
})();
