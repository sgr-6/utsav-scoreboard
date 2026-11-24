/**
 * The countdown heartbeat's sound path, shared by every drawn countdown scene.
 * Lifted from the retired countdown-film player (24 Nov 2026): the films are gone, but
 * the heartbeat they carried is kept as /assets/audio/heartbeat_beat.wav and still runs
 * through the same tuned filter, drive, limiter and ceiling.
 */

/* Film soundtrack: heartbeat only (owner: "remove the bell or whistle sound, just keep the
   heartbeat"). Measured on both supplied films (23 Nov 2026) with these exact Web Audio
   nodes over everything the stage plays (3 s to the 12 s tail):
   - The heartbeat lives below ~300 Hz; the bell strikes sit at 400 Hz-3.2 kHz and the
     whistle above 3 kHz. Four stacked Butterworth low-passes at 300 Hz (48 dB/octave) leave
     the bell at ~-73 dB, more than 60 dB under the heartbeat, and nothing above 3 kHz.
     300 Hz (not lower) keeps the heartbeat's knock audible on smaller speakers.
   - The heartbeat is mastered to full scale and dense, so little loudness is left to
     recover: +2 dB drive into the limiter, then a -1 dBFS ceiling, is the clean maximum
     (more drive gains a fraction of a dB while distortion rises).
   Web Audio takes low-pass Q in dB; -3.0103 dB is the flat Butterworth response. */
import { createCompactHeartbeatChain } from "../fx/speakerProfile.js";

export const FILM_AUDIO = {
  lowpassHz: 300,
  lowpassStages: 4,
  lowpassQ: -3.0103,
  driveDb: 2,
  limiter: { threshold: -1, knee: 0, ratio: 20, attack: 0.002, release: 0.12 },
  ceilingTrimDb: -1.23,
};
const dbToGain = (db) => 10 ** (db / 20);

/* Heartbeat in step with the countdown (owner: "make the heartbeat sync with countdown, no
   need to increase pace"). Measured on both supplied films (23 Nov 2026): the digit changes
   exactly on each whole film second, but the film's own heartbeat speeds up (beat gaps shrink
   from ~1.0 s to under 0.6 s) and drifts off the digits. So the film's soundtrack is muted and
   one steady lub-dub plays as each digit appears. The beat is the film's own first heartbeat
   (lub at 0.30 s, dub at 0.60 s, quiet before the next at 1.29 s), cut from 0.28-1.22 s, so the
   sound is unchanged; its lub starts 0.02 s into that cut. */
// catchUpSec: a digit already on screen for less than this still gets its beat at once (the
// film picture starts a moment after the countdown clock while its first frame decodes).
export const HEARTBEAT = { templateFrom: 0.28, templateTo: 1.22, onsetSec: 0.02, fadeInSec: 0.005, fadeOutSec: 0.06, catchUpSec: 0.45 };

/** The tuned heartbeat path: 300 Hz low-pass stack -> operator level x drive -> limiter ->
    -1 dBFS ceiling -> speakers. Shared by the film and the drawn countdown scenes.
    This is the "standard" (hall PA) profile; speakerProfile.js has the compact one. */
export function createHeartbeatChain(ctx, destination = ctx.destination) {
  let input = null;
  let node = null;
  for (let i = 0; i < FILM_AUDIO.lowpassStages; i++) {
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = FILM_AUDIO.lowpassHz;
    lowpass.Q.value = FILM_AUDIO.lowpassQ;
    if (node) node.connect(lowpass);
    else input = lowpass;
    node = lowpass;
  }
  // Operator level x drive feeds the limiter, so a lower level is only ever quieter.
  const level = ctx.createGain();
  level.gain.value = dbToGain(FILM_AUDIO.driveDb);
  const limiter = ctx.createDynamicsCompressor();
  for (const [key, value] of Object.entries(FILM_AUDIO.limiter)) limiter[key].value = value;
  const ceiling = ctx.createGain();
  ceiling.gain.value = dbToGain(FILM_AUDIO.ceilingTrimDb);
  node.connect(level);
  level.connect(limiter);
  limiter.connect(ceiling);
  ceiling.connect(destination);
  return { input, level, driveDb: FILM_AUDIO.driveDb, profile: "standard" };
}

/** The heartbeat path for a speaker profile: the original one, or the compact one. */
export function createProfileHeartbeatChain(ctx, profile, destination = ctx.destination) {
  return profile === "compact" ? createCompactHeartbeatChain(ctx, destination) : createHeartbeatChain(ctx, destination);
}
