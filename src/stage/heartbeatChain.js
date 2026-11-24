/**
 * The countdown heartbeat's sound path, shared by every drawn countdown scene.
 * Lifted from the retired countdown-film player (24 Nov 2026): the films are gone, but
 * the heartbeat they carried is kept as /assets/audio/heartbeat_beat.wav and still gets the
 * same 300 Hz bell cut. Since 24 Nov 2026 that cut is applied once, offline, and the beat is
 * set to peak at -1 dBFS (the stage ceiling): the live path is only the operator's volume, so
 * at 100 % it is full scale with no drive, limiter or compression shaping it.
 */

/* Film soundtrack: heartbeat only (owner: "remove the bell or whistle sound, just keep the
   heartbeat"). Measured on both supplied films (23 Nov 2026) with these exact Web Audio
   nodes over everything the stage plays (3 s to the 12 s tail):
   - The heartbeat lives below ~300 Hz; the bell strikes sit at 400 Hz-3.2 kHz and the
     whistle above 3 kHz. Four stacked Butterworth low-passes at 300 Hz (48 dB/octave) leave
     the bell at ~-73 dB, more than 60 dB under the heartbeat, and nothing above 3 kHz.
     300 Hz (not lower) keeps the heartbeat's knock audible on smaller speakers.
   - It used to be driven +2 dB into a compressor-limiter; that only squashed the beat, so
     it is now normalized instead (a plain gain, no distortion).
   Web Audio takes low-pass Q in dB; -3.0103 dB is the flat Butterworth response. */
import { createCompactHeartbeatChain } from "../fx/speakerProfile.js";
import { buildStandardHeartbeat } from "../fx/compactHeartbeat.js";

export const FILM_AUDIO = {
  lowpassHz: 300,
  lowpassStages: 4,
  driveDb: 0,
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

/** The original (hall PA) heartbeat path: sources play `bufferFor(beat)` (bell cut,
    peak -1 dBFS) through the operator's level to the destination. speakerProfile.js has the
    compact one. */
export function createHeartbeatChain(ctx, destination = ctx.destination) {
  const input = ctx.createGain();
  const level = ctx.createGain();
  level.gain.value = dbToGain(FILM_AUDIO.driveDb);
  input.connect(level);
  level.connect(destination);
  return {
    input,
    level,
    driveDb: FILM_AUDIO.driveDb,
    profile: "standard",
    bufferFor: (buffer) => standardBeatBuffer(ctx, buffer),
  };
}

/* One prepared beat per original buffer, shared by every countdown and sound check. */
const prepared = new WeakMap();
export function standardBeatBuffer(ctx, buffer) {
  if (!buffer || typeof buffer.getChannelData !== "function") return buffer;
  const cached = prepared.get(buffer);
  if (cached) return cached;
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  const cut = buildStandardHeartbeat(channels, buffer.sampleRate);
  const out = ctx
    ? ctx.createBuffer(cut.length, cut[0].length, buffer.sampleRate)
    : new AudioBuffer({ numberOfChannels: cut.length, length: cut[0].length, sampleRate: buffer.sampleRate });
  cut.forEach((data, c) => out.getChannelData(c).set(data));
  prepared.set(buffer, out);
  return out;
}

/** The heartbeat path for a speaker profile: the original one, or the compact one. */
export function createProfileHeartbeatChain(ctx, profile, destination = ctx.destination) {
  return profile === "compact" ? createCompactHeartbeatChain(ctx, destination) : createHeartbeatChain(ctx, destination);
}
