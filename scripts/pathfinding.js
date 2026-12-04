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
 * destination est injoignable.
 * @param {{x:number,y:number}} from
 * @param {{x:number,y:number}} to
 * @param {{token?: TokenDocument, scene?: Scene}} [options]
 */
export function findPath(from, to, { token = null, scene = token?.parent ?? canvas?.scene } = {}) {
  if (dist(from, to) < 1) return [];
  if (!canSearch(scene)) return [to];
  const blocked = collider(token?.parent?.id === canvas.scene?.id ? token : null);
  if (!blocked(from, to)) return [to];

  const grid = canvas.grid;
  if (!grid || grid.isGridless || typeof grid.getAdjacentOffsets !== "function") return gridlessPath(from, to, blocked);
  return gridPath(grid, from, to, blocked);
}

/** A* de case en case sur la grille de la scène. */
function gridPath(grid, from, to, blocked) {
  const bounds = sceneBounds();
  const key = (o) => `${o.i},${o.j}`;
  const center = (o) => grid.getCenterPoint(o);
  const start = grid.getOffset(from);
  const goal = grid.getOffset(to);
  const goalKey = key(goal);
  const goalPoint = center(goal);

  const nodes = new Map();
  const open = new Heap();
  const first = { o: start, p: from, g: 0, f: dist(from, goalPoint), parent: null, closed: false };
  nodes.set(key(start), first);
  open.push(first);

  const t0 = performance.now();
  let expanded = 0;
  while (open.size) {
    const node = open.pop();
    if (node.closed) continue;
    node.closed = true;
    if (key(node.o) === goalKey) return finish(node, to, goalPoint);
    if (++expanded > MAX_NODES || (expanded % 200 === 0 && performance.now() - t0 > MAX_MS)) return null;

    for (const o of grid.getAdjacentOffsets(node.o)) {
      const k = key(o);
      let next = nodes.get(k);
      if (next?.closed) continue;
      const p = next?.p ?? center(o);
      if (!inside(bounds, p)) continue;
      const g = node.g + dist(node.p, p);
      if (next && g >= next.g) continue;
      if (blocked(node.p, p)) continue;
      if (!next) {
        next = { o, p, g, f: 0, parent: node, closed: false };
        nodes.set(k, next);
      }
      next.g = g;
      next.parent = node;
      next.f = g + dist(p, goalPoint);
      open.push(next);
    }
  }
  return null;
}

/** Remonte le trajet trouvé ; il se termine au centre de la case d'arrivée. */
function finish(node, to, goalPoint) {
  const out = [];
  for (let n = node; n?.parent; n = n.parent) out.unshift({ x: n.p.x, y: n.p.y });
  if (out.length) out[out.length - 1] = { x: goalPoint.x, y: goalPoint.y };
  return out;
}

/** Scène sans grille : A* sur une grille virtuelle centrée sur le départ, puis lissage. */
function gridlessPath(from, to, blocked) {
  const size = gridSize();
  const bounds = sceneBounds();
  const at = (i, j) => ({ x: from.x + i * size, y: from.y + j * size });
  const key = (i, j) => `${i},${j}`;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

  const nodes = new Map();
  const open = new Heap();
  const first = { i: 0, j: 0, p: from, g: 0, f: dist(from, to), parent: null, closed: false };
  nodes.set(key(0, 0), first);
  open.push(first);

  const t0 = performance.now();
  let expanded = 0;
  while (open.size) {
    const node = open.pop();
    if (node.closed) continue;
    node.closed = true;
    if (dist(node.p, to) <= size * 1.5 && !blocked(node.p, to)) {
      const raw = [];
      for (let n = node; n; n = n.parent) raw.unshift(n.p);
      raw.push(to);
      return smooth(raw, blocked);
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
      const g = node.g + dist(node.p, p);
      if (next && g >= next.g) continue;
      if (blocked(node.p, p)) continue;
      if (!next) {
        next = { i, j, p, g, f: 0, parent: node, closed: false };
        nodes.set(k, next);
      }
      next.g = g;
      next.parent = node;
      next.f = g + dist(p, to);
      open.push(next);
    }
  }
  return null;
}

/** Ne garde que les virages : on file tout droit tant qu'aucun mur ne coupe la route. */
function smooth(points, blocked) {
  const out = [];
  let i = 0;
  while (i < points.length - 1) {
    let j = points.length - 1;
    while (j > i + 1 && blocked(points[i], points[j])) j--;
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
      out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
      break;
    }
    out.push(b);
    run += d;
  }
  const last = out[out.length - 1];
  const snapped = snapPoint(last);
  if (dist(snapped, last) > 1 && !crossesWall(out[out.length - 2] ?? last, snapped)) out[out.length - 1] = snapped;
  return out;
}
