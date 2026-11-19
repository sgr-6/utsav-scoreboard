/** Judges' submitted scores are added without weighting or dropped extremes. */

export const DEFAULT_SCALE = { min: 0, max: 100, decimals: 0 };

export function normalizeScale(scale = {}) {
  return {
    min: Number.isFinite(scale.min) ? Number(scale.min) : DEFAULT_SCALE.min,
    max: Number.isFinite(scale.max) ? Number(scale.max) : DEFAULT_SCALE.max,
    decimals: Number.isFinite(scale.decimals) ? Math.min(Math.max(scale.decimals, 0), 2) : 0,
  };
}

export function parseScore(raw, scale = DEFAULT_SCALE) {
  const { min, max, decimals } = normalizeScale(scale);

  if (raw === null || raw === undefined || raw === "") {
    return { ok: false, reason: "Enter a score before submitting." };
  }

  const value = Number(raw);
  if (!Number.isFinite(value)) {
    return { ok: false, reason: "Score must be a number." };
  }
  if (value < min || value > max) {
    return { ok: false, reason: `Score must be between ${min} and ${max}.` };
  }

  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  if (rounded !== value) {
    return {
      ok: false,
      reason: decimals === 0 ? "Whole numbers only for this event." : `Maximum ${decimals} decimal place(s).`,
    };
  }

  return { ok: true, value: rounded };
}

export function computeTotal(values) {
  const submitted = values.filter((v) => Number.isFinite(v));
  return {
    count: submitted.length,
    total: submitted.length ? submitted.reduce((sum, value) => sum + value, 0) : null,
  };
}

/** "Display as it is": at most one decimal, trailing .0 trimmed. */
export function formatScore(value) {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function slotStatuses(judges = [], scores = {}) {
  return judges.map((judge) => {
    const record = scores[judge.id];
    const submitted = Boolean(record && record.status === "submitted");
    return {
      judgeId: judge.id,
      label: judge.label,
      status: submitted ? "submitted" : "pending",
      value: submitted ? record.value : null,
      submittedAt: submitted ? record.submittedAt : null,
    };
  });
}

export function summarizeEntry({ judges = [], scores = {}, scale = DEFAULT_SCALE } = {}) {
  const slots = slotStatuses(judges, scores);
  const values = slots.filter((s) => s.status === "submitted").map((s) => s.value);
  const { total } = computeTotal(values);

  return {
    slots,
    filledCount: values.length,
    judgeCount: judges.length,
    allSlotsFilled: judges.length > 0 && values.length === judges.length,
    total,
    totalLabel: formatScore(total),
    range: normalizeScale(scale),
  };
}

/** Ranks derived from revealed scores only, so the leaderboard can never leak an unrevealed total. */
export function buildLeaderboard(revealedScores = {}, entries = [], eventTypes = []) {
  const typeLabel = new Map(eventTypes.map((t) => [t.id, t.label]));

  return entries
    .map((entry) => {
      const revealed = revealedScores[entry.id];
      return {
        entryId: entry.id,
        teamName: entry.teamName,
        college: entry.college,
        eventTypeId: entry.eventTypeId,
        eventTypeLabel: typeLabel.get(entry.eventTypeId) || entry.eventTypeId,
        total: revealed ? revealed.total : null,
        label: revealed ? formatScore(revealed.total) : "—",
        revealedAt: revealed ? revealed.revealedAt : null,
      };
    })
    .filter((row) => row.total !== null)
    .sort((a, b) => b.total - a.total || a.teamName.localeCompare(b.teamName));
}
