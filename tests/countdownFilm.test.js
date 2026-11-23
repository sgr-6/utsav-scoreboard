import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCountdownFilm } from "../src/stage/countdownFilm.js";

vi.mock("../src/fx/audio.js", () => ({ sound: { countdownVideoVolume: 1, muted: false } }));

class Node {
  constructor() {
    this.className = "";
    this.children = [];
    this.style = {};
    this.hidden = false;
    this.readyState = 2;
    this.duration = 12;
    this.currentTime = 3;
    this.ended = false;
    this.paused = false;
    this.muted = false;
    this.volume = 1;
    this.listeners = new Map();
    this.classList = {
      add: (...names) => names.forEach((name) => this.classes.add(name)),
      remove: (...names) => names.forEach((name) => this.classes.delete(name)),
    };
    this.classes = new Set();
  }
  appendChild(child) { this.children.push(child); }
  remove() { this.removed = true; }
  setAttribute() {}
  addEventListener(type, handler) { this.listeners.set(type, handler); }
  removeEventListener(type) { this.listeners.delete(type); }
  pause() { this.paused = true; }
  play() { this.paused = false; return Promise.resolve(); }
  load() {}
}

const container = new Node();
let player;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { createElement: () => new Node() });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, blob: async () => new Blob(["film"]) })));
  player = null;
});

afterEach(() => {
  player?.destroy();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("countdown film reveal", () => {
  it("cuts the picture and backing instantly so no dark rectangle covers the scores", async () => {
    player = createCountdownFilm(container);
    const film = { video: { path: "/film.mp4", mtimeMs: 1 }, durationMs: 7000, startOffset: 3, volume: 1 };
    expect(await player.start({ film })).toBe(true);
    const layer = container.children[0];
    const video = layer.children[0];

    player.reveal();
    expect(layer.style.background).toBe("transparent");
    expect(video.style.visibility).toBe("hidden");
    expect(layer.style.transition).toBe("none");
    expect(layer.style.opacity).toBe("0");
    expect(layer.hidden).toBe(false);

    await vi.advanceTimersByTimeAsync(700);
    expect(layer.style.visibility).toBe("hidden");
  });
});
