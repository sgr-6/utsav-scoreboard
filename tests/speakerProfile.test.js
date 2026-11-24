import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPACT_HEARTBEAT,
  COMPACT_MASTER,
  SPEAKER_PROFILES,
  createCompactHeartbeatChain,
  createCompactMaster,
  harmonicCurve,
  normalizeSpeakerProfile,
  softClipCurve,
} from "../src/fx/speakerProfile.js";
import { createHeartbeatChain, createProfileHeartbeatChain } from "../src/stage/heartbeatChain.js";
import { normalizeAudioConfigPatch } from "../src/show/audioConfig.js";
import { sound } from "../src/fx/audio.js";
import { createMemoryAdapter } from "../src/backend/memoryAdapter.js";

/* A fake audio graph that records every connection, so routing can be checked. */
class Param {
  constructor(value = 0) { this.value = value; }
  setTargetAtTime(value) { this.value = value; }
}
class Node {
  constructor(kind, ctx) { this.kind = kind; this.ctx = ctx; this.outputs = []; }
  connect(target) { this.outputs.push(target); return target; }
  disconnect() { this.outputs = []; }
}
class Ctx {
  constructor() { this.destination = new Node("destination", this); this.currentTime = 0; this.state = "running"; this.sampleRate = 44100; }
  createGain() { const n = new Node("gain", this); n.gain = new Param(1); return n; }
  createBiquadFilter() {
    const n = new Node("biquad", this);
    Object.assign(n, { type: "lowpass", frequency: new Param(350), Q: new Param(1), gain: new Param(0) });
    return n;
  }
  createDynamicsCompressor() {
    const n = new Node("compressor", this);
    for (const key of ["threshold", "knee", "ratio", "attack", "release"]) n[key] = new Param();
    return n;
  }
  createWaveShaper() { const n = new Node("shaper", this); n.curve = null; n.oversample = "none"; return n; }
}

/** Every node reachable from `start`, in connection order. */
function reach(start) {
  const seen = new Set();
  const order = [];
  const walk = (node) => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    order.push(node);
    for (const next of node.outputs || []) walk(next);
  };
  walk(start);
  return order;
}

describe("speaker profiles", () => {
  it("offers the original sound and a laptop/phone profile, original by default", () => {
    expect(SPEAKER_PROFILES.map((p) => p.id)).toEqual(["standard", "compact"]);
    expect(normalizeSpeakerProfile("compact")).toBe("compact");
    for (const bad of [undefined, "", "LOUD", 3]) expect(normalizeSpeakerProfile(bad)).toBe("standard");
    const config = {};
    normalizeAudioConfigPatch(config, { speakerProfile: "nonsense" });
    expect(config.speakerProfile).toBe("standard");
  });

  it("soft clipper is transparent below its knee and never reaches full scale", () => {
    const curve = softClipCurve(0.7, 2001);
    const at = (x) => curve[Math.round(((x + 1) / 2) * 2000)];
    expect(at(0)).toBeCloseTo(0, 6);
    expect(at(0.5)).toBeCloseTo(0.5, 3);
    expect(at(-0.5)).toBeCloseTo(-0.5, 3);
    expect(at(1)).toBeLessThan(0.95);
    expect(at(1)).toBeGreaterThan(0.9);
    for (let i = 1; i < curve.length; i++) expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1]);
  });

  it("harmonic curve passes silence through and is monotonic", () => {
    const curve = harmonicCurve(0.25, 2001);
    expect(curve[1000]).toBeCloseTo(0, 6);
    expect(curve[2000]).toBeCloseTo(1, 6);
    for (let i = 1; i < curve.length; i++) expect(curve[i]).toBeGreaterThan(curve[i - 1]);
    // Asymmetric, so it adds even harmonics: the negative side saturates harder.
    expect(Math.abs(curve[0])).toBeGreaterThan(1);
  });

  it("compact master cuts sub-bass, limits and soft-clips before the speakers", () => {
    const ctx = new Ctx();
    const master = createCompactMaster(ctx);
    const chain = reach(master.input);
    expect(chain[chain.length - 1]).toBe(ctx.destination);
    const highpasses = chain.filter((n) => n.kind === "biquad" && n.type === "highpass");
    expect(highpasses).toHaveLength(COMPACT_MASTER.subCutStages);
    expect(highpasses.every((n) => n.frequency.value === COMPACT_MASTER.subCutHz)).toBe(true);
    expect(chain).toContain(master.finalInput);
    expect(master.finalInput.threshold.value).toBe(COMPACT_MASTER.limiter.threshold);
    const shaper = chain.find((n) => n.kind === "shaper");
    expect(shaper.outputs).toEqual([ctx.destination]);
    expect(shaper.oversample).toBe("4x");
  });

  it("compact heartbeat keeps the bell cut, adds harmonics and drives into the target", () => {
    const ctx = new Ctx();
    const target = ctx.createGain();
    const hb = createCompactHeartbeatChain(ctx, target);
    const chain = reach(hb.input);
    const bellCut = chain.filter((n) => n.kind === "biquad" && n.type === "lowpass" && n.frequency.value === COMPACT_HEARTBEAT.bellCutHz);
    expect(bellCut).toHaveLength(COMPACT_HEARTBEAT.bellCutStages);
    expect(chain.find((n) => n.kind === "shaper")).toBeTruthy();
    expect(chain).toContain(hb.level);
    expect(hb.level.outputs).toEqual([target]);
    expect(hb.driveDb).toBe(COMPACT_HEARTBEAT.driveDb);
    expect(hb.profile).toBe("compact");
  });

  it("standard heartbeat is the original path, now with a chosen output", () => {
    const ctx = new Ctx();
    const target = ctx.createGain();
    const hb = createHeartbeatChain(ctx, target);
    expect(hb.profile).toBe("standard");
    expect(reach(hb.input)).toContain(target);
    expect(reach(hb.input).filter((n) => n.kind === "shaper")).toHaveLength(0);
    expect(createProfileHeartbeatChain(ctx, "compact", target).profile).toBe("compact");
    expect(createProfileHeartbeatChain(ctx, "anything", target).profile).toBe("standard");
  });
});

describe("stage output routing", () => {
  let savedCtx;
  beforeEach(() => {
    savedCtx = sound.ctx;
    sound.ctx = new Ctx();
    sound.output = null;
    sound.outputCtx = null;
    sound.master = null;
    sound.routedProfile = null;
    sound.speakerProfile = "standard";
  });
  afterEach(() => {
    sound.ctx = savedCtx;
    sound.output = null;
    sound.outputCtx = null;
    sound.master = null;
    sound.routedProfile = null;
    sound.speakerProfile = "standard";
  });

  it("standard sends the stage output straight to the speakers, unchanged", () => {
    const out = sound.outputNode();
    expect(out.outputs).toEqual([sound.ctx.destination]);
    expect(sound.heartbeatOutput()).toBe(out);
  });

  it("switching profile re-routes the same output node, both ways", () => {
    const out = sound.outputNode();
    sound.setAudioConfig({ speakerProfile: "compact" });
    expect(sound.outputNode()).toBe(out);
    expect(out.outputs).toEqual([sound.master.input]);
    expect(sound.heartbeatOutput()).toBe(sound.master.finalInput);
    expect(reach(out)).toContain(sound.ctx.destination);

    sound.setAudioConfig({ speakerProfile: "standard" });
    expect(out.outputs).toEqual([sound.ctx.destination]);
    expect(sound.master).toBe(null);
  });

  it("a new audio context gets its own output", () => {
    const first = sound.outputNode();
    sound.ctx = new Ctx();
    expect(sound.outputNode()).not.toBe(first);
  });
});

describe("speaker setup in rehearsal", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("defaults to the original sound, stores the compact profile and rejects anything else", async () => {
    const backend = createMemoryAdapter();
    let view = null;
    backend.onView((next) => { view = next; });
    backend.connect();
    await backend.login("0000");
    await vi.advanceTimersByTimeAsync(0);
    expect(view.config.speakerProfile).toBe("standard");

    await backend.updateConfig({ speakerProfile: "compact" });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.config.speakerProfile).toBe("compact");

    await expect(backend.updateConfig({ speakerProfile: "subwoofer" })).rejects.toThrow(/Speaker setup/);
    expect(view.config.speakerProfile).toBe("compact");
  });
});
