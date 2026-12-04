/**
 * Panneau d'Errant (MJ) : état de la scène, liste des patrouilles, détail d'une patrouille,
 * tracé en cours et réglages. Une seule fenêtre, sans template Handlebars.
 */

import { MODULE_ID, MODES, SPEED_MIN, SPEED_MAX, MAX_PAUSE, t, esc, setting } from "./constants.js";
import { getPatrols, getPatrol, updatePatrol, deletePatrol, patrolOfToken, isPlaying, setPlaying, inCombat, blockedSegments, crossesWall } from "./store.js";
import { engine } from "./engine.js";
import { followLinks, setFollow } from "./movement.js";
import { routeBetween } from "./pathfinding.js";
import { life, livingTokens, getBehavior, setBehavior, updateBehavior, normalizeBehavior, currentStep, worldMinutes, formatTime, parseTime, inRegion, LIFE_MODES, REACTIONS, RANGE_MAX } from "./life.js";
import { uiState, changed, selectPatrol, startDraft, undoDraftPoint, cancelDraft, finishDraft, draftMinimum } from "./ui-state.js";

const { ApplicationV2 } = foundry.applications.api;

const ICON = { play: "fa-solid fa-play", pause: "fa-solid fa-pause" };
const MODE_ICON = { loop: "fa-solid fa-repeat", pingpong: "fa-solid fa-right-left", once: "fa-solid fa-arrow-right-long" };
const SETTING_TOGGLES = ["gmPaths", "combatFreeze", "autoRotate", "resume", "playerMoves", "useDoors", "closeDoors", "secretDoors"];
const BRIDGES = ["otium", "tellus", "palisade"];

const fmt = (n) => String(n).replace(".", game.i18n.lang === "fr" ? "," : ".");
const speedLabel = (n) => t(n > 1 ? "Speed.Many" : "Speed.One", { n: fmt(n) });

/** Touche affectée à une action d'Errant, telle que l'affiche Foundry (« G » par défaut). */
function keyLabel(action) {
  try {
    const binding = game.keybindings.get(MODULE_ID, action)?.[0];
    if (!binding) return "—";
    const KM = foundry.helpers?.interaction?.KeyboardManager ?? globalThis.KeyboardManager;
    return KM?.getKeycodeDisplayString?.(binding.key) ?? binding.key.replace(/^Key/, "");
  } catch {
    return "—";
  }
}

/** Statut affiché d'une patrouille : [clé, classe]. */
function statusOf(patrol, scene) {
  const s = engine.getStatus(patrol.id);
  if (patrol.points.length < 2) return ["Incomplete", "muted"];
  if (!patrol.running) {
    if (s?.state === "done") return ["Done", "info"];
    if (s?.state === "blocked") return ["Blocked", "warn"];
    return ["Stopped", "muted"];
  }
  if (!patrol.tokens.some((id) => scene.tokens.get(id))) return ["NoToken", "warn"];
  if (patrol.tokens.some((id) => engine.held.has(id))) return ["Spotted", "danger"];
  if (setting("combatFreeze") && inCombat(scene)) return ["Combat", "danger"];
  if (!isPlaying(scene)) return ["Frozen", "info"];
  if (s?.state === "waiting") return ["Waiting", "pause"];
  if (s?.state === "paused") return ["Paused", "pause"];
  return ["Moving", "go"];
}

export class ErrantPanel extends ApplicationV2 {
  static #instance = null;

  static get instance() {
    return (ErrantPanel.#instance ??= new ErrantPanel());
  }

  #ticker = null;

  static DEFAULT_OPTIONS = {
    id: "errant-panel",
    classes: ["errant", "errant-panel"],
    window: { icon: "fa-solid fa-route", resizable: true },
    position: { width: 360, height: 640 },
    actions: {
      togglePlay: ErrantPanel.#onTogglePlay,
      settings: ErrantPanel.#onSettings,
      select: ErrantPanel.#onSelect,
      back: ErrantPanel.#onBack,
      run: ErrantPanel.#onRun,
      reset: ErrantPanel.#onReset,
      mode: ErrantPanel.#onMode,
      trace: ErrantPanel.#onTrace,
      append: ErrantPanel.#onAppend,
      undo: () => undoDraftPoint(),
      finish: () => finishDraft(),
      cancel: () => cancelDraft(),
      removeToken: ErrantPanel.#onRemoveToken,
      addControlled: ErrantPanel.#onAddControlled,
      removePoint: ErrantPanel.#onRemovePoint,
      unfollow: ErrantPanel.#onUnfollow,
      tab: ErrantPanel.#onTab,
      npc: ErrantPanel.#onNpc,
      npcBack: ErrantPanel.#onNpcBack,
      addNpcs: ErrantPanel.#onAddNpcs,
      addStep: ErrantPanel.#onAddStep,
      removeStep: ErrantPanel.#onRemoveStep,
      stepMode: ErrantPanel.#onStepMode,
      toggleAlert: ErrantPanel.#onToggleAlert,
      removeBehavior: ErrantPanel.#onRemoveBehavior,
      toggle: ErrantPanel.#onToggle,
      toggleSetting: ErrantPanel.#onToggleSetting,
      delete: ErrantPanel.#onDelete
    }
  };

  get title() {
    return "Errant";
  }

  get scene() {
    return canvas?.scene ?? null;
  }

  /* -------------------------------------------- */
  /*  Rendu                                       */
  /* -------------------------------------------- */

  async _renderHTML() {
    const div = document.createElement("div");
    div.className = "errant-body";
    div.innerHTML = this.#html();
    return div;
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    uiState.panelOpen = true;
    changed();
    // Compte à rebours des pauses
    this.#ticker = setInterval(() => {
      if ([...engine.status.values()].some((s) => s.state === "paused")) this.render();
    }, 1000);
  }

  _onClose(options) {
    super._onClose?.(options);
    clearInterval(this.#ticker);
    uiState.panelOpen = false;
    if (uiState.draft) cancelDraft();
    else changed();
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    root.querySelector("[name=name]")?.addEventListener("change", (e) => this.#update({ name: e.target.value.trim() || getPatrol(uiState.selected)?.name }));
    root.querySelector("[name=speed]")?.addEventListener("input", (e) => {
      const out = root.querySelector("[data-speed-out]");
      if (out) out.textContent = speedLabel(Number(e.target.value));
    });
    root.querySelector("[name=speed]")?.addEventListener("change", (e) => this.#update({ speed: Number(e.target.value) }));
    root.querySelector("[name=color]")?.addEventListener("change", (e) => this.#update({ color: e.target.value }));
    root.querySelector("[name=addToken]")?.addEventListener("change", (e) => this.#addTokens([e.target.value]));
    for (const input of root.querySelectorAll("[name=pause]")) {
      input.addEventListener("change", (e) => this.#setPause(Number(e.target.dataset.index), Number(e.target.value)));
    }
    root.querySelector("[name=defaultSpeed]")?.addEventListener("input", (e) => {
      const out = root.querySelector("[data-default-speed-out]");
      if (out) out.textContent = speedLabel(Number(e.target.value));
    });
    root.querySelector("[name=defaultSpeed]")?.addEventListener("change", (e) => game.settings.set(MODULE_ID, "defaultSpeed", Number(e.target.value)));
    // PNJ vivants
    const npc = () => this.scene?.tokens.get(uiState.npc);
    const patchStep = (id, changes) => {
      const doc = npc();
      const b = getBehavior(doc);
      if (!doc || !b) return;
      return setBehavior(doc, { ...b, steps: b.steps.map((s) => (s.id === id ? { ...s, ...changes } : s)) });
    };
    for (const input of root.querySelectorAll("[name=stepAt]")) {
      input.addEventListener("change", (e) => {
        const at = parseTime(e.target.value);
        if (at === null) {
          ui.notifications.warn(t("Notify.BadTime"));
          return this.render();
        }
        patchStep(e.target.dataset.step, { at });
      });
    }
    for (const select of root.querySelectorAll("[name=stepRegion]")) {
      select.addEventListener("change", (e) => patchStep(e.target.dataset.step, { region: e.target.value }));
    }
    const pauseInputs = () => [Number(root.querySelector("[name=lifePauseMin]")?.value) || 0, Number(root.querySelector("[name=lifePauseMax]")?.value) || 0];
    for (const name of ["lifePauseMin", "lifePauseMax"]) {
      root.querySelector(`[name=${name}]`)?.addEventListener("change", () => {
        const [a, b] = pauseInputs();
        const doc = npc();
        if (doc) updateBehavior(doc, { pause: [Math.min(a, b), Math.max(a, b)] });
      });
    }
    root.querySelector("[name=lifeSpeed]")?.addEventListener("input", (e) => {
      const out = root.querySelector("[data-life-speed-out]");
      if (out) out.textContent = speedLabel(Number(e.target.value));
    });
    root.querySelector("[name=lifeSpeed]")?.addEventListener("change", (e) => npc() && updateBehavior(npc(), { speed: Number(e.target.value) }));
    root.querySelector("[name=watchReaction]")?.addEventListener("change", (e) => npc() && updateBehavior(npc(), { watch: { reaction: e.target.value } }));
    root.querySelector("[name=watchRange]")?.addEventListener("change", (e) => npc() && updateBehavior(npc(), { watch: { range: Number(e.target.value) } }));

    root.querySelector("[name=gotoSpeed]")?.addEventListener("input", (e) => {
      const out = root.querySelector("[data-goto-speed-out]");
      if (out) out.textContent = speedLabel(Number(e.target.value));
    });
    root.querySelector("[name=gotoSpeed]")?.addEventListener("change", (e) => game.settings.set(MODULE_ID, "gotoSpeed", Number(e.target.value)));
  }

  #html() {
    const scene = this.scene;
    if (!scene) return `<p class="errant-empty">${t("Panel.NoScene")}</p>`;
    let view;
    if (uiState.settings) view = this.#settingsHtml();
    else if (uiState.draft) view = this.#draftHtml();
    else if (uiState.tab === "npcs" && uiState.npc && scene.tokens.get(uiState.npc)) view = this.#npcHtml(scene.tokens.get(uiState.npc));
    else if (uiState.tab !== "npcs" && uiState.selected && getPatrol(uiState.selected)) view = this.#detailHtml(getPatrol(uiState.selected));
    else view = this.#tabsHtml() + (uiState.tab === "npcs" ? this.#npcListHtml() : this.#listHtml());
    return `${this.#stateHtml(scene)}<div class="errant-view">${view}</div>`;
  }

  #stateHtml(scene) {
    const patrols = getPatrols(scene);
    const combat = setting("combatFreeze") && inCombat(scene);
    const playing = isPlaying(scene);
    const moving = patrols.filter((p) => p.running && p.points.length > 1 && p.tokens.length).length;
    let title;
    let sub;
    let dot;
    if (combat) [title, sub, dot] = [t("State.CombatTitle"), t("State.CombatSub"), "danger"];
    else if (!playing) [title, sub, dot] = [t("State.FrozenTitle"), t("State.FrozenSub"), "info"];
    else {
      title = moving ? t(moving > 1 ? "State.MovingMany" : "State.MovingOne", { n: moving }) : t("State.Idle");
      sub = t(patrols.length > 1 ? "State.CountMany" : "State.CountOne", { n: patrols.length });
      dot = moving ? "go" : "muted";
    }
    const button = playing
      ? `<button type="button" data-action="togglePlay" ${combat ? "disabled" : ""}><i class="${ICON.pause}"></i> ${t("State.Freeze")}</button>`
      : `<button type="button" class="errant-primary-info" data-action="togglePlay" ${combat ? "disabled" : ""}><i class="${ICON.play}"></i> ${t("State.Resume")}</button>`;
    const gear = `<button type="button" class="errant-icon ${uiState.settings ? "active" : ""}" data-action="settings" data-tooltip="${esc(t("Settings.Title"))}" aria-label="${esc(t("Settings.Title"))}" aria-pressed="${uiState.settings}"><i class="fa-solid fa-gear"></i></button>`;
    const leaderNote = engine.isLeader ? "" : `<p class="errant-note">${t("State.NotLeader")}</p>`;
    return `<section class="errant-state">
      <span class="errant-dot ${dot}"></span>
      <span class="errant-state-text"><strong>${esc(title)}</strong><small>${esc(sub)}</small></span>
      ${button}${gear}
    </section>${leaderNote}`;
  }

  #listHtml() {
    const scene = this.scene;
    const patrols = getPatrols(scene);
    const items = patrols
      .map((p) => {
        const [status, cls] = statusOf(p, scene);
        const names = p.tokens.map((id) => scene.tokens.get(id)?.name).filter(Boolean);
        const meta = [t(`Mode.${p.mode}`), t(p.points.length > 1 ? "Patrol.PointsMany" : "Patrol.PointsOne", { n: p.points.length }), names.length ? names.join(", ") : t("Patrol.NoToken")];
        if (p.visible) meta.push(t("Patrol.VisibleShort"));
        const warn = blockedSegments(p, scene).length ? `<span class="errant-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${t("Patrol.CrossesWall")}</span>` : "";
        const runLabel = t(p.running ? "Patrol.StopNamed" : "Patrol.StartNamed", { name: p.name });
        return `<li>
          <button type="button" class="errant-card" data-action="select" data-id="${p.id}">
            <span class="errant-card-head">
              <span class="errant-swatch" style="background:${esc(p.color)}"></span>
              <span class="errant-card-name">${esc(p.name)}</span>
              <span class="errant-badge ${cls}">${esc(this.#statusText(p, status))}</span>
            </span>
            <span class="errant-card-meta">${esc(meta.join(" · "))}</span>
            ${warn}
          </button>
          <button type="button" class="errant-run" data-action="run" data-id="${p.id}" style="color:${esc(p.color)}" data-tooltip="${esc(runLabel)}" aria-label="${esc(runLabel)}"><i class="${p.running ? ICON.pause : ICON.play}"></i></button>
        </li>`;
      })
      .join("");
    return `<h2>${t("Panel.Patrols")}</h2>
      ${patrols.length ? `<ul class="errant-list">${items}</ul>` : `<p class="errant-empty">${t("Panel.Empty")}</p>`}
      <button type="button" class="errant-primary" data-action="trace"><i class="fa-solid fa-pen"></i> ${t("Panel.Trace")}</button>
      ${this.#followHtml(scene)}
      <p class="errant-roadmap"><i class="fa-solid fa-compass"></i> ${t("Panel.Roadmap")}</p>`;
  }

  /** Onglets de la liste : Patrouilles / PNJ. */
  #tabsHtml() {
    const tab = (key, icon) =>
      `<button type="button" class="${uiState.tab === key ? "active" : ""}" data-action="tab" data-tab="${key}" aria-pressed="${uiState.tab === key}"><i class="${icon}"></i> ${t(`Panel.Tab.${key}`)}</button>`;
    return `<div class="errant-segmented errant-tabs" role="tablist">${tab("patrols", "fa-solid fa-route")}${tab("npcs", "fa-solid fa-person-walking")}</div>`;
  }

  /* --- PNJ vivants (v0.4) --- */

  /** Résumé d'un comportement : « Erre dans Marché », « Routine : 3 étapes »… */
  #lifeSummary(behavior, scene) {
    const parts = [];
    const step = currentStep(behavior);
    if (step) {
      const region = scene.regions?.get(step.region)?.name ?? t("Life.NoRegion");
      parts.push(t(`Life.Now.${step.mode}`, { region }));
      if (behavior.steps.length > 1) parts.push(t("Life.RoutineCount", { n: behavior.steps.length }));
    }
    if (behavior.watch.reaction !== "none") parts.push(t(`Life.Reaction.${behavior.watch.reaction}Short`));
    if (behavior.watch.alert) parts.push(t("Life.AlertShort"));
    return parts.join(" · ") || t("Life.Nothing");
  }

  #lifeStatus(doc, behavior, scene) {
    if (engine.held.has(doc.id)) return ["Spotted", "danger"];
    if (!behavior.steps.length) return ["Watching", "muted"];
    if (setting("combatFreeze") && inCombat(scene)) return ["Combat", "danger"];
    if (!isPlaying(scene)) return ["Frozen", "info"];
    const s = life.getStatus(doc.id);
    if (!s) return ["Idle", "muted"];
    const map = { walking: ["Walking", "go"], resting: ["Resting", "pause"], noRegion: ["NoRegion", "warn"], unreachable: ["Unreachable", "warn"], error: ["Blocked", "warn"] };
    return map[s.state] ?? ["Idle", "muted"];
  }

  #npcListHtml() {
    const scene = this.scene;
    const docs = livingTokens(scene);
    const items = docs
      .map((doc) => {
        const behavior = getBehavior(doc);
        const [status, cls] = this.#lifeStatus(doc, behavior, scene);
        const img = doc.texture?.src ? `<img src="${esc(doc.texture.src)}" alt="">` : `<i class="fa-solid fa-circle-user"></i>`;
        return `<li><button type="button" class="errant-card" data-action="npc" data-token="${doc.id}">
            <span class="errant-card-head">
              <span class="errant-token">${img}</span>
              <span class="errant-card-name">${esc(doc.name)}</span>
              <span class="errant-badge ${cls}">${esc(t(`Life.Status.${status}`))}</span>
            </span>
            <span class="errant-card-meta">${esc(this.#lifeSummary(behavior, scene))}</span>
          </button></li>`;
      })
      .join("");
    const regions = scene.regions?.size ?? 0;
    return `<p class="errant-hint"><i class="fa-solid fa-clock"></i> ${t("Life.WorldTime", { time: formatTime(worldMinutes()) })}</p>
      ${docs.length ? `<ul class="errant-list">${items}</ul>` : `<p class="errant-empty">${t("Life.Empty")}</p>`}
      <button type="button" class="errant-primary" data-action="addNpcs"><i class="fa-solid fa-person-walking"></i> ${t("Life.AddControlled")}</button>
      ${regions ? "" : `<p class="errant-warn">${t("Life.NoRegions")}</p>`}
      <p class="errant-hint">${t("Life.Help")}</p>`;
  }

  #npcHtml(doc) {
    const scene = this.scene;
    const b = getBehavior(doc) ?? normalizeBehavior({});
    const regions = [...(scene.regions ?? [])].sort((x, y) => x.name.localeCompare(y.name));
    const now = currentStep(b);
    const steps = b.steps
      .map((s) => {
        const options = regions.map((r) => `<option value="${r.id}" ${r.id === s.region ? "selected" : ""}>${esc(r.name)}</option>`).join("");
        const modes = LIFE_MODES.map(
          (m) => `<button type="button" class="${s.mode === m ? "active" : ""}" data-action="stepMode" data-step="${s.id}" data-mode="${m}" aria-pressed="${s.mode === m}">${t(`Life.Mode.${m}`)}</button>`
        ).join("");
        const time = b.steps.length > 1 ? `<input type="text" name="stepAt" data-step="${s.id}" value="${formatTime(s.at)}" size="5" aria-label="${esc(t("Life.At"))}">` : `<span class="errant-hint">${t("Life.AllDay")}</span>`;
        return `<li class="errant-step ${now?.id === s.id ? "current" : ""}">
          <div class="errant-row">${time}
            <select name="stepRegion" data-step="${s.id}" class="errant-grow" aria-label="${esc(t("Life.Region"))}"><option value="">${t("Life.ChooseRegion")}</option>${options}</select>
            <button type="button" class="errant-icon" data-action="removeStep" data-step="${s.id}" aria-label="${esc(t("Life.RemoveStep"))}" data-tooltip="${esc(t("Life.RemoveStep"))}"><i class="fa-solid fa-trash"></i></button></div>
          <div class="errant-segmented">${modes}</div>
        </li>`;
      })
      .join("");
    const reactions = REACTIONS.map((r) => `<option value="${r}" ${b.watch.reaction === r ? "selected" : ""}>${t(`Life.Reaction.${r}`)}</option>`).join("");
    const img = doc.texture?.src ? `<img src="${esc(doc.texture.src)}" alt="">` : `<i class="fa-solid fa-circle-user"></i>`;
    const patrol = patrolOfToken(doc.id, scene);
    return `<button type="button" class="errant-back" data-action="npcBack"><i class="fa-solid fa-chevron-left"></i> ${t("Life.All")}</button>
      <div class="errant-row"><span class="errant-token">${img}</span><strong class="errant-grow">${esc(doc.name)}</strong></div>
      ${patrol ? `<p class="errant-note">${t("Life.InPatrol", { name: esc(patrol.name) })}</p>` : ""}

      <h3>${t("Life.Where")}</h3>
      <p class="errant-hint">${t("Life.StepsHint")}</p>
      ${b.steps.length ? `<ol class="errant-rows errant-steps">${steps}</ol>` : `<p class="errant-hint">${t("Life.NoSteps")}</p>`}
      <button type="button" data-action="addStep"><i class="fa-solid fa-plus"></i> ${t(b.steps.length ? "Life.AddStep" : "Life.AddFirstStep")}</button>

      <h3>${t("Life.Pace")}</h3>
      <div class="errant-row errant-pause">${t("Life.Pause")}
        <input type="number" name="lifePauseMin" min="0" max="600" step="1" value="${b.pause[0]}" aria-label="${esc(t("Life.PauseMin"))}"> –
        <input type="number" name="lifePauseMax" min="0" max="600" step="1" value="${b.pause[1]}" aria-label="${esc(t("Life.PauseMax"))}"> s</div>
      <label class="errant-range">${t("Patrol.Speed")}
        <input type="range" name="lifeSpeed" min="${SPEED_MIN}" max="${SPEED_MAX}" step="0.5" value="${b.speed}">
        <output data-life-speed-out>${speedLabel(b.speed)}</output></label>

      <h3>${t("Life.Watch")}</h3>
      <label class="errant-field">${t("Life.WhenSees")}<select name="watchReaction">${reactions}</select></label>
      <div class="errant-row errant-pause">${t("Life.Range")}
        <input type="number" name="watchRange" min="1" max="${RANGE_MAX}" step="1" value="${b.watch.range}"> ${t("Life.Cells")}</div>
      <div class="errant-toggle">
        <span class="errant-grow">${t("Life.Alert")}<small>${t("Life.AlertHint")}</small></span>
        <button type="button" role="switch" class="errant-switch ${b.watch.alert ? "on" : ""}" aria-checked="${b.watch.alert}" aria-label="${esc(t("Life.Alert"))}" data-action="toggleAlert"><span></span></button>
      </div>
      <p class="errant-hint">${t("Life.WatchHint")}</p>

      <button type="button" class="errant-danger" data-action="removeBehavior"><i class="fa-solid fa-trash"></i> ${t("Life.Remove")}</button>`;
  }

  /** Liens « suit » de la scène, et rappel des touches. */
  #followHtml(scene) {
    const keys = `<p class="errant-hint">${t("Panel.KeysHint", { goto: esc(keyLabel("goto")), follow: esc(keyLabel("follow")) })}</p>`;
    const links = followLinks(scene);
    if (!links.length) return `<h2>${t("Panel.Follows")}</h2>${keys}`;
    const rows = links
      .map(({ follower, target }) => {
        const label = t("Panel.FollowRow", { follower: esc(follower.name), target: esc(target.name) });
        const stop = t("Panel.Unfollow", { name: follower.name });
        return `<li class="errant-row"><i class="fa-solid fa-shoe-prints"></i><span class="errant-grow">${label}</span>
          <button type="button" class="errant-icon" data-action="unfollow" data-token="${follower.id}" aria-label="${esc(stop)}" data-tooltip="${esc(stop)}"><i class="fa-solid fa-xmark"></i></button></li>`;
      })
      .join("");
    return `<h2>${t("Panel.Follows")}</h2><ul class="errant-rows">${rows}</ul>${keys}`;
  }

  #statusText(patrol, key) {
    if (key === "Paused") {
      const s = engine.getStatus(patrol.id);
      const left = Math.max(1, Math.ceil(((s?.until ?? 0) - Date.now()) / 1000));
      return t("Status.PausedFor", { n: left });
    }
    return t(`Status.${key}`);
  }

  #detailHtml(p) {
    const scene = this.scene;
    const status = engine.getStatus(p.id);
    const blocked = blockedSegments(p, scene);
    const runLabel = p.running ? t("Patrol.Stop") : status?.state === "done" ? t("Patrol.Restart") : t("Patrol.Start");

    const modes = MODES.map(
      (m) => `<button type="button" class="${p.mode === m ? "active" : ""}" data-action="mode" data-mode="${m}" aria-pressed="${p.mode === m}"><i class="${MODE_ICON[m]}"></i> ${t(`Mode.${m}`)}</button>`
    ).join("");

    const tokens = p.tokens
      .map((id, i) => {
        const doc = scene.tokens.get(id);
        const name = doc?.name ?? t("Patrol.MissingToken");
        const role = p.tokens.length > 1 ? `<small>${t(i === 0 ? "Patrol.Leader" : "Patrol.Follower")}</small>` : "";
        const img = doc?.texture?.src ? `<img src="${esc(doc.texture.src)}" alt="">` : `<i class="fa-solid fa-circle-user"></i>`;
        return `<li class="errant-row"><span class="errant-token" style="border-color:${esc(p.color)}">${img}</span><span class="errant-grow">${esc(name)}</span>${role}
          <button type="button" class="errant-icon" data-action="removeToken" data-token="${id}" aria-label="${esc(t("Patrol.RemoveToken", { name }))}" data-tooltip="${esc(t("Patrol.RemoveTokenShort"))}"><i class="fa-solid fa-xmark"></i></button></li>`;
      })
      .join("");
    const free = scene.tokens.filter((d) => !patrolOfToken(d.id, scene)).sort((a, b) => a.name.localeCompare(b.name));
    const options = free.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join("");

    const points = p.points
      .map((q, i) => {
        const warn = blocked.includes(i) ? `<span class="errant-warn" data-tooltip="${esc(t("Patrol.SegmentWall"))}"><i class="fa-solid fa-triangle-exclamation"></i> ${t("Patrol.Wall")}</span>` : "";
        const locked = p.points.length <= 2;
        return `<li class="errant-row ${blocked.includes(i) ? "warned" : ""}">
          <span class="errant-num" style="background:${esc(p.color)}">${i + 1}</span>
          <label class="errant-grow errant-pause">${t("Patrol.Pause")}
            <input type="number" name="pause" data-index="${i}" min="0" max="${MAX_PAUSE}" step="1" value="${q.pause}" aria-label="${esc(t("Patrol.PauseAt", { n: i + 1 }))}"> s</label>
          ${warn}
          <button type="button" class="errant-icon" data-action="removePoint" data-index="${i}" ${locked ? "disabled" : ""} aria-label="${esc(t("Patrol.RemovePoint", { n: i + 1 }))}" data-tooltip="${esc(t("Patrol.RemovePointShort"))}"><i class="fa-solid fa-trash"></i></button>
        </li>`;
      })
      .join("");

    const toggle = (key) => `<div class="errant-toggle">
        <span class="errant-grow">${t(`Patrol.Option.${key}`)}<small>${t(`Patrol.Option.${key}Hint`)}</small></span>
        <button type="button" role="switch" class="errant-switch ${p[key] ? "on" : ""}" aria-checked="${!!p[key]}" aria-label="${esc(t(`Patrol.Option.${key}`))}" data-action="toggle" data-key="${key}"><span></span></button>
      </div>`;

    return `<button type="button" class="errant-back" data-action="back"><i class="fa-solid fa-chevron-left"></i> ${t("Panel.AllPatrols")}</button>
      <div class="errant-name">
        <input type="color" name="color" value="${esc(p.color)}" aria-label="${esc(t("Patrol.Color"))}" data-tooltip="${esc(t("Patrol.Color"))}">
        <label class="errant-grow">${t("Patrol.Name")}<input type="text" name="name" value="${esc(p.name)}"></label>
      </div>
      <div class="errant-actions">
        <button type="button" class="errant-grow ${p.running ? "" : "errant-primary"}" data-action="run" data-id="${p.id}"><i class="${p.running ? ICON.pause : ICON.play}"></i> ${runLabel}</button>
        <button type="button" class="errant-icon big" data-action="reset" aria-label="${esc(t("Patrol.Reset"))}" data-tooltip="${esc(t("Patrol.Reset"))}"><i class="fa-solid fa-rotate-left"></i></button>
      </div>

      <h3>${t("Patrol.Route")}</h3>
      <div class="errant-segmented" role="group" aria-label="${esc(t("Patrol.Route"))}">${modes}</div>
      <p class="errant-hint">${t(`Mode.${p.mode}Hint`)}</p>
      <label class="errant-range">${t("Patrol.Speed")}
        <input type="range" name="speed" min="${SPEED_MIN}" max="${SPEED_MAX}" step="0.5" value="${p.speed}">
        <output data-speed-out>${speedLabel(p.speed)}</output></label>

      <h3>${t("Patrol.Tokens")}</h3>
      ${p.tokens.length ? `<ul class="errant-rows">${tokens}</ul>` : `<p class="errant-warn">${t("Patrol.NoTokenWarn")}</p>`}
      <label class="errant-field">${t("Patrol.AddToken")}
        <select name="addToken"><option value="">${t("Patrol.ChooseToken")}</option>${options}</select></label>
      <button type="button" data-action="addControlled"><i class="fa-solid fa-object-group"></i> ${t("Patrol.AddControlled")}</button>
      ${p.tokens.length > 1 ? `<p class="errant-hint">${t("Patrol.FileHint")}</p>` : ""}

      <div class="errant-h3-row"><h3>${t("Patrol.Points")}</h3><button type="button" data-action="append">${t("Patrol.AddPoints")}</button></div>
      <ol class="errant-rows">${points}</ol>
      <p class="errant-hint">${t("Patrol.DragHint")}</p>
      ${blocked.length ? `<div class="errant-alert"><i class="fa-solid fa-triangle-exclamation"></i> ${t("Patrol.WallAlert")}</div>` : ""}

      <h3>${t("Patrol.Options")}</h3>
      ${toggle("autostart")}${toggle("wait")}${toggle("visible")}

      <button type="button" class="errant-danger" data-action="delete"><i class="fa-solid fa-trash"></i> ${t("Patrol.Delete")}</button>`;
  }

  #draftHtml() {
    const draft = uiState.draft;
    const target = draft.target ? getPatrol(draft.target) : null;
    const n = draft.points.length;
    const base = target?.points.length ? [target.points[target.points.length - 1]] : [];
    const pts = [...base, ...draft.points];
    let warn = false;
    for (let i = 0; i < pts.length - 1; i++) if (crossesWall(pts[i], pts[i + 1]) && !routeBetween(pts[i], pts[i + 1])) warn = true;
    const cant = n < draftMinimum();
    return `<h2>${target ? t("Draft.AppendTitle", { name: esc(target.name) }) : t("Draft.Title")}</h2>
      <p class="errant-hint">${t("Draft.Help")}</p>
      <div class="errant-counter"><strong>${n}</strong><span class="errant-grow">${t(n > 1 ? "Draft.Many" : "Draft.One")}</span>
        <button type="button" data-action="undo" ${n ? "" : "disabled"}>${t("Draft.Undo")}</button></div>
      ${warn ? `<div class="errant-alert" role="alert"><i class="fa-solid fa-triangle-exclamation"></i> ${t("Draft.WallWarn")}</div>` : ""}
      <div class="errant-actions">
        <button type="button" class="errant-grow errant-primary" data-action="finish" ${cant ? "disabled" : ""}>${t("Draft.Finish")}</button>
        <button type="button" data-action="cancel">${t("Draft.Cancel")}</button>
      </div>`;
  }

  #settingsHtml() {
    const speed = setting("defaultSpeed");
    const gotoSpeed = setting("gotoSpeed");
    const toggles = SETTING_TOGGLES.map((key) => {
      const on = !!setting(key);
      return `<div class="errant-toggle">
        <span class="errant-grow">${t(`Settings.${key}.Name`)}<small>${t(`Settings.${key}.Hint`)}</small></span>
        <button type="button" role="switch" class="errant-switch ${on ? "on" : ""}" aria-checked="${on}" aria-label="${esc(t(`Settings.${key}.Name`))}" data-action="toggleSetting" data-key="${key}"><span></span></button>
      </div>`;
    }).join("");
    const bridges = BRIDGES.map((b) => {
      const active = game.modules.get(b)?.active;
      return `<div class="errant-bridge"><span class="errant-dot ${active ? "info" : "muted"}"></span><span class="errant-grow">${t(`Bridge.${b}.Name`)}<small>${t(`Bridge.${b}.Use`)}</small></span><small>${t(b === "palisade" ? "Bridge.Ready" : "Bridge.Later")}</small></div>`;
    }).join("");
    return `<h2>${t("Settings.Title")}</h2>
      <label class="errant-range">${t("Settings.defaultSpeed.Name")}
        <input type="range" name="defaultSpeed" min="${SPEED_MIN}" max="${SPEED_MAX}" step="0.5" value="${speed}">
        <output data-default-speed-out>${speedLabel(speed)}</output></label>
      <label class="errant-range">${t("Settings.gotoSpeed.Name")}
        <input type="range" name="gotoSpeed" min="${SPEED_MIN}" max="${SPEED_MAX}" step="0.5" value="${gotoSpeed}">
        <output data-goto-speed-out>${speedLabel(gotoSpeed)}</output></label>
      ${toggles}
      <section class="errant-box"><h3>${t("Bridge.Title")}</h3><p class="errant-hint">${t("Bridge.Intro")}</p>${bridges}</section>
      <button type="button" data-action="settings">${t("Settings.Back")}</button>`;
  }

  /* -------------------------------------------- */
  /*  Modifications                               */
  /* -------------------------------------------- */

  async #update(changes) {
    if (!uiState.selected) return;
    await updatePatrol(uiState.selected, changes, this.scene);
  }

  async #setPause(index, value) {
    const p = getPatrol(uiState.selected, this.scene);
    if (!p) return;
    const pause = Math.max(0, Math.min(MAX_PAUSE, Math.round(value) || 0));
    await this.#update({ points: p.points.map((q, i) => (i === index ? { ...q, pause } : q)) });
  }

  async #addTokens(ids) {
    const scene = this.scene;
    const p = getPatrol(uiState.selected, scene);
    if (!p) return;
    const added = [];
    for (const id of ids) {
      if (!id || p.tokens.includes(id) || added.includes(id)) continue;
      const other = patrolOfToken(id, scene);
      if (other) {
        ui.notifications.warn(t("Notify.TokenTaken", { token: scene.tokens.get(id)?.name ?? "?", name: other.name }));
        continue;
      }
      added.push(id);
    }
    if (added.length) await this.#update({ tokens: [...p.tokens, ...added] });
    else this.render();
  }

  static async #toggleRun(id, scene) {
    const p = getPatrol(id, scene);
    if (!p) return;
    if (!p.running) {
      if (!p.tokens.length) return ui.notifications.warn(t("Notify.NeedToken"));
      if (p.points.length < 2) return ui.notifications.warn(t("Notify.NeedPoints"));
      if (engine.getStatus(id)?.state === "done") await engine.resetProgress(id, scene);
    }
    await updatePatrol(id, { running: !p.running }, scene);
  }

  static #onTogglePlay() {
    const scene = this.scene;
    const playing = isPlaying(scene);
    setPlaying(!playing, scene);
    ui.notifications.info(t(playing ? "Notify.Frozen" : "Notify.Resumed"));
  }

  static #onSettings() {
    uiState.settings = !uiState.settings;
    if (uiState.settings) uiState.draft = null;
    changed();
  }

  static #onSelect(event, target) {
    selectPatrol(target.dataset.id);
  }

  static #onBack() {
    selectPatrol(null);
  }

  static #onRun(event, target) {
    return ErrantPanel.#toggleRun(target.dataset.id, this.scene);
  }

  static async #onReset() {
    if (!engine.isLeader) return ui.notifications.warn(t("State.NotLeader"));
    await engine.resetProgress(uiState.selected, this.scene);
    ui.notifications.info(t("Notify.Reset"));
  }

  static #onMode(event, target) {
    engine.progress.delete(uiState.selected);
    return this.#update({ mode: target.dataset.mode });
  }

  static #onTrace() {
    ui.controls?.activate?.({ control: "errant", tool: "trace" });
    startDraft(null);
  }

  static #onAppend() {
    ui.controls?.activate?.({ control: "errant", tool: "trace" });
    startDraft(uiState.selected);
  }

  static #onRemoveToken(event, target) {
    const p = getPatrol(uiState.selected, this.scene);
    if (!p) return;
    return this.#update({ tokens: p.tokens.filter((id) => id !== target.dataset.token) });
  }

  static #onAddControlled() {
    const ids = (canvas.tokens?.controlled ?? []).map((tk) => tk.document.id);
    if (!ids.length) return ui.notifications.warn(t("Notify.NoControlled"));
    return this.#addTokens(ids);
  }

  static #onRemovePoint(event, target) {
    const p = getPatrol(uiState.selected, this.scene);
    if (!p || p.points.length <= 2) return;
    const index = Number(target.dataset.index);
    engine.progress.delete(p.id);
    return this.#update({ points: p.points.filter((q, i) => i !== index) });
  }

  static #onUnfollow(event, target) {
    const doc = this.scene?.tokens.get(target.dataset.token);
    if (doc) return setFollow([doc], null);
  }

  static #onTab(event, target) {
    uiState.tab = target.dataset.tab === "npcs" ? "npcs" : "patrols";
    uiState.npc = null;
    changed();
  }

  static #onNpc(event, target) {
    uiState.npc = target.dataset.token;
    changed();
  }

  static #onNpcBack() {
    uiState.npc = null;
    changed();
  }

  /** Donne vie aux jetons sélectionnés : errance dans la Région où ils se trouvent (ou aucune). */
  static async #onAddNpcs() {
    const scene = this.scene;
    const docs = (canvas.tokens?.controlled ?? []).map((tk) => tk.document);
    if (!docs.length) return ui.notifications.warn(t("Notify.NoControlled"));
    const regions = [...(scene.regions ?? [])];
    for (const doc of docs) {
      if (getBehavior(doc)) continue;
      const center = { x: doc.x + (doc.width * scene.grid.size) / 2, y: doc.y + (doc.height * scene.grid.size) / 2 };
      const region = regions.find((r) => inRegion(r, center));
      await setBehavior(doc, { steps: region ? [{ at: 0, region: region.id, mode: "wander" }] : [] });
    }
    uiState.tab = "npcs";
    uiState.npc = docs.length === 1 ? docs[0].id : null;
    changed();
  }

  static async #onAddStep() {
    const doc = this.scene?.tokens.get(uiState.npc);
    if (!doc) return;
    const b = getBehavior(doc) ?? normalizeBehavior({});
    const last = b.steps[b.steps.length - 1];
    const at = last ? Math.min(23 * 60, last.at + 4 * 60) : 8 * 60;
    await setBehavior(doc, { ...b, steps: [...b.steps, { at, region: last?.region ?? "", mode: "wander" }] });
  }

  static async #onRemoveStep(event, target) {
    const doc = this.scene?.tokens.get(uiState.npc);
    const b = getBehavior(doc);
    if (!b) return;
    await setBehavior(doc, { ...b, steps: b.steps.filter((s) => s.id !== target.dataset.step) });
  }

  static async #onStepMode(event, target) {
    const doc = this.scene?.tokens.get(uiState.npc);
    const b = getBehavior(doc);
    if (!b) return;
    await setBehavior(doc, { ...b, steps: b.steps.map((s) => (s.id === target.dataset.step ? { ...s, mode: target.dataset.mode } : s)) });
  }

  static async #onToggleAlert() {
    const doc = this.scene?.tokens.get(uiState.npc);
    const b = getBehavior(doc) ?? normalizeBehavior({});
    if (doc) await updateBehavior(doc, { watch: { alert: !b.watch.alert } });
  }

  static async #onRemoveBehavior() {
    const doc = this.scene?.tokens.get(uiState.npc);
    if (!doc) return;
    await setBehavior(doc, null);
    uiState.npc = null;
    changed();
  }

  static #onToggle(event, target) {
    const p = getPatrol(uiState.selected, this.scene);
    if (!p) return;
    const key = target.dataset.key;
    return this.#update({ [key]: !p[key] });
  }

  static async #onToggleSetting(event, target) {
    const key = target.dataset.key;
    await game.settings.set(MODULE_ID, key, !setting(key));
    this.render();
  }

  static async #onDelete() {
    const p = getPatrol(uiState.selected, this.scene);
    if (!p) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Patrol.Delete") },
      content: `<p>${t("Patrol.DeleteConfirm", { name: esc(p.name) })}</p>`
    });
    if (!ok) return;
    await deletePatrol(p.id, this.scene);
    selectPatrol(null);
  }
}

export function openPanel() {
  if (!game.user.isGM) return;
  const panel = ErrantPanel.instance;
  if (panel.rendered) return panel.bringToFront?.();
  const left = Math.max(10, window.innerWidth - 360 - 320);
  panel.render({ force: true, position: { left, top: 80 } });
}

export function refreshPanel() {
  const panel = ErrantPanel.instance;
  if (!panel.rendered) return;
  // Ne pas redessiner sous les doigts de quelqu'un qui tape dans un champ : on attend qu'il en sorte
  const active = document.activeElement;
  if (active && panel.element?.contains(active) && active.matches?.("input[type=text], input[type=number], select")) {
    active.addEventListener("blur", () => setTimeout(() => panel.rendered && panel.render(), 0), { once: true });
    return;
  }
  panel.render();
}
