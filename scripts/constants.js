/** Identifiant du module : flags, réglages, API (game.modules.get("errant").api). */
export const MODULE_ID = "errant";

/** Nom du calque canvas d'Errant. */
export const LAYER_NAME = "errant";

/** Flag de scène : patrouilles, rangées par identifiant. */
export const FLAG_PATROLS = "patrols";

/** Flag de scène : false quand le MJ a tout figé sur cette scène. */
export const FLAG_PLAYING = "playing";

/** Flag de jeton : progression d'un meneur de patrouille (pour reprendre après un rechargement). */
export const FLAG_PROGRESS = "progress";

/** Flag de jeton : le jeton que celui-ci suit ({ target: id, at: horodatage }). */
export const FLAG_FOLLOW = "follow";

/** Flag de jeton : comportement d'un PNJ vivant (errance, routine, guet). */
export const FLAG_BEHAVIOR = "behavior";

/** Couleurs proposées aux nouvelles patrouilles, dans l'ordre. */
export const COLORS = ["#5cc8a8", "#e6bd5c", "#b49af0", "#f08c6a", "#7fb8f0", "#e889b8", "#9fd16a"];

/** Modes de parcours. */
export const MODES = ["loop", "pingpong", "once"];

/** Valeurs par défaut d'une patrouille. */
export const PATROL_DEFAULTS = Object.freeze({
  name: "",
  color: COLORS[0],
  mode: "loop",
  speed: 1.5,
  running: false,
  visible: false,
  autostart: true,
  wait: true,
  tokens: [],
  points: [],
  created: 0
});

/** Pause la plus longue en un point, en secondes. */
export const MAX_PAUSE = 600;

/** Vitesses permises, en cases par seconde. */
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 4;

export function log(...args) {
  console.log("Errant |", ...args);
}

export function warn(...args) {
  console.warn("Errant |", ...args);
}

/** Traduction raccourcie. */
export function t(key, data) {
  const full = `ERRANT.${key}`;
  return data ? game.i18n.format(full, data) : game.i18n.localize(full);
}

/** Échappe un texte pour l'insérer dans du HTML. */
export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Réglage du module. */
export function setting(key) {
  return game.settings.get(MODULE_ID, key);
}

/** Attente interrompable : resolve(true) à l'échéance, resolve(false) si abort() est appelé. */
export function sleep(ms) {
  let timer;
  let done;
  const promise = new Promise((resolve) => {
    done = resolve;
    timer = setTimeout(() => resolve(true), Math.max(0, ms));
  });
  promise.abort = () => {
    clearTimeout(timer);
    done(false);
  };
  return promise;
}
