/**
 * /stage — the projected screen.
 *
 * Renders whatever phase the backend says is live. It holds no state of its own beyond
 * what it needs to avoid re-animating, so a reload or a dropped connection resumes the
 * show exactly where the operator left it. Scores are structurally unavailable here until
 * the server publishes a reveal.
 */

import { PHASE, normalizePhase } from "../show/stateMachine.js";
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
import { createCountdownFilm, preloadFilm } from "./countdownFilm.js";
import { loadVideoManifest, resolveCountdownVideo, findCountdownVideo } from "../show/countdownVideoConfig.js";
import { music } from "../fx/music.js";
import { escapeHtml } from "../util/html.js";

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
  let videoManifest = null;
  let countdown = null;
  let film = null;
  let previewFilm = null;
  let previewTimer = null;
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
  layers.append(scene, frame, filmLayer, stickerLayer);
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
    // 1920x1080 design base; scales typography and safe margins to any 16:9 output.
    const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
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

  function applySceneMusic(phase, pack, { newReveal = false } = {}) {
    const scene = sceneTrack(phase);
    music.setScene(phase, scene ? scene.url : pack.audio && pack.audio.track, {
      newReveal,
      settings: scene ? scene.settings : undefined,
      gain: scene ? scene.gain : undefined,
    });
  }

  /* ---------------------------------------------------- countdown film */

  function filmForEntry(entry) {
    if (!view || !entry || !videoManifest) return null;
    return resolveCountdownVideo(videoManifest, view.config, entry.eventTypeId);
  }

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

  /** Standard countdown for categories with no film, or when the film fails. */
  function mountFallbackCountdown() {
    if (!view || view.showState.phase !== PHASE.SCORE_COUNTDOWN || countdown) return;
    const host = layers.querySelector(".countdown-host");
    if (!host) return;
    const resolved = filmForEntry(activeEntry());
    countdown = mountCountdown(host, {
      onComplete: () => {},
      startedAt: view.showState.countdownStartedAt ? Number(view.showState.countdownStartedAt) + serverSkew : Date.now(),
      durationMs: view.showState.autoShow ? 7000 : resolved ? resolved.durationMs : undefined,
      paused: isPaused(),
      pausedAt: view.showState.countdownPausedAt ? Number(view.showState.countdownPausedAt) + serverSkew : null,
      video: view.config.countdownVideo,
    });
    if (view.showState.paused) countdown.setPaused(true);
  }

  function stopCountdownPreview() {
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    if (!previewFilm) return;
    try { previewFilm.video.pause(); } catch { /* ignore */ }
    try {
      previewFilm.video.removeAttribute("src");
      previewFilm.video.load();
    } catch { /* ignore */ }
    previewFilm.layer.remove();
    previewFilm = null;
  }

  function startCountdownPreview(categoryId, videoId, startOffset) {
    if (!videoManifest || !view) return;
    // A preview takes over the projector, so it only runs on standby; it must never
    // cover a live intro, countdown or the scores.
    if (view.showState.phase !== PHASE.STANDBY) return;
    const resolved = resolveCountdownVideo(videoManifest, view.config, categoryId);
    const useResolved = resolved && (!videoId || resolved.video.id === videoId);
    const source = useResolved
      ? { path: resolved.video.path, mtimeMs: resolved.video.mtimeMs, offset: resolved.startOffset, volume: resolved.volume }
      : (() => {
          const video = findCountdownVideo(videoManifest, categoryId, videoId);
          if (!video) return null;
          return { path: video.path, mtimeMs: video.mtimeMs, offset: video.startOffset, volume: 1 };
        })();
    if (!source) return;
    // One preview at a time on the projector: a countdown film replaces a music preview.
    music.previewStop();
    stopCountdownPreview();

    const layer = document.createElement("div");
    layer.className = "stage-film stage-film-preview";
    const el = document.createElement("video");
    el.className = "stage-film-video";
    el.setAttribute("playsinline", "");
    el.preload = "auto";
    el.src = `${source.path}?v=${source.mtimeMs}`;
    const offset = Number.isFinite(Number(startOffset)) ? Number(startOffset) : source.offset;
    const level = Math.min(1, Math.max(0, (Number(source.volume) || 1) * (Number(sound.countdownVideoVolume) || 1)));
    el.muted = Boolean(sound.muted) || level <= 0;
    el.volume = el.muted ? 0 : level;
    const seek = () => { try { el.currentTime = offset; } catch { /* ignore */ } };
    if (el.readyState >= 1) seek();
    else el.addEventListener("loadedmetadata", seek, { once: true });
    el.addEventListener("ended", stopCountdownPreview);
    el.addEventListener("error", stopCountdownPreview);
    layer.appendChild(el);
    filmLayer.appendChild(layer);
    previewFilm = { layer, video: el };
    // A blocked or stalled preview must never leave a dark video box on the projector.
    previewTimer = setTimeout(stopCountdownPreview, 60000);
    el.play().catch(() => stopCountdownPreview());
  }

  function startCountdown() {
    stopCountdownPreview();
    const resolved = filmForEntry(activeEntry());
    if (!resolved) {
      mountFallbackCountdown();
      return;
    }
    const player = createCountdownFilm(filmLayer, {
      onFailure: (kind, error) => {
        const detail = error && error.message ? ` ${error.message}` : "";
        reportStageWarning(`Countdown film unavailable (${kind}).${detail} Standard countdown in use.`);
      },
      onAutoplayBlocked: () => reportStage({ type: "audio", unlocked: false }),
      onAudioReady: () => reportStage({ type: "audio", unlocked: true }),
    });
    film = player;
    const startedAt = view.showState.countdownStartedAt ? Number(view.showState.countdownStartedAt) + serverSkew : Date.now();
    const pausedAt = view.showState.countdownPausedAt ? Number(view.showState.countdownPausedAt) + serverSkew : null;
    player
      .start({ film: resolved, startedAt, paused: isPaused(), pausedAt })
      .then((ok) => {
        if (ok || film !== player || view.showState.phase !== PHASE.SCORE_COUNTDOWN) return;
        if (film) {
          film.destroy();
          film = null;
        }
        mountFallbackCountdown();
      })
      .catch(() => {
        if (film !== player || view.showState.phase !== PHASE.SCORE_COUNTDOWN) return;
        player.destroy();
        film = null;
        mountFallbackCountdown();
      });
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

  function namePlate(entry, eventType, { compact = false } = {}) {
    return `
      <div class="nameplate ${compact ? "nameplate-compact" : ""}">
        ${glints(NAME_GLINTS)}
        <div class="np-event">
          <span class="np-event-icon" aria-hidden="true">${escapeHtml(eventType ? eventType.icon || "" : "")}</span>
          <span class="np-event-label">${escapeHtml(typeLabel(eventType))}</span>
        </div>
        <h2 class="np-team">${escapeHtml(entry.teamName || "")}</h2>
      </div>`;
  }

  function brandHeader() {
    const config = view ? view.config : {};
    return `
      <div class="stage-brand">
        <div class="stage-brand-primary">${escapeHtml(config.primaryBrand || "")}</div>
        <div class="stage-brand-fest">${escapeHtml(config.festName || "")}</div>
        ${config.occasion ? `<div class="stage-brand-occasion">${escapeHtml(config.occasion)}</div>` : ""}
      </div>`;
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
      <div class="phase-intro" data-intro-duration="12">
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
      <div class="countdown-entry">${namePlate(entry, eventType, { compact: true })}</div>`;
  }

  /* Circular ribbon badge in the supplied score-background style: gold
     patterned rim, maroon rings and arc lettering around the final total. */
  function scoreBadge(label) {
    const text = String(label || "").trim();
    const arcSize = text.length > 15 ? 27 : text.length > 11 ? 32 : 36;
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
          <path id="scoreTopArc" d="M 96 300 A 204 204 0 1 1 504 300"/>
          <path id="scoreInnerArc" d="M 162 300 A 138 138 0 1 1 438 300"/>
          <path id="scoreBottomArc" d="M 72 300 A 228 228 0 0 0 528 300"/>
          <g id="scoreStar"><path d="M0 -15 L3.4 -4.7 L14.3 -4.7 L5.5 1.7 L8.8 12 L0 5.6 L-8.8 12 L-5.5 1.7 L-14.3 -4.7 L-3.4 -4.7 Z"/></g>
        </defs>
        <circle cx="300" cy="300" r="294" fill="url(#scoreBadgeGold)"/>
        <circle cx="300" cy="300" r="294" fill="url(#scoreBadgeRim)"/>
        <circle cx="300" cy="300" r="250" fill="url(#scoreBadgeGold)"/>
        <circle cx="300" cy="300" r="248" fill="none" stroke="#5d0f12" stroke-width="3"/>
        <circle cx="300" cy="300" r="236" fill="none" stroke="#5d0f12" stroke-width="1.5"/>
        <circle cx="300" cy="300" r="196" fill="#fdf0c8"/>
        <circle cx="300" cy="300" r="196" fill="none" stroke="#5d0f12" stroke-width="4"/>
        <circle cx="300" cy="300" r="180" fill="none" stroke="#5d0f12" stroke-width="2" stroke-dasharray="1 9" stroke-linecap="round"/>
        <text class="score-badge-text" font-size="${arcSize}"><textPath href="#scoreTopArc" startOffset="50%" text-anchor="middle">${escapeHtml(text)}</textPath></text>
        <text class="score-badge-text score-badge-text--small" font-size="19"><textPath href="#scoreInnerArc" startOffset="50%" text-anchor="middle">FINAL SCORE</textPath></text>
        <text class="score-badge-text score-badge-text--bottom" font-size="23"><textPath href="#scoreBottomArc" startOffset="50%" text-anchor="middle">BGS UTSAV 2026</textPath></text>
        <use href="#scoreStar" transform="translate(66 300)" fill="#5d0f12"/>
        <use href="#scoreStar" transform="translate(534 300)" fill="#5d0f12"/>
      </svg>`;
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
                <div class="sr-judge">${escapeHtml(score.label)}</div>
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
          ${medallion("reveal-guru")}
          <div class="sr-total">
            <div class="score-badge">
              ${scoreBadge(eventType ? typeLabel(eventType) : "")}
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

  // Track recorded sources so an emergency stop also cancels the riser's future boom.
  function stopStageCues({ keepApplause = false } = {}) {
    cueEpoch += 1;
    for (const cue of activeCues) {
      if (keepApplause && cue.bus === "applause") continue;
      cue.source.onended = null;
      try { cue.source.stop(); cue.source.disconnect(); cue.gain.disconnect(); } catch { /* already ended */ }
      activeCues.delete(cue);
    }
    if (!keepApplause) sound.stopApplause(0.05);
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
    const name = kind === "start" ? "reveal_bang" : kind === "total" ? "reveal_bang_final" : kind === "applause" ? "applause" : "reveal_bang_boom_only";
    const offset = kind === "total" ? 2.45 : kind === "start" ? Math.max(0, elapsedSec) : 0;
    const volume = Math.min(1, gain) * (kind === "start" ? 0.9 : kind === "judge" ? 0.92 : 1);
    if (typeof sound.playCueTo !== "function") {
      // Synthesized applause schedules future claps that cannot be cancelled or paused.
      if (bus === "applause") reportStageWarning("Applause cue unavailable. Stage visuals remain synchronized.");
      else if (kind !== "start") Promise.resolve(sound.playBang(kind, { gain, isCurrent })).catch(() => {});
      return;
    }
    Promise.resolve(sound.playCueTo(bus, name, { volume, offset, isCurrent })).then((node) => {
      if (!isCurrent()) {
        if (node) { try { node.source.stop(); node.gain.disconnect(); } catch { /* ignore */ } }
        return;
      }
      if (node) {
        attachCue({ ...node, bus, offset });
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
    if (countdown) countdown.setPaused(paused);
    if (film) film.setPaused(paused);
    if (timeline) timeline.setPaused(paused, autoElapsed());
    if (paused !== cuesPaused) {
      cuesPaused = paused;
      cueEpoch += 1;
      for (const cue of activeCues) {
        if (paused) {
          cue.offset += Math.max(0, sound.ctx.currentTime - cue.startedAt);
          cue.source.onended = null;
          try { cue.source.stop(); cue.source.disconnect(); } catch { /* ignore */ }
        } else if (cue.offset < cue.source.buffer.duration) {
          const source = sound.ctx.createBufferSource();
          source.buffer = cue.source.buffer;
          source.connect(cue.gain);
          cue.source = source;
          attachCue(cue);
          source.start(sound.ctx.currentTime, cue.offset);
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
    const now = view.showState.autoShow?.pausedAt ?? (Date.now() - serverSkew);
    const decision = deferredDecision ?? shouldPlayReveal({ key, storedKey: readGuard(REVEAL_GUARD_KEY), revealedAt, now });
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
    let firstImpactMissing = true;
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
        bigJudge.textContent = card.querySelector(".sr-judge")?.textContent || "";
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
    if (elapsedMs < CUE_MAX_DELAY_MS) playStageCue("start", { elapsedSec: elapsedMs / 1000, onStarted: () => { firstImpactMissing = false; } });
    cards.forEach((card, index) => {
      const at = REVEAL_RISER_MS + index * slotMs;
      const landedAt = at + holdMs + flyMs;
      if (landedAt <= elapsedMs) return landCard(index);
      clock.at(at, () => {
        if (clock.elapsed() >= landedAt) return landCard(index);
        showBig(index);
        if (clock.elapsed() - at <= CUE_MAX_DELAY_MS && (index > 0 || firstImpactMissing)) playStageCue("judge");
      });
      clock.at(at + holdMs, () => {
        if (clock.elapsed() < landedAt) flyToCard(index, Math.max(1, landedAt - clock.elapsed()));
      });
      clock.at(landedAt, () => landCard(index));
    });
    clock.at(REVEAL_TOTAL_MS, () => {
      cards.forEach((card, index) => landCard(index));
      if (total) {
        const value = total.querySelector(".sr-total-value");
        if (value) value.textContent = value.dataset.final;
        total.classList.add("is-revealed");
      }
      if (clock.elapsed() - REVEAL_TOTAL_MS <= CUE_MAX_DELAY_MS) {
        playStageCue("total");
        if (fx.glitter) fx.glitter.explodeGlitter(320);
        if (fx.confettiCanvas) fx.launchConfetti(fx.confettiCanvas, 1700, { ignoreReducedMotion: true });
      }
    });
    clock.at(REVEAL_TOTAL_MS + 650, () => {
      if (run !== revealRun || clock.elapsed() - REVEAL_TOTAL_MS - 650 > CUE_MAX_DELAY_MS) return;
      playStageCue("applause", { onStarted: () => music.resumeForApplause() });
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
    identity.style.setProperty("--cinema-entry-fit", "1");
    const available = identity.clientHeight - 20 * Number(layers.style.getPropertyValue("--stage-scale"));
    if (available <= 0) return;
    let fit = 1;
    for (let i = 0; i < 4 && text.offsetHeight > available; i++) {
      fit *= available / text.offsetHeight * 0.97;
      identity.style.setProperty("--cinema-entry-fit", fit.toFixed(3));
    }
  }

  function fitRevealNameplate() {
    const plate = scene.querySelector(".phase-reveal > .nameplate");
    if (!plate) return;
    plate.style.setProperty("--reveal-name-fit", "1");
    // Reserve the badge's 540px height and 80px bottom safe area.
    const available = 300 * Number(layers.style.getPropertyValue("--stage-scale"));
    if (available <= 0) return;
    let fit = 1;
    for (let i = 0; i < 4 && plate.offsetHeight > available; i++) {
      fit *= available / plate.offsetHeight * 0.97;
      plate.style.setProperty("--reveal-name-fit", fit.toFixed(3));
    }
  }

  function onPhaseEntered(phase, pack, { keepApplause = false } = {}) {
    clearRevealTimers();
    stopStageCues({ keepApplause });
    paintParticles(pack);
    applySceneMusic(phase, pack, { newReveal: phase === PHASE.SCORE_REVEAL });

    if (phase === PHASE.INTRO && !isPaused()) {
      sound.playThemeTransition();
    }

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
    if (phase !== PHASE.STANDBY) stopCountdownPreview();
    const entry = activeEntry();
    const pack = packForActive();
    const eventType = entry ? view.eventTypes.find((t) => t.id === entry.eventTypeId) : null;
    layers.dataset.typography = view.config.stageTypography === "original" ? "original" : "cinematic";
    syncStickers();

    // Warm the upcoming film's blob while the entry approaches the countdown.
    if (phase === PHASE.STANDBY || phase === PHASE.INTRO) {
      sound.preloadCues?.();
      const upcoming = filmForEntry(entry);
      if (upcoming) preloadFilm(upcoming).catch(() => {});
    }

    const signature = {
      phase,
      entryId: entry ? entry.id : null,
      replayToken: view.showState.replayToken || 0,
      revealToken: view.showState.revealToken || 0,
      countdownToken: view.showState.countdownToken || 0,
    };
    const { festName, occasion, primaryBrand, footer, themeNames } = view.config;
    const content = JSON.stringify({ entries: view.entries, eventTypes: view.eventTypes, judges: view.judges, config: { festName, occasion, primaryBrand, footer, themeNames } });

    const structural =
      signature.phase !== lastRendered.phase ||
      signature.entryId !== lastRendered.entryId ||
      signature.replayToken !== lastRendered.replayToken ||
      signature.revealToken !== lastRendered.revealToken ||
      // A replay restarts the film on the same phase; the token makes it structural.
      signature.countdownToken !== lastRendered.countdownToken;
    const contentChanged = content !== lastRendered.content;

    if (!structural && !contentChanged) {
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

    // Let the supplied applause tail finish when the operator leaves the score screen.
    const keepApplause = phase === PHASE.STANDBY && lastRendered.phase === PHASE.SCORE_REVEAL;

    if (film) {
      if (phase === PHASE.SCORE_REVEAL && lastRendered.phase === PHASE.SCORE_COUNTDOWN) {
        // Crossfade the picture into the reveal and let the film's sound tail finish.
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
    scene.innerHTML = html + overrideMarkup();
    fitCinemaTitle();
    fitRevealNameplate();
    if (frameKey !== lastFrameKey) {
      frame.innerHTML = stageBorder(pack);
      lastFrameKey = frameKey;
    }
    lastRendered = { ...signature, content };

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

  loadVideoManifest().then((loaded) => {
    videoManifest = loaded || null;
    if (loaded && view) render();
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
  const offPreview = backend.onPreview?.(({ kind = "music", action, themeId, trackId, categoryId, videoId, startOffset } = {}) => {
    if (kind === "countdown") {
      if (action === "stop") stopCountdownPreview();
      else if (action === "start") startCountdownPreview(categoryId, videoId, startOffset);
      return;
    }
    if (action === "stop") {
      music.previewStop();
      stopCountdownPreview();
      return;
    }
    if (action !== "start") return;
    // Starting a music preview replaces any countdown preview on the projector.
    stopCountdownPreview();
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
      if (countdown) countdown.destroy();
      if (film) film.destroy();
      stopCountdownPreview();
      if (offPreview) offPreview();
      music.dispose();
      layers.remove();
    },
  };
}
