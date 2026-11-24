import { describe, expect, it } from "vitest";
import { CEILING, LIMITER, LookaheadLimiter } from "../src/fx/stageLimiter.js";

const SR = 48000;

function run(signal, channels = 2, block = 128) {
  const limiter = new LookaheadLimiter(SR, channels);
  const out = Array.from({ length: channels }, () => new Float32Array(signal[0].length));
  for (let at = 0; at < signal[0].length; at += block) {
    const frames = Math.min(block, signal[0].length - at);
    limiter.process(signal.map((ch) => ch.subarray(at, at + frames)), out.map((ch) => ch.subarray(at, at + frames)), frames);
  }
  return { out, limiter };
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

describe("stage safety limiter", () => {
  const L = Math.round((LIMITER.lookaheadMs / 1000) * SR);

  it("is bit-for-bit transparent (only delayed) while nothing is over the ceiling", () => {
    const rand = seeded(1);
    const left = new Float32Array(SR).map(() => (rand() * 2 - 1) * CEILING);
    const right = new Float32Array(SR).map(() => (rand() * 2 - 1) * CEILING);
    const { out, limiter } = run([left, right]);
    for (let i = L; i < SR; i++) {
      expect(out[0][i]).toBe(left[i - L]);
      expect(out[1][i]).toBe(right[i - L]);
    }
    expect(limiter.lowestGain).toBe(1);
  });

  it("never lets any sample exceed the ceiling, whatever comes in", () => {
    const rand = seeded(7);
    const signals = [
      // overlapping loud sounds: up to +12 dB over full scale, with sharp onsets
      Array.from({ length: 2 }, () => new Float32Array(SR * 2).map((_, i) => Math.sin(i / 7) * (i % 9000 < 2000 ? 4 : 0.5) * (rand() > 0.5 ? 1 : -1))),
      // isolated single-sample impulses
      Array.from({ length: 2 }, () => new Float32Array(SR).map((_, i) => (i % 4801 === 300 ? 3 : 0))),
      // white noise at +6 dB
      Array.from({ length: 2 }, () => new Float32Array(SR).map(() => (rand() * 2 - 1) * 2)),
    ];
    for (const signal of signals) {
      const { out } = run(signal);
      let peak = 0;
      for (const ch of out) for (const v of ch) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeLessThanOrEqual(CEILING + 1e-6);
    }
  });

  it("changes gain smoothly (a ramp over the look-ahead, never a jump) and recovers fully", () => {
    // A 1 kHz tone at +6 dB for 100 ms between quiet sections.
    const n = SR * 3;
    const x = new Float32Array(n).map((_, i) => Math.sin((2 * Math.PI * 1000 * i) / SR) * (i > 10000 && i < 14800 ? 2 : 0.25));
    const limiter = new LookaheadLimiter(SR, 1);
    const gains = [];
    const out = new Float32Array(1);
    const probe = new Float32Array(1);
    for (let i = 0; i < n; i++) {
      probe[0] = x[i];
      limiter.process([probe], [out], 1);
      gains.push(limiter.boxSum >= limiter.lookahead - 1e-9 ? 1 : limiter.boxSum / limiter.lookahead);
    }
    let biggestStep = 0;
    for (let i = 1; i < n; i++) biggestStep = Math.max(biggestStep, Math.abs(gains[i] - gains[i - 1]));
    expect(biggestStep).toBeLessThan(0.6 / L * 1.01); // at most (1 - 0.45) / L per sample
    expect(gains.reduce((a, b) => Math.min(a, b), 1)).toBeCloseTo(CEILING / 2, 2);
    expect(gains[14800 + L + Math.round(0.7 * SR)]).toBeGreaterThan(0.99); // ~99 % back within 0.7 s
    expect(gains[n - 1]).toBe(1); // then exactly unity again, so the idle path is bit-exact
  });

  it("handles a mono input feeding a stereo output", () => {
    const x = new Float32Array(2048).map((_, i) => Math.sin(i / 10) * 0.5);
    const limiter = new LookaheadLimiter(SR, 2);
    const out = [new Float32Array(2048), new Float32Array(2048)];
    limiter.process([x], out, 2048);
    expect(out[0][L + 100]).toBe(x[100]);
    expect(out[1][L + 100]).toBe(x[100]);
  });
});
