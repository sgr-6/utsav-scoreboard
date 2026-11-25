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

/* Applause (owner, 25 Nov 2026): "new" is the supplied `applause new.mpeg` (applause.mp3),
   "old" the recording it replaced (applause_old.mp3). Speed is the playback rate; slower
   also lowers the pitch slightly, like a tape slowed down. */
export const APPLAUSE_TRACKS = [
  { id: "new", label: "New · applause new.mpeg", cue: "applause" },
  { id: "old", label: "Old · applause.mpeg", cue: "applause_old" },
];
export const APPLAUSE_SPEEDS = [0.8, 0.9, 1];
export function normalizeApplauseTrack(value) {
  return APPLAUSE_TRACKS.some((track) => track.id === value) ? value : "new";
}
export function normalizeApplauseSpeed(value) {
  const n = Number(value);
  return APPLAUSE_SPEEDS.find((speed) => Math.abs(speed - n) < 0.001) ?? 1;
}
export function applauseCueName(track) {
  return APPLAUSE_TRACKS.find((item) => item.id === normalizeApplauseTrack(track)).cue;
}

export function normalizeAudioConfigPatch(config, patch = {}) {
  if (patch.speakerProfile !== undefined) config.speakerProfile = normalizeSpeakerProfileId(patch.speakerProfile);
  if (patch.applauseTrack !== undefined) config.applauseTrack = normalizeApplauseTrack(patch.applauseTrack);
  if (patch.applauseSpeed !== undefined) config.applauseSpeed = normalizeApplauseSpeed(patch.applauseSpeed);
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
