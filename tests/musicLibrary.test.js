import { describe, expect, it } from "vitest";
import {
  normalizeThemeNames,
  normalizeTrackSettings,
  normalizeMusicLibrary,
  mergeThemeNames,
  mergeMusicLibrary,
  themeIdForEventType,
  displayThemeName,
  eventTypeDisplayName,
  resolveActiveTrack,
  resolveTrackSettings,
  trackGain,
} from "../src/show/musicLibrary.js";

const manifest = {
  targetLoudnessLufs: -16,
  defaultThemeId: "folk",
  eventTypeThemes: { "classical-dance": "semiclassical", "folk-dance": "folk" },
  themes: [
    {
      id: "semiclassical",
      name: "Semi Classical Dance",
      order: 1,
      defaultTrackId: "classical-loop",
      tracks: [
        { id: "classical-loop", fileName: "classical-loop.ogg", name: "Classical Loop", loudnessLufs: -20, durationSec: 58 },
        { id: "alternate", fileName: "alternate.ogg", name: "Alternate", loudnessLufs: null, durationSec: 30 },
      ],
    },
    { id: "folk", name: "Folk Dance", order: 2, tracks: [{ id: "folk-loop", fileName: "folk-loop.ogg", name: "Folk Loop", loudnessLufs: -12 }] },
  ],
};

describe("music library settings", () => {
  it("normalizes theme names and drops invalid ids", () => {
    expect(normalizeThemeNames({ semiclassical: "  Edited   Name ", "bad id": "x", folk: 42 })).toEqual({
      semiclassical: "Edited Name",
      folk: "42",
    });
  });

  it("clamps track settings and only keeps a loop end after the loop start", () => {
    expect(normalizeTrackSettings({ trimDb: 99, crossfadeSec: 0.1, loopStartSec: 10, loopEndSec: 5, loopMode: "shuffle" })).toEqual({
      name: "",
      trimDb: 12,
      loopMode: "crossfade",
      crossfadeSec: 0.3,
      loopStartSec: 10,
      loopEndSec: null,
    });
    expect(normalizeTrackSettings({ loopStartSec: 2, loopEndSec: 2.5, loopMode: "seamless" })).toMatchObject({
      loopMode: "seamless",
      loopEndSec: 2.5,
    });
  });

  it("merges patches without erasing other themes or tracks", () => {
    const base = normalizeMusicLibrary({
      themes: { folk: { activeTrackId: "folk-loop", tracks: { "folk-loop": { trimDb: 2 } } } },
    });
    const merged = mergeMusicLibrary(base, {
      themes: { semiclassical: { activeTrackId: "alternate", tracks: { alternate: { name: "Slow" } } } },
    });
    expect(merged.themes.folk.activeTrackId).toBe("folk-loop");
    expect(merged.themes.folk.tracks["folk-loop"].trimDb).toBe(2);
    expect(merged.themes.semiclassical.activeTrackId).toBe("alternate");
    expect(merged.themes.semiclassical.tracks.alternate.name).toBe("Slow");

    expect(mergeThemeNames({ folk: "Folk" }, { semiclassical: "Semi" })).toEqual({ folk: "Folk", semiclassical: "Semi" });
  });

  it("resolves display names with config overrides and event label fallbacks", () => {
    expect(displayThemeName(manifest, { themeNames: { folk: "Janapada" } }, "folk")).toBe("Janapada");
    expect(displayThemeName(manifest, {}, "folk")).toBe("Folk Dance");
    expect(eventTypeDisplayName(manifest, {}, { id: "classical-dance", label: "SEMI CLASSICAL DANCE" })).toBe("Semi Classical Dance");
    expect(eventTypeDisplayName(manifest, {}, { id: "unmapped", label: "GROUP SONG" })).toBe("GROUP SONG");
    expect(themeIdForEventType(manifest, "classical-dance")).toBe("semiclassical");
  });

  it("falls back from a stored active track to the theme default and the first track", () => {
    const config = { musicLibrary: { themes: { semiclassical: { activeTrackId: "missing", tracks: {} } } } };
    expect(resolveActiveTrack(manifest, config, "semiclassical").id).toBe("classical-loop");
    expect(resolveActiveTrack(manifest, { musicLibrary: { themes: { semiclassical: { activeTrackId: "alternate" } } } }, "semiclassical").id).toBe("alternate");
    expect(resolveActiveTrack(manifest, {}, "unknown")).toBeNull();
  });

  it("uses stored track settings but falls back to the file name", () => {
    const config = { musicLibrary: { themes: { semiclassical: { tracks: { "classical-loop": { name: "", trimDb: -3 } } } } } };
    expect(resolveTrackSettings(config, "semiclassical", manifest.themes[0].tracks[0])).toMatchObject({
      name: "Classical Loop",
      trimDb: -3,
    });
  });

  it("falls back safely when the manifest cannot be loaded", () => {
    expect(displayThemeName(null, { themeNames: { folk: "Janapada" } }, "folk")).toBe("Janapada");
    expect(displayThemeName(null, {}, "folk")).toBe("");
    expect(eventTypeDisplayName(null, {}, { id: "folk-dance", label: "FOLK DANCE" })).toBe("FOLK DANCE");
    expect(themeIdForEventType(null, "folk-dance")).toBeNull();
    expect(resolveActiveTrack(null, {}, "folk")).toBeNull();
    expect(trackGain(null, null, { trimDb: 0 })).toBe(1);
  });

  it("only normalizes loudness when it was actually measured", () => {
    const settings = { trimDb: 0 };
    expect(trackGain(manifest, { loudnessLufs: null }, settings)).toBe(1);
    expect(trackGain(manifest, { loudnessLufs: -26 }, settings)).toBeCloseTo(10 ** 0.5, 3);
    expect(trackGain(manifest, { loudnessLufs: -26 }, { trimDb: -6 })).toBeCloseTo(10 ** 0.2, 3);
  });
});
