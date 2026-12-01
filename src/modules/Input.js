import { DwellController } from "./Dwell.js";

export class InputController {
  constructor(root, pointer, config, handlers) {
    this.root = root;
    this.pointer = pointer;
    this.config = config;
    this.handlers = handlers;
    this.dwell = new DwellController(config);
    this.source = null;
    this.lastMouse = -Infinity;
    this.lastHand = -Infinity;
    this.position = null;
    this.gesturePoint = null;
    this.frame = null;
    this.pendingConfirmation = null;
    this.dwellActivation = false;

    // Mouse, keyboard, and dwell all activate the same DOM controls.
    root.addEventListener("click", (event) => {
      if (event.isTrusted) {
        this.takeMouse(performance.now());
        const button = this.targetFor(event.target);
        if (button) this.dwell.confirmed = button;
      }
      this.handlers.activate(event);
    });
    window.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch") return;
      this.takeMouse(performance.now());
      this.move({ x: event.clientX, y: event.clientY }, "mouse");
    }, { passive: true });
    document.documentElement.addEventListener("pointerleave", () => this.clear("mouse"));
    window.addEventListener("blur", () => this.clear(this.source));
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.loseGesture(); });
  }

  takeMouse(now) {
    this.lastMouse = now;
    this.cancelDwell();
  }

  fromGesture(point) {
    const now = performance.now();
    this.lastHand = now;
    this.gesturePoint = point;
    if (now - this.lastMouse <= this.config.mousePriorityMs) return;
    this.move(point, "gesture");
    this.scheduleDwell();
  }

  targetFor(element) {
    const target = element?.closest("button, input[type='checkbox'], summary");
    if (!target || !this.root.contains(target) || target.disabled || target.closest("[hidden], [inert]")) return null;
    const dialog = this.root.querySelector("dialog[open]");
    return !dialog || dialog.contains(target) ? target : null;
  }

  move(point, source) {
    this.position = point;
    this.source = source;
    const target = document.elementFromPoint(point.x, point.y);
    this.pointer.style.transform = `translate(${point.x}px, ${point.y}px)`;
    this.setPointerVisibility(target);
    this.handlers.move(point, target, source);
    this.handlers.retarget(target);
  }

  setPointerVisibility(target) {
    this.pointer.hidden = !target || (this.source === "mouse" &&
      (!target.closest("#artboard") || Boolean(target.closest("#time-hotspot"))));
    this.root.dataset.pointing = this.pointer.hidden ? "false" : "true";
  }

  retarget() {
    if (!this.position) return;
    const { x, y } = this.position;
    const target = document.elementFromPoint(x, y);
    if (this.source === "mouse") this.setPointerVisibility(target);
    this.handlers.retarget(target);
  }

  showProgress(progress) {
    this.pointer.dataset.dwell = String(progress !== null);
    this.pointer.style.setProperty("--dwell-offset", 1 - (progress ?? 0));
  }

  scheduleDwell() {
    if (this.frame === null) this.frame = requestAnimationFrame((now) => this.advanceDwell(now));
  }

  advanceDwell(now) {
    this.frame = null;
    if (this.source !== "gesture" || !this.position || document.hidden ||
        now - this.lastHand > this.config.staleMs || !this.handlers.dwellAllowed()) {
      this.cancelDwell();
      return;
    }

    const point = this.position;
    const hit = document.elementFromPoint(point.x, point.y);
    const target = this.targetFor(hit);
    const pending = this.pendingConfirmation;
    this.pendingConfirmation = null;
    if (pending && target === pending) {
      this.showProgress(null);
      this.dwellActivation = true;
      try {
        this.handlers.confirm();
        target.click();
      } finally {
        this.dwellActivation = false;
      }
    } else {
      const result = this.dwell.sample(target, point, now);
      this.showProgress(result.progress);
      this.pendingConfirmation = result.confirm ?? null;
    }
    this.scheduleDwell();
  }

  cancelDwell() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.pendingConfirmation = null;
    this.dwell.cancel();
    this.showProgress(null);
  }

  blockDwell() {
    this.cancelDwell();
    const point = this.gesturePoint;
    const hit = point ? document.elementFromPoint(point.x, point.y) : null;
    this.dwell.blockScene(point, this.targetFor(hit));
  }

  loseGesture() {
    this.lastHand = -Infinity;
    this.cancelDwell();
  }

  refresh() {
    if (this.position) this.move(this.position, this.source);
  }

  clear(source) {
    if (source === "gesture") {
      this.loseGesture();
      this.gesturePoint = null;
    }
    if (this.source !== source) return;
    this.position = null;
    this.source = null;
    this.pointer.hidden = true;
    this.root.dataset.pointing = "false";
    this.handlers.clear();
  }

  pulse() {
    this.pointer.classList.remove("pulse");
    if (this.pointer.hidden) return;
    requestAnimationFrame(() => this.pointer.classList.add("pulse"));
  }
}
