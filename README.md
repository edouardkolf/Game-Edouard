# Nébuleuse

Space shooter roguelite jouable dans le navigateur et installable sur Android (PWA).

## Jouer

https://edouardkolf.github.io/Game-Edouard/

**Installer sur Android :** ouvrir le lien dans Chrome → menu ⋮ → « Installer l'application » (ou « Ajouter à l'écran d'accueil »). Le jeu s'ouvre ensuite en plein écran et fonctionne hors ligne.

**Contrôles :** glisser le doigt n'importe où sur l'écran (déplacement relatif, le doigt ne cache pas le vaisseau). Le tir est automatique. Sur PC : flèches / ZQSD / WASD, `P` pour la pause.

## Feuille de route

- [x] **v0.1 Mouvement et combat** : vaisseau, tir automatique, 3 ennemis (Drone, Kamikaze, Tourelle), vagues de difficulté croissante, mort, meilleur score.
- [ ] **v0.2 Pouvoirs en partie** : XP, montée de niveau, choix 1 parmi 3, synergies.
- [ ] **v0.3 Hangar** : monnaie gagnée en fin de partie, améliorations permanentes, export/import de la sauvegarde.
- [ ] **v0.4 Ressenti** : sons, boss, polish.

## Données

Chaque partie est enregistrée localement (`localStorage`, 200 dernières) : score, vague, durée, ennemis détruits, cause de la mort. Dans la console du navigateur : `nebuleuse.runs()`.

## Technique

Aucune dépendance ni étape de build : `index.html` + `game.js` (canvas 2D), `manifest.webmanifest` et `sw.js` pour l'installation et le hors-ligne. Pour tester en local : `python3 -m http.server` puis http://localhost:8000.

Après chaque modification publiée, incrémenter `CACHE` dans `sw.js` pour forcer la mise à jour du cache.
