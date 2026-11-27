import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* Draws the countdown on a recording fake canvas and checks which numbers appear, and how
   strongly: the owner's recording (26 Nov 2026) showed the old "2" back on the final frame. */
function fakeContext(log) {
  const state = { globalAlpha: 1 };
  const noop = () => {};
  const gradient = { addColorStop: noop };
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "createRadialGradient" || key === "createLinearGradient" || key === "createPattern") return () => gradient;
      if (key === "measureText") return () => ({ width: 100, actualBoundingBoxAscent: 70, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 50, actualBoundingBoxRight: 50 });
      if (key === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
      if (key === "fillText" || key === "strokeText") return (text) => log.push({ text: String(text), alpha: target.globalAlpha });
      if (key === "fill") return () => { if (target.globalCompositeOperation === "destination-out") log.push({ cut: true }); };
      if (key === "save") return () => (target.stack = [...(target.stack || []), target.globalAlpha]);
      if (key === "restore") return () => { const stack = target.stack || []; if (stack.length) target.globalAlpha = stack.pop(); target.stack = stack; };
      return noop;
    },
    set(target, key, value) { target[key] = value; return true; },
  });
}

function element(log) {
  const el = {
    style: {}, dataset: {}, hidden: false, isConnected: true, offsetWidth: 0, clientWidth: 540, clientHeight: 540,
    width: 0, height: 0, children: [],
    setAttribute() {}, appendChild(child) { el.children.push(child); return child; }, remove() { el.isConnected = false; },
    getContext: () => fakeContext(log),
  };
  return el;
}

let log;
beforeEach(() => {
  log = [];
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.stubGlobal("window", { devicePixelRatio: 1, innerWidth: 540, innerHeight: 540, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("document", { createElement: () => element(log), fonts: { load: async () => [] } });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function sceneAt(elapsedMs, container = element(log)) {
  const { createCountdownScene } = await import("../src/stage/countdownScene.js");
  const scene = createCountdownScene(container, { countdownStyle: () => "heart-red" });
  const started = scene.start({ startedAt: Date.now() - elapsedMs, durationMs: 7000 });
  await vi.advanceTimersByTimeAsync(0);     // the (fake) fonts load at once
  await started;
  return scene;
}
const strongest = (text) => Math.max(0, ...log.filter((entry) => entry.text === text).map((entry) => entry.alpha));

describe("countdown numbers", () => {
  it("shows the new number solid at once and the old one only faintly as it changes", async () => {
    await sceneAt(5050);            // 0.05 s after "2" appears
    expect(strongest("2")).toBe(1);
    expect(strongest("3")).toBeGreaterThan(0);
    expect(strongest("3")).toBeLessThan(0.5);
  });

  it("holds only the final 1, solid, on the frame that dissolves into the score screen", async () => {
    const scene = await sceneAt(7000);
    log.length = 0;
    scene.reveal();
    expect(strongest("1")).toBe(1);
    expect(log.some((entry) => entry.text === "2")).toBe(false);
  });
});

describe("countdown to score screen", () => {
  it("opens a heart-shaped window over the score screen, slowly then rushing, and then leaves", async () => {
    const { revealWipeScale, REVEAL_WIPE } = await import("../src/stage/countdownScene.js");
    expect(revealWipeScale(0)).toBe(0);
    expect(revealWipeScale(0.3)).toBeLessThan(0.5);                  // a slow opening ...
    expect(revealWipeScale(1)).toBe(REVEAL_WIPE.maxScale);           // ... past every corner
    expect(REVEAL_WIPE.maxScale).toBeGreaterThan(6);

    vi.stubGlobal("requestAnimationFrame", (fn) => setTimeout(() => fn(Date.now()), 16));
    const container = element(log);
    const scene = await sceneAt(7000, container);
    const layer = container.children[0];
    log.length = 0;
    scene.reveal();
    await vi.advanceTimersByTimeAsync(400);
    expect(log.some((entry) => entry.cut)).toBe(true);               // the window is cut out of the frame
    expect(layer.isConnected).toBe(true);                             // still opening
    await vi.advanceTimersByTimeAsync(REVEAL_WIPE.durationMs);
    expect(layer.isConnected).toBe(false);                            // then the countdown is gone
  });
});
