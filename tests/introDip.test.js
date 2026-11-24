import { describe, expect, it } from "vitest";
import { DIP, planDip } from "../src/stage/introDip.js";

describe("intro -> countdown dip plan", () => {
  it("fits the whole dip before the switch: 0.7 s out, 0.15 s black, 0.7 s in", () => {
    const plan = planDip(6000);
    expect(plan).toEqual({ outAt: 4450, outMs: 700, blackAt: 5150, inAt: 5300, inMs: 700 });
    // Black is reached when the fade-out ends, and the fade-in ends exactly on the switch.
    expect(plan.outAt + plan.outMs).toBe(plan.blackAt);
    expect(plan.inAt + plan.inMs).toBe(6000);
    expect(plan.inAt - plan.blackAt).toBe(DIP.holdMs);
  });

  it("joining late shortens the hold and the fade-out, never the fade-in", () => {
    const plan = planDip(1200);
    expect(plan.outAt).toBe(0);
    expect(plan.inMs).toBe(DIP.inMs);
    expect(plan.inAt + plan.inMs).toBe(1200);
    expect(plan.outMs + (plan.inAt - plan.blackAt)).toBe(500);
    expect(plan.inAt - plan.blackAt).toBeLessThanOrEqual(DIP.holdMs);
  });

  it("gives up when there is no time for a full fade-in (the manual dip is used instead)", () => {
    expect(planDip(DIP.inMs + DIP.minLeadMs - 1)).toBeNull();
    expect(planDip(0)).toBeNull();
    expect(planDip(-500)).toBeNull();
    expect(planDip(NaN)).toBeNull();
  });

  it("uses ease-out to leave the intro and ease-in to bring the countdown up", () => {
    expect(DIP.outEasing).toBe("cubic-bezier(0, 0, 0.2, 1)");
    expect(DIP.inEasing).toBe("cubic-bezier(0.4, 0, 1, 1)");
  });
});
