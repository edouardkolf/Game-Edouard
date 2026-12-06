# Nébuleuse

Space shooter roguelite jouable dans le navigateur et installable sur Android (PWA).

## Jouer

https://edouardkolf.github.io/Game-Edouard/

**Installer sur Android :** ouvrir le lien dans Chrome → menu ⋮ → « Installer l'application » (ou « Ajouter à l'écran d'accueil »). Le jeu s'ouvre ensuite en plein écran et fonctionne hors ligne.

**Contrôles :** glisser le doigt n'importe où sur l'écran (déplacement relatif, le doigt ne cache pas le vaisseau). Le tir est automatique. Sur PC : flèches / ZQSD / WASD, `P` pour la pause.

## Feuille de route

- [x] **v0.1 Mouvement et combat** : vaisseau, tir automatique, 3 ennemis (Drone, Kamikaze, Tourelle), vagues de difficulté croissante, mort, meilleur score.
- [x] **v0.2 Pouvoirs en partie** : cristaux d'XP à ramasser, montée de niveau, choix 1 parmi 3 parmi 11 pouvoirs (Tir multiple, Cadence, Puissance, Perforation, Ricochet, Incendiaire, Missiles, Drones orbitaux, Bouclier, Coque renforcée, Aimant).
- [x] **v0.3 Hangar** : départ à 1 PV ; crédits gagnés en partie (ennemis abattus, vagues terminées) et conservés à la mort ; 10 améliorations permanentes en deux onglets :
  - *Vaisseau* : Blindage (PV de départ), Canons (dégâts), Collecteur (rayon de collecte), Nanorobots (+1 PV toutes les 5 vagues) ;
  - *Tactique* : Relance des cartes, Bannissement d'un pouvoir, Quatrième carte, Arsenal de départ (pouvoir au choix en début de partie), Entraînement (XP), Prospection (crédits).
  - Export / import de la sauvegarde sous forme de code texte (à garder dans une note).
- [x] **v0.5 Boss (provisoire)** : la vague 5 de chaque monde est un combat de boss. Mini-boss « Sentinelle » aux vagues 5, 15, 25, 35, 45 ; boss « Cuirassé » aux vagues 10, 20, 30, 40, 50. Écran d'alerte avec sirène et vibrations, barre de vie, seconde phase plus agressive sous 50 % de vie, musique dédiée pour les boss. Un seul design par catégorie pour l'instant ; les PV sont calculés sur le build pour viser 1 à 2 minutes de combat.
- [x] **v0.5.1 Premiers patterns** : mini-boss I (vague 5) : se place au-dessus du vaisseau, annonce un rayon vertical en pointillés (1,5 s, 1 s en rage) qui contient forcément le vaisseau, puis tire 0,5 s ; rafales visées entre deux rayons, anneau lent en rage. Boss I (vague 10) : barrage horizontal annoncé sur la hauteur du vaisseau (2 bandes en rage), éventails de tirs visés, deux escorteurs qui reviennent 10 s (7 s en rage) après avoir été détruits.
- [x] **v0.6 Pilotes** : écran « Qui joue ? » au lancement, jusqu'à 5 profils en parallèle, chacun avec ses crédits, son hangar, son record et son journal de parties. Création (nom au choix), renommage, suppression (confirmation en deux temps). Bouton « Changer » en haut de l'écran titre. La progression d'avant la v0.6 devient automatiquement « Pilote 1 ». Les réglages (volumes, vibrations) restent communs à l'appareil. L'export / import de sauvegarde porte sur le pilote actif.
- [x] **v0.7 Néon pixel** : nouvelle direction artistique. Le monde est dessiné en basse résolution (1 pixel = 2 unités) puis agrandi net, avec un halo lumineux additif et une trame CRT. Chaque vaisseau a sa personnalité : *Lance* (le joueur, cyan et magenta), *Essaim* (le drone : un œil unique qui suit le joueur, ailes qui battent), *Frelon* (le kamikaze : yeux en colère, il tremble), *Sentinelle* (la tourelle : l'iris vise, la paupière s'ouvre et un laser pointillé montre la ligne de tir avant chaque salve). Nébuleuse tramée et grille de perspective par monde, explosions tramées, HUD en pixels (cœurs, barre d'XP segmentée), icône pour chaque pouvoir. Polices Press Start 2P (titres, nombres) et Jersey 10 (textes). Qualité allégée automatiquement si l'appareil peine.
- [x] **v0.7.1 Visages des premiers boss** : le mini-boss I devient la *Méduse* (somnolente au repos ; pour viser, elle ouvre l'œil et ses tentacules extérieurs s'écartent jusqu'aux bords du rayon ; rouge et sourcils froncés en rage). Le boss I, le *Cuirassé*, prend un visage de fer : yeux qui suivent le vaisseau, canons de flanc qui pivotent vers les bords pour annoncer le barrage, mâchoire qui s'ouvre pour les tirs en éventail, fissures et fumée en rage. Les escorteurs ont leur sprite pixel.
- [x] **v0.7.2 Missiles** : missiles plus gros et plus lisibles (ogive blanche, corps doré, ailerons, flamme), orientés dans le sens de leur course. Zone de touche inchangée.
- [x] **v0.7.3 Difficulté des boss** : Méduse (mini-boss I) en deux phases (rayon vertical, puis sous 50 % de vie deux rayons en V depuis le centre dont l'un passe par le vaisseau, plus un troisième s'il se cache dans le creux) ; rafales plus fréquentes. PV fixes pour les boss conçus (Méduse : 800, Cuirassé I : 2 400, escorteurs : 45) : le hangar et un bon build raccourcissent le combat. Sans hangar, ~75-90 s contre la Méduse.
- [x] **v0.7.4 Le build ouvre la porte** : plus aucun boss n'adapte ses PV au build. Les boss pas encore conçus prennent les PV du premier de leur catégorie, multipliés par la même courbe de robustesse que les ennemis ordinaires (mini-boss : 800 → 2 900 → 6 450 → 11 500 → 17 950 ; boss : 2 400 → 6 450 → 12 650 → 20 850 → 31 200).
- [x] **v0.7.5 Hangar exponentiel** : coûts multipliés par environ 3 à chaque niveau (hangar complet : 32 860 crédits au lieu de 6 190). Le dernier niveau de chaque amélioration à plusieurs niveaux est verrouillé tant que le pilote n'a pas découvert l'avant-dernier boss (vague 40) ; la vague la plus loin atteinte est retenue par pilote (reconstituée depuis le journal pour les anciennes sauvegardes). Les niveaux déjà achetés sont conservés.
- [x] **v0.8 Monde 2 : champ d'astéroïdes** : un monde dure désormais 10 vagues, d'un boss au suivant (bouclier et nanobots se rechargent toujours toutes les 5 vagues). Vagues 11 à 20 : décor de poussière et de rochers sombres, Essaims violets deux fois plus robustes, et trois nouveaux ennemis présentés un par un. *Grappe* (vague 11) : trois cellules à l'œil chacune ; abattue, elle libère 3 éclats indestructibles en éventail vers le vaisseau. *Mineur* (vague 12) : traverse l'écran sans tirer et lâche 4 mines ; une mine abattue explose et détruit les Essaims voisins, une mine ignorée éclate en 6 tirs au bout de 5 s. *Gardien* (vague 13) : escorte une formation en V et rend invulnérables ses 2 voisins les plus proches ; l'abattre fait tomber leurs boucliers. Après le mini-boss du monde 2 (vagues 16 à 19), des astéroïdes annoncés par un chevron rouge tombent droit, en diagonale ou entrent par un côté dans le premier quart de l'écran. Après le boss de la vague 20 : écran de fin de la bêta.
- [x] **v0.8.1 Boss des mondes 2 et 3** : quatre nouveaux boss néon pixel, avec de nouvelles zones annoncées. Monde 2 : la *Tisseuse* (mini-boss, vague 15), une araignée qui tend à travers l'écran un fil passant par le vaisseau ; le fil reste tendu ~3 s et blesse au contact (deux fils en X sous 50 %). L'*Éclipse* (boss, vague 20), un soleil noir qui allume tout l'écran sauf deux refuges d'ombre loin du vaisseau (refuges plus petits qui glissent sous 50 %), escortée de deux *Lunes*, avec des anneaux de tirs lents. Monde 3 : le *Squale* (mini-boss, vague 25), un requin qui charge le long d'un couloir annoncé passant par le vaisseau (rebond sur le mur et sillage de tirs lents sous 50 %). La *Reine* (boss, vague 30), mère des Essaims : la ruche en damier allume les alvéoles du vaisseau, puis l'autre moitié juste après sous 50 % ; dards en éventail et ouvrières. PV fixes : 2 900, 6 450, 6 450, 12 650. Le monde 3 reste derrière la fin de la bêta (vague 20).
- [x] **v0.8.2 Fond du monde 2 : la planète éventrée** : au loin, une planète à la croûte noire striée de rivières de lave ; un morceau arraché laisse voir ses couches jusqu'au cœur en fusion, qui rougeoie et pulse. Le morceau flotte à côté, face brûlante tournée vers elle, et des débris s'échappent de la plaie : le champ d'astéroïdes vient de là. La planète descend lentement au fil du monde. Poussière, rochers du décor et étoiles passent en tons chauds (brun-noir au lieu du bleu nuit du monde 1).
- [ ] **Boss uniques** : concevoir les mini-boss IV et V et les boss IV et V un par un (ils gardent le pattern provisoire en attendant) ; boss final en vague 50.
- [x] **v0.4 Ressenti** : effets sonores et musique synthétisés (aucun fichier audio), vibrations Android, micro-pause et écran rouge à l'impact, traînée du réacteur, flash du canon, recul des ennemis, gains de crédits flottants ; une nébuleuse de couleur différente par monde (5 vagues), avec « MONDE N » dans le HUD et en bannière ; interrupteurs Effets / Musique / Vibrations sur l'écran titre et dans la pause.

## Données

Chaque partie est enregistrée localement (`localStorage`, 200 dernières par pilote) : score, vague, niveau, durée, ennemis détruits, cause de la mort, build final, crédits gagnés, améliorations du hangar, pouvoirs bannis, relances utilisées et, pour chaque montée de niveau, les 3 pouvoirs proposés et celui choisi.

Dans la console du navigateur : `nebuleuse.runs()` pour le journal du pilote actif, `nebuleuse.allRuns()` pour celui de tous les pilotes (avec leur nom), `nebuleuse.profiles()` pour le résumé de chaque pilote, `nebuleuse.stats()` pour le taux de choix de chaque pouvoir (choisi / proposé) du pilote actif.

## Technique

Aucune dépendance ni étape de build : `index.html` + `game.js` (canvas 2D), `icons.js` (tracés des icônes), `fonts/` (polices), `manifest.webmanifest` et `sw.js` pour l'installation et le hors-ligne. Pour tester en local : `python3 -m http.server` puis http://localhost:8000.

Après chaque modification publiée, incrémenter `CACHE` dans `sw.js` pour forcer la mise à jour du cache.

## Crédits

- Icônes des pouvoirs : [game-icons.net](https://game-icons.net), licence [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) — Lorc (Tir multiple, Cadence, Puissance, Perforation, Incendiaire, Missiles, Drones orbitaux, Bouclier, Aimant, Réparation), Caro Asercion (Ricochet), sbed (Coque renforcée), Delapouite (Prime). Rasterisées en pixels et recolorées.
- Polices sous licence SIL Open Font License 1.1 (textes dans `fonts/`) : *Press Start 2P* (CodeMan38) et *Jersey 10* (Sarah Cadigan-Fried).
- Musiques générées par IA avec Gemini (Google) : « Orbiting the Glass Moon » (thème principal, `audio/music.mp3`) et « Beyond the Warp Gate » (thème des boss, `audio/boss.mp3`). Effets sonores synthétisés dans le jeu.
