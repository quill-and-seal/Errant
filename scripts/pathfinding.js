/**
 * Recherche de chemin d'Errant : un A* sur les cases de la scène, qui contourne les murs.
 *
 * Les collisions sont testées comme Foundry le fait pour un déplacement (murs qui bloquent le
 * mouvement, portes fermées comprises) : avec Token#checkCollision quand le jeton est sur la
 * scène affichée, sinon avec le backend « move » du canvas.
 *
 * Grille carrée ou hexagonale : on avance de case en case (voisines données par la grille).
 * Scène sans grille : on se sert d'une grille virtuelle de la taille d'une case, puis on lisse
 * le trajet pour ne garder que les virages.
 *
 * Les murs ne sont connus que pour la scène affichée sur ce client : ailleurs, le trajet reste
 * une ligne droite (comportement de la v0.1).
 */

import { gridSize, snapPoint, crossesWall } from "./store.js";
import { setting } from "./constants.js";

/** Au-delà, on abandonne la recherche (destination enfermée ou très lointaine). */
const MAX_NODES = 8000;
const MAX_MS = 400;

const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/** Tas binaire minimal pour l'A*. */
class Heap {
  items = [];

  get size() {
    return this.items.length;
  }

  push(item) {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }

  pop() {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/** Fonction « le segment a → b est-il bloqué ? » pour ce jeton sur cette scène. */
function collider(token) {
  const placeable = token?.object;
  if (placeable?.checkCollision) {
    return (a, b) => {
      try {
        return !!placeable.checkCollision(b, { origin: a, type: "move", mode: "any" });
      } catch {
        return crossesWall(a, b);
      }
    };
  }
  return crossesWall;
}

/* -------------------------------------------- */
/*  Portes (v0.3)                               */
/* -------------------------------------------- */

const doorTypes = () => CONST.WALL_DOOR_TYPES ?? { NONE: 0, DOOR: 1, SECRET: 2 };
const doorStates = () => CONST.WALL_DOOR_STATES ?? { CLOSED: 0, OPEN: 1, LOCKED: 2 };
const NO_MOVE = () => CONST.WALL_MOVEMENT_TYPES?.NONE ?? 0;

/** Murs de la scène affichée coupés par le segment a → b et qui bloquent le passage. */
function wallsAcross(a, b) {
  const out = [];
  const intersects = foundry.utils?.lineSegmentIntersects;
  for (const wall of canvas.scene?.walls ?? []) {
    if (wall.move === NO_MOVE()) continue;
    const [x0, y0, x1, y1] = wall.c;
    const hit = intersects ? intersects(a, b, { x: x0, y: y0 }, { x: x1, y: y1 }) : segmentsCross(a, b, { x: x0, y: y0 }, { x: x1, y: y1 });
    if (hit) out.push(wall);
  }
  return out;
}

function segmentsCross(p1, p2, p3, p4) {
  const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
  if (!d) return false;
  const u = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
  const v = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
  return u > 0 && u < 1 && v > 0 && v < 1;
}

/** Cette porte fermée peut-elle être ouverte au passage ? (jamais une porte verrouillée) */
export function canOpenDoor(wall, { secret = false } = {}) {
  const { DOOR, SECRET } = doorTypes();
  if (wall.ds !== doorStates().CLOSED) return false;
  if (wall.door === DOOR) return true;
  return wall.door === SECRET && secret;
}

/**
 * Fonction « arête » de la recherche : null si a → b est bloqué, sinon { doors } avec les
 * portes fermées qu'il faut ouvrir pour passer (liste vide si la voie est libre).
 */
function edger(token, { doors, secret }) {
  const blocked = collider(token);
  return (a, b) => {
    if (!blocked(a, b)) return NO_DOORS;
    if (!doors) return null;
    const walls = wallsAcross(a, b);
    if (!walls.length || !walls.every((w) => canOpenDoor(w, { secret }))) return null;
    return { doors: walls.map((w) => w.id) };
  };
}

const NO_DOORS = Object.freeze({ doors: [] });

/** Options de portes par défaut : réglages du module (portes secrètes : MJ seulement). */
function doorOptions(options) {
  let doors = options.doors;
  let secret = options.secret;
  try {
    doors ??= setting("useDoors");
    secret ??= !!game.user?.isGM && setting("secretDoors");
  } catch {
    /* réglages pas encore enregistrés */
  }
  return { doors: !!doors, secret: !!secret };
}

/* -------------------------------------------- */
/*  Recherche                                   */
/* -------------------------------------------- */

/** Limites de la scène (zone jouable), en pixels. */
function sceneBounds() {
  const r = canvas?.dimensions?.sceneRect;
  if (!r) return null;
  return { x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height };
}

const inside = (b, p) => !b || (p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1);

/** Les murs de cette scène sont-ils connus ici ? */
export function canSearch(scene) {
  return !!scene && !!canvas?.ready && canvas.scene?.id === scene.id;
}

/**
 * Trajet de `from` à `to` (centres, en pixels de scène) qui contourne les murs.
 * Retourne la liste des points à suivre (sans `from`, avec l'arrivée), ou null si la
 * destination est injoignable. Un point atteint en passant une porte fermée porte
 * `doors: [id de mur]` : il faut ouvrir ces portes avant d'y aller.
 * @param {{x:number,y:number}} from
 * @param {{x:number,y:number}} to
 * @param {{token?: TokenDocument, scene?: Scene, doors?: boolean, secret?: boolean}} [options]
 *   doors : passer par les portes fermées (réglage « useDoors » par défaut) ;
 *   secret : aussi par les portes secrètes (MJ et réglage « secretDoors » par défaut).
 */
export function findPath(from, to, options = {}) {
  const { token = null } = options;
  const scene = options.scene ?? token?.parent ?? canvas?.scene;
  if (dist(from, to) < 1) return [];
  if (!canSearch(scene)) return [to];
  const edge = edger(token?.parent?.id === canvas.scene?.id ? token : null, doorOptions(options));
  // Une porte vaut un petit détour : on préfère un passage déjà ouvert s'il n'est pas bien plus long
  const doorCost = gridSize() * 1.5;

  const direct = edge(from, to);
  if (direct && !direct.doors.length) return [{ x: to.x, y: to.y }];

  const grid = canvas.grid;
  if (!grid || grid.isGridless || typeof grid.getAdjacentOffsets !== "function") return gridlessPath(from, to, edge, doorCost);
  return gridPath(grid, from, to, edge, doorCost);
}

/** A* de case en case sur la grille de la scène. */
function gridPath(grid, from, to, edge, doorCost) {
  const bounds = sceneBounds();
  const key = (o) => `${o.i},${o.j}`;
  const center = (o) => grid.getCenterPoint(o);
  const start = grid.getOffset(from);
  const goal = grid.getOffset(to);
  const goalKey = key(goal);
  const goalPoint = center(goal);

  const nodes = new Map();
  const open = new Heap();
  const first = { o: start, p: from, g: 0, f: dist(from, goalPoint), parent: null, doors: null, closed: false };
  nodes.set(key(start), first);
  open.push(first);

  const t0 = performance.now();
  let expanded = 0;
  while (open.size) {
    const node = open.pop();
    if (node.closed) continue;
    node.closed = true;
    if (key(node.o) === goalKey) return finish(node, goalPoint);
    if (++expanded > MAX_NODES || (expanded % 200 === 0 && performance.now() - t0 > MAX_MS)) return null;

    for (const o of grid.getAdjacentOffsets(node.o)) {
      const k = key(o);
      let next = nodes.get(k);
      if (next?.closed) continue;
      const p = next?.p ?? center(o);
      if (!inside(bounds, p)) continue;
      const base = node.g + dist(node.p, p);
      if (next && base >= next.g) continue;
      const e = edge(node.p, p);
      if (!e) continue;
      const g = base + (e.doors.length ? doorCost : 0);
      if (next && g >= next.g) continue;
      if (!next) {
        next = { o, p, g, f: 0, parent: node, doors: null, closed: false };
        nodes.set(k, next);
      }
      next.g = g;
      next.parent = node;
      next.doors = e.doors.length ? e.doors : null;
      next.f = g + dist(p, goalPoint);
      open.push(next);
    }
  }
  return null;
}

/** Remonte le trajet trouvé ; il se termine au centre de la case d'arrivée. */
function finish(node, goalPoint) {
  const out = [];
  for (let n = node; n?.parent; n = n.parent) out.unshift(withDoors({ x: n.p.x, y: n.p.y }, n.doors));
  if (out.length) out[out.length - 1] = withDoors({ x: goalPoint.x, y: goalPoint.y }, node.doors);
  return out;
}

const withDoors = (p, doors) => (doors?.length ? { ...p, doors } : p);

/** Scène sans grille : A* sur une grille virtuelle centrée sur le départ, puis lissage. */
function gridlessPath(from, to, edge, doorCost) {
  const size = gridSize();
  const bounds = sceneBounds();
  const at = (i, j) => ({ x: from.x + i * size, y: from.y + j * size });
  const key = (i, j) => `${i},${j}`;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

  const nodes = new Map();
  const open = new Heap();
  const first = { i: 0, j: 0, p: from, g: 0, f: dist(from, to), parent: null, doors: null, closed: false };
  nodes.set(key(0, 0), first);
  open.push(first);

  const t0 = performance.now();
  let expanded = 0;
  while (open.size) {
    const node = open.pop();
    if (node.closed) continue;
    node.closed = true;
    const last = dist(node.p, to) <= size * 1.5 ? edge(node.p, to) : null;
    if (last) {
      const raw = [];
      for (let n = node; n; n = n.parent) raw.unshift(withDoors(n.p, n.doors));
      raw.push(withDoors({ x: to.x, y: to.y }, last.doors));
      return smooth(raw, edge);
    }
    if (++expanded > MAX_NODES || (expanded % 200 === 0 && performance.now() - t0 > MAX_MS)) return null;

    for (const [di, dj] of dirs) {
      const i = node.i + di;
      const j = node.j + dj;
      const k = key(i, j);
      let next = nodes.get(k);
      if (next?.closed) continue;
      const p = at(i, j);
      if (!inside(bounds, p)) continue;
      const base = node.g + dist(node.p, p);
      if (next && base >= next.g) continue;
      const e = edge(node.p, p);
      if (!e) continue;
      const g = base + (e.doors.length ? doorCost : 0);
      if (next && g >= next.g) continue;
      if (!next) {
        next = { i, j, p, g, f: 0, parent: node, doors: null, closed: false };
        nodes.set(k, next);
      }
      next.g = g;
      next.parent = node;
      next.doors = e.doors.length ? e.doors : null;
      next.f = g + dist(p, to);
      open.push(next);
    }
  }
  return null;
}

/**
 * Ne garde que les virages : on file tout droit tant que la voie est libre. Les passages de
 * porte restent des étapes à part (on ne coupe pas à travers une porte fermée).
 */
function smooth(points, edge) {
  const out = [];
  let i = 0;
  while (i < points.length - 1) {
    let j = points.length - 1;
    while (j > i + 1) {
      const e = edge(points[i], points[j]);
      if (e && !e.doors.length && !points.slice(i + 1, j + 1).some((q) => q.doors)) break;
      j--;
    }
    out.push(points[j]);
    i = j;
  }
  return out;
}

/* -------------------------------------------- */
/*  Trajets entre points de patrouille (affichage) */
/* -------------------------------------------- */

/** « a>b » → trajet (sans a) ou null ; vidé quand les murs ou la scène changent. */
const routeCache = new Map();

export function clearRouteCache() {
  routeCache.clear();
}

/**
 * Trajet entre deux points de la scène affichée, mis en cache (pour dessiner les détours et
 * repérer les points injoignables sans relancer la recherche à chaque image).
 */
export function routeBetween(a, b) {
  const k = `${a.x},${a.y}>${b.x},${b.y}`;
  if (!routeCache.has(k)) {
    if (routeCache.size > 500) routeCache.clear();
    routeCache.set(k, findPath(a, b));
  }
  return routeCache.get(k);
}

/** Longueur d'une ligne brisée. */
export function pathLength(points) {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += dist(points[i - 1], points[i]);
  return len;
}

/**
 * Coupe une ligne brisée `gap` pixels avant sa fin. Retourne null si elle est trop courte.
 * Le dernier point est aimanté au centre de sa case quand c'est possible.
 */
export function stopShort(points, gap) {
  const total = pathLength(points);
  const keep = total - gap;
  if (keep <= 1) return null;
  const out = [points[0]];
  let run = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const d = dist(a, b);
    if (run + d >= keep) {
      const k = (keep - run) / (d || 1);
      out.push(withDoors({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, b.doors));
      break;
    }
    out.push(b);
    run += d;
  }
  const last = out[out.length - 1];
  const snapped = snapPoint(last);
  if (!last.doors && dist(snapped, last) > 1 && !crossesWall(out[out.length - 2] ?? last, snapped)) out[out.length - 1] = snapped;
  return out;
}
