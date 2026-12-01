import { clamp } from "../utils/media.js";

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const fingers = [[0,1,2,3,4], [0,5,6,7,8], [0,9,10,11,12], [0,13,14,15,16], [0,17,18,19,20]];

export class GestureInterpreter {
  constructor(config, handlers) {
    this.config = config;
    this.handlers = handlers;
    this.lastSeen = -Infinity;
    this.position = null;
    this.palmSince = null;
    this.palmUsed = false;
  }

  resetPalm() {
    this.palmSince = null;
    this.palmUsed = true;
  }

  sample(hands, width, height, now) {
    const hand = hands.find((candidate) => candidate.confidence >= this.config.confidence && candidate.keypoints.length >= 21);
    if (!hand) {
      this.missing(now);
      return;
    }

    const points = hand.keypoints;
    const wrist = points[0];
    const thumb = points[4];
    const index = points[8];
    const scale = Math.max(distance(wrist, points[9]), distance(points[5], points[17]));
    if (scale < Math.max(width, height) * 0.035) {
      this.missing(now);
      return;
    }

    const margin = this.config.edgeMargin;
    const normalize = (ratio) => clamp((ratio - margin) / (1 - margin * 2));
    const target = {
      x: normalize(1 - index.x / width) * innerWidth,
      y: normalize(index.y / height) * innerHeight,
    };
    const elapsed = now - this.lastSeen;
    const alpha = this.position ? 1 - Math.exp(-Math.max(elapsed, 1) / this.config.smoothingMs) : 1;
    const prev = this.position ?? target;
    this.position = { x: prev.x + (target.x - prev.x) * alpha, y: prev.y + (target.y - prev.y) * alpha };
    this.lastSeen = now;
    this.handlers.move(this.position);

    if (!this.config.palmReturn) return;
    const ratio = distance(thumb, index) / scale;
    const open = ratio > 0.65 && [[8, 6], [12, 10], [16, 14], [20, 18]].every(([tip, joint]) =>
      distance(wrist, points[tip]) > distance(wrist, points[joint]) * 1.16);
    if (!open) {
      this.palmSince = null;
      this.palmUsed = false;
    } else if (!this.palmUsed) {
      this.palmSince ??= now;
      if (now - this.palmSince >= this.config.palmHoldMs) {
        this.palmUsed = true;
        this.handlers.palm();
      }
    }
  }

  missing(now) {
    this.handlers.lost();
    if (this.position && now - this.lastSeen >= this.config.staleMs) this.clear();
  }

  clear() {
    this.position = null;
    this.resetPalm();
    this.handlers.clear();
  }
}

function loadML5(path) {
  if (window.ml5?.handPose) return Promise.resolve(window.ml5);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = path;
    script.onload = () => window.ml5?.handPose ? resolve(window.ml5) : reject(new Error("Missing ml5 HandPose"));
    script.onerror = () => { script.remove(); reject(new Error("ml5 failed to load")); };
    document.head.append(script);
  });
}

export class GestureController {
  constructor(video, config, handlers, debug = false) {
    this.video = video;
    this.config = config;
    this.handlers = handlers;
    this.debug = debug;
    this.interpreter = new GestureInterpreter(config, handlers);
    this.state = "off";
    this.generation = 0;
    this.stream = null;
    this.model = null;
    this.scheduler = null;
    this.frame = document.createElement("canvas");
    this.frameContext = this.frame.getContext("2d");
    if (debug) {
      this.preview = document.createElement("canvas");
      this.preview.className = "hand-debug";
      this.preview.hidden = true;
      this.preview.width = 288;
      this.preview.height = 216;
      this.preview.setAttribute("aria-hidden", "true");
      document.querySelector("#experience").append(this.preview);
    }
  }

  async start() {
    if (this.state !== "off") return;
    if (!navigator.mediaDevices?.getUserMedia) return this.handlers.error("cameraError");
    const token = ++this.generation;
    this.setState("loading");
    try {
      // No recording, audio, or upload. The stream is read by the local model.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } },
      });
      if (token !== this.generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      for (const track of stream.getVideoTracks()) {
        track.addEventListener("ended", () => {
          if (token === this.generation) {
            this.stop();
            this.handlers.error("cameraLost");
          }
        }, { once: true });
      }
      this.video.srcObject = stream;
      await this.video.play();
      if (token !== this.generation) return;
      if (!this.model) {
        const ml5 = await loadML5(this.config.library);
        if (token !== this.generation) return;
        const model = await ml5.handPose({
          runtime: "tfjs",
          modelType: "lite",
          maxHands: 1,
          flipHorizontal: false,
          detectorModelUrl: new URL(this.config.detector, document.baseURI).href,
          landmarkModelUrl: new URL(this.config.landmark, document.baseURI).href,
        });
        if (token !== this.generation) {
          model.dispose?.();
          return;
        }
        this.model = model;
      }
      this.setState("on");
      this.interpreter.resetPalm();
      if (this.preview) this.preview.hidden = false;
      this.run(token);
    } catch {
      if (token === this.generation) {
        this.stop();
        this.handlers.error("cameraError");
      }
    }
  }

  async run(token) {
    const interval = 1000 / this.config.fps;
    let misses = 0;
    const tick = async () => {
      if (token !== this.generation || this.state !== "on") return;
      const started = performance.now();
      try {
        if (document.hidden) this.interpreter.missing(started);
        else if (this.video.readyState >= 2) {
          const width = Math.min(this.video.videoWidth, 512);
          const height = Math.round(this.video.videoHeight * width / this.video.videoWidth);
          if (this.frame.width !== width || this.frame.height !== height) {
            this.frame.width = width;
            this.frame.height = height;
          }
          this.frameContext.drawImage(this.video, 0, 0, width, height);
          const hands = await this.model.detect(this.frame);
          if (token !== this.generation) return;
          this.interpreter.sample(hands ?? [], width, height, performance.now());
          if (this.debug) this.draw(hands?.[0]);
          misses = 0;
        }
      } catch {
        this.interpreter.missing(performance.now());
        if (++misses >= 3 && token === this.generation) {
          this.stop();
          this.handlers.error("cameraError");
          return;
        }
      }
      if (token === this.generation) this.scheduler = setTimeout(tick, Math.max(8, interval - (performance.now() - started)));
    };
    tick();
  }

  draw(hand) {
    const canvas = this.preview;
    const context = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    context.drawImage(this.video, 0, 0, w, h);
    if (!hand) return;
    const points = hand.keypoints.map(({ x, y }) => [x * w / this.frame.width, y * h / this.frame.height]);
    context.strokeStyle = "#eed488";
    context.fillStyle = "#fff1b2";
    context.lineWidth = 2;
    for (const chain of fingers) {
      context.beginPath();
      for (const [i, id] of chain.entries()) {
        if (i === 0) context.moveTo(...points[id]);
        else context.lineTo(...points[id]);
      }
      context.stroke();
    }
    for (const point of points) {
      context.beginPath();
      context.arc(...point, 2.2, 0, Math.PI * 2);
      context.fill();
    }
  }

  setState(state) {
    this.state = state;
    this.handlers.status(state);
  }

  stop() {
    if (this.state === "off") return;
    this.generation++;
    clearTimeout(this.scheduler);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.pause();
    this.video.srcObject = null;
    if (this.preview) this.preview.hidden = true;
    this.interpreter.clear();
    this.setState("off");
  }
}
