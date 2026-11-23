import { describe, expect, it } from "vitest";
import {
  VIDEO_CUE_DEFAULTS,
  countdownDurationMs,
  findCountdownVideo,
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

  it.each(["folk-dance", "classical-dance", "retro", "unknown"])("keeps the standard countdown for unselected older category %s", (categoryId) => {
    expect(resolveCountdownVideo(manifest, {}, categoryId)).toBeNull();
    expect(resolveCountdownVideo(manifest, { countdownVideos: { [categoryId]: { video: null } } }, categoryId)).toBeNull();
    expect(countdownDurationMs(manifest, {}, categoryId)).toBe(COUNTDOWN_DURATION_MS);
  });

  describe.each(["teachers-dance", "retro-metro-dance"])("folk film alias for %s", (categoryId) => {
    it("defaults to the existing folk countdown without changing empty saved config", () => {
      const configs = [
        undefined,
        null,
        Object.freeze({}),
        Object.freeze({ countdownVideos: Object.freeze({}) }),
        Object.freeze({ countdownVideos: Object.freeze({ [categoryId]: Object.freeze({}) }) }),
      ];
      for (const config of configs) {
        const resolved = resolveCountdownVideo(manifest, config, categoryId);
        expect(resolved.video).toBe(manifest.videos[0]);
        expect(resolved.video.path).toBe("/video/countdown/folk-dance/countdown.mp4");
        expect(resolved.video.durationSec).toBe(12);
        expect(resolved).toMatchObject({ startOffset: 3, revealCue: 10, volume: 1, durationMs: 7000 });
        expect(countdownDurationMs(manifest, config, categoryId)).toBe(7000);
      }
    });

    it("exposes the folk films and their original IDs for operator selections", () => {
      expect(videosForCategory(manifest, categoryId)).toEqual([manifest.videos[0], manifest.videos[1]]);
      expect(findCountdownVideo(manifest, categoryId, "countdown")).toBe(manifest.videos[0]);
      expect(findCountdownVideo(manifest, categoryId, "alt")).toBe(manifest.videos[1]);
      expect(findCountdownVideo(manifest, categoryId, "ghost")).toBeNull();
      const classicalOnly = { videos: [manifest.videos[2]] };
      expect(videosForCategory(classicalOnly, categoryId)).toEqual([]);
      expect(findCountdownVideo(classicalOnly, categoryId, "countdown")).toBeNull();
    });

    it.each([null, "", "ghost", 42])("does not replace an explicit disabled or invalid choice (%s) with the default", (video) => {
      const config = { countdownVideos: { [categoryId]: { video } } };
      expect(resolveCountdownVideo(manifest, config, categoryId)).toBeNull();
      expect(countdownDurationMs(manifest, config, categoryId)).toBe(COUNTDOWN_DURATION_MS);
    });

    it("falls back without a manifest or the exact default track, not to another film", () => {
      for (const unavailable of [null, {}, { videos: [] }, { videos: [manifest.videos[1], manifest.videos[2]] }]) {
        expect(resolveCountdownVideo(unavailable, {}, categoryId)).toBeNull();
        expect(countdownDurationMs(unavailable, {}, categoryId)).toBe(COUNTDOWN_DURATION_MS);
        expect(videosForCategory(unavailable, categoryId)).not.toContain(manifest.videos[0]);
      }
    });

    it("normalizes reused IDs without erasing them and still rejects missing tracks", () => {
      for (const video of ["countdown", "alt"]) {
        const raw = { [categoryId]: { video, startOffset: 2, revealCue: 9, volume: 0.4 } };
        const normalized = normalizeCountdownVideos(raw, manifest);
        expect(normalized).toEqual(raw);
        expect(resolveCountdownVideo(manifest, { countdownVideos: normalized }, categoryId)).toMatchObject({
          video: findCountdownVideo(manifest, categoryId, video), startOffset: 2, revealCue: 9, volume: 0.4,
        });
      }
      const missing = normalizeCountdownVideos({ [categoryId]: { video: "ghost" } }, manifest);
      expect(missing[categoryId].video).toBeNull();
      expect(resolveCountdownVideo(manifest, { countdownVideos: missing }, categoryId)).toBeNull();
      expect(normalizeCountdownVideos({ [categoryId]: { video: "ghost" } }, null)[categoryId].video).toBe("ghost");
      expect(normalizeCountdownVideos({}, manifest)).toEqual({});
    });
  });

  it("honours independent film choices, cues and volumes without inheriting folk settings", () => {
    const config = Object.freeze({
      countdownVideos: Object.freeze({
        "folk-dance": Object.freeze({ video: "ghost", startOffset: 8, revealCue: 12, volume: 0 }),
        "teachers-dance": Object.freeze({ video: "alt", startOffset: 0, revealCue: 11.5, volume: 0.25 }),
        "retro-metro-dance": Object.freeze({ video: "countdown", startOffset: 4, revealCue: 9, volume: 0.75 }),
      }),
    });
    const teachers = resolveCountdownVideo(manifest, config, "teachers-dance");
    expect(teachers.video).toBe(manifest.videos[1]);
    expect(teachers).toMatchObject({ startOffset: 0, revealCue: 11.5, volume: 0.25, durationMs: 11500 });
    expect(countdownDurationMs(manifest, config, "teachers-dance")).toBe(11500);
    const retroMetro = resolveCountdownVideo(manifest, config, "retro-metro-dance");
    expect(retroMetro.video).toBe(manifest.videos[0]);
    expect(retroMetro).toMatchObject({ startOffset: 4, revealCue: 9, volume: 0.75, durationMs: 5000 });
    expect(countdownDurationMs(manifest, config, "retro-metro-dance")).toBe(5000);
    const folkOnly = { countdownVideos: { "folk-dance": config.countdownVideos["folk-dance"] } };
    for (const categoryId of ["teachers-dance", "retro-metro-dance"]) {
      expect(resolveCountdownVideo(manifest, folkOnly, categoryId)).toMatchObject({
        video: manifest.videos[0], startOffset: 3, revealCue: 10, volume: 1, durationMs: 7000,
      });
    }
  });

  it("still resolves explicit classical selections in their own manifest theme", () => {
    const config = { countdownVideos: { "classical-dance": { video: "countdown" }, retro: { video: "countdown" } } };
    expect(resolveCountdownVideo(manifest, config, "classical-dance").video).toBe(manifest.videos[2]);
    expect(resolveCountdownVideo(manifest, config, "retro")).toBeNull();
    expect(normalizeCountdownVideos({ retro: { video: "countdown" } }, manifest).retro.video).toBeNull();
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