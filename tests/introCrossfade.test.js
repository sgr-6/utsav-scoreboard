import { describe, expect, it } from "vitest";
import { CROSSFADE, planCrossfade } from "../src/stage/introCrossfade.js";

describe("intro -> countdown crossfade plan", () => {
  it("prepares the countdown, then crossfades it in to land exactly on the switch", () => {
    const plan = planCrossfade(6000);
    expect(plan).toEqual({ prepareAt: 4400, fadeAt: 5000, fadeMs: 1000 });
    expect(plan.fadeAt + plan.fadeMs).toBe(6000);
    expect(plan.fadeAt - plan.prepareAt).toBe(CROSSFADE.prepMs);
  });

  it("joining late shortens the preparation first, then the fade, which still ends on the switch", () => {
    const shortPrep = planCrossfade(1300);
    expect(shortPrep).toEqual({ prepareAt: 0, fadeAt: 300, fadeMs: 1000 });
    const shortFade = planCrossfade(700);
    expect(shortFade.prepareAt).toBe(0);
    expect(shortFade.fadeMs).toBe(500);
    expect(shortFade.fadeAt + shortFade.fadeMs).toBe(700);
  });

  it("gives up when there is too little warning (the crossfade after the switch is used instead)", () => {
    expect(planCrossfade(CROSSFADE.minLeadMs - 1)).toBeNull();
    expect(planCrossfade(0)).toBeNull();
    expect(planCrossfade(-500)).toBeNull();
    expect(planCrossfade(NaN)).toBeNull();
  });

  it("eases in and out, and never passes through black or white", () => {
    expect(CROSSFADE.easing).toBe("cubic-bezier(0.4, 0, 0.2, 1)");
    expect(CROSSFADE).not.toHaveProperty("holdMs");
  });
});
