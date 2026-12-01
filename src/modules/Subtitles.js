import { fetchAsset } from "../utils/media.js?v=startup-3";

const pathFor = (path) => new URL(path, document.baseURI).href;

export class SubtitleController {
  constructor(video, layer) {
    this.video = video;
    this.layer = layer;
    this.ko = layer.querySelector("[lang=ko]");
    this.en = layer.querySelector("[lang=en]");
    this.manifests = new Map();
    this.frame = null;
    this.clip = null;
    this.cue = null;
    this.ducked = false;
    for (const event of ["playing", "pause", "seeking", "seeked", "timeupdate"]) {
      video.addEventListener(event, () => this.update());
    }
  }

  async load(manifest, story) {
    if (!manifest) return null;
    if (!this.manifests.has(manifest)) {
      const request = fetchAsset(manifest, (response) => response.json()).then(({ videos }) => {
        return new Map(videos.map((clip) => [pathFor(clip.video), clip]));
      }).catch((error) => {
        this.manifests.delete(manifest);
        throw error;
      });
      this.manifests.set(manifest, request);
    }
    return (await this.manifests.get(manifest)).get(pathFor(story)) ?? null;
  }

  start(clip, mixSpeech) {
    this.clear();
    this.clip = clip;
    this.mixSpeech = mixSpeech;
    this.update();
  }

  update() {
    if (!this.clip) return;
    if (!this.video.seeking) {
      const time = this.video.currentTime * 1000;
      const cue = this.clip.cues.find(({ start_ms, end_ms }) => start_ms <= time && time < end_ms);
      if (cue !== this.cue) {
        this.cue = cue;
        this.layer.hidden = !cue;
        this.ko.textContent = cue?.ko ?? "";
        this.en.textContent = cue?.en ?? "";
      }
      // Begin the gentle gain ramp just before the voice starts.
      const speaking = !this.video.paused && this.clip.voice_windows_ms.some(([start, end]) => start - 100 <= time && time < end);
      if (speaking !== this.ducked) {
        this.ducked = speaking;
        this.layer.dataset.speaking = String(speaking);
        this.mixSpeech(speaking);
      }
    } else {
      this.layer.hidden = true;
      this.cue = null;
    }
    if (this.frame === null && !this.video.paused) {
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        this.update();
      });
    }
  }

  clear() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.clip = null;
    this.cue = null;
    this.ducked = false;
    this.layer.hidden = true;
    this.layer.dataset.speaking = "false";
    this.ko.textContent = "";
    this.en.textContent = "";
  }
}

