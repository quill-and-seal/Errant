/**
 * Déplacement intelligent (v0.2) : « Aller à » et « Suivre un jeton ».
 *
 * Aller à : on survole une destination et on appuie sur la touche (G par défaut). Les jetons
 * sélectionnés y vont en contournant les murs. À plusieurs, ils marchent en file dans l'ordre
 * où ils ont été sélectionnés (ordre de marche) : le premier mène, les autres suivent sa trace
 * à une case d'écart. Ça marche pour le MJ et pour les joueurs, sur leurs propres jetons : chacun
 * calcule le trajet chez lui et Foundry le synchronise chez tout le monde.
 *
 * Suivre : on survole un jeton et on appuie sur la touche (F par défaut). Les jetons sélectionnés
 * le suivent désormais à distance, en file, chaque fois qu'il s'arrête. Même touche sans jeton
 * survolé : ils arrêtent de suivre. Le lien est un flag du suiveur ; c'est le MJ actif qui donne
 * les ordres de mouvement des suiveurs, comme pour les patrouilles.
 */

import { MODULE_ID, FLAG_FOLLOW, t, setting, warn } from "./constants.js";
import { gridSize, tokenCenter, patrolOfToken, isFrozen } from "./store.js";
import { engine, moveAlong, subdivide, Trail } from "./engine.js";
import { findPath, stopShort } from "./pathfinding.js";

const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/* -------------------------------------------- */
/*  Aller à                                     */
/* -------------------------------------------- */

/** Jetons sélectionnés que ce joueur peut déplacer, dans l'ordre de sélection. */
function controlledDocs() {
  return (canvas.tokens?.controlled ?? []).map((tk) => tk.document).filter((doc) => doc?.isOwner);
}

/**
 * Envoie des jetons vers un point en contournant les murs, en file derrière le premier.
 * Résout true si le meneur a un trajet.
 * @param {TokenDocument[]} docs  le meneur d'abord
 * @param {{x:number, y:number}} destination  centre visé, en pixels de scène
 * @param {{speed?: number}} [options]
 */
export async function goTo(docs, destination, { speed = setting("gotoSpeed") } = {}) {
  docs = docs.filter(Boolean);
  if (!docs.length) return false;
  const scene = docs[0].parent;
  const size = gridSize(scene);
  const leader = docs[0];
  const start = tokenCenter(leader);
  const route = findPath(start, destination, { token: leader, scene });
  if (!route) {
    ui.notifications?.warn(t("Notify.Unreachable", { name: leader.name }));
    return false;
  }
  const leaderPath = [start, ...route];

  const moves = [moveAlong(leader, subdivide(leaderPath, size), { speed })];
  docs.slice(1).forEach((doc, i) => {
    const from = tokenCenter(doc);
    // Rejoindre la position du meneur, puis prendre sa trace ; s'arrêter (i + 1) cases avant lui.
    const join = findPath(from, start, { token: doc, scene });
    if (!join) return ui.notifications?.warn(t("Notify.Unreachable", { name: doc.name }));
    const trail = new Trail(from);
    for (const p of [...join, ...route]) trail.push(p);
    const path = stopShort(trail.slice(trail.start, trail.end), (i + 1) * size);
    if (path && path.length > 1) moves.push(moveAlong(doc, subdivide(path, size), { speed }));
  });
  const results = await Promise.all(moves);
  return results[0] !== false;
}

/** Touche « Aller à » : les jetons sélectionnés vont vers la case sous la souris. */
export function onGoToKey() {
  if (!canvas?.ready) return false;
  if (!game.user.isGM && !setting("playerMoves")) return false;
  const docs = controlledDocs().filter((doc) => {
    const patrol = patrolOfToken(doc.id, doc.parent);
    if (patrol?.running) {
      ui.notifications?.warn(t("Notify.InPatrol", { token: doc.name, name: patrol.name }));
      return false;
    }
    return true;
  });
  if (!docs.length) {
    ui.notifications?.warn(t("Notify.NoControlled"));
    return true;
  }
  const mouse = canvas.mousePosition;
  if (!mouse) return false;
  let target = { x: mouse.x, y: mouse.y };
  try {
    if (!canvas.grid.isGridless) target = canvas.grid.getCenterPoint(target);
  } catch {
    /* point brut */
  }
  goTo(docs, target).catch((err) => warn("aller à", err));
  return true;
}

/* -------------------------------------------- */
/*  Suivre un jeton                             */
/* -------------------------------------------- */

/** Le jeton que suit ce jeton (id), ou null. */
export function followTarget(doc) {
  const f = doc?.getFlag(MODULE_ID, FLAG_FOLLOW);
  return typeof f?.target === "string" ? f.target : null;
}

/** Jetons de la scène qui suivent `targetId`, dans l'ordre où ils ont commencé à le suivre. */
export function followersOf(targetId, scene) {
  return scene.tokens
    .filter((doc) => followTarget(doc) === targetId)
    .sort((a, b) => (a.getFlag(MODULE_ID, FLAG_FOLLOW)?.at ?? 0) - (b.getFlag(MODULE_ID, FLAG_FOLLOW)?.at ?? 0));
}

/** Tous les liens de suivi de la scène : [{ follower, target }]. */
export function followLinks(scene) {
  return scene.tokens
    .map((doc) => ({ follower: doc, target: scene.tokens.get(followTarget(doc)) }))
    .filter((l) => l.target);
}

/** Fait suivre `targetDoc` aux jetons donnés (ou arrête de suivre si targetDoc est null). */
export async function setFollow(docs, targetDoc) {
  const now = Date.now();
  await Promise.all(
    docs.map((doc, i) => {
      if (!targetDoc) return followTarget(doc) ? doc.unsetFlag(MODULE_ID, FLAG_FOLLOW) : null;
      if (doc.id === targetDoc.id) return null;
      return doc.setFlag(MODULE_ID, FLAG_FOLLOW, { target: targetDoc.id, at: now + i });
    })
  );
}

/** Touche « Suivre » : les jetons sélectionnés suivent le jeton survolé, ou arrêtent de suivre. */
export function onFollowKey() {
  if (!canvas?.ready) return false;
  if (!game.user.isGM && !setting("playerMoves")) return false;
  const hovered = canvas.tokens?.hover?.document ?? null;
  const docs = controlledDocs().filter((doc) => doc.id !== hovered?.id);
  if (!docs.length) {
    ui.notifications?.warn(t("Notify.NoControlled"));
    return true;
  }
  const names = docs.map((d) => d.name).join(", ");
  setFollow(docs, hovered)
    .then(() => ui.notifications?.info(hovered ? t("Notify.Follow", { tokens: names, target: hovered.name }) : t("Notify.Unfollow", { tokens: names })))
    .catch((err) => warn("suivre", err));
  return true;
}

/**
 * Ordres de mouvement des suiveurs (MJ actif seulement) : quand un jeton suivi s'arrête,
 * ses suiveurs le rejoignent en file, à une case d'écart chacun.
 */
class Followers {
  /** id du jeton suivi → minuterie */
  #timers = new Map();
  /** id du suiveur → déplacement en cours */
  #moving = new Map();
  /** suiveurs à relancer quand leur déplacement en cours se termine */
  #again = new Set();

  /** Un jeton a bougé : ses suiveurs se mettront en route quand il s'arrêtera. */
  onMoved(doc) {
    if (!engine.isLeader) return;
    if (!doc.parent?.tokens.some((d) => followTarget(d) === doc.id)) return;
    clearTimeout(this.#timers.get(doc.id));
    this.#timers.set(
      doc.id,
      setTimeout(() => {
        this.#timers.delete(doc.id);
        this.#afterAnimation(doc).catch((err) => warn("suivre", err));
      }, 250)
    );
  }

  async #afterAnimation(doc) {
    await doc.object?.movementAnimationPromise;
    this.catchUp(doc);
  }

  /** Les suiveurs de `targetDoc` le rejoignent. */
  catchUp(targetDoc) {
    const scene = targetDoc.parent;
    if (!scene || !engine.isLeader || isFrozen(scene)) return;
    const size = gridSize(scene);
    followersOf(targetDoc.id, scene).forEach((doc, i) => {
      if (patrolOfToken(doc.id, scene)?.running) return;
      if (this.#moving.has(doc.id)) return this.#again.add(doc.id);
      const from = tokenCenter(doc);
      const goal = tokenCenter(targetDoc);
      if (dist(from, goal) <= (i + 1) * size * 1.05) return;
      const route = findPath(from, goal, { token: doc, scene });
      if (!route) return;
      const path = stopShort([from, ...route], (i + 1) * size);
      if (!path || path.length < 2) return;
      const move = moveAlong(doc, subdivide(path, size), { speed: setting("gotoSpeed") }).finally(() => {
        this.#moving.delete(doc.id);
        if (this.#again.delete(doc.id)) this.catchUp(targetDoc);
      });
      this.#moving.set(doc.id, move);
    });
  }

  /** Après un « tout figer » levé ou un combat fini : chacun rejoint son meneur. */
  catchUpAll(scene) {
    if (!scene || !engine.isLeader) return;
    const targets = new Set(scene.tokens.map((d) => followTarget(d)).filter(Boolean));
    for (const id of targets) {
      const doc = scene.tokens.get(id);
      if (doc) this.catchUp(doc);
    }
  }
}

export const followers = new Followers();
