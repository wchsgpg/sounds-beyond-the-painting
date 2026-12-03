import { audioDefaults, dwellSettings, gestureSettings, inputActions, mix, scenes, work } from "./config/work.js?v=web-playback-1";
import { AssetManager, VideoController } from "./modules/Media.js?v=web-playback-1";
import { CloudTransitionController } from "./modules/CloudTransition.js?v=web-playback-1";
import { AudioManager } from "./modules/Audio.js?v=scene-details-1";
import { GestureController } from "./modules/Gesture.js";
import { HotspotManager } from "./modules/Hotspots.js?v=scene-details-1";
import { InputController } from "./modules/Input.js";
import { PaintingMotion } from "./modules/PaintingMotion.js";
import { SubtitleController } from "./modules/Subtitles.js?v=startup-3";
import { FullscreenController, LanguageManager, ProgressManager, UIController } from "./modules/Interface.js?v=scene-details-1";
import { mediaReady, withTimeout } from "./utils/media.js?v=startup-3";

const root = document.querySelector("#experience");
const byId = (id) => root.querySelector(`#${id}`);
const params = new URLSearchParams(location.search);
const debug = params.get("debug") === "1";
const states = Object.freeze({
  LOADING: "LOADING", INTRO: "INTRO", LANDSCAPE: "LANDSCAPE", SWITCHING: "SWITCHING",
  TRANSITION_IN: "TRANSITION_IN", CHARACTER_IDLE: "CHARACTER_IDLE",
  CHARACTER_STORY: "CHARACTER_STORY", TRANSITION_OUT: "TRANSITION_OUT",
});

class AppController {
  constructor() {
    this.currentScene = scenes[work.initialScene];
    this.roles = this.currentScene.roles;
    this.sceneRun = new AbortController();
    this.entered = false;
    this.state = states.LOADING;
    this.currentRole = null;
    this.hovering = null;
    this.loading = false;
    this.storyFinishing = false;
    this.pendingStamp = null;
    this.language = new LanguageManager();
    this.progress = new ProgressManager(this.currentScene.id, this.roles);
    this.ui = new UIController(root, this.language, this.progress, {
      seals: work.seals, palmReturn: gestureSettings.palmReturn, period: this.currentScene.id,
    });
    this.audio = new AudioManager(byId("bgm"));
    this.assets = new AssetManager(byId("landscape"), byId("cloud"), byId("bgm"));
    this.video = new VideoController(byId("idle"), byId("story"), this.audio);
    this.subtitles = new SubtitleController(byId("story"), byId("story-subtitles"));
    this.cloud = new CloudTransitionController(byId("cloud"), work.transition, this.audio);
    this.hotspots = new HotspotManager(byId("landscape-plane"), byId("hotspots"), byId("halo"), byId("story-trigger"),
                                       byId("time-hotspot"), this.currentScene, this.language.text);
    this.fullscreen = new FullscreenController(root, byId("fullscreen"), this.language, (key) => this.ui.notice(key));
    this.input = new InputController(root, byId("pointer"), { ...dwellSettings, staleMs: gestureSettings.staleMs }, {
      activate: (event) => this.activate(event),
      move: (point, target, source) => this.move(point, target, source),
      retarget: (target) => this.retarget(target),
      dwellAllowed: () => ![states.LOADING, states.SWITCHING, states.TRANSITION_IN, states.TRANSITION_OUT].includes(this.state),
      confirm: () => { this.input.pulse(); this.audio.confirm(); },
      clear: () => { this.setHover(null); this.painting.reset(); },
    });
    this.painting = new PaintingMotion(byId("artboard"), byId("landscape-space"), byId("landscape-plane"),
      this.currentScene.aspect, work.tilt, () => this.input.retarget());
    this.gesture = new GestureController(byId("camera-feed"), gestureSettings, {
      move: (point) => this.input.fromGesture(point),
      lost: () => this.input.loseGesture(),
      palm: () => this.dispatch(inputActions.return),
      clear: () => this.input.clear("gesture"),
      status: (state) => this.ui.camera(state),
      error: (key) => this.ui.notice(key),
    }, debug);
    if (debug) this.hotspots.attachEditor(root, (key) => this.ui.notice(key));
    this.ui.setPeriod(this.currentScene.id);
    this.bind();
    this.ui.updateLanguage();
    this.ui.sound(this.audio.settings);
    this.fullscreen.update();
    this.setState(states.LOADING);
    void this.load();
  }

  bind() {
    byId("story").addEventListener("ended", () => {
      if (this.video.active === byId("story") && byId("story").ended) {
        void this.completeStory(this.video.watchedStory());
      }
    });
    byId("story").addEventListener("error", () => {
      if (this.state === states.CHARACTER_STORY && this.video.active === byId("story")) {
        this.ui.notice("sceneError");
        void this.completeStory(false);
      }
    });
    byId("idle").addEventListener("error", () => {
      if (this.state === states.CHARACTER_IDLE) {
        this.video.hide();
        this.ui.notice("sceneError");
      }
    });
    byId("hotspots").addEventListener("focusin", (event) => this.setHover(event.target.dataset.role ?? null));
    byId("hotspots").addEventListener("focusout", () => this.setHover(null));
    for (const [id, key] of [["music-level", "music"], ["effects-level", "effects"]]) {
      byId(id).addEventListener("input", (event) => this.setAudio({ [key]: event.target.valueAsNumber / 100 }));
    }
    byId("mute").addEventListener("change", (event) => this.setAudio({ muted: event.target.checked }));
    root.querySelectorAll("dialog").forEach((dialog) => dialog.addEventListener("close", () => {
      root.append(byId("pointer"));
      this.input.blockDwell();
      this.gesture.interpreter.resetPalm();
      this.activity();
    }));
    window.addEventListener("pagehide", () => this.gesture.stop(), { passive: true });
    window.addEventListener("keydown", () => this.activity());
  }

  async changePeriod() {
    if (byId("time-hotspot").hidden || root.querySelector("dialog[open]")) return;
    const next = scenes[this.currentScene.nextPeriod];
    const id = this.currentRole;
    const role = next?.roles[id];
    const oldState = this.state;
    const outgoing = this.video.active;
    if (!role || !outgoing || next === this.currentScene) return;
    this.feedback();
    this.sceneRun.abort();
    this.sceneRun = new AbortController();
    const { signal } = this.sceneRun;
    this.pendingStamp = null;
    this.keyboardRole = null;
    this.setState(states.SWITCHING);
    this.video.freeze();
    this.audio.setMusic(mix.TRANSITION_IN.music);

    let nextPlayback;
    try {
      const [cover, clip] = await this.prepareRoleAssets(next, role, signal);
      signal.throwIfAborted();
      await this.cloud.play(() => {
        this.video.hide({ unload: true });
        this.progress.setPeriod(next.id, next.roles);
        this.setPlaybackScene(next);
        this.storyClip = clip;
        byId("cover").src = cover;
        this.showPainting(false, cover);
        nextPlayback = this.video.prepare(role, signal)
          .then(() => this.video.startIdle(signal))
          .then(() => true, () => false);
      }, mix.TRANSITION_IN.video, undefined, signal);
    } catch {
      if (!signal.aborted) this.ui.notice("sceneError");
    }

    if (signal.aborted) return;
    if (!nextPlayback) {
      try {
        await withTimeout(outgoing.play(), 6500, "Video resume timed out");
        this.audio.videoVolume(outgoing, mix[oldState].video);
      } catch {
        this.ui.notice("sceneError");
      }
      this.setState(oldState);
      if (oldState === states.CHARACTER_STORY) this.startStoryCaptions();
      return;
    }
    const playing = await nextPlayback;
    if (signal.aborted) return;
    this.setState(states.CHARACTER_IDLE);
    if (playing) this.audio.videoVolume(byId("idle"), mix.CHARACTER_IDLE.video);
    else this.ui.notice("sceneError");
  }

  setPlaybackScene(scene) {
    this.currentScene = scene;
    this.roles = scene.roles;
    this.hotspots.setPeriod(scene);
    this.ui.setPeriod(scene.id);
  }

  warmRoles() {
    this.warmRun = new AbortController();
    const { signal } = this.warmRun;
    const { roles } = this.currentScene;
    this.warmTimer = setTimeout(() => { void this.assets.warmScenes(roles, signal); }, 800);
  }

  async load() {
    if (this.loading) return;
    this.loading = true;
    byId("retry").hidden = true;
    const label = byId("loading-label");
    label.dataset.i18n = "loading";
    label.textContent = this.language.text("loading");
    const progress = byId("load-progress");
    progress.value = 0;
    try {
      await this.assets.loadIntro(this.currentScene.painting);
      this.showPainting(true);
      progress.value = progress.max;
      this.setState(states.INTRO);
    } catch (error) {
      console.warn("Opening painting could not load", error);
      label.dataset.i18n = "paintingError";
      label.textContent = this.language.text("paintingError");
      byId("retry").hidden = false;
    } finally {
      this.loading = false;
    }
  }

  setState(state) {
    this.state = state;
    clearTimeout(this.warmTimer);
    this.warmRun?.abort();
    if (state === states.LANDSCAPE) this.warmRoles();
    if (state !== states.CHARACTER_STORY) this.subtitles.clear();
    if (state !== states.LANDSCAPE) this.setHover(null);
    this.hotspots.enableLandscape(state === states.LANDSCAPE);
    this.hotspots.setStory(this.currentRole, state === states.CHARACTER_IDLE);
    this.refreshTimeHotspot();
    this.ui.state(state, this.currentRole);
    this.input.blockDwell();
    this.gesture.interpreter.resetPalm();
    byId("restart").disabled = ![states.INTRO, states.LANDSCAPE, states.CHARACTER_IDLE].includes(state);
    this.ui.sceneMessage(null);
    clearTimeout(this.hintTimer);
    if (state !== states.INTRO && state !== states.LANDSCAPE) this.painting.reset();
    const music = state === states.CHARACTER_STORY && this.currentScene.dynamicStoryMix
      ? mix.CHARACTER_IDLE.music : mix[state]?.music;
    if (music !== undefined) this.audio.setMusic(music);
    this.activity();
  }

  refreshTimeHotspot() {
    let clip;
    if (this.state === states.CHARACTER_IDLE && this.video.active === byId("idle")) clip = "idle";
    if (this.state === states.CHARACTER_STORY && !this.storyFinishing && this.video.active === byId("story")) clip = "story";
    this.hotspots.setTime(this.currentRole, clip);
  }

  prepareRoleAssets(scene, role, signal) {
    const captions = this.subtitles.load(scene.subtitleManifest, role.story).catch(() => {
      if (!signal.aborted) this.ui.notice("captionError");
      return null;
    });
    const cover = this.assets.image(role.cover, 5000).then((image) => image.src).catch(() => {
      if (!signal.aborted) this.ui.notice("coverError");
      return this.currentScene.painting;
    });
    return Promise.all([cover, captions]);
  }

  activate(event) {
    const button = event.target.closest("button");
    if (event.isTrusted) {
      this.audio.unlock();
      if (this.entered) void this.audio.ensureMusic();
    }
    if (!button || button.disabled || !root.contains(button)) return;
    this.activity();
    if (button.dataset.language) {
      this.language.set(button.dataset.language);
      this.ui.updateLanguage();
      this.hotspots.render();
      this.fullscreen.update();
      return;
    }
    if (button.dataset.dialog) {
      this.setHover(null);
      this.painting.reset();
      this.ui.openDialog(button.dataset.dialog);
      byId(button.dataset.dialog).append(byId("pointer"));
      this.input.refresh();
      this.input.blockDwell();
      this.gesture.interpreter.resetPalm();
      return;
    }
    if (button.hasAttribute("data-close")) {
      button.closest("dialog").close();
      return;
    }
    if (button.dataset.role) {
      this.keyboardRole = event.isTrusted && event.detail === 0 ? button.dataset.role : null;
      void this.enterRole(button.dataset.role);
      return;
    }
    switch (button.id) {
      case "retry": void this.load(); break;
      case "enter": this.enter(); break;
      case "time-hotspot": this.dispatch(inputActions.changePeriod); break;
      case "return": void this.leaveRole(); break;
      case "story-trigger": void this.tellStory(); break;
      case "camera":
        if (this.gesture.state === "on") this.gesture.stop();
        else if (event.isTrusted) void this.gesture.start();
        break;
      case "fullscreen": void this.fullscreen.toggle(); break;
      case "audio-reset": this.setAudio(audioDefaults); break;
      case "restart": this.restart(); break;
    }
  }

  dispatch(action) {
    if (action === inputActions.changePeriod) void this.changePeriod();
    if (action === inputActions.return && this.state === states.CHARACTER_IDLE && !root.querySelector("dialog[open]")) void this.leaveRole();
  }

  enter() {
    if (this.state !== states.INTRO) return;
    this.feedback();
    this.entered = true;
    if (this.currentScene.id !== work.initialScene) this.setPlaybackScene(scenes[work.initialScene]);
    this.assets.loadShared(work.transition.src, work.music);
    this.setState(states.LANDSCAPE);
    void mediaReady(byId("cloud"), 2, 6500).catch(() => {
      if (this.entered) this.ui.notice("cloudError");
    });
    void withTimeout(this.audio.startMusic(), 6500, "Background music timed out")
      .then((played) => {
        if (!played && this.entered) this.ui.notice(byId("bgm").error ? "musicError" : "needsClick");
      })
      .catch(() => { if (this.entered) this.ui.notice("musicError"); });
  }

  async enterRole(id) {
    if (this.state !== states.LANDSCAPE || !Object.hasOwn(this.roles, id)) return;
    const { signal } = this.sceneRun;
    this.feedback();
    this.progress.setPeriod(this.currentScene.id, this.roles);
    this.setState(states.TRANSITION_IN);
    const role = this.roles[id];
    this.storyClip = null;
    try {
      const [[cover, clip]] = await Promise.all([
        this.prepareRoleAssets(this.currentScene, role, signal), this.video.prepare(role, signal),
      ]);
      signal.throwIfAborted();
      byId("cover").src = cover;
      this.storyClip = clip;
    } catch {
      if (signal.aborted) return;
      this.video.hide();
      this.setState(states.LANDSCAPE);
      this.ui.notice("sceneError");
      return;
    }

    let idleStarted;
    const showCharacter = () => {
      this.currentRole = id;
      this.showPainting(false, byId("cover").src);
      this.ui.state(this.state, id);
      idleStarted = this.video.startIdle(signal).then(() => true, () => false);
    };

    try {
      await this.cloud.play(showCharacter, mix.TRANSITION_IN.video, undefined, signal);
    } catch {
      if (signal.aborted) return;
      if (!this.currentRole) showCharacter();
      this.ui.notice("sceneError");
    }

    const playing = await idleStarted;
    if (signal.aborted) return;
    this.setState(states.CHARACTER_IDLE);
    this.audio.videoVolume(byId("idle"), mix.CHARACTER_IDLE.video);
    if (this.keyboardRole) byId("story-trigger").focus({ preventScroll: true });
    if (playing) {
      this.ui.sceneMessage("roleHint");
      this.hintTimer = setTimeout(() => this.ui.sceneMessage(null), work.storyIntroMs);
    } else {
      this.ui.notice("sceneError");
    }
  }

  async leaveRole() {
    if (this.state !== states.CHARACTER_IDLE) return;
    const { signal } = this.sceneRun;
    const previous = this.currentRole;
    this.feedback();
    this.setState(states.TRANSITION_OUT);
    this.video.silence();
    const showLandscape = () => {
      // Keep the last period's visible seals in the gallery. Playback starts fresh on re-entry.
      if (this.currentScene.id !== work.initialScene) this.setPlaybackScene(scenes[work.initialScene]);
      this.showPainting(true);
      this.video.hide({ unload: true });
      this.currentRole = null;
      this.ui.state(this.state, null);
    };
    try {
      await this.cloud.play(showLandscape, mix.TRANSITION_OUT.video, () => this.video.freeze(), signal);
    } catch {
      if (signal.aborted) return;
      if (this.currentRole) showLandscape();
      this.ui.notice("sceneError");
    }
    this.setState(states.LANDSCAPE);
    this.ui.renderStamps(this.pendingStamp);
    this.pendingStamp = null;
    if (this.keyboardRole === previous) this.hotspots.buttons.get(previous)?.focus({ preventScroll: true });
  }

  async tellStory() {
    if (this.state !== states.CHARACTER_IDLE) return;
    const { signal } = this.sceneRun;
    this.feedback();
    this.setState(states.CHARACTER_STORY);
    try {
      await this.video.playStory(signal);
      if (signal.aborted) return;
      this.audio.videoVolume(byId("story"), mix.CHARACTER_STORY.video);
      this.refreshTimeHotspot();
      this.startStoryCaptions();
    } catch {
      if (signal.aborted) return;
      this.ui.notice("sceneError");
      await this.completeStory(false);
    }
  }

  startStoryCaptions() {
    this.subtitles.start(this.storyClip, (speaking) => {
      const speech = mix.storyVoice;
      this.audio.setMusic(speaking ? speech.music : mix.CHARACTER_IDLE.music, speaking ? speech.fadeIn : speech.fadeOut);
    });
  }

  async completeStory(watched) {
    if (this.state !== states.CHARACTER_STORY || this.storyFinishing) return;
    const { signal } = this.sceneRun;
    this.storyFinishing = true;
    this.refreshTimeHotspot();
    this.subtitles.clear();
    if (this.currentScene.dynamicStoryMix) this.audio.setMusic(mix.CHARACTER_IDLE.music, mix.storyVoice.fadeOut);
    if (watched && this.progress.finish(this.currentRole)) {
      this.pendingStamp = this.currentRole;
      this.ui.renderStamps();
    }
    try {
      await this.video.restoreIdle(signal);
    } catch {
      if (!signal.aborted) {
        this.video.hide();
        this.ui.notice("sceneError");
      }
    } finally {
      if (!signal.aborted) {
        this.storyFinishing = false;
        this.setState(states.CHARACTER_IDLE);
        this.audio.videoVolume(byId("idle"), mix.CHARACTER_IDLE.video);
      }
    }
  }

  restart() {
    if (byId("restart").disabled) return;
    byId("aboutDialog").close();
    this.progress.reset();
    this.pendingStamp = null;
    this.currentRole = null;
    this.entered = false;
    this.video.hide({ unload: true });
    this.audio.resetMusic();
    this.showPainting(true);
    for (const stamp of this.ui.stamps.values()) delete stamp.dataset.stamp;
    this.setState(states.INTRO);
    this.ui.renderStamps();
    byId("enter").focus({ preventScroll: true });
  }

  setAudio(changes) {
    this.audio.change(changes);
    this.ui.sound(this.audio.settings);
  }

  activity() {
    root.dataset.controls = "shown";
    clearTimeout(this.controlsTimer);
    if (this.state === states.INTRO || this.state === states.LOADING || root.querySelector("dialog[open]")) return;
    this.controlsTimer = setTimeout(() => {
      if (!root.querySelector("dialog[open]")) root.dataset.controls = "quiet";
    }, 5000);
  }

  move(point, target, source) {
    if (source === "mouse" || !this.lastActivityPoint || Math.hypot(point.x - this.lastActivityPoint.x, point.y - this.lastActivityPoint.y) > 6) {
      this.activity();
      this.lastActivityPoint = point;
    }
    if ((this.state === states.INTRO || this.state === states.LANDSCAPE) &&
        target?.closest("#artboard") && !root.querySelector("dialog[open]")) this.painting.move(point);
    else this.painting.reset();
  }

  retarget(target) {
    const hot = this.state === states.LANDSCAPE ? this.hotspots.roleFor(target) : null;
    this.setHover(hot);
    byId("pointer").dataset.hot = String(Boolean(hot || target?.closest("#time-hotspot, #story-trigger")));
  }

  showPainting(show, roleCover) {
    byId("landscape-space").hidden = !show;
    byId("character-frame").hidden = show;
    byId("art-bleed").src = show ? this.currentScene.painting : roleCover;
  }

  feedback() {
    if (this.input.dwellActivation) return;
    this.input.pulse();
    this.audio.confirm();
  }

  setHover(id) {
    if (this.state !== states.LANDSCAPE || root.querySelector("dialog[open]")) id = null;
    if (this.hovering === id) return;
    this.hovering = id;
    this.hotspots.showHalo(id);
    if (id) {
      const role = this.roles[id];
      this.audio.setMusic(mix.hint.music);
      void this.audio.setHint(role.hint);
    } else {
      this.audio.stopHint();
      if (this.state === states.LANDSCAPE) this.audio.setMusic(mix.LANDSCAPE.music);
    }
  }
}

try {
  new AppController();
  document.dispatchEvent(new Event("artwork:started"));
} catch (error) {
  console.error("Artwork initialization failed", error);
  document.dispatchEvent(new Event("artwork:startup-error"));
}
