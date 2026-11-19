/**
 * Pure guard for the one-shot reveal bang.
 *
 * A suspense riser + boom must fire exactly once per published reveal. Anything else —
 * a stage reload, a reconnect, a content edit, a viewer joining late — must settle the
 * reveal silently instead of replaying the hit.
 */

export const REVEAL_MAX_AGE_MS = 15000;

/**
 * @param {object} input
 * @param {string} input.key token key of the reveal being rendered (entryId:revealToken:revealedAt)
 * @param {string|null} input.storedKey token key this surface already fired for, or null
 * @param {number} input.revealedAt server timestamp (ms) of the reveal, 0 when unknown
 * @param {number} input.now current time (ms)
 * @returns {boolean} true when the full riser + boom sequence should play
 */
export function shouldPlayReveal({ key, storedKey, revealedAt, now }) {
  if (revealedAt && now - revealedAt > REVEAL_MAX_AGE_MS) return false;
  return storedKey !== key;
}

/** Leaderboard rows re-fire only when the standings data itself changed. */
export function shouldPlayLeaderboard({ key, storedKey }) {
  return storedKey !== key;
}
