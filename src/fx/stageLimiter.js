/**
 * Stage safety limiter: the last stage before the speakers, in every speaker profile.
 *
 * Every stage sound is already set to peak at -1 dBFS on its own (audio.js, music.js,
 * heartbeatChain.js), so this limiter does nothing at all (gain exactly 1, bit-for-bit
 * transparent) unless two sounds overlap and their sum would go over the ceiling. Then it
 * lowers the gain smoothly *before* the peak arrives (look-ahead), so the output never
 * exceeds the ceiling and nothing is ever clipped.
 *
 * Design (standard look-ahead brick-wall):
 *   target[n] = ceiling / peak[n] where a sample is over, else 1   (all channels linked)
 *   hold[n]   = min(target[n-L .. n])                              (min-hold, L+1 samples)
 *   rel[n]    = hold[n] if it falls, else a 150 ms recovery towards it
 *   gain[n]   = mean(rel[n-L+1 .. n])                              (smooth L-sample ramp)
 *   out[n]    = in[n-L] * gain[n]
 * Every rel[] value averaged for out[n] is at most target[n-L], so out never exceeds the
 * ceiling (proof in the tests by brute force). L = 5 ms of latency.
 *
 * The browser's DynamicsCompressorNode is not used: it adds automatic make-up gain and
 * blunts sharp transients even below its threshold (measured 24 Nov 2026).
 *
 * This file is loaded twice: imported as a module (tests, constants) and added to the
 * audio context as an AudioWorklet module, so it must stay self-contained (no imports).
 */

export const LIMITER = {
  ceilingDb: -1,
  lookaheadMs: 5,
  releaseMs: 150,
};

export const dbToGain = (db) => 10 ** (db / 20);
export const CEILING = dbToGain(LIMITER.ceilingDb);

export class LookaheadLimiter {
  constructor(sampleRate, channels = 2, settings = LIMITER) {
    this.channels = channels;
    this.ceiling = dbToGain(settings.ceilingDb);
    this.lookahead = Math.max(1, Math.round((settings.lookaheadMs / 1000) * sampleRate));
    this.release = 1 - Math.exp(-1 / ((settings.releaseMs / 1000) * sampleRate));
    const L = this.lookahead;
    // Delay lines (L + 1 so the sample L ago is still there when it is read).
    this.delay = Array.from({ length: channels }, () => new Float32Array(L + 1));
    this.writeAt = 0;
    // Min-hold over L + 1 targets: a monotonic deque of [index, value].
    this.holdIndex = new Float64Array(L + 2);
    this.holdValue = new Float64Array(L + 2);
    this.holdHead = 0;
    this.holdTail = 0;
    this.sample = 0;
    // Box average over L release values.
    this.box = new Float64Array(L).fill(1);
    this.boxAt = 0;
    this.boxSum = L;
    this.rel = 1;
    this.lowestGain = 1; // for measurement: the deepest gain reduction so far
  }

  /** inputs / outputs: arrays of channel Float32Arrays (a missing input is silence). */
  process(inputs, outputs, frames = outputs[0] ? outputs[0].length : 0) {
    const L = this.lookahead;
    const size = L + 2;
    const delaySize = L + 1;
    for (let i = 0; i < frames; i++) {
      // 1. Linked peak of this input frame -> the gain it needs.
      let peak = 0;
      for (let c = 0; c < this.channels; c++) {
        const channel = inputs[c] || inputs[0];
        const v = channel ? channel[i] : 0;
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
      }
      const target = peak > this.ceiling ? this.ceiling / peak : 1;

      // 2. Min-hold over the last L + 1 targets.
      const n = this.sample++;
      while (this.holdTail !== this.holdHead && this.holdValue[(this.holdTail - 1 + size) % size] >= target) {
        this.holdTail = (this.holdTail - 1 + size) % size;
      }
      this.holdIndex[this.holdTail] = n;
      this.holdValue[this.holdTail] = target;
      this.holdTail = (this.holdTail + 1) % size;
      while (this.holdIndex[this.holdHead] < n - L) this.holdHead = (this.holdHead + 1) % size;
      const hold = this.holdValue[this.holdHead];

      // 3. Instant fall, 150 ms recovery; snap to exactly 1 so the idle path is bit-exact.
      if (hold < this.rel) this.rel = hold;
      else {
        this.rel += (hold - this.rel) * this.release;
        if (1 - this.rel < 1e-7 && hold === 1) this.rel = 1;
      }

      // 4. Smooth over L samples.
      this.boxSum += this.rel - this.box[this.boxAt];
      this.box[this.boxAt] = this.rel;
      this.boxAt = (this.boxAt + 1) % L;
      const gain = this.boxSum >= L - 1e-9 ? 1 : this.boxSum / L;
      if (gain < this.lowestGain) this.lowestGain = gain;

      // 5. Delay the audio by L and apply the gain.
      const readAt = (this.writeAt + 1) % delaySize;
      for (let c = 0; c < this.channels; c++) {
        const channel = inputs[c] || inputs[0];
        const line = this.delay[c];
        line[this.writeAt] = channel ? channel[i] : 0;
        const out = outputs[c];
        if (out) out[i] = gain === 1 ? line[readAt] : line[readAt] * gain;
      }
      this.writeAt = (this.writeAt + 1) % delaySize;
    }
  }
}

/* AudioWorklet registration (only inside an audio worklet scope). */
if (typeof registerProcessor === "function" && typeof AudioWorkletProcessor === "function") {
  class StageLimiterProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.limiter = null;
      this.reported = 1;
      this.port.onmessage = (event) => {
        if (event.data === "report") this.port.postMessage({ lowestGain: this.limiter ? this.limiter.lowestGain : 1 });
      };
    }

    process(inputs, outputs) {
      const output = outputs[0];
      if (!output || !output.length) return true;
      if (!this.limiter || this.limiter.channels !== output.length) {
        // eslint-disable-next-line no-undef
        this.limiter = new LookaheadLimiter(sampleRate, output.length);
      }
      this.limiter.process(inputs[0] || [], output, output[0].length);
      return true;
    }
  }
  registerProcessor("stage-limiter", StageLimiterProcessor);
}
