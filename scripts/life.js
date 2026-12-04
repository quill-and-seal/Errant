/**
 * PNJ vivants (v0.4) : errance dans une Région, routines selon l'heure du monde, et réaction
 * quand un PNJ voit un jeton de joueur.
 *
 * Le comportement d'un jeton est un flag du jeton :
 *   {
 *     steps: [{ id, at, region, mode }],  // at : minutes depuis minuit ; mode : "wander" | "stay"
 *     pause: [min, max],                  // pause entre deux pas d'errance, en secondes
 *     speed,                              // cases par seconde
 *     watch: { range, reaction, alert }   // range en cases ; reaction : "none" | "stop" | "chase"
 *   }
 *
 * Une seule étape = errance (ou présence) permanente. Plusieurs étapes = une routine : à chaque
 * heure indiquée, le PNJ change de Région (« errer » dedans, ou « rester » : y aller et s'arrêter).
 *
 * Comme les patrouilles, tout est piloté par le MJ actif, et seulement sur la scène qu'il
 * affiche (les Régions et les murs n'y sont connus que là).
 */

import { MODULE_ID, FLAG_BEHAVIOR, t, warn, log, sleep } from "./constants.js";
import { gridSize, tokenCenter, patrolOfToken, isFrozen, snapPoint, updatePatrol } from "./store.js";
import { engine, Convoy } from "./engine.js";
import { findPath } from "./pathfinding.js";
import { followTarget, setFollow } from "./movement.js";

const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export const LIFE_MODES = ["wander", "stay"];
export const REACTIONS = ["none", "stop", "chase"];
export const RANGE_MAX = 30;
const MINUTES = 24 * 60;

/* -------------------------------------------- */
/*  Données                                     */
/* -------------------------------------------- */

/** Complète et corrige un comportement lu dans les flags. */
export function normalizeBehavior(raw) {
  const b = raw ?? {};
  const steps = (Array.isArray(b.steps) ? b.steps : [])
    .filter((s) => s && typeof s === "object")
    .map((s) => ({
      id: typeof s.id === "string" ? s.id : foundry.utils.randomID(),
      at: clamp(Math.round(Number(s.at) || 0), 0, MINUTES - 1),
      region: typeof s.region === "string" ? s.region : "",
      mode: LIFE_MODES.includes(s.mode) ? s.mode : "wander"
    }))
    .sort((x, y) => x.at - y.at);
  const p = Array.isArray(b.pause) ? b.pause : [3, 10];
  const pmin = clamp(Math.round(Number(p[0]) || 0), 0, 600);
  const pmax = clamp(Math.round(Number(p[1]) || 0), pmin, 600);
  const w = b.watch ?? {};
  return {
    steps,
    pause: [pmin, pmax],
    speed: clamp(Number(b.speed) || 1, 0.5, 4),
    watch: {
      range: clamp(Math.round(Number(w.range) || 6), 1, RANGE_MAX),
      reaction: REACTIONS.includes(w.reaction) ? w.reaction : "none",
      alert: !!w.alert
    }
  };
}

export function getBehavior(doc) {
  const raw = doc?.getFlag(MODULE_ID, FLAG_BEHAVIOR);
  return raw ? normalizeBehavior(raw) : null;
}

export async function setBehavior(doc, data) {
  if (!data) return doc.unsetFlag(MODULE_ID, FLAG_BEHAVIOR);
  return doc.setFlag(MODULE_ID, FLAG_BEHAVIOR, normalizeBehavior(data));
}

export async function updateBehavior(doc, changes) {
  const current = getBehavior(doc) ?? normalizeBehavior({});
  return setBehavior(doc, foundry.utils.mergeObject(current, changes, { inplace: false }));
}

/** Jetons de la scène qui ont un comportement, triés par nom. */
export function livingTokens(scene) {
  return scene.tokens.filter((d) => d.getFlag(MODULE_ID, FLAG_BEHAVIOR)).sort((a, b) => a.name.localeCompare(b.name));
}

/* -------------------------------------------- */
/*  Heure du monde                              */
/* -------------------------------------------- */

/** Minutes écoulées depuis minuit dans le monde (calendrier de Foundry si possible). */
export function worldMinutes() {
  try {
    const c = game.time?.components;
    if (c && Number.isFinite(c.hour)) return ((c.hour * 60 + (c.minute ?? 0)) % MINUTES + MINUTES) % MINUTES;
  } catch {
    /* repli ci-dessous */
  }
  const s = Number(game.time?.worldTime) || 0;
  return ((Math.floor(s / 60) % MINUTES) + MINUTES) % MINUTES;
}

export const formatTime = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function parseTime(text) {
  const m = /^\s*(\d{1,2})\s*[:h]\s*(\d{1,2})?\s*$/i.exec(String(text ?? ""));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Étape en cours : la dernière dont l'heure est passée (la veille au besoin). */
export function currentStep(behavior, minutes = worldMinutes()) {
  const steps = behavior?.steps ?? [];
  if (!steps.length) return null;
  if (steps.length === 1) return steps[0];
  let step = steps[steps.length - 1];
  for (const s of steps) if (s.at <= minutes) step = s;
  return step;
}

/* -------------------------------------------- */
/*  Régions                                     */
/* -------------------------------------------- */

/** Rectangle englobant d'une Région. */
function regionBounds(region) {
  const b = region.bounds ?? region.object?.bounds;
  if (b && Number.isFinite(b.width) && b.width > 0) return { x: b.x, y: b.y, width: b.width, height: b.height };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (x, y) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const s of region.shapes ?? []) {
    if (s.hole) continue;
    if (s.type === "polygon") for (let i = 0; i < s.points.length; i += 2) add(s.points[i], s.points[i + 1]);
    else if (s.type === "rectangle") {
      add(s.x, s.y);
      add(s.x + s.width, s.y + s.height);
    } else {
      const rx = s.radiusX ?? s.radius ?? 0;
      const ry = s.radiusY ?? s.radius ?? 0;
      add(s.x - rx, s.y - ry);
      add(s.x + rx, s.y + ry);
    }
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/** Le point est-il dans la Région ? */
export function inRegion(region, point) {
  const elevation = region.elevation?.bottom ?? 0;
  try {
    if (typeof region.testPoint === "function") return !!region.testPoint({ ...point, elevation });
  } catch {
    /* autre signature */
  }
  try {
    if (typeof region.object?.testPoint === "function") return !!region.object.testPoint(point, Number.isFinite(elevation) ? elevation : 0);
  } catch {
    /* repli ci-dessous */
  }
  const b = regionBounds(region);
  return !!b && point.x >= b.x && point.x <= b.x + b.width && point.y >= b.y && point.y <= b.y + b.height;
}

/** Une case libre et joignable au hasard dans la Région : { point, route } ou null. */
function randomSpot(region, doc) {
  const b = regionBounds(region);
  if (!b) return null;
  const scene = doc.parent;
  const size = gridSize(scene);
  const from = tokenCenter(doc);
  for (let tries = 0; tries < 24; tries++) {
    const raw = { x: b.x + Math.random() * b.width, y: b.y + Math.random() * b.height };
    const point = snapPoint(raw);
    if (!inRegion(region, point)) continue;
    if (dist(point, from) < size * 0.5) continue;
    if (scene.tokens.some((d) => d.id !== doc.id && dist(tokenCenter(d), point) < size * 0.5)) continue;
    const route = findPath(from, point, { token: doc, scene });
    if (route?.length) return { point, route };
  }
  return null;
}

/* -------------------------------------------- */
/*  Un PNJ en vie                               */
/* -------------------------------------------- */

class LifeRunner {
  stopped = false;
  sleeper = null;

  constructor(life, doc, step, behavior, signature) {
    this.life = life;
    this.doc = doc;
    this.step = step;
    this.behavior = behavior;
    this.signature = signature;
  }

  start() {
    this.loop().catch((err) => {
      warn("PNJ interrompu", this.doc.name, err);
      this.life.setStatus(this.doc.id, { state: "error" });
    });
  }

  stop() {
    this.stopped = true;
    this.sleeper?.abort();
    try {
      this.doc.stopMovement?.();
    } catch {
      /* déjà arrêté */
    }
  }

  async wait(ms) {
    this.sleeper = sleep(ms);
    const done = await this.sleeper;
    this.sleeper = null;
    return done && !this.stopped;
  }

  async walk(route) {
    const convoy = new Convoy(this.doc.parent, { speed: this.behavior.speed, stopped: () => this.stopped, wait: (ms) => this.wait(ms) });
    return convoy.go([this.doc], route);
  }

  async loop() {
    const region = this.doc.parent.regions?.get(this.step.region);
    if (!region) return this.life.setStatus(this.doc.id, { state: "noRegion" });

    if (this.step.mode === "stay") {
      if (!inRegion(region, tokenCenter(this.doc))) {
        const spot = randomSpot(region, this.doc);
        if (!spot) return this.life.setStatus(this.doc.id, { state: "unreachable" });
        this.life.setStatus(this.doc.id, { state: "walking" });
        await this.walk(spot.route);
        if (this.stopped) return;
      }
      return this.life.setStatus(this.doc.id, { state: "resting" });
    }

    while (!this.stopped) {
      const spot = randomSpot(region, this.doc);
      if (!spot) {
        this.life.setStatus(this.doc.id, { state: "unreachable" });
        if (!(await this.wait(5000))) return;
        continue;
      }
      this.life.setStatus(this.doc.id, { state: "walking" });
      await this.walk(spot.route);
      if (this.stopped) return;
      const [min, max] = this.behavior.pause;
      const pause = (min + Math.random() * (max - min)) * 1000;
      this.life.setStatus(this.doc.id, { state: "resting" });
      if (pause > 0 && !(await this.wait(pause))) return;
    }
  }
}

/* -------------------------------------------- */
/*  Les PNJ de la scène                         */
/* -------------------------------------------- */

class Life {
  /** id de jeton → LifeRunner */
  runners = new Map();
  /** id de jeton → { state } */
  status = new Map();
  /** « guetteur|jeton vu » actuellement en vue */
  #seen = new Set();
  #syncTimer = null;
  #watchTimer = null;

  requestSync() {
    clearTimeout(this.#syncTimer);
    this.#syncTimer = setTimeout(() => this.sync(), 80);
  }

  setStatus(id, status) {
    this.status.set(id, status);
    Hooks.callAll("errantStatus", id);
  }

  getStatus(id) {
    return this.status.get(id) ?? null;
  }

  /** Démarre, relance ou arrête les PNJ selon leur étape en cours. */
  sync() {
    const scene = canvas?.scene;
    const wanted = new Map();
    if (engine.isLeader && scene && !isFrozen(scene)) {
      const minutes = worldMinutes();
      for (const doc of scene.tokens) {
        const behavior = getBehavior(doc);
        const step = currentStep(behavior, minutes);
        if (!step) continue;
        if (engine.held.has(doc.id) || followTarget(doc) || patrolOfToken(doc.id, scene)?.running) continue;
        const signature = JSON.stringify([scene.id, step, behavior.speed, behavior.pause]);
        wanted.set(doc.id, { doc, step, behavior, signature });
      }
    }
    for (const [id, runner] of this.runners) {
      if (wanted.get(id)?.signature === runner.signature) continue;
      runner.stop();
      this.runners.delete(id);
      if (!wanted.has(id)) this.status.delete(id);
    }
    for (const [id, w] of wanted) {
      if (this.runners.has(id)) continue;
      const runner = new LifeRunner(this, w.doc, w.step, w.behavior, w.signature);
      this.runners.set(id, runner);
      runner.start();
    }
    Hooks.callAll("errantStatus", null);
  }

  stopAll() {
    for (const runner of this.runners.values()) runner.stop();
    this.runners.clear();
  }

  /* --- Guetteurs --- */

  /** Un jeton a bougé : les guetteurs regardent autour d'eux (un peu plus tard). */
  requestWatch() {
    if (!engine.isLeader) return;
    clearTimeout(this.#watchTimer);
    this.#watchTimer = setTimeout(() => this.watch().catch((err) => warn("guet", err)), 200);
  }

  async watch() {
    const scene = canvas?.scene;
    if (!scene || !engine.isLeader) return;
    const size = gridSize(scene);
    const players = scene.tokens.filter((d) => !d.hidden && (d.actor?.hasPlayerOwner ?? d.hasPlayerOwner));
    const seen = new Set();
    const fresh = [];
    for (const watcher of scene.tokens) {
      const watch = getBehavior(watcher)?.watch;
      if (!watch || (watch.reaction === "none" && !watch.alert)) continue;
      if (watcher.actor?.hasPlayerOwner ?? watcher.hasPlayerOwner) continue;
      const eye = tokenCenter(watcher);
      for (const target of players) {
        if (target.id === watcher.id) continue;
        const spot = tokenCenter(target);
        if (dist(eye, spot) > watch.range * size + size * 0.5) continue;
        if (sightBlocked(eye, spot)) continue;
        const key = `${watcher.id}|${target.id}`;
        seen.add(key);
        if (!this.#seen.has(key)) fresh.push({ watcher, target, watch });
      }
    }
    const before = new Set([...this.#seen].map((k) => k.split("|")[0]));
    this.#seen = seen;

    // « S'arrête » : immobile tant qu'un jeton de joueur est en vue
    const holding = new Set();
    for (const key of seen) {
      const [wid] = key.split("|");
      if (getBehavior(scene.tokens.get(wid))?.watch.reaction === "stop") holding.add(wid);
    }
    const changed = holding.size !== engine.held.size || [...holding].some((id) => !engine.held.has(id));
    engine.held = holding;
    if (changed) {
      engine.requestSync();
      this.requestSync();
    }

    for (const { watcher, target, watch } of fresh) {
      Hooks.callAll("errantSpotted", { scene, watcher, target, reaction: watch.reaction });
      if (watch.alert && !before.has(watcher.id)) alertGM(watcher, target);
      if (watch.reaction === "chase" && followTarget(watcher) !== target.id) {
        const patrol = patrolOfToken(watcher.id, scene);
        if (patrol?.running) await updatePatrol(patrol.id, { running: false }, scene);
        await setFollow([watcher], target);
        log(`${watcher.name} poursuit ${target.name}.`);
      }
    }
  }
}

/** La vue est-elle coupée entre ces deux points ? */
function sightBlocked(a, b) {
  try {
    const backend = CONFIG.Canvas.polygonBackends?.sight;
    if (!backend?.testCollision) return false;
    return !!backend.testCollision(a, b, { type: "sight", mode: "any" });
  } catch {
    return false;
  }
}

/** Prévient le MJ : notification et message privé dans le chat. */
function alertGM(watcher, target) {
  const text = t("Notify.Spotted", { watcher: watcher.name, target: target.name });
  ui.notifications?.info(text);
  try {
    const whisper = game.users.filter((u) => u.isGM).map((u) => u.id);
    ChatMessage.implementation.create({ content: `<p><i class="fa-solid fa-eye"></i> ${foundry.utils.escapeHTML?.(text) ?? text}</p>`, whisper, speaker: { alias: "Errant" } });
  } catch (err) {
    warn("alerte", err);
  }
}

export const life = new Life();
