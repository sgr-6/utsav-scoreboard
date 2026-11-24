/**
 * Speaker profiles: how every stage sound is finished before it reaches the speakers.
 *
 * "standard" (hall PA, subwoofer) keeps the show's original tone: no EQ, no compression; the
 * heartbeat keeps its 300 Hz bell cut (heartbeatChain.js).
 *
 * In both profiles every source is set to peak at -1 dBFS at 100 % volume (cues in audio.js,
 * music in music.js, heartbeats here and in heartbeatChain.js), and the last stage is the
 * look-ahead safety limiter (stageLimiter.js), which is idle unless sounds overlap.
 *
 * "compact" is for laptop and phone speakers, which have no subwoofer. Measured on the
 * supplied heartbeat (24 Nov 2026): 88 % of its energy is below 120 Hz and under 1 % is above
 * 300 Hz. A laptop driver starts around 150-200 Hz and a phone's around 300-500 Hz, so on
 * those devices the original heartbeat is nearly silent at any volume. The compact profile:
 *
 *  - Heartbeat: rebuilt once, offline, for small speakers (compactHeartbeat.js): each hit of
 *    the original is re-voiced as a padded-drum thump in the band laptops and phones play,
 *    at the original's own hit times and levels, with silence kept between the beats. A
 *    real-time "virtual bass" saturator was tried first: it was loud but no longer sounded
 *    like a heartbeat (the gap after the first beat rose from -9 dB to -1 dB).
 *  - Everything else: a sub-bass cut (energy small drivers cannot play only wastes headroom
 *    and makes them buzz), gentle upper-bass and presence lift, and gentle glue compression
 *    with make-up gain for density. No clipper: it distorted every peak above -3 dBFS.
 *
 * Web Audio takes high/low-pass Q in dB; -3.0103 dB is the flat Butterworth response.
 */

import { normalizeSpeakerProfileId } from "../show/audioConfig.js";
import { buildCompactHeartbeat } from "./compactHeartbeat.js";

export const SPEAKER_PROFILES = [
  { id: "standard", label: "Hall PA / subwoofer", hint: "The original sound, for a sound system with a subwoofer." },
  { id: "compact", label: "Laptop & phone speakers", hint: "Louder, clearer mix and a loud, re-voiced heartbeat for speakers without a subwoofer." },
];
export const DEFAULT_SPEAKER_PROFILE = "standard";

export const normalizeSpeakerProfile = normalizeSpeakerProfileId;

const BUTTERWORTH_Q = -3.0103;

export const COMPACT_MASTER = {
  subCutHz: 160,                         // laptop speakers play nothing useful below this, and
  subCutStages: 2,                       // the bang's boom down there used the peak headroom
  warmth: { hz: 220, gainDb: 2, q: 0.9 }, // lowest band small drivers still reproduce
  presence: { hz: 3000, gainDb: 4, q: 0.8 }, // where the ear and small speakers are most efficient
  glue: { threshold: -20, knee: 6, ratio: 3, attack: 0.03, release: 0.25 }, // 30 ms: no bass ripple
  makeupDb: 6,
};
/* Measured 24 Nov 2026, every source peak-normalized, then this chain and the look-ahead
   safety limiter (browser render; loudness K-weighted as heard through a 180 Hz laptop roll-off):
   - Distortion (THD, 1 dB under full scale): 100 Hz 0.011 %, 250 Hz 0.053 %, 1 kHz 0.006 %.
     The old chain's soft clipper reshaped every peak above -3 dBFS.
   - Limiter on music: ~3-4 dB median, the usual range for a loud, clean master. Only the
     bang's first hit briefly needs more. Pushing harder bought almost no loudness.
   - Loudness vs the old clipped chain: music level with it; cues within ~1-2 dB, the part that
     came from clipping. */

export const COMPACT_HEARTBEAT = {
  driveDb: 0, // the rebuilt beat already peaks at -1 dBFS (the stage ceiling) at 100 % volume
};
/* Full stage path measured 24 Nov 2026 (browser render, heartbeat level 0.8, heard through a
   24 dB/oct high-pass at 180 Hz for a laptop and 400 Hz for a phone, vs the original path):
                              laptop     phone      shape (laptop)  gap after lub  dub vs lub
     first compact profile    +14.7 dB   +32 dB     0.68            -0.9 dB        +1.3 dB
     rebuilt beat (this)      +13.5 dB   +31.6 dB   0.93            -21.5 dB       -0.7 dB
   Nearly the same loudness, with the heartbeat's rhythm intact. */

const dbToGain = (db) => 10 ** (db / 20);

function filterStack(ctx, type, frequency, stages) {
  const nodes = [];
  for (let i = 0; i < stages; i++) {
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = BUTTERWORTH_Q;
    if (nodes.length) nodes[nodes.length - 1].connect(filter);
    nodes.push(filter);
  }
  return { input: nodes[0], output: nodes[nodes.length - 1], nodes };
}

function peaking(ctx, { hz, gainDb, q }) {
  const filter = ctx.createBiquadFilter();
  filter.type = "peaking";
  filter.frequency.value = hz;
  filter.gain.value = gainDb;
  filter.Q.value = q;
  return filter;
}

function compressor(ctx, settings) {
  const node = ctx.createDynamicsCompressor();
  for (const [key, value] of Object.entries(settings)) node[key].value = value;
  return node;
}

function gain(ctx, value) {
  const node = ctx.createGain();
  node.gain.value = value;
  return node;
}

/**
 * Tone chain for the compact profile: input -> sub cut -> warmth -> presence -> glue ->
 * make-up -> destination (the stage safety limiter's input).
 */
export function createCompactMaster(ctx, destination = ctx.destination) {
  const s = COMPACT_MASTER;
  const input = gain(ctx, 1);
  const subCut = filterStack(ctx, "highpass", s.subCutHz, s.subCutStages);
  const warmth = peaking(ctx, s.warmth);
  const presence = peaking(ctx, s.presence);
  const glue = compressor(ctx, s.glue);
  const makeup = gain(ctx, dbToGain(s.makeupDb));

  input.connect(subCut.input);
  subCut.output.connect(warmth);
  warmth.connect(presence);
  presence.connect(glue);
  glue.connect(makeup);
  makeup.connect(destination);
  return {
    input,
    glue,
    disconnect() {
      try { makeup.disconnect(); } catch { /* already gone */ }
    },
  };
}

/**
 * Compact-profile heartbeat path. Same shape as createHeartbeatChain: connect beat sources
 * to `input`, set the operator level on `level` (value x dbToGain(driveDb)). Sources must
 * play `bufferFor(beat)`, the rebuilt small-speaker beat, instead of the original.
 */
export function createCompactHeartbeatChain(ctx, destination) {
  const input = gain(ctx, 1);
  const level = gain(ctx, dbToGain(COMPACT_HEARTBEAT.driveDb));
  input.connect(level);
  level.connect(destination);
  return {
    input,
    level,
    driveDb: COMPACT_HEARTBEAT.driveDb,
    profile: "compact",
    bufferFor: (buffer) => compactBeatBuffer(ctx, buffer),
  };
}

/* One rebuilt beat per original buffer, shared by every countdown and sound check. */
const rebuilt = new WeakMap();
export function compactBeatBuffer(ctx, buffer) {
  if (!buffer || typeof buffer.getChannelData !== "function") return buffer;
  const cached = rebuilt.get(buffer);
  if (cached) return cached;
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  const samples = buildCompactHeartbeat(channels, buffer.sampleRate);
  // Built ahead of the countdown (no context needed yet) when the browser allows it.
  const out = ctx
    ? ctx.createBuffer(1, samples.length, buffer.sampleRate)
    : new AudioBuffer({ numberOfChannels: 1, length: samples.length, sampleRate: buffer.sampleRate });
  out.getChannelData(0).set(samples);
  rebuilt.set(buffer, out);
  return out;
}
