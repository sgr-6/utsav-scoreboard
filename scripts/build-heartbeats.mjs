/**
 * Builds the "natural" countdown heartbeats (owner, 26 Nov 2026: "heartbeat slightly looks
 * synthetic can u give some options which are natural"). Run: node scripts/build-heartbeats.mjs
 *
 * The film beat the show used is a long, steady 50-70 Hz tone (about 150 ms at full level per
 * "lub"), identical every second: that steadiness is what reads as synthetic. Real heart sounds
 * are short, noisy and never quite the same:
 *   - S1 ("lub"): the mitral then tricuspid valves closing ~25 ms apart; 40-60 Hz, ~100 ms.
 *   - S2 ("dub"): aortic then pulmonary valves ~35 ms apart, 0.3 s later (matching the countdown's
 *     visual pulse); higher (55-80 Hz), shorter and a little softer.
 * Each valve sound is a burst of noise ringing a damped, slightly falling chest resonance, plus
 * a quicker upper "knock" (so it is heard on speakers without a subwoofer) and some of the raw
 * noise for texture; then the chest's own low-pass. Every file holds four different beats in
 * 1 s slots (pitch, damping, level, timing and noise all varied), played in turn by the stage.
 *
 * A gentle tape-style saturation brings their loudness close to the film beat's. Deterministic
 * (seeded), so the files rebuild identically. Output: 22.05 kHz mono 16-bit WAV,
 * peak -1 dBFS, in public/assets/audio/heartbeats/.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "public", "assets", "audio", "heartbeats");
export const SR = 22050;
export const SLOT_SEC = 1;
export const ONSET_SEC = 0.02;   // the lub starts here in each slot (HEARTBEAT_SOUNDS.onsetSec)
export const DUB_SEC = 0.3;      // S1 -> S2, the countdown's visual "dub" (SCENE_TIMING.dubSec)
const PEAK = 0.891;              // -1 dBFS

export const DESIGNS = {
  chest: {
    seed: 11,
    s1: { f: 50, bw: 13, exTa: 0.004, exTd: 0.022, glide: 0.12, knockF: 118, knockBw: 26, knockAmp: 0.32, noise: 0.18 },
    s2Ratio: { f: 1.36, bw: 1.2, exTd: 0.72, amp: 0.78, knockF: 1.3 },
    split1: 0.024, split2: 0.034, t1Amp: 0.62, p2Amp: 0.46,
    lowpassHz: 260, body: { wet: 0.07, lengthSec: 0.12, decaySec: 0.03 }, thump: null, drive: 2.8,
  },
  deep: {
    seed: 23,
    s1: { f: 42, bw: 10, exTa: 0.005, exTd: 0.03, glide: 0.14, knockF: 96, knockBw: 22, knockAmp: 0.24, noise: 0.14 },
    s2Ratio: { f: 1.32, bw: 1.18, exTd: 0.75, amp: 0.85, knockF: 1.28 },
    split1: 0.026, split2: 0.036, t1Amp: 0.66, p2Amp: 0.5,
    lowpassHz: 200, body: { wet: 0.2, lengthSec: 0.2, decaySec: 0.055 }, thump: { f: 26, durSec: 0.11, amp: 0.3 }, drive: 2.4,
  },
  clear: {
    seed: 37,
    s1: { f: 57, bw: 16, exTa: 0.003, exTd: 0.016, glide: 0.1, knockF: 150, knockBw: 32, knockAmp: 0.48, noise: 0.22 },
    s2Ratio: { f: 1.38, bw: 1.22, exTd: 0.7, amp: 0.8, knockF: 1.25 },
    split1: 0.022, split2: 0.032, t1Amp: 0.58, p2Amp: 0.42,
    lowpassHz: 420, body: { wet: 0.05, lengthSec: 0.1, decaySec: 0.025 }, thump: null, drive: 3.2,
  },
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* RBJ biquad, in place. */
function biquad(x, type, f, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * f) / SR, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === "lowpass") { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; }
  else { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; }
  const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

const peakOf = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
function normalize(x) { const p = peakOf(x) || 1; for (let i = 0; i < x.length; i++) x[i] /= p; return x; }

/* A two-pole resonance whose pitch falls from f*(1+glide) to f over ~50 ms (the tissue
   tightening then relaxing), driven by `ex`. */
function resonate(ex, f, bw, glide = 0) {
  const r = Math.exp((-Math.PI * bw) / SR), out = new Float32Array(ex.length);
  let y1 = 0, y2 = 0;
  for (let i = 0; i < ex.length; i++) {
    const fi = f * (1 + glide * Math.exp(-i / SR / 0.05));
    const y = ex[i] * (1 - r) + 2 * r * Math.cos((2 * Math.PI * fi) / SR) * y1 - r * r * y2;
    y2 = y1; y1 = y; out[i] = y;
  }
  return normalize(out);
}

/* One valve sound, mixed into `out` at time t0. */
function valve(out, t0, p, amp, rnd) {
  const len = Math.round(0.4 * SR), start = Math.round(t0 * SR);
  const ex = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    // Two uniform draws: a softer, more natural noise than one (closer to Gaussian).
    ex[i] = (rnd() + rnd() - 1) * (1 - Math.exp(-t / p.exTa)) * Math.exp(-t / p.exTd);
  }
  const body = resonate(ex, p.f, p.bw, p.glide);
  const knock = resonate(ex, p.knockF, p.knockBw, p.glide * 0.5);
  const grain = normalize(biquad(Float32Array.from(ex), "lowpass", 240));
  for (let i = 0; i < len && start + i < out.length; i++) {
    out[start + i] += amp * (body[i] + p.knockAmp * knock[i] + p.noise * grain[i]);
  }
}

/* Short decaying, darkened noise: the chest and room around the heart. */
function bodyResponse(design, rnd) {
  const n = Math.round(design.body.lengthSec * SR), ir = new Float32Array(n);
  for (let i = 0; i < n; i++) ir[i] = (rnd() * 2 - 1) * Math.exp(-i / SR / design.body.decaySec);
  biquad(ir, "lowpass", 300);
  let energy = 0;
  for (const v of ir) energy += v * v;
  const scale = 1 / Math.sqrt(energy || 1);
  for (let i = 0; i < n; i++) ir[i] *= scale;
  return ir;
}

export function buildBeat(design, variantIndex) {
  const rnd = mulberry32(design.seed * 1000 + variantIndex * 7919);
  const vary = (value, spread) => value * (1 + spread * (rnd() * 2 - 1));
  const dB = (spread) => 10 ** ((spread * (rnd() * 2 - 1)) / 20);
  const out = new Float32Array(Math.round(SLOT_SEC * SR));

  const s1 = { ...design.s1, f: vary(design.s1.f, 0.04), bw: vary(design.s1.bw, 0.1), exTd: vary(design.s1.exTd, 0.12), knockF: vary(design.s1.knockF, 0.05) };
  const r = design.s2Ratio;
  const s2 = { ...s1, f: vary(s1.f * r.f, 0.03), bw: s1.bw * r.bw, exTd: s1.exTd * r.exTd, knockF: s1.knockF * r.knockF };
  const lub = ONSET_SEC;
  const dub = lub + DUB_SEC + 0.006 * (rnd() * 2 - 1);
  const s1Amp = dB(1);
  const s2Amp = r.amp * dB(1.2);

  valve(out, lub, s1, s1Amp, rnd);                                                         // M1
  valve(out, lub + vary(design.split1, 0.2), { ...s1, f: s1.f * 0.92 }, s1Amp * design.t1Amp, rnd); // T1
  valve(out, dub, s2, s2Amp, rnd);                                                         // A2
  valve(out, dub + vary(design.split2, 0.2), { ...s2, f: s2.f * 0.95 }, s2Amp * design.p2Amp, rnd); // P2

  if (design.thump) {
    // The low chest "push" felt under the lub.
    const n = Math.round(design.thump.durSec * SR), start = Math.round(lub * SR);
    for (let i = 0; i < n; i++) out[start + i] += s1Amp * design.thump.amp * Math.sin((Math.PI * i) / n) * Math.sin((2 * Math.PI * design.thump.f * i) / SR);
  }

  // The chest: everything above the heart's range is absorbed.
  biquad(out, "lowpass", design.lowpassHz);
  biquad(out, "lowpass", design.lowpassHz);
  biquad(out, "highpass", 22);

  if (design.body.wet > 0) {
    const ir = bodyResponse(design, rnd), dry = Float32Array.from(out);
    const dryPeak = peakOf(dry) || 1;
    const wet = new Float32Array(out.length);
    for (let i = 0; i < out.length; i++) {
      if (!dry[i]) continue;
      for (let k = 0; k < ir.length && i + k < out.length; k++) wet[i + k] += dry[i] * ir[k];
    }
    const wetScale = (design.body.wet * dryPeak) / (peakOf(wet) || 1);
    for (let i = 0; i < out.length; i++) out[i] = dry[i] + wet[i] * wetScale;
  }

  // Tape-style saturation: a short noisy beat has far less energy than the film's long tone at
  // the same peak (4-9 dB measured), so its spiky peaks are rounded off (static curve, no
  // release time, so the silence between beats stays silent), then the chest low-pass again.
  normalize(out);
  const norm = Math.tanh(design.drive);
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(design.drive * out[i]) / norm;
  biquad(out, "lowpass", design.lowpassHz * 1.6);

  // A clean end to the slot (no click if a beat is ever played to its end).
  const fade = Math.round(0.04 * SR);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

export function buildHeartbeat(name, variants = 4) {
  const design = DESIGNS[name];
  const slot = Math.round(SLOT_SEC * SR);
  const all = new Float32Array(slot * variants);
  // Each beat at the same peak; the stage varies the level per beat itself.
  for (let v = 0; v < variants; v++) {
    const beat = buildBeat(design, v);
    const scale = PEAK / (peakOf(beat) || 1);
    for (let i = 0; i < beat.length; i++) beat[i] *= scale;
    all.set(beat, v * slot);
  }
  return all;
}

export function wavBytes(samples, sampleRate = SR) {
  const data = Buffer.alloc(samples.length * 2);
  const rnd = mulberry32(99);
  for (let i = 0; i < samples.length; i++) {
    const dither = (rnd() - rnd()) / 32768; // TPDF dither
    const v = Math.max(-1, Math.min(1, samples[i] + dither));
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(sampleRate, 24); head.writeUInt32LE(sampleRate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const name of Object.keys(DESIGNS)) {
    const file = path.join(OUT_DIR, `heartbeat_${name}.wav`);
    fs.writeFileSync(file, wavBytes(buildHeartbeat(name)));
    console.log(`[heartbeats] ${path.relative(ROOT, file)}`);
  }
}
