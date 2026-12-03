import { fetchAsset, mediaReady, setSource, waitForSeek, withTimeout } from "../utils/media.js?v=web-playback-1";

export class AssetManager {
  constructor(scene, cloud, music) {
    this.scene = scene;
    this.cloud = cloud;
    this.music = music;
    this.images = new Map();
  }

  async image(path, timeout = 8000) {
    if (!this.images.has(path)) {
      const image = new Image();
      image.decoding = "async";
      const controller = new AbortController();
      const options = { once: true, signal: controller.signal };
      const ready = new Promise((resolve, reject) => {
        image.addEventListener("load", () => {
          Promise.resolve().then(() => image.decode?.()).then(() => resolve(image), reject);
        }, options);
        image.addEventListener("error", () => reject(new Error(`Image unavailable: ${path}`)), options);
        image.src = path;
      });
      const load = withTimeout(ready, timeout, `Image timed out: ${path}`).catch((error) => {
        this.images.delete(path);
        image.removeAttribute("src");
        throw error;
      }).finally(() => controller.abort());
      this.images.set(path, load);
    }
    return this.images.get(path);
  }

  async loadIntro(painting) {
    const image = await this.image(painting);
    this.scene.src = image.src;
  }

  loadShared(transition, bgm) {
    this.cloud.preload = "auto";
    this.music.preload = "metadata";
    setSource(this.cloud, transition);
    setSource(this.music, bgm);
  }

  async warmScenes(roles, signal) {
    // Queue a single background image request at a time.
    for (const role of Object.values(roles)) {
      if (signal.aborted) return;
      const jobs = [this.image(role.cover, 5000)];
      if (role.hint.end === undefined) {
        jobs.push(fetchAsset(role.hint.src, (response) => response.arrayBuffer(), 4000));
      }
      await Promise.allSettled(jobs);
    }
  }
}

export class VideoController {
  constructor(idle, story, audio) {
    this.idle = idle;
    this.story = story;
    this.audio = audio;
    this.active = null;
    this.storyWarmup = null;
    for (const video of [idle, story]) video.dataset.sceneLayer = "off";
  }

  async prepare(role, signal) {
    this.stopStoryWarmup();
    this.idle.preload = "auto";
    this.story.preload = "none";
    this.idle.loop = true;
    setSource(this.idle, role.idle);
    setSource(this.story, role.story);
    await mediaReady(this.idle, 2, 12000, signal);
    await waitForSeek(this.idle, 0, signal);
  }

  async show(video, signal) {
    await mediaReady(video, 2, 12000, signal);
    signal?.throwIfAborted();
    try {
      await withTimeout(video.play(), 8000, "Video playback timed out");
    } catch (error) {
      video.pause();
      throw error;
    }
    signal?.throwIfAborted();
    this.place(video);
  }

  place(video) {
    this.active = video;
    const other = video === this.idle ? this.story : this.idle;
    const crossfade = other.dataset.visible === "true";
    video.style.transitionDuration = crossfade ? "0s" : "";
    video.style.zIndex = "2";
    other.style.zIndex = "3";
    other.style.transitionDuration = "";
    // Layer the incoming first frame below the outgoing frame as it fades.
    video.dataset.sceneLayer = "on";
    video.dataset.visible = "true";
    this.audio.videoVolume(other, 0, 0);
    other.pause();
    other.dataset.visible = "false";
  }

  async startIdle(signal) {
    this.audio.videoVolume(this.idle, 0, 0);
    await this.show(this.idle, signal);
    if (this.story.preload === "none") this.warmStoryAfterIdle(signal);
  }

  warmStoryAfterIdle(signal) {
    this.stopStoryWarmup();
    const controller = new AbortController();
    this.storyWarmup = controller;
    const options = { signal: controller.signal };
    const warmWhenBuffered = () => {
      const { buffered, duration } = this.idle;
      // Let the whole short A loop load before the background B download competes with it.
      if (buffered.length !== 1 || buffered.start(0) > 0.05 || buffered.end(0) < duration - 0.2) return;
      this.stopStoryWarmup();
      this.story.preload = "auto";
    };
    signal?.addEventListener("abort", () => controller.abort(), { ...options, once: true });
    for (const event of ["progress", "canplaythrough", "timeupdate"]) {
      this.idle.addEventListener(event, warmWhenBuffered, options);
    }
    warmWhenBuffered();
  }

  stopStoryWarmup() {
    this.storyWarmup?.abort();
    this.storyWarmup = null;
  }

  async playStory(signal) {
    this.stopStoryWarmup();
    this.story.preload = "auto";
    await mediaReady(this.story, 2, 12000, signal);
    await waitForSeek(this.story, 0, signal);
    signal?.throwIfAborted();
    this.audio.videoVolume(this.story, 0, 0);
    await this.show(this.story, signal);
  }

  async restoreIdle(signal) {
    await waitForSeek(this.idle, 0, signal);
    signal?.throwIfAborted();
    await this.startIdle(signal);
  }

  watchedStory() {
    if (this.active !== this.story || !this.story.ended) return false;
    const played = this.story.played;
    let covered = 0;
    for (let i = 0; i < played.length; i++) {
      if (played.start(i) > covered + 0.15) return false;
      covered = played.end(i);
    }
    return covered >= this.story.duration - 0.15;
  }

  silence() {
    if (this.active) this.audio.videoVolume(this.active, 0, 0.12);
  }

  freeze() {
    this.silence();
    this.active?.pause();
  }

  hide({ unload = false } = {}) {
    this.stopStoryWarmup();
    for (const video of [this.idle, this.story]) {
      video.dataset.visible = "false";
      video.dataset.sceneLayer = "off";
      video.pause();
      this.audio.videoVolume(video, 0, 0);
      if (unload && video.hasAttribute("src")) {
        video.removeAttribute("src");
        video.load();
      }
    }
    this.active = null;
  }

}
