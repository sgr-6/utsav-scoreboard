import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createMemoryAdapter } from "../src/backend/memoryAdapter.js";
import { COUNTDOWN_DURATION_MS } from "../src/show/stateMachine.js";

describe("rehearsal backend", () => {
  let backend;
  let view;

  const flush = () => vi.advanceTimersByTimeAsync(0);

  async function revealCurrentEntry() {
    await backend.login("0000");
    await backend.action("START");
    await flush();
    const entryId = view.showState.entryId;
    for (const judge of view.judges) {
      await backend.submitScore({ entryId, judgeId: judge.id, value: 80 + judge.slot });
    }
    await backend.action("NEXT");
    await backend.action("REVEAL_NOW");
    await flush();
  }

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

  it.each(["video-1", "video-2"])("reveals the unchanged total exactly at the end of the countdown for %s", async (countdownVideo) => {
    expect(COUNTDOWN_DURATION_MS).toBe(7000);
    await backend.login("0000");
    await backend.updateConfig({ countdownMode: "video", countdownVideo });

    await backend.action("START");
    await flush();
    expect(view.showState.phase).toBe("INTRO");

    await expect(backend.action("NEXT")).rejects.toThrow(/judge scores/i);

    const entryId = view.showState.entryId;
    for (const judge of view.judges) {
      await backend.submitScore({ entryId, judgeId: judge.id, value: 80 + judge.slot });
    }

    await backend.action("NEXT");
    await flush();
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");

    const before = structuredClone(view);
    await vi.advanceTimersByTimeAsync(COUNTDOWN_DURATION_MS - 1);
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");
    expect(view.revealedScores[entryId]).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(view.showState.phase).toBe("SCORE_REVEAL");
    expect(view.config.countdownVideo).toBe(countdownVideo);
    expect(view.scores).toEqual(before.scores);
    expect(view.judges).toEqual(before.judges);
    expect(view.revealedScores[entryId].total).toBe(246);
    expect(view.revealedScores[entryId].totalLabel).toBe("246");
    await vi.advanceTimersByTimeAsync(1);
    expect(view.leaderboard[0].total).toBe(246);
    expect(view.leaderboard[0].label).toBe("246");

    await expect(backend.submitScore({ entryId, judgeId: "j1", value: 90 })).rejects.toThrow(/Standby or Team intro/i);
  });

  it.each(["video-1", "video-2"])("pauses and resumes %s without resetting the countdown clock", async (countdownVideo) => {
    await backend.login("0000");
    await backend.updateConfig({ countdownMode: "video", countdownVideo });
    await backend.action("START");
    await flush();
    const entryId = view.showState.entryId;
    for (const judge of view.judges) {
      await backend.submitScore({ entryId, judgeId: judge.id, value: 90 });
    }
    await backend.action("NEXT");
    await flush();
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");

    await vi.advanceTimersByTimeAsync(COUNTDOWN_DURATION_MS - 2000);
    const startedAt = view.showState.countdownStartedAt;

    await backend.action("PAUSE");
    await flush();
    expect(view.showState.countdownPausedAt).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(10000);
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");

    await backend.action("RESUME");
    await flush();
    expect(view.showState.countdownPausedAt).toBeNull();
    expect(view.showState.countdownStartedAt).toBe(startedAt + 10000);
    expect(view.config.countdownVideo).toBe(countdownVideo);

    await vi.advanceTimersByTimeAsync(1999);
    expect(Date.now() - view.showState.countdownStartedAt).toBe(COUNTDOWN_DURATION_MS - 1);
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");
    expect(view.revealedScores[entryId]).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(view.showState.phase).toBe("SCORE_REVEAL");
    expect(view.revealedScores[entryId].total).toBe(270);
  });

  it("validates score range and re-opens a score without a reason or audit entry", async () => {
    await backend.login("0000");
    await backend.action("START");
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

  it("accepts scores in standby and intro only for the selected entry", async () => {
    await backend.login("0000");
    await flush();
    const entryId = view.showState.entryId;
    expect(view.showState.phase).toBe("STANDBY");
    await backend.submitScore({ entryId, judgeId: "j1", value: 70 });
    await backend.action("START");
    await backend.submitScore({ entryId, judgeId: "j2", value: 80 });
    const other = view.entries.find((e) => e.id !== entryId);
    expect(other).toBeTruthy();
    await expect(backend.submitScore({ entryId: other.id, judgeId: "j1", value: 70 })).rejects.toThrow(/currently on stage/i);
    await backend.action("NEXT", { force: true });
    await expect(backend.submitScore({ entryId, judgeId: "j3", value: 90 })).rejects.toThrow(/before Auto Show/i);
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

  it("defaults stage typography to cinematic on load and a full reset", async () => {
    await flush();
    expect(view.config.stageTypography).toBe("cinematic");
    await backend.login("0000");
    await backend.updateConfig({ stageTypography: "original" });
    await flush();
    expect(view.config.stageTypography).toBe("original");
    await backend.resetShow("all");
    await flush();
    expect(view.config.stageTypography).toBe("cinematic");
  });

  it("switches the Retro Metro glitter style and rejects unknown styles", async () => {
    await flush();
    expect(view.config.metroGlitter).toBe("both");
    await backend.login("0000");
    for (const style of ["lights", "streaks", "off", "both"]) {
      await backend.updateConfig({ metroGlitter: style });
      await flush();
      expect(view.config.metroGlitter).toBe(style);
    }
    await expect(backend.updateConfig({ metroGlitter: "sparkles" })).rejects.toThrow("Retro v/s Metro glitter must be");
    await flush();
    expect(view.config.metroGlitter).toBe("both");
  });

  it.each(["original", "cinematic"])("accepts stage typography %s without changing scores or reveal state", async (stageTypography) => {
    await revealCurrentEntry();
    const before = structuredClone(view);
    expect(before.showState.phase).toBe("SCORE_REVEAL");
    expect(before.revealedScores[before.showState.entryId].total).toBe(246);
    const { updatedAt, updatedBy, ...showState } = before.showState;
    await backend.updateConfig({ stageTypography, judgeCount: before.config.judgeCount });
    await flush();

    expect(view.config).toEqual({ ...before.config, stageTypography });
    expect(view.showState).toMatchObject(showState);
    for (const key of ["scores", "judges", "entrySummaries", "revealedScores", "leaderboard"]) {
      expect(view[key]).toEqual(before[key]);
    }
    await backend.updateConfig({ festName: before.config.festName });
    await flush();
    expect(view.config.stageTypography).toBe(stageTypography);
    await backend.logout();
    await flush();
    expect(view.config.stageTypography).toBe(stageTypography);
    expect(view.revealedScores).toEqual(before.revealedScores);
  });

  it.each(["legacy", "", "Original", "CINEMATIC", null, 0, false, {}, [], undefined].map((value) => [value]))(
    "rejects invalid stage typography %j without any mutations",
    async (stageTypography) => {
      await revealCurrentEntry();
      await backend.updateConfig({ stageTypography: "original" });
      await flush();
      const before = structuredClone(view);
      const timerCount = vi.getTimerCount();
      await expect(backend.updateConfig({
        festName: "Must not change", judgeCount: 1, stageTypography, musicVolume: 0,
        themeNames: { folk: "Must not change" },
        musicLibrary: { themes: { folk: { activeTrackId: "must-not-change" } } },
      })).rejects.toThrow('Stage typography must be "cinematic" or "original".');
      expect(vi.getTimerCount()).toBe(timerCount);
      await flush();
      expect(view).toEqual(before);
    }
  );

  it("restricts stage typography updates to the operator", async () => {
    await expect(backend.updateConfig({ stageTypography: "original" })).rejects.toThrow(/operator/i);
    await backend.login("1111");
    await expect(backend.updateConfig({ stageTypography: "original" })).rejects.toThrow(/operator/i);
    await flush();
    expect(view.config.stageTypography).toBe("cinematic");
  });

  it("defaults countdown video to video-1 on load and a full reset", async () => {
    await flush();
    expect(view.config.countdownVideo).toBe("video-1");
    await backend.login("0000");
    await backend.updateConfig({ countdownVideo: "video-2" });
    await flush();
    expect(view.config.countdownVideo).toBe("video-2");
    await backend.resetShow("all");
    await flush();
    expect(view.config.countdownVideo).toBe("video-1");
  });

  it.each(["video-1", "video-2"])("accepts countdown video %s without changing scoring or any show state", async (countdownVideo) => {
    await revealCurrentEntry();
    const before = structuredClone(view);
    await vi.advanceTimersByTimeAsync(100);
    await backend.updateConfig({ countdownVideo });
    await flush();

    expect(view.config).toEqual({ ...before.config, countdownVideo });
    for (const key of ["showState", "scores", "judges", "entrySummaries", "revealedScores", "leaderboard"]) {
      expect(view[key]).toEqual(before[key]);
    }
    await backend.updateConfig({ festName: before.config.festName });
    await flush();
    expect(view.config.countdownVideo).toBe(countdownVideo);
    await backend.logout();
    await flush();
    expect(view.config.countdownVideo).toBe(countdownVideo);
    expect(view.revealedScores).toEqual(before.revealedScores);
  });

  it.each(["legacy", "", "VIDEO-1", "video-3", null, 0, false, {}, [], undefined].map((value) => [value]))(
    "rejects invalid countdown video %j without any mutations",
    async (countdownVideo) => {
      await revealCurrentEntry();
      await backend.updateConfig({ countdownVideo: "video-2" });
      await flush();
      const before = structuredClone(view);
      const timerCount = vi.getTimerCount();
      await expect(backend.updateConfig({
        festName: "Must not change", judgeCount: 1, countdownVideo, stageTypography: "original", musicVolume: 0,
        themeNames: { folk: "Must not change" },
        musicLibrary: { themes: { folk: { activeTrackId: "must-not-change" } } },
      })).rejects.toThrow('Countdown video must be "video-1" or "video-2".');
      expect(vi.getTimerCount()).toBe(timerCount);
      await flush();
      expect(view).toEqual(before);
    }
  );

  it("restricts countdown video updates to the operator", async () => {
    await expect(backend.updateConfig({ countdownVideo: "video-2" })).rejects.toThrow(/operator/i);
    await backend.login("1111");
    await flush();
    const before = structuredClone(view);
    await expect(backend.updateConfig({ countdownVideo: "video-2" })).rejects.toThrow(/operator/i);
    await flush();
    expect(view).toEqual(before);
    expect(view.config.countdownVideo).toBe("video-1");
  });

  it.each([["video-1", "video-2"], ["video-2", "video-1"]])(
    "switches from %s to %s mid-countdown without changing scores, timestamps, or duration",
    async (initialVideo, countdownVideo) => {
      await backend.login("0000");
      await backend.updateConfig({ countdownMode: "video", countdownVideo: initialVideo });
      await backend.action("START");
      await flush();
      const entryId = view.showState.entryId;
      for (const judge of view.judges) {
        await backend.submitScore({ entryId, judgeId: judge.id, value: 80 + judge.slot });
      }
      await backend.action("NEXT");
      await flush();
      await vi.advanceTimersByTimeAsync(2000);
      const before = structuredClone(view);
      const timerCount = vi.getTimerCount();

      await expect(backend.updateConfig({ countdownVideo: "video-3", judgeCount: 1 })).rejects.toThrow(/Countdown video/);
      expect(vi.getTimerCount()).toBe(timerCount);
      expect(view).toEqual(before);
      await backend.updateConfig({ countdownVideo });
      await flush();
      expect(vi.getTimerCount()).toBe(timerCount);
      expect(view.config).toEqual({ ...before.config, countdownVideo });
      for (const key of ["showState", "scores", "judges", "entrySummaries", "revealedScores", "leaderboard"]) {
        expect(view[key]).toEqual(before[key]);
      }

      await vi.advanceTimersByTimeAsync(COUNTDOWN_DURATION_MS - 2000 - 1);
      expect(Date.now() - view.showState.countdownStartedAt).toBe(COUNTDOWN_DURATION_MS - 1);
      expect(view.showState.phase).toBe("SCORE_COUNTDOWN");
      expect(view.revealedScores[entryId]).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(view.showState.phase).toBe("SCORE_REVEAL");
      expect(view.revealedScores[entryId].total).toBe(246);
      expect(view.scores).toEqual(before.scores);
    }
  );

  it("normalizes and persists audio settings in rehearsal", async () => {
    await backend.login("0000");
    await backend.updateConfig({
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

    expect(view.config.countdownVideoVolume).toBe(1);
    expect(view.config.heartbeatVolume).toBe(0);
    expect(view.config.bangVolume).toBe(1); // an invalid value falls back to the 100 % default
    expect(view.config.bangMuted).toBe(true);
    expect(view.config.applauseVolume).toBe(0.4);
    expect(view.config.applauseMuted).toBe(true);
    expect(view.config.musicVolume).toBe(0.5);
    expect(view.config.unknownKey).toBeUndefined();
    expect(view.config).not.toHaveProperty("countdownMode");

    // Applause recording and speed: only the offered choices are stored.
    expect(view.config).toMatchObject({ applauseTrack: "new", applauseSpeed: 1 });
    await backend.updateConfig({ applauseTrack: "old", applauseSpeed: 0.9 });
    await flush();
    expect(view.config).toMatchObject({ applauseTrack: "old", applauseSpeed: 0.9 });
    await backend.updateConfig({ applauseTrack: "older", applauseSpeed: 2 });
    await flush();
    expect(view.config).toMatchObject({ applauseTrack: "new", applauseSpeed: 1 });

    // Audio delay: stored in 10 ms steps, 0-500.
    expect(view.config.audioDelayMs).toBe(0);
    await backend.updateConfig({ audioDelayMs: 147 });
    await flush();
    expect(view.config.audioDelayMs).toBe(150);
    await backend.updateConfig({ audioDelayMs: 0 });
    await flush();

    // Heartbeat sound: only the offered sounds are stored.
    expect(view.config.heartbeatSound).toBe("film");
    await backend.updateConfig({ heartbeatSound: "chest" });
    await flush();
    expect(view.config.heartbeatSound).toBe("chest");
    await backend.updateConfig({ heartbeatSound: "robot" });
    await flush();
    expect(view.config.heartbeatSound).toBe("film");

    // Per-category countdown films are retired: the old setting is ignored, not stored.
    await backend.updateConfig({ countdownVideos: { "folk-dance": { video: "countdown", volume: 0.6 } } });
    await flush();
    expect(view.config).not.toHaveProperty("countdownVideos");

    await backend.logout();
    await flush();
    await expect(backend.updateConfig({ bangVolume: 0 })).rejects.toThrow(/operator/i);
  });

  it("keeps scores and the audit log away from the stage view", async () => {
    await backend.login("0000");
    await backend.action("START");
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
