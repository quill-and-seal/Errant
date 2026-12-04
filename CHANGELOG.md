# Changelog

## 0.4.0

Les PNJ vivants.

- **Onglet PNJ** dans le panneau : sélectionne des jetons et clique sur **Donner vie aux jetons sélectionnés**. Chacun reçoit un comportement, réglable dans sa fiche.
- **Errance dans une Région** : le PNJ va de case en case au hasard dans la Région, avec une pause réglable entre deux pas. Il contourne les murs et ouvre les portes comme les autres.
- **Rester** : le PNJ va dans la Région et s'y arrête.
- **Routines selon l'heure du monde** : plusieurs étapes, chacune avec son heure, sa Région et son mode (errer ou rester). Le forgeron va à la forge à 8 h, à la taverne à 19 h. L'étape change quand l'heure du monde avance.
- **Guet** : quand un PNJ voit un jeton de joueur (à portée et sans mur qui bloque la vue), il peut **s'arrêter** tant qu'il le voit, ou **le poursuivre**. Il peut aussi **prévenir le MJ** (notification et message privé).
- Le guet marche aussi pour les gardes en patrouille : une patrouille dont un jeton a repéré un joueur s'arrête, puis reprend.
- API : `getBehavior`, `setBehavior`, `updateBehavior`, `getCurrentStep`, `getLifeStatus`, `worldMinutes`, et le hook `errantSpotted` (`{ scene, watcher, target, reaction }`).
- Le panneau ne se redessine plus pendant qu'on tape dans un champ.

## 0.3.0

Les portes.

- **Ouvrir au passage** : patrouilles, « aller à » et suiveurs passent par les portes fermées. Le meneur s'arrête devant, l'ouvre, et le groupe passe.
- **Refermer derrière soi** : la porte se referme quand tout le groupe l'a franchie (sauf si quelqu'un se tient dans l'embrasure).
- **Porte verrouillée** : on ne l'ouvre jamais, le jeton fait un détour ; s'il n'y en a pas, le point est injoignable.
- **Portes secrètes** : réservées aux jetons déplacés par le MJ, et seulement si le réglage est activé (désactivé par défaut).
- Le tracé des patrouilles marque d'un losange chaque porte à ouvrir.
- **Palisade** : ses murs, grilles et portes sont pris en compte ; ses barreaux cachés, qui ne bloquent que la lumière, ne gênent pas les déplacements.
- Nouveaux réglages : ouvrir les portes au passage, les refermer derrière soi, portes secrètes pour les PNJ.
- Les joueurs ouvrent les portes avec leurs propres droits : une porte qu'ils ne peuvent pas ouvrir arrête leur jeton devant.

## 0.2.0

Le déplacement intelligent.

- **Aller à** : sélectionne un ou plusieurs jetons, survole la destination et appuie sur **G**. Ils y vont en **contournant les murs** (portes fermées comprises). Pour le MJ, et pour les joueurs sur leurs propres jetons (réglable).
- **Ordre de marche** : à plusieurs, les jetons marchent en file dans l'ordre où ils ont été sélectionnés, à une case d'écart.
- **Suivre un jeton** : sélectionne des jetons, survole celui à suivre et appuie sur **F**. Ils le rejoignent en file chaque fois qu'il s'arrête. **F** sans jeton survolé : ils arrêtent. Le panneau du MJ liste qui suit qui.
- **Patrouilles qui contournent les obstacles** : un mur entre deux points n'arrête plus la patrouille, le jeton fait le détour. Le tracé montre le détour ; seul un point vraiment injoignable reste signalé en orange.
- Touches modifiables dans **Configurer les contrôles** ; nouveaux réglages : vitesse d'« aller à » et du suivi, « aller à » et « suivre » pour les joueurs.
- API : `goTo`, `findPath`, `follow`, `unfollow`, `getFollowTarget`, `getFollowLinks`.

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
