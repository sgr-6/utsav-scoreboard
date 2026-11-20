import { describe, expect, it } from "vitest";
import {
  VIDEO_CUE_DEFAULTS,
  countdownDurationMs,
  mergeCountdownVideos,
  normalizeCountdownVideos,
  resolveCountdownVideo,
  videosForCategory,
} from "../src/show/countdownVideoConfig.js";
import { COUNTDOWN_DURATION_MS } from "../src/show/stateMachine.js";

const manifest = {
  videos: [
    { id: "countdown", theme: "folk-dance", path: "/video/countdown/folk-dance/countdown.mp4", durationSec: 12, startOffset: 3, burstTime: 10, countdownEnd: 10 },
    { id: "alt", theme: "folk-dance", path: "/video/countdown/folk-dance/alt.mp4", durationSec: 12, startOffset: 0, burstTime: 10, countdownEnd: 10 },
    { id: "countdown", theme: "classical-dance", path: "/video/countdown/classical-dance/countdown.mp4", durationSec: 12, startOffset: 3, burstTime: 10, countdownEnd: 10 },
  ],
};

describe("countdown video config", () => {
  it("lists only the videos whose subfolder matches the category", () => {
    expect(videosForCategory(manifest, "folk-dance").map((v) => v.id)).toEqual(["countdown", "alt"]);
    expect(videosForCategory(manifest, "retro")).toEqual([]);
  });

  it("falls back to the standard countdown when no film is selected", () => {
    expect(resolveCountdownVideo(manifest, {}, "folk-dance")).toBeNull();
    expect(resolveCountdownVideo(manifest, { countdownVideos: { "folk-dance": { video: null } } }, "folk-dance")).toBeNull();
    expect(countdownDurationMs(manifest, {}, "folk-dance")).toBe(COUNTDOWN_DURATION_MS);
  });

  it("reveals at the burst seven seconds after a 3s start by default", () => {
    const resolved = resolveCountdownVideo(manifest, { countdownVideos: { "folk-dance": { video: "countdown" } } }, "folk-dance");
    expect(resolved.startOffset).toBe(VIDEO_CUE_DEFAULTS.startOffset);
    expect(resolved.revealCue).toBe(VIDEO_CUE_DEFAULTS.burstTime);
    expect(resolved.durationMs).toBe(7000);
    expect(countdownDurationMs(manifest, { countdownVideos: { "folk-dance": { video: "countdown" } } }, "folk-dance")).toBe(7000);
  });

  it("honours a full-length countdown and a delayed reveal", () => {
    const config = { countdownVideos: { "folk-dance": { video: "alt", startOffset: 0, revealCue: 11.5 } } };
    const resolved = resolveCountdownVideo(manifest, config, "folk-dance");
    expect(resolved.startOffset).toBe(0);
    expect(resolved.revealCue).toBe(11.5);
    expect(resolved.durationMs).toBe(11500);
  });

  it("clamps cues inside the film and keeps the reveal after the start", () => {
    const config = { countdownVideos: { "folk-dance": { video: "countdown", startOffset: 99, revealCue: -4, volume: 5 } } };
    const resolved = resolveCountdownVideo(manifest, config, "folk-dance");
    expect(resolved.startOffset).toBeLessThanOrEqual(11.5);
    expect(resolved.revealCue).toBeGreaterThan(resolved.startOffset);
    expect(resolved.revealCue).toBeLessThanOrEqual(12);
    expect(resolved.volume).toBe(1);
  });

  it("ignores a selected film that is not in the manifest", () => {
    expect(resolveCountdownVideo(manifest, { countdownVideos: { "folk-dance": { video: "ghost" } } }, "folk-dance")).toBeNull();
    expect(resolveCountdownVideo(null, { countdownVideos: { "folk-dance": { video: "countdown" } } }, "folk-dance")).toBeNull();
  });

  it("merges per category so two operators cannot erase each other", () => {
    const before = { "folk-dance": { video: "countdown", volume: 0.5 }, "classical-dance": { video: "countdown" } };
    const merged = mergeCountdownVideos(before, { "folk-dance": { revealCue: 10.5 } });
    expect(merged["folk-dance"]).toEqual({ video: "countdown", volume: 0.5, revealCue: 10.5 });
    expect(merged["classical-dance"]).toEqual({ video: "countdown" });
    expect(mergeCountdownVideos(merged, { "classical-dance": null })["classical-dance"]).toBeUndefined();
  });

  it("normalizes clamps and vetoes unknown films only when a manifest is known", () => {
    const raw = { "folk-dance": { video: "ghost", startOffset: -2, revealCue: 900, volume: 3 } };
    const withManifest = normalizeCountdownVideos(raw, manifest);
    expect(withManifest["folk-dance"].video).toBeNull();
    expect(withManifest["folk-dance"].startOffset).toBe(0);
    expect(withManifest["folk-dance"].revealCue).toBe(600);
    expect(withManifest["folk-dance"].volume).toBe(1);
    const stale = normalizeCountdownVideos({ "folk-dance": { video: "countdown" } }, null);
    expect(stale["folk-dance"].video).toBe("countdown");
  });
});