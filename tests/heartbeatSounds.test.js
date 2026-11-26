import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  HEARTBEAT_SOUNDS, DEFAULT_HEARTBEAT_SOUND, normalizeHeartbeatSound, heartbeatBeatVariation,
} from "../src/show/audioConfig.js";
import { beatFor } from "../src/stage/countdownScene.js";
import { SCENE_TIMING } from "../src/stage/countdownScene.js";
import { buildBeat, buildHeartbeat, wavBytes, DESIGNS, SR, ONSET_SEC, DUB_SEC } from "../scripts/build-heartbeats.mjs";

const publicFile = (url) => new URL(`../public${url}`, import.meta.url);

describe("heartbeat sound options", () => {
  it("keeps the current film beat as the default and offers natural sounds beside it", () => {
    expect(DEFAULT_HEARTBEAT_SOUND).toBe("film");
    expect(HEARTBEAT_SOUNDS.map((item) => item.id)).toEqual(["film", "film-varied", "chest", "deep", "clear"]);
    expect(normalizeHeartbeatSound("deep")).toBe("deep");
    expect(normalizeHeartbeatSound("robot")).toBe("film");
    expect(normalizeHeartbeatSound(undefined)).toBe("film");
    for (const item of HEARTBEAT_SOUNDS) {
      expect(item.label).toBeTruthy();
      expect(item.hint).toBeTruthy();
      readFileSync(publicFile(item.url)); // the file ships with the app
    }
  });

  it("ships exactly the natural heartbeats the generator builds (4 beats in 1 s slots)", () => {
    for (const name of Object.keys(DESIGNS)) {
      const item = HEARTBEAT_SOUNDS.find((entry) => entry.id === name);
      expect(item).toMatchObject({ variants: 4, slotSec: 1, onsetSec: ONSET_SEC });
      const shipped = readFileSync(publicFile(item.url));
      expect(shipped.equals(wavBytes(buildHeartbeat(name)))).toBe(true);
    }
  }, 30000);

  it("builds a short noisy lub on the onset and a dub 0.3 s later, on the countdown's visual pulse", () => {
    expect(DUB_SEC).toBe(SCENE_TIMING.dubSec);
    for (const name of Object.keys(DESIGNS)) {
      for (let v = 0; v < 4; v++) {
        const beat = buildBeat(DESIGNS[name], v);
        const envelope = (from, to) => {
          let peak = 0, at = from;
          for (let i = Math.round(from * SR); i < Math.round(to * SR); i++) if (Math.abs(beat[i]) > peak) { peak = Math.abs(beat[i]); at = i / SR; }
          return { peak, at };
        };
        const lub = envelope(0, 0.25);
        const dub = envelope(0.25, 0.6);
        expect(lub.at).toBeGreaterThan(ONSET_SEC);
        expect(lub.at).toBeLessThan(ONSET_SEC + 0.09);
        expect(dub.at).toBeGreaterThan(ONSET_SEC + DUB_SEC - 0.01);
        expect(dub.at).toBeLessThan(ONSET_SEC + DUB_SEC + 0.09);
        // Silent before the lub and well after the dub: no hum between beats.
        expect(envelope(0, ONSET_SEC - 0.002).peak).toBeLessThan(lub.peak * 0.01);
        expect(envelope(0.8, 1).peak).toBeLessThan(lub.peak * 0.03);
      }
      // Every beat is different.
      const [a, b] = [buildBeat(DESIGNS[name], 0), buildBeat(DESIGNS[name], 1)];
      expect(a.some((value, i) => Math.abs(value - b[i]) > 1e-3)).toBe(true);
    }
  }, 30000);
});

describe("per-beat variation", () => {
  it("plays the film beat exactly as before", () => {
    for (let i = 0; i < 7; i++) expect(heartbeatBeatVariation("film", i, 123)).toEqual({ variant: 0, rate: 1, gain: 1 });
  });

  it("varies the film beat a little in pitch and only ever down in level", () => {
    const beats = Array.from({ length: 7 }, (_, i) => heartbeatBeatVariation("film-varied", i, 5));
    for (const beat of beats) {
      expect(beat.variant).toBe(0);
      expect(Math.abs(beat.rate - 1)).toBeLessThanOrEqual(0.025);
      expect(beat.gain).toBeLessThanOrEqual(1);
      expect(beat.gain).toBeGreaterThanOrEqual(10 ** (-1.5 / 20));
    }
    expect(new Set(beats.map((beat) => beat.rate.toFixed(4))).size).toBeGreaterThan(4);
  });

  it("plays the natural beats in turn, never the same one twice in a row, and the same way on a re-plan", () => {
    const run = (seed) => Array.from({ length: 7 }, (_, i) => heartbeatBeatVariation("chest", i, seed));
    const beats = run(42);
    for (let i = 1; i < beats.length; i++) expect(beats[i].variant).not.toBe(beats[i - 1].variant);
    expect(new Set(beats.map((beat) => beat.variant))).toEqual(new Set([0, 1, 2, 3]));
    expect(run(42)).toEqual(beats);
    expect(run(43).map((beat) => beat.variant)).not.toEqual(beats.map((beat) => beat.variant));
  });

  it("hands each beat its variant buffer, prepared for the speaker profile", () => {
    const buffers = ["a", "b", "c", "d"];
    const prepared = (buffer) => `${buffer}!`;
    const beat = { id: "deep", buffers, buffer: "a" };
    const chosen = Array.from({ length: 4 }, (_, i) => beatFor(beat, i, 0, prepared).buffer);
    expect(chosen).toEqual(["a!", "b!", "c!", "d!"]);
    expect(beatFor({ id: "film", buffer: "x" }, 3, 9)).toEqual({ buffer: "x", rate: 1, gain: 1 });
  });
});
