/**
 * Live-drawn countdown scenes, one per festival theme (owner, 23 Nov 2026: "create four new
 * videos for four themes ... match the theme components"). The supplied films looked soft and
 * grainy (the softness is in their frames, not the encoding) and their ripple pulsed with
 * their own speeding-up heartbeat, so it could never match the steady beat.
 *
 * These scenes are drawn on a canvas at the screen's real pixel density every frame, so they
 * stay sharp on any projector. Everything that moves with the beat (ripple rings, the digit's
 * thump, the glow and the sweep around the number) is computed from the same server clock
 * that schedules the heartbeat: one lub-dub, one ripple, one number per second.
 *
 * Same interface as the film player (start / reveal / abort / setPaused / retryPlayback /
 * destroy / isActive), so the stage drives either one.
 */

import { sound } from "../fx/audio.js";
import { createProfileHeartbeatChain, standardBeatBuffer, FILM_AUDIO, HEARTBEAT } from "./heartbeatChain.js";
import { compactBeatBuffer } from "../fx/speakerProfile.js";
import { heartbeatSoundFor, heartbeatBeatVariation } from "../show/audioConfig.js";
import { isSquareScreen } from "./stageAspect.js";
import { normalizeCountdownStyle } from "../show/revealLayout.js";

/** Backdrop kind of an event-type pack -> scene design. */
export const SCENE_THEME_BY_KIND = { marigold: "folk", temple: "classical", classical: "classical", chalkboard: "teachers", metro: "retrometro" };
export function sceneThemeFor(pack) {
  return SCENE_THEME_BY_KIND[pack?.backdrop?.kind] || "folk";
}

export const SCENE_TIMING = {
  revealDissolveMs: 650,  // the last frame dissolves straight into the score screen (no flash, no cut)
  beatFadeSec: 0.06,      // a heartbeat cut short (stop, abort) fades instead of clicking
  dubSec: 0.3,            // the heartbeat's lub-dub spacing (the film's own beat)
  rippleLifeSec: 1.7,     // how long a ripple travels outward before it fades
};

/** Where the countdown is, from seconds since it started. One beat per whole second. */
export function countdownState(elapsedSec, totalSec) {
  const total = Math.max(0, Number(totalSec) || 0);
  const t = Math.min(Math.max(Number(elapsedSec) || 0, 0), total);
  const beat = Math.floor(t + 1e-6);
  return {
    t,
    beat,
    digit: Math.max(1, Math.ceil(total - t - 1e-6)),
    sinceBeat: t - beat,
    progress: total ? t / total : 1,
    remaining: total - t,
  };
}

/** Beat envelope: a sharp lub on the second, a softer dub 0.3 s later. */
export function pulseAt(sinceBeat) {
  if (sinceBeat < 0) return 0;
  const lub = Math.exp(-sinceBeat * 6);
  const dub = sinceBeat >= SCENE_TIMING.dubSec ? 0.55 * Math.exp(-(sinceBeat - SCENE_TIMING.dubSec) * 7) : 0;
  return Math.max(lub, dub);
}

/** Beats (whole seconds from the countdown start) whose audio should be scheduled now. */
export function beatPlan(elapsedSec, totalSec, onsetSec, catchUpSec = HEARTBEAT.catchUpSec) {
  const plan = [];
  for (let at = 0; at < totalSec - 1e-3; at += 1) {
    const until = at - elapsedSec;
    if (until >= onsetSec) plan.push({ at, delay: until - onsetSec, offset: 0 });
    else if (until >= 0) plan.push({ at, delay: 0, offset: onsetSec - until });
    else if (-until <= catchUpSec) plan.push({ at, delay: 0, offset: onsetSec });
  }
  return plan;
}

/** The countdown's lub-dub. "film" is the supplied films' own first heartbeat (film 0.28-1.22 s,
    5 ms fade in, 60 ms fade out), saved once as a small WAV so the films are not needed; the
    natural sounds hold several different beats in 1 s slots (HEARTBEAT_SOUNDS in audioConfig.js,
    built by scripts/build-heartbeats.mjs). The operator picks one in Control -> Audio.
    An offline decoder works before the stage's audio is unlocked. */
export const HEARTBEAT_URL = "/assets/audio/heartbeat_beat.wav";
const heartbeatLoads = new Map();
export function loadCueHeartbeat(soundId = sound.heartbeatSound) {
  if (typeof OfflineAudioContext !== "function" || typeof fetch !== "function") return Promise.resolve(null);
  const item = heartbeatSoundFor(soundId);
  if (!heartbeatLoads.has(item.id)) {
    const load = (async () => {
      const response = await fetch(item.url, { cache: "force-cache" });
      if (!response.ok) return null;
      const decoder = new OfflineAudioContext(1, 1, 44100);
      const whole = await decoder.decodeAudioData(await response.arrayBuffer());
      const buffers = [];
      const variants = Math.max(1, item.variants || 1);
      if (variants === 1 || !(item.slotSec > 0)) buffers.push(whole);
      else {
        const slot = Math.round(item.slotSec * whole.sampleRate);
        for (let v = 0; v < variants && (v + 1) * slot <= whole.length; v++) {
          const part = decoder.createBuffer(whole.numberOfChannels, slot, whole.sampleRate);
          for (let c = 0; c < whole.numberOfChannels; c++) part.getChannelData(c).set(whole.getChannelData(c).subarray(v * slot, (v + 1) * slot));
          buffers.push(part);
        }
      }
      if (!buffers.length) return null;
      return { id: item.id, buffer: buffers[0], buffers, onsetSec: item.onsetSec ?? HEARTBEAT.onsetSec };
    })().catch(() => null);
    heartbeatLoads.set(item.id, load);
    // A failed load may be retried at the next countdown.
    load.then((result) => { if (!result && heartbeatLoads.get(item.id) === load) heartbeatLoads.delete(item.id); });
  }
  return heartbeatLoads.get(item.id);
}

/** Beat number `index` of a countdown: the buffer to play, its playback rate and level. */
export function beatFor(beat, index, seed, prepare = (buffer) => buffer) {
  const buffers = beat.buffers || [beat.buffer];
  const { variant, rate, gain } = heartbeatBeatVariation(beat.id, index, seed);
  return { buffer: prepare(buffers[variant % buffers.length]), rate, gain };
}

/** Build the selected sound's beats for the selected profile before a countdown needs them
    (tens of ms of work per beat). */
export function prepareHeartbeat(profile = "standard", soundId = sound.heartbeatSound) {
  if (typeof AudioBuffer !== "function") return Promise.resolve(false);
  return loadCueHeartbeat(soundId).then((beat) => {
    if (!beat) return false;
    for (const buffer of beat.buffers || [beat.buffer]) {
      if (profile === "compact") compactBeatBuffer(null, buffer);
      else standardBeatBuffer(null, buffer);
    }
    return true;
  }).catch(() => false);
}

/* One source per beat: its own rate, and its own gain when the level is varied. */
function playBeat(ctx, chain, { buffer, rate, gain }, when, offset = 0) {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  if (source.playbackRate && rate !== 1) source.playbackRate.value = rate;
  if (gain !== 1 && typeof ctx.createGain === "function") {
    const level = ctx.createGain();
    level.gain.value = gain;
    source.connect(level);
    level.connect(chain.input);
    source.addEventListener?.("ended", () => { try { level.disconnect(); } catch { /* gone */ } });
  } else {
    source.connect(chain.input);
  }
  source.start(when, offset);
  return source;
}

/**
 * Sound check: the countdown's own heartbeat, through the same path and speaker profile as
 * a real countdown, one lub-dub per second. Resolves to a stop function, or null when the
 * stage cannot play it (audio locked or the beat failed to load). `soundId` plays another
 * heartbeat sound than the selected one (the operator panel's "listen" buttons).
 */
export async function playHeartbeatPreview({ beats = 3, soundId = sound.heartbeatSound } = {}) {
  if (!sound.ctx) sound.init?.();
  const ctx = sound.ctx;
  if (!ctx) return null;
  if (ctx.state !== "running") {
    try { await ctx.resume?.(); } catch { return null; }
    if (ctx.state !== "running") return null;
  }
  const beat = await loadCueHeartbeat(soundId);
  if (!beat) return null;
  const target = typeof sound.heartbeatOutput === "function" ? sound.heartbeatOutput() : ctx.destination;
  const chain = createProfileHeartbeatChain(ctx, sound.speakerProfile, target);
  const level = sound.muted ? 0 : Math.min(1, Math.max(0, Number(sound.heartbeatVolume) || 0));
  chain.level.gain.value = level * 10 ** (chain.driveDb / 20);
  const prepare = (buffer) => (chain.bufferFor ? chain.bufferFor(buffer) : buffer);
  const seed = Math.floor(Math.random() * 1000);
  const now = ctx.currentTime + 0.05;
  const sources = [];
  for (let i = 0; i < beats; i++) sources.push(playBeat(ctx, chain, beatFor(beat, i, seed, prepare), now + i));
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const source of sources) {
      try { source.stop(); } catch { /* already ended */ }
    }
    setTimeout(() => { try { chain.level.disconnect(); } catch { /* gone */ } }, 200);
  };
  sources[sources.length - 1].onended = stop;
  return stop;
}

/* ------------------------------------------------------------------ drawing helpers */

const TAU = Math.PI * 2;
// How much the countdown darkens its theme background: a flat veil plus a deeper edge vignette.
export const BACKDROP_DIM = { base: 0.45, edge: 0.45 };
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const easeOut = (x) => 1 - (1 - x) ** 3;

function rgba(hex, alpha) {
  const h = String(hex || "#ffffff").replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6), 16) || 0;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/* ------------------------------------------------------------------ heart countdown */

/* Heart countdown (owner, 26 Nov 2026, with a reference video: "instead of a circular borders
   rotating place a heart outline which beats accordingly to timing and the outline lines go away
   as circular lines move ... the colour of outline shld match the theme ... option ... red").
   Measured on the reference: the heart contracts ~10 % twice per beat, ~0.33 s apart (lub, dub),
   then rests. Here it squeezes on the countdown's own lub and dub (the heartbeat sound), and each
   beat sends a heart-shaped echo outward that fades, as the circular ripples did. */
export const HEART = {
  scale: 21,            // design units per heart unit (the curve spans 32 x 29 units); wide screens
  squareScale: 24,      // square screens have room above and below for a larger heart
  contract: 0.09,       // squeeze on the lub (the dub squeezes 70 % of that)
  attackSec: 0.07,      // squeeze time
  release: 9,           // relax rate (1/s)
  // Echoes travel outward off the screen (owner, 26 Nov 2026: "the lines shld go outward of
  // screen"): accelerating, they reach 6.5x the heart's size, past every edge, as they fade.
  echoLifeSec: 2.2,
  echoGrow: 5.5,
  echoEase: 1.4,
  red: { color: "#ff3b4a", glow: "#ff1030" },
};

/* The classic heart curve, y pointing down, lobes at y ~ -12 and the tip at y = 17. */
const HEART_POINTS = Array.from({ length: 181 }, (_, i) => {
  const t = (i / 180) * TAU;
  return [16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))];
});

function heartPath(g, k) {
  g.beginPath();
  HEART_POINTS.forEach(([x, y], i) => (i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k)));
  g.closePath();
}

/** The heart's squeeze, 0..1: quick on the lub, a smaller one on the dub, relaxing in between. */
export function heartBeatAt(sinceBeat) {
  const squeeze = (dt) => (dt < 0 ? 0 : dt < HEART.attackSec ? dt / HEART.attackSec : Math.exp(-(dt - HEART.attackSec) * HEART.release));
  return Math.max(squeeze(sinceBeat), 0.7 * squeeze(sinceBeat - SCENE_TIMING.dubSec));
}

function offscreen(size) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.max(2, Math.round(size));
  return canvas;
}

/** Deterministic pseudo-random sequence (same scene every run). */
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function wobblyCircle(g, r, rand, wobble) {
  g.beginPath();
  for (let i = 0; i <= 120; i++) {
    const a = (i / 120) * TAU;
    const rr = r + (rand() - 0.5) * wobble;
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  g.closePath();
}

/* ------------------------------------------------------------------ the four designs */

/* Each design: palette from the event's theme pack, a font, a static ornament drawn once per
   screen size (then only rotated), a background, and its own ripple/digit styling. */
const DESIGNS = {
  folk: {
    font: "Bevan",
    background(g, w, h, s, c, time) {
      const bg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
      bg.addColorStop(0, rgba(c.secondary, 1));
      bg.addColorStop(0.45, rgba(c.deep, 1));
      bg.addColorStop(1, "#0d0308");
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
      // Slow sun-rays of saffron light.
      g.save();
      g.translate(w / 2, h / 2);
      g.rotate(time * 0.05);
      for (let i = 0; i < 16; i++) {
        g.rotate(TAU / 16);
        g.beginPath();
        g.moveTo(0, 0);
        g.arc(0, 0, Math.hypot(w, h), -0.05, 0.05);
        g.closePath();
        g.fillStyle = rgba(c.primary, 0.05);
        g.fill();
      }
      g.restore();
    },
    ornament(size, c) {
      const canvas = offscreen(size);
      const g = canvas.getContext("2d");
      const s = size / 1000;
      g.translate(size / 2, size / 2);
      // Two rings of marigold petals.
      for (const [radius, count, len, width, fill] of [[400, 36, 70, 30, c.primary], [320, 28, 82, 36, c.secondary]]) {
        for (let i = 0; i < count; i++) {
          g.save();
          g.rotate((i / count) * TAU + (count === 28 ? Math.PI / 28 : 0));
          g.translate(0, -radius * s);
          g.beginPath();
          g.moveTo(0, -len * s * 0.55);
          g.quadraticCurveTo(width * s * 0.55, 0, 0, len * s * 0.45);
          g.quadraticCurveTo(-width * s * 0.55, 0, 0, -len * s * 0.55);
          const grad = g.createLinearGradient(0, -len * s / 2, 0, len * s / 2);
          grad.addColorStop(0, rgba(c.accent, 0.95));
          grad.addColorStop(1, rgba(fill, 0.85));
          g.fillStyle = grad;
          g.fill();
          g.lineWidth = 2 * s;
          g.strokeStyle = rgba(c.deep, 0.6);
          g.stroke();
          g.restore();
        }
      }
      // Bead and line rings framing the number.
      g.strokeStyle = rgba(c.accent, 0.9);
      g.lineWidth = 4 * s;
      g.beginPath(); g.arc(0, 0, 255 * s, 0, TAU); g.stroke();
      g.lineWidth = 2 * s;
      g.beginPath(); g.arc(0, 0, 240 * s, 0, TAU); g.stroke();
      g.fillStyle = rgba(c.accent, 0.95);
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * TAU;
        g.beginPath(); g.arc(Math.cos(a) * 455 * s, Math.sin(a) * 455 * s, 4.5 * s, 0, TAU); g.fill();
      }
      return canvas;
    },
    spin: [0.06, -0.09],
    ring: (c) => ({ color: c.accent, glow: c.primary, width: 9 }),
    digit(g, text, size, c, pulse) {
      g.font = `400 ${size}px "Bevan", Georgia, serif`;
      const grad = g.createLinearGradient(0, -size / 2, 0, size / 2);
      grad.addColorStop(0, "#fff6d2");
      grad.addColorStop(0.5, rgba(c.accent, 1));
      grad.addColorStop(1, rgba(c.primary, 1));
      g.shadowColor = rgba(c.primary, 0.9);
      g.shadowBlur = size * (0.08 + 0.12 * pulse);
      g.lineWidth = size * 0.035;
      g.strokeStyle = rgba(c.deep, 0.95);
      g.strokeText(text, 0, 0);
      g.shadowBlur = 0;
      g.fillStyle = grad;
      g.fillText(text, 0, 0);
    },
    sparks: (c) => [c.accent, c.primary, "#fff0c0"],
  },

  classical: {
    font: "Cinzel",
    background(g, w, h, s, c, time) {
      const bg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
      bg.addColorStop(0, rgba(c.secondary, 1));
      bg.addColorStop(0.5, rgba(c.deep, 1));
      bg.addColorStop(1, "#07030a");
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
      // Temple arches standing at both sides.
      g.save();
      g.strokeStyle = rgba(c.primary, 0.16);
      g.lineWidth = 3 * s;
      for (const side of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const x = w / 2 + side * (560 + k * 130) * s;
          const archW = 110 * s;
          g.beginPath();
          g.moveTo(x - archW / 2, h);
          g.lineTo(x - archW / 2, h * 0.42);
          g.quadraticCurveTo(x, h * 0.42 - 120 * s, x + archW / 2, h * 0.42);
          g.lineTo(x + archW / 2, h);
          g.stroke();
        }
      }
      g.restore();
      // Breathing halo.
      const halo = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, 520 * s);
      halo.addColorStop(0, rgba(c.primary, 0.18 + 0.04 * Math.sin(time * 2)));
      halo.addColorStop(1, rgba(c.primary, 0));
      g.fillStyle = halo;
      g.fillRect(0, 0, w, h);
    },
    ornament(size, c) {
      const canvas = offscreen(size);
      const g = canvas.getContext("2d");
      const s = size / 1000;
      g.translate(size / 2, size / 2);
      g.strokeStyle = rgba(c.primary, 0.95);
      g.lineCap = "round";
      // Lotus: two layers of pointed petals drawn in fine gold line.
      for (const [inner, outer, count, alpha] of [[250, 400, 16, 0.95], [250, 340, 16, 0.6]]) {
        for (let i = 0; i < count; i++) {
          g.save();
          g.rotate((i / count) * TAU + (alpha < 0.9 ? Math.PI / count : 0));
          g.globalAlpha = alpha;
          g.lineWidth = 3 * s;
          g.beginPath();
          g.moveTo(0, -inner * s);
          g.quadraticCurveTo(55 * s, -(inner + outer) * s / 2, 0, -outer * s);
          g.quadraticCurveTo(-55 * s, -(inner + outer) * s / 2, 0, -inner * s);
          g.stroke();
          g.lineWidth = 1.5 * s;
          g.beginPath();
          g.moveTo(0, -inner * s - 10 * s);
          g.lineTo(0, -outer * s + 22 * s);
          g.stroke();
          g.restore();
        }
      }
      g.globalAlpha = 1;
      g.lineWidth = 3 * s;
      for (const r of [240, 228, 430]) { g.beginPath(); g.arc(0, 0, r * s, 0, TAU); g.stroke(); }
      // Diya flames around the outer ring.
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU;
        g.save();
        g.translate(Math.cos(a) * 462 * s, Math.sin(a) * 462 * s);
        g.rotate(a + Math.PI / 2);
        g.fillStyle = rgba(c.accent, 0.95);
        g.beginPath();
        g.moveTo(0, -16 * s);
        g.quadraticCurveTo(8 * s, -2 * s, 0, 6 * s);
        g.quadraticCurveTo(-8 * s, -2 * s, 0, -16 * s);
        g.fill();
        g.restore();
      }
      return canvas;
    },
    spin: [0.035, -0.05],
    ring: (c) => ({ color: c.primary, glow: c.accent, width: 6 }),
    digit(g, text, size, c, pulse, family) {
      g.font = family ? `400 ${size}px ${family}` : `700 ${size}px "Cinzel", "Bevan", Georgia, serif`;
      const grad = g.createLinearGradient(0, -size / 2, 0, size / 2);
      grad.addColorStop(0, "#fff7dd");
      grad.addColorStop(0.55, rgba(c.primary, 1));
      grad.addColorStop(1, "#a8701a");
      g.shadowColor = rgba(c.primary, 0.85);
      g.shadowBlur = size * (0.07 + 0.1 * pulse);
      g.fillStyle = grad;
      g.fillText(text, 0, 0);
      g.shadowBlur = 0;
      g.lineWidth = size * 0.012;
      g.strokeStyle = rgba("#fff4d6", 0.8);
      g.strokeText(text, 0, 0);
    },
    sparks: (c) => [c.primary, c.accent, "#fff3d2"],
  },

  teachers: {
    font: "Bevan",
    texture: null,
    background(g, w, h, s, c) {
      // Green board, chalk dust and old smudges (drawn once per size, then reused).
      if (!this.texture || this.texture.width !== w || this.texture.height !== h) {
        const t = document.createElement("canvas");
        t.width = w; t.height = h;
        const tg = t.getContext("2d");
        const bg = tg.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
        bg.addColorStop(0, rgba(c.secondary, 1));
        bg.addColorStop(1, rgba(c.deep, 1));
        tg.fillStyle = bg;
        tg.fillRect(0, 0, w, h);
        const rand = seeded(7);
        for (let i = 0; i < 26; i++) {
          const x = rand() * w, y = rand() * h, r = (120 + rand() * 260) * s;
          const smudge = tg.createRadialGradient(x, y, 0, x, y, r);
          smudge.addColorStop(0, rgba(c.ink, 0.05));
          smudge.addColorStop(1, rgba(c.ink, 0));
          tg.fillStyle = smudge;
          tg.fillRect(x - r, y - r, r * 2, r * 2);
        }
        tg.fillStyle = rgba(c.ink, 0.12);
        for (let i = 0; i < 2400; i++) tg.fillRect(rand() * w, rand() * h, 1.6 * s, 1.6 * s);
        this.texture = t;
      }
      g.drawImage(this.texture, 0, 0);
    },
    ornament(size, c) {
      const canvas = offscreen(size);
      const g = canvas.getContext("2d");
      const s = size / 1000;
      const rand = seeded(11);
      g.translate(size / 2, size / 2);
      g.strokeStyle = rgba(c.ink, 0.85);
      g.lineCap = "round";
      // Hand-drawn chalk circles: several light passes, like chalk on a board.
      for (const [r, passes] of [[250, 3], [262, 2], [430, 2]]) {
        for (let p = 0; p < passes; p++) {
          g.globalAlpha = 0.35;
          g.lineWidth = (5 - p) * s;
          wobblyCircle(g, r * s, rand, 7 * s);
          g.stroke();
        }
      }
      g.globalAlpha = 1;
      // Classroom doodles orbiting the number.
      const doodles = ["A", "B", "C", "+", "×", "÷", "π", "√", "=", "★", "1", "2", "3", "%", "∑", "?"];
      g.fillStyle = rgba(c.ink, 0.75);
      g.textAlign = "center";
      g.textBaseline = "middle";
      doodles.forEach((d, i) => {
        const a = (i / doodles.length) * TAU;
        g.save();
        g.translate(Math.cos(a) * 345 * s, Math.sin(a) * 345 * s);
        g.rotate(a + Math.PI / 2 + (rand() - 0.5) * 0.5);
        g.font = `400 ${(46 + rand() * 18) * s}px "Bevan", Georgia, serif`;
        g.fillText(d, 0, 0);
        g.restore();
      });
      // Chalk ticks like a clock face.
      g.globalAlpha = 0.7;
      g.lineWidth = 4 * s;
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * TAU;
        const r0 = (i % 5 ? 448 : 440) * s;
        g.beginPath();
        g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        g.lineTo(Math.cos(a) * 462 * s, Math.sin(a) * 462 * s);
        g.stroke();
      }
      return canvas;
    },
    spin: [0.025, 0],
    ring: (c) => ({ color: c.ink, glow: null, width: 7, dash: [26, 18] }),
    digit(g, text, size, c, pulse) {
      g.font = `400 ${size}px "Bevan", Georgia, serif`;
      // Chalk: a soft body plus a few offset passes so the edge looks drawn, not printed.
      g.fillStyle = rgba(c.ink, 0.9);
      g.shadowColor = rgba(c.ink, 0.35 + 0.3 * pulse);
      g.shadowBlur = size * 0.05;
      g.fillText(text, 0, 0);
      g.shadowBlur = 0;
      g.globalAlpha = 0.25;
      for (const [dx, dy] of [[-3, 2], [2, -3], [3, 3]]) g.fillText(text, dx * size / 340, dy * size / 340);
      g.globalAlpha = 1;
      g.lineWidth = size * 0.01;
      g.strokeStyle = rgba(c.primary, 0.85);
      g.strokeText(text, 0, 0);
    },
    sparks: (c) => [c.ink, c.ink, c.primary],
  },

  retrometro: {
    font: "Audiowide",
    background(g, w, h, s, c, time) {
      g.fillStyle = rgba(c.deep, 1);
      g.fillRect(0, 0, w, h);
      const horizon = h * 0.62;
      const sky = g.createLinearGradient(0, 0, 0, horizon);
      sky.addColorStop(0, "#05050a");
      sky.addColorStop(1, rgba(c.secondary, 0.35));
      g.fillStyle = sky;
      g.fillRect(0, 0, w, horizon);
      // Neon grid floor scrolling towards the audience.
      g.save();
      g.beginPath();
      g.rect(0, horizon, w, h - horizon);
      g.clip();
      g.strokeStyle = rgba(c.secondary, 0.55);
      g.lineWidth = 2 * s;
      for (let i = -14; i <= 14; i++) {
        g.beginPath();
        g.moveTo(w / 2 + i * 40 * s, horizon);
        g.lineTo(w / 2 + i * 260 * s, h);
        g.stroke();
      }
      const scroll = (time * 0.6) % 1;
      for (let k = 0; k < 12; k++) {
        const z = (k + scroll) / 12;
        const y = horizon + (h - horizon) * z * z;
        g.globalAlpha = 0.25 + 0.6 * z;
        g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
      }
      g.restore();
      g.strokeStyle = rgba(c.primary, 0.9);
      g.lineWidth = 3 * s;
      g.beginPath(); g.moveTo(0, horizon); g.lineTo(w, horizon); g.stroke();
      // City skyline bars along the horizon.
      const rand = seeded(5);
      g.fillStyle = rgba(c.secondary, 0.35);
      for (let x = 0; x < w; x += 46 * s) {
        const bh = (40 + rand() * 150) * s;
        if (Math.abs(x - w / 2) > 330 * s) g.fillRect(x, horizon - bh, 34 * s, bh);
      }
    },
    ornament(size, c) {
      const canvas = offscreen(size);
      const g = canvas.getContext("2d");
      const s = size / 1000;
      g.translate(size / 2, size / 2);
      // Vinyl grooves.
      g.strokeStyle = rgba(c.ink, 0.12);
      g.lineWidth = 1.5 * s;
      for (let r = 270; r <= 420; r += 9) { g.beginPath(); g.arc(0, 0, r * s, 0, TAU); g.stroke(); }
      // Segmented neon ring, lime and electric blue.
      for (let i = 0; i < 36; i++) {
        const a0 = (i / 36) * TAU + 0.02;
        const a1 = ((i + 1) / 36) * TAU - 0.05;
        g.strokeStyle = i % 2 ? rgba(c.secondary, 1) : rgba(c.primary, 1);
        g.lineWidth = 12 * s;
        g.beginPath(); g.arc(0, 0, 450 * s, a0, a1); g.stroke();
      }
      g.strokeStyle = rgba(c.primary, 1);
      g.lineWidth = 5 * s;
      g.beginPath(); g.arc(0, 0, 250 * s, 0, TAU); g.stroke();
      return canvas;
    },
    spin: [0.12, 0],
    ring: (c) => ({ color: c.primary, glow: c.secondary, width: 8 }),
    digit(g, text, size, c, pulse, family) {
      g.font = family ? `400 ${size * 0.92}px ${family}` : `400 ${size * 0.92}px "Audiowide", "Bevan", sans-serif`;
      // Neon tube: wide blue glow, lime tube, white-hot core.
      g.shadowColor = rgba(c.secondary, 1);
      g.shadowBlur = size * (0.1 + 0.12 * pulse);
      g.lineWidth = size * 0.05;
      g.strokeStyle = rgba(c.primary, 1);
      g.strokeText(text, 0, 0);
      g.shadowBlur = 0;
      g.lineWidth = size * 0.016;
      g.strokeStyle = "rgba(255, 255, 255, 0.95)";
      g.strokeText(text, 0, 0);
    },
    sparks: (c) => [c.primary, c.secondary, "#ffffff"],
  },
};

/* ------------------------------------------------------------------ the player */

/* font: "bevan" draws every theme's numbers in the Teacher's Dance lettering (stageFonts.js);
   "theme" keeps each design's own face. */
export function createCountdownScene(container, { pack = null, loadHeartbeat = () => Promise.resolve(null), font = "theme", countdownStyle = () => undefined } = {}) {
  const themeName = sceneThemeFor(pack);
  const design = DESIGNS[themeName];
  const digitFamily = font === "bevan" && design.font !== "Bevan" ? '"Bevan", Georgia, serif' : null;
  const palette = {
    primary: "#ffd23f", secondary: "#e01e5a", accent: "#ffd76d", ink: "#fff8ea", deep: "#160a14",
    ...(pack?.palette || {}),
  };

  const layer = document.createElement("div");
  layer.className = "stage-film stage-countdown-scene";
  layer.dataset.theme = themeName;
  layer.hidden = true;
  const canvas = document.createElement("canvas");
  canvas.className = "stage-countdown-canvas";
  canvas.setAttribute("aria-hidden", "true");
  layer.appendChild(canvas);
  container.appendChild(layer);

  let startedAt = 0;
  let totalSec = 7;
  let paused = false;
  let pausedAt = null;
  let finished = false;
  let revealed = false;
  let frame = null;
  let ornament = null;
  let ornamentSize = 0;
  let sparks = [];
  let chain = null;
  let beat = null;
  const beatSeed = Math.floor(Math.random() * 1000); // a different run of beats each countdown
  let beatSources = [];
  let plannedFrom = null;
  let watchedCtx = null;
  let lastLevel = -1;
  let stopping = false;
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // Signed: negative while the scene is prepared ahead of its start (the stage's crossfade
  // from the intro), so the first beat is scheduled for the real start, not now.
  let holdFinal = false;    // revealing: keep drawing the countdown's last frame
  const rawElapsedSec = () => {
    if (holdFinal) return totalSec;
    const at = paused && pausedAt ? pausedAt : Date.now();
    return (at - startedAt) / 1000;
  };
  const elapsedSec = () => Math.max(0, rawElapsedSec());

  /* -------------------------------------------------------------- audio */

  function applyLevel() {
    if (!chain) return;
    // The operator switched speaker profile mid-countdown: rebuild the path and re-plan.
    if (chain.profile !== (sound.speakerProfile || "standard") || chain.target !== heartbeatTarget(chain.ctx)) {
      rebuildChain();
      return;
    }
    const level = Math.min(1, Math.max(0, Number.isFinite(Number(sound.heartbeatVolume)) ? Number(sound.heartbeatVolume) : 1));
    const value = sound.muted ? 0 : level;
    if (value === lastLevel) return;
    lastLevel = value;
    chain.level.gain.setTargetAtTime(value * 10 ** ((chain.driveDb ?? FILM_AUDIO.driveDb) / 20), chain.ctx.currentTime, 0.02);
  }

  function heartbeatTarget(ctx) {
    return typeof sound.heartbeatOutput === "function" ? sound.heartbeatOutput() : ctx.destination;
  }

  function buildChain(ctx) {
    const target = heartbeatTarget(ctx);
    const built = createProfileHeartbeatChain(ctx, sound.speakerProfile, target);
    return { ctx, target, ...built };
  }

  const offProfileChange = typeof sound.onSpeakerProfileChange === "function"
    ? sound.onSpeakerProfileChange(() => { if (chain && !finished && !revealed) rebuildChain(); })
    : null;

  function rebuildChain() {
    if (stopping) return; // fading out after abort(): no new beats
    stopBeats();
    try { chain.level.disconnect(); } catch { /* already gone */ }
    try {
      chain = buildChain(chain.ctx);
    } catch {
      chain = null;
      return;
    }
    lastLevel = -1;
    applyLevel();
    scheduleBeats();
  }

  /* fadeSec > 0 when a beat may be cut mid-sound (reveal, abort, tear-down, pause): the whole
     heartbeat input fades out first, so it ends smoothly instead of clicking. Re-planning (a
     profile switch, retime) stops at once: its next beat may start within the fade. */
  function stopBeats({ fadeSec = 0 } = {}) {
    const ctx = chain?.ctx;
    const input = chain?.input;
    const fading = fadeSec > 0 && ctx && input?.gain && beatSources.length;
    const at = fading ? ctx.currentTime + fadeSec : 0;
    if (fading) {
      const now = ctx.currentTime;
      input.gain.cancelScheduledValues(now);
      input.gain.setValueAtTime(input.gain.value, now);
      input.gain.linearRampToValueAtTime(0, at);
      input.gain.setValueAtTime(1, at + 0.02);
    }
    for (const source of beatSources) {
      try { source.stop(at); } catch { /* already ended */ }
    }
    beatSources = [];
    plannedFrom = null;
  }

  function scheduleBeats() {
    if (!chain || !beat || paused || finished || revealed) return;
    const elapsed = rawElapsedSec();
    const key = Math.round(elapsed * 10);
    if (key === plannedFrom && beatSources.length) return;
    stopBeats();
    plannedFrom = key;
    const now = chain.ctx.currentTime;
    const prepare = (buffer) => (chain.bufferFor ? chain.bufferFor(buffer) : buffer);
    for (const { at, delay, offset } of beatPlan(elapsed, totalSec, beat.onsetSec)) {
      // Each digit's beat: its own variant, pitch and level (fixed per digit, so a re-plan
      // never changes a beat already heard).
      beatSources.push(playBeat(chain.ctx, chain, beatFor(beat, Math.round(at), beatSeed, prepare), now + delay, offset));
    }
  }

  function onContextState() {
    if (!finished && !revealed) syncAudio();
  }

  function syncAudio() {
    if (finished || revealed) return;
    if (!sound.ctx) sound.init?.();
    const ctx = sound.ctx;
    if (!ctx) return;
    if (watchedCtx !== ctx) {
      watchedCtx?.removeEventListener?.("statechange", onContextState);
      watchedCtx = ctx;
      ctx.addEventListener?.("statechange", onContextState);
    }
    if (ctx.state !== "running") {
      try { Promise.resolve(ctx.resume?.()).catch(() => {}); } catch { /* not resumable */ }
      return;
    }
    if (!chain) {
      try {
        chain = buildChain(ctx);
      } catch {
        chain = null;
        return;
      }
      lastLevel = -1;
    }
    applyLevel();
    scheduleBeats();
  }

  /* -------------------------------------------------------------- picture */

  function fit() {
    const dpr = Math.min(2.5, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
    const w = Math.max(2, Math.round((canvas.clientWidth || layer.clientWidth || 1920) * dpr));
    const h = Math.max(2, Math.round((canvas.clientHeight || layer.clientHeight || 1080) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    // Square screens: the ornament fills ~65 % of the square, clear of the team rail, instead of the wide design's
    // height-limited size, which left it small with empty bands (see stageAspect.js).
    const s = isSquareScreen(w, h) ? Math.min(w, h) / 1540 : Math.min(w / 1920, h / 1080);
    const size = Math.round(1000 * s);
    if (!ornament || ornamentSize !== size) {
      ornament = design.ornament(size, palette);
      ornamentSize = size;
      const rand = seeded(themeName.length * 97);
      const colors = design.sparks(palette);
      sparks = Array.from({ length: 46 }, (_, i) => ({
        angle: rand() * TAU, radius: 0.3 + rand() * 0.7, speed: 0.03 + rand() * 0.06,
        size: (1.5 + rand() * 3.5), color: colors[i % colors.length], twinkle: rand() * TAU,
      }));
    }
    return { w, h, s };
  }

  function drawRipples(g, w, h, s, state) {
    const style = design.ring(palette);
    const { t } = state;
    const life = SCENE_TIMING.rippleLifeSec;
    for (let b = Math.max(0, Math.floor(t - life)); b <= state.beat; b++) {
      for (const [lag, strength] of [[0, 1], [SCENE_TIMING.dubSec, 0.55]]) {
        const age = t - b - lag;
        if (age < 0 || age > life) continue;
        const k = age / life;
        const radius = (255 + 720 * easeOut(k)) * s;
        const alpha = (1 - k) ** 2 * strength;
        g.save();
        if (style.dash) g.setLineDash(style.dash.map((d) => d * s));
        if (style.glow && !reduced) {
          g.strokeStyle = rgba(style.glow, alpha * 0.35);
          g.lineWidth = style.width * 3.2 * s * (1 - k * 0.6);
          g.beginPath(); g.arc(w / 2, h / 2, radius, 0, TAU); g.stroke();
        }
        g.strokeStyle = rgba(style.color, alpha);
        g.lineWidth = Math.max(1.5, style.width * s * (1 - k * 0.7));
        g.beginPath(); g.arc(w / 2, h / 2, radius, 0, TAU); g.stroke();
        g.restore();
      }
    }
  }

  function heartColors(style) {
    if (style === "heart-red") return HEART.red;
    const ring = design.ring(palette);
    return { color: ring.color, glow: ring.glow || ring.color };
  }

  /* The heart: echoes travelling outward (like the old ripples), then the beating outline with
     a faint wireframe inside it, after the reference's glowing mesh heart. */
  function drawHeart(g, w, h, s, state, waiting, style) {
    const { color, glow } = heartColors(style);
    const k = (isSquareScreen(w, h) ? HEART.squareScale : HEART.scale) * s;
    const cx = w / 2;
    const cy = h / 2 - 22 * s;   // the number (at h/2 + 10s) sits in the heart's body
    g.save();
    g.lineJoin = "round";
    if (!waiting) {
      const life = HEART.echoLifeSec;
      for (let b = Math.max(0, Math.floor(state.t - life)); b <= state.beat; b++) {
        for (const [lag, strength] of [[0, 1], [SCENE_TIMING.dubSec, 0.55]]) {
          const age = state.t - b - lag;
          if (age < 0 || age > life) continue;
          const q = age / life;
          const grow = 1 + HEART.echoGrow * q ** HEART.echoEase;
          const alpha = (1 - q) ** 1.2 * strength * 0.85;
          g.save();
          g.translate(cx, cy);
          g.scale(grow, grow);
          if (!reduced) { g.shadowColor = rgba(glow, alpha); g.shadowBlur = 16 * s; }
          g.strokeStyle = rgba(color, alpha);
          g.lineWidth = Math.max(1.5, 5 * s) / grow;   // the same width on screen at any size
          heartPath(g, k);
          g.stroke();
          g.restore();
        }
      }
    }
    const beat = waiting || reduced ? 0 : heartBeatAt(state.sinceBeat);
    const size = 1 - HEART.contract * beat;
    g.translate(cx, cy);
    g.scale(size, size);
    // Soft body and a faint wireframe, clipped to the heart.
    heartPath(g, k);
    g.fillStyle = rgba(glow, 0.1 + 0.08 * beat);
    g.fill();
    g.save();
    heartPath(g, k);
    g.clip();
    const step = 15 * s;
    g.lineWidth = Math.max(1, 1.2 * s);
    g.strokeStyle = rgba(color, 0.14 + 0.08 * beat);
    for (let x = -16 * k; x <= 16 * k; x += step) { g.beginPath(); g.moveTo(x, -13 * k); g.lineTo(x, 18 * k); g.stroke(); }
    g.strokeStyle = rgba(color, 0.07 + 0.05 * beat);
    for (let y = -13 * k; y <= 18 * k; y += step) { g.beginPath(); g.moveTo(-17 * k, y); g.lineTo(17 * k, y); g.stroke(); }
    g.restore();
    // The glowing outline, with a hot core that brightens on each squeeze.
    if (!reduced) { g.shadowColor = rgba(glow, 1); g.shadowBlur = (30 + 34 * beat) * s; }
    g.strokeStyle = rgba(color, 0.97);
    g.lineWidth = 9 * s;
    heartPath(g, k);
    g.stroke();
    g.shadowBlur = 0;
    g.strokeStyle = rgba("#ffffff", 0.3 + 0.35 * beat);
    g.lineWidth = 2 * s;
    heartPath(g, k);
    g.stroke();
    g.restore();
  }

  function drawSparks(g, w, h, s, time, pulse) {
    const reach = Math.hypot(w, h) / 2;
    for (const p of sparks) {
      const r = ((p.radius + time * p.speed) % 1) * reach;
      if (r < 300 * s) continue;
      const x = w / 2 + Math.cos(p.angle) * r;
      const y = h / 2 + Math.sin(p.angle) * r;
      g.globalAlpha = 0.35 + 0.35 * Math.sin(time * 3 + p.twinkle) ** 2 + 0.3 * pulse;
      g.fillStyle = p.color;
      g.beginPath(); g.arc(x, y, p.size * s, 0, TAU); g.fill();
    }
    g.globalAlpha = 1;
  }

  /* Darken only the theme background, so the number, ring, ornament and sparks drawn
     after it stand out. The veil deepens toward the edges and stays lighter at the centre. */
  function dimBackground(g, w, h) {
    g.fillStyle = `rgba(0, 0, 0, ${BACKDROP_DIM.base})`;
    g.fillRect(0, 0, w, h);
    const edge = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.hypot(w, h) / 2);
    edge.addColorStop(0, "rgba(0, 0, 0, 0)");
    edge.addColorStop(1, `rgba(0, 0, 0, ${BACKDROP_DIM.edge})`);
    g.fillStyle = edge;
    g.fillRect(0, 0, w, h);
  }

  function draw() {
    frame = null;
    if (finished) return;
    const g = canvas.getContext("2d");
    if (!g) return;
    const { w, h, s } = fit();
    const state = countdownState(elapsedSec(), totalSec);
    // Before the start: a calm first number (no thump, no ripple) that comes alive on time.
    const waiting = rawElapsedSec() < 0;
    const pulse = waiting ? 0 : pulseAt(state.sinceBeat);
    const time = reduced ? 0 : state.t;

    design.background(g, w, h, s, palette, time);
    dimBackground(g, w, h);
    if (!reduced) drawSparks(g, w, h, s, time, pulse);

    // Beat glow behind the ornament.
    const glow = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, 520 * s);
    glow.addColorStop(0, rgba(palette.glow?.startsWith?.("#") ? palette.glow : palette.primary, 0.18 + 0.32 * pulse));
    glow.addColorStop(1, rgba(palette.primary, 0));
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);

    const style = normalizeCountdownStyle(countdownStyle());
    if (style === "rings") {
      // Ornament: drawn once, only rotated and gently swelled on each beat.
      g.save();
      g.translate(w / 2, h / 2);
      const swell = 1 + 0.025 * pulse;
      g.scale(swell, swell);
      g.rotate(time * design.spin[0]);
      g.drawImage(ornament, -ornamentSize / 2, -ornamentSize / 2);
      g.restore();

      if (!waiting) drawRipples(g, w, h, s, state);

      // The sweep around the number fills once per second, so it closes on every beat.
      g.save();
      g.translate(w / 2, h / 2);
      g.strokeStyle = rgba(design.ring(palette).color, 0.9);
      g.lineCap = "round";
      g.lineWidth = 8 * s;
      g.beginPath();
      g.arc(0, 0, 222 * s, -Math.PI / 2, -Math.PI / 2 + TAU * state.sinceBeat);
      g.stroke();
      g.restore();
    } else {
      drawHeart(g, w, h, s, state, waiting, style);
    }

    // The number, with a thump on the lub.
    g.save();
    g.translate(w / 2, h / 2 + 10 * s);
    const thump = 1 + 0.085 * pulse;
    g.scale(thump, thump);
    g.textAlign = "center";
    g.textBaseline = "middle";
    design.digit(g, String(state.digit), 300 * s, palette, pulse, digitFamily);
    g.restore();

    // No flash at the end (owner, 25 Nov 2026: no black or white screens): the last frame
    // dissolves straight into the score screen.

    applyLevel();
    if (!paused && typeof requestAnimationFrame === "function") frame = requestAnimationFrame(draw);
  }

  function startLoop() {
    if (frame === null && !finished && typeof requestAnimationFrame === "function") frame = requestAnimationFrame(draw);
  }

  function stopLoop() {
    if (frame !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    frame = null;
  }

  function teardown() {
    finished = true;
    offProfileChange?.();
    stopLoop();
    stopBeats({ fadeSec: SCENE_TIMING.beatFadeSec });
    watchedCtx?.removeEventListener?.("statechange", onContextState);
    watchedCtx = null;
    layer.hidden = true;
    layer.remove();
  }

  async function fontsReady() {
    try {
      if (typeof document === "undefined" || !document.fonts?.load) return;
      await Promise.race([
        Promise.all([document.fonts.load(`400 120px "${design.font}"`), document.fonts.load('400 120px "Bevan"')]),
        new Promise((done) => setTimeout(done, 600)),
      ]);
    } catch { /* fall back to the next font in the stack */ }
  }

  return {
    themeName,
    async start({ startedAt: start, durationMs = 7000, paused: startPaused = false, pausedAt: startPausedAt = null } = {}) {
      startedAt = Number(start) || Date.now();
      totalSec = Math.max(0.5, (Number(durationMs) || 7000) / 1000);
      paused = Boolean(startPaused);
      pausedAt = paused ? Number(startPausedAt) || Date.now() : null;
      finished = false;
      revealed = false;
      stopping = false;
      if (!canvas.getContext || !canvas.getContext("2d")) {
        layer.remove();
        return false;
      }
      sound.init?.();
      // The heartbeat is normally cut long before (during standby/intro); a late one joins
      // from the next number.
      Promise.resolve(loadHeartbeat()).catch(() => null).then((cut) => {
        if (!cut || finished) return;
        beat = cut;
        syncAudio();
      });
      await fontsReady();
      if (finished) return false;
      layer.hidden = false;
      draw();
      startLoop();
      syncAudio();
      return true;
    },

    /* The countdown ends: hold its last frame and dissolve it into the score screen, which
       is already in place underneath. The stage's bang marks the moment. */
    reveal() {
      if (finished || revealed) return;
      revealed = true;
      stopBeats({ fadeSec: SCENE_TIMING.beatFadeSec });
      if (layer.hidden) {
        teardown();
        return;
      }
      holdFinal = true;
      frame = null;
      draw();
      stopLoop();
      layer.style.transition = `opacity ${SCENE_TIMING.revealDissolveMs}ms cubic-bezier(0.4, 0, 0.2, 1)`;
      void layer.offsetWidth; // start the transition from the drawn frame
      layer.style.opacity = "0";
      setTimeout(() => { if (!finished) teardown(); }, SCENE_TIMING.revealDissolveMs + 60);
    },

    /** Fade the whole countdown layer (the stage's crossfade from the intro). */
    fadeTo(opacity, ms = 0, easing = "ease") {
      if (finished || revealed || stopping) return;
      if (ms > 0 && !layer.hidden) {
        layer.style.transition = `opacity ${ms}ms ${easing}`;
        void layer.offsetWidth; // start from the opacity on screen now
      } else {
        layer.style.transition = "none";
      }
      layer.style.opacity = String(opacity);
    },

    /** Keep a stage element (the team rail) on this layer so it dissolves with the picture. */
    carry(element) {
      if (!element || finished) return;
      const style = typeof getComputedStyle === "function" ? getComputedStyle(element) : null;
      if (style) {
        element.style.transform = style.transform;
        element.style.opacity = style.opacity;
      }
      element.style.animation = "none";
      layer.appendChild(element);
    },

    abort() {
      if (finished) return;
      stopping = true;
      stopBeats({ fadeSec: SCENE_TIMING.beatFadeSec * 2 });
      layer.style.transition = "opacity 300ms ease";
      layer.style.opacity = "0";
      setTimeout(() => { if (!finished) teardown(); }, 330);
    },

    setPaused(next) {
      if (finished || revealed) return;
      const value = Boolean(next);
      if (value === paused) return;
      if (value) {
        pausedAt = Date.now();
        paused = true;
        stopBeats({ fadeSec: SCENE_TIMING.beatFadeSec });
        stopLoop();
        draw();
      } else {
        if (pausedAt) startedAt += Date.now() - pausedAt;
        pausedAt = null;
        paused = false;
        startLoop();
        syncAudio();
      }
    },

    retryPlayback() {
      if (finished) return;
      syncAudio();
    },

    /** Move the start to the server's exact time (a prepared scene is a few ms off). */
    retime(nextStartedAt, durationMs) {
      const next = Number(nextStartedAt);
      if (finished || !Number.isFinite(next)) return;
      const total = Number(durationMs) > 0 ? Math.max(0.5, Number(durationMs) / 1000) : totalSec;
      if (next === startedAt && total === totalSec) return;
      if (paused && pausedAt) pausedAt += next - startedAt;
      startedAt = next;
      totalSec = total;
      if (!paused) {
        stopBeats();
        scheduleBeats();
      }
    },

    isActive() {
      return !finished;
    },

    destroy() {
      if (finished && !layer.isConnected) return;
      teardown();
    },
  };
}
