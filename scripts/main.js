/**
 * Errant — déplacements automatisés des jetons pour Foundry VTT v14.
 * Point d'entrée : réglages, calque, contrôles de scène, hooks et API publique.
 */

import { MODULE_ID, LAYER_NAME, SPEED_MIN, SPEED_MAX, log } from "./constants.js";
import * as store from "./store.js";
import { engine, moveAlong, subdivide } from "./engine.js";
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
  log(`Prêt — ${engine.isLeader ? "ce client donne les ordres de mouvement" : "un autre MJ donne les ordres de mouvement"}.`);
});

Hooks.on("canvasReady", () => {
  uiState.selected = null;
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
  if (flagChanged || activated || "active" in changes) engine.requestSync();
  if (scene.id === canvas.scene?.id && (flagChanged || "grid" in changes)) {
    if (uiState.selected && !store.getPatrol(uiState.selected)) uiState.selected = null;
    refreshAll();
  }
});

// Combats : tout se fige au début, reprend à la fin
for (const hook of ["createCombat", "updateCombat", "deleteCombat", "combatStart"]) {
  Hooks.on(hook, () => {
    engine.requestSync();
    refreshPanel();
  });
}

// Jetons supprimés, murs modifiés, MJ qui se connecte ou part
for (const hook of ["deleteToken", "createToken"]) Hooks.on(hook, () => {
  engine.requestSync();
  refreshPanel();
});
for (const hook of ["createWall", "updateWall", "deleteWall"]) Hooks.on(hook, () => setTimeout(refreshAll, 50));
Hooks.on("userConnected", () => engine.requestSync());

