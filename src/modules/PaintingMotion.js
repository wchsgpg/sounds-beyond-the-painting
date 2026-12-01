import { clamp } from "../utils/media.js";

export function paintingSize(width, height, aspect, config) {
  const contain = Math.min(width, height * aspect);
  const cover = Math.max(width, height * aspect);
  const cropLimit = Math.min(width / config.minVisibleWidth, height * aspect / config.minVisibleHeight);
  const fittedWidth = Math.max(contain, Math.min(cover, cropLimit)) / config.baseScale;
  return { width: fittedWidth, height: fittedWidth / aspect };
}

export class PaintingMotion {
  constructor(container, space, plane, aspect, config, onFrame) {
    this.container = container;
    this.plane = plane;
    this.aspect = aspect;
    this.config = config;
    this.onFrame = onFrame;
    this.target = { x: 0, y: 0 };
    this.current = { x: 0, y: 0 };
    this.frame = null;
    this.lastTime = 0;
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)");
    space.style.perspective = `${config.perspective}px`;
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(container);
    this.apply();
  }

  fit() {
    const { clientWidth, clientHeight } = this.container;
    if (!clientWidth || !clientHeight) return;
    const size = paintingSize(clientWidth, clientHeight, this.aspect, this.config);
    this.plane.style.width = `${size.width}px`;
    this.plane.style.height = `${size.height}px`;
    this.container.style.setProperty("--painting-rest-height", `${size.height * this.config.baseScale}px`);
    this.onFrame();
  }

  move(point) {
    const rect = this.container.getBoundingClientRect();
    if (!rect.width || !rect.height || this.reduced.matches) return this.reset();
    const normalize = (value) => {
      const limited = clamp(value, -1, 1);
      return Math.sign(limited) * Math.max(0, Math.abs(limited) - this.config.deadZone) / (1 - this.config.deadZone);
    };
    this.target = {
      x: normalize(2 * (point.x - rect.left) / rect.width - 1),
      y: normalize(2 * (point.y - rect.top) / rect.height - 1),
    };
    this.schedule();
  }

  reset() {
    this.target = { x: 0, y: 0 };
    this.schedule();
  }

  schedule() {
    if (this.frame !== null || (!this.current.x && !this.current.y && !this.target.x && !this.target.y)) return;
    this.lastTime = performance.now();
    this.frame = requestAnimationFrame((time) => this.draw(time));
  }

  draw(time) {
    this.frame = null;
    const delta = Math.min(Math.max(time - this.lastTime, 1), 50);
    const alpha = this.reduced.matches ? 1 : 1 - Math.exp(-delta / (this.config.smoothingMs / 3));
    for (const axis of ["x", "y"]) {
      this.current[axis] += (this.target[axis] - this.current[axis]) * alpha;
      if (Math.abs(this.target[axis] - this.current[axis]) < .002) this.current[axis] = this.target[axis];
    }
    this.apply();
    this.onFrame();
    if (this.current.x !== this.target.x || this.current.y !== this.target.y) this.schedule();
  }

  apply() {
    const { x, y } = this.current;
    const { rotateX, rotateY, baseScale, maxScale, translateX, translateY } = this.config;
    const scale = baseScale + (maxScale - baseScale) * Math.min(1, Math.hypot(x, y));
    this.plane.style.transform = `translate3d(${x * translateX}px, ${y * translateY}px, 0) rotateX(${y * rotateX}deg) rotateY(${-x * rotateY}deg) scale(${scale})`;
  }
}
