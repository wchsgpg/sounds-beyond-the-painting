const galleryHotspots = {
  fisherman: { shape: "ellipse", box: [0.073, 0.648, 0.193, 0.155], anchor: [0.169, 0.729] },
  bird: { shape: "ellipse", box: [0.107, 0.112, 0.115, 0.132], anchor: [0.160, 0.168] },
  hermit: { shape: "ellipse", box: [0.735, 0.156, 0.108, 0.106], anchor: [0.760, 0.232] },
  monk: { shape: "ellipse", box: [0.811, 0.436, 0.161, 0.225], anchor: [0.844, 0.598] },
};

// Centers are normalized to the visible 16:9 video, measured separately on A and B frames.
const celestialCenters = {
  morning: {
    fisherman: { idle: [0.391, 0.238], story: [0.392, 0.239] },
    bird: { idle: [0.885, 0.339], story: [0.885, 0.339] },
    hermit: { idle: [0.175, 0.104], story: [0.175, 0.102] },
    monk: { idle: [0.232, 0.281], story: [0.232, 0.280] },
  },
  afternoon: {
    fisherman: { idle: [0.610, 0.099], story: [0.610, 0.100] },
    bird: { idle: [0.890, 0.211], story: [0.890, 0.211] },
    hermit: { idle: [0.264, 0.085], story: [0.264, 0.084] },
    monk: { idle: [0.415, 0.209], story: [0.415, 0.209] },
  },
  night: {
    fisherman: { idle: [0.645, 0.103], story: [0.645, 0.103] },
    bird: { idle: [0.914, 0.234], story: [0.914, 0.234] },
    hermit: { idle: [0.247, 0.086], story: [0.247, 0.084] },
    monk: { idle: [0.264, 0.257], story: [0.263, 0.256] },
  },
};

function videoHotspots(centers, kind) {
  const aspect = 16 / 9;
  return Object.fromEntries(Object.entries(centers).map(([clip, [x, y]]) => {
    // Keep the circular marker fully visible even for the discs near the top.
    const height = Math.min(0.116 * aspect, 2 * Math.min(y, 1 - y) - 0.018);
    const width = height / aspect;
    return [clip, { kind, box: [x - width / 2, y - height / 2, width, height] }];
  }));
}

// All periods use the shared gallery painting. Time-of-day artwork is in the role videos.
function period(id, characters, options = {}) {
  const { hotspots = galleryHotspots, celestial = "sun", ...settings } = options;
  const roles = Object.fromEntries(Object.entries(characters).map(([name, { storyBox, preview, gain = 1 }]) => {
    const folder = `./assets/${id}/${name}`;
    const idle = `${folder}/idle.mp4`;
    return [name, {
      cover: `${folder}/cover.png`,
      idle,
      story: `${folder}/story.mp4`,
      hint: preview
        ? { src: idle, start: preview[0], end: preview[1], gain }
        : { src: `${folder}/hint.mp3`, gain },
      hotspot: hotspots[name],
      timeHotspots: videoHotspots(celestialCenters[id]?.[name] ?? {}, celestial),
      storyBox,
      preloadStory: Boolean(settings.preloadStory),
    }];
  }));
  return { id, painting: "./assets/morning/main/landscape.png", aspect: 1672 / 941, roles, ...settings };
}

const subtitleManifest = "./src/config/story-captions.json";
const expandedPeriod = { subtitleManifest, preloadStory: true, dynamicStoryMix: true };

export const scenes = {
  morning: period("morning", {
    fisherman: { storyBox: [0.12, 0.37, 0.34, 0.44] },
    bird: { storyBox: [0.24, 0.24, 0.39, 0.58] },
    hermit: { storyBox: [0.55, 0.39, 0.27, 0.43], gain: 1.6 },
    monk: { storyBox: [0.31, 0.38, 0.43, 0.50], gain: 2.7 },
  }, {
    nextPeriod: "afternoon",
  }),
  noon: null,
  afternoon: period("afternoon", {
    fisherman: { storyBox: [0.16, 0.41, 0.32, 0.44], preview: [1.6, 3.2] },
    bird: { storyBox: [0.24, 0.24, 0.40, 0.58], preview: [0.55, 2.15], gain: 0.9 },
    hermit: { storyBox: [0.60, 0.36, 0.29, 0.47], preview: [1.8, 3.5], gain: 2.6 },
    monk: { storyBox: [0.31, 0.39, 0.33, 0.48], preview: [2.8, 4.5], gain: 2.5 },
  }, {
    ...expandedPeriod,
    nextPeriod: "night",
  }),
  night: period("night", {
    fisherman: { storyBox: [0.16, 0.42, 0.32, 0.43], preview: [7.6, 9.2], gain: 1.35 },
    bird: { storyBox: [0.24, 0.24, 0.40, 0.58], preview: [5.9, 7.55], gain: 0.8 },
    hermit: { storyBox: [0.59, 0.38, 0.29, 0.46], preview: [1.45, 3.15], gain: 2.3 },
    monk: { storyBox: [0.32, 0.40, 0.31, 0.46], preview: [0, 1.6], gain: 0.75 },
  }, {
    ...expandedPeriod,
    nextPeriod: "morning",
    celestial: "moon",
  }),
};

export const work = {
  initialScene: "morning",
  seals: true,
  storyIntroMs: 3000,
  transition: {
    src: "./assets/common/videos/cloud_transition.mp4",
    mixBlendMode: "screen",
    switchAt: 2.4,
  },
  music: "./assets/common/videos/bgm.mp3",
  tilt: {
    perspective: 1250,
    rotateY: 6,
    rotateX: 5,
    baseScale: 1.05,
    maxScale: 1.12,
    translateX: 9,
    translateY: 7,
    deadZone: 0.08,
    smoothingMs: 270,
    // The centered crop is limited to keep these fractions of the artwork in view.
    minVisibleWidth: 0.93,
    minVisibleHeight: 0.83,
  },
};

export const audioDefaults = { music: 1, effects: 0.82, muted: false };
export const mix = {
  LANDSCAPE: { music: 0.25 },
  hint: { music: 0.15, hint: 0.75 },
  TRANSITION_IN: { music: 0.20, video: 0.85 },
  CHARACTER_IDLE: { music: 0.20, video: 0.75 },
  CHARACTER_STORY: { music: 0.10, video: 0.85 },
  storyVoice: { music: 0.08, fadeIn: 0.16, fadeOut: 0.38 },
  TRANSITION_OUT: { music: 0.20, video: 0.85 },
  confirm: 0.40,
  fade: 0.36,
};
export const gestureSettings = {
  library: "./vendor/handpose/ml5.min.js",
  detector: "./vendor/handpose/detector/model.json",
  landmark: "./vendor/handpose/landmark/model.json",
  fps: 16,
  confidence: 0.64,
  edgeMargin: 0.075,
  smoothingMs: 95,
  staleMs: 340,
  palmReturn: false,
  palmHoldMs: 1000,
};

export const DWELL_CONFIRM_DURATION = 3000;
export const dwellSettings = {
  durationMs: DWELL_CONFIRM_DURATION,
  sceneReleasePx: 18,
  mousePriorityMs: 425,
};

// changePeriod follows the current scene's nextPeriod link.
export const inputActions = Object.freeze({ return: "return", changePeriod: "changePeriod" });
