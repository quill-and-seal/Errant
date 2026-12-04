/**
 * Errant — déplacements automatisés des jetons pour Foundry VTT v14.
 * Point d'entrée : réglages, calque, contrôles de scène, hooks et API publique.
 */

import { MODULE_ID, LAYER_NAME, SPEED_MIN, SPEED_MAX, log } from "./constants.js";
import * as store from "./store.js";
import { engine, moveAlong, subdivide } from "./engine.js";
import { findPath, clearRouteCache } from "./pathfinding.js";
import { goTo, onGoToKey, onFollowKey, setFollow, followTarget, followLinks, followers } from "./movement.js";
import { life, getBehavior, setBehavior, updateBehavior, currentStep, worldMinutes } from "./life.js";
import { createErrantLayerClass, refreshLayer, activeToolName } from "./layer.js";
import { openPanel, refreshPanel } from "./panel.js";
import { uiState, cancelDraft } from "./ui-state.js";

/* -------------------------------------------- */
/*  Initialisation                              */
/* -------------------------------------------- */

Hooks.once("init", () => {
  log("Initialisation");

  const onChange = () => {
    engine.requestSync();
    refreshLayer();
    refreshPanel();
  };

  game.settings.register(MODULE_ID, "defaultSpeed", {
    name: "ERRANT.Settings.defaultSpeed.Name",
    hint: "ERRANT.Settings.defaultSpeed.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: SPEED_MIN, max: SPEED_MAX, step: 0.5 },
    default: 1.5,
    onChange: refreshPanel
  });

  const toggle = (key, scope, def) =>
    game.settings.register(MODULE_ID, key, {
      name: `ERRANT.Settings.${key}.Name`,
      hint: `ERRANT.Settings.${key}.Hint`,
      scope,
      config: true,
      type: Boolean,
      default: def,
      onChange
    });
  toggle("gmPaths", "client", true);
  toggle("combatFreeze", "world", true);
  toggle("autoRotate", "world", true);
  toggle("resume", "world", true);
  toggle("playerMoves", "world", true);
  toggle("useDoors", "world", true);
  toggle("closeDoors", "world", true);
  toggle("secretDoors", "world", false);

  game.settings.register(MODULE_ID, "gotoSpeed", {
    name: "ERRANT.Settings.gotoSpeed.Name",
    hint: "ERRANT.Settings.gotoSpeed.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: SPEED_MIN, max: SPEED_MAX, step: 0.5 },
    default: 3,
    onChange: refreshPanel
  });

  // Touches : « Aller à » (G) et « Suivre » (F), modifiables dans les réglages de Foundry
  game.keybindings.register(MODULE_ID, "goto", {
    name: "ERRANT.Keys.GoTo.Name",
    hint: "ERRANT.Keys.GoTo.Hint",
    editable: [{ key: "KeyG" }],
    onDown: () => onGoToKey()
  });
  game.keybindings.register(MODULE_ID, "follow", {
    name: "ERRANT.Keys.Follow.Name",
    hint: "ERRANT.Keys.Follow.Hint",
    editable: [{ key: "KeyF" }],
    onDown: () => onFollowKey()
  });

  CONFIG.Canvas.layers[LAYER_NAME] = { layerClass: createErrantLayerClass(), group: "interface" };

  // API publique : game.modules.get("errant").api
  game.modules.get(MODULE_ID).api = {
    // Patrouilles (une scène par défaut : celle affichée)
    getPatrols: (scene) => store.getPatrols(scene),
    getPatrol: (id, scene) => store.getPatrol(id, scene),
    createPatrol: (data, scene) => store.createPatrol(data, scene),
    updatePatrol: (id, changes, scene) => store.updatePatrol(id, changes, scene),
    deletePatrol: (id, scene) => store.deletePatrol(id, scene),
    startPatrol: (id, scene) => store.updatePatrol(id, { running: true }, scene),
    stopPatrol: (id, scene) => store.updatePatrol(id, { running: false }, scene),
    resetPatrol: (id, scene = canvas.scene) => engine.resetProgress(id, scene),
    getStatus: (id) => engine.getStatus(id),
    // Tout figer / relancer une scène
    isPlaying: (scene) => store.isPlaying(scene),
    isFrozen: (scene) => store.isFrozen(scene),
    freeze: (scene) => store.setPlaying(false, scene),
    unfreeze: (scene) => store.setPlaying(true, scene),
    /**
     * Déplacer un jeton le long de points (centres de case), par le moteur d'Errant.
     * À appeler chez un MJ. Résout true si le jeton est arrivé.
     * @param {TokenDocument} token
     * @param {{x:number, y:number}[]} points
     * @param {{speed?: number, autoRotate?: boolean}} [options]
     */
    moveToken: (token, points, options = {}) => {
      const doc = token?.document ?? token;
      const from = store.tokenCenter(doc);
      return moveAlong(doc, subdivide([from, ...points], store.gridSize(doc.parent)), options);
    },
    /**
     * Envoyer des jetons vers un point en contournant les murs (v0.2), en file derrière le premier,
     * en ouvrant les portes au passage (v0.3). Chez le MJ, ou chez un joueur pour ses propres
     * jetons. Résout true si le meneur est arrivé.
     * @param {(Token|TokenDocument)[]} tokens  le meneur d'abord
     * @param {{x:number, y:number}} point  centre visé, en pixels de scène
     * @param {{speed?: number}} [options]
     */
    goTo: (tokens, point, options) => goTo([tokens].flat().map((tk) => tk?.document ?? tk), point, options),
    /**
     * Trajet qui contourne les murs, de `from` à `to` (scène affichée) : liste de points
     * sans le départ, ou null si c'est injoignable. Un point atteint en passant une porte fermée
     * porte `doors` (ids des murs à ouvrir). Options : { token, doors, secret }.
     */
    findPath: (from, to, options) => findPath(from, to, options),
    /** Faire suivre `target` aux jetons donnés ; target null = arrêter de suivre. */
    follow: (tokens, target) => setFollow([tokens].flat().map((tk) => tk?.document ?? tk), target?.document ?? target ?? null),
    unfollow: (tokens) => setFollow([tokens].flat().map((tk) => tk?.document ?? tk), null),
    /** Id du jeton que suit ce jeton, ou null. */
    getFollowTarget: (token) => followTarget(token?.document ?? token),
    /** Liens de suivi d'une scène : [{ follower, target }] (TokenDocument). */
    getFollowLinks: (scene = canvas.scene) => followLinks(scene),
    /* --- PNJ vivants (v0.4) --- */
    /** Comportement d'un jeton : { steps, pause, speed, watch } ou null. */
    getBehavior: (token) => getBehavior(token?.document ?? token),
    /** Remplacer le comportement d'un jeton (null pour le retirer). */
    setBehavior: (token, data) => setBehavior(token?.document ?? token, data),
    updateBehavior: (token, changes) => updateBehavior(token?.document ?? token, changes),
    /** Étape de routine en cours pour ce jeton, ou null. */
    getCurrentStep: (token) => currentStep(getBehavior(token?.document ?? token)),
    /** État d'un PNJ : { state: "walking" | "resting" | "noRegion" | "unreachable" } ou null. */
    getLifeStatus: (token) => life.getStatus((token?.document ?? token)?.id),
    /** Minutes écoulées depuis minuit dans le monde. */
    worldMinutes: () => worldMinutes(),
    openPanel
  };
});

/* -------------------------------------------- */
/*  Contrôles de scène (barre de gauche)        */
/* -------------------------------------------- */

Hooks.on("getSceneControlButtons", (controls) => {
  if (!game.user.isGM) return;
  const tools = {
    select: { name: "select", title: "ERRANT.Controls.Select", icon: "fa-solid fa-arrow-pointer", order: 0 },
    trace: { name: "trace", title: "ERRANT.Controls.Trace", icon: "fa-solid fa-pen", order: 1 },
    panel: { name: "panel", title: "ERRANT.Controls.Panel", icon: "fa-solid fa-list", order: 2, button: true, onChange: () => openPanel() }
  };
  const control = {
    name: "errant",
    title: "ERRANT.Controls.Group",
    icon: "fa-solid fa-route",
    layer: LAYER_NAME,
    visible: game.user.isGM,
    activeTool: "select"
  };
  if (Array.isArray(controls)) controls.push({ ...control, tools: Object.values(tools) });
  else controls.errant = { ...control, order: Object.keys(controls).length, tools };
});

// Changer d'outil : quitter l'outil « Tracer » abandonne le tracé en cours
Hooks.on("activateSceneControls", () => {
  if (uiState.draft && activeToolName() !== "trace") cancelDraft();
  else refreshLayer();
});

/* -------------------------------------------- */
/*  Synchronisation                             */
/* -------------------------------------------- */

const refreshAll = () => {
  refreshLayer();
  refreshPanel();
};

Hooks.on("errantUi", refreshAll);
Hooks.on("errantStatus", () => refreshPanel());

Hooks.once("ready", () => {
  engine.sync();
  life.sync();
  log(`Prêt — ${engine.isLeader ? "ce client donne les ordres de mouvement" : "un autre MJ donne les ordres de mouvement"}.`);
});

Hooks.on("canvasReady", () => {
  clearRouteCache();
  life.requestSync();
  uiState.selected = null;
  uiState.npc = null;
  uiState.draft = null;
  engine.requestSync();
  refreshAll();
});

Hooks.on("updateScene", async (scene, changes) => {
  const flagChanged = foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`) || foundry.utils.hasProperty(changes, `flags.-=${MODULE_ID}`);
  const activated = changes.active === true;

  // « Démarre avec la scène » : le MJ actif lance ces patrouilles quand la scène devient active
  if (activated && engine.isLeader) {
    for (const p of store.getPatrols(scene)) {
      if (p.autostart && !p.running && p.points.length > 1 && p.tokens.length) await store.updatePatrol(p.id, { running: true }, scene);
    }
  }
  if (flagChanged || activated || "active" in changes) {
    engine.requestSync();
    life.requestSync();
  }
  // Tout relancé : les suiveurs rejoignent leur meneur
  if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.playing`) && !store.isFrozen(scene)) followers.catchUpAll(scene);
  if (scene.id === canvas.scene?.id && (flagChanged || "grid" in changes)) {
    if (uiState.selected && !store.getPatrol(uiState.selected)) uiState.selected = null;
    refreshAll();
  }
});

// Combats : tout se fige au début, reprend à la fin
for (const hook of ["createCombat", "updateCombat", "deleteCombat", "combatStart"]) {
  Hooks.on(hook, () => {
    engine.requestSync();
    life.requestSync();
    refreshPanel();
    if (hook === "deleteCombat" && canvas.scene && !store.isFrozen(canvas.scene)) followers.catchUpAll(canvas.scene);
  });
}

// Un jeton suivi s'arrête : ses suiveurs le rejoignent (MJ actif) ; liens de suivi dans le panneau
Hooks.on("updateToken", (doc, changes) => {
  if ("x" in changes || "y" in changes || "hidden" in changes) {
    followers.onMoved(doc);
    life.requestWatch();
  }
  if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`)) {
    refreshPanel();
    life.requestSync();
    life.requestWatch();
    // Nouveau lien : le suiveur rejoint tout de suite son meneur
    const target = doc.parent?.tokens.get(followTarget(doc));
    if (target) followers.catchUp(target);
  }
});

// Jetons supprimés, murs modifiés, MJ qui se connecte ou part
for (const hook of ["deleteToken", "createToken"]) Hooks.on(hook, () => {
  engine.requestSync();
  refreshPanel();
});
for (const hook of ["createWall", "updateWall", "deleteWall"]) {
  Hooks.on(hook, () => {
    clearRouteCache();
    setTimeout(refreshAll, 50);
  });
}
Hooks.on("userConnected", () => {
  engine.requestSync();
  life.requestSync();
});

// PNJ vivants : l'heure du monde change l'étape des routines ; les Régions changent les errances
Hooks.on("updateWorldTime", () => {
  life.requestSync();
  refreshPanel();
});
for (const hook of ["createRegion", "updateRegion", "deleteRegion"]) Hooks.on(hook, () => life.requestSync());
for (const hook of ["createToken", "deleteToken"]) {
  Hooks.on(hook, () => {
    life.requestSync();
    life.requestWatch();
  });
}

