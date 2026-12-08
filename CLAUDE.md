# Nébuleuse : guide pour Claude

Space shooter roguelite en canvas 2D, PWA Android. Sans dépendance ni build. Détails produit et historique des versions : `README.md`.
Langue : tout est en français (UI, commentaires, commits). Garder le ton et l'orthographe (accents inclus).

## Fichiers

| Fichier | Rôle |
|---|---|
| `game.js` | **Tout le jeu** (~7 000 lignes) dans une seule IIFE `(() => { … })()` |
| `icons.js` | Tracés des icônes de pouvoirs (chargé avant `game.js`) |
| `index.html` | Canvas + chargement des scripts + enregistrement du service worker |
| `sw.js` | Service worker (réseau d'abord, cache de secours) ; liste `ASSETS` à tenir à jour |
| `audio/` | `music.mp3` (thème principal), `boss.mp3` ; monde 3 : `music3.mp3`, `boss3.mp3` ; monde 4 : `music4.mp3`, `boss4.mp3` |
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
| 379 | Pouvoirs | `CATS` × `FAMS`, `RARITIES`, constantes d'équilibre (`FLAME_DPS`, `ZAP_DMG`, `BEAM_DPS`, `SAME_TARGET`…), `BOONS` (textes de cartes), `TALENTS`, `DUOS`, `SUPERS`, `MODULES` |
| 575 | Hangar | `META` : améliorations permanentes achetées avec les crédits (`tab` : `'ship'` lignes communes à tous les modèles, `'model'` ligne propre d'un modèle, `'tactic'`, `'unlock'` achat d'un modèle, jamais affiché en ligne). Écran : `openHangar`, `hangarLayout`, `hangarTap`, `hangarShift` (modèle précédent/suivant), `buy` ; dessin `drawHangar`, `drawMetaRow`, `drawHangarShip(id, x, y, k)` (dessin du modèle via `paintModel`), `drawPadlock` |
| 650 | Modèles | `MODELS` (id `intercepteur`, `froleur`, `escadrille` ; noms affichés Gagarine Y-1, Trompe-la-mort, L'Hydre), constantes (`FROLEUR_R`, `grazeR`, `rushK`, `wingCount`, `wingK`…), `modelOwned`, `HONOR_BONUS` ; mise à jour : `updateGraze` (Adrénaline), `updateWings` (ailiers qui tirent le canon via `updateCanon(s, dt, tireur)`) ; écran `openModels`/`drawModels` (vaisseau de chaque carte : `drawModelShip(id, x, y, k)`) ; dessins : sprites `lance`, `chevron`, `chevronAilier` avec `SHIP_FX` (réacteurs, feux) et `paintShip`/`drawShipFx`, soucoupe calculée `saucerSprite(phase, adrénaline)` + `drawSaucerHalo` (sous les tirs ennemis), `paintModel` pour les menus |
| 610 | Profils | jusqu'à 5 pilotes ; `saveFrom`/`loadSave`/`writeSave` (`save`, dont `diff` et `dstats`), `pstore` ; `DIFFS` (niveaux de difficulté), `runDiff`, `sigCd`/`sigWarn` ; `famCount`, `famPower` (super-pouvoirs) |
| 698 | Ennemis | `ENEMY` (table), `spawnEnemy`, `moveEnemy`, comportements par monde (Grappe, Mineur, Gardien ; Lamproie, Banc, Nautile ; rochers ; côtes d'os ; monde 4 : blocs de glace `spawnIce`/`updateIce4`, Berger, Bulle, Frondeur et sa gravité `gravStep`) |
| 1105 | Boss (monde 1) | `BOSS_PATTERNS`, `BOSS_HP`, `spawnBoss`, `updateBoss`, rayon/barrage, zones annoncées (`hazards`) |
| 1361 | Boss des mondes 2 à 4 | Tisseuse, Éclipse, Squale, Reine (`updateToile/Eclipse/Charge/Alveoles`) ; Broyeuse (`updateBroyeuse`, Boulet `bouletPlan`, sondes `updateSonde`, bloc lancé `moveBloc`) ; Torchère (`updateTorchere` : deux phases, étapes `tst` modules → cœur ouvert (vulnérable seulement pendant l'aspiration, `torchOpen`, iris `iris4`), glace des bords `edgeIce4`, modules `module4`/`updateModule4`, signatures `sig4`, Pompage/Éruption `pump4`, glace aspirée `torchIce` ; dessin `drawTorchere`/`drawStation4`) |
| 1714 | Surcharge (niveau 3) | `OVERCHARGE`, `startSurcharge`, `updateRegen`, attaque en plus de chaque boss (`overMeduse`, `overCuirasse` + `updatePince`, `layEgg`, `overEclipse` + `moveNovaBullet`, `spawnRemoras`, `broodCells`), `bossFx`, `updateBossFx` |
| 1970 | Dégâts et effets d'état | `damageEnemy`, `applyFrost`, `zap`, `killEnemy`, Fissure ; effets des duos (`prismSplit`, `ruptureTarget`…) |
| 1821 | Expérience, montée de niveau, cartes | cristaux, `rollChoices` (tirage de 3 cartes, cartes roses duo/super), `pickChoice`, `pendingLevelUps` |
| 2082 | Vagues | `startWave`, files d'apparition (`spawnQueue`) ; monde 4 : `planThreats` programme les menaces naturelles (Comète, Carambolage), dont le code est dans la section « Menaces naturelles du monde 4 » (`updateThreats`, `cometPlan`, `updateComet`, impacts dans le décor `drawImpacts4`) |
| 2196 | État du jeu | `state`, `newRun`, `endRun`, `wave`, listes d'entités |
| 2301 | Le Général | briefing/retour, répliques (`GENERAL_LINES`), machine à écrire |
| 2516 | Entrées | tactile (déplacement relatif) + clavier ; double tap (`tapEnd`) et Espace → `triggerSuper` ; boutons des écrans |
| 2768 | « Qui joue ? » | écran de choix de pilote ; écran « Niveau de difficulté » (`openDifficulty`, `drawDifficulty`), `trackDifficulty` et proposition de fin de partie (`diffOffer`, `drawOffer`) |
| 2918 | Mondes | définition des mondes (10 vagues chacun ; la bêta s'arrête après le boss du monde 4, `BETA_LAST_WAVE` = 40) |
| 2926 | Rendu néon pixel | calques basse résolution, nébuleuse, fonds par monde, halo, trame CRT |
| 3625 | Particules | effets |
| 3643 | Passage entre mondes | `startWarp(to)`, animations hyperespace ; vers le monde 4, plaie dans le Léviathan où le vaisseau plonge (`startQuake4`, `dive4`, `drawLev4`) |
| 3850 | Mise à jour | `damagePlayer`, super-pouvoirs (`superAdd`, `triggerSuper`, `updateDuosSupers`), armes (`updateCanon`…), **`update(dt)`** |
| 4655 | Rendu | fonctions `draw*` : `drawEnemy`, `drawBoss`, HUD (`drawSuperGauge`), cartes (`cardView`, `richWrap`, `drawRich`), écrans, `render()` |
| 6896 | Boucle principale | `frame`, init, `window.nebuleuse` (API console + `debug`) |

## Machine à états

`state` ∈ `profiles | difficulty | title | hangar | settings | models | briefing | playing | levelup | paused | gameover`. `launch()` passe par `models` dès que le pilote possède plusieurs modèles. `update(dt)` et `render()` se branchent dessus. Boucle : `frame` → `update(dt)` (dt plafonné à 1/30 s) → `render()`.

## Conventions et pièges

- **Ajouter un ennemi** : entrée dans `ENEMY`, `spawnEnemy` si init particulière, comportement dans `moveEnemy` (ou `update<Nom>`), dessin dans `drawEnemy`, introduction dans `Vagues`.
- **Ajouter un boss** : `BOSS_NAMES`, `BOSS_HP`, `BOSS_PATTERNS`, `update<Nom>` (aiguillage dans `updateBoss`), dessin dans `drawBoss`, sons dans `SFX` au besoin. Il traverse donc ~5 zones du fichier.
- **Ajouter un pouvoir** : `CATS`/`FAMS`/`BOONS`, effets dans `damageEnemy` et `update`, icône dans `icons.js`, carte dans la section Cartes.
- **Textes des cartes** : chaque entrée de `BOONS` a `stats(s)` (valeurs qui dépendent de `s = { rar, lvl }` : `[clé, libellé, valeur, unité?]`) et `text(s, h)`. Ce qui dépend de la rareté ou du niveau s'écrit entre `{…}` (gras à la couleur de la rareté) ; les cartes de niveau sont générées « avant → après » depuis `stats`. Jamais le mot « pixel » ni de distance en pixels (part de l'écran, secondes, nombres). Une carte tient en **3 lignes** sur 360×640 : vérifier avec `debug.cardText(c)`. Espaces insécables gérés par `richWrap`.
- **Rareté et niveau** sont des multiplicateurs (`slotP`) ; les paliers de forme du canon tombent aux niveaux 3 et 6 (`canonTier`).
- **Duos et super-pouvoirs** (rose `PINK`, sans rareté, à partir de la vague `DUO_WAVE` = 21) : stockés dans `player.talents` comme les talents, testés avec `has(id)`. `applyPowers()` les éteint (`player.bonusOff`) quand leur condition tombe (paire de familles cassée par un échange, moins de 3 catégories de la famille). Super : une seule charge (`player.superG` de 0 à 1, remplie par `superAdd(fam, n)`), libérée au double tap, puis la jauge repart de zéro. Offensifs seulement : ils n'effacent jamais les tirs ennemis.
- **Équilibrage** : se fait au banc d'essai (script Playwright : `debug.start(true)` pour un build propre, `grant`, `bossTest`, `hold`, mesure des PV retirés sur un temps fixe), contre la version précédente. L'aléa impose de moyenner plusieurs essais.
- **Niveaux de difficulté** : `runDiff` (lu dans `newRun`) multiplie les PV de tous les ennemis (`spawnEnemy`, `spawnBoss`, escorteurs), la vitesse des tirs ennemis (boucle des `enemyBullets`), l'écart (`sigCd`) et l'annonce (`sigWarn`) des attaques signatures. Un nouveau boss doit passer ses cooldowns et annonces de signature par `sigCd`/`sigWarn`, tester la rage avec `raging(e)` (vraie en surcharge) et avoir son entrée dans `OVERCHARGE` + son attaque de surcharge. La surcharge passe par `killEnemy` (le boss ne meurt pas la première fois au niveau 3).
- **Hangar** (v2.9.1) : deux onglets. VAISSEAU montre un modèle par page (flèches à l'écran ou ← → au clavier ; `hangarModel`, gardé d'une visite à l'autre, revient sur `save.model` quand ce choix change) : dessin, ligne propre (`MODELS[].line`), puis lignes communes. Modèle pas débloqué : cadenas, encadré « POUR LE DÉBLOQUER » (condition et progression) et la description du modèle seule (aucune ligne). TACTIQUE : indépendant du modèle. Toujours ouvrir le hangar avec `openHangar()` (pas `state = 'hangar'`).
- **Déblocage des modèles** (v3.0) : par exploits, jamais par crédits. `MODEL_UNLOCK` (Hydre : Éclipse ×2 ; Trompe-la-mort : Reine avec Gagarine Y-1 et avec l'Hydre), victoires comptées par boss et par modèle dans `save.bwins` (`bossKilled`, reconstruites du journal par `bossWinsOf` pour les vieilles sauvegardes), `bossWins`, `unlockInfo(id)` (texte, progression), `checkUnlocks()` (appelé à la mort du boss, dans `openHangar` et `launch`). Ce mécanisme est prévu pour débloquer d'autres choses (skins). Debug : `bwins(boss, modèle, n)`.
- **Skins** : cosmétiques purs. Table `SKINS` (section Modèles : `id`, `model`, `name`, `desc`, `get` mode d'obtention — `'base'` d'office, `'cost'` acheté `cost` crédits, `'event'` gratuit pendant les mois `months` de chaque année (Noël : `[12]`) ; exploits à venir —, dessin `ship`/`wing` (sprites de `SPRITES`, couleurs propres dans `SHIP_PAL`, réacteurs, feux et éclair du canon `flash` dans `SHIP_FX`) ou `saucer` (plan de `SAUCERS`), `color`, `warp`). Un skin de base par modèle. Sauvegarde : `save.skins` (skins obtenus, hors base) et `save.skinOn` (skin équipé par modèle), nettoyés par `skinsFrom`. `skinAvailable(id)` : le skin existe-t-il en ce moment (hors période, un skin d'événement n'apparaît nulle part et ne s'applique pas ; le choix du pilote reste dans `skinOn` pour l'année suivante) ; seule fonction à consulter pour lister les skins. `skinOwned`, `skinOf(modèle)` (menus), `buySkin`, `equipSkin` ; en partie, `player.skin` lu au décollage (`runSkin()`) : une partie commencée pendant l'événement le garde jusqu'au bout. Date : `today()` (forçable en debug). Tout dessin d'un modèle passe par le skin : `paintModel(…, sk)`, `drawHangarShip`, vaisseau et ailiers en partie, flamme du passage entre mondes. Pas encore d'écran pour les acheter.
- **Modèles** (v2.9) : choisis avant la partie (`save.model`, lu dans `newRun` → `player.model`). Chaque modèle a une ligne du hangar qui remplace Canons (`MODELS[].line`) ; les autres lignes sont communes. `player.dmgBase` porte le bonus de la ligne propre (Canons, Réflexes à partir de 80 %, Ailiers : +10 % par niveau) ; L'Hydre : `ESC_CANON` (canon du vaisseau) et `wingK` (chaque ailier), équilibrés autour de 2 ailiers. `player.dmgMult` = `dmgBase` × Adrénaline du Frôleur (recalculé à chaque image par `updateGraze`). Adrénaline (v3.0) : bonus de dégâts en %, plafond `rushCap(n)` (50 à 100), `RUSH_GAIN` = 3 par frôlement au cœur à tout niveau (Réflexes ne renforce pas les frôlements) ; frôlements de tirs et d'ennemis (un boss compte toutes les `GRAZE_BOSS_T` s tant qu'il reste dans le halo), zones du halo `GRAZE_ZONES` ouvertes par Réflexes (`grazeZones(n)`), chute `RUSH_ACC × t²` remise à zéro à chaque frôlement, vidée par un coup reçu (`damagePlayer`). Le canon tire depuis un « tireur » (`player` ou un ailier, avec `x`, `y`, `fireCd`, `beamCols`, part `k`) : tout nouveau canon doit passer par `sh` et non `player`. Modèle à l'honneur (`save.honor`) : tirage uniforme parmi les modèles achetés, refait après chaque partie. Dernier niveau des lignes du vaisseau : boss IV vaincu par le modèle (`save.mbeat`, `modelBeat`, `metaLocked`, `metaLockText`) ; en partie, les lignes communes passent par `shipLvl(id)` (jamais `metaLvl` directement). Les id du code (`froleur`, `escadrille`…) ne changent pas ; les textes affichés utilisent les noms (`MODELS[].name`, `MODEL_OF`). L'Hydre et Trompe-la-mort s'accordent au féminin (`MODEL_FEM`) ; phrases du modèle à l'honneur : `HONOR_LINES`, tirées avec lui (`save.honorLine`), mises en forme par `honorText`.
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

`window.nebuleuse.debug` (voir la fin de `game.js`) : `start()` (partie sans menus, pilote « Test » ; `start(true)` sans pouvoir de départ), `cardText(c)` (lignes d'une carte telles qu'affichées), `screen(nom, modèle, onglet)` (change d'écran ; `screen('hangar', 'froleur', 'tactic')` ouvre le hangar sur une page ; `screen()` rend l'état du hangar et ses zones à toucher), `beat(modèle, oui)` (boss IV vaincu par ce modèle), `meta(id, n)` (niveau d'une ligne du hangar), `model(id, ligne)` (achète un modèle, règle sa ligne du hangar et le choisit ; `start(true)` ensuite ; `model()` lit Adrénaline, frôlements, ailiers), `models(honneur, achetés, dernier, phrase)` (ouvre l'écran « Modèle » avec seulement les modèles listés achetés, `honneur` à l'honneur, `dernier` en dernier choix, `phrase` : indice dans `HONOR_LINES` ; rend le texte, ses lignes et les chevrons qui déplient une description coupée, `modelsOpen`), `banners()` (noms et lignes des mondes et des boss telles qu'affichées, bandeau « vaincu » en cours), `icon(id, couleur)`, `enemyPos()`, `shoot()`, `bullets()`, `drones()`, `superFill(f)`, `superGo()`, `superState()`, `taps()`, `duoFx()`, `wave(n)`, `grant(cat, fam, rareté, niveau)`, `bossTest('toile'|'eclipse'|'charge'|'alveoles'|'broyeuse'|'torchere'|'laser'|'barrage')`, `warp(2|3|4)`, `god()`, `hold()`, `bossHp(f)`, `hazards()`, `afflict()`, `state()`, `enemies()`, `boss()`, `player()`, `wingsDown()` (abat tous les ailiers de l'Hydre, qui reviennent un par un en `wingBack(n)` s), `rush(n, t)` (Adrénaline de Trompe-la-mort : +n %, t s après le dernier frôlement), `skin(id, maintenant)` (donne le skin, l'équipe sur son modèle et choisit ce modèle ; `maintenant` : aussi sur la partie en cours ; `skin()` rend possédés, équipés, skin de la partie, crédits), `buySkin(id)` / `equipSkin(id)` (achat et équipement sans interface), `skinSide(modèle, y, u)` (tous les skins disponibles du modèle côte à côte par-dessus l'écran ; `skinSide()` l'enlève), `date('2026-11-15')` (date forcée pour les skins d'événement, lue au décollage ; `date()` : vraie date), `diff(n)` (niveau, compteurs, proposition), `surcharge()`, `bossFx()`, `wreck(kind, y, x)`, `eggs(motion, y, x)`, `flesh()`, `fleshStep(dt)` (décor du monde 3 : épaves, amas d'œufs, apparitions prévues), `end(beta)` ; monde 4 : `ring4(variante, étape)`, `clear()`, `calm()`, `spawn4(type, x, y)`, `kill4(type, taille)`, `w4()`, `ice4()`, `gaz4()`, `fronde()`, `sondes()`, `torch()` (état de la Torchère), `torchKill(module)`, `mockS(option, f, réglages)` (maquettes des menaces latérales : `'convoi'`, `'patineur'`, `'meteore'`, `'flanc'`, `'base1'`, `'base2'`, `'boulet'`, `'ricochet'`, `'foret'`), `threat(id, boucle)` (menaces naturelles du monde 4 : `'collision'` Carambolage, `'comete'` ; `threat()` arrête), `threatOpt({ dive })` (plongeon des comètes `'mix'`/`'dessous'`/`'horsecran'`, plan de la vague), `threatHits(reset)` ; banc d'essai : `bench(reset, mode)` (pilote automatique `true`/`'dodge'` qui esquive, `'aim'` qui n'esquive pas ; coups reçus, tirs, tués, cristaux), `benchOff()`, `turbo(k)` (k mises à jour par image). Tout nouvel outil de test se range là. Sur téléphone, sans console : l'adresse du jeu suivie de `?essai=min` ou `?essai=max` (pilote « Essai min/max », tous les modèles, hangar à zéro ou au maximum ; fonction `essai` juste avant `resize()` à l'initialisation).

## Tests

`tests/smoke.js` (Playwright, déjà installé dans l'environnement ; pas de dépendance à ajouter) : lance un serveur statique, charge le jeu en navigateur sans interface et vérifie l'absence d'erreur console, le démarrage d'une partie, quelques vagues, chaque boss et chaque passage entre mondes. À lancer **avant et après** toute modification de `game.js` : `node tests/smoke.js`.

`tests/bench_modeles.js [essais]` : banc d'essai des modèles (dégâts/s sur Tisseuse et Reine, coups reçus et frôlements en vague, ligne du hangar à 0 et 5) ; résultats bruts dans `tests/bench_modeles.json`.
