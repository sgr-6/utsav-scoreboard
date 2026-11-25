/**
 * Intro -> countdown transition: a direct crossfade, never through black (owner, 25 Nov 2026:
 * "theres black screen when switching btwn intro and countdown ... please dont put any kind
 * of black or white screen. fade in fade out perfectly"). It replaced the 24 Nov dip to black.
 *
 * The countdown is drawn on its own opaque layer above the intro, so fading that layer in
 * from transparent is a true crossfade: at every moment the screen is a mix of the intro and
 * the countdown, and nothing darker shows through.
 *
 * The countdown runs on the server's clock: its first number and heartbeat begin the instant
 * the phase changes, and the Auto Show's 20/25/30 s sequence must not grow. So in an Auto Show
 * (where the stage knows when the intro ends) the crossfade happens *before* the switch:
 *
 *   switch - 1.6 s  the countdown is prepared, still invisible (a calm "7")
 *   switch - 1.0 s  it fades in over the intro (ease-in-out); the intro music fades with it
 *   switch          fully visible: the first number ticks and its heartbeat plays on time
 *
 * A manual "Next" gives no warning, so then the countdown fades in over the intro right
 * after the press (0.6 s), still on the server's clock.
 */

export const CROSSFADE = {
  fadeMs: 1000,                              // Auto Show: countdown over the intro
  prepMs: 600,                               // drawn (fonts loaded) before the fade starts
  manualMs: 600,                             // manual Next: crossfade after the press
  lateMs: 400,                               // countdown ready only at the switch
  cancelMs: 300,                             // paused or cancelled: back to the intro
  minFadeMs: 150,
  easing: "cubic-bezier(0.4, 0, 0.2, 1)",    // ease-in-out: no sudden start or stop
  minLeadMs: 400,                            // less warning than this: crossfade after the switch
};

/**
 * msUntilSwitch: time left in the intro. Returns offsets from now (ms) for preparing the
 * countdown and for its fade-in, or null when there is too little time left (the manual
 * crossfade after the switch is used instead). A late join shortens the preparation first,
 * then the fade; the fade always ends on the switch.
 */
export function planCrossfade(msUntilSwitch, c = CROSSFADE) {
  const left = Number(msUntilSwitch);
  if (!Number.isFinite(left) || left < c.minLeadMs) return null;
  const fadeMs = Math.min(c.fadeMs, Math.max(c.minFadeMs, left - c.prepMs / 3));
  const fadeAt = left - fadeMs;
  const prepareAt = Math.max(0, fadeAt - c.prepMs);
  return { prepareAt, fadeAt, fadeMs };
}
