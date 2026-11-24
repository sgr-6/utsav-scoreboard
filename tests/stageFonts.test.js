import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeStageFonts, stageFontFor, showRevealFestCaption, STAGE_FONT_OPTIONS } from "../src/show/stageFonts.js";
import { renderBackdrop } from "../src/stage/backdrops.js";
import { createMemoryAdapter } from "../src/backend/memoryAdapter.js";

describe("stage font per theme", () => {
  it("defaults every theme to Bevan, the Teacher's Dance lettering", () => {
    expect(STAGE_FONT_OPTIONS.map((option) => option.id)).toEqual(["bevan", "theme"]);
    for (const id of ["folk-dance", "classical-dance", "teachers-dance", "retro-metro-dance", null]) {
      expect(stageFontFor({}, id)).toBe("bevan");
    }
    expect(stageFontFor({ stageFonts: { "folk-dance": "theme" } }, "folk-dance")).toBe("theme");
    expect(stageFontFor({ stageFonts: { "folk-dance": "theme" } }, "classical-dance")).toBe("bevan");
  });

  it("keeps only known themes and fonts", () => {
    expect(normalizeStageFonts({ "folk-dance": "theme", "retro-metro-dance": "bevan", bad: "comic", "Bad Key": "theme" }))
      .toEqual({ "folk-dance": "theme", "retro-metro-dance": "bevan" });
    for (const junk of [null, "bevan", ["theme"], 3]) expect(normalizeStageFonts(junk)).toEqual({});
  });

  it("shows the fest name under Swamiji unless switched off", () => {
    expect(showRevealFestCaption({})).toBe(true);
    expect(showRevealFestCaption({ revealFestCaption: true })).toBe(true);
    expect(showRevealFestCaption({ revealFestCaption: false })).toBe(false);
  });
});

describe("score screen: nothing behind the judges' scores", () => {
  it.each([
    ["marigold", 2], ["temple", 2], ["classical", 3], ["chalkboard", 8], ["metro", 1],
  ])("%s marks its right-hand pieces that sit in the judges' column", (kind, count) => {
    const html = renderBackdrop({ backdrop: { kind } }, "show");
    expect(html.match(/bd-judge-side/g)).toHaveLength(count);
  });
});

describe("stage fonts and caption in rehearsal", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stores one theme's font without touching the others, and the caption switch", async () => {
    const backend = createMemoryAdapter();
    let view = null;
    backend.onView((next) => { view = next; });
    backend.connect();
    await backend.login("0000");
    await vi.advanceTimersByTimeAsync(0);
    expect(view.config.stageFonts).toEqual({});
    expect(view.config.revealFestCaption).toBe(true);

    await backend.updateConfig({ stageFonts: { "folk-dance": "theme" } });
    await backend.updateConfig({ stageFonts: { "retro-metro-dance": "theme" } });
    await backend.updateConfig({ revealFestCaption: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.config.stageFonts).toEqual({ "folk-dance": "theme", "retro-metro-dance": "theme" });
    expect(view.config.revealFestCaption).toBe(false);

    // Heartbeat focus: off by default, stored as a plain on/off.
    expect(view.config.heartbeatFocus).toBe(false);
    await backend.updateConfig({ heartbeatFocus: "yes" });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.config.heartbeatFocus).toBe(true);
    await backend.updateConfig({ heartbeatFocus: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.config.heartbeatFocus).toBe(false);
    await expect(backend.updateConfig({ stageFonts: { "folk-dance": "comic" } })).rejects.toThrow(/Stage font/);
    await expect(backend.updateConfig({ revealFestCaption: "yes" })).rejects.toThrow(/caption/);
    expect(view.config.stageFonts["folk-dance"]).toBe("theme");
  });
});
