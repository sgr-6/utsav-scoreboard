import { ACTION, autoShowSteps, PHASE, normalizePhase } from "./stateMachine.js";

/** sequenceSeconds picks the Auto Show profile (20/25/30 s); it cannot change mid-run. */
export function updateShowClock(show, before, result, action, now, countdownDurationMs, sequenceSeconds) {
  const AUTO_SHOW_STEPS = autoShowSteps(sequenceSeconds);
  if (result.startAuto) {
    show.autoShow = { step: 0, startedAt: now, stepStartedAt: now, deadlineAt: now + AUTO_SHOW_STEPS[0].durationMs, pausedAt: null };
  } else if (result.startAutoFrom !== undefined) {
    const step = Math.min(Math.max(Number(result.startAutoFrom) || 0, 0), AUTO_SHOW_STEPS.length - 1);
    show.autoShow = { step, startedAt: now, stepStartedAt: now, deadlineAt: now + AUTO_SHOW_STEPS[step].durationMs, pausedAt: null };
  } else if (result.stopAuto) {
    show.autoShow = null;
  } else if (before.autoShow) {
    const auto = { ...before.autoShow };
    if (result.autoStep !== undefined) {
      auto.step = result.autoStep;
      auto.stepStartedAt = now;
      auto.deadlineAt = now + AUTO_SHOW_STEPS[auto.step].durationMs;
      auto.pausedAt = null;
    } else if (show.paused && !before.paused) {
      auto.pausedAt = now;
    } else if (!show.paused && before.paused) {
      const shift = now - auto.pausedAt;
      auto.stepStartedAt += shift;
      auto.deadlineAt += shift;
      auto.pausedAt = null;
    }
    show.autoShow = auto;
  }

  if (show.phase !== PHASE.SCORE_COUNTDOWN) {
    show.countdownStartedAt = null;
    show.countdownPausedAt = null;
    show.countdownDurationMs = null;
    return;
  }
  if (normalizePhase(before.phase) !== PHASE.SCORE_COUNTDOWN || action === ACTION.REPLAY_COUNTDOWN) {
    show.countdownStartedAt = now;
    show.countdownPausedAt = show.paused ? now : null;
    show.countdownDurationMs = show.autoShow ? AUTO_SHOW_STEPS[2].durationMs : countdownDurationMs;
    if (action === ACTION.REPLAY_COUNTDOWN) {
      show.paused = false;
      show.countdownToken = (show.countdownToken || 0) + 1;
    }
  } else if (show.paused && !before.paused) {
    show.countdownPausedAt = now;
  } else if (!show.paused && before.paused && show.countdownPausedAt != null) {
    show.countdownStartedAt += now - show.countdownPausedAt;
    show.countdownPausedAt = null;
  }
}

export function showAdvanceDelay(show, countdownDurationMs, now = Date.now()) {
  if (show.paused) return null;
  if (show.autoShow) return Math.max(0, show.autoShow.deadlineAt - now);
  if (show.phase === PHASE.SCORE_COUNTDOWN) {
    return Math.max(0, (show.countdownDurationMs || countdownDurationMs) - (now - (show.countdownStartedAt ?? now)));
  }
  return null;
}

export function recoverShowClock(show, now = Date.now()) {
  show.phase = normalizePhase(show.phase);
  if (!show.autoShow || show.paused) return;
  // A server restart must never publish a previously unseen result unattended.
  const pausedAt = Math.min(now, show.autoShow.deadlineAt);
  show.autoShow = { ...show.autoShow, pausedAt };
  show.paused = true;
  if (show.phase === PHASE.SCORE_COUNTDOWN) show.countdownPausedAt = pausedAt;
}
