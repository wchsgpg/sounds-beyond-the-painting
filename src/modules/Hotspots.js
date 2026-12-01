import { clamp } from "../utils/media.js";

function place(button, [x, y, width, height]) {
  Object.assign(button.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${width * 100}%`, height: `${height * 100}%` });
}

export class HotspotManager {
  constructor(artboard, layer, halo, story, timeButton, scene, translate) {
    this.artboard = artboard;
    this.layer = layer;
    this.halo = halo;
    this.story = story;
    this.translate = translate;
    this.timeButton = timeButton;
    this.buttons = new Map();
    for (const id of Object.keys(scene.roles)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hotspot";
      button.dataset.role = id;
      this.buttons.set(id, button);
      layer.append(button);
    }
    this.setPeriod(scene);
    this.enableLandscape(false);
  }

  setPeriod({ id, roles, nextPeriod }) {
    this.period = id;
    this.roles = roles;
    this.configuration = Object.fromEntries(Object.entries(roles).map(([name, role]) => [name, structuredClone(role.hotspot)]));
    this.nextPeriod = nextPeriod;
    this.render();
    this.refreshEditor?.();
  }

  render() {
    if (!this.timeButton.hidden) this.timeButton.setAttribute("aria-label", this.translate(this.nextPeriod));
    for (const [id, button] of this.buttons) {
      const region = this.configuration[id];
      button.dataset.shape = region.shape;
      place(button, region.box);
      button.setAttribute("aria-label", this.translate(id));
    }
  }

  enableLandscape(enabled) {
    this.layer.hidden = !enabled;
    if (!enabled) this.showHalo(null);
  }

  setStory(role, enabled) {
    this.story.hidden = !enabled;
    if (enabled) place(this.story, this.roles[role].storyBox);
  }

  setTime(role, clip) {
    const region = this.roles[role]?.timeHotspots[clip];
    this.timeButton.hidden = !region;
    this.timeButton.dataset.celestial = region?.kind ?? "";
    if (region) {
      place(this.timeButton, region.box);
      this.timeButton.setAttribute("aria-label", this.translate(this.nextPeriod));
    }
  }

  roleFor(element) {
    if (this.layer.hidden) return null;
    // Browser hit testing projects the same CSS plane as the painting.
    const button = element?.closest("button[data-role]");
    const id = button?.dataset.role;
    return id && this.buttons.get(id) === button ? id : null;
  }

  showHalo(id) {
    this.halo.hidden = !id;
    if (!id) return;
    const [x, y] = this.configuration[id].anchor;
    this.halo.style.left = `${x * 100}%`;
    this.halo.style.top = `${y * 100}%`;
  }

  attachEditor(root, notify) {
    const panel = document.createElement("aside");
    panel.className = "debug-panel";
    panel.innerHTML = `
      <details><summary data-i18n="debug"></summary>
        <div class="debug-fields">
          <label><span data-i18n="debugRole"></span><select name="role"></select></label>
          <label><span data-i18n="debugShape"></span><select name="shape">
            <option value="ellipse" data-i18n="ellipse"></option><option value="rect" data-i18n="rect"></option>
          </select></label>
          ${["debugX", "debugY", "debugW", "debugH", "anchorX", "anchorY"].map((key, index) =>
            `<label><span data-i18n="${key}"></span><input type="number" data-offset="${index}" step="0.001" min="0" max="1"></label>`).join("")}
        </div>
        <button type="button" class="quiet" data-i18n="export"></button>
      </details>`;
    const roles = panel.querySelector('[name="role"]');
    const shapes = panel.querySelector('[name="shape"]');
    const inputs = [...panel.querySelectorAll("input")];
    for (const id of this.buttons.keys()) {
      const option = document.createElement("option");
      option.value = id;
      option.dataset.i18n = id;
      roles.append(option);
    }
    const refresh = () => {
      const current = this.configuration[roles.value];
      shapes.value = current.shape;
      [...current.box, ...current.anchor].forEach((value, index) => { inputs[index].value = value; });
    };
    const update = (commit) => {
      const current = this.configuration[roles.value];
      const values = inputs.map((input, i) => Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : [...current.box, ...current.anchor][i]);
      const x = clamp(values[0], 0, .99);
      const y = clamp(values[1], 0, .99);
      current.box = [x, y, clamp(values[2], .01, 1 - x), clamp(values[3], .01, 1 - y)];
      current.anchor = [clamp(values[4]), clamp(values[5])];
      current.shape = shapes.value;
      this.render();
      if (commit) refresh();
    };
    roles.addEventListener("change", refresh);
    shapes.addEventListener("change", () => update(true));
    inputs.forEach((input) => {
      input.addEventListener("input", () => update(false));
      input.addEventListener("change", () => update(true));
    });
    panel.querySelector("button").addEventListener("click", () => {
      const file = new Blob([JSON.stringify(this.configuration, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${this.period}-hotspots.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify("debugSaved");
    });
    panel.querySelector("details").addEventListener("toggle", (event) => {
      this.artboard.dataset.debug = String(event.currentTarget.open);
    });
    this.refreshEditor = refresh;
    refresh();
    root.append(panel);
  }
}
