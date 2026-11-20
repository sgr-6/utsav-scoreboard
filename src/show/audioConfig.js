/**
 * Shared audio-setting rules for both the show server and the rehearsal adapter.
 * Values are clamped so an old or hand-edited client can never wedge the show.
 * The countdown always uses the film's own audio; there is no audio-mode selector.
 */

export const AUDIO_VOLUME_DEFAULTS = {
  musicVolume: 1,
  countdownVideoVolume: 1,
  heartbeatVolume: 0.8,
  bangVolume: 0.8,
  applauseVolume: 0.8,
};

export const AUDIO_MUTE_KEYS = ["musicMuted", "bangMuted", "applauseMuted"];

export function normalizeAudioConfigPatch(config, patch = {}) {
  for (const [key, fallback] of Object.entries(AUDIO_VOLUME_DEFAULTS)) {
    if (patch[key] === undefined) continue;
    const value = Number(patch[key]);
    config[key] = Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : fallback;
  }
  for (const key of AUDIO_MUTE_KEYS) {
    if (patch[key] !== undefined) config[key] = Boolean(patch[key]);
  }
  return config;
}
