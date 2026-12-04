/**
 * Patrouilles enregistrées dans les flags de la scène.
 *
 * Une patrouille : { id, name, color, mode, speed, running, visible, autostart, wait,
 *                    tokens: [id de jeton, le meneur d'abord], points: [{ x, y, pause }], created }
 * Les points sont des centres de case, en pixels de scène ; pause en secondes.
 *
 * Les flags de scène se synchronisent seuls chez tous les clients : pas besoin de socket.
 */

import { routeBetween } from "./pathfinding.js";
import { MODULE_ID, FLAG_PATROLS, FLAG_PLAYING, PATROL_DEFAULTS, COLORS, MODES, MAX_PAUSE, SPEED_MIN, SPEED_MAX, setting } from "./constants.js";

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** Complète et corrige une patrouille lue dans les flags. */
export function normalize(raw, id) {
  const p = { ...PATROL_DEFAULTS, ...(raw ?? {}) };
  p.id = raw?.id ?? id;
  p.mode = MODES.includes(p.mode) ? p.mode : "loop";
  p.speed = clamp(Number(p.speed) || PATROL_DEFAULTS.speed, SPEED_MIN, SPEED_MAX);
  p.tokens = Array.isArray(p.tokens) ? p.tokens.filter((x) => typeof x === "string") : [];
  p.points = (Array.isArray(p.points) ? p.points : [])
    .filter((q) => Number.isFinite(q?.x) && Number.isFinite(q?.y))
    .map((q) => ({ x: Math.round(q.x), y: Math.round(q.y), pause: clamp(Number(q.pause) || 0, 0, MAX_PAUSE) }));
  return p;
}

export function getPatrols(scene = canvas?.scene) {
  const raw = scene?.getFlag(MODULE_ID, FLAG_PATROLS) ?? {};
  return Object.entries(raw)
    .filter(([, v]) => v)
    .map(([id, v]) => normalize(v, id))
    .sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
}

export function getPatrol(id, scene = canvas?.scene) {
  const raw = scene?.getFlag(MODULE_ID, FLAG_PATROLS)?.[id];
  return raw ? normalize(raw, id) : null;
}

/** Le jeton est-il déjà dans une patrouille de la scène ? Retourne cette patrouille. */
export function patrolOfToken(tokenId, scene = canvas?.scene) {
  return getPatrols(scene).find((p) => p.tokens.includes(tokenId)) ?? null;
}

export async function createPatrol(data = {}, scene = canvas?.scene) {
  if (!scene) throw new Error("Errant | aucune scène");
  const existing = getPatrols(scene);
  const id = foundry.utils.randomID();
  const n = existing.length + 1;
  const patrol = normalize(
    {
      name: game.i18n.format("ERRANT.Patrol.DefaultName", { n }),
      color: COLORS[(n - 1) % COLORS.length],
      speed: setting("defaultSpeed"),
      ...data,
      id,
      created: Date.now()
    },
    id
  );
  await scene.setFlag(MODULE_ID, `${FLAG_PATROLS}.${id}`, patrol);
  return patrol;
}

export async function updatePatrol(id, changes, scene = canvas?.scene) {
  const current = getPatrol(id, scene);
  if (!current) return null;
  const next = normalize({ ...current, ...changes, id }, id);
  await scene.setFlag(MODULE_ID, `${FLAG_PATROLS}.${id}`, next);
  return next;
}

export async function deletePatrol(id, scene = canvas?.scene) {
  if (!scene) return;
  await scene.unsetFlag(MODULE_ID, `${FLAG_PATROLS}.${id}`);
}

/** Les déplacements tournent-ils sur cette scène (le MJ n'a pas tout figé) ? */
export function isPlaying(scene = canvas?.scene) {
  return scene?.getFlag(MODULE_ID, FLAG_PLAYING) !== false;
}

export async function setPlaying(value, scene = canvas?.scene) {
  if (!scene) return;
  await scene.setFlag(MODULE_ID, FLAG_PLAYING, !!value);
}

/** Un combat a-t-il commencé sur cette scène ? */
export function inCombat(scene = canvas?.scene) {
  if (!scene) return false;
  return game.combats.some((c) => c.started && (!c.scene || c.scene.id === scene.id));
}

/** Tout est-il figé sur cette scène (par le MJ, ou par un combat si le réglage le demande) ? */
export function isFrozen(scene = canvas?.scene) {
  return !isPlaying(scene) || (setting("combatFreeze") && inCombat(scene));
}

/* -------------------------------------------- */
/*  Géométrie                                   */
/* -------------------------------------------- */

/** Taille d'une case de la scène, en pixels. */
export function gridSize(scene = canvas?.scene) {
  return scene?.grid?.size ?? canvas?.grid?.size ?? 100;
}

/** Centre d'un jeton, en pixels de scène. */
export function tokenCenter(doc) {
  const size = gridSize(doc.parent);
  return { x: doc.x + (doc.width * size) / 2, y: doc.y + (doc.height * size) / 2 };
}

/** Coin haut-gauche qu'aurait le jeton s'il était centré sur ce point. */
export function topLeftFor(doc, point) {
  const size = gridSize(doc.parent);
  return { x: Math.round(point.x - (doc.width * size) / 2), y: Math.round(point.y - (doc.height * size) / 2) };
}

/** Aimante un point au centre de sa case (rien sur une scène sans grille). */
export function snapPoint(point) {
  try {
    if (canvas?.grid && !canvas.grid.isGridless) return canvas.grid.getCenterPoint(point);
  } catch {
    /* scène sans grille ou API absente : point brut */
  }
  return { x: Math.round(point.x), y: Math.round(point.y) };
}

/** Le segment a → b traverse-t-il un mur qui bloque le mouvement ? (canvas de la scène affichée) */
export function crossesWall(a, b) {
  try {
    const backend = CONFIG.Canvas.polygonBackends?.move;
    if (!backend?.testCollision) return false;
    return !!backend.testCollision(a, b, { type: "move", mode: "any" });
  } catch {
    return false;
  }
}

/** Segments d'une patrouille (i = du point i au suivant ; la boucle ferme du dernier au premier). */
export function segments(patrol) {
  const pts = patrol.points;
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) out.push({ i, a: pts[i], b: pts[i + 1], closing: false });
  const n = pts.length;
  if (patrol.mode === "loop" && n > 2) out.push({ i: n - 1, a: pts[n - 1], b: pts[0], closing: true });
  return out;
}

/**
 * Indices des segments injoignables : un mur les coupe et aucun détour n'existe
 * (depuis la v0.2, un mur qu'on peut contourner n'est plus un problème).
 */
export function blockedSegments(patrol, scene = canvas?.scene) {
  if (!scene || scene.id !== canvas?.scene?.id) return [];
  return segments(patrol)
    .filter(({ a, b }) => crossesWall(a, b) && !routeBetween(a, b))
    .map(({ i }) => i);
}
