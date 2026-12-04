/**
 * Calque canvas d'Errant : dessine les chemins et gère la souris du MJ.
 *
 * Affichage :
 *   - MJ, barre d'Errant ouverte (ou panneau ouvert) : tous les chemins, leurs points numérotés,
 *     leurs pauses ; un segment coupé par un mur est dessiné par son détour, et en orange
 *     s'il n'y a aucun détour possible ;
 *   - joueurs (et MJ le reste du temps) : seulement les chemins marqués « visibles des joueurs ».
 *
 * Outils de la barre d'Errant :
 *   - « Sélectionner » : clic sur un point ou un chemin = l'ouvrir dans le panneau ;
 *     sur la patrouille ouverte, glisser un point le déplace ;
 *   - « Tracer » : clic = poser un point (aimanté au centre de la case), clic droit = retirer
 *     le dernier, Entrée = terminer, Échap = annuler.
 *
 * Comme pour Ember, la souris est lue sur l'élément HTML du canvas (Foundry v14 ne relaie pas
 * les clics de la scène au calque), puis convertie en coordonnées de scène.
 */

import { LAYER_NAME, setting } from "./constants.js";
import { getPatrols, getPatrol, updatePatrol, snapPoint, gridSize, blockedSegments, crossesWall } from "./store.js";
import { routeBetween } from "./pathfinding.js";
import { openPanel } from "./panel.js";
import { uiState, selectPatrol, addDraftPoint, undoDraftPoint, cancelDraft, finishDraft } from "./ui-state.js";

const ACCENT = 0x5cc8a8;
const WARN = 0xf0b86a;
const DARK = 0x15120e;
const CLICK_TOLERANCE = 6;

const toColor = (hex) => {
  const n = parseInt(String(hex ?? "").replace("#", ""), 16);
  return Number.isFinite(n) ? n : ACCENT;
};

/** Outil actif dans la barre de contrôles. */
export function activeToolName() {
  const tool = ui.controls?.tool;
  if (typeof tool === "string") return tool;
  return tool?.name ?? ui.controls?.activeTool ?? null;
}

/** La barre d'Errant est-elle ouverte ? */
export function errantControlActive() {
  const control = ui.controls?.control;
  const name = typeof control === "string" ? control : control?.name ?? ui.controls?.activeControl;
  return name === "errant";
}

/** Distance d'un point à un segment. */
function segmentDistance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + dx * k), p.y - (a.y + dy * k));
}

/** Trait en pointillés. */
function dashedLine(g, a, b, dash, gap) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!len) return;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  for (let d = 0; d < len; d += dash + gap) {
    const e = Math.min(len, d + dash);
    g.moveTo(a.x + ux * d, a.y + uy * d).lineTo(a.x + ux * e, a.y + uy * e);
  }
}

export function createErrantLayerClass() {
  const InteractionLayer = foundry.canvas?.layers?.InteractionLayer ?? globalThis.InteractionLayer;

  return class ErrantLayer extends InteractionLayer {
    graphics = null;
    labels = null;

    /** Bouton enfoncé : { x, y (écran), point, hit, button, tool } */
    #press = null;
    /** Point en cours de déplacement : { id, index, point } */
    #drag = null;
    #view = null;

    static get layerOptions() {
      return foundry.utils.mergeObject(super.layerOptions, { name: LAYER_NAME, zIndex: 880 });
    }

    /* -------------------------------------------- */
    /*  Cycle de vie                                */
    /* -------------------------------------------- */

    async _draw(options) {
      await super._draw?.(options);
      this.graphics = this.addChild(new PIXI.Graphics());
      this.labels = this.addChild(new PIXI.Container());
      const view = canvas.app?.view ?? canvas.app?.canvas;
      if (view?.addEventListener) {
        this.#view = view;
        view.addEventListener("pointerdown", this.#onDown);
        view.addEventListener("pointermove", this.#onMove);
        view.addEventListener("pointerup", this.#onUp);
        view.addEventListener("contextmenu", this.#onContext);
      }
      window.addEventListener("keydown", this.#onKey, true);
      this.refresh();
    }

    async _tearDown(options) {
      const view = this.#view;
      if (view) {
        view.removeEventListener("pointerdown", this.#onDown);
        view.removeEventListener("pointermove", this.#onMove);
        view.removeEventListener("pointerup", this.#onUp);
        view.removeEventListener("contextmenu", this.#onContext);
      }
      window.removeEventListener("keydown", this.#onKey, true);
      this.#view = null;
      this.#press = null;
      this.#drag = null;
      this.graphics = null;
      this.labels = null;
      return super._tearDown?.(options);
    }

    _activate() {
      super._activate?.();
      if (game.user.isGM) openPanel();
      this.refresh();
    }

    _deactivate() {
      super._deactivate?.();
      this.#press = null;
      this.#drag = null;
      if (uiState.draft) cancelDraft();
      this.refresh();
    }

    /* -------------------------------------------- */
    /*  Dessin                                      */
    /* -------------------------------------------- */

    /** Le MJ voit-il tous les chemins en ce moment ? */
    get showAll() {
      if (!game.user.isGM) return false;
      if (uiState.draft) return true;
      return setting("gmPaths") && (errantControlActive() || uiState.panelOpen);
    }

    /** Points d'une patrouille, avec le point en cours de déplacement. */
    #points(patrol) {
      const pts = patrol.points.map((q) => ({ ...q }));
      if (this.#drag?.id === patrol.id && pts[this.#drag.index]) Object.assign(pts[this.#drag.index], this.#drag.point);
      return pts;
    }

    refresh() {
      const g = this.graphics;
      if (!g || !canvas.scene) return;
      g.clear();
      for (const child of this.labels.removeChildren()) child.destroy();

      const size = gridSize();
      const width = Math.max(2, size * 0.05);
      const radius = Math.max(8, size * 0.2);
      const showAll = this.showAll;
      const gm = game.user.isGM;

      for (const patrol of getPatrols()) {
        if (!showAll && !patrol.visible) continue;
        const pts = this.#points(patrol);
        if (!pts.length) continue;
        const color = toColor(patrol.color);
        const selected = showAll && uiState.selected === patrol.id;
        const dimmed = showAll && ((uiState.selected && !selected) || (uiState.draft && uiState.draft.target !== patrol.id));
        const alpha = dimmed ? 0.35 : 0.95;
        const blocked = showAll ? blockedSegments({ ...patrol, points: pts }) : [];

        const segment = (a, b, i, closing) => {
          const isBlocked = blocked.includes(i);
          // Un mur coupe le segment mais on peut le contourner : on dessine le détour
          const detour = !isBlocked && crossesWall(a, b) ? routeBetween(a, b) : null;
          if (detour?.length) return this.#polyline(g, [a, ...detour], width, color, alpha, size, closing);
          g.lineStyle(isBlocked ? width * 1.4 : width, isBlocked ? WARN : color, alpha);
          if (isBlocked || closing) dashedLine(g, a, b, size * 0.25, size * 0.15);
          else g.moveTo(a.x, a.y).lineTo(b.x, b.y);
          this.#chevron(g, a, b, isBlocked ? WARN : color, alpha, size);
        };
        for (let i = 0; i < pts.length - 1; i++) segment(pts[i], pts[i + 1], i, false);
        if (patrol.mode === "loop" && pts.length > 2) segment(pts[pts.length - 1], pts[0], pts.length - 1, true);

        if (!showAll || !gm) continue;
        pts.forEach((q, i) => {
          const r = selected ? radius * 1.2 : radius;
          g.lineStyle(selected ? 3 : 2, selected ? 0xffffff : DARK, alpha);
          g.beginFill(color, alpha).drawCircle(q.x, q.y, r).endFill();
          this.#label(String(i + 1), q.x, q.y, r * 1.05, DARK, alpha, true);
          if (q.pause > 0) this.#label(`${q.pause} s`, q.x + r + 4, q.y, r * 0.95, color, alpha, false);
        });
      }

      this.#drawDraft(g, size, width, radius);
    }

    /** Ligne brisée (détour autour d'un mur, passage de porte), avec un chevron au milieu du trajet. */
    #polyline(g, pts, width, color, alpha, size, dashed) {
      g.lineStyle(width, color, alpha);
      const doors = [];
      for (let k = 1; k < pts.length; k++) {
        if (dashed) dashedLine(g, pts[k - 1], pts[k], size * 0.25, size * 0.15);
        else g.moveTo(pts[k - 1].x, pts[k - 1].y).lineTo(pts[k].x, pts[k].y);
        if (pts[k].doors) doors.push({ x: (pts[k - 1].x + pts[k].x) / 2, y: (pts[k - 1].y + pts[k].y) / 2 });
      }
      // Portes à ouvrir au passage : petit losange
      const r = Math.max(6, size * 0.12);
      for (const d of doors) {
        g.lineStyle(2, DARK, alpha);
        g.beginFill(color, alpha).drawPolygon([d.x, d.y - r, d.x + r, d.y, d.x, d.y + r, d.x - r, d.y]).endFill();
      }
      g.lineStyle(width, color, alpha);
      // Sur une grille, le détour avance case par case : le chevron se règle sur la longueur du tronçon
      const k = Math.floor((pts.length - 2) / 2);
      const len = Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y);
      this.#chevron(g, pts[k], pts[k + 1], color, alpha, Math.min(size, len / 1.8));
    }

    #chevron(g, a, b, color, alpha, size) {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < size * 1.8) return;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const s = size * 0.16;
      const p = (dx, dy) => ({ x: m.x + Math.cos(ang) * dx - Math.sin(ang) * dy, y: m.y + Math.sin(ang) * dx + Math.cos(ang) * dy });
      const tip = p(s, 0);
      const l = p(-s, -s);
      const r = p(-s, s);
      g.lineStyle(0);
      g.beginFill(color, alpha).drawPolygon([tip.x, tip.y, l.x, l.y, r.x, r.y]).endFill();
    }

    #label(text, x, y, fontSize, fill, alpha, centered) {
      const label = new PIXI.Text(text, {
        fontFamily: "Signika, sans-serif",
        fontSize: Math.round(fontSize),
        fontWeight: "700",
        fill,
        stroke: DARK,
        strokeThickness: centered ? 0 : 3
      });
      label.resolution = 2;
      label.alpha = alpha;
      label.anchor.set(centered ? 0.5 : 0, 0.5);
      label.position.set(x, y);
      this.labels.addChild(label);
    }

    #drawDraft(g, size, width, radius) {
      const draft = uiState.draft;
      if (!draft || !game.user.isGM) return;
      const target = draft.target ? getPatrol(draft.target) : null;
      const base = target?.points.length ? [target.points[target.points.length - 1]] : [];
      const pts = [...base, ...draft.points];
      for (let i = 0; i < pts.length - 1; i++) {
        const walled = crossesWall(pts[i], pts[i + 1]);
        const detour = walled ? routeBetween(pts[i], pts[i + 1]) : null;
        if (detour?.length) {
          this.#polyline(g, [pts[i], ...detour], width, ACCENT, 1, size, false);
          continue;
        }
        const blocked = walled;
        g.lineStyle(blocked ? width * 1.4 : width, blocked ? WARN : ACCENT, 1);
        if (blocked) dashedLine(g, pts[i], pts[i + 1], size * 0.25, size * 0.15);
        else g.moveTo(pts[i].x, pts[i].y).lineTo(pts[i + 1].x, pts[i + 1].y);
      }
      const last = pts[pts.length - 1];
      if (last && uiState.hover) {
        g.lineStyle(width * 0.8, 0xffffff, 0.55);
        dashedLine(g, last, uiState.hover, size * 0.2, size * 0.15);
      }
      draft.points.forEach((q, i) => {
        g.lineStyle(2, DARK, 1);
        g.beginFill(ACCENT, 1).drawCircle(q.x, q.y, radius).endFill();
        this.#label(base.length ? "+" : String(i + 1), q.x, q.y, radius * 1.05, DARK, 1, true);
      });
    }

    /* -------------------------------------------- */
    /*  Souris                                      */
    /* -------------------------------------------- */

    #active() {
      return game.user.isGM && errantControlActive();
    }

    #toScene(clientX, clientY) {
      try {
        if (typeof canvas.canvasCoordinatesFromClient === "function") return canvas.canvasCoordinatesFromClient({ x: clientX, y: clientY });
      } catch {
        /* repli ci-dessous */
      }
      const rect = this.#view?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      return canvas.stage.toLocal(new PIXI.Point(clientX - rect.left, clientY - rect.top));
    }

    /** Point ou chemin sous la souris : { id, index? } — la patrouille ouverte d'abord. */
    #hit(point) {
      const size = gridSize();
      const radius = Math.max(8, size * 0.2) * 1.3;
      const patrols = getPatrols().sort((a, b) => (b.id === uiState.selected) - (a.id === uiState.selected));
      for (const p of patrols) {
        const i = p.points.findIndex((q) => Math.hypot(q.x - point.x, q.y - point.y) <= radius);
        if (i >= 0) return { id: p.id, index: i };
      }
      for (const p of patrols) {
        const pts = p.points;
        for (let i = 0; i < pts.length - 1; i++) if (segmentDistance(point, pts[i], pts[i + 1]) <= size * 0.15) return { id: p.id };
        if (p.mode === "loop" && pts.length > 2 && segmentDistance(point, pts[pts.length - 1], pts[0]) <= size * 0.15) return { id: p.id };
      }
      return null;
    }

    #onDown = (event) => {
      if ((event.button !== 0 && event.button !== 2) || !this.#active()) return;
      const point = this.#toScene(event.clientX, event.clientY);
      if (!point) return;
      const tool = activeToolName();
      const hit = tool === "select" && event.button === 0 ? this.#hit(point) : null;
      this.#press = { x: event.clientX, y: event.clientY, point, hit, button: event.button, tool };
      if (hit && hit.index !== undefined && hit.id === uiState.selected) {
        this.#drag = { id: hit.id, index: hit.index, point: snapPoint(point) };
      }
    };

    #onMove = (event) => {
      if (!this.#active()) return;
      const point = this.#toScene(event.clientX, event.clientY);
      if (!point) return;
      if (this.#drag) {
        const snapped = snapPoint(point);
        if (snapped.x !== this.#drag.point.x || snapped.y !== this.#drag.point.y) {
          this.#drag.point = snapped;
          this.refresh();
        }
        return;
      }
      if (activeToolName() === "trace" && uiState.draft) {
        const snapped = snapPoint(point);
        if (!uiState.hover || uiState.hover.x !== snapped.x || uiState.hover.y !== snapped.y) {
          uiState.hover = snapped;
          this.refresh();
        }
      }
    };

    #onUp = async (event) => {
      const press = this.#press;
      this.#press = null;
      if (!press || !this.#active()) return;

      if (this.#drag) {
        const drag = this.#drag;
        this.#drag = null;
        const patrol = getPatrol(drag.id);
        const old = patrol?.points[drag.index];
        if (patrol && old && (old.x !== drag.point.x || old.y !== drag.point.y)) {
          const points = patrol.points.map((q, i) => (i === drag.index ? { ...q, x: drag.point.x, y: drag.point.y } : q));
          await updatePatrol(patrol.id, { points });
        } else this.refresh();
        return;
      }

      const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_TOLERANCE;
      if (moved) return; // la scène a été déplacée, pas un clic

      if (press.tool === "trace") {
        if (press.button === 0) addDraftPoint(snapPoint(press.point));
        else undoDraftPoint();
        return;
      }
      if (press.tool === "select" && press.hit) selectPatrol(press.hit.id);
    };

    #onContext = (event) => {
      if (this.#active() && activeToolName() === "trace") event.preventDefault();
    };

    #onKey = (event) => {
      if (!this.#active() || !uiState.draft) return;
      if (event.target?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        cancelDraft();
      } else if (event.key === "Enter") {
        event.stopImmediatePropagation();
        finishDraft();
      }
    };
  };
}

/** Rafraîchit le calque s'il existe. */
export function refreshLayer() {
  canvas?.[LAYER_NAME]?.refresh?.();
}

