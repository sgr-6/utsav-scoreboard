import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { beatPlan, countdownState, pulseAt, sceneThemeFor, SCENE_TIMING } from "../src/stage/countdownScene.js";
import { resolvePack } from "../src/theme/eventTypeRegistry.js";

describe("drawn countdown timing", () => {
  it("shows 7..1, one number per second, changing exactly on the beat", () => {
    const digits = [0, 0.5, 0.999, 1, 2.2, 5.999, 6, 6.9, 7].map((t) => countdownState(t, 7).digit);
    expect(digits).toEqual([7, 7, 7, 6, 5, 2, 1, 1, 1]);
    expect(countdownState(3.25, 7)).toMatchObject({ beat: 3, digit: 4 });
    expect(countdownState(3.25, 7).sinceBeat).toBeCloseTo(0.25, 6);
    // Clamped either side of the countdown.
    expect(countdownState(-2, 7)).toMatchObject({ t: 0, digit: 7, beat: 0 });
    expect(countdownState(12, 7)).toMatchObject({ t: 7, digit: 1, remaining: 0 });
  });

  it("pulses with a lub on every second and a softer dub 0.3 s later, never speeding up", () => {
    expect(pulseAt(0)).toBe(1);
    expect(pulseAt(SCENE_TIMING.dubSec)).toBeCloseTo(0.55, 6);
    expect(pulseAt(0.9)).toBeLessThan(0.1);
    expect(pulseAt(-0.1)).toBe(0);
    // The envelope depends only on time since the beat, so every second pulses identically.
    for (let second = 0; second < 7; second++) {
      expect(pulseAt(countdownState(second + 0.1, 7).sinceBeat)).toBeCloseTo(pulseAt(0.1), 6);
    }
  });

  it("plans one heartbeat per number from the same clock as the picture", () => {
    expect(beatPlan(0, 7, 0.02).map((b) => b.at)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(beatPlan(0, 7, 0.02)[0]).toEqual({ at: 0, delay: 0, offset: 0.02 });
    expect(beatPlan(0, 7, 0.02)[1].delay).toBeCloseTo(0.98, 6);
    // A late stage: the number that just appeared still gets its beat at once...
    expect(beatPlan(2.2, 7, 0.02)[0]).toMatchObject({ at: 2, delay: 0, offset: 0.02 });
    // ...an older one is left for the next number.
    expect(beatPlan(2.6, 7, 0.02).map((b) => b.at)).toEqual([3, 4, 5, 6]);
    expect(beatPlan(7, 7, 0.02)).toEqual([]);
  });

  it("prepared ahead of its start (behind the intro's dip to black), the first beat still lands on time", () => {
    // 0.7 s before the start: every beat waits, the first lub at exactly the start.
    const plan = beatPlan(-0.7, 7, 0.02);
    expect(plan.map((b) => b.at)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(plan[0].offset).toBe(0);
    expect(plan[0].delay + 0.02).toBeCloseTo(0.7, 6);
    expect(plan[6].delay + 0.02).toBeCloseTo(6.7, 6);
  });

  it("matches each festival theme with its own design", () => {
    const themeFor = (theme) => sceneThemeFor(resolvePack({ pack: { theme } }));
    expect(themeFor("folk")).toBe("folk");
    expect(themeFor("classical")).toBe("classical");
    expect(themeFor("semiclassical")).toBe("classical");
    expect(themeFor("teachers")).toBe("teachers");
    expect(themeFor("retrometro")).toBe("retrometro");
    expect(sceneThemeFor(null)).toBe("folk");
  });

  it("is drawn on a device-pixel canvas, never a pre-rendered video", () => {
    const source = readFileSync(new URL("../src/stage/countdownScene.js", import.meta.url), "utf8");
    expect(source).toMatch(/devicePixelRatio/);
    expect(source).not.toMatch(/createElement\("video"\)/);
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.stage-countdown-canvas \{[^}]*width: 100%/);
  });
});

describe("heart countdown", async () => {
  const { heartBeatAt, HEART, SCENE_TIMING } = await import("../src/stage/countdownScene.js");
  const { COUNTDOWN_STYLES, normalizeCountdownStyle } = await import("../src/show/revealLayout.js");

  it("squeezes on the lub and less on the dub, then rests, like the reference heart", () => {
    expect(heartBeatAt(-0.1)).toBe(0);
    expect(heartBeatAt(0)).toBe(0);
    expect(heartBeatAt(HEART.attackSec)).toBeCloseTo(1, 5);                       // the lub
    const dubPeak = heartBeatAt(SCENE_TIMING.dubSec + HEART.attackSec);
    expect(dubPeak).toBeGreaterThan(0.6);
    expect(dubPeak).toBeLessThan(0.75);                                             // the smaller dub
    expect(heartBeatAt(0.9)).toBeLessThan(0.05);                                    // at rest before the next beat
    expect(HEART.contract).toBeGreaterThan(0.05);
    expect(HEART.contract).toBeLessThan(0.12);                                      // ~10 % like the reference
  });

  it("offers the heart in the theme colour (default), in red, or the previous rings", () => {
    expect(COUNTDOWN_STYLES.map((option) => option.id)).toEqual(["heart-theme", "heart-red", "rings"]);
    expect(normalizeCountdownStyle("heart-red")).toBe("heart-red");
    expect(normalizeCountdownStyle("hearts")).toBe("heart-theme");
    expect(normalizeCountdownStyle(undefined)).toBe("heart-theme");
  });
});
