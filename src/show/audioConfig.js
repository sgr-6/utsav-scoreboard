/**
 * Shared audio-setting rules for both the show server and the rehearsal adapter.
 * Values are clamped, the countdown mode is an enum, and unknown modes fall back
 * to "original" so an old or hand-edited client can never wedge the countdown.
 */

export const COUNTDOWN_MODES = ["original", "heartbeat", "video"];

export const COUNTDOWN_MODE_LABELS = {
  original: "Original music",
  heartbeat: "Heartbeat only",
  video: "Video sound + heartbeat",
};

export const AUDIO_VOLUME_DEFAULTS = {
  musicVolume: 1,
  countdownVideoVolume: 1,
  heartbeatVolume: 0.8,
  bangVolume: 0.8,
  applauseVolume: 0.8,
};

export const AUDIO_MUTE_KEYS = ["musicMuted", "bangMuted", "applauseMuted"];

const MODE_SET = new Set(COUNTDOWN_MODES);

export function normalizeAudioConfigPatch(config, patch = {}) {
  for (const [key, fallback] of Object.entries(AUDIO_VOLUME_DEFAULTS)) {
    if (patch[key] === undefined) continue;
    const value = Number(patch[key]);
    config[key] = Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : fallback;
  }
  for (const key of AUDIO_MUTE_KEYS) {
    if (patch[key] !== undefined) config[key] = Boolean(patch[key]);
  }
  if (patch.countdownMode !== undefined) {
    config.countdownMode = MODE_SET.has(String(patch.countdownMode)) ? String(patch.countdownMode) : "original";
  }
  return config;
}
