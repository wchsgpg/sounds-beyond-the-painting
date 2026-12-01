import { strings } from "../i18n/strings.js?v=startup-3";
import { clamp } from "../utils/media.js";
import { read, write } from "../utils/storage.js";

function drawHelpIcons(root) {
  const shapes = {
    move: "M11 21v-5l-3-3c-1-1 0-3 2-2l2 1V5a1.5 1.5 0 0 1 3 0v6l3 1c2 1 2 5 0 8l-1 1M8 6H3m0 0 2-2M3 6l2 2",
    dwell: "M12 4a8 8 0 1 1-5.65 2.35M12 4v3m0 5v-3m0 3 2 1.5",
    complete: "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M8.5 12l2.3 2.3 4.7-5",
    story: "M12 20c-2-2-5-3-9-3V5c4 0 7 1 9 3 2-2 5-3 9-3v12c-4 0-7 1-9 3V8",
    palm: "M8 21v-3l-4-5c-1-2 1-3 2-2l3 3V6a1.4 1.4 0 0 1 3 0v5-7a1.4 1.4 0 0 1 3 0v7-6a1.4 1.4 0 0 1 3 0v7-3a1.4 1.4 0 0 1 3 0v5c0 4-2 5-3 7",
  };
  for (const canvas of root.querySelectorAll("[data-gesture-icon]")) {
    const context = canvas.getContext("2d");
    if (!context) continue;
    context.scale(2, 2);
    context.strokeStyle = "#963b2d";
    context.lineWidth = 1.3;
    context.lineJoin = "round";
    context.lineCap = "round";
    context.stroke(new Path2D(shapes[canvas.dataset.gestureIcon]));
  }
}

export class LanguageManager {
  constructor() {
    const previous = read("language", "ko");
    this.language = Object.hasOwn(strings, previous) ? previous : "ko";
  }

  text = (key) => strings[this.language][key] ?? strings.ko[key] ?? key;

  set(language) {
    if (!Object.hasOwn(strings, language)) return;
    this.language = language;
    write("language", language);
  }

  apply(root) {
    document.documentElement.lang = this.language === "zh" ? "zh-Hans" : this.language;
    document.title = this.text("title");
    root.querySelectorAll("[data-i18n]").forEach((element) => { element.textContent = this.text(element.dataset.i18n); });
    root.querySelectorAll("[data-i18n-aria]").forEach((element) => { element.setAttribute("aria-label", this.text(element.dataset.i18nAria)); });
    root.querySelectorAll("[data-i18n-title]").forEach((element) => { element.title = this.text(element.dataset.i18nTitle); });
    root.querySelectorAll("[data-language]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.language === this.language));
    });
    const credits = root.querySelector("#credits");
    credits.replaceChildren(...this.text("credits").flatMap(([name, value]) => {
      const term = document.createElement("dt");
      const definition = document.createElement("dd");
      term.textContent = name;
      definition.textContent = value;
      return [term, definition];
    }));
    root.querySelector("#landscape").alt = this.text("artworkAlt");
  }
}

export class ProgressManager {
  constructor(id, roles) {
    this.setPeriod(id, roles);
  }

  setPeriod(id, roles) {
    this.key = id === "morning" ? "progress" : `progress:${id}`;
    this.roles = Object.keys(roles);
    this.sessions ??= new Map();
    if (this.sessions.has(id)) {
      this.seen = this.sessions.get(id);
      return;
    }
    const saved = read(this.key, []);
    this.seen = new Set(Array.isArray(saved) ? saved.filter((id) => this.roles.includes(id)) : []);
    this.sessions.set(id, this.seen);
  }

  finish(id) {
    if (!this.roles.includes(id) || this.seen.has(id)) return false;
    this.seen.add(id);
    write(this.key, [...this.seen]);
    return true;
  }

  get all() { return this.seen.size === this.roles.length; }

  reset() {
    this.seen.clear();
    write(this.key, []);
  }
}

export class UIController {
  constructor(root, language, progress, options) {
    this.root = root;
    this.language = language;
    this.progress = progress;
    this.options = options;
    this.noticeKey = null;
    this.cameraState = "off";
    this.stamps = new Map();
    this.sceneStatus = null;
    this.role = null;
    this.period = options.period;
    for (const id of progress.roles) {
      const stamp = document.createElement("span");
      stamp.className = "seal";
      stamp.setAttribute("role", "img");
      stamp.addEventListener("animationend", () => { delete stamp.dataset.stamp; });
      this.byId("seals").append(stamp);
      this.stamps.set(id, stamp);
    }
    this.byId("palm-help").hidden = !options.palmReturn;
    drawHelpIcons(root);
    for (const dialog of root.querySelectorAll("dialog")) {
      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
      });
    }
  }

  byId = (id) => this.root.querySelector(`#${id}`);

  updateLanguage() {
    this.language.apply(this.root);
    this.camera(this.cameraState);
    this.refreshSceneText();
    this.renderStamps();
    if (this.noticeKey) this.byId("notice").textContent = this.language.text(this.noticeKey);
  }

  openDialog(id) {
    const dialog = this.byId(id);
    if (dialog && !dialog.open) dialog.showModal();
  }

  camera(state) {
    this.cameraState = state;
    const label = this.byId("camera-label");
    const button = this.byId("camera");
    button.dataset.active = String(state === "on");
    button.setAttribute("aria-pressed", String(state === "on"));
    button.disabled = state === "loading";
    label.textContent = this.language.text(state === "loading" ? "cameraLoading" : state === "on" ? "cameraOff" : "cameraOn");
  }

  state(state, role) {
    this.root.dataset.state = state;
    this.role = role;
    this.byId("loading").hidden = state !== "LOADING";
    this.byId("scene").hidden = state === "LOADING";
    this.byId("enter").hidden = state !== "INTRO";
    this.byId("scene-caption").hidden = state === "INTRO" || state === "LOADING";
    this.byId("scene-label").hidden = !role;
    this.byId("return").hidden = !role || this.byId("scene").hidden;
    this.byId("return").disabled = state !== "CHARACTER_IDLE";
    this.root.querySelector(".identity").hidden = !this.byId("return").hidden;
    this.byId("seals").hidden = !this.options.seals || state !== "LANDSCAPE";
    this.refreshSceneText();
  }

  setPeriod(id) {
    this.period = id;
    this.root.dataset.period = id;
    for (const stamp of this.stamps.values()) delete stamp.dataset.stamp;
    this.renderStamps();
    this.refreshSceneText();
  }

  sceneMessage(key) {
    this.sceneStatus = key;
    this.refreshSceneText();
  }

  refreshSceneText() {
    this.byId("scene-label").textContent = this.role ? this.language.text(this.period) : "";
    const key = this.sceneStatus ?? (this.options.seals && this.progress.all && this.root.dataset.state === "LANDSCAPE" ? "finished" : null);
    this.byId("scene-message").textContent = key ? this.language.text(key) : "";
  }

  renderStamps(last) {
    for (const [id, stamp] of this.stamps) {
      const active = this.progress.seen.has(id);
      stamp.textContent = this.language.text("stamps")[id];
      stamp.dataset.active = String(active);
      stamp.setAttribute("aria-label", `${this.language.text(id)} · ${this.language.text(active ? "sealDone" : "sealLocked")}`);
      if (id === last) stamp.dataset.stamp = "true";
    }
  }

  notice(key, ms = 3500) {
    this.noticeKey = key;
    const notice = this.byId("notice");
    notice.textContent = this.language.text(key);
    notice.hidden = false;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => { notice.hidden = true; this.noticeKey = null; }, ms);
  }

  sound(settings) {
    for (const [key, id] of [["music", "music-level"], ["effects", "effects-level"]]) {
      const percentage = Math.round(clamp(settings[key]) * 100);
      this.byId(id).value = percentage;
      this.byId(id === "music-level" ? "music-value" : "effects-value").value = `${percentage}%`;
    }
    this.byId("mute").checked = settings.muted;
    this.byId("sound").dataset.muted = String(settings.muted);
  }
}

export class FullscreenController {
  constructor(root, button, language, notify) {
    this.root = root;
    this.button = button;
    this.language = language;
    this.notify = notify;
    this.expanded = false;
    document.addEventListener("fullscreenchange", () => this.update());
    document.addEventListener("webkitfullscreenchange", () => this.update());
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || this.root.querySelector("dialog[open]")) return;
      if (this.expanded) this.setExpanded(false);
      else if (document.fullscreenElement || document.webkitFullscreenElement) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        Promise.resolve(exit?.call(document)).catch(() => {});
      }
    }, { capture: true });
  }

  update() {
    const active = this.expanded || Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    const label = this.language.text(active ? "exitFullscreen" : "fullscreen");
    this.button.setAttribute("aria-label", label);
    this.button.setAttribute("aria-pressed", String(active));
    this.button.title = label;
  }

  async toggle() {
    if (this.expanded) {
      this.setExpanded(false);
      return;
    }
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        await exit.call(document);
      } else {
        const request = this.root.requestFullscreen || this.root.webkitRequestFullscreen;
        if (!request) throw new Error();
        await request.call(this.root);
      }
    } catch {
      this.setExpanded(true);
      this.notify("fullscreenFallback");
    }
  }

  setExpanded(expanded) {
    this.expanded = expanded;
    this.root.dataset.expanded = String(expanded);
    this.update();
  }
}
