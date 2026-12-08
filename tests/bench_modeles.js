// Banc d'essai des modèles (v2.9) : `node tests/bench_modeles.js [répétitions]`
// Un contexte de navigateur par modèle (sauvegardes séparées), pilote automatique qui esquive, mode dieu
// (les coups sont comptés sans tuer). Mesures en temps de jeu :
//   boss : dégâts/s sur un boss (Tisseuse, Reine), du moment où il est entré pendant BOSS_T s ;
//   vague : coups reçus, frôlements, ennemis tués / échappés pendant WAVE_T s.
// Le pilote automatique esquive avec la même marge pour tous : il frôle déjà environ un tir par seconde sur un boss.
// Chaque modèle est mesuré avec sa ligne du hangar à 0 puis à 5 (Canons, Réflexes, Ailiers).
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const REPS = Number(process.argv[2]) || 2;
const BOSS_T = 30, WAVE_T = 30;
const MODELS = ['intercepteur', 'froleur', 'escadrille'];
const LINES = [0, 5];
const BUILDS = {
  'plasma seul': [['canon', 'plasma', 'R', 4]],
  'glace seul': [['canon', 'glace', 'R', 4]],
  'foudre seul': [['canon', 'foudre', 'R', 4]],
  'laser seul': [['canon', 'laser', 'R', 4]],
  'laser complet': [['canon', 'laser', 'R', 4], ['second', 'foudre', 'R', 3], ['escort', 'laser', 'R', 3]],
  'plasma complet': [['canon', 'plasma', 'R', 4], ['second', 'laser', 'R', 3], ['escort', 'glace', 'R', 3]],
};
const BOSSES = ['toile', 'alveoles'];
const WAVES = [13, 24];
const WAVE_BUILDS = ['laser seul', 'plasma complet'];

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.png': 'image/png' };
function serve() {
  const server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Prépare une partie propre : modèle, ligne du hangar, build, mode dieu.
async function setup(pg, model, line, build) {
  await pg.evaluate(({ model, line, build }) => {
    const D = window.nebuleuse.debug;
    D.benchOff(); D.start(); D.model(model, line); D.start(true); D.god(true);
    for (const g of build) D.grant(...g);
  }, { model, line, build });
}

// Le vaisseau est placé à mi-hauteur (environ 220 sous le boss) : à portée des canons courts (Lance-flammes, Décharge).
async function bossRun(pg, model, line, build, pattern) {
  await setup(pg, model, line, build);
  await pg.evaluate(({ p, bot }) => { const D = window.nebuleuse.debug; D.bossTest(p); D.move(180, 330); D.bench(true, bot); D.turbo(8); }, { p: pattern, bot: 'dodge' });
  let t0 = null, hp0 = 0, last = null;
  const up = []; // part des ailiers en vol à chaque relevé (Escadrille)
  for (let k = 0; k < 400; k++) {
    await sleep(250);
    const s = await pg.evaluate(() => { const D = window.nebuleuse.debug, b = D.boss(), n = D.bench(); return { b, t: n.t, hits: Object.values(n.hits).reduce((a, x) => a + x, 0), m: D.model() }; });
    if (!s.b) { if (t0 != null) { last = { ...last, dead: true }; break; } continue; }
    if (t0 == null) { if (s.b.entered) { t0 = s.t; hp0 = s.b.hp; } continue; }
    up.push(s.m.wings.length ? s.m.wingsUp / s.m.wings.length : 1);
    last = { hp: s.b.hp, t: s.t, hits: s.hits, grazes: s.m.grazes, lost: s.m.wingsLost };
    if (s.t - t0 >= BOSS_T) break;
  }
  if (!last) return null;
  const dmg = last.dead ? hp0 : hp0 - last.hp; // boss mort : tout ce qui restait à son entrée
  return { dps: dmg / Math.max(1, last.t - t0), hits: last.hits, grazes: last.grazes, dead: !!last.dead, up: avg(up, (x) => x), lost: last.lost };
}

async function waveRun(pg, model, line, build, n) {
  await setup(pg, model, line, build);
  await pg.evaluate(({ n, bot }) => { const D = window.nebuleuse.debug; D.wave(n); D.bench(true, bot); D.turbo(8); }, { n, bot: 'dodge' });
  let s;
  const up = [];
  for (let k = 0; k < 400; k++) {
    await sleep(250);
    if (s) up.push(s.m.wings.length ? s.m.wingsUp / s.m.wings.length : 1);
    s = await pg.evaluate(() => { const D = window.nebuleuse.debug, n = D.bench(); return { t: n.t, hits: Object.values(n.hits).reduce((a, x) => a + x, 0), kills: n.kills, escaped: n.escaped, m: D.model() }; });
    if (s.t >= WAVE_T) break;
  }
  return { hits: s.hits, kills: s.kills, escaped: s.escaped, grazes: s.m.grazes, rush: s.m.rush, up: avg(up, (x) => x), lost: s.m.wingsLost };
}

const avg = (xs, f) => xs.length ? xs.reduce((a, x) => a + f(x), 0) / xs.length : NaN;
const r1 = (x) => (Math.round(x * 10) / 10).toFixed(1);

async function runModel(browser, url, model) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 720 } });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => console.log(`[${model}] erreur JS : ${e}`));
  await pg.goto(url);
  await pg.waitForFunction(() => window.nebuleuse && window.nebuleuse.debug);
  const out = { boss: {}, wave: {} };
  for (const line of LINES) {
    for (const [bn, build] of Object.entries(BUILDS)) {
      for (const pat of BOSSES) {
        const rs = [];
        for (let i = 0; i < REPS; i++) { const r = await bossRun(pg, model, line, build, pat); if (r) rs.push(r); }
        out.boss[`${line}|${bn}|${pat}`] = { dps: avg(rs, (r) => r.dps), hits: avg(rs, (r) => r.hits), grazes: avg(rs, (r) => r.grazes), up: avg(rs, (r) => r.up), lost: avg(rs, (r) => r.lost) };
      }
    }
    for (const bn of WAVE_BUILDS) {
      for (const n of WAVES) {
        const rs = [];
        for (let i = 0; i < REPS; i++) rs.push(await waveRun(pg, model, line, BUILDS[bn], n));
        out.wave[`${line}|${bn}|${n}`] = { hits: avg(rs, (r) => r.hits), kills: avg(rs, (r) => r.kills), escaped: avg(rs, (r) => r.escaped), grazes: avg(rs, (r) => r.grazes), up: avg(rs, (r) => r.up), lost: avg(rs, (r) => r.lost) };
      }
    }
    console.log(`[${model}] ligne ${line} : fini`);
  }
  await ctx.close();
  return out;
}

(async () => {
  const server = await serve();
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const res = {};
  await Promise.all(MODELS.map(async (m) => { res[m] = await runModel(browser, url, m); }));
  await browser.close();
  server.close();

  console.log(`\nDégâts/s sur boss (${REPS} essais, ${BOSS_T} s) ; entre parenthèses : × Intercepteur au même niveau de ligne`);
  for (const line of LINES) {
    console.log(`\nLigne du hangar à ${line}`);
    console.log(['build', 'boss', ...MODELS].join(' | '));
    for (const bn of Object.keys(BUILDS)) for (const pat of BOSSES) {
      const k = `${line}|${bn}|${pat}`, ref = res.intercepteur.boss[k].dps;
      console.log([bn, pat, ...MODELS.map((m) => `${r1(res[m].boss[k].dps)} (×${(res[m].boss[k].dps / ref).toFixed(2)})`)].join(' | '));
    }
  }
  console.log(`\nVagues (${REPS} essais, ${WAVE_T} s) : coups reçus · tués · échappés · frôlements`);
  for (const line of LINES) {
    console.log(`\nLigne du hangar à ${line}`);
    console.log(['build', 'vague', ...MODELS].join(' | '));
    for (const bn of WAVE_BUILDS) for (const n of WAVES) {
      const k = `${line}|${bn}|${n}`;
      console.log([bn, n, ...MODELS.map((m) => { const w = res[m].wave[k]; return `${r1(w.hits)} · ${r1(w.kills)} · ${r1(w.escaped)} · ${r1(w.grazes)}`; })].join(' | '));
    }
  }
  const esc = res.escadrille;
  if (esc) console.log('\nEscadrille : ailiers en vol (part du temps) et abattus, boss', `${Math.round(100 * avg(Object.values(esc.boss), (x) => x.up))} % · ${r1(avg(Object.values(esc.boss), (x) => x.lost))}`,
    '; vagues', `${Math.round(100 * avg(Object.values(esc.wave), (x) => x.up))} % · ${r1(avg(Object.values(esc.wave), (x) => x.lost))}`);
  console.log('\nCoups reçus sur boss (moyenne de tous les builds) :', MODELS.map((m) => `${m} ${r1(avg(Object.values(res[m].boss), (x) => x.hits))}`).join(', '));
  fs.writeFileSync(path.join(__dirname, 'bench_modeles.json'), JSON.stringify(res, null, 1));
})();
