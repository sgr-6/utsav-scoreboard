/**
 * The countdown heartbeat rebuilt for laptop and phone speakers (no subwoofer).
 *
 * Why (measured 24 Nov 2026): 88 % of the supplied heartbeat is below 120 Hz, which these
 * speakers cannot play. The first compact profile saturated it in real time to make
 * harmonics; it was loud but no longer read as a heartbeat: the gap after the first beat
 * rose from -9 dB to -0.9 dB and the whole beat became one continuous buzz.
 *
 * A heartbeat is recognised by its rhythm and shape: a muffled thump ("lub"), a fast decay,
 * a near-silent gap, a softer thump ("dub"), then silence. So this module rebuilds the beat
 * once, offline, from the original's own hit times and loudness:
 *
 *  1. Find the hits: the onset and relative level of each thump in the original.
 *  2. Re-voice each hit where small speakers work: a padded-drum thump whose pitch falls
 *     from ~165 to ~100 Hz, with soft 2nd/3rd overtones (carry on phones), and a very short
 *     low-passed "skin" texture. Each hit decays to silence within ~250 ms.
 *  3. Blend in the original's own upper bass (above 110 Hz) so it is still the same heart.
 *  4. Cut what the speakers cannot play (below 70 Hz) and normalise to a fixed peak.
 *     No compression, so the gaps stay silent and the lub stays louder than the dub.
 *
 * Pure functions on Float32Arrays, so it is tested and measured without a browser.
 */

export const COMPACT_BEAT = {
  analysisLowpassHz: 300,   // the same bell cut as the original path
  envelope: { attackMs: 2, releaseMs: 40 },
  hits: { threshold: 0.3, minGapMs: 150, onsetLevel: 0.15, maxRiseMs: 60 },
  thump: {
    startHz: 210,           // pitch falls like a padded drum, in the band laptops play
    endHz: 140,
    pitchDropMs: 40,
    attackMs: 4,
    decayMs: 55,            // time constant of the exponential decay; longer fills the gap
    lengthMs: 260,
    overtones: [1, 0.7, 0.4, 0.2], // fundamental + 2nd-4th harmonics carry it on phones
  },
  skin: { lowpassHz: 1200, decayMs: 16, mix: 0.4 },
  originalLayer: { highpassHz: 150, mix: 0.45 },
  outputHighpassHz: 130,    // below this a laptop only wastes peak level
  saturation: 2.5,          // static tanh drive on the finished hits
  peak: 0.891,              // -1 dBFS
};
/* Chosen by measurement (24 Nov 2026), heard through a 24 dB/oct high-pass at 180 Hz
   (laptop) and 400 Hz (phone), heartbeat level 0.8, against the original heartbeat path.
   "shape" is the correlation of the 10 ms loudness envelopes with the original's:
                              laptop               phone
     first compact profile    +14.7 dB, gap -1 dB  (rhythm lost: one continuous buzz)
     rebuilt, no saturation   +4.0 dB, shape 0.90  +15.0 dB, shape 0.84
     rebuilt, saturation 2.5  +8.5 dB, shape 0.90  +19.3 dB, shape 0.84, gap -23 dB
     rebuilt, saturation 3    +9.3 dB, gap -22 dB  (harder clipping for < 1 dB more)
   The lub stays ~2 dB above the dub, as in the original. */

const TAU = Math.PI * 2;

/* RBJ cookbook biquad, applied in place on a copy. */
function biquad(input, sampleRate, type, frequency, q = Math.SQRT1_2) {
  const w0 = (TAU * frequency) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2;
  if (type === "lowpass") {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0;
  } else {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0;
  }
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  const out = new Float32Array(input.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

/** 24 dB/octave: two 12 dB Butterworth sections. */
export function filter24(input, sampleRate, type, frequency) {
  return biquad(biquad(input, sampleRate, type, frequency), sampleRate, type, frequency);
}

/** Peak-following amplitude envelope. */
export function envelope(signal, sampleRate, { attackMs, releaseMs } = COMPACT_BEAT.envelope) {
  const attack = Math.exp(-1 / ((attackMs / 1000) * sampleRate));
  const release = Math.exp(-1 / ((releaseMs / 1000) * sampleRate));
  const out = new Float32Array(signal.length);
  let level = 0;
  for (let i = 0; i < signal.length; i++) {
    const x = Math.abs(signal[i]);
    const k = x > level ? attack : release;
    level = k * level + (1 - k) * x;
    out[i] = level;
  }
  return out;
}

/** Hits in the original: [{ onset (samples), level (0-1 relative to the loudest) }]. */
export function findHits(signal, sampleRate, options = COMPACT_BEAT.hits) {
  const env = envelope(signal, sampleRate);
  let max = 0;
  for (const v of env) max = Math.max(max, v);
  if (max <= 0) return [];
  const minGap = Math.round((options.minGapMs / 1000) * sampleRate);
  const peaks = [];
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] < options.threshold * max || env[i] < env[i - 1] || env[i] < env[i + 1]) continue;
    const last = peaks[peaks.length - 1];
    if (last && i - last.index < minGap) {
      if (env[i] > last.value) peaks[peaks.length - 1] = { index: i, value: env[i] };
      continue;
    }
    peaks.push({ index: i, value: env[i] });
  }
  const maxRise = Math.round((options.maxRiseMs / 1000) * sampleRate);
  return peaks.map(({ index, value }) => {
    let onset = index;
    while (onset > 0 && index - onset < maxRise && env[onset] > options.onsetLevel * value) onset--;
    return { onset, level: value / max };
  });
}

/** Deterministic noise, so the rebuilt beat is identical on every device. */
function noise(length, seed = 7) {
  const out = new Float32Array(length);
  let s = seed >>> 0;
  for (let i = 0; i < length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = s / 2147483648 - 1;
  }
  return out;
}

function addThump(out, sampleRate, onset, level, t = COMPACT_BEAT.thump, skin = COMPACT_BEAT.skin) {
  const length = Math.min(out.length - onset, Math.round((t.lengthMs / 1000) * sampleRate));
  if (length <= 0) return;
  const attack = (t.attackMs / 1000) * sampleRate;
  const decay = (t.decayMs / 1000) * sampleRate;
  const drop = (t.pitchDropMs / 1000) * sampleRate;
  const norm = t.overtones.reduce((sum, a) => sum + a, 0);
  const tex = filter24(noise(length, onset + 1), sampleRate, "lowpass", skin.lowpassHz);
  const texDecay = (skin.decayMs / 1000) * sampleRate;
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const freq = t.endHz + (t.startHz - t.endHz) * Math.exp(-i / drop);
    phase += (TAU * freq) / sampleRate;
    const amp = (i < attack ? i / attack : 1) * Math.exp(-Math.max(0, i - attack) / decay);
    let tone = 0;
    t.overtones.forEach((a, h) => { tone += a * Math.sin(phase * (h + 1)); });
    // Fade the last 20 % so a hit never ends on a click.
    const tail = i > length * 0.8 ? (length - i) / (length * 0.2) : 1;
    const texture = skin.mix * tex[i] * Math.exp(-i / texDecay) * (i < attack ? i / attack : 1);
    out[onset + i] += level * tail * (amp * (tone / norm) + texture);
  }
}

function peakOf(signal) {
  let peak = 0;
  for (const v of signal) peak = Math.max(peak, Math.abs(v));
  return peak;
}

/**
 * The original (hall PA) heartbeat: the same 300 Hz bell cut as before (48 dB/octave, four
 * Butterworth sections), then set to peak at the stage ceiling. Done once, offline, so the
 * live path is only a volume control: no drive, no limiter, no compression.
 * Returns one Float32Array per input channel.
 */
export function buildStandardHeartbeat(channels, sampleRate, peak = COMPACT_BEAT.peak) {
  const cut = channels.map((data) => filter24(filter24(data, sampleRate, "lowpass", COMPACT_BEAT.analysisLowpassHz), sampleRate, "lowpass", COMPACT_BEAT.analysisLowpassHz));
  let max = 0;
  for (const data of cut) max = Math.max(max, peakOf(data));
  const scale = max > 0 ? peak / max : 1;
  for (const data of cut) for (let i = 0; i < data.length; i++) data[i] *= scale;
  return cut;
}

/**
 * channels: the original beat's channel data. Returns a mono Float32Array of the same
 * length, with every hit at its original time.
 */
export function buildCompactHeartbeat(channels, sampleRate, settings = COMPACT_BEAT) {
  const length = channels[0].length;
  const mono = new Float32Array(length);
  for (const data of channels) for (let i = 0; i < length; i++) mono[i] += data[i] / channels.length;
  const clean = filter24(mono, sampleRate, "lowpass", settings.analysisLowpassHz);

  const voiced = new Float32Array(length);
  for (const { onset, level } of findHits(clean, sampleRate, settings.hits)) {
    addThump(voiced, sampleRate, onset, level, settings.thump, settings.skin);
  }

  // The original's own upper bass, scaled under the re-voiced hits.
  const layer = filter24(clean, sampleRate, "highpass", settings.originalLayer.highpassHz);
  const voicedPeak = peakOf(voiced) || 1;
  const layerPeak = peakOf(layer) || 1;
  const mixed = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    mixed[i] = voiced[i] + layer[i] * (settings.originalLayer.mix * voicedPeak / layerPeak);
  }

  const out = filter24(mixed, sampleRate, "highpass", settings.outputHighpassHz);
  // Static soft saturation: makes each thump denser (louder) without a release time, so
  // it cannot fill the silent gaps the way a compressor does.
  const drive = settings.saturation || 1;
  const pre = 1 / (peakOf(out) || 1);
  const norm = drive > 1 ? Math.tanh(drive) : 1;
  for (let i = 0; i < length; i++) out[i] = drive > 1 ? Math.tanh(drive * out[i] * pre) / norm : out[i] * pre;
  const scale = settings.peak / (peakOf(out) || 1);
  for (let i = 0; i < length; i++) out[i] *= scale;
  return out;
}
