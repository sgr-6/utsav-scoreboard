import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryAdapter } from "../src/backend/memoryAdapter.js";
import { ACTION, AUTO_SHOW_DURATION_MS, AUTO_SHOW_STEPS, PHASE, isScoreEntryOpen, normalizePhase, resolve } from "../src/show/stateMachine.js";
import { recoverShowClock, showAdvanceDelay, updateShowClock } from "../src/show/autoShow.js";

const ready = { hasEntry: true, allSlotsFilled: true, filledCount: 3, judgeCount: 3, hasNextEntry: true };
// Time from Run Auto Show to the start of step n (checkpoints follow the real step list).
const stepAt = (n) => AUTO_SHOW_STEPS.slice(0, n).reduce((sum, step) => sum + step.durationMs, 0);
const [STANDBY_MS, INTRO_MS, COUNTDOWN_MS, REVEAL_MS] = AUTO_SHOW_STEPS.map((step) => step.durationMs);

describe("Auto Show rules and clock", () => {
  it("uses exactly 20 seconds and the four show steps", () => {
    expect(AUTO_SHOW_DURATION_MS).toBe(20000);
    expect(AUTO_SHOW_STEPS.map((step) => [step.phase, step.durationMs])).toEqual([
      ["STANDBY", 1000], ["INTRO", 6000], ["SCORE_COUNTDOWN", 7000], ["SCORE_REVEAL", 6000],
    ]);
    expect(Object.values(PHASE)).toEqual(["STANDBY", "INTRO", "SCORE_COUNTDOWN", "SCORE_REVEAL"]);
  });

  it("never forces an incomplete Auto Show, and replays a published result without re-scoring it", () => {
    expect(resolve(PHASE.STANDBY, ACTION.RUN_AUTO, ready)).toMatchObject({ ok: true, startAuto: true, effects: ["lockScores"] });
    // Coming back to a team that was already scored: its show runs again with that same result.
    const replay = resolve(PHASE.STANDBY, ACTION.RUN_AUTO, { ...ready, hasPublishedReveal: true, allSlotsFilled: true });
    expect(replay).toMatchObject({ ok: true, phase: PHASE.STANDBY, startAuto: true });
    expect(replay.effects || []).toEqual([]); // no re-lock, no publish
    // "Replay this team" also works from Standby once the team has a published score.
    expect(resolve(PHASE.STANDBY, ACTION.REPLAY_SHOW, { ...ready, hasPublishedReveal: true })).toMatchObject({ ok: true, phase: PHASE.INTRO, startAutoFrom: 1, replay: true });
    expect(resolve(PHASE.STANDBY, ACTION.REPLAY_SHOW, ready)).toMatchObject({ ok: false, reason: expect.stringMatching(/no published score/i) });
    expect(resolve(PHASE.INTRO, ACTION.REPLAY_SHOW, { ...ready, hasPublishedReveal: true }).ok).toBe(false);
    for (const overrides of [
      { hasEntry: false }, { allSlotsFilled: false, filledCount: 2, force: true },
    ]) {
      expect(resolve(PHASE.STANDBY, ACTION.RUN_AUTO, { ...ready, ...overrides }).ok).toBe(false);
    }
    // The countdown length now comes from the chosen sequence profile, not the film's cue times.
    expect(resolve(PHASE.STANDBY, ACTION.RUN_AUTO, { ...ready, countdownDurationMs: 9000 }).ok).toBe(true);
    expect(resolve(PHASE.INTRO, ACTION.RUN_AUTO, ready).ok).toBe(false);
  });

  it("normalizes saved obsolete phases without resetting entries or scores", () => {
    for (const phase of ["PERFORMANCE", "JUDGING"]) {
      expect(normalizePhase(phase)).toBe(PHASE.INTRO);
      expect(resolve(phase, ACTION.REVEAL_NOW, ready).phase).toBe(PHASE.SCORE_COUNTDOWN);
    }
    expect(normalizePhase("RESULT_HOLD")).toBe(PHASE.SCORE_REVEAL);
    expect(normalizePhase("LEADERBOARD")).toBe(PHASE.STANDBY);
    expect(resolve("RESULT_HOLD", ACTION.BACK_TO_STANDBY, { ...ready, hasPublishedReveal: true }).phase).toBe(PHASE.STANDBY);
  });

  it("starts a replay at the intro step instead of the standby step", () => {
    const show = { phase: PHASE.INTRO, paused: false };
    updateShowClock(show, { phase: PHASE.SCORE_REVEAL, paused: false }, { startAutoFrom: 1 }, ACTION.REPLAY_SHOW, 10000, COUNTDOWN_MS);
    expect(show.autoShow).toMatchObject({ step: 1, stepStartedAt: 10000, deadlineAt: 10000 + INTRO_MS, pausedAt: null });
    expect(showAdvanceDelay(show, COUNTDOWN_MS, 10000)).toBe(INTRO_MS);
  });

  it.each(AUTO_SHOW_STEPS.map((step, index) => [index, step.phase, step.durationMs]))(
    "freezes and resumes step %i (%s) without losing remaining time", (step, phase, durationMs) => {
      const before = { phase, paused: false, autoShow: { step, startedAt: 10000, stepStartedAt: 10000, deadlineAt: 10000 + durationMs, pausedAt: null }, countdownStartedAt: phase === PHASE.SCORE_COUNTDOWN ? 10000 : null };
      const show = structuredClone(before);
      show.paused = true;
      updateShowClock(show, before, { phase, paused: true }, ACTION.PAUSE, 11000, 7000);
      expect(showAdvanceDelay(show, 7000, 20000)).toBeNull();
      const paused = structuredClone(show);
      show.paused = false;
      updateShowClock(show, paused, { phase, paused: false }, ACTION.RESUME, 21000, 7000);
      expect(show.autoShow.deadlineAt).toBe(before.autoShow.deadlineAt + 10000);
      expect(show.autoShow.stepStartedAt).toBe(20000);
      expect(show.autoShow.startedAt).toBe(before.autoShow.startedAt);
      expect(showAdvanceDelay(show, 7000, 21000)).toBe(durationMs - 1000);
      if (phase === PHASE.SCORE_COUNTDOWN) expect(show.countdownStartedAt).toBe(20000);
    }
  );

  it("preserves the full countdown when entered from a paused manual intro", () => {
    const before = { phase: PHASE.INTRO, paused: true, autoShow: null };
    const show = { ...before, phase: PHASE.SCORE_COUNTDOWN };
    updateShowClock(show, before, { phase: PHASE.SCORE_COUNTDOWN }, ACTION.NEXT, 10000, 7000);
    expect(show.countdownPausedAt).toBe(10000);
    const paused = { ...show };
    show.paused = false;
    updateShowClock(show, paused, { paused: false }, ACTION.RESUME, 50000, 7000);
    expect(showAdvanceDelay(show, 7000, 50000)).toBe(7000);
  });

  it("recovers an interrupted auto countdown paused without unattended publication", () => {
    const show = { phase: PHASE.SCORE_COUNTDOWN, paused: false, autoShow: { step: 2, startedAt: 1000, stepStartedAt: 8000, deadlineAt: 15000, pausedAt: null }, countdownStartedAt: 8000 };
    recoverShowClock(show, 11000);
    expect(show).toMatchObject({ phase: PHASE.SCORE_COUNTDOWN, paused: true, countdownPausedAt: 11000 });
    expect(showAdvanceDelay(show, 7000, 50000)).toBeNull();
    const paused = structuredClone(show);
    show.paused = false;
    updateShowClock(show, paused, { paused: false }, ACTION.RESUME, 50000, 7000);
    expect(showAdvanceDelay(show, 7000, 50000)).toBe(4000);
    expect(show.countdownStartedAt).toBe(47000);
  });

  it("keeps an already paused saved clock unchanged on restart", () => {
    const show = { phase: PHASE.INTRO, paused: true, autoShow: { step: 1, startedAt: 1000, stepStartedAt: 3000, deadlineAt: 8000, pausedAt: 5000 } };
    const before = structuredClone(show);
    recoverShowClock(show, 20000);
    expect(show).toEqual(before);
  });

  it("opens score entry only before a sequence and protects manual pause", () => {
    expect(isScoreEntryOpen({ phase: PHASE.STANDBY })).toBe(true);
    expect(isScoreEntryOpen({ phase: PHASE.INTRO })).toBe(true);
    expect(isScoreEntryOpen({ phase: PHASE.STANDBY, autoShow: { step: 0 } })).toBe(false);
    expect(isScoreEntryOpen({ phase: PHASE.SCORE_COUNTDOWN })).toBe(false);
    expect(showAdvanceDelay({ phase: PHASE.SCORE_COUNTDOWN, paused: true, countdownStartedAt: 1000 }, 7000, 9000)).toBeNull();
  });
});

describe("rehearsal Auto Show", () => {
  let backend;
  let view;
  const flush = () => vi.advanceTimersByTimeAsync(0);

  async function enterScores() {
    await backend.login("0000");
    await flush();
    const entryId = view.showState.entryId;
    for (const [index, judge] of view.judges.entries()) {
      await backend.submitScore({ entryId, judgeId: judge.id, value: [80, 90, 100][index] });
    }
    await flush();
    return entryId;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    backend = createMemoryAdapter();
    backend.onView((next) => { view = structuredClone(next); });
    backend.connect();
  });
  afterEach(() => { backend.disconnect(); vi.useRealTimers(); });

  it("runs every step from one click, publishes once and stays on the score screen", async () => {
    const entryId = await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    await flush();
    expect(view.showState.phase).toBe(PHASE.STANDBY);
    expect(Object.values(view.scores[entryId]).every((score) => score.locked)).toBe(true);
    const start = Date.now();
    const boundaries = [[stepAt(1), PHASE.INTRO], [stepAt(2), PHASE.SCORE_COUNTDOWN], [stepAt(3), PHASE.SCORE_REVEAL]];
    for (const [at, phase] of boundaries) {
      await vi.advanceTimersByTimeAsync(at - (Date.now() - start) - 1);
      const before = view.showState.phase;
      await vi.advanceTimersByTimeAsync(2);
      expect(view.showState.phase).toBe(phase);
      if (view.showState.autoShow) expect(view.showState.autoShow.stepStartedAt).toBe(start + at);
      expect(view.showState.phase).not.toBe(before);
      if (at < stepAt(3)) expect(view.revealedScores[entryId]).toBeUndefined();
      else expect(view.revealedScores[entryId]).toMatchObject({ total: 270, totalLabel: "270", judgeCount: 3, revealToken: 1 });
    }
    await vi.advanceTimersByTimeAsync(AUTO_SHOW_DURATION_MS + 1 - (Date.now() - start));
    expect(view.showState.phase).toBe(PHASE.SCORE_REVEAL);
    expect(view.showState.autoShow).toBeNull();
    expect(view.showState.entryId).toBe(entryId);
    expect(view.revealedScores[entryId].revealToken).toBe(1);
    expect(view.auditLog.filter((item) => item.action === "show.run_auto")).toHaveLength(1);
  });

  it("requires complete scores, disallows repeated clicks and locks all mutations during the run", async () => {
    await backend.login("0000");
    await flush();
    await expect(backend.action(ACTION.RUN_AUTO, { force: true })).rejects.toThrow(/all judge scores/i);
    const entryId = await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    await expect(backend.action(ACTION.RUN_AUTO)).rejects.toThrow(/running/i);
    await expect(backend.submitScore({ entryId, judgeId: "j1", value: 5 })).rejects.toThrow(/before Auto Show/i);
    await expect(backend.reopenScore({ entryId, judgeId: "j1" })).rejects.toThrow(/before Auto Show/i);
    await expect(backend.updateEntries({ op: "select", id: "e2" })).rejects.toThrow(/Standby/i);
    await expect(backend.updateConfig({ judgeCount: 1 })).rejects.toThrow(/Standby/i);
    await expect(backend.updateConfig({ countdownVideo: "video-2" })).rejects.toThrow(/Standby/i);
    await expect(backend.resetShow("all")).rejects.toThrow(/Standby/i);
    await backend.updateConfig({ musicVolume: 0.4 });
    await flush();
    expect(view.config.musicVolume).toBe(0.4);
    expect(view.showState.autoShow.step).toBe(0);
  });

  it.each([0, 1, 2, 3])("pauses and resumes auto step %i exactly", async (step) => {
    const entryId = await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    const elapsed = AUTO_SHOW_STEPS.slice(0, step).reduce((sum, item) => sum + item.durationMs, 0);
    await vi.advanceTimersByTimeAsync(elapsed + 500);
    await backend.action(ACTION.PAUSE);
    await flush();
    const paused = structuredClone(view);
    await vi.advanceTimersByTimeAsync(10000);
    expect(view.showState.autoShow.step).toBe(step);
    expect(view.revealedScores).toEqual(paused.revealedScores);
    await expect(backend.action(ACTION.NEXT)).rejects.toThrow(/Resume/);
    await backend.action(ACTION.RESUME);
    await flush();
    expect(view.showState.autoShow.deadlineAt).toBe(paused.showState.autoShow.deadlineAt + 10000);
    await vi.advanceTimersByTimeAsync(AUTO_SHOW_DURATION_MS + 1 - elapsed - 500);
    expect(view.showState.phase).toBe(PHASE.SCORE_REVEAL);
    expect(view.showState.autoShow).toBeNull();
    expect(view.revealedScores[entryId].total).toBe(270);
  });

  it.each([0, 1, 2, 3])("emergency standby cancels step %i without losing scores or published results", async (step) => {
    const entryId = await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    await vi.advanceTimersByTimeAsync(AUTO_SHOW_STEPS.slice(0, step).reduce((sum, item) => sum + item.durationMs, 0) + 100);
    await backend.action(ACTION.BACK_TO_STANDBY);
    await flush();
    const after = structuredClone(view);
    const nextId = view.entries[1].id;
    expect(after.showState.phase).toBe(PHASE.STANDBY);
    expect(after.showState.autoShow).toBeNull();
    expect(after.showState.entryId).toBe(step >= 3 ? nextId : entryId);
    expect(after.showState.standbyMode).toBe(step >= 3 ? "between" : after.showState.standbyMode);
    expect(Object.values(after.scores[entryId]).every((score) => score.locked)).toBe(step >= 3);
    await vi.advanceTimersByTimeAsync(30000);
    expect(view.showState).toEqual(after.showState);
    expect(view.revealedScores).toEqual(after.revealedScores);
    if (step >= 3) {
      await backend.updateEntries({ op: "select", id: entryId });
      await flush();
      // Coming back to a scored team: its show runs again with the same published result.
      const published = structuredClone(view.revealedScores[entryId]);
      const scores = structuredClone(view.scores[entryId]);
      const revealToken = view.showState.revealToken || 0;
      await backend.action(ACTION.RUN_AUTO);
      await flush();
      expect(view.showState.autoShow).not.toBeNull();
      await vi.advanceTimersByTimeAsync(AUTO_SHOW_STEPS.reduce((sum, item) => sum + item.durationMs, 0) + 100);
      expect(view.showState.phase).toBe(PHASE.SCORE_REVEAL);
      expect(view.showState.entryId).toBe(entryId);
      expect(view.revealedScores[entryId]).toEqual(published);
      expect(view.scores[entryId]).toEqual(scores);
      expect(view.showState.revealToken).toBe(revealToken + 1);
      await backend.action(ACTION.BACK_TO_STANDBY);
      await backend.updateEntries({ op: "select", id: entryId });
      await flush();
      await expect(backend.reopenScore({ entryId, judgeId: "j1" })).rejects.toThrow(/published result/i);
      await backend.action(ACTION.REOPEN_SCORING);
      await flush();
      expect(view.revealedScores[entryId]).toBeUndefined();
      expect(Object.values(view.scores[entryId]).every((score) => !score.locked)).toBe(true);
    }
  });

  it("finishes the last team without wrapping or resetting results", async () => {
    await backend.login("0000");
    await flush();
    const lastId = view.entries.at(-1).id;
    await backend.updateEntries({ op: "select", id: lastId });
    await flush();
    expect(view.showState.phase).toBe(PHASE.STANDBY);
    await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    await vi.advanceTimersByTimeAsync(AUTO_SHOW_DURATION_MS + 1);
    expect(view.showState).toMatchObject({ phase: PHASE.SCORE_REVEAL, entryId: lastId, autoShow: null });
    expect(view.revealedScores[lastId].total).toBe(270);
  });

  it("replays the same team from the score screen without republishing", async () => {
    const entryId = await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    await vi.advanceTimersByTimeAsync(AUTO_SHOW_DURATION_MS + 1);
    expect(view.showState).toMatchObject({ phase: PHASE.SCORE_REVEAL, entryId });
    await backend.action(ACTION.REPLAY_SHOW);
    await flush();
    expect(view.showState).toMatchObject({ phase: PHASE.INTRO, entryId, paused: false });
    expect(view.showState.autoShow.step).toBe(1);
    await vi.advanceTimersByTimeAsync(INTRO_MS + 1);
    expect(view.showState.phase).toBe(PHASE.SCORE_COUNTDOWN);
    await vi.advanceTimersByTimeAsync(COUNTDOWN_MS + 1);
    expect(view.showState.phase).toBe(PHASE.SCORE_REVEAL);
    expect(view.showState.revealToken).toBe(2);
    expect(view.revealedScores[entryId].revealToken).toBe(1);
    await vi.advanceTimersByTimeAsync(REVEAL_MS + 1);
    expect(view.showState.phase).toBe(PHASE.SCORE_REVEAL);
    expect(view.showState.autoShow).toBeNull();
  });

  it("keeps raw scores private even when the operator signs out mid-run", async () => {
    const entryId = await enterScores();
    await backend.action(ACTION.RUN_AUTO);
    await backend.logout();
    // Just before the reveal is published (start of the reveal step), nothing has leaked.
    await vi.advanceTimersByTimeAsync(stepAt(3) - 1);
    expect(view.role).toBe("stage");
    expect(view.scores).toBeUndefined();
    expect(view.revealedScores[entryId]).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2);
    expect(view.revealedScores[entryId].total).toBe(270);
    await vi.advanceTimersByTimeAsync(REVEAL_MS + 2);
    expect(view.showState.phase).toBe(PHASE.SCORE_REVEAL);
  });
});
