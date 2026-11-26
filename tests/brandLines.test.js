import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeBrandLines, brandLinesError, defaultBrandLines, BRAND_LINES } from "../src/show/brandLines.js";
import { createMemoryAdapter } from "../src/backend/memoryAdapter.js";

describe("title lines (group, fest, occasion)", () => {
  it("defaults to the designed order, sizes and spacing", () => {
    expect(BRAND_LINES.map((line) => line.field)).toEqual(["primaryBrand", "festName", "occasion"]);
    expect(normalizeBrandLines(undefined)).toEqual(defaultBrandLines());
    expect(defaultBrandLines()).toEqual({
      lines: [
        { id: "primary", size: 100, visible: true },
        { id: "fest", size: 100, visible: true },
        { id: "occasion", size: 100, visible: true },
      ],
      gap: 100,
    });
  });

  it("keeps the chosen order, clamps sizes and fills in missing lines", () => {
    const out = normalizeBrandLines({
      lines: [{ id: "occasion", size: 999, visible: false }, { id: "fest", size: 10 }, { id: "bogus" }, { id: "fest", size: 150 }],
      gap: -5,
    });
    expect(out.lines).toEqual([
      { id: "occasion", size: 250, visible: false },
      { id: "fest", size: 40, visible: true },
      { id: "primary", size: 100, visible: true },
    ]);
    expect(out.gap).toBe(0);
  });

  it("rejects incomplete or out-of-range patches", () => {
    const good = { lines: [{ id: "fest", size: 120, visible: true }, { id: "primary", size: 100, visible: true }, { id: "occasion", size: 80, visible: false }], gap: 150 };
    expect(brandLinesError(good)).toBe("");
    expect(brandLinesError({ ...good, lines: good.lines.slice(0, 2) })).not.toBe("");
    expect(brandLinesError({ ...good, lines: [good.lines[0], good.lines[0], good.lines[2]] })).not.toBe("");
    expect(brandLinesError({ ...good, lines: [{ ...good.lines[0], size: 300 }, good.lines[1], good.lines[2]] })).not.toBe("");
    expect(brandLinesError({ ...good, lines: [{ ...good.lines[0], visible: "yes" }, good.lines[1], good.lines[2]] })).not.toBe("");
    expect(brandLinesError({ ...good, gap: 900 })).not.toBe("");
    expect(brandLinesError(null)).not.toBe("");
  });

  describe("in rehearsal", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
  it("is saved through the operator config", async () => {
    const backend = createMemoryAdapter();
    let view = null;
    backend.onView((next) => { view = next; });
    backend.connect();
    await backend.login("0000");
    await vi.advanceTimersByTimeAsync(0);
    expect(view.config.brandLines).toEqual(defaultBrandLines());
    const patch = { lines: [{ id: "fest", size: 130, visible: true }, { id: "primary", size: 90, visible: true }, { id: "occasion", size: 100, visible: false }], gap: 50 };
    await backend.updateConfig({ brandLines: patch });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.config.brandLines).toEqual(patch);
    await expect(backend.updateConfig({ brandLines: { lines: [], gap: 100 } })).rejects.toThrow(/Title lines/);
  });
  });
});

describe("numbers at cap height", async () => {
  const { capNumbers, escapeHtml } = await import("../src/util/html.js");
  it("wraps every run of digits and leaves escaped characters whole", () => {
    expect(capNumbers(escapeHtml("18th Founder's Day & BGS UTSAV 2026"))).toBe(
      '<span class="cap-num">18</span>th Founder&#39;s Day &amp; BGS UTSAV <span class="cap-num">2026</span>',
    );
    expect(capNumbers("BGS UTSAV")).toBe("BGS UTSAV");
    expect(capNumbers(undefined)).toBe("");
  });
});
