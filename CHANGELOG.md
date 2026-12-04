# Changelog

## 0.1.0

Première version : le socle et les patrouilles.

- **Patrouilles tracées** : outil **Tracer** dans la barre d'Errant (clic = point aimanté au centre de la case, clic droit = retirer le dernier, Entrée = terminer, Échap = annuler) ; points déplaçables à la souris avec l'outil **Sélectionner**.
- Parcours en **boucle**, **aller-retour** ou **une fois** ; vitesse de 0,5 à 4 cases/s ; **pause** à chaque point.
- **File de jetons** : les suivants marchent sur la trace du meneur, à une case d'écart.
- Options par patrouille : démarre quand la scène devient active, attend si la route est bloquée, chemin visible des joueurs.
- **Tout figer / Relancer** par scène ; **arrêt automatique pendant les combats** (réglable).
- Panneau du MJ : état de la scène, liste des patrouilles avec leur statut (en marche, pause, attend, figée, arrivée, bloquée…), détail, tracé, réglages.
- Segments qui traversent un mur signalés en orange ; une patrouille qui ne peut pas atteindre un point s'arrête et prévient le MJ.
- Reprise après rechargement : chaque patrouille repart vers son prochain point (réglable).
- Seul le MJ actif donne les ordres de mouvement.
- **API** (`game.modules.get("errant").api`) et hooks `errantArrive`, `errantStatus`.
