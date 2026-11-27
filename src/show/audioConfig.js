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

/* Countdown heartbeat sound (owner, 26 Nov 2026: "heartbeat slightly looks synthetic can u give
   some options which are natural"). "film" is the beat used since 24 Nov (the countdown films'
   own lub-dub, a long steady 50-70 Hz tone, identical every second). "film-varied" plays that
   beat slightly differently each second. The "natural" sounds are modelled on real heart sounds
   (scripts/build-heartbeats.mjs): a short noisy split lub (S1) and a tighter, higher dub (S2)
   0.3 s later, each file holding `variants` different beats in 1 s slots, played in turn.
   `humanize` adds a small per-beat pitch (rate) and level (down only, dB) change. */
export const HEARTBEAT_SOUNDS = [
  {
    id: "film", label: "Film (current)", hint: "The countdown films' beat, as used so far. The same beat every second.",
    url: "/assets/audio/heartbeat_beat.wav", variants: 1, slotSec: 0, onsetSec: 0.02, humanize: null,
  },
  {
    id: "film-varied", label: "Film, varied", hint: "The same beat, but each one a little different in pitch and level, like a real pulse.",
    url: "/assets/audio/heartbeat_beat.wav", variants: 1, slotSec: 0, onsetSec: 0.02, humanize: { rate: 0.025, gainDb: 1.5 },
  },
  {
    id: "chest", label: "Natural · chest", hint: "Like a real heart heard through the chest: a short soft lub, a tighter dub. Never the same twice.",
    url: "/assets/audio/heartbeats/heartbeat_chest.wav", variants: 4, slotSec: 1, onsetSec: 0.02, humanize: { rate: 0.01, gainDb: 0.8 },
  },
  {
    id: "deep", label: "Natural · deep", hint: "A fuller, heavier natural beat with a little body resonance. Best on a hall PA with a subwoofer.",
    url: "/assets/audio/heartbeats/heartbeat_deep.wav", variants: 4, slotSec: 1, onsetSec: 0.02, humanize: { rate: 0.01, gainDb: 0.8 },
  },
  {
    id: "clear", label: "Natural · clear", hint: "A tighter natural beat with more knock, so it stays defined on smaller speakers.",
    url: "/assets/audio/heartbeats/heartbeat_clear.wav", variants: 4, slotSec: 1, onsetSec: 0.02, humanize: { rate: 0.01, gainDb: 0.8 },
  },
];
export const DEFAULT_HEARTBEAT_SOUND = "film";
export function normalizeHeartbeatSound(value) {
  return HEARTBEAT_SOUNDS.some((item) => item.id === value) ? value : DEFAULT_HEARTBEAT_SOUND;
}
export function heartbeatSoundFor(value) {
  return HEARTBEAT_SOUNDS.find((item) => item.id === normalizeHeartbeatSound(value));
}

/** How beat number `index` of a countdown is played: which variant, how fast, how loud.
    Deterministic for a seed, so re-planning a countdown never changes a beat. Variants are
    played in turn, so the same one never sounds twice in a row. */
export function heartbeatBeatVariation(soundId, index, seed = 0) {
  const item = heartbeatSoundFor(soundId);
  const random = (salt) => {
    let h = Math.imul((index | 0) + 1, 0x9e3779b1) ^ Math.imul(((seed | 0) + salt) | 0, 0x85ebca6b);
    h ^= h >>> 15; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 13;
    return ((h >>> 0) % 100000) / 100000;
  };
  const variants = Math.max(1, item.variants || 1);
  const variant = (((index | 0) + (seed | 0)) % variants + variants) % variants;
  if (!item.humanize) return { variant, rate: 1, gain: 1 };
  const rate = 1 + (random(1) * 2 - 1) * item.humanize.rate;
  const gain = 10 ** (-random(2) * item.humanize.gainDb / 20); // only ever quieter: never over the ceiling
  return { variant, rate, gain };
}

/* Audio delay (owner, 27 Nov 2026: "theres lag in video so give an option to sync audio so that i
   can lag audio to the video"): every stage sound is held back by this many milliseconds, to meet
   a projector or screen that shows the picture late. 0-500 ms in 10 ms steps. */
export const AUDIO_DELAY_MAX_MS = 500;
export const AUDIO_DELAY_STEP_MS = 10;
export function normalizeAudioDelay(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(AUDIO_DELAY_MAX_MS, Math.max(0, Math.round(n / AUDIO_DELAY_STEP_MS) * AUDIO_DELAY_STEP_MS));
}

export function normalizeAudioConfigPatch(config, patch = {}) {
  if (patch.audioDelayMs !== undefined) config.audioDelayMs = normalizeAudioDelay(patch.audioDelayMs);
  if (patch.speakerProfile !== undefined) config.speakerProfile = normalizeSpeakerProfileId(patch.speakerProfile);
  if (patch.heartbeatSound !== undefined) config.heartbeatSound = normalizeHeartbeatSound(patch.heartbeatSound);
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
