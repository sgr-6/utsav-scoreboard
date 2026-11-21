/**
 * Show state machine (pure). The backend is the single authority: it validates
 * every transition here before broadcasting, so /stage can never be pushed into
 * a phase the operator did not request.
 */

export const PHASE = {
  STANDBY: "STANDBY",
  INTRO: "INTRO",
  PERFORMANCE: "PERFORMANCE",
  JUDGING: "JUDGING",
  SCORE_COUNTDOWN: "SCORE_COUNTDOWN",
  SCORE_REVEAL: "SCORE_REVEAL",
  RESULT_HOLD: "RESULT_HOLD",
  LEADERBOARD: "LEADERBOARD",
};

export const COUNTDOWN_DURATION_MS = 7000;

export const ACTION = {
  START: "START",
  NEXT: "NEXT",
  PREVIOUS: "PREVIOUS",
  REPLAY_INTRO: "REPLAY_INTRO",
  SKIP: "SKIP",
  PAUSE: "PAUSE",
  RESUME: "RESUME",
  REVEAL_NOW: "REVEAL_NOW",
  REPLAY_COUNTDOWN: "REPLAY_COUNTDOWN",
  REOPEN_SCORING: "REOPEN_SCORING",
  RESET_ENTRY: "RESET_ENTRY",
  SHOW_LEADERBOARD: "SHOW_LEADERBOARD",
  HIDE_LEADERBOARD: "HIDE_LEADERBOARD",
};

export const ENTRY_PHASES = [
  PHASE.INTRO,
  PHASE.PERFORMANCE,
  PHASE.JUDGING,
  PHASE.SCORE_COUNTDOWN,
  PHASE.SCORE_REVEAL,
];

const go = (phase, extra = {}) => ({ ok: true, phase, entryDelta: 0, effects: [], ...extra });
const reject = (reason) => ({ ok: false, reason });

/**
 * Context supplied by the caller (server or memory adapter):
 * { allSlotsFilled, filledCount, judgeCount, force, hasPreviousEntry, hasNextEntry }
 */
const TRANSITIONS = {
  [PHASE.STANDBY]: {
    [ACTION.START]: (ctx) => leaveStandby(ctx),
    [ACTION.NEXT]: (ctx) => leaveStandby(ctx),
    [ACTION.SHOW_LEADERBOARD]: () => go(PHASE.LEADERBOARD, { standbyMode: null }),
    [ACTION.PREVIOUS]: () => reject("Nothing before the start of the show."),
  },

  [PHASE.INTRO]: {
    [ACTION.NEXT]: () => go(PHASE.PERFORMANCE),
    [ACTION.PREVIOUS]: (ctx) =>
      ctx.hasPreviousEntry ? go(PHASE.INTRO, { entryDelta: -1 }) : go(PHASE.STANDBY, { standbyMode: "opening" }),
    [ACTION.SKIP]: (ctx) => skipForward(ctx),
    [ACTION.RESET_ENTRY]: () => go(PHASE.INTRO, { replay: true, effects: ["clearScores"] }),
    [ACTION.SHOW_LEADERBOARD]: () => go(PHASE.LEADERBOARD),
  },

  [PHASE.PERFORMANCE]: {
    [ACTION.NEXT]: () => go(PHASE.JUDGING),
    [ACTION.PREVIOUS]: () => go(PHASE.INTRO),
    [ACTION.SKIP]: (ctx) => skipForward(ctx),
    [ACTION.RESET_ENTRY]: () => go(PHASE.INTRO, { replay: true, effects: ["clearScores"] }),
    [ACTION.SHOW_LEADERBOARD]: () => go(PHASE.LEADERBOARD),
  },

  [PHASE.JUDGING]: {
    [ACTION.NEXT]: (ctx) => beginReveal(ctx),
    [ACTION.REVEAL_NOW]: (ctx) => beginReveal(ctx),
    [ACTION.PREVIOUS]: () => go(PHASE.PERFORMANCE),
    [ACTION.SKIP]: (ctx) => skipForward(ctx),
    [ACTION.RESET_ENTRY]: () => go(PHASE.INTRO, { replay: true, effects: ["clearScores"] }),
  },

  [PHASE.SCORE_COUNTDOWN]: {
    [ACTION.NEXT]: () => go(PHASE.SCORE_REVEAL, { effects: ["publishReveal"] }),
    [ACTION.REVEAL_NOW]: () => go(PHASE.SCORE_REVEAL, { effects: ["publishReveal"] }),
    // Restart the countdown from its first frame without unlocking scores.
    [ACTION.REPLAY_COUNTDOWN]: () => go(PHASE.SCORE_COUNTDOWN, { replayCountdown: true }),
    [ACTION.PREVIOUS]: () => go(PHASE.JUDGING),
    [ACTION.REOPEN_SCORING]: () =>
      go(PHASE.JUDGING, { effects: ["retractReveal", "unlockScores"] }),
    [ACTION.SKIP]: (ctx) => skipForward(ctx),
    [ACTION.RESET_ENTRY]: () =>
      go(PHASE.INTRO, { replay: true, effects: ["retractReveal", "clearScores"] }),
  },

  [PHASE.SCORE_REVEAL]: {
    [ACTION.NEXT]: (ctx) => afterReveal(ctx),
    [ACTION.PREVIOUS]: () => go(PHASE.SCORE_COUNTDOWN),
    [ACTION.REOPEN_SCORING]: () =>
      go(PHASE.JUDGING, { effects: ["retractReveal", "unlockScores"] }),
    [ACTION.SKIP]: (ctx) => skipForward(ctx),
    [ACTION.RESET_ENTRY]: () =>
      go(PHASE.INTRO, { replay: true, effects: ["retractReveal", "clearScores"] }),
    [ACTION.SHOW_LEADERBOARD]: () => go(PHASE.LEADERBOARD),
  },

  [PHASE.LEADERBOARD]: {
    [ACTION.NEXT]: (ctx) =>
      ctx.hasNextEntry
        ? go(PHASE.INTRO, { entryDelta: 1, standbyMode: null })
        : go(PHASE.STANDBY, { standbyMode: "final" }),
    [ACTION.HIDE_LEADERBOARD]: (ctx) =>
      go(PHASE.STANDBY, { standbyMode: ctx.standbyMode === "final" ? "final" : "opening" }),
    [ACTION.PREVIOUS]: () => go(PHASE.SCORE_REVEAL),
  },
};

const GLOBAL_TRANSITIONS = {
  [ACTION.PAUSE]: (ctx) =>
    ctx.paused ? reject("Show is already paused.") : go(ctx.phase, { paused: true }),
  [ACTION.RESUME]: (ctx) =>
    ctx.paused ? go(ctx.phase, { paused: false }) : reject("Show is not paused."),
  [ACTION.REPLAY_INTRO]: () => go(PHASE.INTRO, { replay: true }),
};

function leaveStandby(ctx) {
  if (ctx.standbyMode === "final") return go(PHASE.LEADERBOARD, { standbyMode: null });
  return go(PHASE.INTRO, { standbyMode: null });
}

function beginReveal(ctx) {
  if (!ctx.filledCount) {
    return reject("No judge scores entered. Enter at least one score, or use Skip to move on.");
  }
  if (!ctx.allSlotsFilled && !ctx.force) {
    return reject(
      `Only ${ctx.filledCount} of ${ctx.judgeCount} judge scores entered. Use Force reveal to continue anyway.`
    );
  }
  return go(PHASE.SCORE_COUNTDOWN, { effects: ["lockScores"] });
}

/** Leaving a published reveal goes straight to the Swamiji standby, never a second score screen. */
function afterReveal(ctx) {
  return ctx.hasNextEntry
    ? go(PHASE.STANDBY, { entryDelta: 1, standbyMode: "between" })
    : go(PHASE.STANDBY, { standbyMode: "final" });
}

/** Skipping always lands on the next entry's intro, or the leaderboard when none is left. */
function skipForward(ctx) {
  return ctx.hasNextEntry
    ? go(PHASE.INTRO, { entryDelta: 1 })
    : go(PHASE.LEADERBOARD, { effects: ["retractReveal"] });
}

export function resolve(phase, action, ctx = {}) {
  const context = {
    phase,
    paused: false,
    force: false,
    standbyMode: null,
    allSlotsFilled: false,
    filledCount: 0,
    judgeCount: 0,
    hasPreviousEntry: false,
    hasNextEntry: false,
    ...ctx,
  };

  const global = GLOBAL_TRANSITIONS[action];
  if (global) return global(context);

  // RESULT_HOLD is a legacy phase that may still be saved in live show data; it now
  // behaves exactly like the reveal so an operator can move on with a single press.
  const table = TRANSITIONS[phase === PHASE.RESULT_HOLD ? PHASE.SCORE_REVEAL : phase];
  if (!table) return reject(`Unknown phase "${phase}".`);

  const handler = table[action];
  if (!handler) return reject(`"${action}" is not available during ${phase}.`);

  return handler(context);
}

export function isEntryPhase(phase) {
  return ENTRY_PHASES.includes(phase);
}

export function isRevealedPhase(phase) {
  return phase === PHASE.SCORE_REVEAL || phase === PHASE.RESULT_HOLD;
}
