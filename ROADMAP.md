# Feuille de route d'Errant

Une base de déplacement commune, puis on empile les comportements version après version.

## v0.1 — Socle et patrouilles ✓

- Moteur de déplacement commun (MJ actif), basé sur l'API de mouvement de Foundry v14.
- Patrouilles tracées : boucle, aller-retour, une fois ; vitesse ; pauses ; file de jetons.
- Tout figer / relancer par scène ; arrêt automatique pendant les combats.
- Chemins visibles des joueurs au choix.
- API publique et hooks pour les autres modules.

## v0.2 — Déplacement intelligent ✓

- « Aller à » d'un clic, en contournant les murs (recherche de chemin de Foundry), pour le MJ et pour les joueurs sur leurs jetons.
- Suivre un jeton, ordre de marche.
- Patrouilles qui contournent les obstacles entre deux points.

## v0.3 — Portes ✓

- Ouvrir une porte au passage, la refermer derrière soi.
- Porte verrouillée : détour.
- Murs de Palisade pris en compte.

## v0.4 — PNJ vivants ✓

- Errance dans une Région.
- Routines selon l'heure du monde.
- Réaction quand un PNJ voit un joueur.

## Ponts

- **Otium** : clients et serveurs qui circulent seuls pendant le service.
- **Tellus** : trajets qui suivent les lieux et la vie de l'écosystème.
