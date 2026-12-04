# Errant

Déplacements automatisés des jetons pour **Foundry VTT v14**. Des **patrouilles** tracées par le MJ, que les jetons suivent seuls (gardes en ronde, marchande qui fait sa tournée…), et depuis la v0.2 un **« aller à »** et un **« suivre »** qui contournent les murs, pour le MJ comme pour les joueurs.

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

### Aller à et suivre (v0.2)

- **Aller à** : sélectionne un ou plusieurs jetons, survole la destination et appuie sur **G**. Ils y vont en contournant les murs et les portes fermées.
- **Ordre de marche** : à plusieurs, ils marchent en file dans l'ordre où tu les as sélectionnés, à une case d'écart. Le premier sélectionné mène.
- **Suivre** : sélectionne des jetons, survole celui à suivre et appuie sur **F**. Ils le rejoignent en file chaque fois qu'il s'arrête. **F** sans jeton survolé : ils arrêtent de suivre. Le panneau du MJ liste qui suit qui, avec un bouton pour défaire chaque lien.
- Les touches se changent dans **Configurer les contrôles**. Les joueurs peuvent s'en servir sur leurs propres jetons, sauf si le MJ le désactive.

### Portes (v0.3)

- Les jetons **ouvrent les portes fermées** sur leur route : le meneur s'arrête devant, l'ouvre, et le groupe passe. La porte est **refermée** quand tout le groupe l'a franchie.
- Une **porte verrouillée** n'est jamais ouverte : le jeton fait un détour, ou le point est signalé injoignable.
- Les **portes secrètes** ne servent qu'aux jetons déplacés par le MJ, si le réglage est activé.
- Sur le tracé d'une patrouille, un petit losange marque chaque porte à ouvrir.
- Avec **Palisade**, ses murs, grilles et portes sont pris en compte comme les autres ; ses barreaux cachés (lumière seulement) ne gênent pas.

### PNJ vivants (v0.4)

Dans l'onglet **PNJ** du panneau, sélectionne des jetons et clique sur **Donner vie aux jetons sélectionnés**. Dans la fiche d'un PNJ :

- **Où il vit** : une ou plusieurs étapes, chacune avec une **Région** et un mode. **Errer** : il se promène au hasard dans la Région, avec une pause entre deux pas. **Rester** : il y va et s'arrête.
- **Routine** : avec plusieurs étapes, chacune commence à son heure (heure du monde de Foundry). Le forgeron va à la forge à 8 h et à la taverne à 19 h.
- **Guet** : quand il voit un jeton de joueur (à portée, sans mur qui bloque la vue), il peut **s'arrêter** tant qu'il le voit, ou **le poursuivre** (il le suit jusqu'à ce que tu défasses le lien). Il peut aussi **prévenir le MJ**. Ça marche aussi pour un garde en patrouille.

Un jeton dans une patrouille en marche, ou qui suit quelqu'un, laisse de côté son errance tant que ça dure. Les PNJ ne bougent que sur la scène affichée par le MJ.

### Toute la scène

- **Tout figer / Relancer** en haut du panneau : arrête ou reprend tous les déplacements de la scène.
- **Combat** : au début d'un combat sur la scène, tout se fige ; à la fin, tout reprend (réglable).
- Les suiveurs se figent aussi ; « aller à » reste toujours possible.

### Ce que voient les joueurs

Les jetons qui marchent, et seulement les chemins marqués « visibles des joueurs ». Ils ont « aller à » et « suivre » sur leurs propres jetons.

### Murs

Depuis la v0.2, Errant contourne les murs : il cherche un trajet case par case (grille carrée, hexagonale ou sans grille) et le jeton fait le détour. Sur le tracé, un segment coupé par un mur est dessiné par son détour. Seul un point **injoignable** (pièce fermée, porte verrouillée) reste en orange ; si le jeton ne peut pas l'atteindre, la patrouille s'arrête et le MJ est prévenu.

Les murs ne sont connus que sur la scène affichée : une patrouille qui tourne sur la scène active pendant que le MJ en regarde une autre marche en ligne droite, comme en v0.1.

### Plusieurs MJ

Seul le **MJ actif** (celui que Foundry désigne) donne les ordres de mouvement, pour qu'ils ne soient pas envoyés deux fois.

## Réglages

Dans le panneau (roue dentée) ou dans les réglages du module : vitesse par défaut des patrouilles, vitesse d'« aller à » et du suivi, tracés visibles du MJ, arrêt en combat, rotation des jetons dans le sens de la marche, reprise après rechargement, « aller à » et « suivre » pour les joueurs, portes ouvertes au passage et refermées derrière soi, portes secrètes pour les PNJ.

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

// v0.2 — aller quelque part en contournant les murs, en file derrière le premier
await errant.goTo([leader, follower], { x: 2050, y: 1250 }, { speed: 3 });
errant.getBehavior(token);                // v0.4 : { steps, pause, speed, watch }
errant.setBehavior(token, { steps: [{ at: 480, region: regionId, mode: "wander" }] });
errant.getLifeStatus(token);              // { state: "walking" | "resting" | … }
errant.findPath(from, to);                // trajet sans le départ, ou null si injoignable
                                          // v0.3 : point.doors = portes à ouvrir ; options { token, doors, secret }
await errant.follow([garde], capitaine);  // unfollow, getFollowTarget, getFollowLinks
```

Hooks : `errantSpotted` (`{ scene, watcher, target, reaction }`, quand un PNJ voit un jeton de joueur), `errantArrive` (`{ scene, patrol, index, token }`, quand un meneur atteint un point) et `errantStatus` (état d'une patrouille modifié).

## Feuille de route

Voir [ROADMAP.md](ROADMAP.md).
