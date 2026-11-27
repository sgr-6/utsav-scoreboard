import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PHASE } from "../src/show/stateMachine.js";
import { createStage, createStageTimeline } from "../src/stage/stage.js";
import { renderCinematicIntro } from "../src/stage/cinematic.js";
import { music } from "../src/fx/music.js";
import { createCountdownScene, loadCueHeartbeat } from "../src/stage/countdownScene.js";
import { STICKER_THEMES, loadStickerManifest, normalizeStickers, renderIntroStickers } from "../src/stage/stickers.js";

vi.mock("../src/stage/stickers.js", async (importOriginal) => ({
  ...await importOriginal(), loadStickerManifest: vi.fn(),
}));

vi.mock("../src/fx/music.js", () => ({ music: {
  setScene: vi.fn(), previewStop: vi.fn(), dispose: vi.fn(), setTransitionHold: vi.fn(),
} }));
vi.mock("../src/show/musicLibrary.js", async (importOriginal) => ({
  ...await importOriginal(), loadManifest: vi.fn(async () => null),
}));
vi.mock("../src/stage/countdownScene.js", () => ({
  loadCueHeartbeat: vi.fn(async () => null),
  createCountdownScene: vi.fn(() => ({ start: vi.fn(async () => true), setPaused: vi.fn(), reveal: vi.fn(), abort: vi.fn(), fadeTo: vi.fn(), destroy: vi.fn(), retryPlayback: vi.fn(), retime: vi.fn(), isActive: vi.fn(() => true) })),
}));

// Focused stage-host double; no browser/server, external assets or DOM dependency.
class Element {
  constructor(className = "") {
    this.className = className;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.lookup = {};
    this.offsetWidth = 200;
    this.offsetHeight = 100;
    this.clientHeight = 400;
    this.classes = new Set(className.split(" ").filter(Boolean));
    this.classList = {
      add: (...names) => names.forEach((name) => this.classes.add(name)),
      remove: (...names) => names.forEach((name) => this.classes.delete(name)),
      contains: (name) => this.classes.has(name),
      toggle: (name, force) => { if (force ?? !this.classes.has(name)) this.classes.add(name); else this.classes.delete(name); },
    };
    const styles = new Map();
    this.style = { setProperty: (key, value) => styles.set(key, value), getPropertyValue: (key) => styles.get(key) || "" };
    this.animations = [];
  }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.append(child); }
  remove() { this.removed = true; }
  setAttribute(key, value) { this.attributes[key] = value; }
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
  play() { return Promise.resolve(); }
  pause() {}
  load() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 100 }; }
  animate() {
    const animation = { playState: "running", pause: vi.fn(() => { animation.playState = "paused"; }), play: vi.fn(() => { animation.playState = "running"; }), cancel: vi.fn(() => { animation.playState = "idle"; }) };
    this.animations.push(animation);
    return animation;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    if (selector === ".lb-page.is-current") return (this.lookup[".lb-page"] || []).filter((node) => node.classes.has("is-current"));
    if (selector === ".sr-card, .sr-total") return [...this.querySelectorAll(".sr-card"), ...this.querySelectorAll(".sr-total")];
    if (this.lookup[selector]) return this.lookup[selector];
    return this.children.flatMap((child) => child.querySelectorAll(selector));
  }
  get innerHTML() { return this.html || ""; }
  set innerHTML(html) {
    this.html = html;
    this.lookup = {};
    this.children = [];
    if (html.includes('class="intro-sticker-stage"')) {
      const host = new Element("intro-sticker-stage");
      this.children.push(host);
      this.lookup[".intro-sticker-stage"] = [host];
      host.lookup[".intro-sticker"] = [...html.matchAll(/class="intro-sticker" data-slot="([^"]+)" style="([^"]+)"><div class="intro-sticker-pop"><img ([^>]+)\/>/g)].map((match) => {
        const sticker = new Element("intro-sticker");
        sticker.dataset.slot = match[1];
        sticker.setAttribute("style", match[2]);
        const pop = new Element("intro-sticker-pop");
        const image = new Element();
        for (const attribute of match[3].matchAll(/([\w-]+)="([^"]*)"/g)) image.setAttribute(attribute[1], attribute[2]);
        pop.children.push(image);
        pop.lookup["img"] = [image];
        sticker.children.push(pop);
        sticker.lookup[".intro-sticker-pop"] = [pop];
        return sticker;
      });
      host.children.push(...host.lookup[".intro-sticker"]);
    }
    const valueNode = (value) => { const node = new Element(); node.dataset.final = value; node.textContent = "0"; return node; };
    const cards = [...html.matchAll(/class="sr-judge">(.*?)<\/div>\s*<div class="sr-value" data-final="([^"]+)"/g)].map((match) => {
      const card = new Element("sr-card");
      const judge = new Element(); judge.textContent = match[1].replace(/<[^>]*>/g, "");
      card.lookup[".sr-judge"] = [judge];
      card.lookup[".sr-value"] = [valueNode(match[2])];
      return card;
    });
    if (html.includes('class="phase-reveal"')) {
      const total = new Element("sr-total");
      total.lookup[".sr-total-value"] = [valueNode(html.match(/class="sr-total-value" data-final="([^"]+)"/)[1])];
      const big = new Element("sr-big");
      big.lookup[".sr-big-value"] = [new Element()];
      big.lookup[".sr-big-judge"] = [new Element()];
      this.lookup[".sr-big"] = [big];
      this.lookup[".sr-total"] = [total];
      this.lookup[".sr-card"] = cards;
      this.lookup["[data-final]"] = [...cards.map((card) => card.querySelector(".sr-value")), total.querySelector(".sr-total-value")];
      this.lookup[".phase-reveal > .nameplate"] = [new Element()];
    }
    if (html.includes("countdown-host")) this.lookup[".countdown-host"] = [new Element()];
  }
}

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
let stage, scene, layers, sound, sources, stored, particles;
const now = () => Date.now();
const entry = { id: "e7", teamName: "Team <Seven>", college: "BGS & College", eventTypeId: "folk" };
const stickerManifest = {
  stickers: [
    { file: "book.png", slot: "left-upper", size: 140, rotation: -8 },
    { file: "globe.webp", slot: "left-lower", size: 160, rotation: -3 },
    { file: "record.png", slot: "right-upper", size: 180, rotation: 3 },
    { file: "cassette.webp", slot: "right-lower", size: 200, rotation: 8 },
  ],
};
const stickerTypes = [
  { theme: "teachers", id: "teachers-dance", label: "TEACHER'S DANCE", backdrop: "chalkboard", particleType: "chalk" },
  { theme: "retrometro", id: "retro-metro-dance", label: "RETRO V/S METRO", backdrop: "metro", particleType: "neon" },
];
function stickerView(type, phase = PHASE.INTRO, options) {
  const next = view(phase, options);
  next.entries = [{ ...entry, eventTypeId: type.id }];
  next.eventTypes = [{ id: type.id, label: type.label, pack: { theme: type.theme } }];
  return next;
}
function view(phase, { paused = false, auto = true, elapsed = 0, startedAt = 900000 } = {}) {
  return {
    serverTime: now(), config: {}, entries: [entry], eventTypes: [{ id: "folk", label: "Folk Dance", pack: { theme: "folk" } }], judges: [],
    revealedScores: { e7: { revealedAt: new Date(now() - elapsed).toISOString(), scores: [80, 90, 100].map((value, i) => ({ label: `Judge ${i + 1}`, value })), total: 270 } },
    showState: { phase, entryId: entry.id, revealToken: 1, paused,
      autoShow: auto ? { step: phase === PHASE.SCORE_REVEAL ? 3 : 0, stepStartedAt: now() - elapsed, deadlineAt: now() - elapsed + 7000, pausedAt: paused ? now() : null, startedAt } : null },
  };
}
function emit(next) { stage.render(next); }
function setup(backend = {}) {
  const root = new Element();
  stage = createStage({ root, backend, fx: { particles }, sound });
  layers = root.children[0];
  scene = layers.children[0];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1000000);
  vi.clearAllMocks();
  vi.mocked(loadStickerManifest).mockReset().mockResolvedValue(stickerManifest);
  particles = { setPalette: vi.fn(), setPaused: vi.fn() };
  sources = [];
  stored = new Map();
  vi.stubGlobal("sessionStorage", { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) });
  vi.stubGlobal("window", { innerWidth: 1920, innerHeight: 1080, addEventListener: vi.fn(), removeEventListener: vi.fn(), matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("document", { createElement: () => new Element(), addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  const makeSource = () => {
    const source = { buffer: { duration: 12 }, connect: vi.fn(), disconnect: vi.fn(), stop: vi.fn(), start: vi.fn(), onended: null };
    sources.push(source);
    return source;
  };
  sound = {
    ctx: { get currentTime() { return now() / 1000; }, createBufferSource: makeSource },
    bangVolume: 0.8, applauseVolume: 0.8, bangMuted: false, applauseMuted: false,
    playCueTo: vi.fn(async (bus, name, options) => {
      if (!options.isCurrent()) return null;
      const source = makeSource();
      source.start(sound.ctx.currentTime, options.offset);
      return { source, gain: { disconnect: vi.fn() } };
    }),
    preloadCues: vi.fn(), stopApplause: vi.fn(), playBang: vi.fn(async () => {}), playApplause: vi.fn(), playThemeTransition: vi.fn(),
  };
});
afterEach(() => {
  stage?.destroy(); stage = null;
  vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals();
});

describe("stage-only Auto Show", () => {
  it("renders the escaped college, never the team name, in a six-second cinematic intro", () => {
    const html = renderCinematicIntro({ pack: { backdrop: { kind: "marigold" } }, label: "Folk Dance", config: { primaryBrand: "BGS" }, entry });
    expect(html).toContain('data-intro-duration="6"');
    expect(html).toContain('class="cinema-team">BGS &amp; College');
    expect(html).not.toContain("cinema-college");
    expect(html).not.toContain("Seven");
    expect(html).toContain('class="cinema-header"');
    expect(html).toContain('class="cinema-brand-logo" src="/assets/bgs/brand/bgs-sjb-emblem.webp"');
    expect(html).toContain('class="cinema-brand-name">BGS</span>');
    expect(html.match(/class="cinema-photo-tile"/g)).toHaveLength(24);
  });

  it("normalizes legacy phases and shows only the college on non-cinematic intros", async () => {
    setup(); await flush();
    const next = view("PERFORMANCE");
    next.eventTypes[0].pack = { backdrop: { kind: "deco" } };
    emit(next);
    expect(layers.dataset.phase).toBe(PHASE.INTRO);
    expect(scene.innerHTML).toContain('class="np-team">BGS &amp; College');
    expect(scene.innerHTML).not.toContain("Seven");
    expect(scene.innerHTML).not.toContain("np-college");
  });

  it("warms the ceremony cues during standby, then intro", async () => {
    setup(); await flush();
    emit(view(PHASE.STANDBY));
    expect(sound.preloadCues).toHaveBeenCalledTimes(1);
    emit(view(PHASE.INTRO));
    expect(sound.preloadCues).toHaveBeenCalledTimes(2);
  });

  it("fits long reveal headings without changing the badge or portrait size", async () => {
    setup(); await flush();
    emit(view(PHASE.SCORE_REVEAL));
    const plate = scene.querySelector(".phase-reveal > .nameplate");
    Object.defineProperty(plate, "offsetHeight", { get: () => 350 * Number(plate.style.getPropertyValue("--reveal-name-fit") || 1) });
    const next = view(PHASE.SCORE_REVEAL);
    next.entries = [{ ...entry, college: "A long college name that needs another line" }];
    emit(next);
    expect(Number(plate.style.getPropertyValue("--reveal-name-fit"))).toBeLessThan(1);
    expect(plate.offsetHeight).toBeLessThanOrEqual(300);
    expect(layers.style.getPropertyValue("--stage-scale")).toBe("1.0000");
  });

  it("lands the total at 5.3s without awaiting any audio decode", async () => {
    setup(); await flush();
    sound.playCueTo.mockImplementation(() => new Promise(() => {}));
    emit(view(PHASE.SCORE_REVEAL));
    await vi.advanceTimersByTimeAsync(1850);
    expect(scene.querySelector(".sr-big").classes.has("is-visible")).toBe(true);
    await vi.advanceTimersByTimeAsync(3450);
    expect(scene.querySelector(".sr-total").classes.has("is-revealed")).toBe(true);
    expect(scene.querySelector(".sr-total").querySelector(".sr-total-value").textContent).toBe("270");
    expect(scene.querySelectorAll(".sr-card").every((card) => card.classes.has("is-revealed"))).toBe(true);
    expect(layers.dataset.phase).toBe(PHASE.SCORE_REVEAL);
  });

  it("reserves no guard for a paused fresh reveal and resumes it even after a long pause", async () => {
    setup(); await flush();
    const next = view(PHASE.SCORE_REVEAL, { paused: true });
    emit(next);
    expect(stored.has("bgputsav.revealHit")).toBe(false);
    await vi.advanceTimersByTimeAsync(60000);
    expect(sound.playCueTo).not.toHaveBeenCalled();
    emit({ ...next, serverTime: now(), showState: { ...next.showState, paused: false, autoShow: { ...next.showState.autoShow, stepStartedAt: now(), deadlineAt: now() + 7000, pausedAt: null } } });
    await flush();
    expect(stored.has("bgputsav.revealHit")).toBe(true);
    await vi.advanceTimersByTimeAsync(5300);
    expect(scene.querySelector(".sr-total").classes.has("is-revealed")).toBe(true);
  });

  it("pauses slot timers, active recordings and Web Animation flights", async () => {
    setup(); await flush();
    const next = view(PHASE.SCORE_REVEAL);
    emit(next);
    await vi.advanceTimersByTimeAsync(2500);
    const animation = scene.querySelector(".sr-big").querySelector(".sr-big-value").animations[0];
    emit({ ...next, serverTime: now(), showState: { ...next.showState, paused: true, autoShow: { ...next.showState.autoShow, pausedAt: now() } } });
    expect(animation.pause).toHaveBeenCalledOnce();
    expect(sources[0].stop).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20000);
    expect(scene.querySelector(".sr-total").classes.has("is-revealed")).toBe(false);
    emit({ ...next, serverTime: now(), showState: { ...next.showState, autoShow: { ...next.showState.autoShow, stepStartedAt: now() - 2500, deadlineAt: now() + 4500 } } });
    expect(animation.play).toHaveBeenCalledOnce();
    // The first judge's score sound started 0.23 s early from 0.2 s in, so at 2.5 s it is
    // 1.08 s into the file; the riser (cut at 1.8 s) is past its end and stays stopped.
    expect(sources.at(-1).start.mock.calls[0][1]).toBeCloseTo(1.08);
    expect(sources.at(-1).start.mock.calls[0]).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2800);
    expect(scene.querySelector(".sr-total").classes.has("is-revealed")).toBe(true);
  });

  it("lands each supplied score sound on its number and cuts the riser before its own boom", async () => {
    setup(); await flush();
    emit(view(PHASE.SCORE_REVEAL));
    const calls = () => sound.playCueTo.mock.calls.map(([bus, name, options]) => ({ bus, name, offset: options.offset, duration: options.duration }));
    expect(calls()).toEqual([
      { bus: "bang", name: "reveal_bang_final", offset: 2.45, duration: 0 },
      { bus: "bang", name: "reveal_bang", offset: 0, duration: 1.8 },
    ]);
    // The first judge appears at 1.85 s; its sound starts 0.23 s early so the hit lands with it.
    await vi.advanceTimersByTimeAsync(1619);
    expect(calls().map((call) => call.name)).not.toContain("score_sound");
    await vi.advanceTimersByTimeAsync(1);
    expect(calls().at(-1)).toMatchObject({ name: "score_sound", offset: 0.2 });
    // The total appears at 5.3 s; its swell starts 0.5 s early.
    await vi.advanceTimersByTimeAsync(4800 - 1620 - 1);
    expect(calls().map((call) => call.name)).not.toContain("score_sound_total");
    await vi.advanceTimersByTimeAsync(1);
    expect(calls().at(-1)).toMatchObject({ name: "score_sound_total", offset: 0.1 });
    expect(calls().filter((call) => call.name === "score_sound")).toHaveLength(3);
    expect(calls().map((call) => call.name)).not.toContain("reveal_bang_boom_only");
  });

  it("keeps the supplied applause tail through the auto reveal into the next standby", async () => {
    setup(); await flush();
    emit(view(PHASE.SCORE_REVEAL));
    await vi.advanceTimersByTimeAsync(5950);
    const applause = sources.at(-1);
    expect(sound.playCueTo.mock.calls.map(([, name]) => name)).toContain("applause");
    expect(music).not.toHaveProperty("resumeForApplause");   // the theme music stays off after the reveal; only the applause plays
    await vi.advanceTimersByTimeAsync(1050);
    const calls = sound.playCueTo.mock.calls.length;
    const nextStandby = view(PHASE.STANDBY, { auto: false });
    nextStandby.showState.standbyMode = "between";
    emit(nextStandby);
    expect(applause.stop).not.toHaveBeenCalled();
    expect(sound.playCueTo).toHaveBeenCalledTimes(calls);
    expect(layers.dataset.phase).toBe(PHASE.STANDBY);
    expect(scene.innerHTML).toContain("phase-standby");
    expect(scene.innerHTML).not.toContain("Next up");
    emit(view(PHASE.INTRO, { auto: false }));
    expect(applause.stop).toHaveBeenCalled();
  });

  it("cancels the countdown bang, the riser's future boom and all delayed cues on emergency standby", async () => {
    setup(); await flush();
    emit(view(PHASE.SCORE_REVEAL)); await flush();
    expect(sound.playCueTo.mock.calls.map(([, name]) => name)).toEqual(["reveal_bang_final", "reveal_bang"]);
    const [bang, riser] = sources;
    await vi.advanceTimersByTimeAsync(500);
    emit(view(PHASE.STANDBY, { auto: false }));
    expect(bang.stop).toHaveBeenCalledOnce();
    expect(riser.stop).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(20000);
    expect(sound.playCueTo).toHaveBeenCalledTimes(2);
  });

  it("bangs at full level the moment the countdown ends, but never on a stage that joins mid-reveal", async () => {
    setup(); await flush();
    emit(view(PHASE.SCORE_REVEAL)); await flush();
    const [bus, name, options] = sound.playCueTo.mock.calls[0];
    expect([bus, name]).toEqual(["bang", "reveal_bang_final"]);
    expect(options).toMatchObject({ volume: 1, offset: 2.45 });
    // The bang starts in the same instant as the riser, before any judge boom.
    expect(sound.playCueTo.mock.calls[1][1]).toBe("reveal_bang");
    stage.destroy();
    vi.clearAllMocks();

    setup(); await flush();
    emit(view(PHASE.SCORE_REVEAL, { elapsed: 3000 })); await flush();
    expect(sound.playCueTo.mock.calls.map(([, cue]) => cue)).not.toContain("reveal_bang_final");
  });

  it("rejects a decode that resolves after emergency standby", async () => {
    setup(); await flush();
    let resolve, current;
    sound.playCueTo.mockImplementation((bus, name, options) => { current = options.isCurrent; return new Promise((done) => { resolve = done; }); });
    emit(view(PHASE.SCORE_REVEAL));
    emit(view(PHASE.STANDBY, { auto: false }));
    expect(current()).toBe(false);
    resolve(null); await flush();
    expect(sound.playBang).not.toHaveBeenCalled();
    expect(sound.playApplause).not.toHaveBeenCalled();
  });

  it("cancels pending applause decode and never schedules uncancellable fallback claps", async () => {
    setup(); await flush();
    emit(view(PHASE.SCORE_REVEAL));
    await vi.advanceTimersByTimeAsync(5300);
    let complete, isCurrent;
    sound.playCueTo.mockImplementation((bus, name, options) => {
      isCurrent = options.isCurrent;
      return new Promise((resolve) => { complete = resolve; });
    });
    await vi.advanceTimersByTimeAsync(650);
    emit(view(PHASE.STANDBY, { auto: false }));
    expect(isCurrent()).toBe(false);
    complete(null); await flush();
    expect(sound.playApplause).not.toHaveBeenCalled();
  });

  it("skips uncancellable riser/applause fallbacks when recorded cues are missing", async () => {
    setup(); await flush();
    sound.playCueTo.mockResolvedValue(null);
    emit(view(PHASE.SCORE_REVEAL));
    await vi.advanceTimersByTimeAsync(5950);
    expect(sound.playBang.mock.calls.every(([kind]) => kind !== "start")).toBe(true);
    expect(sound.playApplause).not.toHaveBeenCalled();
    expect(scene.querySelector(".sr-total").classes.has("is-revealed")).toBe(true);
  });

  it("silently settles a reload rather than replaying one-shot hits", async () => {
    setup(); await flush();
    const next = view(PHASE.SCORE_REVEAL);
    emit(next); await flush();
    stage.destroy(); stage = null;
    sound.playCueTo.mockClear();
    setup(); emit(next); await flush();
    expect(sound.playCueTo).not.toHaveBeenCalled();
    expect(scene.querySelector(".sr-total").classes.has("is-revealed")).toBe(true);
  });

  it("plays the full reveal again for Replay this team, while reloads during or after it stay silent", async () => {
    const cueNames = () => sound.playCueTo.mock.calls.map(([, name]) => name);
    // The result was published ten minutes ago and the team's run is over.
    const settled = view(PHASE.SCORE_REVEAL, { auto: false });
    settled.revealedScores.e7.revealedAt = new Date(now() - 600000).toISOString();
    setup(); emit(settled); await flush();
    expect(sound.playCueTo).not.toHaveBeenCalled();

    // Replay this team: same published result (same revealedAt), new reveal token, and the
    // Auto Show reveal step starting now.
    const replay = view(PHASE.SCORE_REVEAL);
    replay.revealedScores.e7.revealedAt = settled.revealedScores.e7.revealedAt;
    replay.showState.revealToken = 2;
    emit(replay); await flush();
    expect(cueNames()).toEqual(["reveal_bang_final", "reveal_bang"]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(cueNames()).toContain("applause");

    // A stage reloading during the replay does not fire it a second time...
    stage.destroy(); stage = null;
    sound.playCueTo.mockClear();
    setup(); emit(replay); await flush();
    expect(sound.playCueTo).not.toHaveBeenCalled();
    // ...nor once the replay has finished.
    stage.destroy(); stage = null;
    setup(); emit({ ...replay, showState: { ...replay.showState, autoShow: null } }); await flush();
    expect(sound.playCueTo).not.toHaveBeenCalled();
    expect(scene.querySelector(".sr-total").classes.has("is-revealed")).toBe(true);
  });

  it("draws the countdown live in the entry's theme, timed by the server's countdown", async () => {
    setup(); await flush();
    const countdown = view(PHASE.SCORE_COUNTDOWN);
    countdown.showState.countdownStartedAt = now() - 1200;
    countdown.showState.countdownDurationMs = 7000;
    emit(countdown); await flush();
    expect(createCountdownScene).toHaveBeenCalledOnce();
    const [, options] = createCountdownScene.mock.calls[0];
    expect(options.pack.backdrop.kind).toBe("marigold");
    const scenePlayer = createCountdownScene.mock.results[0].value;
    expect(scenePlayer.start).toHaveBeenCalledWith(expect.objectContaining({ durationMs: 7000, startedAt: now() - 1200, paused: false }));
    // The heartbeat is the saved film beat, never a film.
    expect(options.loadHeartbeat).toBe(loadCueHeartbeat);
    emit(view(PHASE.SCORE_REVEAL)); await flush();
    expect(scenePlayer.reveal).toHaveBeenCalledOnce();
  });

  it.each([[20, 7000], [25, 7000], [30, 7000]])("counts down from 7 for the %s s sequence (%s ms) during Auto Show", async (seconds, countdownMs) => {
    setup(); await flush();
    const countdown = view(PHASE.SCORE_COUNTDOWN);
    countdown.config.sequenceSeconds = seconds;
    emit(countdown); await flush();
    const scenePlayer = createCountdownScene.mock.results.at(-1).value;
    expect(scenePlayer.start).toHaveBeenCalledWith(expect.objectContaining({ durationMs: countdownMs }));
  });

  it("drops a drawn scene that cannot start and reports the standard countdown", async () => {
    const reportStage = vi.fn(async () => {});
    setup({ reportStage }); await flush();
    const failed = { start: vi.fn(async () => false), destroy: vi.fn(), setPaused: vi.fn() };
    createCountdownScene.mockReturnValueOnce(failed);
    emit(view(PHASE.SCORE_COUNTDOWN)); await flush();
    expect(failed.destroy).toHaveBeenCalledOnce();
    expect(reportStage).toHaveBeenCalledWith({ type: "warning", message: "Drawn countdown unavailable. Standard countdown in use." });
  });

  it("does not let a stale countdown failure destroy a later countdown", async () => {
    setup(); await flush();
    let fail;
    const old = { start: vi.fn(() => new Promise((done) => { fail = done; })), destroy: vi.fn(), setPaused: vi.fn() };
    createCountdownScene.mockReturnValueOnce(old);
    emit(view(PHASE.SCORE_COUNTDOWN));
    emit(view(PHASE.STANDBY, { auto: false }));
    emit(view(PHASE.SCORE_COUNTDOWN, { startedAt: 900001 }));
    const latest = createCountdownScene.mock.results.at(-1).value;
    fail(false); await flush();
    expect(latest.destroy).not.toHaveBeenCalled();
    expect(old.destroy).toHaveBeenCalled();
  });

  it.each([[1920, 1080, "1.0000"], [1366, 768, "0.7111"]])("shares the 16:9 design scale at %sx%s", async (width, height, scale) => {
    window.innerWidth = width; window.innerHeight = height;
    setup(); await flush(); emit(view(PHASE.INTRO));
    expect(layers.style.getPropertyValue("--stage-scale")).toBe(scale);
    expect(layers.dataset.aspect).toBe("wide");
    expect(scene.innerHTML).toContain('class="cinema-team"');
  });

  it.each([[1080, 1080, "0.8000"], [1024, 1024, "0.7585"], [1440, 1080, "0.8000"]])("uses the square layouts and their 1350 base at %sx%s", async (width, height, scale) => {
    window.innerWidth = width; window.innerHeight = height;
    setup(); await flush(); emit(view(PHASE.INTRO));
    expect(layers.dataset.aspect).toBe("square");
    expect(layers.style.getPropertyValue("--stage-scale")).toBe(scale);
  });

  it("ignores retired countdown-film preview cues", async () => {
    let cue;
    setup({ onPreview: (handler) => { cue = handler; return () => {}; } });
    await flush();
    emit(view(PHASE.STANDBY));
    const filmHost = layers.children[2];
    expect(filmHost.className).toBe("stage-film-host");
    cue({ kind: "countdown", action: "start", categoryId: "folk" });
    expect(filmHost.children).toHaveLength(0);
    expect(music.previewStop).not.toHaveBeenCalled();
  });

  it("preserves approved reveal geometry and leaves only four override screens", () => {
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    // 25 Nov 2026: name plate higher and room at the bottom for the fest title block.
    expect(css).toContain("padding: calc(84px * var(--stage-scale)) calc(160px * var(--stage-scale)) calc(200px * var(--stage-scale));");
    expect(css).toContain("bottom: calc(104px * var(--stage-scale));\n  display: flex; justify-content: center; pointer-events: none;");
    expect(css).toContain(".stage-root[data-phase=\"SCORE_REVEAL\"] .bd-judge-side { opacity: 0; }");
    expect(css).toContain("grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);");
    expect(css).toContain("gap: calc(100px * var(--stage-scale)); width: min(calc(1680px * var(--stage-scale)), 100%);");
    expect(css).toContain("animation: totalSlam 0.5s");
    expect(css).toContain(".stage-film-video { width: 100%; height: 100%; object-fit: contain; background: #000; transform: scale(0.92); }");
    expect(css).toContain(".countdown-video { width: 100%; height: 100%; object-fit: contain; transform: scale(0.92); }");
    const source = readFileSync(new URL("../src/stage/stage.js", import.meta.url), "utf8");
    expect(source).toContain("const phases = [PHASE.STANDBY, PHASE.INTRO, PHASE.SCORE_COUNTDOWN, PHASE.SCORE_REVEAL];");
    expect(source).not.toMatch(/PHASE\.(PERFORMANCE|JUDGING|RESULT_HOLD)/);
    expect(css).not.toMatch(/PERFORMANCE|JUDGING|RESULT_HOLD|judging-guru|perf-frame/);
  });
});

describe("persistent intro stickers", () => {
  it("loads each supported manifest once and keeps the scene/frame/film/sticker hosts in order", async () => {
    setup(); await flush();
    expect(layers.children.map((child) => child.className)).toEqual(["stage-scene", "stage-frame", "stage-film-host", "intro-stickers", "stage-rising-lights"]);
    const hosts = [...layers.children];
    const stickers = hosts[3];
    expect(stickers.attributes["aria-hidden"]).toBe("true");
    expect(loadStickerManifest.mock.calls).toEqual(STICKER_THEMES.map((theme) => [theme]));
    for (const type of stickerTypes) {
      emit(stickerView(type));
      emit(stickerView(type, PHASE.STANDBY));
      emit(stickerView(type));
    }
    expect(loadStickerManifest).toHaveBeenCalledTimes(2);
    hosts.forEach((host, index) => expect(layers.children[index]).toBe(host));
  });

  it.each(stickerTypes)("renders the correct $theme cast intro, four slots and particle palette", async (type) => {
    setup(); await flush(); emit(stickerView(type));
    const stickers = layers.children[3];
    expect(stickers.classList.contains("is-active")).toBe(true);
    expect(stickers.children).toHaveLength(1);
    expect(stickers.querySelectorAll(".intro-sticker").map((node) => node.dataset.slot)).toEqual(stickerManifest.stickers.map((item) => item.slot));
    expect(stickers.querySelectorAll("img").map((node) => node.attributes.src)).toEqual(stickerManifest.stickers.map((item) => `/assets/themes/${type.theme}/stickers/${item.file}`));
    for (const image of stickers.querySelectorAll("img")) {
      expect(image.attributes).toMatchObject({ alt: "", "aria-hidden": "true", draggable: "false" });
    }
    expect(scene.innerHTML).toContain('class="phase-intro cinematic-intro cast-intro"');
    expect(scene.innerHTML).toContain('data-intro-duration="6"');
    expect(scene.innerHTML).toContain(`/assets/themes/${type.theme}/cast/${type.theme}-cast-01.webp`);
    if (type.theme === "teachers") {
      expect(scene.innerHTML).toContain('aria-label="TEACHER&#39;S"');
      expect(scene.innerHTML).toContain('class="cinema-title-word">Dance</span>');
    } else {
      expect(scene.innerHTML).toContain('class="cinema-title-dance cinema-title-full"');
      expect(scene.innerHTML).toContain('class="cinema-title-word">RETRO V/S METRO</span>');
      expect(scene.innerHTML).not.toContain('class="cinema-title-word">Dance</span>');
    }
    expect(scene.innerHTML).toContain('class="cinema-team">BGS &amp; College');
    expect(scene.innerHTML).not.toMatch(/cinema-college|np-college|Seven/);
    expect(layers.dataset.backdrop).toBe(type.backdrop);
    expect(particles.setPalette).toHaveBeenLastCalledWith(expect.any(Array), expect.any(Number), type.particleType);
  });

  it.each(stickerTypes)("preserves $theme sticker child identity and content through ordinary SSE/text/config updates", async (type) => {
    setup(); await flush();
    const intro = stickerView(type);
    emit(intro);
    const stickers = layers.children[3];
    const host = stickers.children[0];
    const nodes = stickers.querySelectorAll(".intro-sticker");
    const images = stickers.querySelectorAll("img");
    const html = stickers.innerHTML;
    const updates = [
      { ...intro, serverTime: now() + 100, revealedScores: {} },
      { ...intro, entries: [{ ...intro.entries[0], teamName: "Updated <Team>", college: "Different College" }] },
      { ...intro, config: { primaryBrand: "Updated & Brand", festName: "Updated Fest", stageTypography: "original" } },
      { ...intro, eventTypes: [{ ...intro.eventTypes[0], label: "Updated Theme" }] },
    ];
    for (const next of updates) {
      emit(next);
      expect(stickers.children[0]).toBe(host);
      expect(stickers.innerHTML).toBe(html);
      nodes.forEach((node, index) => expect(stickers.querySelectorAll(".intro-sticker")[index]).toBe(node));
      images.forEach((image, index) => expect(stickers.querySelectorAll("img")[index]).toBe(image));
    }
    expect(particles.setPalette).toHaveBeenCalledOnce();           // the intro started once
    expect(sound.playThemeTransition).not.toHaveBeenCalled();      // and with no "tick"
    expect(loadStickerManifest).toHaveBeenCalledTimes(2);
  });

  it.each(stickerTypes)("rebuilds $theme stickers only when the replay token changes", async (type) => {
    setup(); await flush();
    const intro = stickerView(type);
    emit(intro);
    const stickers = layers.children[3];
    const host = stickers.children[0];
    const image = stickers.querySelector("img");
    const html = stickers.innerHTML;
    const replay = { ...intro, showState: { ...intro.showState, replayToken: 1 } };
    emit(replay);
    expect(stickers.children[0]).not.toBe(host);
    expect(stickers.querySelector("img")).not.toBe(image);
    expect(stickers.innerHTML).toBe(html);
    const replayHost = stickers.children[0];
    emit({ ...replay, serverTime: now() + 200 });
    expect(stickers.children[0]).toBe(replayHost);
    expect(particles.setPalette).toHaveBeenCalledTimes(2);         // the intro started twice
    expect(sound.playThemeTransition).not.toHaveBeenCalled();
  });

  it.each(stickerTypes)("retains $theme nodes for the fade-out and restarts on returning to INTRO", async (type) => {
    setup(); await flush();
    const intro = stickerView(type);
    emit(intro);
    const stickers = layers.children[3];
    const host = stickers.children[0];
    const html = stickers.innerHTML;
    for (const phase of [PHASE.SCORE_COUNTDOWN, PHASE.SCORE_REVEAL, PHASE.STANDBY]) {
      emit(stickerView(type, phase));
      expect(stickers.classList.contains("is-active")).toBe(false);
      expect(stickers.children[0]).toBe(host);
      expect(stickers.innerHTML).toBe(html);
    }
    emit(intro);
    expect(stickers.classList.contains("is-active")).toBe(true);
    expect(stickers.children[0]).not.toBe(host);
    expect(stickers.innerHTML).toBe(html);
    expect(loadStickerManifest).toHaveBeenCalledTimes(2);
  });

  it("rebuilds on entry or theme changes even without a new replay token", async () => {
    setup(); await flush();
    const intro = stickerView(stickerTypes[0]);
    emit(intro);
    const stickers = layers.children[3];
    const first = stickers.children[0];
    emit({ ...intro, entries: [{ ...intro.entries[0], id: "e8" }], showState: { ...intro.showState, entryId: "e8" } });
    expect(stickers.children[0]).not.toBe(first);
    const second = stickers.children[0];
    const nextType = stickerView(stickerTypes[1]);
    emit({ ...nextType, entries: [{ ...nextType.entries[0], id: "e8" }], showState: { ...nextType.showState, entryId: "e8" } });
    expect(stickers.children[0]).not.toBe(second);
    expect(stickers.innerHTML).toContain("/assets/themes/retrometro/stickers/");
    expect(stickers.innerHTML).not.toContain("/assets/themes/teachers/stickers/");
  });

  it.each(stickerTypes)("renders no images for an empty $theme manifest", async (type) => {
    vi.mocked(loadStickerManifest).mockResolvedValue({ stickers: [] });
    setup(); await flush(); emit(stickerView(type));
    const stickers = layers.children[3];
    expect(stickers.classList.contains("is-active")).toBe(true);
    expect(stickers.innerHTML).toBe("");
    expect(stickers.children).toHaveLength(0);
    expect(stickers.querySelectorAll("img")).toHaveLength(0);
    expect(scene.innerHTML).not.toMatch(/class="intro-sticker/);
  });

  it("does not activate stickers for a dance-photo theme or a missing active entry", async () => {
    setup(); await flush();
    emit(view(PHASE.INTRO));
    const stickers = layers.children[3];
    expect(stickers.classList.contains("is-active")).toBe(false);
    expect(stickers.innerHTML).toBe("");
    const next = stickerView(stickerTypes[0]);
    emit({ ...next, entries: [] });
    expect(stickers.classList.contains("is-active")).toBe(false);
    expect(stickers.querySelectorAll("img")).toHaveLength(0);
  });

  it("fills an already-rendered intro when its manifest arrives without replaying the scene", async () => {
    let complete;
    vi.mocked(loadStickerManifest).mockImplementation((theme) => theme === "teachers"
      ? new Promise((resolve) => { complete = resolve; })
      : Promise.resolve({ stickers: [] }));
    setup(); await flush(); emit(stickerView(stickerTypes[0]));
    const stickers = layers.children[3];
    const html = scene.innerHTML;
    expect(stickers.innerHTML).toBe("");
    complete(stickerManifest); await flush();
    expect(stickers.querySelectorAll("img")).toHaveLength(4);
    expect(stickers.classList.contains("is-active")).toBe(true);
    expect(scene.innerHTML).toBe(html);
    expect(particles.setPalette).toHaveBeenCalledOnce();
    expect(sound.playThemeTransition).not.toHaveBeenCalled();
  });

  it("keeps a manifest that arrives off-phase inactive until the next intro", async () => {
    let complete;
    vi.mocked(loadStickerManifest).mockImplementation((theme) => theme === "teachers"
      ? new Promise((resolve) => { complete = resolve; })
      : Promise.resolve({ stickers: [] }));
    setup(); await flush(); emit(stickerView(stickerTypes[0]));
    emit(stickerView(stickerTypes[0], PHASE.STANDBY));
    const stickers = layers.children[3];
    complete(stickerManifest); await flush();
    expect(stickers.innerHTML).toBe("");
    expect(stickers.classList.contains("is-active")).toBe(false);
    emit(stickerView(stickerTypes[0]));
    expect(stickers.querySelectorAll("img")).toHaveLength(4);
    expect(stickers.classList.contains("is-active")).toBe(true);
  });

  it("ignores late manifest completions after the stage is destroyed", async () => {
    const completions = [];
    vi.mocked(loadStickerManifest).mockImplementation(() => new Promise((resolve) => { completions.push(resolve); }));
    setup(); await flush(); emit(stickerView(stickerTypes[0]));
    const stickers = layers.children[3];
    const setHtml = vi.spyOn(stickers, "innerHTML", "set");
    const toggle = vi.spyOn(stickers.classList, "toggle");
    stage.destroy(); stage = null;
    completions.forEach((resolve) => resolve(stickerManifest));
    await flush();
    expect(layers.removed).toBe(true);
    expect(setHtml).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
    expect(stickers.querySelectorAll("img")).toHaveLength(0);
    setHtml.mockRestore(); toggle.mockRestore();
  });

  it("forwards show-state and Auto Show pauses to particles without replacing sticker nodes", async () => {
    setup(); await flush();
    const intro = stickerView(stickerTypes[0]);
    emit(intro);
    const host = layers.children[3].children[0];
    expect(particles.setPaused).toHaveBeenLastCalledWith(false);
    const states = [
      { ...intro.showState, paused: true },
      { ...intro.showState, paused: false, autoShow: { ...intro.showState.autoShow, pausedAt: now() } },
      { ...intro.showState, paused: false, autoShow: { ...intro.showState.autoShow, pausedAt: null } },
    ];
    for (const state of states) {
      emit({ ...intro, showState: state });
      const paused = Boolean(state.paused || state.autoShow.pausedAt != null);
      expect(particles.setPaused).toHaveBeenLastCalledWith(paused);
      expect(layers.classList.contains("is-paused")).toBe(paused);
      expect(layers.children[3].children[0]).toBe(host);
    }
  });

  it("uses CSS opacity/visibility fading and pauses decorative sticker animation", () => {
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.intro-stickers \{[^}]*opacity: 0;[^}]*visibility: hidden;[^}]*transition: opacity \.35s ease, visibility 0s \.35s;/);
    expect(css).toMatch(/\.intro-stickers\.is-active \{[^}]*opacity: var\(--decor-opacity\);[^}]*visibility: visible;/);
    expect(css).toContain(":is(.is-tab-hidden, .is-paused) .intro-stickers * { animation-play-state: paused !important; }");
  });
});

describe("intro sticker manifests", () => {
  it("accepts only one sticker in each of the four slots and clamps finite sizes/rotations", () => {
    const normalized = normalizeStickers({ stickers: [
      { file: "bad.svg", slot: "left-upper" },
      { file: "first.PNG", slot: "left-upper", size: 1, rotation: -20 },
      { file: "duplicate.webp", slot: "left-upper", size: 180, rotation: 2 },
      { file: "second.webp", slot: "left-lower", size: 400, rotation: 20 },
      { file: "third.png", slot: "right-upper", size: "175", rotation: "4" },
      { file: "fourth.webp", slot: "right-lower", size: Infinity, rotation: "invalid" },
      { file: "extra.png", slot: "center" },
      null,
    ] });
    expect(normalized).toEqual([
      { file: "first.PNG", slot: "left-upper", size: 140, rotation: -8 },
      { file: "second.webp", slot: "left-lower", size: 200, rotation: 8 },
      { file: "third.png", slot: "right-upper", size: 175, rotation: 4 },
      { file: "fourth.webp", slot: "right-lower", size: 180, rotation: 0 },
    ]);
  });

  it.each(["../book.png", "dir/book.png", "dir\\book.png", "/book.webp", "https://example.test/book.png", "//example.test/book.png", "book.svg", "book.gif", "book.png?x=1", "book.webp#x", "book%2epng", "book name.png", 'book".png'])
    ("rejects non-local or unsafe sticker filename %s", (file) => {
      const manifest = { stickers: [{ file, slot: "left-upper" }] };
      expect(normalizeStickers(manifest)).toEqual([]);
      expect(renderIntroStickers("teachers", manifest)).toBe("");
    });

  it.each([null, undefined, {}, { stickers: {} }, { stickers: [] }])("tolerates an empty or malformed manifest %j", (manifest) => {
    expect(normalizeStickers(manifest)).toEqual([]);
    expect(renderIntroStickers("retrometro", manifest)).toBe("");
  });

  it("renders local decorative images at the normalized sizes and staggered rotations", () => {
    const html = renderIntroStickers("teachers", stickerManifest);
    expect(html.match(/<img\b/g)).toHaveLength(4);
    stickerManifest.stickers.forEach((item, index) => {
      expect(html).toContain(`data-slot="${item.slot}"`);
      expect(html).toContain(`--sticker-size:${item.size}px;--sticker-rotation:${item.rotation}deg;--sticker-delay:${(.3 + index * .18).toFixed(2)}s`);
      expect(html).toContain(`src="/assets/themes/teachers/stickers/${item.file}" alt="" aria-hidden="true" draggable="false"`);
    });
    expect(renderIntroStickers("folk", stickerManifest)).toBe("");
  });

  it.each(STICKER_THEMES)("loads %s JSON from the same origin without network caching", async (theme) => {
    const actual = await vi.importActual("../src/stage/stickers.js");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: vi.fn().mockResolvedValue(stickerManifest) });
    vi.stubGlobal("fetch", fetchMock);
    expect(await actual.loadStickerManifest(theme)).toBe(stickerManifest);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`/assets/themes/${theme}/stickers/stickers.json`, { cache: "no-store" });
  });

  it("does not fetch unsupported themes and falls back to empty stickers on HTTP/network/JSON failures", async () => {
    const actual = await vi.importActual("../src/stage/stickers.js");
    const json = vi.fn();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, json })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ok: true, json: vi.fn().mockRejectedValue(new Error("invalid JSON")) });
    vi.stubGlobal("fetch", fetchMock);
    expect(await actual.loadStickerManifest("../teachers")).toEqual({ stickers: [] });
    expect(fetchMock).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) expect(await actual.loadStickerManifest("teachers")).toEqual({ stickers: [] });
    expect(json).not.toHaveBeenCalled();
  });
});

describe("local presentation clock", () => {
  it("preserves time remaining through pause and cancels pending slots", async () => {
    const callback = vi.fn();
    const clock = createStageTimeline();
    clock.at(1850, callback);
    await vi.advanceTimersByTimeAsync(500);
    clock.setPaused(true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(callback).not.toHaveBeenCalled();
    clock.setPaused(false);
    await vi.advanceTimersByTimeAsync(1349);
    expect(callback).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(callback).toHaveBeenCalledOnce();
    clock.at(5300, callback); clock.cancel();
    await vi.advanceTimersByTimeAsync(10000);
    expect(callback).toHaveBeenCalledOnce();
  });

});

describe("intro -> countdown crossfade", () => {
  const introAt = 1000000;
  const deadline = introAt + 6000;
  function autoIntro(extra = {}) {
    const next = view(PHASE.INTRO);
    next.showState.autoShow = { step: 1, startedAt: introAt - 1000, stepStartedAt: introAt, deadlineAt: deadline, pausedAt: null, ...extra };
    return next;
  }
  function autoCountdown(startedAt) {
    const next = view(PHASE.SCORE_COUNTDOWN);
    next.showState.autoShow = { step: 2, startedAt: introAt - 1000, stepStartedAt: startedAt, deadlineAt: startedAt + 7000, pausedAt: null };
    next.showState.countdownStartedAt = startedAt;
    next.showState.countdownDurationMs = 7000;
    return next;
  }
  const scenes = () => vi.mocked(createCountdownScene).mock.results.map((result) => result.value);
  const easing = "cubic-bezier(0.4, 0, 0.2, 1)";

  it("has no black or white layer on the stage", async () => {
    setup(); await flush();
    expect(layers.children.some((child) => /dip|flash|white|black/.test(child.className))).toBe(false);
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    expect(css).not.toContain(".stage-dip");
    // The countdown's last frame dissolves into the score as it is: no white bloom painted over it.
    const scene = readFileSync(new URL("../src/stage/countdownScene.js", import.meta.url), "utf8");
    expect(scene).not.toMatch(/bloomSec|rgba\(255, 246, 220/);
  });

  it("prepares the countdown invisibly, then crossfades it in over the intro to land on the Auto Show switch", async () => {
    setup(); await flush();
    emit(autoIntro());

    await vi.advanceTimersByTimeAsync(6000 - 1600 - 1);
    expect(createCountdownScene).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(createCountdownScene).toHaveBeenCalledTimes(1);
    const [prepared] = scenes();
    // Prepared for the switch time, transparent: the intro stays fully on screen.
    expect(prepared.start).toHaveBeenCalledWith({ startedAt: deadline, durationMs: 7000 });
    expect(prepared.fadeTo).toHaveBeenLastCalledWith(0);
    expect(layers.dataset.phase).toBe(PHASE.INTRO);

    await vi.advanceTimersByTimeAsync(600);
    await flush();
    expect(prepared.fadeTo).toHaveBeenLastCalledWith(1, 1000, easing);
    expect(music.setTransitionHold).toHaveBeenLastCalledWith(true, 1);
    expect(layers.dataset.phase).toBe(PHASE.INTRO); // the intro is still under it, mid-crossfade

    // The server switches (a few ms late): the same scene carries on, snapped to its clock.
    await vi.advanceTimersByTimeAsync(1012);
    emit(autoCountdown(deadline + 12));
    await flush();
    expect(createCountdownScene).toHaveBeenCalledTimes(1);
    expect(prepared.retime).toHaveBeenCalledWith(deadline + 12, 7000);
    expect(prepared.destroy).not.toHaveBeenCalled();
    expect(prepared.fadeTo).toHaveBeenCalledTimes(2); // no second fade once it is in
    expect(layers.dataset.phase).toBe(PHASE.SCORE_COUNTDOWN);
    expect(music.setTransitionHold).toHaveBeenLastCalledWith(false, 0);
  });

  it("fades a countdown back out over the intro when the Auto Show is paused, and plans again from the new deadline", async () => {
    setup(); await flush();
    emit(autoIntro());
    await vi.advanceTimersByTimeAsync(6000 - 1000 + 100); // mid-crossfade
    await flush();
    const [prepared] = scenes();
    expect(prepared.fadeTo).toHaveBeenLastCalledWith(1, expect.any(Number), easing);

    emit(autoIntro({ pausedAt: now() }));
    expect(prepared.abort).toHaveBeenCalled();   // fades away over the intro, no black
    expect(prepared.destroy).not.toHaveBeenCalled();
    expect(music.setTransitionHold).toHaveBeenLastCalledWith(false, 0.4);

    // Resumed with 3 s left: a fresh crossfade ends exactly on the new deadline.
    const resumedDeadline = now() + 3000;
    emit(autoIntro({ deadlineAt: resumedDeadline }));
    await vi.advanceTimersByTimeAsync(3000 - 1000);
    await flush();
    expect(createCountdownScene).toHaveBeenCalledTimes(2);
    expect(scenes()[1].fadeTo).toHaveBeenLastCalledWith(1, 1000, easing);
  });

  it("crossfades a manual Next: the countdown fades in over the intro, which is replaced only once covered", async () => {
    setup(); await flush();
    emit(view(PHASE.INTRO, { auto: false }));
    const countdown = view(PHASE.SCORE_COUNTDOWN, { auto: false });
    countdown.showState.countdownStartedAt = now();
    emit(countdown);
    await flush();

    expect(createCountdownScene).toHaveBeenCalledTimes(1);
    const [player] = scenes();
    // On the server's clock from the press, and fading in over the intro that is still there.
    expect(player.start).toHaveBeenCalledWith(expect.objectContaining({ startedAt: countdown.showState.countdownStartedAt }));
    expect(player.fadeTo).toHaveBeenLastCalledWith(1, 600, easing);
    expect(layers.dataset.phase).toBe(PHASE.INTRO);

    emit(countdown); // a repeat update mid-crossfade does not cut it short
    expect(layers.dataset.phase).toBe(PHASE.INTRO);

    await vi.advanceTimersByTimeAsync(600);
    expect(layers.dataset.phase).toBe(PHASE.SCORE_COUNTDOWN);
    expect(createCountdownScene).toHaveBeenCalledTimes(1); // the same countdown carries on
    expect(player.destroy).not.toHaveBeenCalled();
  });

  it("still crossfades over the intro when the switch comes before the planned fade (a slowed page)", async () => {
    setup(); await flush();
    emit(autoIntro());
    await vi.advanceTimersByTimeAsync(6000 - 1600 + 100); // prepared, not yet fading
    await flush();
    const [prepared] = scenes();
    expect(prepared.fadeTo).toHaveBeenLastCalledWith(0);

    emit(autoCountdown(deadline));
    await flush();
    expect(layers.dataset.phase).toBe(PHASE.INTRO);       // the intro stays under the fade
    expect(prepared.fadeTo).toHaveBeenLastCalledWith(1, 600, easing);

    await vi.advanceTimersByTimeAsync(600);
    expect(layers.dataset.phase).toBe(PHASE.SCORE_COUNTDOWN);
    expect(createCountdownScene).toHaveBeenCalledTimes(1);  // the prepared one carries on
    expect(prepared.retime).toHaveBeenCalledWith(deadline, 7000);
    expect(prepared.fadeTo).toHaveBeenCalledTimes(2);       // the planned fade never doubles it
    await vi.advanceTimersByTimeAsync(2000);
    expect(prepared.fadeTo).toHaveBeenCalledTimes(2);
  });

  it("plans no early crossfade when the stage joins too late in the intro", async () => {
    setup(); await flush();
    vi.setSystemTime(deadline - 300);
    emit(autoIntro());
    await vi.advanceTimersByTimeAsync(299);
    expect(createCountdownScene).not.toHaveBeenCalled();
  });
});

describe("score screen title block, caption and stage font", () => {
  it("shows the fest title block at the bottom and the fest name under Swamiji, switchable", async () => {
    setup(); await flush();
    const next = view(PHASE.SCORE_REVEAL);
    next.config = { festName: "BGS UTSAV 2026", occasion: "18th Founder's Day", primaryBrand: "BGS & SJB Group of Institutions" };
    emit(next);
    expect(scene.innerHTML).toContain('<div class="reveal-fest-caption">BGS UTSAV <span class="cap-num">2026</span></div>');
    expect(scene.innerHTML).toMatch(/class="reveal-brand">\s*<div class="stage-brand"[^>]*>/);
    expect(scene.innerHTML).toContain('<div class="stage-brand-primary" style="--bl-size:1">BGS &amp; SJB Group of Institutions</div>');
    // Numbers in the title lines are raised to Bevan's cap height; escaped characters stay whole.
    expect(scene.innerHTML).toContain('<div class="stage-brand-fest" style="--bl-size:1">BGS UTSAV <span class="cap-num">2026</span></div>');
    expect(scene.innerHTML).toContain('<span class="cap-num">18</span>th Founder&#39;s Day</div>');
    expect(layers.classes.has("hide-fest-caption")).toBe(false);
    emit({ ...next, config: { ...next.config, revealFestCaption: false } });
    expect(layers.classes.has("hide-fest-caption")).toBe(true);
  });

  it("uses Bevan by default and the theme's own lettering when chosen for that theme only", async () => {
    setup(); await flush();
    emit(view(PHASE.STANDBY));
    expect(layers.dataset.typography).toBe("bevan");
    const own = view(PHASE.STANDBY);
    own.config = { stageFonts: { folk: "theme" } };
    emit(own);
    expect(layers.dataset.typography).toBe("cinematic");
    own.config = { stageFonts: { "some-other-dance": "theme" } };
    emit(own);
    expect(layers.dataset.typography).toBe("bevan");
  });
});

describe("no screen refresh for same-scene changes", () => {
  function standby(entryId, eventTypeId = "folk") {
    const next = view(PHASE.STANDBY, { auto: false });
    next.entries = [
      { ...entry, id: "e1", eventTypeId: "folk", college: "First" },
      { ...entry, id: "e2", eventTypeId: "folk", college: "Second" },
      { ...entry, id: "e3", eventTypeId: "classical", college: "Third" },
    ];
    next.eventTypes = [
      { id: "folk", label: "Folk Dance", pack: { theme: "folk" } },
      { id: "classical", label: "Semi Classical", pack: { theme: "classical" } },
    ];
    next.showState.entryId = entryId;
    return next;
  }

  it("leaves the standby screen untouched when another team of the same theme is picked", async () => {
    setup(); await flush();
    emit(standby("e1"));
    scene.innerHTML += "<!--on screen-->";   // anything re-drawn would lose this
    const particleCalls = particles.setPalette.mock.calls.length;
    emit(standby("e2"));
    expect(scene.innerHTML).toContain("<!--on screen-->");
    expect(particles.setPalette.mock.calls.length).toBe(particleCalls); // no scene restart
    // A volume change is not a screen change either.
    const louder = standby("e2");
    louder.config = { musicVolume: 0.4, heartbeatVolume: 0.7 };
    emit(louder);
    expect(scene.innerHTML).toContain("<!--on screen-->");
  });

  it("still draws a new standby when the next team is in another theme", async () => {
    setup(); await flush();
    emit(standby("e1"));
    scene.innerHTML += "<!--on screen-->";
    emit(standby("e3", "classical"));
    expect(scene.innerHTML).not.toContain("<!--on screen-->");
  });
});
