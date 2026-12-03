# Errant

Déplacements automatisés des jetons pour **Foundry VTT v14**. En v0.1 : des **patrouilles** tracées par le MJ, que les jetons suivent seuls (gardes en ronde, marchande qui fait sa tournée…), synchronisées chez tous les joueurs.

Errant s'appuie sur l'API de mouvement de Foundry v14 : il décide où vont les jetons, Foundry les y emmène et anime le trajet chez tout le monde.

Un module de l'atelier [Quill & Seal](https://github.com/quill-and-seal).

## Installation

Dans Foundry, **Modules complémentaires → Installer un module**, puis colle ce lien de manifeste :

```
https://github.com/quill-and-seal/Errant/releases/latest/download/module.json
```

## Utilisation

1. Active le module dans ton monde.
2. Dans la barre d'outils de gauche, ouvre le groupe **Errant** (icône de route). Le panneau d'Errant s'ouvre.
3. Clique sur **Tracer une patrouille**, puis pose les points sur la carte (clic = point aimanté au centre de la case, clic droit = retirer le dernier, **Entrée** = terminer, **Échap** = annuler).
4. Dans le détail de la patrouille, ajoute un ou plusieurs jetons (liste, ou **Ajouter les jetons sélectionnés**), puis **Lancer**.

### Une patrouille

- **Parcours** : boucle, aller-retour ou une fois.
- **Vitesse** : de 0,5 à 4 cases par seconde.
- **Pause** à chaque point, en secondes.
- **File** : plusieurs jetons marchent l'un derrière l'autre, à une case d'écart ; le premier de la liste mène.
- **Options** : démarre quand la scène devient active, attend si un autre jeton occupe le point suivant, chemin visible des joueurs.
- Avec l'outil **Sélectionner**, clic sur un chemin pour l'ouvrir ; sur la patrouille ouverte, **glisse un point** pour le déplacer.

### Toute la scène

- **Tout figer / Relancer** en haut du panneau : arrête ou reprend tous les déplacements de la scène.
- **Combat** : au début d'un combat sur la scène, tout se fige ; à la fin, tout reprend (réglable).

### Ce que voient les joueurs

Les jetons qui marchent, et seulement les chemins marqués « visibles des joueurs ». Ils n'ont pas d'outil en v0.1 ; l'« aller à » sur leur propre jeton arrive en v0.2.

### Murs

En v0.1, Errant ne contourne pas les obstacles : un segment qui traverse un mur est signalé en orange, et si le jeton ne peut pas atteindre un point, la patrouille s'arrête et le MJ est prévenu. Le contournement automatique arrive en v0.2, avec la recherche de chemin de Foundry.

### Plusieurs MJ

Seul le **MJ actif** (celui que Foundry désigne) donne les ordres de mouvement, pour qu'ils ne soient pas envoyés deux fois.

## Réglages

Dans le panneau (roue dentée) ou dans les réglages du module : vitesse par défaut, tracés visibles du MJ, arrêt en combat, rotation des jetons dans le sens de la marche, reprise après rechargement.

## API

`game.modules.get("errant").api`, pour les autres modules (Otium, Tellus…) et les macros :

```js
const errant = game.modules.get("errant").api;

errant.getPatrols(scene);                 // patrouilles de la scène (par défaut : celle affichée)
errant.createPatrol({ name, points, tokens, mode, speed, running }, scene);
errant.updatePatrol(id, changes, scene);
errant.startPatrol(id, scene);            // stopPatrol, resetPatrol, deletePatrol
errant.getStatus(id);                     // { state: "moving" | "paused" | "waiting" | "done" | "blocked", point }

errant.freeze(scene);                     // unfreeze, isFrozen, isPlaying

// Déplacer un jeton le long de points (centres de case) avec le moteur d'Errant — chez un MJ
await errant.moveToken(token, [{ x: 1250, y: 850 }, { x: 1450, y: 850 }], { speed: 2 });
```

Hooks : `errantArrive` (`{ scene, patrol, index, token }`, quand un meneur atteint un point) et `errantStatus` (état d'une patrouille modifié).

## Feuille de route

Voir [ROADMAP.md](ROADMAP.md).
