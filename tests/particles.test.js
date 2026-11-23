import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParticleBackground } from "../src/fx/particles.js";
import { resolvePack } from "../src/theme/eventTypeRegistry.js";

let background, canvas, ctx, frames, windowListeners, documentListeners, nextFrameId;

function setup(options) {
  background = new ParticleBackground(canvas, options);
  return background;
}

function applyTheme(theme) {
  const { particles } = resolvePack({ pack: { theme } });
  background.setPalette(particles.colors, particles.density, particles.type);
  return particles;
}

function runFrame() {
  const [id, callback] = frames.entries().next().value;
  frames.delete(id);
  callback();
}

function visibility(hidden) {
  document.hidden = hidden;
  documentListeners.get("visibilitychange")();
}

beforeEach(() => {
  frames = new Map();
  windowListeners = new Map();
  documentListeners = new Map();
  nextFrameId = 0;
  ctx = {
    setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), fillRect: vi.fn(), fillStyle: "",
  };
  canvas = { width: 0, height: 0, style: {}, getContext: vi.fn().mockReturnValue(ctx) };
  vi.stubGlobal("window", {
    innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
    matchMedia: vi.fn().mockReturnValue({ matches: false }),
    addEventListener: vi.fn((name, handler) => windowListeners.set(name, handler)),
    removeEventListener: vi.fn((name, handler) => { if (windowListeners.get(name) === handler) windowListeners.delete(name); }),
  });
  vi.stubGlobal("document", {
    hidden: false,
    addEventListener: vi.fn((name, handler) => documentListeners.set(name, handler)),
    removeEventListener: vi.fn((name, handler) => { if (documentListeners.get(name) === handler) documentListeners.delete(name); }),
  });
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback) => {
    const id = ++nextFrameId;
    frames.set(id, callback);
    return id;
  }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn((id) => frames.delete(id)));
  vi.spyOn(Math, "random").mockReturnValue(0.75);
});

afterEach(() => {
  background?.destroy();
  background = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("theme particle rendering", () => {
  it("uses soft-white chalk dust for teachers and green/blue neon for retro metro", () => {
    setup();
    const teachers = applyTheme("teachers");
    expect(teachers).toMatchObject({ type: "chalk", density: 0.45 });
    expect(background.type).toBe("chalk");
    expect(background.colors).toEqual([{ r: 242, g: 239, b: 230 }, { r: 242, g: 239, b: 230 }]);
    expect(background.particles).toHaveLength(Math.round(70 * 0.45));
    const chalk = background.particles[0];
    expect(background.particles.every((particle) => particle.color.r === 242 && particle.color.g === 239 && particle.color.b === 230)).toBe(true);

    const metro = applyTheme("retrometro");
    expect(metro).toMatchObject({ type: "neon", density: 0.6 });
    expect(background.type).toBe("neon");
    expect(background.colors).toEqual([{ r: 182, g: 255, b: 59 }, { r: 47, g: 107, b: 255 }]);
    expect(background.particles).toHaveLength(42);
    const neon = background.particles[0];
    expect(neon.color).toEqual({ r: 47, g: 107, b: 255 });
    expect(chalk.radius).toBeLessThan(neon.radius);
    expect(Math.abs(chalk.vx)).toBeLessThan(Math.abs(neon.vx));
    expect(Math.abs(chalk.vy)).toBeLessThan(Math.abs(neon.vy));
    expect(chalk.baseAlpha).toBeLessThan(neon.baseAlpha);
    expect(chalk.twinkleSpeed).toBeLessThan(neon.twinkleSpeed);
  });

  it("keeps chalk particles within the small, slow, low-opacity dust ranges", () => {
    setup();
    let sample = 0;
    vi.mocked(Math.random).mockImplementation(() => [0, 0.25, 0.5, 0.75, 0.999][sample++ % 5]);
    applyTheme("teachers");
    for (const particle of background.particles) {
      expect(particle.radius).toBeGreaterThanOrEqual(0.5);
      expect(particle.radius).toBeLessThanOrEqual(1.5);
      expect(Math.abs(particle.vx)).toBeLessThanOrEqual(0.04);
      expect(particle.vy).toBeGreaterThanOrEqual(-0.12);
      expect(particle.vy).toBeLessThanOrEqual(-0.04);
      expect(particle.baseAlpha).toBeGreaterThanOrEqual(0.14);
      expect(particle.baseAlpha).toBeLessThanOrEqual(0.34);
      expect(particle.twinkleSpeed).toBe(0.004);
    }
  });

  it("draws chalk as white circular dust without a glow halo", () => {
    setup(); applyTheme("teachers");
    vi.clearAllMocks();
    const particle = { ...background.particles[0], radius: 3 };
    background.drawParticle(particle, 0.2);
    expect(ctx.fillStyle).toBe("rgba(242, 239, 230, 0.2)");
    expect(ctx.arc).toHaveBeenCalledExactlyOnceWith(particle.x, particle.y, 3, 0, Math.PI * 2);
    expect(ctx.fill).toHaveBeenCalledOnce();
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  it("draws each neon spark as two thin green or blue strokes, not glitter circles", () => {
    setup(); applyTheme("retrometro");
    vi.clearAllMocks();
    const particle = background.particles[0];
    for (const color of background.colors) {
      ctx.fillRect.mockClear();
      background.drawParticle({ ...particle, color }, 0.5);
      expect(ctx.fillStyle).toBe(`rgba(${color.r}, ${color.g}, ${color.b}, 0.5)`);
      expect(ctx.fillRect.mock.calls).toEqual([
        [particle.x - particle.radius, particle.y - 0.6, particle.radius * 2, 1.2],
        [particle.x - 0.6, particle.y - particle.radius, 1.2, particle.radius * 2],
      ]);
    }
    expect(ctx.arc).not.toHaveBeenCalled();
    expect(ctx.fill).not.toHaveBeenCalled();
  });

  it("retains the existing circular glitter halo after switching away from a new theme", () => {
    setup(); applyTheme("retrometro"); applyTheme("classical");
    vi.clearAllMocks();
    const particle = background.particles[0];
    background.drawParticle(particle, 0.4);
    expect(background.type).toBe("glitter");
    expect(ctx.arc.mock.calls).toEqual([
      [particle.x, particle.y, particle.radius, 0, Math.PI * 2],
      [particle.x, particle.y, particle.radius * 2.2, 0, Math.PI * 2],
    ]);
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });
});

describe("particle pause and visibility guards", () => {
  it("cancels the active frame when paused and does not mutate or reschedule through a stale callback", () => {
    setup(); applyTheme("teachers"); background.start();
    const callback = frames.values().next().value;
    const id = background.animId;
    const positions = background.particles.map(({ x, y, alphaPhase }) => ({ x, y, alphaPhase }));
    vi.clearAllMocks();
    background.setPaused(true);
    expect(background.paused).toBe(true);
    expect(background.isRunning).toBe(false);
    expect(background.animId).toBeNull();
    expect(cancelAnimationFrame).toHaveBeenCalledExactlyOnceWith(id);
    expect(frames.size).toBe(0);
    callback();
    background.start();
    expect(ctx.clearRect).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(background.particles.map(({ x, y, alphaPhase }) => ({ x, y, alphaPhase }))).toEqual(positions);

    background.setPaused(false);
    expect(background.isRunning).toBe(true);
    expect(frames.size).toBe(1);
    runFrame();
    expect(background.particles[0].x).toBeCloseTo(positions[0].x + background.particles[0].vx);
    expect(background.particles[0].y).toBeCloseTo(positions[0].y + background.particles[0].vy);
    expect(frames.size).toBe(1);
    background.setPaused(false);
    background.start();
    expect(frames.size).toBe(1);
  });

  it("does not restart a paused show when the tab becomes visible", () => {
    setup(); background.start(); background.setPaused(true);
    vi.clearAllMocks();
    visibility(true); visibility(false);
    expect(background.paused).toBe(true);
    expect(background.isRunning).toBe(false);
    expect(frames.size).toBe(0);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    background.setPaused(false);
    expect(frames.size).toBe(1);
  });

  it("stops on hide and waits for visibility even if the operator resumes while hidden", () => {
    setup(); background.start();
    const id = background.animId;
    visibility(true);
    expect(cancelAnimationFrame).toHaveBeenCalledWith(id);
    expect(background.isRunning).toBe(false);
    expect(frames.size).toBe(0);
    background.setPaused(true); background.setPaused(false); background.start();
    expect(frames.size).toBe(0);
    visibility(false);
    expect(background.isRunning).toBe(true);
    expect(frames.size).toBe(1);
    visibility(false);
    expect(frames.size).toBe(1);
  });

  it("does not schedule its first frame in an initially hidden tab", () => {
    document.hidden = true;
    setup(); background.start();
    expect(background.isRunning).toBe(false);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    visibility(false);
    expect(frames.size).toBe(1);
  });

  it("keeps a palette change paused rather than starting another animation loop", () => {
    setup(); background.start(); background.setPaused(true);
    vi.clearAllMocks();
    applyTheme("retrometro");
    expect(background.paused).toBe(true);
    expect(background.isRunning).toBe(false);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(ctx.clearRect).toHaveBeenCalledOnce();
    expect(ctx.fillRect).toHaveBeenCalledTimes(42 * 2);
    visibility(false);
    expect(frames.size).toBe(0);
  });

  it("removes listeners and cancels queued animation on destroy", () => {
    setup(); background.start();
    const callback = frames.values().next().value;
    const id = background.animId;
    background.destroy();
    expect(cancelAnimationFrame).toHaveBeenCalledWith(id);
    expect(window.removeEventListener).toHaveBeenCalledWith("resize", background.handleResize);
    expect(document.removeEventListener).toHaveBeenCalledWith("visibilitychange", background.handleVisibility);
    expect(windowListeners.size).toBe(0);
    expect(documentListeners.size).toBe(0);
    vi.clearAllMocks();
    callback();
    expect(ctx.clearRect).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    background = null;
  });
});

describe("particle reduced motion", () => {
  it.each(["teachers", "retrometro"])("renders %s statically and respects pause/visibility without scheduling frames", (theme) => {
    window.matchMedia.mockReturnValue({ matches: true });
    setup(); applyTheme(theme);
    const positions = background.particles.map(({ x, y, alphaPhase }) => ({ x, y, alphaPhase }));
    vi.clearAllMocks();
    background.start();
    expect(background.reducedMotion).toBe(true);
    expect(background.isRunning).toBe(false);
    expect(ctx.clearRect).toHaveBeenCalledOnce();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    vi.clearAllMocks();
    background.setPaused(true); visibility(true); visibility(false);
    expect(ctx.clearRect).not.toHaveBeenCalled();
    background.setPaused(false);
    expect(ctx.clearRect).toHaveBeenCalledOnce();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(background.particles.map(({ x, y, alphaPhase }) => ({ x, y, alphaPhase }))).toEqual(positions);
  });

  it("allows the stage's reduced-motion opt-out but still honors pause and hidden-tab guards", () => {
    window.matchMedia.mockReturnValue({ matches: true });
    setup({ ignoreReducedMotion: true }); applyTheme("teachers");
    background.start();
    expect(background.reducedMotion).toBe(false);
    expect(background.isRunning).toBe(true);
    expect(frames.size).toBe(1);
    background.setPaused(true);
    visibility(true); visibility(false);
    expect(frames.size).toBe(0);
    background.setPaused(false);
    expect(frames.size).toBe(1);
  });
});
