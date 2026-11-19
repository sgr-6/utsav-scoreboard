import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createMemoryAdapter } from "../src/backend/memoryAdapter.js";
import { COUNTDOWN_DURATION_MS } from "../src/show/stateMachine.js";

describe("rehearsal backend", () => {
  let backend;
  let view;

  const flush = () => vi.advanceTimersByTimeAsync(0);

  beforeEach(() => {
    vi.useFakeTimers();
    backend = createMemoryAdapter();
    view = null;
    backend.onView((next) => { view = next; });
    backend.connect();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects wrong codes and accepts the operator code", async () => {
    await expect(backend.login("9999")).rejects.toThrow("Rehearsal codes");
    expect(backend.isAuthenticated()).toBe(false);

    await backend.login("0000");
    await flush();

    expect(backend.isAuthenticated()).toBe(true);
    expect(backend.getRole()).toBe("operator");
    expect(view.role).toBe("operator");
    expect(view.entries.length).toBeGreaterThan(0);
  });

  it("drives a full show and reveals the total after the countdown", async () => {
    await backend.login("0000");

    await backend.action("START");
    await flush();
    expect(view.showState.phase).toBe("INTRO");

    await backend.action("NEXT");
    await flush();
    expect(view.showState.phase).toBe("PERFORMANCE");

    await backend.action("NEXT");
    await flush();
    expect(view.showState.phase).toBe("JUDGING");

    await expect(backend.action("NEXT")).rejects.toThrow(/judge scores/i);

    const entryId = view.showState.entryId;
    for (const judge of view.judges) {
      await backend.submitScore({ entryId, judgeId: judge.id, value: 80 + judge.slot });
    }

    await backend.action("NEXT");
    await flush();
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");

    await vi.advanceTimersByTimeAsync(15600);
    expect(view.showState.phase).toBe("SCORE_REVEAL");
    expect(view.revealedScores[entryId].total).toBe(246);
    expect(view.revealedScores[entryId].totalLabel).toBe("246");
    expect(view.leaderboard[0].total).toBe(246);
    expect(view.leaderboard[0].label).toBe("246");

    await expect(backend.submitScore({ entryId, judgeId: "j1", value: 90 })).rejects.toThrow(/judging/i);
  });

  it("pauses and resumes the countdown without resetting its clock", async () => {
    await backend.login("0000");
    await backend.action("START");
    await backend.action("NEXT");
    await backend.action("NEXT");
    await flush();
    const entryId = view.showState.entryId;
    for (const judge of view.judges) {
      await backend.submitScore({ entryId, judgeId: judge.id, value: 90 });
    }
    await backend.action("NEXT");
    await flush();
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");

    await vi.advanceTimersByTimeAsync(5000);
    const startedAt = view.showState.countdownStartedAt;

    await backend.action("PAUSE");
    await flush();
    expect(view.showState.countdownPausedAt).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(10000);
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");

    await backend.action("RESUME");
    await flush();
    expect(view.showState.countdownPausedAt).toBeNull();
    expect(view.showState.countdownStartedAt).toBeGreaterThanOrEqual(startedAt + 9000);

    await vi.advanceTimersByTimeAsync(COUNTDOWN_DURATION_MS - 5000 - 1000);
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");
    await vi.advanceTimersByTimeAsync(1500);
    expect(view.showState.phase).toBe("SCORE_REVEAL");
  });

  it("validates score range and re-opens a score without a reason or audit entry", async () => {
    await backend.login("0000");
    await backend.action("START");
    await backend.action("NEXT");
    await backend.action("NEXT");
    await flush();

    const entryId = view.showState.entryId;
    await expect(backend.submitScore({ entryId, judgeId: "j1", value: 101 })).rejects.toThrow("between 0 and 100");
    await backend.submitScore({ entryId, judgeId: "j1", value: 75 });

    await backend.reopenScore({ entryId, judgeId: "j1", reason: "ignored by an old client" });
    await flush();
    expect(view.scores[entryId].j1.status).toBe("pending");
    expect(view.scores[entryId].j1.reopenReason).toBeUndefined();
    expect(view.auditLog.some((item) => item.action === "score.reopened")).toBe(false);
  });

  it("only accepts scores for the entry on stage while judging", async () => {
    await backend.login("0000");
    await backend.action("START");
    await flush();

    const entryId = view.showState.entryId;
    await expect(backend.submitScore({ entryId, judgeId: "j1", value: 70 })).rejects.toThrow(/judging/i);

    await backend.action("NEXT");
    await flush();
    await expect(backend.submitScore({ entryId, judgeId: "j1", value: 70 })).rejects.toThrow(/judging/i);

    await backend.action("NEXT");
    await flush();
    await backend.submitScore({ entryId, judgeId: "j1", value: 70 });

    const other = view.entries.find((e) => e.id !== entryId);
    expect(other).toBeTruthy();
    await expect(backend.submitScore({ entryId: other.id, judgeId: "j1", value: 70 })).rejects.toThrow(/currently on stage/i);
  });

  it("keeps show control on the operator code", async () => {
    await backend.login("1111");
    await flush();
    expect(view.role).toBe("scorer");
    await expect(backend.action("START")).rejects.toThrow(/operator/i);
  });

  it("drops scores for judge slots that no longer exist", async () => {
    await backend.login("0000");
    await backend.action("START");
    await backend.action("NEXT");
    await backend.action("NEXT");
    await flush();

    const entryId = view.showState.entryId;
    const originalCount = view.judges.length;
    expect(originalCount).toBeGreaterThan(1);
    for (const judge of view.judges) {
      await backend.submitScore({ entryId, judgeId: judge.id, value: 70 });
    }
    await flush();

    await backend.action("NEXT");
    await backend.action("REVEAL_NOW");
    await flush();
    expect(view.revealedScores[entryId].total).toBe(70 * originalCount);

    const removedId = view.judges[originalCount - 1].id;
    await backend.updateConfig({ judgeCount: originalCount - 1 });
    await flush();

    expect(view.judges).toHaveLength(originalCount - 1);
    expect(view.scores[entryId][removedId]).toBeUndefined();
    expect(view.entrySummaries[entryId].filledCount).toBe(originalCount - 1);
    expect(view.entrySummaries[entryId].total).toBe(70 * (originalCount - 1));
    expect(view.revealedScores[entryId].total).toBe(70 * (originalCount - 1));
    expect(view.revealedScores[entryId].judgeCount).toBe(originalCount - 1);
  });

  it("normalizes and persists audio settings in rehearsal", async () => {
    await backend.login("0000");
    await backend.updateConfig({
      countdownMode: "video",
      countdownVideoVolume: 1.4,
      heartbeatVolume: -1,
      bangVolume: "loud",
      bangMuted: true,
      applauseVolume: 0.4,
      applauseMuted: true,
      musicVolume: 0.5,
      unknownKey: "ignored",
    });
    await flush();

    expect(view.config.countdownMode).toBe("video");
    expect(view.config.countdownVideoVolume).toBe(1);
    expect(view.config.heartbeatVolume).toBe(0);
    expect(view.config.bangVolume).toBe(0.8);
    expect(view.config.bangMuted).toBe(true);
    expect(view.config.applauseVolume).toBe(0.4);
    expect(view.config.applauseMuted).toBe(true);
    expect(view.config.musicVolume).toBe(0.5);
    expect(view.config.unknownKey).toBeUndefined();

    await backend.updateConfig({ countdownMode: "disco" });
    await flush();
    expect(view.config.countdownMode).toBe("original");

    await backend.logout();
    await flush();
    await expect(backend.updateConfig({ bangVolume: 0 })).rejects.toThrow(/operator/i);
  });

  it("keeps scores and the audit log away from the stage view", async () => {
    await backend.login("0000");
    await backend.action("START");
    await backend.action("NEXT");
    await backend.action("NEXT");
    await flush();
    await backend.submitScore({ entryId: view.showState.entryId, judgeId: "j1", value: 77 });
    await flush();

    await backend.logout();
    await flush();

    expect(view.role).toBe("stage");
    expect(view.scores).toBeUndefined();
    expect(view.auditLog).toBeUndefined();
    expect(view.revealedScores).toEqual({});
  });

  it("answers operator sound checks without a stage screen and has no server backup", async () => {
    await backend.login("0000");
    await expect(backend.soundCheck("bang")).resolves.toMatchObject({ ok: true, stageClients: 0 });
    await expect(backend.soundCheck("fireworks")).rejects.toThrow("Unknown sound check cue");
    expect(backend.backupUrl()).toBeNull();

    await backend.logout();
    await expect(backend.soundCheck("bang")).rejects.toThrow(/operator/i);
  });
});
