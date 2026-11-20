import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountCountdown } from "../src/show/countdown.js";
import { COUNTDOWN_VIDEOS, normalizeCountdownVideo } from "../src/show/countdownConfig.js";
import { COUNTDOWN_DURATION_MS } from "../src/show/stateMachine.js";
import { sound } from "../src/fx/audio.js";

vi.mock("../src/fx/audio.js", () => ({ sound: {
  muted: false,
  countdownVideoVolume: 1,
  heartbeatSource: null,
  heartbeatSynthActive: false,
  startCountdownHeartbeat: vi.fn(),
  stopCountdownHeartbeat: vi.fn(),
  startCountdownBgm: vi.fn(),
  stopCountdownBgm: vi.fn(),
} }));

function fixture({ missingVideo = false, play = () => Promise.resolve() } = {}) {
  const handlers = new Map();
  const video = {
    dataset: {}, style: {}, duration: 7, currentTime: 0,
    play: vi.fn(play), pause: vi.fn(),
    addEventListener: vi.fn((name, handler) => handlers.set(name, handler)),
    removeEventListener: vi.fn((name) => handlers.delete(name)),
  };
  const digit = { textContent: "7", style: {}, offsetWidth: 1, classList: { remove: vi.fn(), add: vi.fn() } };
  const container = { innerHTML: "", querySelector: (selector) => selector === ".countdown-video" ? missingVideo ? null : video : digit };
  return { container, video, digit, emit: (name) => handlers.get(name)?.(), handlers };
}

const mounted = [];
function mount(dom, options = {}) {
  const countdown = mountCountdown(dom.container, options);
  mounted.push(countdown);
  return countdown;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-20T12:00:00Z"));
  vi.clearAllMocks();
  sound.muted = false;
  sound.countdownVideoVolume = 1;
});

afterEach(() => {
  for (const countdown of mounted.splice(0)) countdown.destroy();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("seven-second countdown", () => {
  it.each(COUNTDOWN_VIDEOS)("plays $id at normal speed and finishes only at seven seconds", ({ id, src }) => {
    const dom = fixture();
    const onComplete = vi.fn();
    mount(dom, { video: id, onComplete });
    expect(COUNTDOWN_DURATION_MS).toBe(7000);
    expect(dom.container.innerHTML).toContain(`src="${src}"`);
    expect(dom.video.playbackRate).toBe(1);
    vi.advanceTimersByTime(6999);
    expect(onComplete).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("accepts only known video IDs and cannot inject a source URL", () => {
    const dom = fixture();
    mount(dom, { video: '\"><script>bad()</script>', videoSrc: "javascript:bad()" });
    expect(normalizeCountdownVideo("unknown")).toBe("video-1");
    expect(dom.container.innerHTML).toContain(COUNTDOWN_VIDEOS[0].src);
    expect(dom.container.innerHTML).not.toContain("script");
  });

  it("seeks a late mount when metadata becomes available", () => {
    const dom = fixture();
    dom.video.duration = NaN;
    mount(dom, { startedAt: Date.now() - 3200 });
    dom.video.duration = 7;
    dom.emit("loadedmetadata");
    expect(dom.video.currentTime).toBeCloseTo(3.2);
  });

  it("does not allow an early media-ended event to shorten the countdown", () => {
    const dom = fixture();
    const onComplete = vi.fn();
    mount(dom, { onComplete });
    vi.advanceTimersByTime(6200);
    dom.emit("ended");
    expect(dom.digit.textContent).toBe("1");
    expect(onComplete).not.toHaveBeenCalled();
    vi.advanceTimersByTime(800);
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("uses clock-aligned 7 to 1 digits if video playback is blocked", async () => {
    const dom = fixture({ play: () => Promise.reject(new Error("autoplay blocked")) });
    const onComplete = vi.fn();
    mount(dom, { video: "video-2", onComplete });
    await Promise.resolve();
    await Promise.resolve();
    expect(dom.video.style.display).toBe("none");
    expect(sound.startCountdownBgm).toHaveBeenCalledWith({ sourceUrl: COUNTDOWN_VIDEOS[1].src, elapsedSec: 0 });
    for (let value = 7; value >= 1; value--) {
      expect(dom.digit.textContent).toBe(String(value));
      expect(onComplete).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
    }
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("keeps the film visible (silent) when only audible autoplay is denied", async () => {
    const dom = fixture();
    dom.video.play
      .mockRejectedValueOnce(new Error("NotAllowedError"))
      .mockResolvedValueOnce(undefined);
    mount(dom, { video: "video-2" });
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    expect(dom.video.muted).toBe(true);
    expect(dom.video.style.display).not.toBe("none");
    expect(dom.video.play).toHaveBeenCalledTimes(2);
    expect(sound.startCountdownBgm).not.toHaveBeenCalled();
  });

  it("does not retry muted when the film is already muted", async () => {
    const dom = fixture({ play: () => Promise.reject(new Error("decode failed")) });
    mount(dom, { mode: "heartbeat" });
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    expect(dom.video.muted).toBe(true);
    expect(dom.video.play).toHaveBeenCalledTimes(1);
    expect(dom.video.style.display).toBe("none");
  });

  it("uses the remaining digit on a media error after a late mount", () => {
    const dom = fixture();
    mount(dom, { startedAt: Date.now() - 3200 });
    dom.emit("error");
    expect(dom.digit.textContent).toBe("4");
    vi.advanceTimersByTime(800);
    expect(dom.digit.textContent).toBe("3");
  });

  it("keeps a fallback available if no video element exists", () => {
    const dom = fixture({ missingVideo: true });
    const onComplete = vi.fn();
    mount(dom, { onComplete });
    expect(dom.digit.textContent).toBe("7");
    vi.advanceTimersByTime(7000);
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("handles synchronous play failure", () => {
    const dom = fixture({ play: () => { throw new Error("decoder failed"); } });
    mount(dom);
    expect(dom.video.style.display).toBe("none");
    expect(dom.digit.textContent).toBe("7");
  });

  it("freezes and resumes the video and completion clock", () => {
    const dom = fixture();
    const onComplete = vi.fn();
    const countdown = mount(dom, { onComplete });
    vi.advanceTimersByTime(2000);
    countdown.setPaused(true);
    vi.advanceTimersByTime(10000);
    expect(onComplete).not.toHaveBeenCalled();
    countdown.setPaused(false);
    expect(dom.video.currentTime).toBe(2);
    vi.advanceTimersByTime(4999);
    expect(onComplete).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("reconnects during an existing pause without consuming the paused time", () => {
    const dom = fixture();
    const onComplete = vi.fn();
    const start = Date.now() - 12000;
    const countdown = mount(dom, { startedAt: start, paused: true, pausedAt: start + 2000, onComplete });
    expect(dom.video.currentTime).toBe(2);
    expect(dom.video.play).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20000);
    countdown.setPaused(false);
    expect(dom.video.currentTime).toBe(2);
    vi.advanceTimersByTime(5000);
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("freezes fallback digits and resumes selected audio at the correct offset", () => {
    const dom = fixture();
    const countdown = mount(dom, { video: "video-2" });
    dom.emit("error");
    vi.advanceTimersByTime(2000);
    countdown.setPaused(true);
    vi.advanceTimersByTime(10000);
    expect(dom.digit.textContent).toBe("5");
    countdown.setPaused(false);
    expect(sound.startCountdownBgm).toHaveBeenLastCalledWith({ sourceUrl: COUNTDOWN_VIDEOS[1].src, elapsedSec: 2 });
    vi.advanceTimersByTime(1000);
    expect(dom.digit.textContent).toBe("4");
  });

  it("retries the selected film at the current clock rather than restarting", async () => {
    const dom = fixture({ play: () => Promise.reject(new Error("blocked")) });
    const countdown = mount(dom, { video: "video-2" });
    await Promise.resolve();
    await Promise.resolve();
    vi.advanceTimersByTime(2500);
    dom.video.play.mockResolvedValue(undefined);
    countdown.retryPlayback();
    expect(dom.video.currentTime).toBe(2.5);
    expect(dom.video.style.display).toBe("");
    expect(dom.digit.classList.add).toHaveBeenCalledWith("fallback-hidden");
  });

  it.each(["original", "heartbeat", "video"])("preserves %s audio mode", (mode) => {
    const dom = fixture();
    mount(dom, { mode });
    expect(dom.video.dataset.audioMode).toBe(mode);
    expect(dom.video.muted).toBe(mode === "heartbeat");
    dom.emit("error");
    if (mode === "heartbeat") expect(sound.startCountdownBgm).not.toHaveBeenCalled();
    else expect(sound.startCountdownBgm).toHaveBeenCalledOnce();
    if (mode === "original") expect(sound.startCountdownHeartbeat).not.toHaveBeenCalled();
    else expect(sound.startCountdownHeartbeat).toHaveBeenCalledWith({ elapsedSec: 0, durationSec: 7 });
  });

  it("keeps mute and video volume working", () => {
    const dom = fixture();
    sound.countdownVideoVolume = 0.35;
    mount(dom, { mode: "video" });
    expect(dom.video.volume).toBe(0.35);
    sound.muted = true;
    const muted = fixture();
    mount(muted, { mode: "video" });
    expect(muted.video.volume).toBe(0);
    expect(muted.video.muted).toBe(true);
  });

  it("captures video selection for the mounted countdown", () => {
    const dom = fixture();
    const options = { video: "video-1" };
    const countdown = mount(dom, options);
    options.video = "video-2";
    dom.emit("error");
    countdown.retryPlayback();
    expect(dom.container.innerHTML).toContain(COUNTDOWN_VIDEOS[0].src);
    expect(dom.container.innerHTML).not.toContain(COUNTDOWN_VIDEOS[1].src);
  });

  it.each(["pause", "destroy"])("ignores a late rejected play promise after %s", async (action) => {
    let reject;
    const dom = fixture({ play: () => new Promise((_, fail) => { reject = fail; }) });
    const onComplete = vi.fn();
    const countdown = mount(dom, { onComplete });
    if (action === "pause") countdown.setPaused(true);
    else countdown.destroy();
    reject(new Error("late rejection"));
    await Promise.resolve();
    vi.advanceTimersByTime(10000);
    expect(sound.startCountdownBgm).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    if (action === "destroy") {
      expect(dom.container.innerHTML).toBe("");
      expect(dom.handlers.size).toBe(0);
    }
  });

  it("completes once even when skip and media-ended are both called", () => {
    const dom = fixture();
    const onComplete = vi.fn();
    const countdown = mount(dom, { onComplete });
    countdown.skip();
    countdown.skip();
    dom.emit("ended");
    vi.advanceTimersByTime(7000);
    expect(onComplete).toHaveBeenCalledOnce();
  });
});
