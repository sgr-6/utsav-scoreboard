import { sound } from "./audio.js";
import { TRACK_DEFAULTS, normalizeTrackSettings } from "../show/musicLibrary.js";
import { normalizePhase } from "../show/stateMachine.js";
import { CEILING } from "./stageLimiter.js";

const DUCKED_LEVEL = 0.25;
const FADE_SEC = 1.5;
// The theme music is cut quickly when the show goes quiet (the countdown starts, then the
// reveal): a slow fade left the intro song audible under the countdown's first beats.
const SILENCE_FADE_SEC = 0.3;
// Standby -> intro (owner, 26 Nov 2026: "from going standby to intro the volume shld raise
// smoothly (fade in)"): the standby music leaves in 0.6 s, then the team's intro music (decoded
// ahead during STANDBY, see prefetch) rises over 2 s on a smooth S-curve, not a linear jump.
export const INTRO_OUT_SEC = 0.6;
export const INTRO_IN_SEC = 2;

/* A fade with a slow start and a gentle landing (smoothstep), as [secondsFromNow, level]
   points joined by short linear ramps. Plain ramps (not setValueCurveAtTime) so a volume change
   or pause mid-fade can still take over the way it always has. */
export function smoothFadePoints(from, to, fadeSec, steps = 24) {
  const points = [];
  for (let i = 1; i <= steps; i++) {
    const x = i / steps;
    points.push([fadeSec * x, from + (to - from) * x * x * (3 - 2 * x)]);
  }
  return points;
}
const DEFAULT_VOLUME = 1;
const DEFAULT_TRACK = "/assets/audio/royal_loop.ogg";
const CACHE_LIMIT = 4;

const clamp = (value, min, max) => Math.min(Math.max(Number(value) || 0, min), max);

/* Every track is scaled once, as it is decoded, so its loudest sample sits at -1 dBFS (the
   stage ceiling): full level at 100 % volume with no compression or limiting. This replaced a
   -16 LUFS loudness target that turned the mastered standby loop down by 10.4 dB. */
export function normalizePeak(buffer, ceiling = CEILING) {
  if (!buffer || typeof buffer.getChannelData !== "function") return buffer;
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const v = data[i] < 0 ? -data[i] : data[i];
      if (v > peak) peak = v;
    }
  }
  if (!(peak > 0)) return buffer;
  const gain = ceiling / peak;
  if (Math.abs(gain - 1) < 0.001) return buffer;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) data[i] *= gain;
  }
  return buffer;
}

class StageMusic {
  constructor() {
    this.gain = null;
    this.smoothUntil = 0; // end of a smooth intro fade-in still rising (context time)
    this.trackGainNode = null;
    this.source = null;
    this.sourceNode = null;
    this.extraSources = new Set();
    this.buffer = null;
    this.bufferUrl = null;
    this.cache = new Map();
    this.fetching = new Map();
    this.track = DEFAULT_TRACK;
    this.settings = null;
    this.loopKey = "";
    this.trackGainValue = 1;
    this.phase = null;
    this.volume = DEFAULT_VOLUME;
    this.muted = false;
    this.ducked = false;
    this.silent = false;
    this.unlocked = false;
    this.loading = null;
    this.starting = null;
    this.restartTimer = null;
    this.loopTimer = null;
    this.previewing = false;
    this.transitionHold = false;
    this.previewSource = null;
    this.previewNode = null;
  }

  get ctx() {
    return sound.ctx;
  }

  ensureGain() {
    if (!this.ctx) return null;
    if (!this.gain) {
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0;
      this.gain.connect(sound.outputNode());
    }
    return this.gain;
  }

  ensureTrackGain() {
    const master = this.ensureGain();
    if (!master) return null;
    if (!this.trackGainNode) {
      this.trackGainNode = this.ctx.createGain();
      this.trackGainNode.gain.value = this.trackGainValue;
      this.trackGainNode.connect(master);
    }
    return this.trackGainNode;
  }

  isActiveScene() {
    return Boolean(this.phase);
  }

  targetLevel() {
    if (!this.unlocked || !this.isActiveScene() || this.muted || this.silent || this.previewing || this.transitionHold) return 0;
    return this.ducked ? Math.min(this.volume, DUCKED_LEVEL) : this.volume;
  }

  fadeOut(fadeSec) {
    const gain = this.ensureGain();
    if (!gain || !this.ctx) return;
    this.smoothUntil = 0;
    const now = this.ctx.currentTime;
    const current = gain.gain.value;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(current, now);
    gain.gain.linearRampToValueAtTime(0, now + fadeSec);
  }

  applyLevel(fadeSec = 0.15, { smooth = false } = {}) {
    const gain = this.ensureGain();
    if (!gain) return;
    const now = this.ctx.currentTime;
    const current = gain.gain.value;
    const target = this.targetLevel();
    // Every show update re-applies the level; one arriving during the intro's smooth fade-in
    // carries the same smooth rise on for the time left, instead of cutting it short.
    if (!smooth && target > current && this.smoothUntil > now) {
      smooth = true;
      fadeSec = Math.max(fadeSec, this.smoothUntil - now);
    }
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(current, now);
    const rising = smooth && fadeSec > 0 && target > current;
    this.smoothUntil = rising ? now + fadeSec : 0;
    if (rising) {
      for (const [at, level] of smoothFadePoints(current, target, fadeSec)) gain.gain.linearRampToValueAtTime(level, now + at);
    } else if (fadeSec > 0) gain.gain.linearRampToValueAtTime(target, now + fadeSec);
    else gain.gain.setValueAtTime(target, now);
  }

  /**
   * Stage transitions (the intro's dip to black before the countdown): fade the music out
   * with the picture, exponentially like a fader, and bring it back if the dip is cancelled.
   */
  setTransitionHold(on, fadeSec = 0.3) {
    const next = Boolean(on);
    if (next === this.transitionHold) return;
    this.transitionHold = next;
    const gain = this.ensureGain();
    if (!gain || !this.ctx) return;
    if (!next) {
      this.applyLevel(fadeSec);
      return;
    }
    const now = this.ctx.currentTime;
    const current = gain.gain.value;
    this.smoothUntil = 0;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(current, now);
    if (fadeSec > 0) {
      gain.gain.setTargetAtTime(0, now, fadeSec / 5);
      gain.gain.setValueAtTime(0, now + fadeSec);
    } else {
      gain.gain.setValueAtTime(0, now);
    }
  }

  cancelRestart() {
    if (!this.restartTimer) return;
    clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  clearLoopTimer() {
    if (!this.loopTimer) return;
    clearTimeout(this.loopTimer);
    this.loopTimer = null;
  }

  playFromStart(fadeSec, options) {
    const gain = this.ensureGain();
    if (gain && this.ctx) {
      gain.gain.cancelScheduledValues(this.ctx.currentTime);
      gain.gain.setValueAtTime(0, this.ctx.currentTime);
    }
    this.play(fadeSec, options);
  }

  /* Fade the current loop out over fadeSec, then start the scene's loop from zero, fading in
     over inSec (smooth: the S-curve). */
  restart(fadeSec = FADE_SEC, { inSec = fadeSec, smooth = false } = {}) {
    this.cancelRestart();
    if (!this.unlocked || !this.ctx) return;
    const scene = this.phase;
    if (!this.source) {
      this.playFromStart(inSec, { smooth });
      return;
    }
    this.fadeOut(fadeSec);
    const source = this.source;
    this.stopLoopingSources(fadeSec);
    this.source = null;
    this.sourceNode = null;
    source.onended = () => { try { source.disconnect(); } catch {} };
    try { source.stop(this.ctx.currentTime + fadeSec + 0.05); } catch {}
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.phase !== scene || !this.isActiveScene()) return;
      // A silent scene (countdown, reveal) gets no new loop; the next scene starts it.
      if (this.silent) return;
      this.playFromStart(inSec, { smooth });
    }, (fadeSec + 0.05) * 1000);
  }

  cacheBuffer(url, buffer) {
    if (!url || !buffer) return;
    this.cache.delete(url);
    this.cache.set(url, buffer);
    while (this.cache.size > CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      this.cache.delete(oldest);
    }
  }

  fetchBuffer(url) {
    const cached = this.cache.get(url);
    if (cached) return Promise.resolve(cached);
    // A prefetch and the real start share one download and one decode.
    if (this.fetching.has(url)) return this.fetching.get(url);
    const pending = this.decodeTrack(url).finally(() => this.fetching.delete(url));
    this.fetching.set(url, pending);
    return pending;
  }

  /** Decode a track ahead of its scene (STANDBY warms the next team's intro music). */
  prefetch(url) {
    if (!url || !this.ctx || !this.unlocked || this.cache.has(url)) return;
    this.fetchBuffer(url).catch(() => {});
  }

  async decodeTrack(url) {
    const urls = url.endsWith(".ogg") ? [url, url.replace(/\.ogg$/, ".mp3")] : [url];
    for (const candidate of urls) {
      try {
        const response = await fetch(candidate, { cache: "force-cache" });
        if (!response.ok) continue;
        const data = await response.arrayBuffer();
        const decoded = normalizePeak(await this.ctx.decodeAudioData(data));
        this.cacheBuffer(url, decoded);
        return decoded;
      } catch (error) {
        console.warn("[stage music] Could not decode", candidate, error);
      }
    }
    return null;
  }

  async prepare() {
    if (!this.ctx) return false;
    if (this.buffer && this.bufferUrl === this.track) return true;
    if (this.loading) {
      await this.loading;
      return this.prepare();
    }
    const track = this.track;
    this.loading = (async () => {
      const decoded = await this.fetchBuffer(track);
      if (!decoded || track !== this.track) return false;
      this.buffer = decoded;
      this.bufferUrl = track;
      return true;
    })();
    let ready;
    try {
      ready = await this.loading;
    } finally {
      this.loading = null;
    }
    return track === this.track ? ready : this.prepare();
  }

  loopRegion() {
    const duration = this.buffer ? this.buffer.duration : 0;
    const settings = this.settings || normalizeTrackSettings({});
    const start = clamp(settings.loopStartSec, 0, Math.max(0, duration - 0.2));
    const end = settings.loopEndSec === null || settings.loopEndSec === undefined
      ? duration
      : clamp(settings.loopEndSec, 0, duration);
    if (!(end > start + 0.2)) return { start: 0, end: duration, span: duration };
    return { start, end, span: end - start };
  }

  crossfadeSpan() {
    const { start, end, span } = this.loopRegion();
    const wanted = (this.settings && this.settings.crossfadeSec) || TRACK_DEFAULTS.crossfadeSec;
    if (span < 1) return { start, end, span, xfade: 0 };
    return { start, end, span, xfade: clamp(wanted, 0.3, Math.min(10, span / 2)) };
  }

  attachSource(offset, { fadeIn = 0, startAt = null } = {}) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.buffer;
    const node = this.ctx.createGain();
    const target = 1;
    node.gain.value = fadeIn > 0 ? 0 : target;
    source.connect(node);
    node.connect(this.ensureTrackGain());
    const when = startAt === null ? 0 : Math.max(0, startAt - this.ctx.currentTime);
    if (fadeIn > 0) {
      const now = this.ctx.currentTime + when;
      node.gain.setValueAtTime(0, now);
      node.gain.linearRampToValueAtTime(target, now + fadeIn);
    }
    source.start(when, Math.max(0, offset));
    return { source, node };
  }

  scheduleLoopCheck(delaySec) {
    this.clearLoopTimer();
    if (!this.source || !this.ctx) return;
    this.loopTimer = setTimeout(() => this.crossfadeStep(), Math.max(0, delaySec) * 1000);
  }

  startSeamless() {
    if (!this.buffer) return;
    const { start, end } = this.loopRegion();
    const source = this.ctx.createBufferSource();
    source.buffer = this.buffer;
    source.loop = true;
    if (start > 0) source.loopStart = start;
    if (end < this.buffer.duration) source.loopEnd = end;
    source.connect(this.ensureTrackGain());
    source.onended = () => {
      if (this.source !== source) return;
      this.source = null;
      this.sourceNode = null;
      try { source.disconnect(); } catch {}
      if (this.unlocked && this.isActiveScene()) this.play(0.4);
    };
    source.start(0);
    this.source = source;
    this.sourceNode = null;
  }

  startCrossfade() {
    const { start, end, span, xfade } = this.crossfadeSpan();
    if (!xfade || span - xfade < 0.3) {
      this.startSeamless();
      return;
    }
    const first = this.attachSource(0);
    this.source = first.source;
    this.sourceNode = first.node;
    this.scheduleNextCrossfade(end - xfade, start, span, xfade);
  }

  scheduleNextCrossfade(atOffset, start, span, xfade) {
    const delay = Math.max(0, atOffset - this.ctx.currentTime);
    this.clearLoopTimer();
    this.loopTimer = setTimeout(() => {
      if (!this.source || !this.ctx || !this.buffer) return;
      const next = this.attachSource(start, { fadeIn: xfade });
      const previous = this.source;
      const previousNode = this.sourceNode;
      if (previousNode) {
        const now = this.ctx.currentTime;
        previousNode.gain.cancelScheduledValues(now);
        previousNode.gain.setValueAtTime(previousNode.gain.value, now);
        previousNode.gain.linearRampToValueAtTime(0, now + xfade);
      }
      const stopAt = this.ctx.currentTime + xfade + 0.05;
      const extra = { source: previous, node: previousNode };
      this.extraSources.add(extra);
      previous.onended = () => {
        this.extraSources.delete(extra);
        try { previous.disconnect(); } catch {}
        try { extra.node && extra.node.disconnect(); } catch {}
      };
      try { previous.stop(stopAt); } catch {}
      this.source = next.source;
      this.sourceNode = next.node;
      this.scheduleNextCrossfade(this.ctx.currentTime + span - xfade, start, span, xfade);
    }, delay * 1000);
  }

  stopLoopingSources(fadeSec = 0) {
    this.clearLoopTimer();
    for (const extra of this.extraSources) {
      try { extra.source.stop(this.ctx ? this.ctx.currentTime + fadeSec : 0); } catch {}
    }
    this.extraSources.clear();
  }

  stopSource() {
    this.clearLoopTimer();
    const source = this.source;
    const node = this.sourceNode;
    this.source = null;
    this.sourceNode = null;
    if (source) {
      source.onended = null;
      try { source.stop(); } catch {}
      try { source.disconnect(); } catch {}
    }
    if (node) {
      try { node.disconnect(); } catch {}
    }
    for (const extra of this.extraSources) {
      try { extra.source.stop(); } catch {}
      try { extra.source.disconnect(); } catch {}
      try { extra.node && extra.node.disconnect(); } catch {}
    }
    this.extraSources.clear();
  }

  async startPlayback(fadeSec, { smooth = false } = {}) {
    if (!this.unlocked || !this.ctx || !this.isActiveScene()) return;
    if (this.ctx.state === "suspended") {
      try { await this.ctx.resume(); } catch {}
    }
    const ready = await this.prepare();
    if (!ready || !this.buffer || this.bufferUrl !== this.track || !this.unlocked || !this.isActiveScene()) return;
    if (this.source && this.bufferUrl === this.track) {
      this.applyLevel(fadeSec, { smooth });
      return;
    }
    this.stopSource();
    this.ensureTrackGain();
    const crossfade = this.settings && this.settings.loopMode === "crossfade";
    if (crossfade) this.startCrossfade();
    else this.startSeamless();
    this.applyLevel(fadeSec, { smooth });
  }

  play(fadeSec = FADE_SEC, options) {
    if (this.starting) return this.starting;
    this.starting = this.startPlayback(fadeSec, options).finally(() => { this.starting = null; });
    return this.starting;
  }

  stop(fadeSec = FADE_SEC) {
    this.cancelRestart();
    this.fadeOut(fadeSec);
    this.stopLoopingSources(fadeSec);
    const source = this.source;
    if (!source || !this.ctx) return;
    this.source = null;
    this.sourceNode = null;
    source.onended = () => { try { source.disconnect(); } catch {} };
    try { source.stop(this.ctx.currentTime + fadeSec + 0.05); } catch {}
  }

  setScene(phase, track, { gain, settings } = {}) {
    phase = normalizePhase(phase);
    const wasDucked = this.ducked;
    const wasSilent = this.silent;
    const wasPhase = this.phase;
    this.phase = phase;
    // The countdown has its own heartbeat and the score reveal only its bang, booms and
    // applause: theme music stays off for both (it returns with Standby).
    this.ducked = false;
    this.silent = phase === "SCORE_COUNTDOWN" || phase === "SCORE_REVEAL";
    // Going quiet is quick; a team's intro arrives with its screen; otherwise the usual slow fade.
    const enteringIntro = phase === "INTRO" && wasPhase !== phase;
    const fade = this.silent && !wasSilent ? SILENCE_FADE_SEC : enteringIntro ? INTRO_OUT_SEC : FADE_SEC;
    if (Number.isFinite(Number(gain)) && Number(gain) > 0) {
      this.trackGainValue = Number(gain);
      if (this.trackGainNode) this.trackGainNode.gain.value = this.trackGainValue;
    }
    let loopChanged = false;
    if (settings) {
      const normalized = normalizeTrackSettings(settings);
      const key = `${normalized.loopMode}:${normalized.crossfadeSec}:${normalized.loopStartSec}:${normalized.loopEndSec}`;
      loopChanged = Boolean(this.loopKey) && key !== this.loopKey;
      this.settings = normalized;
      this.loopKey = key;
    }
    const legacyTheme = track && track.startsWith("/assets/audio/") && !track.endsWith("royal_loop.ogg");
    const legacyFolk = track === "/assets/audio/folk_loop.mp3";
    if (legacyTheme && (phase === "STANDBY" || (legacyFolk && phase !== "INTRO"))) {
      track = DEFAULT_TRACK;
    }
    const trackChanged = Boolean(track && track !== this.track);
    if (trackChanged) {
      this.track = track;
      this.buffer = null;
      this.bufferUrl = null;
    }
    if (phase === "STANDBY" && wasPhase !== phase) {
      if (!this.unlocked) return;
      this.restart(FADE_SEC);
      return;
    }
    if (!this.unlocked) return;
    if (this.restartTimer && !trackChanged && wasPhase === phase) return;
    if ((trackChanged || loopChanged) && this.source) {
      // Topic change mid-scene: fade the old loop out completely, then start the
      // new one from zero — never two loops overlapping. Into an intro, the new one rises smoothly.
      if (enteringIntro) this.restart(INTRO_OUT_SEC, { inSec: INTRO_IN_SEC, smooth: true });
      else this.restart(fade);
      return;
    }
    const changed = trackChanged || loopChanged || wasDucked !== this.ducked || wasSilent !== this.silent || wasPhase !== phase;
    if (!this.source) {
      if (!this.silent) {
        if (enteringIntro) this.playFromStart(INTRO_IN_SEC, { smooth: true });
        else this.playFromStart(FADE_SEC);
      }
    } else if (enteringIntro) {
      // The same loop carries into the intro (no track change): it rises smoothly too.
      this.applyLevel(INTRO_IN_SEC, { smooth: true });
    } else this.applyLevel(changed ? fade : 0.15);
  }

  unlock() {
    sound.init();
    if (!this.ctx) return;
    if (this.ctx.state === "suspended") {
      try { this.ctx.resume(); } catch {}
    }
    const firstTime = !this.unlocked;
    this.unlocked = true;
    this.ensureGain();
    if (firstTime) this.prepare().then(() => { if (this.isActiveScene()) this.play(FADE_SEC); });
    else if (!this.source && this.isActiveScene()) this.play(FADE_SEC);
  }

  setVolume(value) {
    const volume = Number(value);
    if (!Number.isFinite(volume)) return;
    const next = Math.min(Math.max(volume, 0), 1);
    if (next === this.volume) return;
    this.volume = next;
    this.applyLevel(0.2);
    if (this.previewNode) this.previewNode.gain.value = this.muted ? 0 : Math.min(1, this.trackGainValue * this.volume);
  }

  setMuted(value) {
    const muted = Boolean(value);
    if (muted === this.muted) return;
    this.muted = muted;
    this.applyLevel(0.2);
    if (this.previewNode) this.previewNode.gain.value = this.muted ? 0 : Math.min(1, this.trackGainValue * this.volume);
  }

  /* ------------------------------------------------------------- preview */

  async previewStart(url, { gain } = {}) {
    if (!this.ctx || !url) return false;
    if (!this.unlocked) return false;
    if (Number.isFinite(Number(gain)) && Number(gain) > 0) this.trackGainValue = Number(gain);
    this.previewing = true;
    this.applyLevel(0.3);
    this.stopSource();
    const buffer = await this.fetchBuffer(url);
    if (!buffer) {
      this.previewing = false;
      if (this.isActiveScene()) this.play(FADE_SEC);
      return false;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const node = this.ctx.createGain();
    node.gain.value = this.muted ? 0 : Math.min(1, this.trackGainValue * this.volume);
    source.connect(node);
    node.connect(sound.outputNode());
    source.start(0);
    this.previewSource = source;
    this.previewNode = node;
    return true;
  }

  previewStop() {
    const source = this.previewSource;
    this.previewSource = null;
    if (source) {
      try { source.stop(); } catch {}
      try { source.disconnect(); } catch {}
    }
    if (this.previewNode) {
      try { this.previewNode.disconnect(); } catch {}
      this.previewNode = null;
    }
    if (!this.previewing) return;
    this.previewing = false;
    if (this.isActiveScene()) this.play(FADE_SEC);
    else this.applyLevel();
  }

  dispose() {
    this.cancelRestart();
    this.phase = null;
    this.previewing = false;
    this.previewStop();
    this.stop(0.4);
    this.stopSource();
    this.cache.clear();
    this.buffer = null;
    this.bufferUrl = null;
    this.ducked = false;
  }
}

export const music = new StageMusic();
