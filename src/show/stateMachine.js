export const PHASE = {
  STANDBY: "STANDBY",
  INTRO: "INTRO",
  SCORE_COUNTDOWN: "SCORE_COUNTDOWN",
  SCORE_REVEAL: "SCORE_REVEAL",
};

/* One team's whole Auto Show runs 20, 25 or 30 seconds, chosen by the operator (owner,
   23 Nov 2026). The three profiles are the only place timings are defined; the server, the
   rehearsal backend, the stage and the operator panel all read them.

   - Standby is a 1 s hand-off in every profile.
   - The intro needs ~3.7 s for its entrances to finish, so every profile leaves the title and
     college on screen for a few seconds after that; longer shows give it more room.
   - The countdown always counts down from 7, one steady 1 s beat per number, in every profile
     (owner, 24 Nov 2026); a longer show spends its extra time on the intro and the reveal.
   - The reveal's total lands at 5.3 s and the applause recording runs ~10 s; longer
     profiles hold the score on screen for more of it. */
export const SEQUENCE_OPTIONS = [20, 25, 30];
export const DEFAULT_SEQUENCE_SECONDS = 20;
export const SEQUENCE_PROFILES = {
  20: { standbyMs: 1000, introMs: 6000, countdownMs: 7000, revealMs: 6000 },
  25: { standbyMs: 1000, introMs: 9000, countdownMs: 7000, revealMs: 8000 },
  30: { standbyMs: 1000, introMs: 11000, countdownMs: 7000, revealMs: 11000 },
};

/** Any stored/received value becomes one of the three supported lengths (default 20). */
export function normalizeSequenceSeconds(value) {
  const seconds = Number(value);
  return SEQUENCE_OPTIONS.includes(seconds) ? seconds : DEFAULT_SEQUENCE_SECONDS;
}

export function sequenceTimings(seconds) {
  const profile = SEQUENCE_PROFILES[normalizeSequenceSeconds(seconds)];
  return { ...profile, totalMs: profile.standbyMs + profile.introMs + profile.countdownMs + profile.revealMs };
}

export function autoShowSteps(seconds) {
  const t = sequenceTimings(seconds);
  return [
    { phase: PHASE.STANDBY, durationMs: t.standbyMs },
    { phase: PHASE.INTRO, durationMs: t.introMs },
    { phase: PHASE.SCORE_COUNTDOWN, durationMs: t.countdownMs },
    { phase: PHASE.SCORE_REVEAL, durationMs: t.revealMs },
  ];
}

// The default (20 s) profile, kept as constants for the manual countdown and as defaults.
export const COUNTDOWN_DURATION_MS = SEQUENCE_PROFILES[DEFAULT_SEQUENCE_SECONDS].countdownMs;
export const INTRO_DURATION_MS = SEQUENCE_PROFILES[DEFAULT_SEQUENCE_SECONDS].introMs;
export const AUTO_SHOW_STEPS = autoShowSteps(DEFAULT_SEQUENCE_SECONDS);
export const AUTO_SHOW_DURATION_MS = AUTO_SHOW_STEPS.reduce((sum, step) => sum + step.durationMs, 0);

export const ACTION = {
  RUN_AUTO: "RUN_AUTO",
  BACK_TO_STANDBY: "BACK_TO_STANDBY",
  START: "START",
  NEXT: "NEXT",
  PREVIOUS: "PREVIOUS",
  REPLAY_INTRO: "REPLAY_INTRO",
  SKIP: "SKIP",
  PAUSE: "PAUSE",
  RESUME: "RESUME",
  REVEAL_NOW: "REVEAL_NOW",
  REPLAY_COUNTDOWN: "REPLAY_COUNTDOWN",
  REPLAY_SHOW: "REPLAY_SHOW",
  REOPEN_SCORING: "REOPEN_SCORING",
  RESET_ENTRY: "RESET_ENTRY",
};

export const ENTRY_PHASES = [PHASE.INTRO, PHASE.SCORE_COUNTDOWN, PHASE.SCORE_REVEAL];

// Saved phases must remain operable without resetting the owner's show data.
export function normalizePhase(phase) {
  if (phase === "PERFORMANCE" || phase === "JUDGING") return PHASE.INTRO;
  if (phase === "RESULT_HOLD") return PHASE.SCORE_REVEAL;
  if (phase === "LEADERBOARD") return PHASE.STANDBY;
  return phase;
}

export function isScoreEntryOpen(showState) {
  return !showState.autoShow && [PHASE.STANDBY, PHASE.INTRO].includes(normalizePhase(showState.phase));
}

const go = (phase, extra = {}) => ({ ok: true, phase, entryDelta: 0, effects: [], ...extra });
const reject = (reason) => ({ ok: false, reason });
const reopen = () => go(PHASE.INTRO, { effects: ["retractReveal", "unlockScores"] });

const TRANSITIONS = {
  [PHASE.STANDBY]: {
    [ACTION.START]: (ctx) => leaveStandby(ctx),
    [ACTION.NEXT]: (ctx) => leaveStandby(ctx),
    [ACTION.REOPEN_SCORING]: () => reopen(),
    [ACTION.PREVIOUS]: () => reject("Nothing before the start of the show."),
  },
  [PHASE.INTRO]: {
    [ACTION.NEXT]: (ctx) => beginReveal(ctx),
    [ACTION.REVEAL_NOW]: (ctx) => beginReveal(ctx),
    [ACTION.PREVIOUS]: (ctx) => ctx.hasPreviousEntry
      ? go(PHASE.INTRO, { entryDelta: -1 })
      : go(PHASE.STANDBY, { standbyMode: "opening" }),
    [ACTION.SKIP]: (ctx) => skipForward(ctx),
    [ACTION.REOPEN_SCORING]: () => reopen(),
    [ACTION.RESET_ENTRY]: () => go(PHASE.INTRO, { replay: true, effects: ["retractReveal", "clearScores"] }),
  },
  [PHASE.SCORE_COUNTDOWN]: {
    [ACTION.NEXT]: () => go(PHASE.SCORE_REVEAL, { effects: ["publishReveal"] }),
    [ACTION.REVEAL_NOW]: () => go(PHASE.SCORE_REVEAL, { effects: ["publishReveal"] }),
    [ACTION.REPLAY_COUNTDOWN]: () => go(PHASE.SCORE_COUNTDOWN, { replayCountdown: true }),
    [ACTION.PREVIOUS]: () => reopen(),
    [ACTION.REOPEN_SCORING]: () => reopen(),
    [ACTION.SKIP]: (ctx) => skipForward(ctx),
    [ACTION.RESET_ENTRY]: () => go(PHASE.INTRO, { replay: true, effects: ["retractReveal", "clearScores"] }),
  },
  [PHASE.SCORE_REVEAL]: {
    [ACTION.NEXT]: () => reject("The score stays on screen. Use Go to Standby for the next team."),
    [ACTION.PREVIOUS]: () => go(PHASE.SCORE_COUNTDOWN),
    [ACTION.REOPEN_SCORING]: () => reopen(),
    [ACTION.SKIP]: (ctx) => skipForward(ctx),
    [ACTION.RESET_ENTRY]: () => go(PHASE.INTRO, { replay: true, effects: ["retractReveal", "clearScores"] }),
  },
};

function leaveStandby(ctx) {
  if (ctx.standbyMode === "final") return reject("The show is complete.");
  if (!ctx.hasEntry) return reject("Select a team first.");
  return go(PHASE.INTRO, { standbyMode: null });
}

function beginReveal(ctx) {
  if (!ctx.filledCount) return reject("No judge scores entered. Enter scores first, or use Skip to move on.");
  if (!ctx.allSlotsFilled && !ctx.force) {
    return reject(`Only ${ctx.filledCount} of ${ctx.judgeCount} judge scores entered. Use Force reveal to continue anyway.`);
  }
  return go(PHASE.SCORE_COUNTDOWN, { effects: ["lockScores"] });
}

function skipForward(ctx) {
  return ctx.hasNextEntry
    ? go(PHASE.INTRO, { entryDelta: 1 })
    : go(PHASE.STANDBY, { standbyMode: "final" });
}

export function resolve(phase, action, ctx = {}) {
  const context = {
    phase: normalizePhase(phase), paused: false, force: false, standbyMode: null,
    allSlotsFilled: false, filledCount: 0, judgeCount: 0, hasEntry: true,
    hasPreviousEntry: false, hasNextEntry: false, hasPublishedReveal: false,
    autoShow: null, countdownDurationMs: COUNTDOWN_DURATION_MS,
    ...ctx,
  };
  context.phase = normalizePhase(phase);

  if (action === ACTION.BACK_TO_STANDBY) {
    if (context.phase === PHASE.SCORE_REVEAL && context.hasPublishedReveal) {
      return go(PHASE.STANDBY, {
        stopAuto: true, paused: false,
        entryDelta: context.hasNextEntry ? 1 : 0,
        standbyMode: context.hasNextEntry ? "between" : "final",
      });
    }
    return go(PHASE.STANDBY, {
      stopAuto: true, paused: false, standbyMode: context.standbyMode || "opening",
      effects: context.hasPublishedReveal ? [] : ["unlockScores"],
    });
  }
  if (action === ACTION.PAUSE) return context.paused
    ? reject("Show is already paused.") : go(context.phase, { paused: true });
  if (action === ACTION.RESUME) return context.paused
    ? go(context.phase, { paused: false }) : reject("Show is not paused.");

  if (context.autoShow) {
    if (action !== ACTION.NEXT) return reject("Auto Show is running. Pause it or return to Standby first.");
    if (context.paused) return reject("Resume Auto Show before skipping a step.");
    const nextStep = context.autoShow.step + 1;
    const steps = autoShowSteps(context.sequenceSeconds);
    if (nextStep >= steps.length) return go(PHASE.SCORE_REVEAL, { stopAuto: true });
    const next = steps[nextStep];
    const effects = next.phase !== PHASE.SCORE_REVEAL
      ? []
      : [context.hasPublishedReveal ? "replayReveal" : "publishReveal"];
    return go(next.phase, { autoStep: nextStep, effects });
  }

  if (action === ACTION.RUN_AUTO) {
    if (context.phase !== PHASE.STANDBY) return reject("Return to Standby before starting Auto Show.");
    if (!context.hasEntry) return reject("Select a team first.");
    // A team whose result is already published runs again with that same result (owner,
    // 25 Nov 2026: "when we come back to the old team there shld be option to run the show again
    // with the previously given score only"). Nothing is re-scored or republished: the reveal step
    // re-shows the published scores ("replayReveal"), exactly like Replay this team.
    if (context.hasPublishedReveal) return go(PHASE.STANDBY, { startAuto: true, paused: false, standbyMode: null });
    if (!context.allSlotsFilled || !context.judgeCount) return reject("Enter all judge scores before starting Auto Show.");
    // The countdown length comes from the chosen sequence profile, not from the selected
    // film's cue times: the stage draws it to that length (and retimes a fallback film).
    return go(PHASE.STANDBY, { startAuto: true, paused: false, standbyMode: null, effects: ["lockScores"] });
  }
  if (action === ACTION.REPLAY_INTRO) return go(PHASE.INTRO, { replay: true });
  if (action === ACTION.REPLAY_SHOW) {
    if (!context.hasEntry) return reject("Select a team first.");
    // From the score screen, or later from Standby after coming back to a scored team.
    const fromStandby = context.phase === PHASE.STANDBY && context.hasPublishedReveal;
    if (context.phase !== PHASE.SCORE_REVEAL && !fromStandby) {
      return reject(context.phase === PHASE.STANDBY
        ? "This team has no published score yet. Use Run Auto Show."
        : "Replay is available on the score screen, or from Standby for a team that has been scored.");
    }
    return go(PHASE.INTRO, { replay: true, startAutoFrom: 1, paused: false });
  }
  const table = TRANSITIONS[context.phase];
  if (!table) return reject(`Unknown phase "${phase}".`);
  const handler = table[action];
  return handler ? handler(context) : reject(`"${action}" is not available during ${context.phase}.`);
}

export function isEntryPhase(phase) {
  return ENTRY_PHASES.includes(normalizePhase(phase));
}

export function isRevealedPhase(phase) {
  return normalizePhase(phase) === PHASE.SCORE_REVEAL;
}
