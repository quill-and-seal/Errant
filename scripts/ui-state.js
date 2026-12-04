/**
 * État d'interface partagé entre le panneau et le calque (côté MJ, local à ce client) :
 * patrouille sélectionnée, tracé en cours, panneau ouvert.
 * Chaque changement appelle le hook « errantUi », qu'écoutent le panneau et le calque.
 */

import { t } from "./constants.js";
import { createPatrol, getPatrol, updatePatrol } from "./store.js";

export const uiState = {
  /** Patrouille affichée en détail dans le panneau. */
  selected: null,
  /** Tracé en cours : { target: id de patrouille à compléter ou null, points: [{ x, y, pause }] } */
  draft: null,
  /** Dernière position de la souris pendant un tracé (aperçu du segment suivant). */
  hover: null,
  /** Vue des réglages ouverte dans le panneau. */
  settings: false,
  /** Panneau ouvert. */
  panelOpen: false,
  /** Onglet de la liste : « patrols » ou « npcs » (v0.4). */
  tab: "patrols",
  /** PNJ affiché en détail (id de jeton). */
  npc: null
};

export function changed() {
  Hooks.callAll("errantUi");
}

export function selectPatrol(id) {
  uiState.selected = id;
  if (id) uiState.tab = "patrols";
  uiState.settings = false;
  uiState.draft = null;
  changed();
}

export function startDraft(target = null) {
  uiState.draft = { target, points: [] };
  uiState.settings = false;
  if (!target) uiState.selected = null;
  changed();
}

export function addDraftPoint(point) {
  if (!uiState.draft) startDraft();
  const pts = uiState.draft.points;
  const last = pts[pts.length - 1];
  if (last && last.x === point.x && last.y === point.y) return;
  pts.push({ x: point.x, y: point.y, pause: 0 });
  changed();
}

export function undoDraftPoint() {
  if (!uiState.draft?.points.length) return;
  uiState.draft.points.pop();
  changed();
}

export function cancelDraft() {
  if (!uiState.draft) return;
  uiState.draft = null;
  uiState.hover = null;
  changed();
}

/** Nombre de points qu'il faut au moins poser pour terminer le tracé. */
export function draftMinimum() {
  return uiState.draft?.target ? 1 : 2;
}

/** Termine le tracé : crée la patrouille, ou ajoute les points à celle qu'on complète. */
export async function finishDraft(scene = canvas?.scene) {
  const draft = uiState.draft;
  if (!draft || draft.points.length < draftMinimum()) return null;
  let patrol;
  if (draft.target) {
    const current = getPatrol(draft.target, scene);
    if (!current) return cancelDraft();
    patrol = await updatePatrol(current.id, { points: [...current.points, ...draft.points] }, scene);
    ui.notifications?.info(t("Notify.PointsAdded", { n: draft.points.length }));
  } else {
    patrol = await createPatrol({ points: draft.points }, scene);
    ui.notifications?.info(t("Notify.Created"));
  }
  uiState.draft = null;
  uiState.hover = null;
  uiState.selected = patrol?.id ?? null;
  changed();
  return patrol;
}
