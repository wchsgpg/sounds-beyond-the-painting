import { audioDefaults, mix } from "../config/work.js";
import { clamp, fetchAsset, mediaReady, setSource, waitForSeek, withTimeout } from "../utils/media.js?v=startup-3";
import { read, write } from "../utils/storage.js";

export class AudioManager {
  constructor(music) {
    this.music = music;
    this.hint = new Audio();
    this.hint.loop = true;
    this.hint.preload = "auto";
    this.settings = { ...audioDefaults, ...read("audio", {}) };
    this.nodes = new Map();
    this.desired = new Map();
    this.hintPath = "";
    this.hintRun = null;
    this.hintFrame = null;
    this.hintBuffers = new Map();
    this.bufferHint = null;
    this.context = null;
  }

  unlock() {
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try {
        this.context = new Context();
        for (const [element, volume] of this.desired) this.apply(element, volume, 0);
      } catch {
        this.context = null;
      }
    }
    if (this.context?.state !== "running") this.context?.resume().catch(() => {});
  }

  output(element, volume) {
    if (this.settings.muted) return 0;
    return volume * (element === this.music ? this.settings.music : this.settings.effects);
  }

  apply(element, raw, seconds) {
    const amount = this.output(element, raw);
    let node = this.nodes.get(element);
    if (this.context && !node) {
      try {
        const source = this.context.createMediaElementSource(element);
        node = this.context.createGain();
        node.gain.value = 0;
        source.connect(node).connect(this.context.destination);
        this.nodes.set(element, node);
      } catch {
        // Fall back to the native volume when a media source is unavailable.
      }
    }
    if (!node) {
      element.volume = clamp(amount);
      return;
    }
    element.volume = 1;
    this.applyGain(node, amount, seconds);
  }

  applyGain(node, amount, seconds) {
    const now = this.context.currentTime;
    node.gain.cancelAndHoldAtTime?.(now);
    if (!node.gain.cancelAndHoldAtTime) {
      node.gain.cancelScheduledValues(now);
      node.gain.setValueAtTime(node.gain.value, now);
    }
    if (seconds) node.gain.linearRampToValueAtTime(amount, now + seconds);
    else node.gain.setValueAtTime(amount, now);
  }

  volume(element, raw, seconds = mix.fade) {
    this.desired.set(element, raw);
    this.apply(element, raw, seconds);
  }

  videoVolume(video, raw, seconds) {
    this.volume(video, raw, seconds);
  }

  change(settings) {
    this.settings = { ...this.settings, ...settings };
    write("audio", this.settings);
    for (const [element, volume] of this.desired) this.apply(element, volume, 0.15);
    if (this.bufferHint) this.applyBufferHint(0.15);
  }

  startMusic() {
    this.setMusic(mix.LANDSCAPE.music);
    return this.ensureMusic();
  }

  ensureMusic() {
    return this.music.paused ? this.music.play().then(() => true, () => false) : Promise.resolve(true);
  }

  setMusic(volume, seconds) {
    this.volume(this.music, volume, seconds);
  }

  async setHint({ src, start, end, gain }) {
    if (this.hintPath === src && this.hintRun) return;
    this.stopHint();
    this.hintRun = new AbortController();
    const { signal } = this.hintRun;
    this.hintPath = src;
    const volume = mix.hint.hint * gain;

    // Use the already unlocked audio context so hovering does not require a new media gesture.
    if (end === undefined && this.context) {
      try {
        const buffer = await this.loadHintBuffer(src);
        if (signal.aborted) return;
        if (this.context.state === "running") {
          this.startBufferHint(buffer, volume);
          return;
        }
      } catch {
        if (signal.aborted) return;
      }
    }

    try {
      this.hint.loop = end === undefined;
      setSource(this.hint, src);
      this.volume(this.hint, 0, 0);
      if (end !== undefined) {
        await mediaReady(this.hint, 1, 6000, signal);
        await waitForSeek(this.hint, start, signal);
      } else if (this.hint.readyState) {
        // Morning hints start a fresh loop on each visit.
        this.hint.currentTime = 0;
      }
      signal.throwIfAborted();
      await withTimeout(this.hint.play(), 6500, "Hint playback timed out");
      if (signal.aborted) return;
      this.volume(this.hint, volume);
      if (end !== undefined) this.limitHint(end, signal);
    } catch {
      if (!signal.aborted) this.stopHint();
    }
  }

  loadHintBuffer(src) {
    if (!this.hintBuffers.has(src)) {
      const request = fetchAsset(src, (response) => response.arrayBuffer())
        .then((bytes) => withTimeout(this.context.decodeAudioData(bytes), 5000, "Hint decoding timed out"))
        .catch((error) => {
          this.hintBuffers.delete(src);
          throw error;
        });
      this.hintBuffers.set(src, request);
    }
    return this.hintBuffers.get(src);
  }

  startBufferHint(buffer, volume) {
    const source = this.context.createBufferSource();
    const node = this.context.createGain();
    source.buffer = buffer;
    source.loop = true;
    node.gain.value = 0;
    source.connect(node).connect(this.context.destination);
    this.applyGain(node, this.output(this.hint, volume), mix.fade);
    source.start();
    this.bufferHint = { source, node, volume };
  }

  applyBufferHint(seconds) {
    const { node, volume } = this.bufferHint;
    this.applyGain(node, this.output(this.hint, volume), seconds);
  }

  limitHint(end, signal) {
    const check = () => {
      if (signal.aborted) return;
      if (this.hint.currentTime >= end || this.hint.ended) {
        this.stopHint();
        return;
      }
      if (this.hintFrame === null) {
        this.hintFrame = requestAnimationFrame(() => {
          this.hintFrame = null;
          check();
        });
      }
    };
    this.hint.addEventListener("timeupdate", check, { signal });
    check();
  }

  stopHint() {
    this.hintPath = "";
    this.hintRun?.abort();
    this.hintRun = null;
    if (this.hintFrame !== null) cancelAnimationFrame(this.hintFrame);
    this.hintFrame = null;
    if (this.bufferHint) {
      const { source, node } = this.bufferHint;
      source.stop();
      source.disconnect();
      node.disconnect();
      this.bufferHint = null;
    }
    if (this.desired.has(this.hint)) this.volume(this.hint, 0, 0);
    this.hint.pause();
  }

  confirm() {
    if (!this.context || this.context.state !== "running" || this.settings.muted) return;
    const now = this.context.currentTime;
    const strength = this.settings.effects * mix.confirm;
    if (!strength) return;
    for (const [frequency, ratio, length] of [[523, 1, 0.45], [1047, .22, .19], [1567, .06, .10]]) {
      const tone = this.context.createOscillator();
      const gain = this.context.createGain();
      tone.type = "sine";
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, strength * ratio * .10), now + .022);
      gain.gain.exponentialRampToValueAtTime(.0001, now + length);
      tone.connect(gain).connect(this.context.destination);
      tone.start(now);
      tone.stop(now + length + .02);
    }
  }

  resetMusic() {
    this.music.pause();
    if (this.music.readyState) this.music.currentTime = 0;
    this.stopHint();
  }
}
