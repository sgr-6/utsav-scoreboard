import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isSquareScreen, SQUARE_BASE } from "../src/stage/stageAspect.js";
import { borderSvg } from "../src/stage/backdrops.js";

describe("square stage screens", () => {
  it("treats 1:1, 5:4 and 4:3 as square and 16:9 / 16:10 as wide", () => {
    expect(isSquareScreen(1080, 1080)).toBe(true);
    expect(isSquareScreen(1280, 1024)).toBe(true);
    expect(isSquareScreen(1440, 1080)).toBe(true);
    expect(isSquareScreen(1920, 1080)).toBe(false);
    expect(isSquareScreen(1920, 1200)).toBe(false);
    expect(isSquareScreen(0, 1080)).toBe(false);
    expect(SQUARE_BASE).toBe(1350);
  });

  it("re-joins the frame artwork for square screens instead of stretching it", () => {
    const frame = borderSvg();
    expect(frame.match(/<img\b/g)).toHaveLength(1);          // the 16:9 image, unchanged
    expect(frame).toContain('class="stage-frame-art stage-frame-square"');
    expect(frame).toMatch(/sf-left.*sf-right.*sf-centre/);
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    expect(css).toContain(".stage-frame-square { display: none; }");
    expect(css).toContain('.stage-root[data-aspect="square"][data-typography] .stage-frame-art:not(.stage-frame-square) { display: none; }');
    // Left third, centre third, right third: no overlap, so the rail never draws twice.
    expect(css).toContain(".stage-frame-square .sf-left { left: 0; width: 33%;");
    expect(css).toContain(".stage-frame-square .sf-centre { left: 33%; width: 34%;");
    expect(css).toContain(".stage-frame-square .sf-right { left: 67%; right: 0;");
  });
});

describe("score screen layout and intro logo options", async () => {
  const { normalizeRevealLayout, normalizeBrandLogoPosition, REVEAL_LAYOUTS, BRAND_LOGO_POSITIONS } = await import("../src/show/revealLayout.js");
  const { createMemoryAdapter } = await import("../src/backend/memoryAdapter.js");

  it("offers the original layout by default and Swamiji-on-top as the switch", () => {
    expect(REVEAL_LAYOUTS.map((layout) => layout.id)).toEqual(["classic", "guru-top"]);
    expect(normalizeRevealLayout("guru-top")).toBe("guru-top");
    expect(normalizeRevealLayout("sideways")).toBe("classic");
    expect(BRAND_LOGO_POSITIONS.map((option) => option.id)).toEqual(["beside", "above"]);
    expect(normalizeBrandLogoPosition("above")).toBe("above");
    expect(normalizeBrandLogoPosition(undefined)).toBe("beside");
  });

  it("stores both choices in rehearsal and rejects unknown values", async () => {
    const backend = createMemoryAdapter();
    await backend.login("0000");
    let view;
    backend.onView((next) => { view = next; });
    await backend.updateConfig({ revealLayout: "guru-top", brandLogoPosition: "above" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(view.config).toMatchObject({ revealLayout: "guru-top", brandLogoPosition: "above" });
    await expect(backend.updateConfig({ revealLayout: "sideways" })).rejects.toThrow("Score screen layout must be");
    await expect(backend.updateConfig({ brandLogoPosition: "below" })).rejects.toThrow("Logo position must be");
  });

  it("styles both choices for wide and square screens", () => {
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    expect(css).toContain('grid-template-areas: "guru guru" "name name" "badge cards";');
    expect(css).toContain('.stage-root[data-reveal-layout="guru-top"] .reveal-stage { display: contents; }');
    expect(css).toContain('.stage-root[data-aspect="square"][data-typography][data-reveal-layout="guru-top"] .reveal-guru');
    expect(css).toContain('.stage-root[data-brand-logo="above"] .cinematic-intro .cinema-brand { flex-direction: column;');
  });
});
