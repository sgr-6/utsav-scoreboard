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
