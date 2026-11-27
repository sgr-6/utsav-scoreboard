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
  halfWidth: 336,       // design units; the heart is 2 half-widths wide and 1.77 tall (wide screens)
  squareHalfWidth: 384, // square screens have room above and below for a larger heart
  digitAt: 0.8,         // the number sits this far (in half-widths) below the top of the lobes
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

/* The heart outline the owner chose (26 Nov 2026, a reference image: "use this type of shape"),
   measured from it in half-widths, y down from the top of the lobes: each lobe is a circle of
   radius 0.52 centred 0.48 from the middle at y 0.52, so the notch is a shallow sharp V at y 0.32;
   from each circle a gently bulging side runs down to a softly rounded tip at y 1.77. */
export const HEART_SHAPE = { lobeX: 0.48, lobeY: 0.52, lobeR: 0.52, tipY: 1.77 };

function buildHeartPoints({ lobeX, lobeY, lobeR, tipY }, steps = 90) {
  // The notch, where the right circle crosses the middle (~201 degrees).
  const notch = Math.PI + Math.atan2(Math.sqrt(lobeR ** 2 - lobeX ** 2), lobeX);
  const right = [];
  // The round lobe, over the top to its widest point (x = 1, heading straight down).
  for (let i = 0; i <= steps; i++) {
    const a = notch + (TAU - notch) * (i / steps);
    right.push([lobeX + lobeR * Math.cos(a), lobeY + lobeR * Math.sin(a)]);
  }
  // The side: a cubic from the widest point that bulges out like the reference (0.75 wide at
  // y 1.14, 0.38 at y 1.5) and meets the tip at about 30 degrees, a softly blunt point.
  const [tx, ty] = right[right.length - 1];
  const c1 = [tx, ty + 0.48];
  const c2 = [0.45, tipY - 0.27];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    right.push([
      u ** 3 * tx + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0],
      u ** 3 * ty + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * tipY,
    ]);
  }
  // The left half mirrors the right, traced from the tip back up to the notch.
  const left = right.slice(0, -1).reverse().map(([x, y]) => [-x, y]);
  return [...right, ...left];
}
export const HEART_POINTS = buildHeartPoints(HEART_SHAPE);
const HEART_LENGTH = HEART_POINTS.reduce(
  (sum, [x, y], i) => (i ? sum + Math.hypot(x - HEART_POINTS[i - 1][0], y - HEART_POINTS[i - 1][1]) : 0), 0);

/* The outline at half-width hw, with the number's spot (HEART.digitAt) at the origin. */
function heartPath(g, hw) {
  const dy = HEART.digitAt;
  g.beginPath();
  HEART_POINTS.forEach(([x, y], i) => (i ? g.lineTo(x * hw, (y - dy) * hw) : g.moveTo(x * hw, (y - dy) * hw)));
  g.closePath();
}

/* Suspense (owner, 26 Nov 2026: "can u make more interesting and suspense type"). The beat stays
   one per second (the owner wanted a steady heartbeat), so the tension builds in intensity:
   - a heart-monitor trace runs in from both screen edges and each spike reaches the heart exactly
     as it beats;
   - a spotlight closes in, the heart grows a little and beats harder, the echoes brighten;
   - each new number punches in while the old one bursts outward and fades;
   - in the last three seconds every beat gives a small shake and a theme-coloured edge glow. */
export const SUSPENSE = {
  ecgTravelSec: 0.65,   // a spike takes this long from the screen edge to the heart
  ecgAmp: 90,           // design units, at the start (grows with the build-up)
  growFrom: 0.94,       // heart size at 7 ...
  growTo: 1.04,         // ... and at 1
  squeezeBoost: 0.6,    // the squeeze is this much harder by the end
  spotlight: 0.62,      // edge darkness at the end
  finalSec: 3,          // the last seconds: shake and edge glow
  shake: 7,             // design units, on the lub
  punchSec: 0.24,       // the new number punches in over this time
  burstSec: 0.2,        // the old number bursts outward, faint, and is gone in this time
  burstAlpha: 0.45,     // its opacity as it starts (the new number always reads first)
};

/* Countdown -> score screen with a heart look (owner, 26 Nov 2026: "keep an good transition from
   countdown to score ... it looks bland"): a heart-shaped window opens from the centre of the heart,
   slowly at first, then rushing out past every edge, with a glowing rim in the heart's colour; the
   score screen (already in place underneath) shows through it. No black or white frame. */
export const REVEAL_WIPE = {
  durationMs: 1000,
  maxScale: 7.5,        // the window ends this many times the heart's size: past every corner
  ease: 2.4,            // scale grows as t^ease: a slow opening, then a rush
  rim: 16,              // design units, the rim's width on screen
};

/** The window's size (in heart sizes) at a point 0..1 through the reveal. */
export function revealWipeScale(q) {
  return REVEAL_WIPE.maxScale * clamp01(q) ** REVEAL_WIPE.ease;
}

/** 0 at the start of the countdown, 1 at its end, eased so most of the build-up comes late. */
export function suspenseAt(elapsedSec, totalSec) {
  const x = clamp01(totalSec > 0 ? elapsedSec / totalSec : 0);
  return x * x * (3 - 2 * x) * 0.6 + x ** 3 * 0.4;
}

/** The monitor trace (0 = flat line) at a time relative to the last beat, in seconds: a small P
    wave, the sharp QRS spike on the lub, a T wave, and a smaller spike on the dub. */
export function ecgAt(sinceBeat) {
  let q = ((sinceBeat % 1) + 1) % 1;
  if (q > 0.5) q -= 1;
  const bump = (centre, width, height) => height * Math.exp(-(((q - centre) / width) ** 2));
  return bump(-0.16, 0.035, 0.12) + bump(-0.028, 0.008, -0.16) + bump(0, 0.012, 1)
    + bump(0.03, 0.01, -0.3) + bump(0.2, 0.05, 0.2) + bump(SCENE_TIMING.dubSec, 0.013, 0.48) + bump(SCENE_TIMING.dubSec + 0.03, 0.01, -0.14);
}

/* Two hex colours mixed: t = 0 gives a, 1 gives b. */
function mixHex(a, b, t) {
  const parse = (hex) => {
    const h = String(hex || "#ffffff").replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [x, y] = [parse(a), parse(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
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
  let wiping = false;       // the heart-window reveal is drawing its own frames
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
  function heartHalfWidth(w, h, s) {
    return (isSquareScreen(w, h) ? HEART.squareHalfWidth : HEART.halfWidth) * s;
  }

  /* The edges darken and close in as the count drops; in the last seconds each beat warms them
     with the heart's own colour (never a black or white flash). */
  function drawSpotlight(g, w, h, s, build, finalBeat, style) {
    if (build <= 0 && finalBeat <= 0) return;
    const { glow } = heartColors(style);
    const cx = w / 2, cy = h / 2 + 10 * s;
    const far = Math.hypot(w, h) / 2;
    const inner = far * (0.78 - 0.36 * build);
    const shade = g.createRadialGradient(cx, cy, inner, cx, cy, far);
    shade.addColorStop(0, "rgba(0, 0, 0, 0)");
    shade.addColorStop(1, `rgba(0, 0, 0, ${(SUSPENSE.spotlight * build).toFixed(3)})`);
    g.fillStyle = shade;
    g.fillRect(0, 0, w, h);
    if (finalBeat > 0) {
      const warm = g.createRadialGradient(cx, cy, far * 0.45, cx, cy, far);
      warm.addColorStop(0, rgba(glow, 0));
      warm.addColorStop(1, rgba(glow, 0.22 * finalBeat));
      g.fillStyle = warm;
      g.fillRect(0, 0, w, h);
    }
  }

  /* The heart monitor: a trace on each side, running in from the screen edge to the heart. A
     point d from the heart shows the signal d / speed seconds ahead, so each spike appears at the
     screen edge, travels inward and reaches the heart's side exactly on the beat. On a wide
     screen the team name sits at the right edge, so the right trace stops short of it. */
  function drawEcg(g, w, h, s, state, build, style) {
    const { color, glow } = heartColors(style);
    const hw = heartHalfWidth(w, h, s);
    const cx = w / 2, cy = h / 2 + 10 * s;
    const edge = hw * (SUSPENSE.growFrom + (SUSPENSE.growTo - SUSPENSE.growFrom) * build) * 0.98;
    const reach = w / 2 - edge;
    if (reach <= 4 * s) return;
    const speed = reach / SUSPENSE.ecgTravelSec;
    const rightReach = isSquareScreen(w, h) ? reach : Math.max(0, Math.min(reach, w / 2 - 410 * s - edge));
    const amp = SUSPENSE.ecgAmp * s * (1 + 0.7 * build);
    const step = Math.max(1.5, 2.5 * s);
    g.save();
    g.lineJoin = "round";
    g.lineCap = "round";
    for (const side of [-1, 1]) {
      const fade = g.createLinearGradient(cx + side * edge, 0, cx + side * (edge + (side > 0 ? rightReach : reach)), 0);
      fade.addColorStop(0, rgba(color, 0.95));
      fade.addColorStop(0.75, rgba(color, 0.55));
      fade.addColorStop(1, rgba(color, 0));
      const length = side > 0 ? rightReach : reach;
      if (length <= 4 * s) continue;
      g.beginPath();
      for (let d = 0; d <= length; d += step) {
        const y = cy - amp * ecgAt(state.sinceBeat + d / speed);
        const x = cx + side * (edge + d);
        if (d === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      if (!reduced) { g.shadowColor = rgba(glow, 0.9); g.shadowBlur = 14 * s; }
      g.strokeStyle = fade;
      g.lineWidth = Math.max(1.5, 3.2 * s);
      g.stroke();
    }
    g.restore();
  }

  /* The number: each new one punches in (from 1.35x to its size) while the one before bursts
     outward and fades; both keep the thump on the lub. */
  function drawPunchedDigit(g, w, h, s, state, waiting, pulse) {
    // Still (no punch, no burst) before the start, with reduced motion, and on the held last
    // frame that dissolves into the score screen: that frame shows only the final "1" (the owner's
    // recording showed the old "2" returning there, mid-burst, as the score screen came in).
    const still = waiting || reduced || holdFinal || state.remaining <= 0;
    const k = still ? 1 : state.sinceBeat;
    g.save();
    g.translate(w / 2, h / 2 + 10 * s);
    g.textAlign = "center";
    g.textBaseline = "middle";
    // The old number: faint, behind, growing quickly away, gone in a fifth of a second.
    if (!still && k < SUSPENSE.burstSec && state.beat > 0 && state.digit + 1 <= Math.ceil(totalSec)) {
      const q = k / SUSPENSE.burstSec;
      g.save();
      g.globalAlpha = SUSPENSE.burstAlpha * (1 - q) ** 2;
      const grow = 1.15 + 0.75 * easeOut(q);
      g.scale(grow, grow);
      design.digit(g, String(state.digit + 1), 300 * s, palette, 0, digitFamily);
      g.restore();
    }
    // The new number: solid at once, punching in from 1.3x to its size.
    const punch = still ? 0 : Math.max(0, 1 - k / SUSPENSE.punchSec) ** 2;
    g.scale((1 + 0.085 * pulse) * (1 + 0.3 * punch), (1 + 0.085 * pulse) * (1 + 0.3 * punch));
    design.digit(g, String(state.digit), 300 * s, palette, pulse, digitFamily);
    g.restore();
  }

  function drawHeart(g, w, h, s, state, waiting, style, build = 0) {
    const { color, glow } = heartColors(style);
    const hw = heartHalfWidth(w, h, s) * (SUSPENSE.growFrom + (SUSPENSE.growTo - SUSPENSE.growFrom) * build);
    const cx = w / 2;
    const cy = h / 2 + 10 * s;   // the number's centre: the heart is drawn around it
    const { lobeY, tipY } = HEART_SHAPE;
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
          const alpha = Math.min(1, (1 - q) ** 1.2 * strength * (0.7 + 0.5 * build));
          g.save();
          g.translate(cx, cy);
          g.scale(grow, grow);
          if (!reduced) { g.shadowColor = rgba(glow, alpha); g.shadowBlur = 16 * s; }
          g.strokeStyle = rgba(color, alpha);
          g.lineWidth = Math.max(1.5, 6 * s) / grow;   // the same width on screen at any size
          heartPath(g, hw);
          g.stroke();
          g.restore();
        }
      }
    }
    const beat = waiting || reduced ? 0 : heartBeatAt(state.sinceBeat);
    const size = 1 - HEART.contract * (1 + SUSPENSE.squeezeBoost * build) * beat;
    g.translate(cx, cy);
    g.scale(size, size);
    g.lineCap = "round";
    const top = -HEART.digitAt * hw;
    const bottom = (tipY - HEART.digitAt) * hw;
    // Body: a soft glow inside the heart, brightest behind the number, warming on each squeeze.
    const body = g.createRadialGradient(0, 0, 0, 0, (lobeY - HEART.digitAt) * hw, 1.25 * hw);
    body.addColorStop(0, rgba(glow, 0.26 + 0.16 * beat));
    body.addColorStop(0.6, rgba(glow, 0.1 + 0.06 * beat));
    body.addColorStop(1, rgba(glow, 0.03));
    heartPath(g, hw);
    g.fillStyle = body;
    g.fill();
    // Depth: a faint inner outline, like the inner edge of a thick neon tube.
    g.save();
    g.scale(0.9, 0.9);
    g.strokeStyle = rgba(color, 0.22 + 0.12 * beat);
    g.lineWidth = Math.max(1, 2.2 * s);
    heartPath(g, hw);
    g.stroke();
    g.restore();
    // The tube: a wide soft halo, then the bold outline in the theme colour (lighter at the top,
    // deeper towards the tip), then a hot core that brightens on each squeeze.
    const tube = g.createLinearGradient(0, top, 0, bottom);
    tube.addColorStop(0, rgba(mixHex(color, "#ffffff", 0.35), 1));
    tube.addColorStop(0.55, rgba(color, 1));
    tube.addColorStop(1, rgba(mixHex(color, glow, 0.6), 1));
    if (!reduced) {
      g.shadowColor = rgba(glow, 0.95);
      g.shadowBlur = (46 + 40 * beat) * s;
      g.strokeStyle = rgba(glow, 0.45);
      g.lineWidth = 30 * s;
      heartPath(g, hw);
      g.stroke();
      g.shadowBlur = (16 + 18 * beat) * s;
    }
    g.strokeStyle = tube;
    g.lineWidth = 17 * s;
    heartPath(g, hw);
    g.stroke();
    g.shadowBlur = 0;
    g.strokeStyle = rgba("#ffffff", 0.45 + 0.4 * beat);
    g.lineWidth = 4 * s;
    heartPath(g, hw);
    g.stroke();
    // A bright glint runs once round the outline every second, from the notch, with the beat.
    if (!waiting && !reduced) {
      const len = HEART_LENGTH * hw;
      const travel = state.sinceBeat % 1;
      g.save();
      g.setLineDash([len * 0.07, len]);
      g.lineDashOffset = -len * travel;
      g.shadowColor = "#ffffff";
      g.shadowBlur = 18 * s;
      g.strokeStyle = rgba("#ffffff", 0.85 * (1 - travel * 0.5));
      g.lineWidth = 7 * s;
      heartPath(g, hw);
      g.stroke();
      g.restore();
    }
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
      const build = waiting || reduced ? 0 : suspenseAt(state.t, totalSec);
      const finalBeat = !waiting && !reduced && state.remaining <= SUSPENSE.finalSec ? heartBeatAt(state.sinceBeat) : 0;
      drawSpotlight(g, w, h, s, build, finalBeat, style);
      if (!waiting && !reduced) drawEcg(g, w, h, s, state, build, style);
      // The last seconds: a small shake on the lub, for the heart and the number together.
      const shake = finalBeat * SUSPENSE.shake * s;
      g.save();
      g.translate(Math.sin(state.t * 97) * shake, Math.cos(state.t * 71) * shake * 0.6);
      drawHeart(g, w, h, s, state, waiting, style, build);
      drawPunchedDigit(g, w, h, s, state, waiting, pulse);
      g.restore();
    }

    if (style === "rings") {
      // The number, with a thump on the lub.
      g.save();
      g.translate(w / 2, h / 2 + 10 * s);
      const thump = 1 + 0.085 * pulse;
      g.scale(thump, thump);
      g.textAlign = "center";
      g.textBaseline = "middle";
      design.digit(g, String(state.digit), 300 * s, palette, pulse, digitFamily);
      g.restore();
    }

    // No flash at the end (owner, 25 Nov 2026: no black or white screens): the last frame
    // dissolves straight into the score screen.

    applyLevel();
    if (!paused && !wiping && typeof requestAnimationFrame === "function") frame = requestAnimationFrame(draw);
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

  /* The heart-window reveal: each frame redraws the held last frame, cuts a heart-shaped window
     out of it (the score screen shows through) and draws a glowing rim on the window's edge. */
  function revealThroughHeart(style) {
    stopLoop();
    wiping = true;
    // The layer's own black backing (.stage-film) would show through the window as a black
    // screen; the canvas paints the whole picture itself, so the layer becomes see-through.
    layer.style.background = "transparent";
    const startedWipe = Date.now();
    // The carried team rail fades as the window opens.
    for (const child of Array.from(layer.children || [])) {
      if (child === canvas || !child.style) continue;
      child.style.transition = "opacity 0.35s ease";
      child.style.opacity = "0";
    }
    const { color, glow } = heartColors(style);
    const step = () => {
      if (finished) return;
      const q = clamp01((Date.now() - startedWipe) / REVEAL_WIPE.durationMs);
      draw();
      const g = canvas.getContext("2d");
      if (g) {
        const { w, h, s } = fit();
        const hw = heartHalfWidth(w, h, s) * SUSPENSE.growTo;
        const scale = revealWipeScale(q);
        if (scale > 0.002) {
          g.save();
          g.translate(w / 2, h / 2 + 10 * s);
          g.scale(scale, scale);
          // An opaque fill cuts the window cleanly (a see-through fill would leave a ghost frame).
          g.globalCompositeOperation = "destination-out";
          g.globalAlpha = 1;
          g.fillStyle = "#000";
          heartPath(g, hw);
          g.fill();
          g.globalCompositeOperation = "source-over";
          g.lineJoin = "round";
          const fadeRim = 1 - clamp01((q - 0.75) / 0.25);
          g.shadowColor = rgba(glow, fadeRim);
          g.shadowBlur = 40 * s;
          g.strokeStyle = rgba(color, 0.95 * fadeRim);
          g.lineWidth = (REVEAL_WIPE.rim * s) / scale;
          heartPath(g, hw);
          g.stroke();
          g.shadowBlur = 0;
          g.strokeStyle = rgba("#ffffff", 0.6 * fadeRim);
          g.lineWidth = (4 * s) / scale;
          heartPath(g, hw);
          g.stroke();
          g.restore();
        }
      }
      if (q < 1) frame = requestAnimationFrame(step);
      else teardown();
    };
    step();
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
      const style = normalizeCountdownStyle(countdownStyle());
      if (style !== "rings" && !reduced && typeof requestAnimationFrame === "function") {
        revealThroughHeart(style);
        return;
      }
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
