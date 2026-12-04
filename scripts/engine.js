/**
 * Moteur de déplacement d'Errant.
 *
 * Il ne tourne que chez le MJ actif (game.users.activeGM) : c'est lui qui donne les ordres
 * de mouvement, et Foundry les synchronise et les anime chez tout le monde.
 *
 * Chaque patrouille en marche a un « Runner » : une boucle qui envoie le meneur de point en
 * point avec l'API de mouvement de Foundry v14 (TokenDocument#move), attend les pauses, et fait
 * suivre les autres jetons en file sur la trace du meneur.
 *
 * Les trajets sont découpés en checkpoints d'une case : quand tout se fige (bouton du MJ,
 * combat), les jetons s'arrêtent à la case suivante au lieu de finir leur segment.
 */

import { MODULE_ID, FLAG_PROGRESS, log, warn, t, setting, sleep } from "./constants.js";
import { getPatrols, getPatrol, updatePatrol, isFrozen, gridSize, tokenCenter, topLeftFor } from "./store.js";
import { findPath, pathLength } from "./pathfinding.js";

const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/** Découpe une ligne brisée en pas d'une case au plus (sans le point de départ). */
export function subdivide(points, size) {
  const out = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = dist(a, b);
    if (len < 1) continue;
    const n = Math.max(1, Math.ceil(len / size));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

/**
 * Déplace un jeton le long de centres de case, en checkpoints.
 * Résout true si le jeton a été déplacé jusqu'au bout, false sinon.
 * Utilisable par d'autres modules via l'API (MJ uniquement).
 */
export async function moveAlong(doc, centers, { speed = 1.5, autoRotate = setting("autoRotate") } = {}) {
  if (!doc || !centers.length) return true;
  const waypoints = centers.map((c) => ({ ...topLeftFor(doc, c), checkpoint: true, explicit: true }));
  try {
    const ok = await doc.move(waypoints, {
      autoRotate,
      showRuler: false,
      animation: { movementSpeed: speed }
    });
    return ok !== false;
  } catch (err) {
    warn("déplacement impossible", doc.name, err);
    return false;
  }
}

/* -------------------------------------------- */
/*  Trace du meneur (pour la file)              */
/* -------------------------------------------- */

export class Trail {
  pts = [];

  constructor(start) {
    this.pts.push({ x: start.x, y: start.y, s: 0 });
  }

  get start() {
    return this.pts[0].s;
  }

  get end() {
    return this.pts[this.pts.length - 1].s;
  }

  push(p) {
    const last = this.pts[this.pts.length - 1];
    const d = dist(last, p);
    if (d < 1) return;
    this.pts.push({ x: p.x, y: p.y, s: last.s + d });
  }

  /** Point à l'abscisse s le long de la trace. */
  at(s) {
    const pts = this.pts;
    if (s <= pts[0].s) return { x: pts[0].x, y: pts[0].y };
    for (let i = 1; i < pts.length; i++) {
      if (s <= pts[i].s) {
        const a = pts[i - 1];
        const b = pts[i];
        const k = (s - a.s) / (b.s - a.s || 1);
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      }
    }
    const l = pts[pts.length - 1];
    return { x: l.x, y: l.y };
  }

  /** Ligne brisée de s0 à s1 (sommets intermédiaires compris). */
  slice(s0, s1) {
    const out = [this.at(s0)];
    for (const p of this.pts) if (p.s > s0 && p.s < s1) out.push({ x: p.x, y: p.y });
    out.push(this.at(s1));
    return out;
  }

  /** Oublie ce qui est plus loin que `keep` derrière la fin. */
  prune(keep) {
    const limit = this.end - keep;
    while (this.pts.length > 2 && this.pts[1].s < limit) this.pts.shift();
  }
}

/* -------------------------------------------- */
/*  Une patrouille en marche                    */
/* -------------------------------------------- */

class Runner {
  stopped = false;
  sleeper = null;
  trail = null;

  constructor(engine, scene, patrolId, signature) {
    this.engine = engine;
    this.scene = scene;
    this.id = patrolId;
    this.signature = signature;
  }

  get patrol() {
    return getPatrol(this.id, this.scene);
  }

  docs(patrol) {
    return patrol.tokens.map((id) => this.scene.tokens.get(id)).filter(Boolean);
  }

  start() {
    this.loop().catch((err) => {
      warn("patrouille interrompue", this.id, err);
      this.engine.setStatus(this.id, { state: "error", message: err?.message ?? String(err) });
    });
  }

  stop() {
    this.stopped = true;
    this.sleeper?.abort();
    const patrol = this.patrol;
    if (!patrol) return;
    for (const doc of this.docs(patrol)) {
      try {
        doc.stopMovement?.();
      } catch {
        /* déjà arrêté */
      }
    }
  }

  async wait(ms) {
    this.sleeper = sleep(ms);
    const done = await this.sleeper;
    this.sleeper = null;
    return done && !this.stopped;
  }

  /** Une case occupée par un jeton étranger à la patrouille ? */
  occupied(point, patrol) {
    const size = gridSize(this.scene);
    return this.scene.tokens.some((doc) => !patrol.tokens.includes(doc.id) && dist(tokenCenter(doc), point) < size * 0.5);
  }

  async loop() {
    let patrol = this.patrol;
    if (!patrol || patrol.points.length < 2) return;
    const first = this.docs(patrol)[0];
    if (!first) return;

    let { index, dir } = this.engine.loadProgress(patrol, this.scene);
    if (index >= patrol.points.length) index = 0;
    this.trail = new Trail(tokenCenter(first));

    while (!this.stopped) {
      patrol = this.patrol;
      if (!patrol) return;
      const docs = this.docs(patrol);
      if (!docs.length) return;
      const n = patrol.points.length;
      const target = patrol.points[index];

      if (patrol.wait && this.occupied(target, patrol)) {
        this.engine.setStatus(this.id, { state: "waiting", point: index });
        if (!(await this.wait(1000))) return;
        continue;
      }

      this.engine.setStatus(this.id, { state: "moving", point: index });
      const ok = await this.leg(patrol, docs, target);
      if (this.stopped) return;
      if (!ok) return this.engine.onBlocked(this, patrol, index);

      Hooks.callAll("errantArrive", { scene: this.scene, patrol, index, token: docs[0] });

      // Point suivant
      let next = index;
      let nextDir = dir;
      let finished = false;
      if (patrol.mode === "loop") next = (index + 1) % n;
      else if (patrol.mode === "pingpong") {
        next = index + dir;
        if (next < 0 || next >= n) {
          nextDir = -dir;
          next = index + nextDir;
        }
      } else {
        next = index + 1;
        finished = next >= n;
      }
      if (!finished) await this.engine.saveProgress(patrol, this.scene, next, nextDir);

      if (target.pause > 0) {
        this.engine.setStatus(this.id, { state: "paused", point: index, until: Date.now() + target.pause * 1000 });
        if (!(await this.wait(target.pause * 1000))) return;
      }
      if (finished) return this.engine.onFinished(this, patrol);
      index = next;
      dir = nextDir;
    }
  }

  /**
   * Le meneur va jusqu'au point en contournant les murs ; les suivants avancent d'autant sur sa
   * trace, une case derrière. Faux si le point est injoignable ou n'a pas été atteint.
   */
  async leg(patrol, docs, target) {
    const size = gridSize(this.scene);
    const leader = docs[0];
    const from = tokenCenter(leader);
    const route = findPath(from, target, { token: leader, scene: this.scene });
    if (!route) return false;
    const len = pathLength([from, ...route]);
    const t0 = Date.now();

    this.trail.push(from);
    const sStart = this.trail.end;
    for (const p of route) this.trail.push(p);
    const sEnd = this.trail.end;

    const moves = [moveAlong(leader, subdivide([from, ...route], size), { speed: patrol.speed })];
    docs.slice(1).forEach((doc, i) => {
      const gap = (i + 1) * size;
      const s1 = sEnd - gap;
      if (s1 <= this.trail.start) return; // pas encore sa place sur la trace : il attend
      const s0 = Math.max(this.trail.start, sStart - gap);
      const path = [tokenCenter(doc), ...this.trail.slice(s0, s1)];
      moves.push(moveAlong(doc, subdivide(path, size), { speed: patrol.speed }));
    });

    const results = await Promise.all(moves);
    if (this.stopped) return false;

    // Laisser l'animation finir même si Foundry a répondu avant
    const expected = (len / (patrol.speed * size)) * 1000;
    const rest = expected - (Date.now() - t0);
    if (rest > 50 && !(await this.wait(rest))) return false;

    this.trail.prune(size * (docs.length + 1));
    const arrived = dist(tokenCenter(leader), target) < size * 0.5;
    return results[0] !== false && arrived;
  }
}

/* -------------------------------------------- */
/*  Le moteur                                   */
/* -------------------------------------------- */

export class Engine {
  /** clé « scène.patrouille » → Runner */
  runners = new Map();

  /** id de patrouille → { index, dir } */
  progress = new Map();

  /** id de patrouille → { state, point, until, message } */
  status = new Map();

  #syncTimer = null;

  /** Ce client donne-t-il les ordres de mouvement ? */
  get isLeader() {
    const gm = game.users?.activeGM;
    return !!gm && gm.id === game.user?.id;
  }

  /** Scènes où les patrouilles tournent : la scène active, et celle que regarde le MJ. */
  scenes() {
    const set = new Set();
    if (game.scenes?.active) set.add(game.scenes.active);
    if (canvas?.scene) set.add(canvas.scene);
    return [...set];
  }

  /** Relance la synchronisation un peu plus tard (regroupe les changements). */
  requestSync() {
    clearTimeout(this.#syncTimer);
    this.#syncTimer = setTimeout(() => this.sync(), 60);
  }

  sync() {
    if (!this.isLeader) {
      this.stopAll();
      return;
    }
    const wanted = new Map();
    for (const scene of this.scenes()) {
      if (isFrozen(scene)) continue;
      for (const p of getPatrols(scene)) {
        if (!p.running || p.points.length < 2) continue;
        if (!p.tokens.some((id) => scene.tokens.get(id))) continue;
        const signature = JSON.stringify([p.mode, p.speed, p.wait, p.tokens, p.points]);
        wanted.set(`${scene.id}.${p.id}`, { scene, patrol: p, signature });
      }
    }
    for (const [key, runner] of this.runners) {
      const w = wanted.get(key);
      if (w && w.signature === runner.signature) continue;
      runner.stop();
      this.runners.delete(key);
      if (!w) this.clearStatus(runner.id);
    }
    for (const [key, w] of wanted) {
      if (this.runners.has(key)) continue;
      const runner = new Runner(this, w.scene, w.patrol.id, w.signature);
      this.runners.set(key, runner);
      if (["done", "blocked"].includes(this.status.get(w.patrol.id)?.state)) this.status.delete(w.patrol.id);
      runner.start();
    }
    this.emit();
  }

  stopAll() {
    for (const runner of this.runners.values()) runner.stop();
    this.runners.clear();
  }

  /* --- État affiché dans le panneau --- */

  setStatus(id, status) {
    this.status.set(id, status);
    this.emit(id);
  }

  clearStatus(id) {
    const s = this.status.get(id);
    if (s && s.state !== "done" && s.state !== "blocked") this.status.delete(id);
  }

  getStatus(id) {
    return this.status.get(id) ?? null;
  }

  emit(id = null) {
    Hooks.callAll("errantStatus", id);
  }

  /* --- Progression --- */

  loadProgress(patrol, scene) {
    const mem = this.progress.get(patrol.id);
    if (mem) return { ...mem };
    if (setting("resume")) {
      const leader = scene.tokens.get(patrol.tokens[0]);
      const saved = leader?.getFlag(MODULE_ID, FLAG_PROGRESS);
      if (saved?.patrol === patrol.id && Number.isInteger(saved.index)) return { index: saved.index, dir: saved.dir === -1 ? -1 : 1 };
    }
    return { index: 0, dir: 1 };
  }

  async saveProgress(patrol, scene, index, dir) {
    this.progress.set(patrol.id, { index, dir });
    if (!setting("resume")) return;
    const leader = scene.tokens.get(patrol.tokens[0]);
    try {
      await leader?.setFlag(MODULE_ID, FLAG_PROGRESS, { patrol: patrol.id, index, dir });
    } catch (err) {
      warn("progression non enregistrée", err);
    }
  }

  async resetProgress(patrolId, scene) {
    this.progress.delete(patrolId);
    const patrol = getPatrol(patrolId, scene);
    const leader = patrol && scene.tokens.get(patrol.tokens[0]);
    if (leader?.getFlag(MODULE_ID, FLAG_PROGRESS)) await leader.unsetFlag(MODULE_ID, FLAG_PROGRESS);
    for (const [key, runner] of this.runners) {
      if (runner.id !== patrolId) continue;
      runner.stop();
      this.runners.delete(key);
    }
    this.status.delete(patrolId);
    this.requestSync();
  }

  /* --- Fins de parcours --- */

  async onFinished(runner, patrol) {
    this.progress.delete(patrol.id);
    const leader = runner.scene.tokens.get(patrol.tokens[0]);
    if (leader?.getFlag(MODULE_ID, FLAG_PROGRESS)) await leader.unsetFlag(MODULE_ID, FLAG_PROGRESS);
    this.setStatus(patrol.id, { state: "done" });
    log(`« ${patrol.name} » est arrivée.`);
    await updatePatrol(patrol.id, { running: false }, runner.scene);
  }

  async onBlocked(runner, patrol, index) {
    this.setStatus(patrol.id, { state: "blocked", point: index });
    ui.notifications?.warn(t("Notify.Blocked", { name: patrol.name, n: index + 1 }));
    await updatePatrol(patrol.id, { running: false }, runner.scene);
  }
}

/** Le moteur unique de ce client. */
export const engine = new Engine();
