import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { cp, readFile, writeFile } from "node:fs/promises";
import viteConfig from "../vite.config.js";

const adapters = vi.hoisted(() => ({
  local: { kind: "local" },
  rehearsal: { kind: "rehearsal" },
  memoryLoaded: vi.fn(),
  createLocal: vi.fn(),
  createMemory: vi.fn(),
}));
vi.mock("../src/backend/localAdapter.js", () => ({ createLocalAdapter: adapters.createLocal }));
vi.mock("../src/backend/memoryAdapter.js", () => {
  adapters.memoryLoaded();
  return { createMemoryAdapter: adapters.createMemory };
});
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...await importOriginal(),
  cp: vi.fn(async () => {}),
  readFile: vi.fn(),
  writeFile: vi.fn(async () => {}),
}));

const root = fileURLToPath(new URL("../", import.meta.url));
const publicDir = resolve(root, "public");
const omitted = [
  "assets/audio.mpeg",
  "assets/audio.mp3",
  "assets/ise-dept-logo-clean.png",
  "assets/sjbit-logo-clean.png",
  "audio/themes/standby/royal_loop.ogg",
];
const manifestPath = resolve(publicDir, "audio-manifest.json");
const manifest = readFileSync(manifestPath, "utf8");

function publicFiles(directory = publicDir, prefix = "") {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = prefix + entry.name;
    return entry.isDirectory()
      ? publicFiles(resolve(directory, entry.name), path + "/")
      : [path];
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("show footprint", () => {
  it("preloads countdown and real cues without the retired ceremony track", async () => {
    const { sound } = await import("../src/fx/audio.js");
    const created = [];
    vi.stubGlobal("window", { AudioContext: class {
      constructor() { this.state = "running"; }
      async decodeAudioData() { return {}; }
    } });
    vi.stubGlobal("Audio", class {
      constructor(src) { created.push(src); }
      addEventListener() {}
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, arrayBuffer: async () => new ArrayBuffer(8),
    })));
    sound.init();
    await Promise.all([...sound.cueLoading.values()]);
    expect(created).toEqual([sound.countdownSourceUrl]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "/assets/audio/reveal_bang.ogg",
      "/assets/audio/reveal_bang_boom_only.ogg",
      "/assets/audio/reveal_bang_final.ogg",
      "/assets/audio/applause.ogg",
      "/assets/audio/heartbeat_countdown_ramp.ogg",
    ]);
    const source = readFileSync(resolve(root, "src/fx/audio.js"), "utf8");
    expect(source).not.toMatch(/\/assets\/audio\.(?:mpeg|mp3)|(?:start|stop)(?:Synth)?CeremonyBgm|this\.bgm/);
    expect(sound.toggleMute()).toBe(true);
    expect(sound.countdownAudio.muted).toBe(true);
  });

  it("copies every public file except the five verified omissions, only for builds", async () => {
    const plugin = viteConfig.plugins.find((entry) => entry.name === "copy-show-public-assets");
    const outDir = resolve(root, "isolated-test-output");
    readFile.mockResolvedValue(manifest);
    plugin.configResolved({ root, publicDir, build: { outDir: "dist" } });
    await plugin.writeBundle({ dir: outDir });
    expect(plugin.apply).toBe("build");
    expect(viteConfig.build.copyPublicDir).toBe(false);
    expect(cp).toHaveBeenCalledOnce();
    const [source, destination, options] = cp.mock.calls[0];
    expect(source).toBe(publicDir);
    expect(destination).toBe(outDir);
    expect(options.recursive).toBe(true);
    expect(options.filter(publicDir)).toBe(true);
    const files = publicFiles();
    expect(files.filter((path) => !options.filter(resolve(publicDir, path))).sort()).toEqual([...omitted].sort());
    for (const directory of ["assets", "assets/audio", "audio/themes/standby"]) {
      expect(options.filter(resolve(publicDir, directory))).toBe(true);
    }
    expect(options.filter(resolve(publicDir, "assets/audio/royal_loop.ogg"))).toBe(true);
    expect(options.filter(resolve(publicDir, "assets/audio/royal_loop.mp3"))).toBe(true);

    const outputManifest = resolve(outDir, "audio-manifest.json");
    expect(readFile).toHaveBeenCalledWith(outputManifest, "utf8");
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      outputManifest,
      manifest.replace('"/audio/themes/standby/royal_loop.ogg"', '"/assets/audio/royal_loop.ogg"'),
      "utf8",
    );
    expect(readFileSync(manifestPath, "utf8")).toBe(manifest);
  });

  it("imports rehearsal code only when that mode is requested", async () => {
    adapters.createLocal.mockReturnValue(adapters.local);
    adapters.createMemory.mockReturnValue(adapters.rehearsal);
    const { createBackend, getBackendMode } = await import("../src/backend/client.js");
    expect(adapters.memoryLoaded).not.toHaveBeenCalled();
    expect(await createBackend("local")).toBe(adapters.local);
    expect(adapters.memoryLoaded).not.toHaveBeenCalled();
    expect(adapters.createMemory).not.toHaveBeenCalled();

    vi.stubGlobal("window", { location: { hostname: "192.168.1.20" } });
    vi.stubGlobal("localStorage", { getItem: vi.fn(() => "rehearsal") });
    expect(getBackendMode()).toBe("local");
    expect(await createBackend()).toBe(adapters.local);
    expect(adapters.memoryLoaded).not.toHaveBeenCalled();

    window.location.hostname = "localhost";
    expect(getBackendMode()).toBe("rehearsal");
    expect(await createBackend()).toBe(adapters.rehearsal);
    expect(adapters.memoryLoaded).toHaveBeenCalledOnce();
    expect(adapters.createMemory).toHaveBeenCalledOnce();
    const main = readFileSync(resolve(root, "src/main.js"), "utf8");
    expect(main).toContain("const backend = await createBackend(getBackendMode());");
    expect(main.indexOf("await createBackend")).toBeLessThan(main.indexOf("startRouter(mount)"));
  });
});
