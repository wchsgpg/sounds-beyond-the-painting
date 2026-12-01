// Time and target identity are injected so loss, lockout, and transitions use the same rules.
export class DwellController {
  constructor(config) {
    this.config = config;
    this.target = null;
    this.startedAt = 0;
    this.confirmed = null;
    this.sceneGate = null;
  }

  cancel() {
    this.target = null;
    this.startedAt = 0;
  }

  blockScene(point, target) {
    this.cancel();
    if (target !== this.confirmed) this.confirmed = null;
    this.sceneGate = point ? { point: { ...point }, target } : null;
  }

  sample(target, point, now) {
    if (this.sceneGate) {
      const gate = this.sceneGate;
      const moved = Math.hypot(point.x - gate.point.x, point.y - gate.point.y) >= this.config.sceneReleasePx;
      if (!moved || (gate.target && gate.target === target)) return { progress: null };
      this.sceneGate = null;
    }
    if (target !== this.confirmed) this.confirmed = null;
    if (!target || this.confirmed) {
      this.cancel();
      return { progress: null };
    }
    if (target !== this.target) {
      this.target = target;
      this.startedAt = now;
    }

    const progress = Math.min(1, Math.max(0, (now - this.startedAt) / this.config.durationMs));
    if (progress < 1) return { progress };
    this.confirmed = target;
    this.cancel();
    return { progress: 1, confirm: target };
  }
}
