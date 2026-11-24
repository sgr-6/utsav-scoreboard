import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPACT_HEARTBEAT,
  COMPACT_MASTER,
  SPEAKER_PROFILES,
  createCompactHeartbeatChain,
  createCompactMaster,
  compactBeatBuffer,
  normalizeSpeakerProfile,
} from "../src/fx/speakerProfile.js";
import { createHeartbeatChain, createProfileHeartbeatChain } from "../src/stage/heartbeatChain.js";
import { normalizeAudioConfigPatch } from "../src/show/audioConfig.js";
import { sound } from "../src/fx/audio.js";
import { createMemoryAdapter } from "../src/backend/memoryAdapter.js";

/* A fake audio graph that records every connection, so routing can be checked. */
class Param {
  constructor(value = 0) { this.value = value; this.ramps = []; }
  setTargetAtTime(value) { this.value = value; }
  setValueAtTime(value) { this.value = value; }
  linearRampToValueAtTime(value, at) { this.value = value; this.ramps.push([value, at]); }
  cancelScheduledValues() {}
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

  it("compact master is a tone chain (sub cut, EQ, glue) with no clipper, ending at its target", () => {
    const ctx = new Ctx();
    const target = ctx.createGain();
    const master = createCompactMaster(ctx, target);
    const chain = reach(master.input);
    expect(chain[chain.length - 1]).toBe(target);
    const highpasses = chain.filter((n) => n.kind === "biquad" && n.type === "highpass");
    expect(highpasses).toHaveLength(COMPACT_MASTER.subCutStages);
    expect(highpasses.every((n) => n.frequency.value === COMPACT_MASTER.subCutHz)).toBe(true);
    // The old soft clipper distorted every peak above -3 dBFS; nothing may reshape the wave.
    expect(chain.some((n) => n.kind === "shaper")).toBe(false);
    expect(chain.filter((n) => n.kind === "compressor")).toEqual([master.glue]);
    expect(master.glue.attack.value).toBeGreaterThanOrEqual(0.02); // slow enough not to ripple bass
    master.disconnect();
    expect(reach(master.input)).not.toContain(target);
  });

  it("compact heartbeat plays the rebuilt beat through a level into the target", () => {
    const ctx = new Ctx();
    ctx.createBuffer = (channels, length, sampleRate) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate, getChannelData: (c) => data[c] };
    };
    const target = ctx.createGain();
    const hb = createCompactHeartbeatChain(ctx, target);
    expect(hb.input.outputs).toEqual([hb.level]);
    expect(hb.level.outputs).toEqual([target]);
    expect(hb.driveDb).toBe(COMPACT_HEARTBEAT.driveDb);
    expect(hb.profile).toBe("compact");
    // No real-time saturator any more: that is what turned the beat into a buzz.
    expect(reach(hb.input).some((n) => n.kind === "shaper" || n.kind === "compressor")).toBe(false);

    const sr = 8000;
    const original = new Float32Array(sr);
    for (let i = 0; i < 800; i++) original[i] = Math.sin((2 * Math.PI * 60 * i) / sr) * Math.exp(-i / 300);
    const source = { numberOfChannels: 1, length: sr, sampleRate: sr, getChannelData: () => original };
    const rebuilt = hb.bufferFor(source);
    expect(rebuilt.length).toBe(sr);
    expect(hb.bufferFor(source)).toBe(rebuilt); // built once
    expect(compactBeatBuffer(ctx, source)).toBe(rebuilt);
  });

  it("standard heartbeat is only a volume control: bell cut and level are prepared offline", () => {
    const ctx = new Ctx();
    const target = ctx.createGain();
    const hb = createHeartbeatChain(ctx, target);
    expect(hb.profile).toBe("standard");
    expect(hb.input.outputs).toEqual([hb.level]);
    expect(hb.level.outputs).toEqual([target]);
    expect(hb.driveDb).toBe(0);
    expect(reach(hb.input).some((n) => n.kind === "shaper" || n.kind === "compressor" || n.kind === "biquad")).toBe(false);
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
    sound.post = null;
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

  it("standard sends the stage output straight to the limiter input, with no tone chain", () => {
    const out = sound.outputNode();
    expect(out.outputs).toEqual([sound.post]);
    // No worklet support in this fake context: post goes straight to the speakers.
    expect(sound.post.outputs).toEqual([sound.ctx.destination]);
    expect(sound.heartbeatOutput()).toBe(sound.post);
  });

  it("switching profile re-routes the same output node, both ways", () => {
    const out = sound.outputNode();
    sound.setAudioConfig({ speakerProfile: "compact" });
    expect(sound.outputNode()).toBe(out);
    expect(out.outputs).toEqual([sound.master.input]);
    expect(reach(out)).toContain(sound.post);
    // The heartbeat is already finished for its profile: it skips the tone chain.
    expect(sound.heartbeatOutput()).toBe(sound.post);

    sound.setAudioConfig({ speakerProfile: "standard" });
    expect(out.outputs).toEqual([sound.post]);
    expect(sound.master).toBe(null);
  });

  it("loads the safety limiter worklet and puts it between post and the speakers", async () => {
    const ctx = new Ctx();
    let loaded;
    ctx.audioWorklet = { addModule: vi.fn(() => new Promise((resolve) => { loaded = resolve; })) };
    const created = [];
    vi.stubGlobal("AudioWorkletNode", class extends Node {
      constructor(context, name, options) { super("worklet", context); created.push({ name, options }); }
    });
    sound.ctx = ctx;
    sound.outputNode();
    expect(ctx.audioWorklet.addModule).toHaveBeenCalledTimes(1);
    expect(sound.post.outputs).toEqual([ctx.destination]); // until the worklet is ready
    loaded();
    await new Promise((r) => setTimeout(r, 0));
    expect(created[0].name).toBe("stage-limiter");
    expect(created[0].options.outputChannelCount).toEqual([2]);
    expect(sound.post.outputs).toEqual([sound.limiterNode]);
    expect(sound.limiterNode.outputs).toEqual([ctx.destination]);
    vi.unstubAllGlobals();
  });

  it("heartbeat focus halves everything but the heartbeat, and back", () => {
    sound.heartbeatFocus = false;
    const out = sound.outputNode();
    expect(out.gain.value).toBe(1);
    sound.setAudioConfig({ heartbeatFocus: true });
    expect(out.gain.value).toBe(0.5);
    expect(out.gain.ramps.at(-1)[1]).toBeCloseTo(0.3, 6); // a short ramp, never a jump
    // The heartbeat joins after the halved mix, so it keeps its full level.
    expect(sound.heartbeatOutput()).toBe(sound.post);
    expect(sound.post.gain.value).toBe(1);
    sound.setAudioConfig({ heartbeatFocus: false });
    expect(out.gain.value).toBe(1);
  });

  it("a stage that starts with heartbeat focus on builds its mix at half level", () => {
    sound.setAudioConfig({ heartbeatFocus: true });
    expect(sound.outputNode().gain.value).toBe(0.5);
    sound.setAudioConfig({ heartbeatFocus: false });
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
