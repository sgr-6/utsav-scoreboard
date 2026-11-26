import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMusicLibraryPanel } from "../src/control/musicLibraryPanel.js";
import { escapeHtml } from "../src/util/html.js";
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

  it("applies only the operator's trim: the player already sets every track to full level", () => {
    // The old -16 LUFS target turned loud masters down (the standby loop by 10.4 dB).
    expect(trackGain(manifest, { loudnessLufs: -5.6 }, { trimDb: 0 })).toBe(1);
    expect(trackGain(manifest, { loudnessLufs: -26 }, { trimDb: 0 })).toBe(1);
    expect(trackGain(manifest, { loudnessLufs: null }, { trimDb: -6 })).toBeCloseTo(10 ** (-6 / 20), 6);
    expect(trackGain(manifest, {}, { trimDb: 3 })).toBeCloseTo(10 ** (3 / 20), 6);
  });
});

const audioThemes = JSON.parse(readFileSync(new URL("../audio-themes.json", import.meta.url), "utf8"));
const scannedManifest = JSON.parse(readFileSync(new URL("../public/audio-manifest.json", import.meta.url), "utf8"));
const newThemes = [
  ["teachers-dance", "teachers", "TEACHER'S DANCE"],
  ["retro-metro-dance", "retrometro", "RETRO V/S METRO"],
];

function withTestTracks(themeId) {
  return {
    ...scannedManifest,
    themes: scannedManifest.themes.map((theme) => theme.id === themeId ? {
      ...theme,
      defaultTrackId: "first",
      tracks: [
        { id: "first", fileName: "first.ogg", name: "First", path: `/audio/themes/${themeId}/first.ogg` },
        { id: "alternate", fileName: "alternate.ogg", name: "Alternate", path: `/audio/themes/${themeId}/alternate.ogg` },
      ],
    } : theme),
  };
}

function panelHarness(eventTypeId, libraryManifest = scannedManifest) {
  const elements = new Map();
  const root = {
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, {
        innerHTML: "", textContent: "", hidden: true, checked: false, value: "",
        duration: 0, currentTime: 0,
        addEventListener: vi.fn(), querySelectorAll: () => [],
      });
      return elements.get(selector);
    },
  };
  const view = {
    entries: [{ id: "entry", eventTypeId }],
    showState: { phase: "INTRO", entryId: "entry" },
    config: { musicLibrary: { themes: {} } },
  };
  const pushAudioConfig = vi.fn();
  const notify = vi.fn();
  vi.stubGlobal("document", { activeElement: null });
  const panel = createMusicLibraryPanel({
    root, backend: {}, getView: () => view, getManifest: () => libraryManifest,
    notify, pushAudioConfig, reloadManifest: vi.fn(),
  });
  panel.paint();
  return { elements, view, pushAudioConfig, notify };
}

describe("teachers and retro metro music themes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(newThemes)("maps %s to its scanned theme and editable display label", (eventTypeId, themeId, name) => {
    expect(audioThemes.eventTypeThemes[eventTypeId]).toBe(themeId);
    expect(audioThemes.themes.find((theme) => theme.id === themeId)).toMatchObject({
      folder: themeId, name, kind: "theme",
    });
    expect(scannedManifest.eventTypeThemes[eventTypeId]).toBe(themeId);
    expect(scannedManifest.themes.find((theme) => theme.id === themeId)).toMatchObject({
      folder: themeId, name, kind: "theme",
    });
    expect(themeIdForEventType(scannedManifest, eventTypeId)).toBe(themeId);
    expect(displayThemeName(scannedManifest, {}, themeId)).toBe(name);
    expect(eventTypeDisplayName(scannedManifest, {}, { id: eventTypeId, label: "Seed label" })).toBe(name);
    const config = { themeNames: { [themeId]: "Edited name" } };
    expect(eventTypeDisplayName(scannedManifest, config, { id: eventTypeId })).toBe("Edited name");
  });

  it.each(newThemes)("plays its own scanned track for %s instead of borrowing another theme", (eventTypeId, themeId) => {
    const theme = scannedManifest.themes.find((item) => item.id === themeId);
    expect(theme.tracks).toHaveLength(1);
    const track = resolveActiveTrack(scannedManifest, {}, themeId);
    expect(track.theme).toBe(themeId);
    expect(track.path).toBe(`/audio/themes/${themeId}/${theme.tracks[0].fileName}`);
    const config = { musicLibrary: { themes: { [themeId]: { activeTrackId: "missing", tracks: {} } } } };
    expect(resolveActiveTrack(scannedManifest, config, themeIdForEventType(scannedManifest, eventTypeId)).theme).toBe(themeId);
    expect(resolveActiveTrack(null, config, themeId)).toBeNull();
  });

  it.each(newThemes)("selects and retains per-theme track settings for %s when tracks arrive", (eventTypeId, themeId) => {
    const populated = withTestTracks(themeId);
    const config = { musicLibrary: normalizeMusicLibrary({ themes: {
      [themeId]: { activeTrackId: "alternate", tracks: { alternate: { trimDb: -3, loopMode: "seamless" } } },
    } }) };
    const active = resolveActiveTrack(populated, config, themeIdForEventType(populated, eventTypeId));
    expect(active.id).toBe("alternate");
    expect(resolveTrackSettings(config, themeId, active)).toMatchObject({ name: "Alternate", trimDb: -3, loopMode: "seamless" });
    config.musicLibrary.themes[themeId].activeTrackId = "missing";
    expect(resolveActiveTrack(populated, config, themeId).id).toBe("first");
    const noDefault = {
      ...populated,
      themes: populated.themes.map((theme) => theme.id === themeId ? { ...theme, defaultTrackId: "missing" } : theme),
    };
    expect(resolveActiveTrack(noDefault, config, themeId).id).toBe("first");
  });

  it.each(newThemes)("lists the supplied track for %s in the existing panel", (eventTypeId, themeId, name) => {
    const { elements, notify } = panelHarness(eventTypeId);
    const theme = scannedManifest.themes.find((item) => item.id === themeId);
    const track = resolveActiveTrack(scannedManifest, {}, themeId);
    expect(elements.get(".library-warnings").innerHTML).not.toContain(`Theme "${name}" has no usable tracks.`);
    expect(elements.get(".library-themes").innerHTML).toContain(`data-theme="${themeId}"`);
    expect(elements.get(".library-themes").innerHTML).toContain(`value="${escapeHtml(name)}"`);
    expect(elements.get(".library-themes").innerHTML).toContain("1 track");
    expect(elements.get(".library-themes").innerHTML).toContain(escapeHtml(theme.tracks[0].fileName));
    expect(elements.get(".library-now").textContent).toBe(`Stage: ${name} · ${track.name}`);
    expect(notify).not.toHaveBeenCalled();
  });

  it.each(newThemes)("persists an operator selection for %s through the existing panel", (eventTypeId, themeId, name) => {
    const { elements, view, pushAudioConfig } = panelHarness(eventTypeId, withTestTracks(themeId));
    const change = elements.get(".library-themes").addEventListener.mock.calls.find(([event]) => event === "change")[1];
    const row = { dataset: { theme: themeId, track: "alternate" } };
    change({ target: { type: "radio", closest: (selector) => selector === ".lib-track" ? row : null } });
    expect(view.config.musicLibrary.themes[themeId].activeTrackId).toBe("alternate");
    expect(pushAudioConfig).toHaveBeenCalledExactlyOnceWith({
      musicLibrary: { themes: { [themeId]: { activeTrackId: "alternate", tracks: {} } } },
    });
    expect(elements.get(".library-now").textContent).toBe(`Stage: ${name} · Alternate`);
  });

  it("retains semiclassical, folk and standby defaults", () => {
    expect(scannedManifest.defaultThemeId).toBe("semiclassical");
    expect(themeIdForEventType(scannedManifest, "classical-dance")).toBe("semiclassical");
    expect(themeIdForEventType(scannedManifest, "folk-dance")).toBe("folk");
    // Only the owner's selected tracks are kept in the library (24 Nov 2026).
    expect(resolveActiveTrack(scannedManifest, {}, "semiclassical").id).toBe("semi-classical-2");
    expect(resolveActiveTrack(scannedManifest, {}, "folk").id).toBe("folk-2");
    const standby = scannedManifest.themes.find((theme) => theme.kind === "standby");
    expect(standby.id).toBe("standby");
    expect(resolveActiveTrack(scannedManifest, {}, standby.id).id).toBe("royal-loop");
  });
});
