import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sound } from "../src/fx/audio.js";
import { CEILING } from "../src/fx/stageLimiter.js";
import { music, INTRO_OUT_SEC, INTRO_IN_SEC } from "../src/fx/music.js";
import { mountCountdown } from "../src/show/countdown.js";
import { resolvePack } from "../src/theme/eventTypeRegistry.js";
import { resolveActiveTrack, themeIdForEventType } from "../src/show/musicLibrary.js";
import { PHASE } from "../src/show/stateMachine.js";

const scannedAudioManifest = JSON.parse(readFileSync(new URL("../public/audio-manifest.json", import.meta.url), "utf8"));
const newMusicThemes = [
  ["teachers-dance", "teachers"],
  ["retro-metro-dance", "retrometro"],
];

class FakeParam {
  constructor(value = 0) { this.value = value; this.events = []; }
  setValueAtTime(value, at) { this.value = value; this.events.push(["set", value, at]); return this; }
  linearRampToValueAtTime(value, at) { this.value = value; this.events.push(["ramp", value, at]); return this; }
  exponentialRampToValueAtTime(value) { this.value = value; return this; }
  cancelScheduledValues() { return this; }
}

class FakeNode {
  connect() { return this; }
  disconnect() {}
}

class FakeGain extends FakeNode {
  constructor() { super(); this.gain = new FakeParam(1); }
}

class FakeCompressor extends FakeNode {
  constructor() {
    super();
    this.threshold = new FakeParam();
    this.knee = new FakeParam();
    this.ratio = new FakeParam();
    this.attack = new FakeParam();
    this.release = new FakeParam();
  }
}

class FakeBuffer {
  constructor(duration = 10) { this.duration = duration; }
}

class FakeSource extends FakeNode {
  constructor() {
    super();
    this.buffer = null;
    this.playbackRate = new FakeParam(1);
    this.detune = new FakeParam(0);
    this.onended = null;
    this.started = null;
    this.stopped = null;
  }
  start(...args) { this.started = args; }
  stop(...args) { this.stopped = args; if (this.onended) this.onended(); }
}

class FakeDelay extends FakeNode {
  constructor(max) { super(); this.max = max; this.delayTime = new FakeParam(0); this.links = []; }
  connect(node) { this.links.push(node); return node; }
}

class FakeAudioContext {
  constructor() {
    this.state = "running";
    this.sampleRate = 44100;
    this.currentTime = 0;
    this.destination = new FakeNode();
    this.sources = [];
  }
  createGain() { return new FakeGain(); }
  createDelay(max) { this.delay = new FakeDelay(max); return this.delay; }
  createDynamicsCompressor() { return new FakeCompressor(); }
  createBufferSource() {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
  decodeAudioData() { return Promise.resolve(new FakeBuffer(10)); }
  resume() {}
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("ceremony audio cues", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
    sound.ctx = new FakeAudioContext();
    sound.muted = false;
    sound.cueBuffers.clear();
    sound.cueLoading.clear();
    sound.cueLimiter = null;
    sound.bangBus = null;
    sound.applauseBus = null;
    sound.heartbeatBus = null;
    sound.activeApplause = null;
    sound.applauseToken = 0;
    sound.heartbeatSource = null;
    sound.heartbeatGain = null;
    sound.heartbeatToken = 0;
    sound.heartbeatTimer = null;
    sound.bangVolume = 0.8;
    sound.bangMuted = false;
    sound.applauseVolume = 0.8;
    sound.applauseMuted = false;
    sound.heartbeatVolume = 0.8;
    sound.countdownVideoVolume = 1;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("trims the applause's lead-in silence and sets every cue to peak at -1 dBFS", () => {
    const rate = 1000;
    const data = new Float32Array(3000);
    for (let i = 1000; i < data.length; i++) data[i] = Math.sin(i) * 0.05;
    const buffer = { duration: 3, sampleRate: rate, length: data.length, numberOfChannels: 1, getChannelData: () => data };
    sound.ctx.createBuffer = (channelCount, length, sampleRate) => {
      const out = new Float32Array(length);
      return { length, sampleRate, numberOfChannels: channelCount, duration: length / sampleRate, getChannelData: () => out };
    };

    const prepared = sound.prepareCue("applause", buffer);
    expect(prepared.length).toBeLessThan(buffer.length);
    expect(prepared.sampleRate).toBe(rate);
    const out = prepared.getChannelData(0);
    const firstSound = out.findIndex((value) => Math.abs(value) > 0.004);
    expect(firstSound).toBeGreaterThanOrEqual(0);
    expect(firstSound).toBeLessThan(40);
    const peakOf = (samples) => samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    expect(peakOf(out)).toBeCloseTo(CEILING, 5);
    // Other cues keep their timing (no trim) but get the same full-level peak.
    const bang = sound.prepareCue("reveal_bang", buffer);
    expect(bang.length).toBe(buffer.length);
    expect(peakOf(bang.getChannelData(0))).toBeCloseTo(CEILING, 5);
    // A cue already at the ceiling is used as it is.
    const full = new Float32Array(100).map((_, i) => (i === 50 ? CEILING : 0));
    const ready = { duration: 0.1, sampleRate: rate, length: 100, numberOfChannels: 1, getChannelData: () => full };
    expect(sound.prepareCue("score_sound", ready)).toBe(ready);
  });

  it("plays one bang and the entire applause cue at the source speed", async () => {
    sound.playBang("judge");
    sound.playApplause();
    await flush();

    expect(sound.ctx.sources).toHaveLength(2);
    const bang = sound.ctx.sources[0];
    const applause = sound.ctx.sources[1];
    expect(bang.started).toHaveLength(2);
    expect(applause.started).toEqual([0]);
    expect(applause.playbackRate.value).toBe(1);
    expect(applause.detune.value).toBe(0);
    expect(applause.stopped).toBeNull();
    expect(sound.activeApplause.source).toBe(applause);
  });

  it("plays the operator's applause recording at the chosen speed", async () => {
    const load = vi.spyOn(sound, "loadCue");
    try {
      sound.setAudioConfig({ applauseTrack: "old", applauseSpeed: 0.8 });
      sound.playApplause();
      await flush();
      expect(load).toHaveBeenLastCalledWith("applause_old");
      expect(sound.activeApplause.source.playbackRate.value).toBe(0.8);

      // Unknown values fall back to the new recording at its own speed.
      sound.setAudioConfig({ applauseTrack: "louder", applauseSpeed: 0.5 });
      sound.playApplause();
      await flush();
      expect(load).toHaveBeenLastCalledWith("applause");
      expect(sound.activeApplause.source.playbackRate.value).toBe(1);
    } finally {
      sound.setAudioConfig({ applauseTrack: "new", applauseSpeed: 1 });
    }
  });

  it("plays the supplied total score sound from its swell, and the countdown burst from the final boom", async () => {
    const load = vi.spyOn(sound, "loadCue");
    sound.playBang("total");
    await flush();
    expect(load).toHaveBeenLastCalledWith("score_sound_total");
    expect(sound.ctx.sources).toHaveLength(1);
    expect(sound.ctx.sources[0].started[0]).toBe(0);
    expect(sound.ctx.sources[0].started[1]).toBeCloseTo(0.1, 2);

    sound.playBang("burst");
    await flush();
    expect(load).toHaveBeenLastCalledWith("reveal_bang_final");
    expect(sound.ctx.sources[1].started[1]).toBeCloseTo(2.45, 2);
    load.mockRestore();
  });

  it("starts the full first riser before resolving the visual cue", async () => {
    let decode;
    sound.ctx.decodeAudioData = () => new Promise((resolve) => { decode = resolve; });
    let ready = false;
    const started = sound.playBang("start").then(() => { ready = true; });
    await flush();
    expect(ready).toBe(false);
    expect(sound.ctx.sources).toHaveLength(0);
    decode(new FakeBuffer(8.25));
    await started;
    expect(ready).toBe(true);
    expect(sound.ctx.sources[0].started).toEqual([0, 0]);
    expect(sound.ctx.sources[0].playbackRate.value).toBe(1);
    expect(sound.ctx.sources[0].detune.value).toBe(0);
  });

  it("plays the supplied score sound for each judge from its swish, at the source speed", async () => {
    const load = vi.spyOn(sound, "loadCue");
    await sound.playBang("judge");
    expect(load).toHaveBeenLastCalledWith("score_sound");
    load.mockRestore();
    expect(sound.ctx.sources[0].started[0]).toBe(0);
    expect(sound.ctx.sources[0].started[1]).toBeCloseTo(0.2, 2);
    expect(sound.ctx.sources[0].playbackRate.value).toBe(1);
    expect(sound.ctx.sources[0].detune.value).toBe(0);
  });

  it("does not play loaded or fallback bangs after a reveal becomes stale", async () => {
    const riser = vi.spyOn(sound, "playRevealRiser").mockImplementation(() => {});
    const hit = vi.spyOn(sound, "playRevealHit").mockImplementation(() => {});
    for (const kind of ["start", "judge", "total"]) {
      for (const buffer of [new FakeBuffer(10), null]) {
        let complete;
        let current = true;
        const load = vi.spyOn(sound, "loadCue").mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
        const cue = sound.playBang(kind, { isCurrent: () => current });
        current = false;
        complete(buffer);
        await cue;
        expect(sound.ctx.sources).toHaveLength(0);
        expect(riser).not.toHaveBeenCalled();
        expect(hit).not.toHaveBeenCalled();
        load.mockRestore();
      }
    }
  });

  it("requests a first-score impact when the supplied riser fails to load", async () => {
    vi.spyOn(sound, "loadCue").mockResolvedValue(null);
    const riser = vi.spyOn(sound, "playRevealRiser").mockImplementation(() => {});
    const hit = vi.spyOn(sound, "playRevealHit").mockImplementation(() => {});
    expect(await sound.playBang("start")).toBe(true);
    expect(riser).toHaveBeenCalledWith(1.85);
    expect(hit).not.toHaveBeenCalled();
    await sound.playBang("judge");
    expect(hit).toHaveBeenCalledWith(1);
  });

  it("can fade out the original applause when leaving the score screen", async () => {
    sound.playApplause();
    await flush();
    const source = sound.activeApplause.source;
    sound.ctx.currentTime = 2;
    sound.stopApplause(0.3);
    expect(source.stopped[0]).toBeCloseTo(2.35, 2);
    expect(sound.activeApplause).toBeNull();
  });

  it("notifies music only after the applause source actually starts", async () => {
    let complete;
    vi.spyOn(sound, "loadCue").mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    const onStarted = vi.fn(() => expect(sound.activeApplause.source.started).toEqual([0]));
    sound.playApplause({ onStarted });
    expect(onStarted).not.toHaveBeenCalled();
    complete(new FakeBuffer(9.8));
    await flush();
    expect(onStarted).toHaveBeenCalledOnce();
  });

  it("does not resume music for cancelled or muted applause", async () => {
    for (const cancel of [() => sound.stopApplause(), () => { sound.applauseMuted = true; }]) {
      let complete;
      sound.applauseMuted = false;
      vi.spyOn(sound, "loadCue").mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
      const onStarted = vi.fn();
      sound.playApplause({ onStarted });
      cancel();
      complete(new FakeBuffer(9.8));
      await flush();
      expect(onStarted).not.toHaveBeenCalled();
      expect(sound.ctx.sources).toHaveLength(0);
    }
  });

  it("notifies music when fallback applause begins", async () => {
    vi.spyOn(sound, "loadCue").mockResolvedValue(null);
    const fallback = vi.spyOn(sound, "playSynthApplause").mockImplementation(() => {});
    const onStarted = vi.fn();
    sound.playApplause({ onStarted });
    await flush();
    expect(fallback).toHaveBeenCalledOnce();
    expect(onStarted).toHaveBeenCalledOnce();
  });

  it("stays silent when bang or applause is muted", async () => {
    sound.bangMuted = true;
    sound.applauseMuted = true;
    sound.playBang("judge");
    sound.playApplause();
    await flush();

    expect(sound.ctx.sources).toHaveLength(0);
  });

  it("clamps cue settings and applies them to a live bus", async () => {
    sound.playBang("judge");
    await flush();

    sound.setAudioConfig({
      bangVolume: 2,
      bangMuted: true,
      applauseVolume: -1,
      heartbeatVolume: "loud",
      countdownVideoVolume: 0.4,
    });

    expect(sound.bangVolume).toBe(1);
    expect(sound.applauseVolume).toBe(0);
    expect(sound.heartbeatVolume).toBe(0.8);
    expect(sound.countdownVideoVolume).toBe(0.4);
    expect(sound.bangBus.gain.value).toBe(0);
  });

  it("includes loading time when seeking the heartbeat", async () => {
    let complete;
    vi.spyOn(sound, "loadCue").mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    const started = sound.startCountdownHeartbeat({ elapsedSec: 2.5 });
    clock.mockReturnValue(1500);
    complete(new FakeBuffer(10));
    await started;
    await flush();
    expect(sound.ctx.sources[0].started[1]).toBeCloseTo(3, 2);
  });

  it("does not start a late heartbeat after it has been stopped", async () => {
    let complete;
    vi.spyOn(sound, "loadCue").mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    const started = sound.startCountdownHeartbeat();
    sound.stopCountdownHeartbeat();
    complete(new FakeBuffer(10));
    await started;
    await flush();
    expect(sound.ctx.sources).toHaveLength(0);
  });

  it("fits the heartbeat ramp to seven seconds and seeks the scaled offset", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    let complete;
    vi.spyOn(sound, "loadCue").mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    const started = sound.startCountdownHeartbeat({ elapsedSec: 2, durationSec: 7 });
    clock.mockReturnValue(1500);
    complete(new FakeBuffer(10));
    await started;
    expect(sound.ctx.sources[0].playbackRate.value).toBeCloseTo(10 / 7);
    expect(sound.ctx.sources[0].started[1]).toBeCloseTo(2.5 * 10 / 7);
    sound.stopCountdownHeartbeat();
  });

  it("does not start a heartbeat after the seven-second clock has expired", async () => {
    vi.spyOn(sound, "loadCue").mockResolvedValue(new FakeBuffer(10));
    await sound.startCountdownHeartbeat({ elapsedSec: 7, durationSec: 7 });
    expect(sound.ctx.sources).toHaveLength(0);
  });

  it("keeps heartbeat and reveal buses separate from countdown music mute", () => {
    const video = { dataset: { audioMode: "video" }, muted: false, volume: 1 };
    vi.stubGlobal("document", { querySelectorAll: () => [video] });
    sound.ensureCueBuses();
    sound.setAudioConfig({ musicMuted: true, countdownVideoVolume: 0.4 });
    expect(video.muted).toBe(true);
    expect(video.volume).toBe(0);
    expect(sound.heartbeatBus.gain.value).toBe(0.8);
    expect(sound.bangBus.gain.value).toBe(0.8);
    sound.setAudioConfig({ musicMuted: false });
    expect(video.muted).toBe(false);
    expect(video.volume).toBe(0.4);
  });

  it("seeks the heartbeat to the countdown clock and stops it cleanly", async () => {
    sound.startCountdownHeartbeat({ elapsedSec: 2.5 });
    await flush();

    expect(sound.ctx.sources).toHaveLength(1);
    const heartbeat = sound.ctx.sources[0];
    expect(heartbeat.started[1]).toBeCloseTo(2.5, 2);

    sound.stopCountdownHeartbeat(0.15);
    expect(heartbeat.stopped).not.toBeNull();
  });
});

describe("countdown audio unlock", () => {
  afterEach(() => vi.restoreAllMocks());

  it("never layers a heartbeat under the countdown film", () => {
    sound.heartbeatSource = null;
    sound.heartbeatSynthActive = false;
    const heartbeat = vi.spyOn(sound, "startCountdownHeartbeat").mockResolvedValue(false);
    vi.spyOn(sound, "stopCountdownHeartbeat").mockImplementation(() => {});
    vi.spyOn(sound, "stopCountdownBgm").mockImplementation(() => {});
    const video = {
      dataset: {}, duration: 15, currentTime: 0,
      play: vi.fn(() => Promise.resolve()), pause: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    };
    const container = { innerHTML: "", querySelector: (selector) => selector === ".countdown-video" ? video : null };
    const countdown = mountCountdown(container, {});
    try {
      expect(heartbeat).not.toHaveBeenCalled();
      countdown.retryPlayback();
      expect(heartbeat).not.toHaveBeenCalled();
      countdown.setPaused(true);
      countdown.retryPlayback();
      expect(heartbeat).not.toHaveBeenCalled();
    } finally {
      countdown.destroy();
    }
  });
});

describe("stage music choreography", () => {
  const royal = "/assets/audio/royal_loop.ogg";
  const classical = "/assets/audio/classical_loop.ogg";

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
    sound.ctx = new FakeAudioContext();
    Object.assign(music, {
      gain: null, trackGainNode: null, source: null, sourceNode: null, extraSources: new Set(),
      buffer: new FakeBuffer(40), bufferUrl: royal, cache: new Map(),
      track: royal, settings: null, loopKey: "", trackGainValue: 1,
      phase: null, volume: 1, muted: false, ducked: false,
      silent: false, countdownMode: "original",
      unlocked: true, loading: null, starting: null, restartTimer: null, loopTimer: null,
      previewing: false, previewSource: null, previewNode: null,
    });
  });

  afterEach(() => {
    music.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("hands standby over to a team's prefetched intro music: 0.6 s out, then a smooth 2 s fade in", async () => {
    music.setScene(PHASE.STANDBY, royal);
    await vi.advanceTimersByTimeAsync(2000);
    await music.play();
    expect(music.source).toBeTruthy();
    music.prefetch(classical);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(music.cache.has(classical)).toBe(true);

    music.setScene(PHASE.INTRO, classical);
    expect(music.gain.gain.events.at(-1)).toEqual(["ramp", 0, INTRO_OUT_SEC]);   // standby leaves
    await vi.advanceTimersByTimeAsync(INTRO_OUT_SEC * 1000 + 100);
    expect(music.bufferUrl).toBe(classical);
    expect(music.source).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);   // the prefetch's decode is reused

    // The intro music rises from silence along an S-curve: slow start, gentle landing, 2 s.
    const events = music.gain.gain.events;
    const start = events.findLastIndex((event) => event[0] === "set" && event[1] === 0);
    const ramp = events.slice(start + 1).filter((event) => event[0] === "ramp");
    expect(ramp.length).toBeGreaterThan(10);
    expect(ramp.at(-1)).toEqual(["ramp", 1, expect.closeTo(INTRO_IN_SEC, 5)]);
    expect(ramp[0][1]).toBeLessThan(0.02);                    // barely audible at first
    const half = ramp.find((event) => event[2] >= INTRO_IN_SEC / 2 - 1e-9);
    expect(half[1]).toBeCloseTo(0.5, 5);                       // halfway at half time
    for (let i = 1; i < ramp.length; i++) expect(ramp[i][1]).toBeGreaterThanOrEqual(ramp[i - 1][1]);
  });

  it("keeps the smooth intro fade-in going when a show update re-applies the level mid-fade", () => {
    music.phase = PHASE.INTRO;
    music.unlocked = true;
    music.silent = false;
    vi.spyOn(music, "isActiveScene").mockReturnValue(true);
    const gain = music.ensureGain();
    gain.gain.value = 0;
    music.applyLevel(INTRO_IN_SEC, { smooth: true });
    expect(music.smoothUntil).toBeCloseTo(music.ctx.currentTime + INTRO_IN_SEC, 5);
    gain.gain.value = 0.3;          // part-way up
    gain.gain.events.length = 0;
    music.applyLevel(0.15);         // what every show update does
    const ramp = gain.gain.events.filter((event) => event[0] === "ramp");
    expect(ramp.length).toBeGreaterThan(10);                   // still the smooth curve...
    expect(ramp.at(-1)[2]).toBeCloseTo(music.ctx.currentTime + INTRO_IN_SEC, 5); // ...to the same end
  });

  it.each(newMusicThemes)("plays the scanned theme music for %s", async (eventTypeId, themeId) => {
    const pack = resolvePack({ id: eventTypeId, pack: { theme: themeId } });
    const mappedTheme = themeIdForEventType(scannedAudioManifest, eventTypeId);
    expect(mappedTheme).toBe(themeId);
    const track = resolveActiveTrack(scannedAudioManifest, {}, mappedTheme);
    expect(track.theme).toBe(themeId);
    expect(track.path).toBe(`/audio/themes/${themeId}/${track.fileName}`);
    expect(pack.audio.track).toBe(royal);

    music.buffer = null;
    music.bufferUrl = null;
    music.setScene(PHASE.INTRO, track.path);
    await music.play();
    expect(music.track).toBe(track.path);
    expect(music.bufferUrl).toBe(track.path);
    expect(music.source.loop).toBe(true);
    expect(music.source.playbackRate.value).toBe(1);
    expect(music.source.started).toEqual([0]);
    expect(music.targetLevel()).toBe(1);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(track.path, { cache: "force-cache" });
  });

  it.each(newMusicThemes)("keeps %s on the current phase rules: silent from the countdown on, applause alone after the reveal", async (eventTypeId, themeId) => {
    const pack = resolvePack({ id: eventTypeId, pack: { theme: themeId } });
    music.setScene(PHASE.INTRO, pack.audio.track);
    await music.play();
    expect(music.targetLevel()).toBe(1);
    const intro = music.source;

    // Removed phases remain saved-state aliases, not new live show phases.
    expect(PHASE.PERFORMANCE).toBeUndefined();
    expect(PHASE.JUDGING).toBeUndefined();
    for (const legacy of ["JUDGING", "PERFORMANCE"]) {
      music.setScene(legacy, pack.audio.track);
      expect(music.phase).toBe(PHASE.INTRO);
      expect(music.source).toBe(intro);
      expect(music.targetLevel()).toBe(1);
    }

    music.setScene(PHASE.SCORE_COUNTDOWN, pack.audio.track);
    expect(music.targetLevel()).toBe(0);
    music.setScene(PHASE.SCORE_REVEAL, pack.audio.track);
    expect(music.targetLevel()).toBe(0);

    // The applause starts and the theme music stays off: only the applause is heard.
    let complete;
    vi.spyOn(sound, "loadCue").mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    Object.assign(sound, { muted: false, applauseMuted: false, applauseBus: null, activeApplause: null });
    const onStarted = vi.fn(() => expect(sound.activeApplause.source.started).toEqual([0]));
    sound.playApplause({ onStarted });
    complete(new FakeBuffer(10));
    await vi.advanceTimersByTimeAsync(0);
    expect(onStarted).toHaveBeenCalledOnce();
    expect(music.targetLevel()).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(music.targetLevel()).toBe(0);
    sound.stopApplause(0);

    music.setScene(PHASE.STANDBY, pack.audio.track);
    await vi.advanceTimersByTimeAsync(1600);
    await music.play();
    expect(music.track).toBe(royal);
    expect(music.bufferUrl).toBe(royal);
    expect(music.targetLevel()).toBe(1);
  });

  it.each(newMusicThemes)("retains the engine's 25 percent ducked gain ceiling for %s", async (eventTypeId, themeId) => {
    const pack = resolvePack({ id: eventTypeId, pack: { theme: themeId } });
    music.setScene(PHASE.INTRO, pack.audio.track);
    await music.play();
    // Current countdown films are silent; this covers the retained gain rule only.
    music.ducked = true;
    expect(music.targetLevel()).toBe(0.25);
    music.setVolume(0.1);
    expect(music.targetLevel()).toBe(0.1);
    music.setMuted(true);
    expect(music.targetLevel()).toBe(0);
  });

  it("cuts the music in 0.3 s when the countdown starts, so the intro song never rides under its first beats", async () => {
    music.setScene("INTRO", royal);
    await music.play();
    music.setScene("SCORE_COUNTDOWN", royal);
    expect(music.targetLevel()).toBe(0);
    expect(music.gain.gain.events.at(-1)).toEqual(["ramp", 0, 0.3]);
    // Entering the next quiet screen changes nothing further; no new loop is started for it.
    music.setScene("SCORE_REVEAL", royal);
    expect(music.targetLevel()).toBe(0);
    expect(sound.ctx.sources).toHaveLength(1);
    // Coming back for the next team keeps the usual slow fade-in.
    music.setScene("STANDBY", royal);
    await vi.advanceTimersByTimeAsync(1700);
    await music.play();
    expect(music.targetLevel()).toBe(1);
  });

  it("keeps the theme music off for the whole score reveal, applause or not", async () => {
    music.setScene("INTRO", royal);
    await music.play();
    music.setScene("SCORE_REVEAL", royal);
    expect(music.targetLevel()).toBe(0);
    expect(music).not.toHaveProperty("resumeForApplause");
    await vi.advanceTimersByTimeAsync(10000);
    expect(music.targetLevel()).toBe(0);
    music.setScene("SCORE_REVEAL", royal);
    expect(music.targetLevel()).toBe(0);
  });

  it("keeps volume and mute changes silent through the reveal and honors their levels afterwards", async () => {
    music.setScene("SCORE_REVEAL", royal);
    await music.play();
    music.setVolume(0.35);
    music.setMuted(true);
    music.setMuted(false);
    expect(music.targetLevel()).toBe(0);
    music.setScene("STANDBY", royal);
    expect(music.targetLevel()).toBe(0.35);
  });

  it("changes standby volume and mute without restarting or overlapping loops", async () => {
    music.setScene("STANDBY", classical);
    await music.play();
    const source = music.source;
    music.setVolume(0.35);
    music.setScene("STANDBY", classical);
    expect(music.source).toBe(source);
    expect(music.restartTimer).toBeNull();
    expect(music.targetLevel()).toBe(0.35);
    music.setMuted(true);
    music.setScene("STANDBY", classical);
    expect(music.source).toBe(source);
    expect(music.targetLevel()).toBe(0);
    expect(music.gain.gain.events.at(-1)).toEqual(["ramp", 0, 0.15]);
    music.setMuted(false);
    music.setScene("STANDBY", classical);
    expect(music.source).toBe(source);
    expect(music.targetLevel()).toBe(0.35);
    expect(sound.ctx.sources).toHaveLength(1);
  });

  it("fades classical music out and uses only the default track on every standby", async () => {
    music.setScene("INTRO", classical);
    await music.play();
    expect(music.track).toBe(classical);
    const themed = music.source;
    music.setScene("STANDBY", classical);
    expect(music.track).toBe(royal);
    expect(themed.stopped[0]).toBeCloseTo(1.55);
    await vi.advanceTimersByTimeAsync(1600);
    await music.play();
    expect(music.bufferUrl).toBe(royal);
    expect(music.source).not.toBe(themed);
    expect(fetch).toHaveBeenCalledWith(royal, { cache: "force-cache" });
  });

  it("uses the folk loop only for INTRO and the default elsewhere", async () => {
    const folk = "/assets/audio/folk_loop.mp3";
    music.setScene("INTRO", folk);
    await music.play();
    expect(music.track).toBe(folk);
    expect(music.source.playbackRate.value).toBe(1);
    const intro = music.source;
    music.setScene("SCORE_COUNTDOWN", folk);
    expect(music.track).toBe(royal);
    expect(music.targetLevel()).toBe(0);
    // The folk intro loop is cut in 0.3 s (0.35 with the stop margin), not 1.5 s.
    expect(intro.stopped[0]).toBeCloseTo(0.35);
    music.setScene("STANDBY", folk);
    await music.play();
    expect(music.bufferUrl).toBe(royal);
    expect(music.targetLevel()).toBe(1);
    for (const phase of ["SCORE_COUNTDOWN", "SCORE_REVEAL", "STANDBY"]) {
      music.setScene(phase, folk);
      expect(music.track).toBe(royal);
    }
    music.setScene("SCORE_REVEAL", folk);
    expect(music.targetLevel()).toBe(0);
    expect(music.track).toBe(royal);
    music.setScene("INTRO", folk);
    await vi.advanceTimersByTimeAsync(1600);
    await music.play();
    expect(music.bufferUrl).toBe(folk);
    music.setScene("STANDBY", folk);
    expect(music.track).toBe(royal);
    await vi.advanceTimersByTimeAsync(1600);
    await music.play();
    expect(music.bufferUrl).toBe(royal);
    music.setScene("INTRO", classical);
    expect(music.track).toBe(classical);
  });

  it("discards a late folk decode after leaving INTRO", async () => {
    const folk = "/assets/audio/folk_loop.mp3";
    const oldBuffer = new FakeBuffer(7.61);
    const defaultBuffer = new FakeBuffer(40);
    let complete;
    let decodes = 0;
    sound.ctx.decodeAudioData = () => ++decodes === 1
      ? new Promise((resolve) => { complete = resolve; })
      : Promise.resolve(defaultBuffer);
    music.setScene("INTRO", folk);
    await Promise.resolve();
    await Promise.resolve();
    music.setScene("STANDBY", folk);
    complete(oldBuffer);
    await music.play();
    expect(music.bufferUrl).toBe(royal);
    expect(music.source.buffer).toBe(defaultBuffer);
    expect(sound.ctx.sources.every((source) => source.buffer !== oldBuffer)).toBe(true);
  });

  it("discards a late theme decode when the screen has switched to standby", async () => {
    const oldBuffer = new FakeBuffer(30);
    const defaultBuffer = new FakeBuffer(40);
    let complete;
    let decodes = 0;
    sound.ctx.decodeAudioData = () => ++decodes === 1
      ? new Promise((resolve) => { complete = resolve; })
      : Promise.resolve(defaultBuffer);
    music.setScene("INTRO", classical);
    await Promise.resolve();
    await Promise.resolve();
    music.setScene("STANDBY", classical);
    complete(oldBuffer);
    await music.play();
    expect(music.bufferUrl).toBe(royal);
    expect(music.source.buffer).toBe(defaultBuffer);
    expect(sound.ctx.sources.every((source) => source.buffer !== oldBuffer)).toBe(true);
  });

  it("caches the default track even when its MP3 fallback is used", async () => {
    music.buffer = null;
    music.bufferUrl = null;
    fetch.mockImplementation(async (url) => ({ ok: url.endsWith(".mp3"), arrayBuffer: async () => new ArrayBuffer(8) }));
    expect(await music.prepare()).toBe(true);
    expect(await music.prepare()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(music.bufferUrl).toBe(royal);
  });

  it("keeps countdown and reveal music silent", async () => {
    music.setScene("SCORE_COUNTDOWN", royal);
    await music.play();
    expect(music.targetLevel()).toBe(0);
    music.setScene("SCORE_REVEAL", royal);
    expect(music.targetLevel()).toBe(0);
    music.setScene("INTRO", royal);
    expect(music.targetLevel()).toBeGreaterThan(0);
  });

  it("applies the library loudness gain and seamless loop points", async () => {
    const track = "/audio/themes/folk/folk_loop.ogg";
    music.setScene("INTRO", track, {
      gain: 0.5,
      settings: { name: "Folk", trimDb: 0, loopMode: "seamless", crossfadeSec: 3, loopStartSec: 2, loopEndSec: 8 },
    });
    await music.play();
    expect(music.track).toBe(track);
    expect(music.trackGainNode.gain.value).toBe(0.5);
    expect(music.source.loop).toBe(true);
    expect(music.source.loopStart).toBe(2);
    expect(music.source.loopEnd).toBe(8);
  });

  it("schedules an overlapping source for crossfade loops", async () => {
    const track = "/audio/themes/semiclassical/classical_loop.ogg";
    music.setScene("INTRO", track, {
      settings: { name: "Classical", trimDb: 0, loopMode: "crossfade", crossfadeSec: 2, loopStartSec: 2, loopEndSec: 12 },
    });
    await music.play();
    expect(sound.ctx.sources).toHaveLength(1);
    expect(music.source.loop).toBeFalsy();

    await vi.advanceTimersByTimeAsync(10000);
    expect(sound.ctx.sources).toHaveLength(2);
    expect(sound.ctx.sources[1].started).toEqual([0, 2]);
  });

  it("loops a stage preview and restores the show track afterwards", async () => {
    music.setScene("STANDBY", "/audio/themes/standby/royal_loop.ogg", {
      settings: { name: "Royal", trimDb: 0, loopMode: "seamless", crossfadeSec: 3, loopStartSec: 0, loopEndSec: null },
    });
    await music.play();
    const showSource = music.source;

    expect(await music.previewStart("/audio/themes/folk/folk_loop.ogg", { gain: 0.7 })).toBe(true);
    expect(music.previewing).toBe(true);
    expect(music.previewSource.loop).toBe(true);
    expect(music.previewNode.gain.value).toBeCloseTo(0.7);
    expect(showSource.stopped).not.toBeNull();

    music.previewStop();
    expect(music.previewing).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(music.source).toBeTruthy();
  });

  it("loops a very short track without scheduling a crossfade", async () => {
    sound.ctx.decodeAudioData = () => Promise.resolve(new FakeBuffer(0.5));
    music.setScene("INTRO", "/audio/themes/folk/tiny.ogg", {
      settings: { name: "Tiny", loopMode: "crossfade", crossfadeSec: 3, loopStartSec: 0, loopEndSec: null },
    });
    await music.play();
    expect(music.buffer.duration).toBe(0.5);
    expect(music.source.loop).toBe(true);
    expect(music.source.loopEnd).toBeUndefined();
    expect(music.loopTimer).toBeNull();
  });

  it("keeps a very long track's loop points inside the buffer", async () => {
    sound.ctx.decodeAudioData = () => Promise.resolve(new FakeBuffer(7200));
    music.setScene("INTRO", "/audio/themes/folk/long.ogg", {
      settings: { name: "Long", loopMode: "seamless", crossfadeSec: 3, loopStartSec: 60, loopEndSec: 99999 },
    });
    await music.play();
    expect(music.source.loop).toBe(true);
    expect(music.source.loopStart).toBe(60);
    expect(music.source.loopEnd).toBeUndefined();
  });

  it("schedules the crossfade of a long track at its loop end", async () => {
    sound.ctx.decodeAudioData = () => Promise.resolve(new FakeBuffer(3600));
    music.setScene("INTRO", "/audio/themes/folk/long-crossfade.ogg", {
      settings: { name: "Long", loopMode: "crossfade", crossfadeSec: 4, loopStartSec: 0, loopEndSec: null },
    });
    await music.play();
    expect(sound.ctx.sources).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3596000);
    expect(sound.ctx.sources).toHaveLength(2);
    expect(sound.ctx.sources[1].started).toEqual([0, 0]);
  });

  it("stops safely when the selected track file is missing", async () => {
    music.setScene("STANDBY", royal, {
      settings: { name: "Royal", loopMode: "seamless", crossfadeSec: 3, loopStartSec: 0, loopEndSec: null },
    });
    await music.play();
    fetch.mockImplementation(async () => ({ ok: false }));
    music.setScene("INTRO", "/audio/themes/folk/missing.ogg", { settings: { loopMode: "seamless" } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(music.source).toBeNull();
    expect(music.bufferUrl).toBeNull();
  });

  it("restores the show track when a preview file is missing", async () => {
    music.setScene("STANDBY", royal, {
      settings: { name: "Royal", loopMode: "seamless", crossfadeSec: 3, loopStartSec: 0, loopEndSec: null },
    });
    await music.play();
    fetch.mockImplementation(async () => ({ ok: false }));
    expect(await music.previewStart("/audio/themes/folk/missing.ogg", { gain: 1 })).toBe(false);
    expect(music.previewing).toBe(false);
    expect(music.previewSource).toBeNull();
    await vi.advanceTimersByTimeAsync(10);
    expect(music.source).toBeTruthy();
  });
});

describe("selected countdown fallback audio", () => {
  let created;
  let playResult;
  beforeEach(() => {
    vi.useFakeTimers();
    created = [];
    playResult = Promise.resolve();
    vi.stubGlobal("window", {});
    vi.stubGlobal("Audio", class {
      constructor(src) {
        this.src = src;
        this.duration = 7;
        this.readyState = 1;
        this.currentTime = 0;
        this.listeners = new Map();
        this.pause = vi.fn();
        this.play = vi.fn(() => playResult);
        created.push(this);
      }
      addEventListener(name, callback) { this.listeners.set(name, callback); }
    });
    vi.spyOn(sound, "init").mockImplementation(() => {});
    vi.spyOn(sound, "startSynthCountdownBgm").mockImplementation(() => {});
    vi.spyOn(sound, "stopSynthCountdownBgm").mockImplementation(() => {});
    sound.countdownAudio = null;
    sound.countdownSourceUrl = "/assets/countdown-video-1.mp4";
    sound.countdownIsPlaying = false;
    sound.countdownToken = 0;
    sound.muted = false;
  });
  afterEach(() => {
    sound.stopCountdownBgm(0.1);
    vi.clearAllTimers();
    sound.countdownFadeInterval = null;
    sound.countdownAudio = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(["video-1", "video-2"])("uses %s audio at normal speed and the remaining clock offset", (id) => {
    const sourceUrl = `/assets/countdown-${id}.mp4`;
    sound.startCountdownBgm({ sourceUrl, elapsedSec: 3 });
    expect(created[0].src).toBe(sourceUrl);
    expect(created[0].playbackRate).toBe(1);
    expect(created[0].currentTime).toBe(3);
  });

  it("seeks after metadata arrives without losing loading time", () => {
    sound.startCountdownBgm();
    sound.stopCountdownBgm(0.1);
    created[0].readyState = 0;
    sound.startCountdownBgm({ elapsedSec: 2 });
    vi.advanceTimersByTime(500);
    created[0].listeners.get("loadedmetadata")();
    expect(created[0].currentTime).toBe(2.5);
  });

  it("does not resurrect synth audio from a rejected promise after stopping", async () => {
    let reject;
    playResult = new Promise((_, fail) => { reject = fail; });
    sound.startCountdownBgm();
    sound.stopCountdownBgm(0.1);
    reject(new Error("late rejection"));
    await Promise.resolve();
    await Promise.resolve();
    expect(sound.startSynthCountdownBgm).not.toHaveBeenCalled();
  });

  it("does not let an old film's rejection affect a newer countdown", async () => {
    let reject;
    playResult = new Promise((_, fail) => { reject = fail; });
    sound.startCountdownBgm();
    sound.stopCountdownBgm(0.1);
    playResult = Promise.resolve();
    sound.startCountdownBgm({ sourceUrl: "/assets/countdown-video-2.mp4" });
    reject(new Error("old rejection"));
    await Promise.resolve();
    await Promise.resolve();
    expect(created).toHaveLength(2);
    expect(sound.startSynthCountdownBgm).not.toHaveBeenCalled();
    expect(sound.countdownIsPlaying).toBe(true);
  });

  it("falls back to synth only while the countdown is active", async () => {
    playResult = Promise.reject(new Error("missing file"));
    sound.startCountdownBgm();
    await Promise.resolve();
    await Promise.resolve();
    expect(sound.startSynthCountdownBgm).toHaveBeenCalledOnce();
  });
});

describe("audio delay (sound held back to meet a late picture)", async () => {
  const { normalizeAudioDelay, AUDIO_DELAY_MAX_MS } = await import("../src/show/audioConfig.js");

  it("accepts 0-500 ms in 10 ms steps", () => {
    expect(normalizeAudioDelay(0)).toBe(0);
    expect(normalizeAudioDelay(123)).toBe(120);
    expect(normalizeAudioDelay(126)).toBe(130);
    expect(normalizeAudioDelay(9999)).toBe(AUDIO_DELAY_MAX_MS);
    expect(normalizeAudioDelay(-40)).toBe(0);
    expect(normalizeAudioDelay("late")).toBe(0);
  });

  it("puts one delay before the speakers and glides it to a new setting", () => {
    const saved = { ctx: sound.ctx, output: sound.output, outputCtx: sound.outputCtx, post: sound.post, delayNode: sound.delayNode, delay: sound.audioDelayMs };
    try {
      sound.ctx = new FakeAudioContext();
      sound.output = null;
      sound.audioDelayMs = 0;
      sound.setAudioConfig({ audioDelayMs: 200 });
      expect(sound.audioDelayMs).toBe(200);
      sound.outputNode();
      const delay = sound.ctx.delay;
      expect(delay.max).toBeGreaterThanOrEqual(AUDIO_DELAY_MAX_MS / 1000);
      expect(delay.delayTime.value).toBe(0.2);
      expect(delay.links).toEqual([sound.ctx.destination]);     // delay -> speakers
      sound.setAudioConfig({ audioDelayMs: 80 });
      expect(delay.delayTime.events.at(-1)).toEqual(["ramp", 0.08, 0.15]);
    } finally {
      Object.assign(sound, { ctx: saved.ctx, output: saved.output, outputCtx: saved.outputCtx, post: saved.post, delayNode: saved.delayNode, audioDelayMs: saved.delay });
    }
  });
});
