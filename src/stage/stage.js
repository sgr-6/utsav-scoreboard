/**
 * /stage — the projected screen.
 *
 * Renders whatever phase the backend says is live. It holds no state of its own beyond
 * what it needs to avoid re-animating, so a reload or a dropped connection resumes the
 * show exactly where the operator left it. Scores are structurally unavailable here until
 * the server publishes a reveal.
 */

import { PHASE, normalizePhase, COUNTDOWN_DURATION_MS, sequenceTimings } from "../show/stateMachine.js";
import { packFor, applyPackVars } from "../theme/eventTypeRegistry.js";
import {
  loadManifest,
  eventTypeDisplayName,
  themeById,
  themeIdForEventType,
  resolveActiveTrack,
  resolveTrackSettings,
  trackGain,
} from "../show/musicLibrary.js";
import { renderBackdrop, backdropKind, stageBorder } from "./backdrops.js";
import { shouldPlayReveal } from "./revealGuard.js";
import { cinematicAsset, renderCinematicIntro } from "./cinematic.js";
import { STICKER_THEMES, loadStickerManifest, renderIntroStickers } from "./stickers.js";
import { mountCountdown } from "../show/countdown.js";
import { createCountdownScene, loadCueHeartbeat } from "./countdownScene.js";
import { CROSSFADE, planCrossfade } from "./introCrossfade.js";
import { patchHtml } from "../util/morph.js";
import { stageFontFor, showRevealFestCaption } from "../show/stageFonts.js";
import { normalizeRevealLayout, normalizeBrandLogoPosition } from "../show/revealLayout.js";
import { BRAND_LINES, normalizeBrandLines } from "../show/brandLines.js";
import { music } from "../fx/music.js";
import { RisingLights } from "../fx/risingLights.js";
import { normalizeMetroGlitter } from "../theme/metroGlitter.js";
import { escapeHtml, capNumbers } from "../util/html.js";
import { isSquareScreen, SQUARE_BASE } from "./stageAspect.js";

/* The reveal hit may fire exactly once per published reveal; these guards survive a
   stage reload so reconnects, REVEAL_NOW, or re-renders never replay the bang. */
const REVEAL_GUARD_KEY = "bgputsav.revealHit";
// The supplied reveal riser is 1.8 s plus a 50 ms gap, so the first boom lands at 1.85 s.
const REVEAL_RISER_MS = 1850;
// Fixed visual slots leave a readable total hold without waiting for sound decoding.
const REVEAL_HOLD_MS = 650;
const REVEAL_FLY_MS = 400;
const REVEAL_TOTAL_MS = 5300;
const CUE_MAX_DELAY_MS = 200;
// The supplied riser is cut just before its own boom: the score sound lands there instead.
const REVEAL_RISER_CUT_SEC = 1.8;
/* Supplied score cues (measured 24 Nov). Each starts `lead` seconds early, from `from`
   seconds into the file, so its hit lands on the frame the number appears:
   score_sound      — 0.22 s swish, transient at 0.43 s, rings out by ~1.4 s.
   score_sound_total — swell from 0.10 s that crests at 0.60–0.64 s, tail to 3.1 s. */
export const SCORE_CUES = {
  judge: { name: "score_sound", from: 0.2, lead: 0.23, volume: 1 },
  total: { name: "score_sound_total", from: 0.1, lead: 0.5, volume: 1 },
};

function readGuard(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeGuard(key, value) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* private mode: the in-memory lastRendered guard still covers this tab */
  }
}

/** Local presentation clock only: callbacks must never advance backend phases. */
export function createStageTimeline({ elapsedMs = 0, paused = false } = {}) {
  let offset = Math.max(0, elapsedMs);
  let startedAt = Date.now();
  let stopped = false;
  const slots = new Set();
  const animations = new Set();
  const elapsed = () => offset + (paused ? 0 : Date.now() - startedAt);
  const arm = (slot) => {
    if (paused || stopped || slot.done) return;
    slot.timer = setTimeout(() => {
      slot.timer = null;
      if (paused || stopped || slot.done) return;
      slot.done = true;
      slot.callback();
    }, Math.max(0, slot.at - elapsed()));
  };
  return {
    elapsed,
    at(at, callback) {
      const slot = { at, callback, done: false, timer: null };
      slots.add(slot);
      arm(slot);
    },
    track(animation) {
      animations.add(animation);
      if (paused) animation.pause();
      return animation;
    },
    setPaused(next, syncedElapsed) {
      const value = Boolean(next);
      if (value === paused || stopped) return;
      offset = Number.isFinite(syncedElapsed) ? Math.max(0, syncedElapsed) : elapsed();
      startedAt = Date.now();
      paused = value;
      for (const slot of slots) {
        clearTimeout(slot.timer);
        slot.timer = null;
        arm(slot);
      }
      for (const animation of animations) {
        if (animation.playState === "finished" || animation.playState === "idle") continue;
        if (paused) animation.pause();
        else animation.play();
      }
    },
    cancel() {
      stopped = true;
      for (const slot of slots) clearTimeout(slot.timer);
      for (const animation of animations) animation.cancel();
      slots.clear();
      animations.clear();
    },
  };
}

export function createStage({ root, backend, fx, sound }) {
  let view = null;
  let manifest = null;
  let countdown = null;
  // The live drawn countdown scene (countdownScene.js) while SCORE_COUNTDOWN runs.
  let film = null;
  const sentWarnings = new Set();
  let timeline = null;
  let revealRun = 0;
  let pendingReveal = null;
  let serverSkew = 0;
  let cuesPaused = false;
  let cueEpoch = 0;
  const activeCues = new Set();
  let overrideOpen = false;
  let lastRendered = { phase: null, entryId: null, replayToken: -1, revealToken: -1, content: "" };
  let lastSceneHtml = "";
  let lastSceneHadOverride = false;
  let lastFrameKey = "";
  let scaleFrame = null;
  let destroyed = false;
  const stickerManifests = {};
  let lastStickerKey = "";
  let lastStickerContent = "";

  const layers = document.createElement("div");
  layers.className = "stage-root";
  // Fixed hosts: the frame (border/backdrop art) is only rebuilt on theme change, so
  // ordinary SSE content updates never restart its sheen or glitter animations.
  const scene = document.createElement("div");
  scene.className = "stage-scene";
  const frame = document.createElement("div");
  frame.className = "stage-frame";
  // The countdown film lives in its own persistent host above the scene so it can
  // crossfade into the reveal without being torn down by the phase re-render.
  const filmLayer = document.createElement("div");
  filmLayer.className = "stage-film-host";
  const stickerLayer = document.createElement("div");
  stickerLayer.className = "intro-stickers";
  stickerLayer.setAttribute("aria-hidden", "true");
  // RETRO METRO's rising light glitter: appended last, but its z-index (11) draws it
  // above the backdrop and below the stickers and content.
  const lightsCanvas = document.createElement("canvas");
  lightsCanvas.className = "stage-rising-lights";
  lightsCanvas.setAttribute("aria-hidden", "true");
  let risingLights = null;
  layers.append(scene, frame, filmLayer, stickerLayer, lightsCanvas);
  root.appendChild(layers);

  /* ------------------------------------------------------------ sparkles */

  const glints = (spots, className = "") => `
    <span class="glint-layer ${className}" aria-hidden="true">${spots
      .map(([x, y, size], i) => `<span class="glint" style="--gx:${x}%;--gy:${y}%;--gs:${size}px;--gd:${(i * 0.47).toFixed(2)}s"></span>`)
      .join("")}</span>`;

  const NAME_GLINTS = [[-1, 8, 11], [101, 8, 8], [-1, 92, 9], [101, 92, 13], [50, -18, 7], [50, 118, 9]];
  const GURU_GLINTS = [[-7, 22, 10], [107, 22, 12], [-7, 78, 8], [107, 78, 11], [50, -9, 7], [50, 109, 9]];
  const JAI_GLINTS = [[-1, 50, 8], [101, 50, 11], [50, -35, 6], [50, 135, 7]];
  const CARD_GLINTS = [[2, 3, 9], [98, 3, 7], [2, 97, 8], [98, 97, 11]];

  /* ------------------------------------------------------- projector fit */

  function applyScale() {
    // Wide screens (16:9 and the like): the 1920x1080 design base. Square-ish screens (1:1, 5:4,
    // 4:3; owner, 26 Nov 2026: "the stage setup is for 1:1 ratio") get their own stacked layouts
    // (data-aspect="square" in style.css) on a 1350x1350 base, instead of the wide design shrunk
    // into a band with empty space above and below.
    const w = window.innerWidth;
    const h = window.innerHeight;
    const square = isSquareScreen(w, h);
    const scale = square ? Math.min(w, h) / SQUARE_BASE : Math.min(w / 1920, h / 1080);
    layers.dataset.aspect = square ? "square" : "wide";
    layers.style.setProperty("--stage-scale", scale.toFixed(4));
  }

  const onResize = () => {
    cancelAnimationFrame(scaleFrame);
    scaleFrame = requestAnimationFrame(() => {
      applyScale();
      fitCinemaTitle();
      fitRevealNameplate();
    });
  };
  window.addEventListener("resize", onResize);
  applyScale();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      fitCinemaTitle();
      fitRevealNameplate();
    });
  }

  // Decorative animations are wasted GPU work on a hidden tab; pause them.
  const onVisibility = () => layers.classList.toggle("is-tab-hidden", document.hidden);
  document.addEventListener("visibilitychange", onVisibility);

  /* ------------------------------------------------------------- helpers */

  const activeEntry = () => (view ? view.entries.find((e) => e.id === view.showState.entryId) : null);

  /** Theme display name (editable in /control) with the configured event label as fallback. */
  const typeLabel = (eventType) => eventTypeDisplayName(manifest, view ? view.config : null, eventType);

  function packForActive() {
    const entry = activeEntry();
    return packFor(view ? view.eventTypes : [], entry ? entry.eventTypeId : null);
  }

  function standbyThemeId() {
    const theme = ((manifest && manifest.themes) || []).find((item) => item.kind === "standby");
    return theme ? theme.id : manifest ? manifest.defaultThemeId : null;
  }

  /** Library-resolved music for a phase: team theme, or the standby theme off-stage. */
  function sceneTrack(phase) {
    if (!manifest || !view) return null;
    const offStage = phase === PHASE.STANDBY;
    const entry = activeEntry();
    const themeId = offStage
      ? standbyThemeId()
      : entry
        ? themeIdForEventType(manifest, entry.eventTypeId)
        : manifest.defaultThemeId;
    const theme = themeById(manifest, themeId);
    const track = resolveActiveTrack(manifest, view.config, themeId);
    if (!theme || !track) return null;
    const settings = resolveTrackSettings(view.config, themeId, track);
    return { url: track.path, settings, gain: trackGain(manifest, track, settings) };
  }

  function applySceneMusic(phase, pack) {
    const scene = sceneTrack(phase);
    music.setScene(phase, scene ? scene.url : pack.audio && pack.audio.track, {
      settings: scene ? scene.settings : undefined,
      gain: scene ? scene.gain : undefined,
    });
  }

  /* ------------------------------------------------------------ countdown */

  function reportStage(payload) {
    if (!backend || typeof backend.reportStage !== "function") return;
    Promise.resolve(backend.reportStage(payload)).catch(() => {});
  }

  function reportStageWarning(message) {
    const text = String(message || "").slice(0, 240);
    if (!text || sentWarnings.has(text)) return;
    sentWarnings.add(text);
    reportStage({ type: "warning", message: text });
  }

  /** Plain numbered countdown, only if a drawn scene cannot start. */
  function mountFallbackCountdown() {
    if (!view || view.showState.phase !== PHASE.SCORE_COUNTDOWN || countdown) return;
    const host = layers.querySelector(".countdown-host");
    if (!host) return;
    countdown = mountCountdown(host, {
      onComplete: () => {},
      startedAt: view.showState.countdownStartedAt ? Number(view.showState.countdownStartedAt) + serverSkew : Date.now(),
      durationMs: Number(view.showState.countdownDurationMs) || sequenceTimings(view.config.sequenceSeconds).countdownMs,
      paused: isPaused(),
      pausedAt: view.showState.countdownPausedAt ? Number(view.showState.countdownPausedAt) + serverSkew : null,
      video: view.config.countdownVideo,
    });
    if (view.showState.paused) countdown.setPaused(true);
  }

  /* ------------------------------------------- intro -> countdown crossfade */

  // The prepared countdown: { switchAt, timers, preroll, ready, ok, faded, cancelled }.
  let cross = null;
  let manualCross = null;    // a manual Next's crossfade in progress (the same object)
  let manualCrossDone = false;

  /* Where the countdown stands on the server's clock. */
  function countdownTiming() {
    const startedAt = view.showState.countdownStartedAt ? Number(view.showState.countdownStartedAt) + serverSkew : Date.now();
    const pausedAt = view.showState.countdownPausedAt ? Number(view.showState.countdownPausedAt) + serverSkew : null;
    const durationMs = Number(view.showState.countdownDurationMs)
      || (view.showState.autoShow ? sequenceTimings(view.config.sequenceSeconds).countdownMs : COUNTDOWN_DURATION_MS);
    return { startedAt, pausedAt, durationMs };
  }

  /* The countdown on its own opaque layer above the intro, transparent until it fades in. */
  function prepareCountdown(current, startOptions) {
    const player = createCountdownScene(filmLayer, { pack: packForActive(), loadHeartbeat: loadCueHeartbeat, font: activeStageFont(), countdownStyle: () => view?.config?.countdownStyle });
    player.fadeTo?.(0);
    current.preroll = player;
    current.ready = Promise.resolve()
      .then(() => player.start(startOptions))
      .catch(() => false)
      .then((ok) => { current.ok = Boolean(ok); return current.ok; });
  }

  /* Fade the prepared countdown in over the intro: a crossfade, never through black. */
  function fadeInPrepared(current, ms) {
    if (current.cancelled || current.faded || !current.preroll) return;
    current.faded = true;
    current.preroll.fadeTo?.(1, Math.max(CROSSFADE.minFadeMs, ms), CROSSFADE.easing);
  }

  function cancelCrossfade({ restore = true } = {}) {
    if (!cross) return;
    const current = cross;
    cross = null;
    current.cancelled = true;
    for (const timer of current.timers) clearTimeout(timer);
    if (current.preroll) {
      // Back to the intro: a countdown already fading in fades away over it again.
      if (restore && current.faded && typeof current.preroll.abort === "function") current.preroll.abort();
      else current.preroll.destroy();
    }
    if (restore) music.setTransitionHold?.(false, 0.4);
  }

  /* Plan (or re-plan, after a pause) the crossfade for the intro that is on screen.
     Idempotent: it only acts when the Auto Show's intro deadline changes. */
  function syncCrossfade() {
    if (!view) return;
    const phase = view.showState.phase;
    // A prepared countdown is handed over by startCountdown() in this same render.
    if (phase === PHASE.SCORE_COUNTDOWN && cross?.preroll) return;
    const auto = view.showState.autoShow;
    const wanted = phase === PHASE.INTRO && auto && auto.pausedAt == null && !isPaused() && Number(auto.deadlineAt) > 0;
    if (!wanted) {
      cancelCrossfade();
      return;
    }
    const switchAt = Number(auto.deadlineAt) + serverSkew;
    // The clock offset is re-measured on every update, so a few ms of jitter is the same plan.
    if (cross && Math.abs(cross.switchAt - switchAt) < 250) return;
    cancelCrossfade({ restore: Boolean(cross) });
    const plan = planCrossfade(switchAt - Date.now());
    if (!plan) return;
    const current = { switchAt, timers: [], preroll: null, ready: null, ok: null, faded: false, cancelled: false };
    cross = current;
    const at = (offset, fn) => current.timers.push(setTimeout(() => { if (cross === current) fn(); }, Math.max(0, offset)));
    // Prepared early and invisible, still showing a calm first number.
    at(plan.prepareAt, () => {
      prepareCountdown(current, { startedAt: switchAt, durationMs: sequenceTimings(view.config.sequenceSeconds).countdownMs });
    });
    // The countdown fades in over the intro, landing on the switch; the intro music fades with it.
    at(plan.fadeAt, () => {
      music.setTransitionHold?.(true, plan.fadeMs / 1000);
      Promise.resolve(current.ready).then((ok) => {
        if (ok) fadeInPrepared(current, Math.min(plan.fadeMs, switchAt - Date.now()));
      });
    });
  }

  /** The prepared countdown, if it is for this countdown start (otherwise it is dropped). */
  function takePreroll(startedAt) {
    const current = cross;
    const prepared = current?.preroll;
    if (!prepared || Math.abs(current.switchAt - startedAt) > 1500 || !prepared.isActive() || current.ok === false) {
      cancelCrossfade({ restore: false });
      return null;
    }
    for (const timer of current.timers) clearTimeout(timer);
    cross = null;
    // Not drawn in time for its planned fade: it fades in as soon as it is.
    Promise.resolve(current.ready).then((ok) => { if (ok) fadeInPrepared(current, CROSSFADE.lateMs); });
    return prepared;
  }

  /* Every category's countdown is drawn live in its theme (countdownScene.js): sharp at any
     resolution, one ripple and one heartbeat per number. The heartbeat is the supplied films'
     own first lub-dub, saved once as /assets/audio/heartbeat_beat.wav (24 Nov 2026) so the
     films themselves are no longer needed. The plain countdown is only a fallback. */
  function startCountdown() {
    const { startedAt, pausedAt, durationMs } = countdownTiming();
    music.setTransitionHold?.(false, 0);
    const prepared = takePreroll(startedAt);
    if (prepared) {
      // Already on screen from the crossfade: snap to the server's exact start.
      film = prepared;
      prepared.retime(startedAt, durationMs);
      if (isPaused()) prepared.setPaused(true);
      return;
    }
    const player = createCountdownScene(filmLayer, { pack: packForActive(), loadHeartbeat: loadCueHeartbeat, font: activeStageFont(), countdownStyle: () => view?.config?.countdownStyle });
    film = player;
    const fallBack = () => {
      if (film !== player || view.showState.phase !== PHASE.SCORE_COUNTDOWN) return;
      player.destroy();
      film = null;
      reportStageWarning("Drawn countdown unavailable. Standard countdown in use.");
      mountFallbackCountdown();
    };
    player
      .start({ startedAt, durationMs, paused: isPaused(), pausedAt })
      .then((ok) => { if (!ok) fallBack(); })
      .catch(fallBack);
  }

  function syncRisingLights(pack) {
    const style = normalizeMetroGlitter(view?.config?.metroGlitter);
    const wanted = backdropKind(pack) === "metro" && style !== "off";
    if (wanted && !risingLights) {
      try { risingLights = new RisingLights(lightsCanvas); } catch { return; }
    }
    if (!risingLights) return;
    if (wanted) risingLights.setStyle(style);
    risingLights.setPaused(isPaused());
    risingLights.setEnabled(wanted);
  }

  function paintParticles(pack) {
    if (fx.particles && pack.particles.colors) {
      fx.particles.setPalette(pack.particles.colors, pack.particles.density, pack.particles.type);
    }
  }

  function syncStickers() {
    const entry = activeEntry();
    const kind = packForActive().backdrop.kind;
    const theme = kind === "chalkboard" ? "teachers" : kind === "metro" ? "retrometro" : null;
    const active = view?.showState.phase === PHASE.INTRO && Boolean(theme && entry);
    if (active) {
      const key = `${theme}:${entry.id}:${view.showState.replayToken || 0}`;
      const html = renderIntroStickers(theme, stickerManifests[theme]);
      if (key !== lastStickerKey || html !== lastStickerContent) {
        stickerLayer.innerHTML = html;
        lastStickerKey = key;
        lastStickerContent = html;
      }
    } else {
      lastStickerKey = "";
    }
    stickerLayer.classList.toggle("is-active", active);
  }

  function namePlate(entry, eventType, { compact = false, showIcon = true } = {}) {
    return `
      <div class="nameplate ${compact ? "nameplate-compact" : ""}">
        ${glints(NAME_GLINTS)}
        <div class="np-event">
          ${showIcon && eventType && eventType.icon ? `<span class="np-event-icon" aria-hidden="true">${escapeHtml(eventType.icon)}</span>` : ""}
          <span class="np-event-label">${escapeHtml(typeLabel(eventType))}</span>
        </div>
        ${entry.college ? `<h2 class="np-team">${escapeHtml(entry.college)}</h2>` : ""}
      </div>`;
  }

  function activeStageFont() {
    const entry = activeEntry();
    return stageFontFor(view ? view.config : null, entry ? entry.eventTypeId : null);
  }

  function brandHeader() {
    const config = view ? view.config : {};
    const settings = normalizeBrandLines(config.brandLines);
    const fields = Object.fromEntries(BRAND_LINES.map((line) => [line.id, line.field]));
    const lines = settings.lines
      .filter((line) => line.visible && String(config[fields[line.id]] || "").trim())
      .map((line) => `<div class="stage-brand-${line.id}" style="--bl-size:${line.size / 100}">${capNumbers(escapeHtml(config[fields[line.id]]))}</div>`)
      .join("");
    return `
      <div class="stage-brand" style="--bl-gap:${settings.gap / 100}">${lines}</div>`;
  }

  /* -------------------------------------------------------------- phases */

  function medallion(className, glintSet) {
    return `
      <div class="${className}">
        <img class="guru-portrait" src="/assets/bgs/swamijis/nirmalanandanatha.png" alt="Nirmalanandanatha Swamiji" />
        <img class="guru-medallion" src="/assets/bgs/swamijis/medallion-ring.png" alt="" aria-hidden="true" draggable="false" />
        ${glintSet ? glints(glintSet) : ""}
      </div>`;
  }

  function renderStandby() {
    const finalLine = view.showState.standbyMode === "final"
      ? `<div class="standby-next"><span>Show complete</span></div>`
      : "";
    return `
      ${renderBackdrop(packForActive(), "ambient")}
      <div class="phase-standby">
        <div class="standby-jai">|| JAI SRI GURUDEV ||${glints(JAI_GLINTS)}</div>
        ${medallion("standby-guru", GURU_GLINTS)}
        ${brandHeader()}
        ${finalLine}
      </div>`;
  }

  function renderIntro(entry, eventType, pack) {
    if (cinematicAsset(pack) || ["chalkboard", "metro"].includes(pack.backdrop.kind)) {
      return renderBackdrop(pack, "show") + renderCinematicIntro({ pack, label: typeLabel(eventType), config: view.config, entry });
    }
    return `
      ${renderBackdrop(pack, "show")}
      <div class="phase-intro" data-intro-duration="${sequenceTimings(view.config.sequenceSeconds).introMs / 1000}">
        ${brandHeader()}
        ${namePlate(entry, eventType)}
      </div>`;
  }

  function renderCountdown(entry, eventType, pack) {
    return `
      ${renderBackdrop(pack, "show")}
      <div class="phase-countdown">
        <div class="countdown-host"></div>
      </div>
      <div class="countdown-entry">${namePlate(entry, eventType, { compact: true, showIcon: false })}</div>`;
  }

  /* Circular ribbon badge in the supplied score-background style: gold
     patterned rim, maroon rings and arc lettering around the final total. */
  function scoreBadge(label, pack) {
    const art = pack && pack.scoreBadge;
    if (art && art.ring && art.core) {
      return `
      <div class="score-badge-art score-badge-image" aria-hidden="true">
        <img class="score-badge-ring" src="${escapeHtml(art.ring)}" alt="" decoding="async" draggable="false">
        <img class="score-badge-core" src="${escapeHtml(art.core)}" alt="" decoding="async" draggable="false">
      </div>`;
    }
    const text = String(label || "").trim();
    // 25 Nov 2026 (owner: "the text utsav is very small"): the lettering band is about twice
    // as wide (radius 178-256, was 196-236) with a slimmer patterned rim, so the theme name and
    // BGS UTSAV 2026 are set much larger. Baselines sit so each line is centred in the band.
    const arcSize = text.length > 15 ? 40 : text.length > 11 ? 44 : 48;
    return `
      <svg class="score-badge-art" viewBox="0 0 600 600" aria-hidden="true">
        <defs>
          <radialGradient id="scoreBadgeGold" cx="50%" cy="42%" r="62%">
            <stop offset="0" stop-color="#ffd95e"/>
            <stop offset=".55" stop-color="#f8be23"/>
            <stop offset="1" stop-color="#e9a406"/>
          </radialGradient>
          <pattern id="scoreBadgeRim" width="30" height="30" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="30" height="30" fill="#eaa309"/>
            <path d="M15 3 L27 15 L15 27 L3 15 Z" fill="#c37405"/>
            <path d="M15 9 L21 15 L15 21 L9 15 Z" fill="#ffd23f"/>
          </pattern>
          <path id="scoreTopArc" d="M 98 300 A 202 202 0 1 1 502 300"/>
          <path id="scoreInnerArc" d="M 150 300 A 150 150 0 1 1 450 300"/>
          <path id="scoreBottomArc" d="M 69 300 A 231 231 0 0 0 531 300"/>
          <g id="scoreStar"><path d="M0 -15 L3.4 -4.7 L14.3 -4.7 L5.5 1.7 L8.8 12 L0 5.6 L-8.8 12 L-5.5 1.7 L-14.3 -4.7 L-3.4 -4.7 Z"/></g>
        </defs>
        <g class="score-badge-rim">
          <circle cx="300" cy="300" r="294" fill="url(#scoreBadgeGold)"/>
          <circle cx="300" cy="300" r="294" fill="url(#scoreBadgeRim)"/>
        </g>
        <circle cx="300" cy="300" r="268" fill="url(#scoreBadgeGold)"/>
        <circle cx="300" cy="300" r="266" fill="none" stroke="#5d0f12" stroke-width="3"/>
        <circle cx="300" cy="300" r="258" fill="none" stroke="#5d0f12" stroke-width="1.5"/>
        <!-- 26 Nov 2026 (owner: "increase the total score as much as its possible"): the cream disc
             is wider (r 190, was 178) so the total can be larger; the lettering band keeps 12 units
             of clearance (top text r 202-236, bottom text r 203-231). -->
        <circle cx="300" cy="300" r="190" fill="#fdf0c8"/>
        <circle cx="300" cy="300" r="190" fill="none" stroke="#5d0f12" stroke-width="4"/>
        <circle cx="300" cy="300" r="176" fill="none" stroke="#5d0f12" stroke-width="2" stroke-dasharray="1 9" stroke-linecap="round"/>
        <text class="score-badge-text" font-size="${arcSize}"><textPath href="#scoreTopArc" startOffset="50%" text-anchor="middle">${escapeHtml(text)}</textPath></text>
        <!-- 26 Nov 2026 (owner: "final score text increase its not visible"): 21 -> 30, tighter spacing so the
             arc stays over the top, clear of the total below and the dotted ring above. -->
        <text class="score-badge-text score-badge-text--small" font-size="30"><textPath href="#scoreInnerArc" startOffset="50%" text-anchor="middle">FINAL SCORE</textPath></text>
        <text class="score-badge-text score-badge-text--bottom" font-size="40"><textPath href="#scoreBottomArc" startOffset="50%" text-anchor="middle">BGS UTSAV 2026</textPath></text>
        <use href="#scoreStar" transform="translate(83 300) scale(1.25)" fill="#5d0f12"/>
        <use href="#scoreStar" transform="translate(517 300) scale(1.25)" fill="#5d0f12"/>
      </svg>`;
  }

  /** "Judge 1": Bevan's figures are shorter than its capitals, so the number gets its own
   *  span, sized up to cap height (owner, 25 Nov 2026). */
  function judgeLabelHtml(label) {
    const match = String(label || "").match(/^(.*?)(\s*)(\d+)$/);
    if (!match) return escapeHtml(label || "");
    return `${escapeHtml(match[1])}${match[2]}<span class="sr-judge-num">${match[3]}</span>`;
  }

  function renderReveal(entry, eventType, pack) {
    const revealed = view.revealedScores[entry.id];
    const cards = revealed
      ? revealed.scores
          .map(
            (score) => `
            <div class="sr-card">
              <div class="sr-card-face">
                ${glints(CARD_GLINTS)}
                <div class="sr-judge">${judgeLabelHtml(score.label)}</div>
                <div class="sr-value" data-final="${score.value}">0</div>
              </div>
            </div>`
          )
          .join("")
      : `<div class="sr-empty">No score published</div>`;

    return `
      ${renderBackdrop(pack, "show")}
      <div class="phase-reveal">
        ${namePlate(entry, eventType, { compact: true })}
        <div class="reveal-aura" aria-hidden="true"></div>
        <div class="reveal-stage">
          <div class="reveal-guru-column">
            ${medallion("reveal-guru")}
            <div class="reveal-fest-caption">${capNumbers(escapeHtml(view.config.festName || ""))}</div>
          </div>
          <div class="sr-total${pack && pack.scoreBadge && pack.scoreBadge.ring ? " sr-total--image" : ""}">
            <div class="score-badge">
              ${scoreBadge(eventType ? typeLabel(eventType) : "", pack)}
              <span class="sr-only">Total score</span>
              <div class="sr-total-value" data-final="${revealed ? revealed.total : 0}">0</div>
            </div>
            <div class="sr-big" aria-hidden="true">
              <div class="sr-big-judge"></div>
              <div class="sr-big-value">0</div>
            </div>
          </div>
          <div class="sr-cards">${cards}</div>
        </div>
        <div class="reveal-brand">${brandHeader()}</div>
      </div>`;
  }

  /* --------------------------------------------------------- transitions */

  const isPaused = () => Boolean(view?.showState.paused || view?.showState.autoShow?.pausedAt != null);
  const autoElapsed = () => {
    const auto = view?.showState.autoShow;
    return auto ? Math.max(0, (auto.pausedAt ?? (Date.now() - serverSkew)) - auto.stepStartedAt) : undefined;
  };

  function clearRevealTimers() {
    revealRun += 1;
    pendingReveal = null;
    timeline?.cancel();
    timeline = null;
  }

  /* A cue ending early fades out instead of stopping dead (a mid-sound stop clicks). Returns
     the audio time it ends at. Without a real gain (a stand-in) it just stops. */
  const CUE_STOP_FADE_SEC = 0.25;
  const CUE_PAUSE_FADE_SEC = 0.04;
  function fadeOutCue(cue, fadeSec) {
    const param = cue.gain && cue.gain.gain;
    const ctx = sound.ctx;
    if (!param || !ctx || typeof param.linearRampToValueAtTime !== "function") {
      try { cue.source.stop(); } catch { /* already ended */ }
      return 0;
    }
    const now = ctx.currentTime;
    param.cancelScheduledValues?.(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(0, now + fadeSec);
    try { cue.source.stop(now + fadeSec + 0.01); } catch { /* already ended */ }
    return now + fadeSec;
  }

  // Track recorded sources so an emergency stop also cancels the riser's future boom.
  function stopStageCues({ keepApplause = false } = {}) {
    cueEpoch += 1;
    for (const cue of activeCues) {
      if (keepApplause && cue.bus === "applause") continue;
      const source = cue.source;
      const gain = cue.gain;
      source.onended = () => { try { source.disconnect(); gain.disconnect(); } catch { /* already gone */ } };
      fadeOutCue(cue, CUE_STOP_FADE_SEC);
      activeCues.delete(cue);
    }
    if (!keepApplause) sound.stopApplause(CUE_STOP_FADE_SEC);
  }

  function attachCue(cue) {
    cue.startedAt = sound.ctx.currentTime;
    cue.source.onended = () => {
      activeCues.delete(cue);
      try { cue.source.disconnect(); cue.gain.disconnect(); } catch { /* ignore */ }
    };
    activeCues.add(cue);
  }

  function playStageCue(kind, { gain = 1, elapsedSec = 0, onStarted = () => {} } = {}) {
    const bus = kind === "applause" ? "applause" : "bang";
    if (sound[`${bus}Muted`] || sound[`${bus}Volume`] <= 0 || isPaused()) return;
    if (!sound.ctx) sound.init?.();
    const epoch = cueEpoch;
    const requestedAt = Date.now();
    const isCurrent = () => epoch === cueEpoch && !isPaused() && Date.now() - requestedAt <= CUE_MAX_DELAY_MS;
    // "burst" is the countdown's end: the loudest, fastest bang the supplied cues have
    // (reveal_bang_final from its 2.45 s boom: -0.5 dBFS peak 91 ms in, deepest thump).
    // "judge"/"total" are the supplied score sounds; `elapsedSec` is how late their early
    // start fired, so the hit still lands on the number.
    const scoreCue = SCORE_CUES[kind];
    const name = scoreCue ? scoreCue.name : kind === "start" ? "reveal_bang" : kind === "burst" ? "reveal_bang_final" : (sound.applauseCue?.() || "applause");
    // The operator's applause speed (0.8x / 0.9x / 1x); every other cue plays at its own speed.
    const rate = bus === "applause" ? (sound.applauseSpeed || 1) : 1;
    const late = Math.max(0, elapsedSec);
    const offset = scoreCue ? scoreCue.from + late : kind === "burst" ? 2.45 : kind === "start" ? late : 0;
    // The riser stops before its own boom so it never doubles the first score sound.
    const duration = kind === "start" ? REVEAL_RISER_CUT_SEC - late : 0;
    if (kind === "start" && duration <= 0.05) return;
    const volume = Math.min(1, gain) * (scoreCue ? scoreCue.volume : kind === "start" ? 0.9 : 1);
    if (typeof sound.playCueTo !== "function") {
      // Synthesized applause schedules future claps that cannot be cancelled or paused.
      if (bus === "applause") reportStageWarning("Applause cue unavailable. Stage visuals remain synchronized.");
      else if (kind !== "start") Promise.resolve(sound.playBang(kind, { gain, isCurrent })).catch(() => {});
      return;
    }
    Promise.resolve(sound.playCueTo(bus, name, { volume, offset, duration, rate, isCurrent })).then((node) => {
      if (!isCurrent()) {
        if (node) { try { node.source.stop(); node.gain.disconnect(); } catch { /* ignore */ } }
        return;
      }
      if (node) {
        attachCue({ ...node, bus, offset, end: duration > 0 ? offset + duration : 0 });
        onStarted();
      } else if (bus === "applause") {
        reportStageWarning("Applause cue unavailable. Stage visuals remain synchronized.");
      } else if (kind !== "start") {
        // Bare synthesized impacts are safe; an untracked full riser is not.
        Promise.resolve(sound.playBang(kind, { gain, isCurrent })).catch(() => {});
      }
    }).catch(() => {});
  }

  function syncPause() {
    const paused = isPaused();
    layers.classList.toggle("is-paused", paused);
    fx.particles?.setPaused?.(paused);
    risingLights?.setPaused(paused);
    if (countdown) countdown.setPaused(paused);
    if (film) film.setPaused(paused);
    if (timeline) timeline.setPaused(paused, autoElapsed());
    if (paused !== cuesPaused) {
      cuesPaused = paused;
      cueEpoch += 1;
      for (const cue of activeCues) {
        if (paused) {
          // Pause: a quick fade out; the cue resumes from the pause point and fades back in.
          // Offsets are in the recording's own time, so a slowed applause advances at its rate.
          cue.offset += Math.max(0, sound.ctx.currentTime - cue.startedAt) * (cue.rate || 1);
          const old = cue.source;
          old.onended = () => { try { old.disconnect(); } catch { /* ignore */ } };
          fadeOutCue(cue, CUE_PAUSE_FADE_SEC);
        } else if (cue.offset < (cue.end || cue.source.buffer.duration)) {
          const source = sound.ctx.createBufferSource();
          source.buffer = cue.source.buffer;
          if (source.playbackRate) source.playbackRate.value = cue.rate || 1;
          source.connect(cue.gain);
          cue.source = source;
          attachCue(cue);
          // Resume: fade back in, and a cut cue (the riser) still fades out at its cut point.
          const param = cue.gain && cue.gain.gain;
          if (param && typeof param.linearRampToValueAtTime === "function") {
            const now = sound.ctx.currentTime;
            const level = Number.isFinite(cue.level) ? cue.level : 1;
            param.cancelScheduledValues?.(now);
            param.setValueAtTime(0, now);
            param.linearRampToValueAtTime(level, now + CUE_PAUSE_FADE_SEC);
            if (cue.end) {
              const remaining = cue.end - cue.offset;
              const tail = Math.min(0.12, remaining / 3);
              param.setValueAtTime(level, now + Math.max(CUE_PAUSE_FADE_SEC, remaining - tail));
              param.linearRampToValueAtTime(0, now + remaining);
            }
          }
          // A cut cue (the riser) still stops at its cut point after a resume.
          if (cue.end) source.start(sound.ctx.currentTime, cue.offset, cue.end - cue.offset);
          else source.start(sound.ctx.currentTime, cue.offset);
        } else {
          activeCues.delete(cue);
          try { cue.gain.disconnect(); } catch { /* ignore */ }
        }
      }
      if (paused) sound.stopApplause(0.05); // also invalidate any fallback decode
    }
    if (!paused && pendingReveal) {
      const pending = pendingReveal;
      pendingReveal = null;
      runScoreReveal(pending.entry, pending.decision);
    }
  }

  function settleRevealNumbers() {
    for (const node of layers.querySelectorAll("[data-final]")) {
      const final = Number(node.dataset.final || 0);
      node.textContent = Number.isInteger(final) ? String(final) : final.toFixed(1);
    }
  }

  function finishScoreReveal() {
    clearRevealTimers();
    const big = layers.querySelector(".sr-big");
    if (big) {
      big.classList.remove("is-visible", "is-bang");
      const value = big.querySelector(".sr-big-value");
      if (value) value.style.transform = "";
    }
    for (const node of layers.querySelectorAll(".sr-card, .sr-total")) {
      node.classList.add("is-revealed");
    }
    settleRevealNumbers();
  }

  function runScoreReveal(entry, deferredDecision) {
    clearRevealTimers();
    if (!entry || !view.revealedScores[entry.id]) return finishScoreReveal();
    const revealed = view.revealedScores[entry.id];
    const key = `${entry.id}:${view.showState.revealToken || 0}:${revealed.revealedAt || ""}`;
    const revealedAt = typeof revealed.revealedAt === "number" ? revealed.revealedAt : Date.parse(revealed.revealedAt || "") || 0;
    const auto = view.showState.autoShow;
    // "Replay this team" re-shows a published result without republishing it (only the reveal
    // token moves), so the reveal's age runs from when this Auto Show reveal step started, not
    // from the original publication; otherwise every replay would settle silently. With no run
    // in progress it falls back to the publication time, so reloads stay quiet.
    const startedAt = auto && Number(auto.stepStartedAt) ? Number(auto.stepStartedAt) : revealedAt;
    const now = auto?.pausedAt ?? (Date.now() - serverSkew);
    const decision = deferredDecision ?? shouldPlayReveal({ key, storedKey: readGuard(REVEAL_GUARD_KEY), revealedAt: startedAt, now });
    if (!decision) {
      writeGuard(REVEAL_GUARD_KEY, key);
      return finishScoreReveal();
    }
    // An unseen, paused reveal has not fired: reserve no one-shot guard until resume.
    if (isPaused()) {
      pendingReveal = { entry, decision };
      return;
    }
    writeGuard(REVEAL_GUARD_KEY, key);
    const elapsedMs = autoElapsed() || 0;
    if (elapsedMs >= REVEAL_TOTAL_MS) return finishScoreReveal();
    timeline = createStageTimeline({ elapsedMs });
    const clock = timeline;
    const run = revealRun;
    const cards = [...layers.querySelectorAll(".sr-card")];
    const big = layers.querySelector(".sr-big");
    const bigJudge = big?.querySelector(".sr-big-judge");
    const bigValue = big?.querySelector(".sr-big-value");
    const total = layers.querySelector(".sr-total");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const flights = new Map();
    const landCard = (index) => {
      flights.get(index)?.cancel();
      if (big) big.classList.remove("is-visible", "is-bang");
      const card = cards[index];
      const value = card?.querySelector(".sr-value");
      if (value) value.textContent = value.dataset.final;
      card?.classList.add("is-landed", "is-revealed");
    };
    const showBig = (index) => {
      const card = cards[index];
      if (!card || !big) return;
      if (bigJudge) {
        bigJudge.innerHTML = judgeLabelHtml(card.querySelector(".sr-judge")?.textContent || "");
        bigJudge.style.opacity = "";
      }
      if (bigValue) {
        bigValue.style.transform = "";
        bigValue.textContent = card.querySelector(".sr-value")?.dataset.final || "0";
      }
      big.classList.remove("is-bang");
      void big.offsetWidth;
      big.classList.add("is-visible", "is-bang");
    };
    const flyToCard = (index, duration) => {
      const target = cards[index]?.querySelector(".sr-value");
      if (!bigValue || !target || reduced || typeof bigValue.animate !== "function") return;
      if (bigJudge) bigJudge.style.opacity = "0";
      const from = bigValue.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      if (!from.height) return;
      const dx = to.left + to.width / 2 - (from.left + from.width / 2);
      const dy = to.top + to.height / 2 - (from.top + from.height / 2);
      const scale = to.height / from.height;
      flights.set(index, clock.track(bigValue.animate([
        { transform: "translate(0px, 0px) scale(1)" },
        { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${scale.toFixed(3)})` },
      ], { duration, easing: "cubic-bezier(0.55, 0.05, 0.25, 1)", fill: "forwards" })));
    };
    // Fit extra/forced judge slots too: all cards finish before the same total slot.
    const slotMs = Math.min(1100, (REVEAL_TOTAL_MS - 140 - REVEAL_RISER_MS) / Math.max(1, cards.length));
    const holdMs = Math.min(REVEAL_HOLD_MS, slotMs * 0.6);
    const flyMs = Math.max(1, Math.min(REVEAL_FLY_MS, slotMs - holdMs - 20));
    if (elapsedMs < CUE_MAX_DELAY_MS) {
      // The countdown ends exactly here (film burst or standard countdown): a full-level bang
      // marks it, then the reveal riser builds under its tail to the first judge's score sound.
      // Never replayed on a late mount, so a reloaded stage doesn't bang mid-reveal.
      playStageCue("burst");
      playStageCue("start", { elapsedSec: elapsedMs / 1000 });
    }
    // Start a score sound `lead` early so its hit lands exactly when the number appears.
    // A late or reloaded stage skips it rather than banging out of step with the visuals.
    const scheduleScoreSound = (kind, hitAt) => {
      const { lead } = SCORE_CUES[kind];
      const startAt = hitAt - lead * 1000;
      if (elapsedMs - hitAt > CUE_MAX_DELAY_MS) return;
      clock.at(Math.max(0, startAt), () => {
        if (run !== revealRun) return;
        const late = clock.elapsed() - startAt;
        if (late - lead * 1000 > CUE_MAX_DELAY_MS) return;
        playStageCue(kind, { elapsedSec: Math.max(0, late) / 1000 });
      });
    };
    cards.forEach((card, index) => {
      const at = REVEAL_RISER_MS + index * slotMs;
      const landedAt = at + holdMs + flyMs;
      if (landedAt <= elapsedMs) return landCard(index);
      scheduleScoreSound("judge", at);
      clock.at(at, () => {
        if (clock.elapsed() >= landedAt) return landCard(index);
        showBig(index);
      });
      clock.at(at + holdMs, () => {
        if (clock.elapsed() < landedAt) flyToCard(index, Math.max(1, landedAt - clock.elapsed()));
      });
      clock.at(landedAt, () => landCard(index));
    });
    scheduleScoreSound("total", REVEAL_TOTAL_MS);
    clock.at(REVEAL_TOTAL_MS, () => {
      cards.forEach((card, index) => landCard(index));
      if (total) {
        const value = total.querySelector(".sr-total-value");
        if (value) value.textContent = value.dataset.final;
        total.classList.add("is-revealed");
      }
      if (clock.elapsed() - REVEAL_TOTAL_MS <= CUE_MAX_DELAY_MS) {
        if (fx.glitter) fx.glitter.explodeGlitter(320);
        if (fx.confettiCanvas) fx.launchConfetti(fx.confettiCanvas, 1700, { ignoreReducedMotion: true });
      }
    });
    clock.at(REVEAL_TOTAL_MS + 650, () => {
      if (run !== revealRun || clock.elapsed() - REVEAL_TOTAL_MS - 650 > CUE_MAX_DELAY_MS) return;
      playStageCue("applause");
    });
  }

  /* The ornamental rule under "Dance" follows the word's rendered width, so it stays
     centred and close for every theme name and projector scale. */
  let titleMetricsCtx;
  function fitCinemaTitle() {
    const word = scene.querySelector(".cinema-title-word");
    const rule = scene.querySelector(".cinema-title-rule");
    const title = word && word.closest(".cinema-title");
    if (!word || !rule || !title) return;
    let wordWidth = word.offsetWidth;
    const hostWidth = title.offsetWidth;
    if (!wordWidth || !hostWidth) return;
    // A wrapped title (RETRO METRO in the cast layout) reports the column width;
    // measure the widest rendered line so the rule still hugs the words.
    if (word.childNodes.length === 1 && word.firstChild.nodeType === 3 && typeof document.createRange === "function") {
      const range = document.createRange();
      range.selectNodeContents(word);
      const widths = Array.from(range.getClientRects()).map((rect) => rect.width).filter((width) => Number.isFinite(width) && width > 0);
      if (widths.length > 1) wordWidth = Math.max(...widths);
    }
    rule.style.setProperty("--cinema-rule-w", `${Math.min(wordWidth, hostWidth).toFixed(1)}px`);
    // Script faces reserve a deep descender that they never paint, so the line box
    // bottom can sit ~50px under the visible flourish. Position the rule from the
    // measured ink instead so the underline hugs every typography mode and scale.
    if (typeof getComputedStyle === "function" && Number.isFinite(word.offsetTop) && Number.isFinite(rule.offsetTop)) {
      const styles = getComputedStyle(word);
      if (!titleMetricsCtx) titleMetricsCtx = document.createElement("canvas").getContext("2d");
      if (titleMetricsCtx) {
        titleMetricsCtx.font = `${styles.fontStyle} ${styles.fontWeight} ${styles.fontSize} ${styles.fontFamily}`;
        const metrics = titleMetricsCtx.measureText(word.textContent || "");
        const ascent = metrics.fontBoundingBoxAscent;
        const descent = metrics.fontBoundingBoxDescent;
        const inkDescent = metrics.actualBoundingBoxDescent;
        const lineHeight = parseFloat(styles.lineHeight);
        if ([ascent, descent, inkDescent, lineHeight].every(Number.isFinite) && lineHeight > 0) {
          // The entry animation transforms "Dance", which makes it an offsetParent;
          // walk the chain so both measurements are in .cinema-title coordinates.
          const layoutTop = (el) => {
            let y = 0;
            for (let node = el; node && node !== title; node = node.offsetParent) y += node.offsetTop || 0;
            return y;
          };
          // Multi-word titles (RETRO METRO) wrap to several line boxes; measureText only
          // describes one line, so advance to the last line before adding the ink descent.
          const lines = Math.max(1, Math.round(word.offsetHeight / lineHeight));
          const inkBottom = layoutTop(word) + (lineHeight - ascent - descent) / 2 + ascent + inkDescent + (lines - 1) * lineHeight;
          const ruleCenter = layoutTop(rule) + rule.offsetHeight / 2;
          const scale = parseFloat(getComputedStyle(layers).getPropertyValue("--stage-scale")) || 1;
          const marginNow = parseFloat(getComputedStyle(rule).marginTop) || 0;
          rule.style.marginTop = `${(marginNow + inkBottom + 16 * scale - ruleCenter).toFixed(1)}px`;
        }
      }
    }
    const identity = scene.querySelector(".cinema-entry");
    const text = identity?.querySelector(".cinema-entry-text");
    if (!identity || !text) return;
    // Measure from the stylesheet's box each time (fonts, resize and re-renders call this again).
    identity.style.height = "";
    identity.style.top = "";
    identity.style.setProperty("--cinema-entry-fit", "1");
    const scale = Number(layers.style.getPropertyValue("--stage-scale")) || 1;
    const available = identity.clientHeight - 20 * scale;
    if (available <= 0) return;
    let fit = 1;
    for (let i = 0; i < 4 && text.offsetHeight > available; i++) {
      fit *= available / text.offsetHeight * 0.97;
      identity.style.setProperty("--cinema-entry-fit", fit.toFixed(3));
    }
    placeEntryUnderTitle(title, rule, identity, text, scale);
  }

  /* The college plate sits a short, fixed distance under the title's rule (owner, 25 Nov 2026:
     "theres too much gap here"). It used to be pinned at 64-68 % of the screen in a 180px box,
     so a shorter title left a wide empty band. The plate now hugs its text and only ever moves
     up from the stylesheet position, so it can never run into the brand footer. */
  function placeEntryUnderTitle(title, rule, identity, text, scale) {
    if (!title || !rule || identity.offsetParent !== title.offsetParent) return;
    let ruleTop = 0;
    for (let node = rule; node && node !== title; node = node.offsetParent) ruleTop += node.offsetTop || 0;
    const ruleBottom = title.offsetTop + ruleTop + rule.offsetHeight;
    const plate = Math.min(identity.clientHeight, Math.max(120 * scale, text.offsetHeight + 56 * scale));
    identity.style.height = `${plate.toFixed(1)}px`;
    const wanted = ruleBottom + 34 * scale;
    if (Number.isFinite(wanted) && wanted < identity.offsetTop) identity.style.top = `${wanted.toFixed(1)}px`;
  }

  function fitRevealNameplate() {
    const plate = scene.querySelector(".phase-reveal > .nameplate");
    if (!plate) return;
    plate.style.setProperty("--reveal-name-fit", "1");
    // Reserve the badge's 540px height and 80px bottom safe area.
    // Swamiji-on-top on a wide screen stacks three rows in 1080px, so the team block gets less.
    const tight = layers.dataset.revealLayout === "guru-top" && layers.dataset.aspect !== "square";
    const available = (tight ? 140 : 300) * Number(layers.style.getPropertyValue("--stage-scale"));
    if (available <= 0) return;
    // A square screen also keeps the event line ("SEMI CLASSICAL DANCE") between the frame's top
    // corner flourishes, which sit closer in than on a wide screen.
    const maxWidth = layers.dataset.aspect === "square" ? layers.clientWidth * 0.64 : Infinity;
    const eventLine = plate.querySelector(".np-event");
    const widthOf = () => (eventLine ? eventLine.scrollWidth : 0);
    let fit = 1;
    for (let i = 0; i < 4 && (plate.offsetHeight > available || widthOf() > maxWidth); i++) {
      fit *= Math.min(available / plate.offsetHeight, maxWidth / (widthOf() || 1)) * 0.97;
      plate.style.setProperty("--reveal-name-fit", fit.toFixed(3));
    }
  }

  function onPhaseEntered(phase, pack, { keepApplause = false } = {}) {
    clearRevealTimers();
    stopStageCues({ keepApplause });
    paintParticles(pack);
    applySceneMusic(phase, pack);

    // No "tick" on entering the intro (owner, 27 Nov 2026: "remove the bing sound when i press run
    // autoshow"): the intro opens on its own music only.

    if (phase === PHASE.SCORE_COUNTDOWN) {
      // The server advances the show when the countdown finishes; the stage only plays it.
      // A category with its own film plays that; otherwise the standard countdown runs.
      startCountdown();
      return;
    }

    if (phase === PHASE.SCORE_REVEAL) {
      runScoreReveal(activeEntry());
    }
  }

  function render() {
    if (!view) return;

    const phase = view.showState.phase;
    const entry = activeEntry();
    const pack = packForActive();
    const eventType = entry ? view.eventTypes.find((t) => t.id === entry.eventTypeId) : null;
    syncCrossfade();
    // Each theme has its own font choice (stageFonts.js): Bevan, or the theme's own lettering.
    const stageFont = stageFontFor(view.config, entry ? entry.eventTypeId : null);
    layers.dataset.typography = stageFont === "theme" ? "cinematic" : "bevan";
    layers.classList.toggle("hide-fest-caption", !showRevealFestCaption(view.config));
    // Score screen layout (revealLayout.js): CSS only, so it switches at once, even mid-reveal.
    layers.dataset.revealLayout = normalizeRevealLayout(view.config.revealLayout);
    layers.dataset.brandLogo = normalizeBrandLogoPosition(view.config.brandLogoPosition);
    syncStickers();

    if (phase === PHASE.STANDBY || phase === PHASE.INTRO) {
      sound.preloadCues?.();
      // Decode the selected team's intro music now so it starts with the intro screen.
      if (phase === PHASE.STANDBY) {
        const nextIntro = sceneTrack(PHASE.INTRO);
        if (nextIntro) music.prefetch?.(nextIntro.url);
      }
    }

    const signature = {
      phase,
      entryId: entry ? entry.id : null,
      replayToken: view.showState.replayToken || 0,
      revealToken: view.showState.revealToken || 0,
      countdownToken: view.showState.countdownToken || 0,
    };
    const { festName, occasion, primaryBrand, footer, themeNames, brandLines } = view.config;
    // The font is part of the content: switching it re-measures the intro title and its plate.
    const content = JSON.stringify({ entries: view.entries, eventTypes: view.eventTypes, judges: view.judges, config: { festName, occasion, primaryBrand, footer, themeNames, brandLines }, stageFont });

    // Another team of the same theme picked in Standby: the standby screen does not depend on
    // the team, so it is not a new scene and nothing on screen restarts (owner, 26 Nov 2026).
    const eventTypeId = entry ? entry.eventTypeId : null;
    const sameThemeStandby = phase === PHASE.STANDBY && lastRendered.phase === PHASE.STANDBY && eventTypeId === lastRendered.eventTypeId;
    const structural =
      signature.phase !== lastRendered.phase ||
      (signature.entryId !== lastRendered.entryId && !sameThemeStandby) ||
      signature.replayToken !== lastRendered.replayToken ||
      signature.revealToken !== lastRendered.revealToken ||
      // A replay restarts the film on the same phase; the token makes it structural.
      signature.countdownToken !== lastRendered.countdownToken;
    const contentChanged = content !== lastRendered.content;

    if (!structural && !contentChanged) {
      lastRendered.entryId = signature.entryId;
      syncRisingLights(pack);
      applySceneMusic(phase, pack);
      syncPause();
      return;
    }

    // Text updates must not replace a running film or an unseen/paused reveal.
    if (!structural && (phase === PHASE.SCORE_COUNTDOWN || (phase === PHASE.SCORE_REVEAL && (timeline || pendingReveal)))) {
      if (phase === PHASE.SCORE_REVEAL && entry) {
        const plate = scene.querySelector(".phase-reveal > .nameplate");
        if (plate) plate.outerHTML = namePlate(entry, eventType, { compact: true });
        fitRevealNameplate();
      }
      applySceneMusic(phase, pack);
      syncPause();
      lastRendered.content = content;
      return;
    }

    // A manual Next from the intro (no Auto Show deadline to plan ahead), or an Auto Show
    // countdown whose planned fade had not started by the switch (a slowed-down page): keep the
    // intro on screen and crossfade the countdown in over it (on the server's clock); only once
    // the countdown covers it is the intro replaced underneath.
    const enteringCountdown = structural && phase === PHASE.SCORE_COUNTDOWN && lastRendered.phase === PHASE.INTRO && !manualCrossDone;
    if (enteringCountdown && (manualCross || !cross?.preroll || !cross.faded)) {
      if (!manualCross) {
        const { startedAt, pausedAt, durationMs } = countdownTiming();
        let current = cross;
        if (current?.preroll && Math.abs(current.switchAt - startedAt) <= 1500 && current.ok !== false && current.preroll.isActive()) {
          // The prepared Auto Show countdown: its own fade timer is replaced by this one.
          for (const timer of current.timers) clearTimeout(timer);
          current.timers = [];
        } else {
          cancelCrossfade({ restore: false });
          current = { switchAt: startedAt, timers: [], preroll: null, ready: null, ok: null, faded: false, cancelled: false };
          cross = current;
          prepareCountdown(current, { startedAt, durationMs, paused: isPaused(), pausedAt });
        }
        manualCross = current;
        music.setTransitionHold?.(true, CROSSFADE.manualMs / 1000);
        const finish = () => {
          if (manualCross !== current) return;
          manualCross = null;
          clearTimeout(current.safety);
          if (destroyed) return;
          manualCrossDone = true;
          try { render(); } finally { manualCrossDone = false; }
          // The countdown keeps music silent; if the show moved elsewhere meanwhile, it returns.
          music.setTransitionHold?.(false, 0.4);
        };
        current.ready.then((ok) => {
          if (ok) fadeInPrepared(current, CROSSFADE.manualMs);
          current.timers.push(setTimeout(finish, ok ? CROSSFADE.manualMs : 0));
        });
        current.safety = setTimeout(finish, CROSSFADE.manualMs + 1500); // never stuck on the intro
      }
      return;
    }

    // Let the supplied applause tail finish when the operator leaves the score screen.
    const keepApplause = phase === PHASE.STANDBY && lastRendered.phase === PHASE.SCORE_REVEAL;

    if (film) {
      if (phase === PHASE.SCORE_REVEAL && lastRendered.phase === PHASE.SCORE_COUNTDOWN) {
        // The countdown's last frame dissolves into the score screen; its team rail goes with it
        // instead of vanishing when the scene below is replaced.
        film.carry?.(scene.querySelector(".countdown-entry"));
        film.reveal();
      } else if (phase === PHASE.INTRO) {
        film.abort();
        film = null;
      } else {
        film.destroy();
        film = null;
      }
    }

    if (countdown) {
      countdown.destroy();
      countdown = null;
    }

    applyPackVars(layers, pack);
    syncRisingLights(pack);
    layers.classList.toggle("is-paused", isPaused());
    layers.dataset.phase = phase;
    layers.dataset.backdrop = backdropKind(pack);

    let html = "";
    switch (phase) {
      case PHASE.INTRO:
        html = entry ? renderIntro(entry, eventType, pack) : renderStandby();
        break;
      case PHASE.SCORE_COUNTDOWN:
        html = entry ? renderCountdown(entry, eventType, pack) : renderStandby();
        break;
      case PHASE.SCORE_REVEAL:
        html = entry ? renderReveal(entry, eventType, pack) : renderStandby();
        break;
      default:
        html = renderStandby();
    }

    const frameKey = backdropKind(pack);
    const sceneHtml = html + overrideMarkup();
    // A text or setting change on the same scene (a renamed team, another same-theme team in
    // Standby) patches the screen in place: unchanged parts keep running instead of every
    // entrance and backdrop animation replaying. A new scene, or the emergency override
    // panel (which binds its own buttons), is drawn fresh.
    if (!structural && !overrideOpen && !lastSceneHadOverride) {
      if (sceneHtml !== lastSceneHtml) patchHtml(scene, sceneHtml);
    } else {
      scene.innerHTML = sceneHtml;
    }
    lastSceneHtml = sceneHtml;
    lastSceneHadOverride = overrideOpen;
    fitCinemaTitle();
    fitRevealNameplate();
    if (frameKey !== lastFrameKey) {
      frame.innerHTML = stageBorder(pack);
      lastFrameKey = frameKey;
    }
    lastRendered = { ...signature, content, eventTypeId };

    if (structural) onPhaseEntered(phase, pack, { keepApplause });
    else {
      applySceneMusic(phase, pack);
      if (phase === PHASE.SCORE_REVEAL) finishScoreReveal();
    }
    syncPause();
    bindOverride();
  }

  /* ------------------------------------------- last-resort local override */

  function overrideMarkup() {
    if (!overrideOpen) return "";
    const phases = [PHASE.STANDBY, PHASE.INTRO, PHASE.SCORE_COUNTDOWN, PHASE.SCORE_REVEAL];
    return `
      <div class="stage-override" role="dialog" aria-label="Local stage override">
        <h3>Local override</h3>
        <p>Sync is unavailable. This changes only this screen, not the operator's show state.</p>
        <div class="stage-override-grid">
          ${phases.map((p) => `<button type="button" data-phase="${p}">${p.replace(/_/g, " ").toLowerCase()}</button>`).join("")}
        </div>
        <button type="button" class="stage-override-close">Close</button>
      </div>`;
  }

  function bindOverride() {
    const panel = layers.querySelector(".stage-override");
    if (!panel) return;
    panel.querySelector(".stage-override-close").addEventListener("click", () => {
      overrideOpen = false;
      panel.remove();
    });
    for (const button of panel.querySelectorAll("[data-phase]")) {
      button.addEventListener("click", () => {
        const forced = button.dataset.phase;
        lastRendered = { phase: null, entryId: null, replayToken: -1, revealToken: -1, content: "" };
        view = { ...view, showState: { ...view.showState, phase: normalizePhase(forced), autoShow: null, paused: false } };
        overrideOpen = false;
        render();
      });
    }
  }

  function onKeyDown(event) {
    if (!(event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "o")) return;
    event.preventDefault();
    overrideOpen = !overrideOpen;
    if (!view) return;

    const panel = layers.querySelector(".stage-override");
    if (overrideOpen && !panel) {
      scene.insertAdjacentHTML("beforeend", overrideMarkup());
      bindOverride();
    } else if (!overrideOpen && panel) {
      panel.remove();
    }
  }
  window.addEventListener("keydown", onKeyDown);

  /* -------------------------------------------------------------- public */

  for (const theme of STICKER_THEMES) {
    loadStickerManifest(theme).then((loaded) => {
      if (destroyed) return;
      stickerManifests[theme] = loaded;
      syncStickers();
    });
  }

  loadManifest().then((loaded) => {
    if (!loaded) return;
    manifest = loaded;
    lastRendered.content = "";
    render();
  });

  function playPreviewCue(themeId, trackId) {
    const theme = themeById(manifest, themeId);
    const track = theme && theme.tracks.find((item) => item.id === trackId);
    if (!track) return;
    const settings = resolveTrackSettings(view && view.config, themeId, track);
    music.previewStart(track.path, { gain: trackGain(manifest, track, settings) });
  }

  // Library previews requested from a controller play here; the live show track fades
  // out and resumes afterwards. Only this stage surface receives these cues.
  const offPreview = backend.onPreview?.(({ kind = "music", action, themeId, trackId } = {}) => {
    if (kind !== "music") return;
    if (action === "stop") {
      music.previewStop();
      return;
    }
    if (action !== "start") return;
    // The rescan can land after the stage booted offline; retry once before dropping the cue.
    if (!manifest) {
      loadManifest({ force: true }).then((loaded) => {
        if (!loaded) return;
        manifest = loaded;
        lastRendered.content = "";
        render();
        playPreviewCue(themeId, trackId);
      });
      return;
    }
    playPreviewCue(themeId, trackId);
  });

  return {
    render(nextView) {
      if (!nextView) return;
      serverSkew = Number(nextView.serverTime) > 0 ? Date.now() - Number(nextView.serverTime) : 0;
      view = { ...nextView, showState: { ...nextView.showState, phase: normalizePhase(nextView.showState.phase) } };
      render();
    },
    retryMedia() {
      if (countdown) countdown.retryPlayback();
      if (film) film.retryPlayback();
      if (sound && sound.ctx && sound.ctx.state === "running") reportStage({ type: "audio", unlocked: true });
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibility);
      clearRevealTimers();
      stopStageCues();
      if (manualCross) clearTimeout(manualCross.safety);
      manualCross = null;
      cancelCrossfade({ restore: false });
      if (countdown) countdown.destroy();
      if (film) film.destroy();
      if (offPreview) offPreview();
      risingLights?.destroy();
      music.dispose();
      layers.remove();
    },
  };
}
