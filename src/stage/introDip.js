/**
 * Intro -> countdown transition: a dip to black (owner, 24 Nov 2026: "after intro the
 * switching btwn it and countdown theres no fade in and fade out").
 *
 * The countdown runs on the server's clock: its first number and heartbeat begin the instant
 * the phase changes, and the Auto Show's 20/25/30 s sequence must not grow. So in an Auto Show
 * (where the stage knows when the intro ends) the whole dip happens *before* the switch:
 *
 *   switch - 1.55 s  intro fades to black (0.7 s, ease-out); its music fades out with it
 *   switch - 0.85 s  black, held 150 ms; the countdown is prepared behind it (a calm "7")
 *   switch - 0.70 s  the countdown fades in from black (0.7 s, ease-in)
 *   switch           fully visible: the first number ticks and its heartbeat plays on time
 *
 * A manual "Next" gives no warning, so then the intro fades to black right after the press
 * (0.25 s) and the countdown fades in (0.45 s), still on the server's clock.
 */

export const DIP = {
  outMs: 700,
  holdMs: 150,
  inMs: 700,
  manualOutMs: 250,
  manualInMs: 450,
  outEasing: "cubic-bezier(0, 0, 0.2, 1)",   // ease-out: leaves quickly, settles into black
  inEasing: "cubic-bezier(0.4, 0, 1, 1)",    // ease-in: emerges gently, lands on the switch
  minLeadMs: 200,                            // less warning than inMs + this: no early dip
};

/**
 * msUntilSwitch: time left in the intro. Returns offsets from now (ms) for each step, or null
 * when there is too little time left (the manual dip after the switch is used instead).
 * The fade-in is never shortened; a late join shortens the hold, then the fade-out.
 */
export function planDip(msUntilSwitch, d = DIP) {
  const left = Number(msUntilSwitch);
  if (!Number.isFinite(left) || left < d.inMs + d.minLeadMs) return null;
  const total = d.outMs + d.holdMs + d.inMs;
  if (left >= total) {
    return { outAt: left - total, outMs: d.outMs, blackAt: left - d.holdMs - d.inMs, inAt: left - d.inMs, inMs: d.inMs };
  }
  const spare = left - d.inMs;
  const hold = Math.min(d.holdMs, Math.round(spare / 4));
  const out = spare - hold;
  return { outAt: 0, outMs: out, blackAt: out, inAt: out + hold, inMs: d.inMs };
}
