import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryAdapter } from "../src/backend/memoryAdapter.js";
import {
  ACTION, PHASE, SEQUENCE_OPTIONS, SEQUENCE_PROFILES, autoShowSteps, normalizeSequenceSeconds, resolve, sequenceTimings,
} from "../src/show/stateMachine.js";
import { updateShowClock } from "../src/show/autoShow.js";
import { renderCinematicIntro } from "../src/stage/cinematic.js";
import { resolvePack } from "../src/theme/eventTypeRegistry.js";

const ready = { hasEntry: true, allSlotsFilled: true, filledCount: 3, judgeCount: 3, hasNextEntry: true };

describe("sequence profiles", () => {
  it("offers exactly 20, 25 and 30 seconds, each adding up to its name", () => {
    expect(SEQUENCE_OPTIONS).toEqual([20, 25, 30]);
    for (const seconds of SEQUENCE_OPTIONS) {
      const steps = autoShowSteps(seconds);
      expect(steps.map((step) => step.phase)).toEqual(["STANDBY", "INTRO", "SCORE_COUNTDOWN", "SCORE_REVEAL"]);
      expect(steps.reduce((sum, step) => sum + step.durationMs, 0)).toBe(seconds * 1000);
      expect(sequenceTimings(seconds).totalMs).toBe(seconds * 1000);
    }
  });

  it("leaves every screen enough time: entrances finish, one steady beat per number, the whole reveal plays", () => {
    for (const seconds of SEQUENCE_OPTIONS) {
      const { standbyMs, introMs, countdownMs, revealMs } = SEQUENCE_PROFILES[seconds];
      expect(standbyMs).toBe(1000);
      expect(introMs).toBeGreaterThanOrEqual(6000);         // entrances finish by ~3.7 s
      expect(countdownMs).toBe(7000);                        // always counts down from 7, 1 s per beat
      expect(revealMs).toBeGreaterThanOrEqual(6000);         // the total lands at 5.3 s, applause 5.95 s
    }
    // A longer show gives every screen the same or more time, never less.
    for (const key of ["introMs", "countdownMs", "revealMs"]) {
      expect(SEQUENCE_PROFILES[25][key]).toBeGreaterThanOrEqual(SEQUENCE_PROFILES[20][key]);
      expect(SEQUENCE_PROFILES[30][key]).toBeGreaterThanOrEqual(SEQUENCE_PROFILES[25][key]);
    }
  });

  it("treats anything else as the 20 second default", () => {
    expect([20, "25", 30.0, "30"].map(normalizeSequenceSeconds)).toEqual([20, 25, 30, 30]);
    for (const bad of [undefined, null, "", 0, 22, 45, "abc", NaN, {}]) expect(normalizeSequenceSeconds(bad)).toBe(20);
    expect(autoShowSteps(99)).toEqual(autoShowSteps(20));
  });

  it("steps through the chosen profile when the show is advanced or skipped", () => {
    for (const seconds of SEQUENCE_OPTIONS) {
      const steps = autoShowSteps(seconds);
      const show = { phase: PHASE.STANDBY, paused: false };
      updateShowClock(show, { phase: PHASE.STANDBY, paused: false }, { startAuto: true }, ACTION.RUN_AUTO, 1000, 7000, seconds);
      expect(show.autoShow.deadlineAt).toBe(1000 + steps[0].durationMs);
      const next = resolve(PHASE.STANDBY, ACTION.NEXT, { autoShow: show.autoShow, sequenceSeconds: seconds, hasPublishedReveal: false });
      expect(next).toMatchObject({ ok: true, phase: PHASE.INTRO, autoStep: 1 });
      updateShowClock(show, { phase: PHASE.STANDBY, paused: false, autoShow: show.autoShow }, next, ACTION.NEXT, 2000, 7000, seconds);
      expect(show.autoShow.deadlineAt).toBe(2000 + steps[1].durationMs);
      // The countdown step publishes its own length, whatever film is selected.
      const countdown = { ...show, phase: PHASE.SCORE_COUNTDOWN };
      updateShowClock(countdown, { phase: PHASE.INTRO, paused: false, autoShow: show.autoShow }, { phase: PHASE.SCORE_COUNTDOWN, autoStep: 2 }, ACTION.NEXT, 3000, 12345, seconds);
      expect(countdown.countdownDurationMs).toBe(steps[2].durationMs);
    }
  });
});

describe("stage intro follows the sequence time", () => {
  const pack = resolvePack({ pack: { theme: "folk" } });
  it.each([[20, 6], [25, 9], [30, 11], [undefined, 6]])("%s s sequence paces the intro to %s s", (seconds, intro) => {
    const html = renderCinematicIntro({ pack: { backdrop: { kind: "marigold" } }, label: "Folk Dance", config: { sequenceSeconds: seconds }, entry: { college: "BGS" } });
    expect(html).toContain(`data-intro-duration="${intro}" style="--intro-duration:${intro}s"`);
    expect(pack).toBeTruthy();
  });
});

describe("rehearsal backend sequence setting", () => {
  let backend, view;
  const flush = () => vi.advanceTimersByTimeAsync(0);
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2000000);
    backend = createMemoryAdapter();
    backend.onView((next) => { view = structuredClone(next); });
    backend.connect();
    await backend.login("0000");
    await flush();
  });
  afterEach(() => { backend.disconnect(); vi.useRealTimers(); });

  async function enterScores() {
    const entryId = view.showState.entryId;
    for (const judge of view.judges) await backend.submitScore({ entryId, judgeId: judge.id, value: 90 });
    await flush();
    return entryId;
  }

  it("starts at 20 seconds and keeps the choice", async () => {
    expect(view.config.sequenceSeconds).toBe(20);
    await backend.updateConfig({ sequenceSeconds: 30 });
    await flush();
    expect(view.config.sequenceSeconds).toBe(30);
    await backend.updateConfig({ sequenceSeconds: "25" });
    await flush();
    expect(view.config.sequenceSeconds).toBe(25);
  });

  it("rejects values outside 20/25/30 without changing the setting", async () => {
    await backend.updateConfig({ sequenceSeconds: 25 });
    await flush();
    for (const bad of [22, 0, 60, "fast", null]) {
      await expect(backend.updateConfig({ sequenceSeconds: bad })).rejects.toThrow(/Sequence time must be 20, 25, 30/);
    }
    expect(view.config.sequenceSeconds).toBe(25);
  });

  it.each([25, 30])("runs a whole %i second Auto Show on the profile's boundaries, ending on the score screen", async (seconds) => {
    await backend.updateConfig({ sequenceSeconds: seconds });
    const entryId = await enterScores();
    const steps = autoShowSteps(seconds);
    await backend.action(ACTION.RUN_AUTO);
    await flush();
    const start = Date.now();
    const elapsed = () => Date.now() - start;
    let boundary = 0;
    for (const [index, step] of steps.entries()) {
      // 1 ms into the step: it is the right screen, with the right length.
      await vi.advanceTimersByTimeAsync(boundary + 1 - elapsed());
      expect(view.showState.phase).toBe(step.phase);
      expect(view.showState.autoShow.step).toBe(index);
      if (step.phase === PHASE.SCORE_COUNTDOWN) expect(view.showState.countdownDurationMs).toBe(step.durationMs);
      expect(view.revealedScores[entryId] === undefined).toBe(step.phase !== PHASE.SCORE_REVEAL);
      // 1 ms before the end of the step it is still on that screen.
      boundary += step.durationMs;
      await vi.advanceTimersByTimeAsync(boundary - 1 - elapsed());
      expect(view.showState.phase).toBe(step.phase);
    }
    await vi.advanceTimersByTimeAsync(2);
    expect(elapsed()).toBe(seconds * 1000 + 1);
    expect(view.showState).toMatchObject({ phase: PHASE.SCORE_REVEAL, autoShow: null });
    expect(view.revealedScores[entryId].total).toBe(270);
  });

  it("locks the setting while Auto Show runs, so a run can never change length mid-way", async () => {
    await backend.updateConfig({ sequenceSeconds: 25 });
    await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    await flush();
    await expect(backend.updateConfig({ sequenceSeconds: 30 })).rejects.toThrow(/Return to Standby/);
    // Other settings (volume) still change live.
    await backend.updateConfig({ musicVolume: 0.5 });
    await flush();
    expect(view.config).toMatchObject({ sequenceSeconds: 25, musicVolume: 0.5 });
  });

  it("applies the new length to the next run, including Replay this team", async () => {
    await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    await vi.advanceTimersByTimeAsync(20001);
    expect(view.showState.autoShow).toBeNull();
    // Go to Standby selects the next team; the operator switches to 30 s and runs it.
    await backend.action(ACTION.BACK_TO_STANDBY);
    await backend.updateConfig({ sequenceSeconds: 30 });
    await flush();
    expect(view.showState.phase).toBe(PHASE.STANDBY);
    await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    await vi.advanceTimersByTimeAsync(20001);
    expect(view.showState.autoShow).not.toBeNull();   // a 20 s run would be over by now
    await vi.advanceTimersByTimeAsync(10000);
    expect(view.showState).toMatchObject({ phase: PHASE.SCORE_REVEAL, autoShow: null });
  });
});
