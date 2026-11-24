import { describe, expect, it } from "vitest";
import { METRO_GLITTER_OPTIONS, DEFAULT_METRO_GLITTER, normalizeMetroGlitter } from "../src/theme/metroGlitter.js";
import { streakColorAt } from "../src/fx/risingLights.js";

describe("Retro Metro glitter styles", () => {
  it("offers lights, streaks, both and off, defaulting to both", () => {
    expect(METRO_GLITTER_OPTIONS.map((option) => option.id)).toEqual(["both", "lights", "streaks", "off"]);
    expect(DEFAULT_METRO_GLITTER).toBe("both");
    for (const bad of [undefined, null, "", "sparkles", 1]) expect(normalizeMetroGlitter(bad)).toBe("both");
    expect(normalizeMetroGlitter("streaks")).toBe("streaks");
  });

  it("colours streaks red at the top, gold in the middle and blue at the bottom", () => {
    const [rTop, , bTop] = streakColorAt(0);
    const [rMid, gMid, bMid] = streakColorAt(0.48);
    const [rLow, , bLow] = streakColorAt(1);
    expect(rTop).toBeGreaterThan(200);
    expect(bTop).toBeLessThan(60);
    expect(rMid).toBeGreaterThan(200);
    expect(gMid).toBeGreaterThan(180);
    expect(bMid).toBeLessThan(100);
    expect(bLow).toBeGreaterThan(200);
    expect(rLow).toBeLessThan(60);
    expect(streakColorAt(-1)).toEqual(streakColorAt(0));
    expect(streakColorAt(2)).toEqual(streakColorAt(1));
  });
});
