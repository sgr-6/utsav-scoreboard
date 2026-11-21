/**
 * Web Audio API Sound Synthesizer
 * Plays high-tech countdown beeps and triumphant ceremonial fanfare
 * with zero external MP3 assets (100% offline & fast).
 */

import { COUNTDOWN_VIDEOS } from "../show/countdownConfig.js";

class SoundEffects {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.bgmGain = null;
    this.bgmInterval = null;
    this.bgmIsPlaying = false;
    this.bgmAudio = null;
    this.bgmFadeInterval = null;
    this.audioSourceUrl = "/assets/audio.mpeg";

    // Dedicated Countdown BGM
    this.countdownAudio = null;
    this.countdownFadeInterval = null;
    this.countdownIsPlaying = false;
    this.countdownSourceUrl = COUNTDOWN_VIDEOS[0].src;
    this.countdownToken = 0;
    this.countdownSynthGain = null;
    this.countdownSynthInterval = null;

    // Reveal-hit chain: its own bus with a limiter so the bang stays loud but clean.
    this.hitBus = null;
    this.hitLimiter = null;
    this.hitVerb = null;
    this.hitVerbGain = null;
    this.noise = null;

    // Ceremony cues (bang, applause, heartbeat) each have their own gain bus behind one
    // shared limiter, so the countdown mute never silences a score reveal.
    this.cueLimiter = null;
    this.bangBus = null;
    this.applauseBus = null;
    this.heartbeatBus = null;
    this.bangVolume = 0.8;
    this.bangMuted = false;
    this.applauseVolume = 0.8;
    this.applauseMuted = false;
    this.heartbeatVolume = 0.8;
    this.countdownVideoVolume = 1;
    this.cueBuffers = new Map();
    this.cueLoading = new Map();
    this.applauseToken = 0;
    this.activeApplause = null;
    this.heartbeatToken = 0;
    this.heartbeatSource = null;
    this.heartbeatGain = null;
    this.heartbeatTimer = null;
    this.heartbeatSynthActive = false;
    this.heartbeatSynthStart = 0;
    this.heartbeatSynthOffset = 0;
  }

  /* ---------------------------------------------------- ceremony cue buses */

  busLevel(bus) {
    if (bus === "bang") return this.bangMuted ? 0 : this.bangVolume;
    if (bus === "applause") return this.applauseMuted ? 0 : this.applauseVolume;
    return this.heartbeatVolume;
  }

  ensureCueBuses() {
    if (!this.ctx) return null;
    if (!this.cueLimiter) {
      this.cueLimiter = this.ctx.createDynamicsCompressor();
      this.cueLimiter.threshold.value = -6;
      this.cueLimiter.knee.value = 8;
      this.cueLimiter.ratio.value = 8;
      this.cueLimiter.attack.value = 0.003;
      this.cueLimiter.release.value = 0.25;
      this.cueLimiter.connect(this.ctx.destination);
    }
    const makeBus = (level) => {
      const bus = this.ctx.createGain();
      bus.gain.value = level;
      bus.connect(this.cueLimiter);
      return bus;
    };
    if (!this.bangBus) this.bangBus = makeBus(this.busLevel("bang"));
    if (!this.applauseBus) this.applauseBus = makeBus(this.busLevel("applause"));
    if (!this.heartbeatBus) this.heartbeatBus = makeBus(this.busLevel("heartbeat"));
    return { bang: this.bangBus, applause: this.applauseBus, heartbeat: this.heartbeatBus };
  }

  applyBusLevels() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const [bus, name] of [[this.bangBus, "bang"], [this.applauseBus, "applause"], [this.heartbeatBus, "heartbeat"]]) {
      if (!bus) continue;
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(bus.gain.value, now);
      bus.gain.linearRampToValueAtTime(this.busLevel(name), now + 0.12);
    }
  }

  setAudioConfig(config = {}) {
    const clamp = (value, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : fallback;
    };
    if (config.musicMuted !== undefined) this.muted = Boolean(config.musicMuted);
    if (this.countdownAudio) this.countdownAudio.muted = this.muted;
    if (config.bangVolume !== undefined) this.bangVolume = clamp(config.bangVolume, this.bangVolume);
    if (config.bangMuted !== undefined) this.bangMuted = Boolean(config.bangMuted);
    if (config.applauseVolume !== undefined) this.applauseVolume = clamp(config.applauseVolume, this.applauseVolume);
    if (config.applauseMuted !== undefined) this.applauseMuted = Boolean(config.applauseMuted);
    if (config.heartbeatVolume !== undefined) this.heartbeatVolume = clamp(config.heartbeatVolume, this.heartbeatVolume);
    if (config.countdownVideoVolume !== undefined) this.countdownVideoVolume = clamp(config.countdownVideoVolume, this.countdownVideoVolume);
    this.applyBusLevels();
    this.applyVideoVolume();
  }

  preloadCues() {
    for (const name of ["reveal_bang", "reveal_bang_boom_only", "reveal_bang_final", "applause", "heartbeat_countdown_ramp"]) {
      this.loadCue(name);
    }
  }

  async loadCue(name) {
    if (!this.ctx) return null;
    if (this.cueBuffers.has(name)) return this.cueBuffers.get(name);
    if (this.cueLoading.has(name)) return this.cueLoading.get(name);
    const loading = (async () => {
      for (const ext of ["ogg", "mp3"]) {
        try {
          const response = await fetch(`/assets/audio/${name}.${ext}`, { cache: "force-cache" });
          if (!response.ok) continue;
          const data = await response.arrayBuffer();
          return await this.ctx.decodeAudioData(data);
        } catch {
          // try the next container
        }
      }
      return null;
    })().finally(() => this.cueLoading.delete(name));
    this.cueLoading.set(name, loading);
    const buffer = await loading;
    if (buffer) this.cueBuffers.set(name, this.prepareCue(name, buffer));
    return this.cueBuffers.get(name) || null;
  }

  /**
   * Applause is delivered as a raw recording: drop the lead-in silence and bring its
   * loudness in line with the mastered ceremony cues. RMS-matched, then peak-capped.
   */
  prepareCue(name, buffer) {
    if (name !== "applause" || !buffer || typeof buffer.getChannelData !== "function" || !this.ctx) return buffer;
    const channels = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    const length = buffer.length;
    if (!length || !channels.length) return buffer;

    const silence = 0.004;
    let firstSound = -1;
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < length; i++) {
      let heard = false;
      for (const data of channels) {
        const value = Math.abs(data[i]);
        if (value > peak) peak = value;
        sum += value * value;
        if (value > silence) heard = true;
      }
      if (heard && firstSound < 0) firstSound = i;
    }
    if (firstSound < 0) return buffer;

    const sampleRate = buffer.sampleRate || this.ctx.sampleRate;
    const trimStart = Math.max(0, firstSound - Math.round(sampleRate * 0.02));
    const rms = Math.sqrt(sum / (length * channels.length));
    let gain = rms > 0.0001 ? 0.14 / rms : 1;
    gain = Math.min(Math.max(gain, 0.35), 3.5);
    if (peak * gain > 0.95) gain = 0.95 / peak;
    if (trimStart === 0 && Math.abs(gain - 1) < 0.02) return buffer;

    const out = this.ctx.createBuffer(channels.length, length - trimStart, sampleRate);
    for (let c = 0; c < channels.length; c++) {
      const source = channels[c];
      const target = out.getChannelData(c);
      for (let i = 0; i < target.length; i++) target[i] = source[i + trimStart] * gain;
    }
    return out;
  }

  playCueTo(busName, name, { volume = 1, offset = 0, duration = 0, isCurrent = () => true } = {}) {
    if (!this.ctx) return Promise.resolve(null);
    const buses = this.ensureCueBuses();
    const bus = buses && buses[busName];
    if (!bus) return Promise.resolve(null);
    return this.loadCue(name).then((buffer) => {
      if (!buffer || !isCurrent()) return null;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = 1;
      source.detune.value = 0;
      const gain = this.ctx.createGain();
      const now = this.ctx.currentTime;
      const start = Math.min(Math.max(offset, 0), Math.max(0, buffer.duration - 0.05));
      const level = Math.min(Math.max(volume, 0), 1);
      gain.gain.setValueAtTime(level, now);
      source.connect(gain);
      gain.connect(bus);
      if (duration > 0) source.start(now, start, duration);
      else source.start(now, start);
      source.onended = () => { try { gain.disconnect(); } catch {} };
      return { source, gain };
    });
  }

  /* --------------------------------------------------------------- bang */

  /**
   * Reveal impact. "start" carries the sequence riser and the first boom (1.85 s in),
   * "judge" is the bare boom for later numbers, "total" skips the final file's long
   * riser so the bigger boom lands exactly when the total appears.
   */
  playBang(kind = "judge", { gain = 1, isCurrent = () => true } = {}) {
    if (this.bangMuted || this.bangVolume <= 0 || !isCurrent()) return Promise.resolve();
    this.init();
    if (!this.ctx) return Promise.resolve();
    // The bus carries the operator's live volume; this is only relative intensity.
    const level = Math.min(Math.max(gain, 0), 1);

    if (kind === "start") {
      return this.playCueTo("bang", "reveal_bang", { volume: level * 0.9, isCurrent }).then((node) => {
        if (!isCurrent()) return false;
        if (!node) this.playRevealRiser(1.85);
        return !node;
      });
    }
    if (kind === "total") {
      return this.playCueTo("bang", "reveal_bang_final", { volume: level, offset: 2.45, isCurrent }).then((node) => {
        if (!node && isCurrent()) this.playRevealHit(1.4 * gain);
      });
    }
    return this.playCueTo("bang", "reveal_bang_boom_only", { volume: level * 0.92, isCurrent }).then((node) => {
      if (!node && isCurrent()) this.playRevealHit(1 * gain);
    });
  }

  /* ----------------------------------------------------------- applause */

  playApplause({ onStarted = () => {} } = {}) {
    if (this.applauseMuted || this.applauseVolume <= 0) return;
    this.init();
    if (!this.ctx) return;
    this.stopApplause(0.05);
    const token = this.applauseToken;

    this.loadCue("applause").then((buffer) => {
      if (token !== this.applauseToken || !this.ctx || this.applauseMuted || this.applauseVolume <= 0) return;
      if (!buffer) {
        this.playSynthApplause(token);
        onStarted();
        return;
      }

      const bus = this.ensureCueBuses().applause;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = 1;
      source.detune.value = 0;
      const gain = this.ctx.createGain();
      const now = this.ctx.currentTime;
      gain.gain.setValueAtTime(1, now);
      source.connect(gain);
      gain.connect(bus);
      source.start(now);
      const node = { source, gain };
      this.activeApplause = node;
      source.onended = () => {
        if (this.activeApplause === node) this.activeApplause = null;
        try { gain.disconnect(); } catch {}
      };
      onStarted();
    });
  }

  playSynthApplause(token) {
    if (!this.ctx || token !== this.applauseToken) return;
    const bus = this.ensureCueBuses().applause;
    const now = this.ctx.currentTime;
    const hold = 6;

    const bed = this.noiseSource(hold + 0.2);
    const bedFilter = this.ctx.createBiquadFilter();
    bedFilter.type = "bandpass";
    bedFilter.frequency.value = 1700;
    bedFilter.Q.value = 0.7;
    const bedGain = this.ctx.createGain();
    bedGain.gain.setValueAtTime(0.0001, now);
    bedGain.gain.linearRampToValueAtTime(0.2, now + 1.3);
    bedGain.gain.setValueAtTime(0.2, now + 4.4);
    bedGain.gain.linearRampToValueAtTime(0.0001, now + hold);
    bed.connect(bedFilter);
    bedFilter.connect(bedGain);
    bedGain.connect(bus);
    bed.start(now);
    bed.stop(now + hold + 0.05);

    for (let i = 0; i < 70; i++) {
      const at = now + Math.random() * 5.2;
      const clap = this.noiseSource(0.09);
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 900 + Math.random() * 2900;
      filter.Q.value = 1.4;
      const gain = this.ctx.createGain();
      const level = 0.03 + Math.random() * 0.08;
      gain.gain.setValueAtTime(level, at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
      const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
      if (pan) pan.pan.value = Math.random() * 2 - 1;
      clap.connect(filter);
      filter.connect(gain);
      if (pan) {
        gain.connect(pan);
        pan.connect(bus);
      } else {
        gain.connect(bus);
      }
      clap.start(at);
      clap.stop(at + 0.09);
    }
  }

  stopApplause(fadeSec = 0.3) {
    this.applauseToken = (this.applauseToken || 0) + 1;
    if (!this.activeApplause || !this.ctx) return;
    const { source, gain } = this.activeApplause;
    this.activeApplause = null;
    const now = this.ctx.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      source.stop(now + fadeSec + 0.05);
    } catch {}
  }

  /* ---------------------------------------------------------- heartbeat */

  startCountdownHeartbeat({ elapsedSec = 0, durationSec = 10 } = {}) {
    this.init();
    if (!this.ctx) return Promise.resolve(false);
    this.heartbeatToken = (this.heartbeatToken || 0) + 1;
    const token = this.heartbeatToken;
    this.stopHeartbeatNodes(0.05);

    const requestedAt = Date.now();
    const elapsed = Math.max(0, Number(elapsedSec) || 0);
    return this.loadCue("heartbeat_countdown_ramp").then(async (buffer) => {
      if (token !== this.heartbeatToken || !this.ctx) return false;
      if (this.ctx.state === "suspended") {
        try { await this.ctx.resume(); } catch { return false; }
      }
      if (token !== this.heartbeatToken || this.ctx.state !== "running") return false;
      const offset = elapsed + Math.max(0, Date.now() - requestedAt) / 1000;
      if (!buffer) {
        this.startSynthHeartbeat(offset, token, durationSec);
        return offset < durationSec;
      }
      if (offset >= durationSec) return false;

      const bus = this.ensureCueBuses().heartbeat;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = buffer.duration / durationSec;
      const gain = this.ctx.createGain();
      gain.gain.value = 0.9;
      source.connect(gain);
      gain.connect(bus);
      source.start(this.ctx.currentTime, offset * source.playbackRate.value);
      this.heartbeatSource = source;
      this.heartbeatGain = gain;
      source.onended = () => {
        if (this.heartbeatSource === source) {
          this.heartbeatSource = null;
          this.heartbeatGain = null;
        }
        try { gain.disconnect(); } catch {}
      };
      return true;
    });
  }

  startSynthHeartbeat(offsetSec, token, durationSec = 10) {
    if (!this.ctx || token !== this.heartbeatToken) return;
    const bus = this.ensureCueBuses().heartbeat;
    this.heartbeatSynthActive = true;
    this.heartbeatSynthStart = Date.now();
    this.heartbeatSynthOffset = offsetSec;

    const total = durationSec;
    const beat = () => {
      if (token !== this.heartbeatToken || !this.heartbeatSynthActive || !this.ctx) return;
      const elapsed = (Date.now() - this.heartbeatSynthStart) / 1000 + this.heartbeatSynthOffset;
      if (elapsed >= total) return;
      const t = this.ctx.currentTime;
      this.heartThump(t, bus, 1);
      this.heartThump(t + 0.26, bus, 0.72);
      const bpm = 62 + 34 * Math.min(elapsed / total, 1);
      this.heartbeatTimer = setTimeout(beat, 60000 / bpm);
    };
    beat();
  }

  heartThump(at, bus, scale) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(58, at);
    osc.frequency.exponentialRampToValueAtTime(38, at + 0.12);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(0.5 * scale, at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.28);
    osc.connect(gain);
    gain.connect(bus);
    osc.start(at);
    osc.stop(at + 0.3);
  }

  stopCountdownHeartbeat(fadeSec = 0.2) {
    this.heartbeatToken = (this.heartbeatToken || 0) + 1;
    this.stopHeartbeatNodes(fadeSec);
  }

  stopHeartbeatNodes(fadeSec = 0.2) {
    if (this.heartbeatTimer) {
      clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.heartbeatSynthActive = false;
    const source = this.heartbeatSource;
    const gain = this.heartbeatGain;
    this.heartbeatSource = null;
    this.heartbeatGain = null;
    if (!source || !this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      if (gain) {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      }
      source.stop(now + fadeSec + 0.02);
    } catch {}
  }

  applyVideoVolume() {
    if (typeof document === "undefined") return;
    // The fallback countdown film. Its own audio is the countdown sound; the master mute
    // and the operator's video-sound level both apply, plus any per-film trim.
    for (const video of document.querySelectorAll(".countdown-video")) {
      const trim = Number(video.dataset.volumeTrim);
      const level = this.countdownVideoVolume * (Number.isFinite(trim) ? trim : 1);
      video.muted = this.muted || level <= 0;
      video.volume = this.muted ? 0 : Math.min(1, Math.max(0, level));
    }
  }

  ensureHitBus() {
    if (!this.ctx) return null;
    if (this.hitBus) return this.hitBus;
    this.hitLimiter = this.ctx.createDynamicsCompressor();
    this.hitLimiter.threshold.value = -12;
    this.hitLimiter.knee.value = 10;
    this.hitLimiter.ratio.value = 12;
    this.hitLimiter.attack.value = 0.003;
    this.hitLimiter.release.value = 0.25;
    this.hitBus = this.ctx.createGain();
    this.hitBus.gain.value = 0.9;
    this.hitBus.connect(this.hitLimiter);
    this.hitLimiter.connect(this.ctx.destination);

    // Short procedural reverb tail for the ceremony feel — no audio files.
    const seconds = 1.6;
    const impulse = this.ctx.createBuffer(2, Math.floor(this.ctx.sampleRate * seconds), this.ctx.sampleRate);
    for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2.8);
      }
    }
    this.hitVerb = this.ctx.createConvolver();
    this.hitVerb.buffer = impulse;
    this.hitVerbGain = this.ctx.createGain();
    this.hitVerbGain.gain.value = 0.3;
    this.hitVerb.connect(this.hitVerbGain);
    this.hitVerbGain.connect(this.hitBus);
    return this.hitBus;
  }

  noiseSource(seconds = 2) {
    if (!this.noise || this.noise.length < this.ctx.sampleRate * seconds) {
      this.noise = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * seconds), this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    return source;
  }

  /**
   * Suspense riser: filtered noise sweep plus a rising sine that resolve together
   * into the impact. `durationSec` must match the caller's lead-in (about 1-2 s).
   */
  playRevealRiser(durationSec = 1.4) {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;
    const bus = this.ensureHitBus();
    if (!bus) return;

    const t = this.ctx.currentTime;
    const end = t + durationSec;

    const noise = this.noiseSource(durationSec + 0.2);
    const band = this.ctx.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = 1.1;
    band.frequency.setValueAtTime(160, t);
    band.frequency.exponentialRampToValueAtTime(950, end);
    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, t);
    noiseGain.gain.linearRampToValueAtTime(0.22, end);
    noiseGain.gain.setValueAtTime(0.22, end);
    noiseGain.gain.linearRampToValueAtTime(0.0001, end + 0.06);
    noise.connect(band);
    band.connect(noiseGain);
    noiseGain.connect(bus);

    const tone = this.ctx.createOscillator();
    const toneGain = this.ctx.createGain();
    tone.type = "sine";
    tone.frequency.setValueAtTime(110, t);
    tone.frequency.exponentialRampToValueAtTime(440, end);
    toneGain.gain.setValueAtTime(0.0001, t);
    toneGain.gain.linearRampToValueAtTime(0.09, end);
    toneGain.gain.linearRampToValueAtTime(0.0001, end + 0.06);
    tone.connect(toneGain);
    toneGain.connect(bus);

    noise.start(t);
    noise.stop(end + 0.1);
    tone.start(t);
    tone.stop(end + 0.1);
  }

  /**
   * Deep ceremonial boom that lands when a number appears. `impact` scales it —
   * the grand total and the #1 leaderboard rank hit harder than a judge card.
   */
  playRevealHit(impact = 1) {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;
    const bus = this.ensureHitBus();
    if (!bus) return;

    const t = this.ctx.currentTime;

    // Sub boom: fast pitch drop for the chest hit.
    const boom = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(90, t);
    boom.frequency.exponentialRampToValueAtTime(24, t + 0.5);
    boomGain.gain.setValueAtTime(Math.min(0.62 * impact, 0.85), t);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55 + 0.35 * impact);
    boom.connect(boomGain);
    boomGain.connect(bus);
    boom.start(t);
    boom.stop(t + 1 + 0.4 * impact);

    // Bright attack layer so the hit reads as a bang rather than a sub-bass hum.
    const crack = this.ctx.createOscillator();
    const crackGain = this.ctx.createGain();
    crack.type = "triangle";
    crack.frequency.setValueAtTime(180, t);
    crack.frequency.exponentialRampToValueAtTime(55, t + 0.08);
    crackGain.gain.setValueAtTime(Math.min(0.3 * impact, 0.5), t);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    crack.connect(crackGain);
    crackGain.connect(bus);
    crackGain.connect(this.hitVerb);
    crack.start(t);
    crack.stop(t + 0.15);

    // Filtered noise burst: the "air" of a stage hit.
    const burst = this.noiseSource(0.6);
    const burstFilter = this.ctx.createBiquadFilter();
    burstFilter.type = "lowpass";
    burstFilter.frequency.setValueAtTime(1500, t);
    burstFilter.frequency.exponentialRampToValueAtTime(220, t + 0.4);
    const burstGain = this.ctx.createGain();
    burstGain.gain.setValueAtTime(Math.min(0.34 * impact, 0.55), t);
    burstGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
    burst.connect(burstFilter);
    burstFilter.connect(burstGain);
    burstGain.connect(bus);
    burstGain.connect(this.hitVerb);
    burst.start(t);
    burst.stop(t + 0.45);
  }

  /** Kept for compatibility; the reveal sequence now calls playRevealHit directly. */
  playScoreBang() {
    this.playRevealHit(1);
  }

  init() {
    if (!this.ctx) {
      const AudioContextClass = typeof window !== "undefined" ? (window.AudioContext || window.webkitAudioContext) : null;
      if (AudioContextClass) {
        this.ctx = new AudioContextClass();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume();
    }
    // Preload audio.mpeg track for the starting part
    if (typeof window !== "undefined" && typeof Audio !== "undefined" && !this.bgmAudio) {
      try {
        this.bgmAudio = new Audio(this.audioSourceUrl);
        this.bgmAudio.loop = true;
        this.bgmAudio.preload = "auto";
        this.bgmAudio.volume = this.muted ? 0 : 0.75;
        this.bgmAudio.addEventListener("error", () => {
          if (this.bgmAudio && this.bgmAudio.src.endsWith(".mpeg")) {
            this.bgmAudio.src = "/assets/audio.mp3";
          }
        }, { once: true });
      } catch (err) {
        console.warn("HTML5 Audio preload warning:", err);
      }
    }
    // Preload countdown music BGM
    if (typeof window !== "undefined" && typeof Audio !== "undefined" && !this.countdownAudio) {
      try {
        this.countdownAudio = new Audio(this.countdownSourceUrl);
        this.countdownAudio.preload = "auto";
        this.countdownAudio.volume = this.muted ? 0 : 0.85;
        this.countdownAudio.addEventListener("error", () => {
          if (this.countdownIsPlaying) this.startSynthCountdownBgm();
        });
      } catch (err) {
        console.warn("HTML5 Countdown Audio preload warning:", err);
      }
    }
    if (typeof window !== "undefined" && typeof fetch === "function") this.preloadCues();
  }

  playIntroBeep(count) {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    // Frequencies: 3 -> 660Hz, 2 -> 880Hz, 1 -> 1108Hz
    const freqs = { 3: 660, 2: 880, 1: 1108 };
    const freq = freqs[count] || 880;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);

    gain.gain.setValueAtTime(0.2, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.35);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.36);
  }

  playGrandLaunchFanfare() {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    // Triumphant orchestral chime: C5, E5, G5, C6 arpeggiated fanfare
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98];

    notes.forEach((freq, index) => {
      const startTime = this.ctx.currentTime + index * 0.08;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, startTime);

      gain.gain.setValueAtTime(0.25, startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + 1.8);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + 1.85);
    });
  }

  playRevealChime() {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    // Harmonious reveal chime: E5 -> A5 -> B5 -> E6
    const freqs = [659.25, 880.0, 987.77, 1318.51];
    freqs.forEach((freq, i) => {
      const t = this.ctx.currentTime + i * 0.07;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.2, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.65);
    });
  }

  playThemeTransition() {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    // Crisp high-tech tick: 880Hz to 1200Hz short blip
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(880, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1200, this.ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.15, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.09);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.1);
  }

  playCurtainOpen() {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    // Deep ceremonial swelling chord: Low C3 (130.81Hz) + G3 (196Hz) + C4 (261.63Hz) + E4 (329.63Hz)
    const freqs = [130.81, 196.0, 261.63, 329.63, 523.25];
    freqs.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
      gain.gain.setValueAtTime(0.001, this.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.18 / (idx + 1), this.ctx.currentTime + 0.5);
      gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + 2.5);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 2.6);
    });
  }

  startCountdownBgm({ sourceUrl = this.countdownSourceUrl, elapsedSec = 0 } = {}) {
    if (this.muted) return;
    this.init();

    if (this.countdownIsPlaying) return;
    this.countdownIsPlaying = true;
    const token = ++this.countdownToken;
    const requestedAt = Date.now();

    if (this.countdownFadeInterval) {
      clearInterval(this.countdownFadeInterval);
      this.countdownFadeInterval = null;
    }

    const targetVolume = this.muted ? 0 : 0.85;

    // 1. Primary: HTML5 Audio playing countdown music BGM
    if (typeof window !== "undefined" && typeof Audio !== "undefined") {
      try {
        if (!this.countdownAudio || this.countdownSourceUrl !== sourceUrl) {
          if (this.countdownAudio) this.countdownAudio.pause();
          this.countdownSourceUrl = sourceUrl;
          this.countdownAudio = new Audio(sourceUrl);
          this.countdownAudio.preload = "auto";
        }

        const audio = this.countdownAudio;
        audio.muted = this.muted;
        audio.volume = targetVolume;
        audio.playbackRate = 1;
        const seek = () => {
          if (token !== this.countdownToken || !this.countdownIsPlaying) return;
          audio.currentTime = Math.min(elapsedSec + (Date.now() - requestedAt) / 1000, Math.max(0, (audio.duration || 7) - 0.05));
        };
        if (audio.readyState === 0) audio.addEventListener("loadedmetadata", seek, { once: true });
        else seek();

        const playPromise = audio.play();
        if (playPromise !== undefined) {
          playPromise.then(() => {
            if (!this.countdownIsPlaying || this.countdownAudio !== audio) audio.pause();
          }).catch(() => {
            if (token === this.countdownToken && this.countdownIsPlaying) this.startSynthCountdownBgm();
          });
        }
      } catch (err) {
        console.warn("Countdown Audio error, falling back:", err);
        this.startSynthCountdownBgm();
      }
    } else {
      this.startSynthCountdownBgm();
    }
  }

  stopCountdownBgm(fadeSec = 0.8) {
    if (!this.countdownIsPlaying) return;
    this.countdownIsPlaying = false;
    this.countdownToken++;

    if (this.countdownFadeInterval) {
      clearInterval(this.countdownFadeInterval);
      this.countdownFadeInterval = null;
    }

    this.stopSynthCountdownBgm(fadeSec);

    if (this.countdownAudio) {
      const startVol = this.countdownAudio.volume;
      const steps = 12;
      const stepTime = Math.max(20, (fadeSec * 1000) / steps);
      let stepCount = 0;

      this.countdownFadeInterval = setInterval(() => {
        stepCount++;
        if (!this.countdownAudio) {
          clearInterval(this.countdownFadeInterval);
          this.countdownFadeInterval = null;
          return;
        }
        const newVol = Math.max(0, startVol * (1 - stepCount / steps));
        this.countdownAudio.volume = newVol;

        if (stepCount >= steps || newVol <= 0.01) {
          clearInterval(this.countdownFadeInterval);
          this.countdownFadeInterval = null;
          try {
            this.countdownAudio.pause();
            this.countdownAudio.currentTime = 0;
          } catch {}
        }
      }, stepTime);
    }
  }

  startSynthCountdownBgm() {
    if (!this.ctx) return;
    if (this.countdownSynthGain) return;

    this.countdownSynthGain = this.ctx.createGain();
    const targetVol = this.muted ? 0.0001 : 0.22;
    this.countdownSynthGain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    this.countdownSynthGain.gain.exponentialRampToValueAtTime(targetVol, this.ctx.currentTime + 0.6);
    this.countdownSynthGain.connect(this.ctx.destination);

    // Dynamic cinematic countdown chord progression: Dm -> Bb -> F -> C
    const countdownChords = [
      { base: 146.83, notes: [146.83, 220.0, 293.66, 349.23, 440.0] },
      { base: 116.54, notes: [116.54, 174.61, 233.08, 293.66, 349.23] },
      { base: 87.31, notes: [87.31, 130.81, 174.61, 220.0, 261.63] },
      { base: 130.81, notes: [130.81, 196.0, 261.63, 329.63, 392.0] },
    ];

    let cIdx = 0;
    const playBar = () => {
      if (!this.countdownIsPlaying || !this.ctx || !this.countdownSynthGain) return;
      const t = this.ctx.currentTime;
      const chord = countdownChords[cIdx % countdownChords.length];
      cIdx++;

      chord.notes.forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = idx === 0 ? "sawtooth" : "triangle";
        osc.frequency.setValueAtTime(freq, t);

        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(450 + idx * 80, t);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.09 / (idx + 1), t + 0.3);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.countdownSynthGain);

        osc.start(t);
        osc.stop(t + 1.25);
      });
    };

    playBar();
    this.countdownSynthInterval = setInterval(playBar, Math.round(1000 / 1.5));
  }

  stopSynthCountdownBgm(fadeSec = 0.8) {
    if (this.countdownSynthInterval) {
      clearInterval(this.countdownSynthInterval);
      this.countdownSynthInterval = null;
    }

    if (this.countdownSynthGain && this.ctx) {
      try {
        const cur = Math.max(0.0001, this.countdownSynthGain.gain.value);
        this.countdownSynthGain.gain.setValueAtTime(cur, this.ctx.currentTime);
        this.countdownSynthGain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + fadeSec);
        setTimeout(() => {
          if (!this.countdownIsPlaying && this.countdownSynthGain) {
            try { this.countdownSynthGain.disconnect(); } catch {}
            this.countdownSynthGain = null;
          }
        }, fadeSec * 1000 + 100);
      } catch {}
    }
  }

  playCountdown5to1(count) {
    // Replaced by continuous countdown music BGM behind the countdown (startCountdownBgm)
  }

  playStatementTick() {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    // Optional menu accent chime
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(987.77, this.ctx.currentTime); // B5
    osc.frequency.exponentialRampToValueAtTime(1318.51, this.ctx.currentTime + 0.12); // E6
    gain.gain.setValueAtTime(0.18, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.3);
  }

  /**
   * Continuous Soft Ceremonial Music (BGM)
   * Plays the official audio.mpeg track for the starting part
   * (from when "OPEN STAGE CURTAIN" is clicked through all opening slides
   * up to the end of the opening sequence).
   */
  startCeremonyBgm() {
    if (this.bgmIsPlaying) return;
    this.bgmIsPlaying = true;
    this.init();

    if (this.bgmFadeInterval) {
      clearInterval(this.bgmFadeInterval);
      this.bgmFadeInterval = null;
    }

    const targetVolume = this.muted ? 0 : 0.75;

    // 1. Primary: HTML5 Audio playing Audio.mpeg with smooth fade-in
    if (typeof window !== "undefined" && typeof Audio !== "undefined") {
      try {
        if (!this.bgmAudio) {
          this.bgmAudio = new Audio(this.audioSourceUrl);
          this.bgmAudio.loop = true;
          this.bgmAudio.preload = "auto";
        }

        this.bgmAudio.muted = this.muted;
        this.bgmAudio.volume = 0;
        this.bgmAudio.currentTime = 0;

        const playPromise = this.bgmAudio.play();
        if (playPromise !== undefined) {
          playPromise
            .then(() => {
              if (!this.bgmIsPlaying) {
                try {
                  this.bgmAudio.pause();
                  this.bgmAudio.currentTime = 0;
                } catch {}
                return;
              }
              // Smooth fade-in over ~1.2s
              let cur = 0;
              const step = 0.05;
              this.bgmFadeInterval = setInterval(() => {
                if (!this.bgmIsPlaying || !this.bgmAudio) {
                  clearInterval(this.bgmFadeInterval);
                  this.bgmFadeInterval = null;
                  return;
                }
                cur = Math.min(targetVolume, cur + step);
                this.bgmAudio.volume = cur;
                if (cur >= targetVolume) {
                  clearInterval(this.bgmFadeInterval);
                  this.bgmFadeInterval = null;
                }
              }, 60);
            })
            .catch((err) => {
              console.warn("Audio.mpeg play blocked or failed; falling back to Web Audio pad:", err);
              this.startSynthCeremonyBgm();
            });
        }
      } catch (err) {
        console.warn("HTML5 Audio instantiation error, falling back:", err);
        this.startSynthCeremonyBgm();
      }
    } else {
      this.startSynthCeremonyBgm();
    }
  }

  stopCeremonyBgm(fadeSec = 1.2) {
    if (!this.bgmIsPlaying) return;
    this.bgmIsPlaying = false;

    if (this.bgmFadeInterval) {
      clearInterval(this.bgmFadeInterval);
      this.bgmFadeInterval = null;
    }

    // Stop synth pad if active
    this.stopSynthCeremonyBgm(fadeSec);

    // Smooth fade out of HTML5 Audio track
    if (this.bgmAudio) {
      const startVol = this.bgmAudio.volume;
      const steps = 15;
      const stepTime = Math.max(20, (fadeSec * 1000) / steps);
      let stepCount = 0;

      this.bgmFadeInterval = setInterval(() => {
        stepCount++;
        if (!this.bgmAudio) {
          clearInterval(this.bgmFadeInterval);
          this.bgmFadeInterval = null;
          return;
        }
        const newVol = Math.max(0, startVol * (1 - stepCount / steps));
        this.bgmAudio.volume = newVol;

        if (stepCount >= steps || newVol <= 0.01) {
          clearInterval(this.bgmFadeInterval);
          this.bgmFadeInterval = null;
          try {
            this.bgmAudio.pause();
            this.bgmAudio.currentTime = 0;
          } catch {}
        }
      }, stepTime);
    }
  }

  startSynthCeremonyBgm() {
    if (!this.ctx) return;
    if (this.bgmGain) return; // already active

    this.bgmGain = this.ctx.createGain();
    const targetVol = this.muted ? 0.0001 : 0.16;
    this.bgmGain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    this.bgmGain.gain.exponentialRampToValueAtTime(targetVol, this.ctx.currentTime + 1.5);
    this.bgmGain.connect(this.ctx.destination);

    // Warm, majestic chords: Cmaj (C3-G3-C4-E4), Gmaj (G2-D3-G3-B3), Amin (A2-E3-A3-C4), Fmaj (F2-C3-F3-A3)
    const chords = [
      { base: 130.81, notes: [130.81, 196.0, 261.63, 329.63, 523.25] },
      { base: 98.0, notes: [98.0, 146.83, 196.0, 246.94, 392.0] },
      { base: 110.0, notes: [110.0, 164.81, 220.0, 261.63, 440.0] },
      { base: 87.31, notes: [87.31, 130.81, 174.61, 220.0, 349.23] },
    ];

    let chordIdx = 0;

    const playChordBar = () => {
      if (!this.bgmIsPlaying || !this.ctx || !this.bgmGain) return;
      const t = this.ctx.currentTime;
      const chord = chords[chordIdx % chords.length];
      chordIdx++;

      // Warm analog sustained pad with gentle overlap
      chord.notes.forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const padGain = this.ctx.createGain();

        osc.type = idx % 2 === 0 ? "sine" : "triangle";
        osc.frequency.setValueAtTime(freq, t);

        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(420 + idx * 75, t);

        padGain.gain.setValueAtTime(0.001, t);
        padGain.gain.linearRampToValueAtTime(0.08 / (idx + 1), t + 1.0);
        padGain.gain.exponentialRampToValueAtTime(0.0001, t + 4.8);

        osc.connect(filter);
        filter.connect(padGain);
        padGain.connect(this.bgmGain);

        osc.start(t);
        osc.stop(t + 4.9);
      });

      // Soft harmonic chime bells
      chord.notes.slice(1).forEach((freq, idx) => {
        const chimeTime = t + 0.45 + idx * 0.45;
        const osc = this.ctx.createOscillator();
        const chimeGain = this.ctx.createGain();

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq * 2, chimeTime);

        chimeGain.gain.setValueAtTime(0.001, chimeTime);
        chimeGain.gain.linearRampToValueAtTime(0.035, chimeTime + 0.06);
        chimeGain.gain.exponentialRampToValueAtTime(0.0001, chimeTime + 1.4);

        osc.connect(chimeGain);
        chimeGain.connect(this.bgmGain);

        osc.start(chimeTime);
        osc.stop(chimeTime + 1.5);
      });
    };

    // Play first chord immediately, then loop seamlessly every 4.2 seconds
    playChordBar();
    this.bgmInterval = setInterval(playChordBar, 4200);
  }

  stopSynthCeremonyBgm(fadeSec = 1.2) {
    if (this.bgmInterval) {
      clearInterval(this.bgmInterval);
      this.bgmInterval = null;
    }

    if (this.bgmGain && this.ctx) {
      try {
        const cur = Math.max(0.0001, this.bgmGain.gain.value);
        this.bgmGain.gain.setValueAtTime(cur, this.ctx.currentTime);
        this.bgmGain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + fadeSec);
        setTimeout(() => {
          if (!this.bgmIsPlaying && this.bgmGain) {
            try {
              this.bgmGain.disconnect();
            } catch {}
            this.bgmGain = null;
          }
        }, fadeSec * 1000 + 100);
      } catch {}
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.bgmAudio) {
      this.bgmAudio.muted = this.muted;
      this.bgmAudio.volume = this.muted ? 0 : 0.75;
    }
    if (this.countdownAudio) {
      this.countdownAudio.muted = this.muted;
      this.countdownAudio.volume = this.muted ? 0 : 0.85;
    }
    if (typeof document !== "undefined") {
      this.applyVideoVolume();
    }
    if (this.bgmGain && this.ctx) {
      const vol = this.muted ? 0.0001 : 0.16;
      this.bgmGain.gain.setValueAtTime(vol, this.ctx.currentTime);
    }
    if (this.countdownSynthGain && this.ctx) {
      const vol = this.muted ? 0.0001 : 0.22;
      this.countdownSynthGain.gain.setValueAtTime(vol, this.ctx.currentTime);
    }
    return this.muted;
  }
}

export const sound = new SoundEffects();

