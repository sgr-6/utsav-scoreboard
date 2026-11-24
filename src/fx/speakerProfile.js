/**
 * Speaker profiles: how every stage sound is finished before it reaches the speakers.
 *
 * "standard" (hall PA, subwoofer) is the show's original sound, untouched: every cue goes
 * straight to the speakers and the heartbeat keeps its tuned 300 Hz path (heartbeatChain.js).
 *
 * "compact" is for laptop and phone speakers, which have no subwoofer. Measured on the
 * supplied heartbeat (24 Nov 2026): 88 % of its energy is below 120 Hz and under 1 % is above
 * 300 Hz. A laptop driver starts around 150-200 Hz and a phone's around 300-500 Hz, so on
 * those devices the original heartbeat is nearly silent at any volume. The compact profile:
 *
 *  - Heartbeat: "virtual bass". The beat's own fundamental (40-120 Hz) is saturated to create
 *    its harmonics (160 Hz-3.5 kHz); the ear hears the missing fundamental from them, so the
 *    thump stays a thump, now on speakers that cannot play 60 Hz. Only the 300 Hz-filtered
 *    heartbeat feeds the saturator, so the bell the owner removed stays removed. It is then
 *    compressed and driven hard into the final limiter: very loud by design.
 *  - Everything else: a sub-bass cut (energy small drivers cannot play only wastes headroom
 *    and makes them buzz), gentle upper-bass and presence lift, glue compression with make-up
 *    gain, then a limiter and a soft clipper so nothing ever exceeds about -0.7 dBFS.
 *
 * Web Audio takes high/low-pass Q in dB; -3.0103 dB is the flat Butterworth response.
 */

import { normalizeSpeakerProfileId } from "../show/audioConfig.js";

export const SPEAKER_PROFILES = [
  { id: "standard", label: "Hall PA / subwoofer", hint: "The original sound, for a sound system with a subwoofer." },
  { id: "compact", label: "Laptop & phone speakers", hint: "Louder, clearer mix and a very loud heartbeat for speakers without a subwoofer." },
];
export const DEFAULT_SPEAKER_PROFILE = "standard";

export const normalizeSpeakerProfile = normalizeSpeakerProfileId;

const BUTTERWORTH_Q = -3.0103;

export const COMPACT_MASTER = {
  subCutHz: 85,
  subCutStages: 2,                       // 24 dB/octave below 85 Hz
  warmth: { hz: 180, gainDb: 3, q: 0.9 }, // lowest band small drivers still reproduce
  presence: { hz: 3000, gainDb: 2, q: 0.8 },
  glue: { threshold: -20, knee: 6, ratio: 3, attack: 0.008, release: 0.25 },
  makeupDb: 7,
  limiter: { threshold: -2, knee: 0, ratio: 20, attack: 0.001, release: 0.08 },
  clipKnee: 0.7,                         // soft clipper is linear below this, ceiling ~-0.65 dBFS
};

export const COMPACT_HEARTBEAT = {
  bellCutHz: 300,                         // same bell removal as the original path
  bellCutStages: 4,
  body: { highpassHz: 110, stages: 2, lift: { hz: 150, gainDb: 4, q: 1 }, mix: 0.9 },
  harmonics: {
    sourceLowpassHz: 140,                 // isolate the 40-120 Hz fundamental
    sourceStages: 2,
    driveDb: 24,                          // into the saturator
    bias: 0.25,                           // asymmetry adds even harmonics (octave, fuller)
    highpassHz: 160,                      // drop the fundamental and DC the saturator leaves
    highpassStages: 2,
    lift: { hz: 900, gainDb: 6, q: 0.7 }, // the "knock" phones reproduce best
    lowpassHz: 3500,                      // no fizz above the knock
    lowpassStages: 2,
    mix: 1.8,
  },
  glue: { threshold: -24, knee: 4, ratio: 6, attack: 0.003, release: 0.15 },
  driveDb: 20,                            // operator level x this drive meets the final limiter
};
/* Measured 24 Nov 2026 (offline render of heartbeat_beat.wav at heartbeat level 0.8, heard
   through a 24 dB/oct high-pass standing in for the speaker; RMS over the beat):
                       original    compact
     laptop (180 Hz)   -23.5 dB    -8.8 dB   (+14.7 dB)
     phone  (400 Hz)   -45.9 dB   -13.8 dB   (+32.1 dB)
     output peak        -1.4 dBFS  -0.6 dBFS
   Pushing harder only moves the limiter, not the loudness. */

const dbToGain = (db) => 10 ** (db / 20);

/** Soft clipper: linear below `knee`, then a tanh shoulder that tops out just under 1. */
export function softClipCurve(knee = COMPACT_MASTER.clipKnee, length = 2048) {
  const curve = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const x = (i / (length - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

/** Asymmetric saturation for harmonic generation; zero in, zero out. */
export function harmonicCurve(bias = COMPACT_HEARTBEAT.harmonics.bias, length = 2048) {
  const curve = new Float32Array(length);
  const offset = Math.tanh(bias);
  const scale = 1 / (Math.tanh(1 + bias) - offset);
  for (let i = 0; i < length; i++) {
    const x = (i / (length - 1)) * 2 - 1;
    curve[i] = (Math.tanh(x + bias) - offset) * scale;
  }
  return curve;
}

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

function shaper(ctx, curve) {
  const node = ctx.createWaveShaper();
  node.curve = curve;
  node.oversample = "4x";
  return node;
}

/**
 * Master finishing chain for the compact profile.
 * input: where every stage sound connects. finalInput: the limiter, for sources that are
 * already finished (the heartbeat) and should be as loud as the ceiling allows.
 */
export function createCompactMaster(ctx, destination = ctx.destination) {
  const s = COMPACT_MASTER;
  const input = gain(ctx, 1);
  const subCut = filterStack(ctx, "highpass", s.subCutHz, s.subCutStages);
  const warmth = peaking(ctx, s.warmth);
  const presence = peaking(ctx, s.presence);
  const glue = compressor(ctx, s.glue);
  const makeup = gain(ctx, dbToGain(s.makeupDb));
  const limiter = compressor(ctx, s.limiter);
  const clipper = shaper(ctx, softClipCurve(s.clipKnee));

  input.connect(subCut.input);
  subCut.output.connect(warmth);
  warmth.connect(presence);
  presence.connect(glue);
  glue.connect(makeup);
  makeup.connect(limiter);
  limiter.connect(clipper);
  clipper.connect(destination);
  return {
    input,
    finalInput: limiter,
    disconnect() {
      try { clipper.disconnect(); } catch { /* already gone */ }
    },
  };
}

/**
 * Compact-profile heartbeat path. Same shape as createHeartbeatChain: connect beat sources
 * to `input`, set the operator level on `level` (value x dbToGain(driveDb)).
 */
export function createCompactHeartbeatChain(ctx, destination) {
  const s = COMPACT_HEARTBEAT;
  const bellCut = filterStack(ctx, "lowpass", s.bellCutHz, s.bellCutStages);

  // Body: the upper bass a laptop can still play.
  const bodyHp = filterStack(ctx, "highpass", s.body.highpassHz, s.body.stages);
  const bodyLift = peaking(ctx, s.body.lift);
  const bodyMix = gain(ctx, s.body.mix);
  bellCut.output.connect(bodyHp.input);
  bodyHp.output.connect(bodyLift);
  bodyLift.connect(bodyMix);

  // Harmonics: the fundamental, saturated, keeping only what small speakers can play.
  const h = s.harmonics;
  const fundamental = filterStack(ctx, "lowpass", h.sourceLowpassHz, h.sourceStages);
  const drive = gain(ctx, dbToGain(h.driveDb));
  const saturate = shaper(ctx, harmonicCurve(h.bias));
  const harmonicHp = filterStack(ctx, "highpass", h.highpassHz, h.highpassStages);
  const knock = peaking(ctx, h.lift);
  const harmonicLp = filterStack(ctx, "lowpass", h.lowpassHz, h.lowpassStages);
  const harmonicMix = gain(ctx, h.mix);
  bellCut.output.connect(fundamental.input);
  fundamental.output.connect(drive);
  drive.connect(saturate);
  saturate.connect(harmonicHp.input);
  harmonicHp.output.connect(knock);
  knock.connect(harmonicLp.input);
  harmonicLp.output.connect(harmonicMix);

  const glue = compressor(ctx, s.glue);
  const level = gain(ctx, dbToGain(s.driveDb));
  bodyMix.connect(glue);
  harmonicMix.connect(glue);
  glue.connect(level);
  level.connect(destination);
  return { input: bellCut.input, level, driveDb: s.driveDb, profile: "compact" };
}
