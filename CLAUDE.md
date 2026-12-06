# Nébuleuse : guide pour Claude

Space shooter roguelite en canvas 2D, PWA Android. Sans dépendance ni build. Détails produit et historique des versions : `README.md`.
Langue : tout est en français (UI, commentaires, commits). Garder le ton et l'orthographe (accents inclus).

## Fichiers

| Fichier | Rôle |
|---|---|
| `game.js` | **Tout le jeu** (~6 100 lignes) dans une seule IIFE `(() => { … })()` |
| `icons.js` | Tracés des icônes de pouvoirs (chargé avant `game.js`) |
| `index.html` | Canvas + chargement des scripts + enregistrement du service worker |
| `sw.js` | Service worker (réseau d'abord, cache de secours) ; liste `ASSETS` à tenir à jour |
| `audio/` | `music.mp3` (thème principal), `boss.mp3` |
| `fonts/`, `icons/`, `manifest.webmanifest` | Polices, icônes PWA, manifeste |

Tester en local : `python3 -m http.server` puis http://localhost:8000. Tests : voir « Tests » plus bas.

## Plan de `game.js`

L'état est **partagé en closure** (pas de modules) : `state`, `player`, `enemies`, `bullets`, `save`, `profiles`, `wave`, `activeBoss`, `ctx`… Toute fonction peut tout lire. Pour retrouver une section :
`grep -n '^  // [A-ZÉ]' game.js` (les titres de section sont les lignes de commentaire sous un filet `// ----`).
Les numéros ci-dessous sont **approximatifs** (le fichier bouge à chaque ajout), fiez-vous aux titres.

| ~Ligne | Section | Contenu |
|---|---|---|
| 8 | Écran | `W = 360` logique fixe, `H` selon le ratio, `resize()` |
| 36 | Utilitaires | `clamp`, `rand`, `hit`, `shuffle`, `nearestEnemy`, `store` (localStorage) |
| 78 | Réglages | `settings` (volumes, vibrations), `vibrate` |
| 95 | Audio | `SFX` (synthétisés, WebAudio), pistes mp3, musique synthétique de secours |
| 376 | Pouvoirs | `CATS` × `FAMS`, `RARITIES`, `BOONS`, `TALENTS`, `REACTIONS`, `MODULES` |
| 492 | Hangar | `META` : améliorations permanentes achetées avec les crédits |
| 527 | Profils | jusqu'à 5 pilotes ; `loadSave`/`writeSave` (`save`), `pstore` (stockage par pilote) |
| 598 | Ennemis | `ENEMY` (table), `spawnEnemy`, `moveEnemy`, comportements par monde (Grappe, Mineur, Gardien ; Lamproie, Banc, Nautile ; rochers ; côtes d'os) |
| 1005 | Boss (monde 1) | `BOSS_PATTERNS`, `BOSS_HP`, `spawnBoss`, `updateBoss`, rayon/barrage, zones annoncées (`hazards`) |
| 1261 | Boss des mondes 2 et 3 | Tisseuse, Éclipse, Squale, Reine (`updateToile/Eclipse/Charge/Alveoles`) |
| 1560 | Dégâts et effets d'état | `damageEnemy`, brûlure/givre/foudre/fissure, réactions entre familles |
| 1677 | Expérience, montée de niveau, cartes | cristaux, tirage de 3 cartes, `choices`, `pendingLevelUps` |
| 1917 | Vagues | `startWave`, files d'apparition (`spawnQueue`) |
| 2031 | État du jeu | `state`, `newRun`, `endRun`, `wave`, listes d'entités |
| 2126 | Le Général | briefing/retour, répliques (`GENERAL_LINES`), machine à écrire |
| 2341 | Entrées | tactile (déplacement relatif) + clavier ; boutons des écrans |
| 2573 | « Qui joue ? » | écran de choix de pilote |
| 2723 | Mondes | définition des 3 mondes (10 vagues chacun) |
| 2731 | Rendu néon pixel | calques basse résolution, nébuleuse, fonds par monde, halo, trame CRT |
| 3430 | Particules | effets |
| 3448 | Passage entre mondes | `startWarp(to)`, animations hyperespace |
| 3654 | Mise à jour | `damagePlayer`, **`update(dt)`** |
| 4095 | Rendu | ~58 fonctions `draw*` : `drawEnemy`, `drawBoss`, HUD, écrans, `render()` |
| 6045 | Boucle principale | `frame`, init, `window.nebuleuse` (API console + `debug`) |

## Machine à états

`state` ∈ `profiles | title | hangar | settings | briefing | playing | levelup | paused | gameover`. `update(dt)` et `render()` se branchent dessus. Boucle : `frame` → `update(dt)` (dt plafonné à 1/30 s) → `render()`.

## Conventions et pièges

- **Ajouter un ennemi** : entrée dans `ENEMY`, `spawnEnemy` si init particulière, comportement dans `moveEnemy` (ou `update<Nom>`), dessin dans `drawEnemy`, introduction dans `Vagues`.
- **Ajouter un boss** : `BOSS_NAMES`, `BOSS_HP`, `BOSS_PATTERNS`, `update<Nom>` (aiguillage dans `updateBoss`), dessin dans `drawBoss`, sons dans `SFX` au besoin. Il traverse donc ~5 zones du fichier.
- **Ajouter un pouvoir** : `CATS`/`FAMS`/`BOONS`, effets dans `damageEnemy` et `update`, icône dans `icons.js`, carte dans la section Cartes.
- Règle de design : les zones annoncées (rayons, couloirs…) **contiennent toujours la position du vaisseau** au début de l'annonce. La difficulté ne s'adapte **jamais** au build du joueur (PV de boss fixes).
- **Après une fusion de branches**, chercher les **déclarations de fonction/const en double** dans l'IIFE (un doublon `const` casse tout le jeu ; un doublon `function` écrase silencieusement l'autre).
- Ne jamais figer la hauteur : `H` varie (ratio 1,5 à 2,3). Ne rien positionner en dur depuis le bas sans `H`.
- Aléa via `Math.random` partout (pas de graine) : les tests ne peuvent pas compter sur des valeurs exactes.

## Publier une version

À chaque version publiée, mettre à jour **ensemble** :
1. `const VERSION` (en haut de `game.js`) et le commentaire de la ligne 2,
2. `CACHE` dans `sw.js` (sinon les joueurs gardent l'ancien cache),
3. la feuille de route de `README.md`,
4. `ASSETS` de `sw.js` si un fichier est ajouté (ex. futurs `audio.js`, `data.js`) et la balise `<script>` dans `index.html` (l'ordre compte).

## Outils de test dans le navigateur

`window.nebuleuse.debug` (voir la fin de `game.js`) : `start()` (partie sans menus, pilote « Test »), `wave(n)`, `grant(cat, fam, rareté, niveau)`, `bossTest('toile'|'eclipse'|'charge'|'alveoles'|'laser'|'barrage')`, `warp(2|3)`, `god()`, `hold()`, `bossHp(f)`, `afflict()`, `state()`, `enemies()`, `boss()`, `player()`. Tout nouvel outil de test se range là.

## Tests

`tests/smoke.js` (Playwright, déjà installé dans l'environnement ; pas de dépendance à ajouter) : lance un serveur statique, charge le jeu en navigateur sans interface et vérifie l'absence d'erreur console, le démarrage d'une partie, quelques vagues, chaque boss et chaque passage entre mondes. À lancer **avant et après** toute modification de `game.js` : `node tests/smoke.js`.
