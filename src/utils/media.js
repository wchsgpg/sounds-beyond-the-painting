export function mediaReady(video, level = 2, timeout = 12000, signal) {
  signal?.throwIfAborted();
  if (video.error) return Promise.reject(video.error);
  if (video.readyState >= level) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const timer = setTimeout(() => finish(new Error("Media timed out")), timeout);
    function finish(error) {
      clearTimeout(timer);
      controller.abort();
      if (error) reject(error);
      else resolve();
    }
    function check() {
      if (video.readyState >= level) finish();
    }
    for (const event of ["loadedmetadata", "loadeddata", "canplay", "progress", "seeked"]) {
      video.addEventListener(event, check, options);
    }
    video.addEventListener("error", () => finish(video.error ?? new Error("Media failed")), options);
    signal?.addEventListener("abort", () => finish(signal.reason), options);
    check();
  });
}

export function waitForSeek(video, seconds = 0, signal) {
  signal?.throwIfAborted();
  if (Math.abs(video.currentTime - seconds) < 0.001 && !video.seeking) return Promise.resolve();
  const promise = new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => finish(new Error("Seek timed out")), 4000);
    function finish(error) {
      clearTimeout(timer);
      controller.abort();
      if (error) reject(error);
      else resolve();
    }
    video.addEventListener("seeked", () => finish(), { signal: controller.signal, once: true });
    video.addEventListener("error", () => finish(video.error), { signal: controller.signal, once: true });
    signal?.addEventListener("abort", () => finish(signal.reason), { signal: controller.signal });
  });
  video.currentTime = seconds;
  return promise;
}

export function setSource(element, path) {
  const url = new URL(path, document.baseURI);
  // Use a fresh cache key for the web encodes while keeping the subtitle paths stable.
  if (url.pathname.endsWith(".mp4")) url.searchParams.set("v", "web-playback-1");
  if (element.src !== url.href || element.error) {
    element.src = url.href;
    element.load();
  }
}

export const clamp = (n, min = 0, max = 1) => Math.max(min, Math.min(max, n));

export function withTimeout(promise, timeout, message) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeout);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

export async function fetchAsset(path, read, timeout = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(path, { signal: controller.signal });
    if (!response.ok) throw new Error(`Resource unavailable (${response.status}): ${path}`);
    return await read(response);
  } finally {
    clearTimeout(timer);
  }
}

