/**
 * Shared countdown-video rules for the show server, the rehearsal adapter and the
 * browser surfaces. scripts/video-scan.mjs writes public/video-manifest.json; the
 * per-category choice lives in config.countdownVideos and syncs over SSE.
 *
 * A category (event type) with no selected video keeps the standard seven-second
 * countdown, except teachers-dance and retro-metro-dance, which default to the
 * folk-dance countdown film. Cue times are on the video's own timeline: playback
 * begins at startOffset and the reveal fires at revealCue (the golden burst by default).
 */

import { COUNTDOWN_DURATION_MS } from "./stateMachine.js";

export const VIDEO_CUE_DEFAULTS = { startOffset: 3, burstTime: 10, countdownEnd: 10 };

// Direct manifest-theme aliases only; saved settings stay on the actual category.
const VIDEO_THEME_ALIASES = new Map([
  ["teachers-dance", "folk-dance"],
  ["retro-metro-dance", "folk-dance"],
]);

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
};

export function videosForCategory(manifest, categoryId) {
  const theme = VIDEO_THEME_ALIASES.get(categoryId) || categoryId;
  return ((manifest && manifest.videos) || []).filter((video) => video.theme === theme);
}

export function findCountdownVideo(manifest, categoryId, videoId) {
  return videosForCategory(manifest, categoryId).find((video) => video.id === videoId) || null;
}

export function videoCues(video) {
  return {
    startOffset: clamp(video && video.startOffset, 0, 600, VIDEO_CUE_DEFAULTS.startOffset),
    burstTime: clamp(video && video.burstTime, 0, 600, VIDEO_CUE_DEFAULTS.burstTime),
    countdownEnd: clamp(video && video.countdownEnd, 0, 600, VIDEO_CUE_DEFAULTS.countdownEnd),
  };
}

/** Effective playback plan for a category, or null when it uses the standard countdown. */
export function resolveCountdownVideo(manifest, config, categoryId) {
  const setting = (config && config.countdownVideos && config.countdownVideos[categoryId]) || {};
  // Only an absent choice gets the default; explicit no-film or missing IDs stay meaningful.
  const videoId = setting.video === undefined && VIDEO_THEME_ALIASES.has(categoryId) ? "countdown" : setting.video;
  if (!videoId) return null;
  const video = findCountdownVideo(manifest, categoryId, videoId);
  if (!video) return null;
  const cues = videoCues(video);
  const duration = Number(video.durationSec) > 0 ? Number(video.durationSec) : 0;
  const startOffset = clamp(setting.startOffset, 0, duration ? Math.max(0, duration - 0.5) : 600, cues.startOffset);
  const revealCue = clamp(
    setting.revealCue,
    startOffset + 0.5,
    duration ? Math.max(startOffset + 0.5, duration) : 600,
    Math.max(cues.burstTime, startOffset + 0.5)
  );
  const volume = clamp(setting.volume, 0, 1, 1);
  return {
    video,
    startOffset,
    revealCue,
    volume,
    durationMs: Math.max(500, Math.round((revealCue - startOffset) * 1000)),
  };
}

export function countdownDurationMs(manifest, config, categoryId) {
  const resolved = resolveCountdownVideo(manifest, config, categoryId);
  return resolved ? resolved.durationMs : COUNTDOWN_DURATION_MS;
}

/** Per-category merge so two operator devices cannot erase each other's edits. */
export function mergeCountdownVideos(before, patch) {
  const merged = { ...(before || {}) };
  for (const [categoryId, value] of Object.entries(patch || {})) {
    if (value === null) {
      delete merged[categoryId];
      continue;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const next = { ...(merged[categoryId] || {}) };
    if (value.video !== undefined) next.video = typeof value.video === "string" && value.video ? value.video : null;
    for (const key of ["startOffset", "revealCue", "volume"]) {
      if (value[key] !== undefined) next[key] = Number(value[key]);
    }
    merged[categoryId] = next;
  }
  return merged;
}

export function normalizeCountdownVideos(mapping, manifest) {
  const out = {};
  for (const [categoryId, setting] of Object.entries(mapping || {})) {
    if (!setting || typeof setting !== "object" || Array.isArray(setting)) continue;
    const next = { video: typeof setting.video === "string" && setting.video ? setting.video : null };
    // A stale manifest must not erase a saved choice; only a known manifest can veto it.
    if (next.video && manifest && !findCountdownVideo(manifest, categoryId, next.video)) next.video = null;
    if (setting.startOffset !== undefined) next.startOffset = clamp(setting.startOffset, 0, 600, VIDEO_CUE_DEFAULTS.startOffset);
    if (setting.revealCue !== undefined) next.revealCue = clamp(setting.revealCue, 0, 600, VIDEO_CUE_DEFAULTS.burstTime);
    if (setting.volume !== undefined) next.volume = clamp(setting.volume, 0, 1, 1);
    out[categoryId] = next;
  }
  return out;
}

let manifestPromise = null;
export function loadVideoManifest({ force = false } = {}) {
  if (!manifestPromise || force) {
    manifestPromise = fetch(force ? `/video-manifest.json?t=${Date.now()}` : "/video-manifest.json", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
  }
  return manifestPromise;
}