import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COMPACT_BEAT, buildCompactHeartbeat, filter24, findHits } from "../src/fx/compactHeartbeat.js";

/* The real countdown heartbeat, decoded here (16-bit PCM WAV). */
function readWav(url) {
  const buf = readFileSync(url);
  let p = 12;
  let fmt;
  let data;
  while (p < buf.length) {
    const id = buf.toString("ascii", p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === "fmt ") fmt = { channels: buf.readUInt16LE(p + 10), sampleRate: buf.readUInt32LE(p + 12) };
    if (id === "data") data = buf.subarray(p + 8, p + 8 + size);
    p += 8 + size + (size & 1);
  }
  const frames = data.length / 2 / fmt.channels;
  const channels = Array.from({ length: fmt.channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < fmt.channels; c++) channels[c][i] = data.readInt16LE((i * fmt.channels + c) * 2) / 32768;
  }
  return { sampleRate: fmt.sampleRate, channels };
}

const { sampleRate: sr, channels } = readWav(new URL("../public/assets/audio/heartbeat_beat.wav", import.meta.url));
const mono = channels[0].map((v, i) => (v + channels[1][i]) / 2);
// The original path at the default level: 300 Hz bell cut, heartbeat 0.8 x +2 dB drive.
const original = filter24(mono, sr, "lowpass", 300).map((v) => v * 0.8 * 10 ** (2 / 20));
const rebuilt = buildCompactHeartbeat(channels, sr).map((v) => v * 0.8);

const laptop = (d) => filter24(d, sr, "highpass", 180);
const phone = (d) => filter24(d, sr, "highpass", 400);
const db = (x) => 20 * Math.log10(x + 1e-9);
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
function envelope(d) {
  const w = Math.round(0.01 * sr);
  const out = [];
  for (let i = 0; i + w <= d.length; i += w) {
    let s = 0;
    for (let j = i; j < i + w; j++) s += d[j] * d[j];
    out.push(Math.sqrt(s / w));
  }
  return out;
}
function rmsDb(d) {
  let s = 0;
  const n = Math.round(0.9 * sr);
  for (let i = 0; i < n; i++) s += d[i] * d[i];
  return 10 * Math.log10(s / n);
}
function correlation(a, b) {
  const n = Math.min(a.length, b.length);
  const ma = mean(a.slice(0, n));
  const mb = mean(b.slice(0, n));
  let xy = 0, xx = 0, yy = 0;
  for (let i = 0; i < n; i++) {
    xy += (a[i] - ma) * (b[i] - mb);
    xx += (a[i] - ma) ** 2;
    yy += (b[i] - mb) ** 2;
  }
  return xy / Math.sqrt(xx * yy);
}
function rhythm(d) {
  const e = envelope(d);
  const lub = Math.max(...e.slice(0, 20));
  const dub = Math.max(...e.slice(20, 50));
  return { lub, dub, gapDb: db(mean(e.slice(16, 24))) - db(lub), tailDb: db(mean(e.slice(60, 90))) - db(lub) };
}

describe("laptop & phone heartbeat", () => {
  it("finds the original's two beats (lub, then a slightly softer dub)", () => {
    const hits = findHits(filter24(mono, sr, "lowpass", 300), sr);
    expect(hits).toHaveLength(2);
    expect((1000 * hits[0].onset) / sr).toBeCloseTo(22, -1);
    expect((1000 * hits[1].onset) / sr).toBeGreaterThan(240);
    expect((1000 * hits[1].onset) / sr).toBeLessThan(320);
    expect(hits[0].level).toBe(1);
    expect(hits[1].level).toBeLessThan(1);
  });

  it("keeps the heartbeat rhythm: thump, silence, softer thump, silence", () => {
    for (const speaker of [laptop, phone]) {
      const r = rhythm(speaker(rebuilt));
      expect(r.dub).toBeLessThan(r.lub);
      expect(db(r.dub) - db(r.lub)).toBeGreaterThan(-4);
      expect(r.gapDb).toBeLessThan(-18); // the first profile measured -1 dB here: no gap
      expect(r.tailDb).toBeLessThan(-30);
    }
  });

  it("follows the original's loudness shape over time", () => {
    const shape = (d) => envelope(d).map(db);
    expect(correlation(shape(laptop(original)), shape(laptop(rebuilt)))).toBeGreaterThan(0.85);
    expect(correlation(shape(phone(original)), shape(phone(rebuilt)))).toBeGreaterThan(0.8);
  });

  it("is much louder than the original on laptop and phone speakers", () => {
    expect(rmsDb(laptop(rebuilt)) - rmsDb(laptop(original))).toBeGreaterThan(7.5);
    expect(rmsDb(phone(rebuilt)) - rmsDb(phone(original))).toBeGreaterThan(17);
  });

  it("peaks at -1 dBFS, keeps the original length and is identical every time", () => {
    const full = buildCompactHeartbeat(channels, sr);
    expect(full.length).toBe(channels[0].length);
    expect(Math.max(...full.map(Math.abs))).toBeCloseTo(COMPACT_BEAT.peak, 3);
    expect(buildCompactHeartbeat(channels, sr)).toEqual(full);
  });
});
