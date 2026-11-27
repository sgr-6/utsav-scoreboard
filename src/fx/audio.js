/**
 * Web Audio API Sound Synthesizer
 * Plays high-tech countdown beeps and triumphant ceremonial fanfare
 * with zero external MP3 assets (100% offline & fast).
 */

import { COUNTDOWN_VIDEOS } from "../show/countdownConfig.js";
import { createCompactMaster, normalizeSpeakerProfile, DEFAULT_SPEAKER_PROFILE } from "./speakerProfile.js";
import { CEILING } from "./stageLimiter.js";
import { HEARTBEAT_FOCUS_LEVEL, APPLAUSE_TRACKS, applauseCueName, normalizeApplauseTrack, normalizeApplauseSpeed, normalizeHeartbeatSound, DEFAULT_HEARTBEAT_SOUND, normalizeAudioDelay, AUDIO_DELAY_MAX_MS } from "../show/audioConfig.js";
import limiterUrl from "./stageLimiter.js?url";

/* Cue envelopes: a click-free start, and a smooth end for a cue that is cut short. */
export const CUE_FADE_IN_SEC = 0.006;
export const CUE_CUT_FADE_SEC = 0.12;

/* Where the show starts each cue file (seconds); the level is measured from there. */
export const CUE_PLAY_FROM_SEC = { score_sound: 0.2, score_sound_total: 0.1, reveal_bang_final: 2.45 };

class SoundEffects {
  constructor() {
    this.ctx = null;
    this.muted = false;

    // Every stage sound (cues, music, effects) connects to one output node per audio
    // context. The speaker profile only re-routes that node: straight on ("standard") or
    // through the compact master chain. Both then reach `post`, which feeds the look-ahead
    // safety limiter (stageLimiter.js) and the speakers.
    this.speakerProfile = DEFAULT_SPEAKER_PROFILE;
    this.output = null;
    this.post = null;
    this.limiterNode = null;
    this.outputCtx = null;
    this.master = null;
    this.routedProfile = null;
    this.profileListeners = new Set();
    // Heartbeat focus: everything on `output` (music, bangs, score sounds, applause) at half
    // level. The countdown heartbeat joins after it (heartbeatOutput -> post), so it stays full.
    this.heartbeatFocus = false;
    // Audio delay (Control -> Audio): the last step before the speakers, so music, cues and the
    // countdown heartbeat all move together to meet a picture that arrives late.
    this.audioDelayMs = 0;
    this.delayNode = null;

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

    // Ceremony cues (bang, applause, heartbeat) each have their own gain bus into one mix
    // point, so the countdown mute never silences a score reveal.
    this.cueLimiter = null;
    this.bangBus = null;
    this.applauseBus = null;
    this.heartbeatBus = null;
    this.bangVolume = 1;
    this.bangMuted = false;
    this.applauseVolume = 1;
    this.applauseMuted = false;
    this.applauseTrack = "new";
    this.applauseSpeed = 1;
    this.heartbeatVolume = 1;
    this.heartbeatSound = DEFAULT_HEARTBEAT_SOUND; // which countdown heartbeat (Control -> Audio)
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

  /* ------------------------------------------------------- speaker output */

  /** Where every stage sound connects. Built once per audio context. */
  outputNode() {
    if (!this.ctx) return null;
    if (this.outputCtx !== this.ctx || !this.output) {
      this.output = this.ctx.createGain();
      this.output.gain.value = this.mixLevel();
      this.post = this.ctx.createGain();
      this.delayNode = null;
      if (typeof this.ctx.createDelay === "function") {
        this.delayNode = this.ctx.createDelay(AUDIO_DELAY_MAX_MS / 1000 + 0.1);
        this.delayNode.delayTime.value = this.audioDelayMs / 1000;
        this.delayNode.connect(this.ctx.destination);
      }
      this.post.connect(this.delayNode || this.ctx.destination);
      this.outputCtx = this.ctx;
      this.master = null;
      this.limiterNode = null;
      this.routedProfile = null;
      this.loadLimiter(this.ctx);
    }
    this.routeOutput();
    return this.output;
  }

  mixLevel() {
    return this.heartbeatFocus ? HEARTBEAT_FOCUS_LEVEL : 1;
  }

  /** Everything but the heartbeat to half level (or back), with a short, smooth ramp. */
  setHeartbeatFocus(on) {
    const next = Boolean(on);
    if (next === this.heartbeatFocus) return;
    this.heartbeatFocus = next;
    if (!this.ctx || !this.output || this.outputCtx !== this.ctx) return;
    const param = this.output.gain;
    const now = this.ctx.currentTime;
    param.cancelScheduledValues?.(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(this.mixLevel(), now + 0.3);
  }

  /** Hold every stage sound back by ms (0-500), with a short glide so it never clicks. */
  setAudioDelay(ms) {
    this.audioDelayMs = normalizeAudioDelay(ms);
    if (!this.ctx || !this.delayNode || this.outputCtx !== this.ctx) return;
    const param = this.delayNode.delayTime;
    const now = this.ctx.currentTime;
    param.cancelScheduledValues?.(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(this.audioDelayMs / 1000, now + 0.15);
  }

  /** The heartbeat is already finished for its profile: it skips the compact tone chain. */
  heartbeatOutput() {
    this.outputNode();
    return this.post;
  }

  /* The safety limiter runs as an AudioWorklet. Until it is ready (a few ms after the
     context starts) post goes straight to the speakers; every source is already set to
     peak at -1 dBFS on its own, so only overlapping sounds could need it. */
  loadLimiter(ctx) {
    if (!ctx.audioWorklet || typeof ctx.audioWorklet.addModule !== "function" || typeof AudioWorkletNode !== "function") return;
    ctx.audioWorklet.addModule(limiterUrl).then(() => {
      if (this.outputCtx !== ctx || this.limiterNode) return;
      const node = new AudioWorkletNode(ctx, "stage-limiter", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: "explicit",
        channelInterpretation: "speakers",
      });
      this.post.disconnect();
      this.post.connect(node);
      node.connect(this.delayNode || ctx.destination);
      this.limiterNode = node;
    }).catch((err) => console.warn("[stage audio] Safety limiter unavailable:", err));
  }

  routeOutput() {
    if (!this.output || this.routedProfile === this.speakerProfile) return;
    try { this.output.disconnect(); } catch { /* not connected yet */ }
    if (this.master) {
      this.master.disconnect();
      this.master = null;
    }
    if (this.speakerProfile === "compact") {
      try {
        this.master = createCompactMaster(this.ctx, this.post);
        this.output.connect(this.master.input);
      } catch {
        // A browser without these nodes still plays the original sound.
        this.master = null;
        this.output.connect(this.post);
      }
    } else {
      this.output.connect(this.post);
    }
    this.routedProfile = this.speakerProfile;
  }

  setSpeakerProfile(profile) {
    const next = normalizeSpeakerProfile(profile);
    const changed = next !== this.speakerProfile;
    this.speakerProfile = next;
    if (this.ctx && this.output && this.outputCtx === this.ctx) this.routeOutput();
    if (!changed) return;
    // A running countdown rebuilds its heartbeat path at once, not on its next frame.
    for (const listener of [...this.profileListeners]) {
      try { listener(next); } catch { /* one listener never blocks the others */ }
    }
  }

  onSpeakerProfileChange(listener) {
    this.profileListeners.add(listener);
    return () => this.profileListeners.delete(listener);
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
      // A plain mix point now (it was a -6 dB compressor that squashed every hit): each cue
      // already peaks at -1 dBFS, and overlaps are caught by the stage safety limiter.
      this.cueLimiter = this.ctx.createGain();
      this.cueLimiter.connect(this.outputNode());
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
    if (config.applauseTrack !== undefined) this.applauseTrack = normalizeApplauseTrack(config.applauseTrack);
    if (config.applauseSpeed !== undefined) this.applauseSpeed = normalizeApplauseSpeed(config.applauseSpeed);
    if (config.heartbeatVolume !== undefined) this.heartbeatVolume = clamp(config.heartbeatVolume, this.heartbeatVolume);
    if (config.heartbeatSound !== undefined) this.heartbeatSound = normalizeHeartbeatSound(config.heartbeatSound);
    if (config.countdownVideoVolume !== undefined) this.countdownVideoVolume = clamp(config.countdownVideoVolume, this.countdownVideoVolume);
    if (config.speakerProfile !== undefined) this.setSpeakerProfile(config.speakerProfile);
    if (config.heartbeatFocus !== undefined) this.setHeartbeatFocus(config.heartbeatFocus);
    if (config.audioDelayMs !== undefined && normalizeAudioDelay(config.audioDelayMs) !== this.audioDelayMs) this.setAudioDelay(config.audioDelayMs);
    this.applyBusLevels();
    this.applyVideoVolume();
  }

  /** The applause recording the operator picked (new or old). */
  applauseCue() {
    return applauseCueName(this.applauseTrack);
  }

  preloadCues() {
    const applause = APPLAUSE_TRACKS.map((track) => track.cue);
    for (const name of ["reveal_bang", "reveal_bang_final", "score_sound", "score_sound_total", ...applause, "heartbeat_countdown_ramp"]) {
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
   * Every cue is set to peak at exactly -1 dBFS (the stage ceiling) over the part the show
   * plays, so at 100 % volume it is as loud as it can be without the safety limiter ever
   * acting on it: a plain gain change, no compression, no distortion. The applause recording
   * also loses its lead-in silence.
   */
  prepareCue(name, buffer) {
    if (!buffer || typeof buffer.getChannelData !== "function" || !this.ctx) return buffer;
    const channels = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    const length = buffer.length;
    if (!length || !channels.length) return buffer;
    const sampleRate = buffer.sampleRate || this.ctx.sampleRate;

    let trimStart = 0;
    if (name.startsWith("applause")) {
      const silence = 0.004;
      let firstSound = -1;
      for (let i = 0; i < length && firstSound < 0; i++) {
        for (const data of channels) if (Math.abs(data[i]) > silence) { firstSound = i; break; }
      }
      if (firstSound < 0) return buffer;
      trimStart = Math.max(0, firstSound - Math.round(sampleRate * 0.02));
    }

    const playedFrom = Math.min(length - 1, trimStart + Math.round((CUE_PLAY_FROM_SEC[name] || 0) * sampleRate));
    let peak = 0;
    for (const data of channels) {
      for (let i = playedFrom; i < length; i++) {
        const value = Math.abs(data[i]);
        if (value > peak) peak = value;
      }
    }
    if (peak <= 0) return buffer;
    const gain = CEILING / peak;
    if (trimStart === 0 && Math.abs(gain - 1) < 0.001) return buffer;

    const out = this.ctx.createBuffer(channels.length, length - trimStart, sampleRate);
    for (let c = 0; c < channels.length; c++) {
      const source = channels[c];
      const target = out.getChannelData(c);
      for (let i = 0; i < target.length; i++) target[i] = source[i + trimStart] * gain;
    }
    return out;
  }

  playCueTo(busName, name, { volume = 1, offset = 0, duration = 0, rate = 1, isCurrent = () => true } = {}) {
    if (!this.ctx) return Promise.resolve(null);
    const buses = this.ensureCueBuses();
    const bus = buses && buses[busName];
    if (!bus) return Promise.resolve(null);
    return this.loadCue(name).then((buffer) => {
      if (!buffer || !isCurrent()) return null;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate > 0 ? rate : 1;
      source.detune.value = 0;
      const gain = this.ctx.createGain();
      const now = this.ctx.currentTime;
      const start = Math.min(Math.max(offset, 0), Math.max(0, buffer.duration - 0.05));
      const level = Math.min(Math.max(volume, 0), 1);
      // Cues start mid-file (a score sound from its swish, the final bang from its boom), so a
      // 6 ms fade-in keeps the first sample from clicking; a cue cut short (the reveal riser
      // stops before its own boom) fades out over its last moments instead of stopping dead.
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(level, now + CUE_FADE_IN_SEC);
      if (duration > 0) {
        const tail = Math.min(CUE_CUT_FADE_SEC, duration / 3);
        gain.gain.setValueAtTime(level, now + duration - tail);
        gain.gain.linearRampToValueAtTime(0, now + duration);
      }
      source.connect(gain);
      gain.connect(bus);
      if (duration > 0) source.start(now, start, duration);
      else source.start(now, start);
      source.onended = () => { try { gain.disconnect(); } catch {} };
      return { source, gain, level, rate: source.playbackRate.value };
    });
  }

  /* --------------------------------------------------------------- bang */

  /**
   * Reveal impact. "start" carries the sequence riser and the first boom (1.85 s in),
   * "judge" is the supplied score sound (from its 0.2 s swish, hit 0.23 s later),
   * "total" the supplied total-score swell, "burst" the final file's boom (the
   * countdown's end).
   */
  playBang(kind = "judge", { gain = 1, isCurrent = () => true } = {}) {
    if (this.bangMuted || this.bangVolume <= 0 || !isCurrent()) return Promise.resolve();
    this.init();
    if (!this.ctx) return Promise.resolve();
    // The bus carries the operator's live volume; this is only relative intensity.
    const level = Math.min(Math.max(gain, 0), 1);

    if (kind === "start") {
      return this.playCueTo("bang", "reveal_bang", { volume: level, isCurrent }).then((node) => {
        if (!isCurrent()) return false;
        if (!node) this.playRevealRiser(1.85);
        return !node;
      });
    }
    if (kind === "burst") {
      return this.playCueTo("bang", "reveal_bang_final", { volume: level, offset: CUE_PLAY_FROM_SEC.reveal_bang_final, isCurrent }).then((node) => {
        if (!node && isCurrent()) this.playRevealHit(1.4 * gain);
      });
    }
    if (kind === "total") {
      return this.playCueTo("bang", "score_sound_total", { volume: level, offset: CUE_PLAY_FROM_SEC.score_sound_total, isCurrent }).then((node) => {
        if (!node && isCurrent()) this.playRevealHit(1.4 * gain);
      });
    }
    return this.playCueTo("bang", "score_sound", { volume: level, offset: CUE_PLAY_FROM_SEC.score_sound, isCurrent }).then((node) => {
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

    this.loadCue(this.applauseCue()).then((buffer) => {
      if (token !== this.applauseToken || !this.ctx || this.applauseMuted || this.applauseVolume <= 0) return;
      if (!buffer) {
        this.playSynthApplause(token);
        onStarted();
        return;
      }

      const bus = this.ensureCueBuses().applause;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = this.applauseSpeed;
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
    this.hitLimiter.connect(this.outputNode());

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
    gain.connect(this.outputNode());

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
      gain.connect(this.outputNode());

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
      gain.connect(this.outputNode());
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
    gain.connect(this.outputNode());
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
      gain.connect(this.outputNode());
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
    this.countdownSynthGain.connect(this.outputNode());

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
    gain.connect(this.outputNode());
    osc.start();
    osc.stop(this.ctx.currentTime + 0.3);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.countdownAudio) {
      this.countdownAudio.muted = this.muted;
      this.countdownAudio.volume = this.muted ? 0 : 0.85;
    }
    if (typeof document !== "undefined") {
      this.applyVideoVolume();
    }
    if (this.countdownSynthGain && this.ctx) {
      const vol = this.muted ? 0.0001 : 0.22;
      this.countdownSynthGain.gain.setValueAtTime(vol, this.ctx.currentTime);
    }
    return this.muted;
  }
}

export const sound = new SoundEffects();

