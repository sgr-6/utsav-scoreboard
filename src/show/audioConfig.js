/**
 * Shared audio-setting rules for both the show server and the rehearsal adapter.
 * Values are clamped so an old or hand-edited client can never wedge the show.
 * The countdown always uses the film's own audio; there is no audio-mode selector.
 */

export const AUDIO_VOLUME_DEFAULTS = {
  musicVolume: 1,
  countdownVideoVolume: 1,
  heartbeatVolume: 1,
  bangVolume: 1,
  applauseVolume: 1,
};

/* heartbeatFocus (owner, 25 Nov 2026, after the auditorium run on a high-quality PA): every
   stage sound except the countdown heartbeat plays at half level, so the heartbeat stands out. */
export const AUDIO_MUTE_KEYS = ["musicMuted", "bangMuted", "applauseMuted", "heartbeatFocus"];
export const HEARTBEAT_FOCUS_LEVEL = 0.5;

/* Speaker profile (24 Nov 2026): "standard" is the original sound for a hall PA with a
   subwoofer; "compact" is tuned for laptop and phone speakers (src/fx/speakerProfile.js). */
export const SPEAKER_PROFILE_IDS = ["standard", "compact"];
export function normalizeSpeakerProfileId(value) {
  return SPEAKER_PROFILE_IDS.includes(value) ? value : "standard";
}

export function normalizeAudioConfigPatch(config, patch = {}) {
  if (patch.speakerProfile !== undefined) config.speakerProfile = normalizeSpeakerProfileId(patch.speakerProfile);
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
