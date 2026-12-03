import { mediaReady, setSource, waitForSeek } from "../utils/media.js?v=web-playback-1";

export class CloudTransitionController {
  constructor(video, config, audio) {
    this.video = video;
    this.config = config;
    this.audio = audio;
    this.running = false;
    video.style.mixBlendMode = config.mixBlendMode;
  }

  async play(switchScene, volume, onPlaying, signal) {
    if (this.running) throw new Error("Transition already running");
    const video = this.video;
    this.running = true;

    try {
      setSource(video, this.config.src);
      await mediaReady(video, 2, 12000, signal);
      await waitForSeek(video, 0, signal);
      signal?.throwIfAborted();

      let switched = false;
      const cut = (time) => {
        if (switched || time + 0.0005 < this.config.switchAt) return;
        switched = true;
        video.dataset.cutAt = time.toFixed(3);
        switchScene();
      };

      const controller = new AbortController();
      const options = { signal: controller.signal };
      let frame = null;
      let timer;
      const nativeFrames = typeof video.requestVideoFrameCallback === "function";
      const finish = new Promise((resolve, reject) => {
        const tick = (time) => {
          if (controller.signal.aborted) return;
          try {
            cut(time);
            schedule();
          } catch (error) {
            reject(error);
          }
        };
        const schedule = () => {
          frame = nativeFrames
            ? video.requestVideoFrameCallback((_, metadata) => tick(metadata.mediaTime))
            : requestAnimationFrame(() => tick(video.currentTime));
        };
        video.addEventListener("playing", () => {
          video.dataset.visible = "true";
          onPlaying?.();
          schedule();
        }, { ...options, once: true });
        video.addEventListener("ended", () => {
          if (switched) resolve();
          else reject(new Error("Transition ended before its configured cut"));
        }, options);
        video.addEventListener("error", () => reject(video.error ?? new Error("Cloud playback failed")), options);
        signal?.addEventListener("abort", () => reject(signal.reason), options);
        timer = setTimeout(() => reject(new Error("Cloud playback timed out")), 16000);
      });

      try {
        this.audio.videoVolume(video, volume, 0.06);
        await Promise.all([video.play(), finish]);
      } finally {
        controller.abort();
        clearTimeout(timer);
        if (frame !== null) {
          if (nativeFrames) video.cancelVideoFrameCallback(frame);
          else cancelAnimationFrame(frame);
        }
      }
    } finally {
      video.dataset.visible = "false";
      video.pause();
      this.audio.videoVolume(video, 0, signal?.aborted ? 0 : 0.08);
      this.running = false;
    }
  }
}
