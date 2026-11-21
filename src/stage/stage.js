/**
 * /stage — the projected screen.
 *
 * Renders whatever phase the backend says is live. It holds no state of its own beyond
 * what it needs to avoid re-animating, so a reload or a dropped connection resumes the
 * show exactly where the operator left it. Scores are structurally unavailable here until
 * the server publishes a reveal.
 */

import { PHASE } from "../show/stateMachine.js";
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
import { shouldPlayReveal, shouldPlayLeaderboard } from "./revealGuard.js";
import { cinematicAsset, renderCinematicIntro } from "./cinematic.js";
import { mountCountdown } from "../show/countdown.js";
import { createCountdownFilm, preloadFilm } from "./countdownFilm.js";
import { loadVideoManifest, resolveCountdownVideo, findCountdownVideo } from "../show/countdownVideoConfig.js";
import { music } from "../fx/music.js";
import { escapeHtml } from "../util/html.js";

/* The reveal hit may fire exactly once per published reveal; these guards survive a
   stage reload so reconnects, REVEAL_NOW, or re-renders never replay the bang. */
const REVEAL_GUARD_KEY = "bgputsav.revealHit";
const LEADERBOARD_GUARD_KEY = "bgputsav.leaderboardHit";
// The supplied reveal riser is 1.8 s plus a 50 ms gap, so the first boom lands at 1.85 s.
const REVEAL_RISER_MS = 1850;
// Each judge's score lands at full size first, holds long enough to be read from the
// back of the hall, then flies into its card in the right-hand stack.
const REVEAL_HOLD_MS = 950;
const REVEAL_FLY_MS = 620;
const LEADERBOARD_STEP_MS = 450;
const LEADERBOARD_PAGE_SIZE = 6;
const LEADERBOARD_PAGE_MS = 9000;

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

export function createStage({ root, backend, fx, sound }) {
  let view = null;
  let manifest = null;
  let videoManifest = null;
  let countdown = null;
  let film = null;
  let previewFilm = null;
  const sentWarnings = new Set();
  let revealTimers = [];
  let revealRun = 0;
  let lbTimer = null;
  let overrideOpen = false;
  let lastRendered = { phase: null, entryId: null, replayToken: -1, revealToken: -1, content: "" };
  let lastFrameKey = "";
  let scaleFrame = null;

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
  layers.append(scene, frame, filmLayer);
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
  const ROW_GLINTS = [[1, 14, 7], [99, 14, 9], [1, 86, 8], [99, 86, 7]];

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
      fitLeaderboardPage(scene.querySelector(".lb-page.is-current"));
    });
  };
  window.addEventListener("resize", onResize);
  applyScale();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      fitCinemaTitle();
      fitLeaderboardPage(scene.querySelector(".lb-page.is-current"));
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
    const offStage = phase === PHASE.STANDBY || phase === PHASE.LEADERBOARD;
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
      startedAt: view.showState.countdownStartedAt,
      durationMs: resolved ? resolved.durationMs : undefined,
      paused: Boolean(view.showState.paused),
      pausedAt: view.showState.countdownPausedAt,
      video: view.config.countdownVideo,
    });
    if (view.showState.paused) countdown.setPaused(true);
  }

  function stopCountdownPreview() {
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
    // Never disturb a live countdown with a preview.
    if (view.showState.phase === PHASE.SCORE_COUNTDOWN) return;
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
    layer.appendChild(el);
    filmLayer.appendChild(layer);
    el.play().catch(() => {});
    previewFilm = { layer, video: el };
  }

  function startCountdown() {
    stopCountdownPreview();
    const resolved = filmForEntry(activeEntry());
    if (!resolved) {
      mountFallbackCountdown();
      return;
    }
    film = createCountdownFilm(filmLayer, {
      onFailure: (kind, error) => {
        const detail = error && error.message ? ` ${error.message}` : "";
        reportStageWarning(`Countdown film unavailable (${kind}).${detail} Standard countdown in use.`);
      },
      onAutoplayBlocked: () => reportStage({ type: "audio", unlocked: false }),
      onAudioReady: () => reportStage({ type: "audio", unlocked: true }),
    });
    const skew = Number(view.serverTime) ? Date.now() - Number(view.serverTime) : 0;
    const startedAt = (Number(view.showState.countdownStartedAt) || Date.now()) + skew;
    const pausedAt = view.showState.countdownPausedAt ? Number(view.showState.countdownPausedAt) + skew : null;
    film
      .start({ film: resolved, startedAt, paused: Boolean(view.showState.paused), pausedAt })
      .then((ok) => {
        if (ok) return;
        if (film) {
          film.destroy();
          film = null;
        }
        mountFallbackCountdown();
      })
      .catch(() => {
        if (film) {
          film.destroy();
          film = null;
        }
        mountFallbackCountdown();
      });
  }

  function paintParticles(pack) {
    if (fx.particles && pack.particles.colors) {
      fx.particles.setPalette(pack.particles.colors, pack.particles.density);
    }
  }

  function namePlate(entry, eventType, { compact = false, college = false } = {}) {
    const collegeLine = college && entry.college
      ? `<div class="np-college">${escapeHtml(entry.college)}</div>`
      : "";
    return `
      <div class="nameplate ${compact ? "nameplate-compact" : ""}">
        ${glints(NAME_GLINTS)}
        <div class="np-event">
          <span class="np-event-icon" aria-hidden="true">${escapeHtml(eventType ? eventType.icon || "" : "")}</span>
          <span class="np-event-label">${escapeHtml(typeLabel(eventType))}</span>
        </div>
        <h2 class="np-team">${escapeHtml(entry.teamName || "")}</h2>
        ${collegeLine}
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
    const mode = view.showState.standbyMode;
    const next = activeEntry();
    const nextType = next ? view.eventTypes.find((t) => t.id === next.eventTypeId) : null;
    const nextLine = mode === "between" && next
      ? `<div class="standby-next"><span>Next up</span>${escapeHtml(nextType ? `${typeLabel(nextType)} · ` : "")}${escapeHtml(next.teamName || "")}</div>`
      : mode === "final"
        ? `<div class="standby-next"><span>Final standings</span></div>`
        : "";
    return `
      ${renderBackdrop(packForActive(), "ambient")}
      <div class="phase-standby">
        <div class="standby-jai">|| JAI SRI GURUDEV ||${glints(JAI_GLINTS)}</div>
        ${medallion("standby-guru", GURU_GLINTS)}
        ${brandHeader()}
        ${nextLine}
      </div>`;
  }

  function renderIntro(entry, eventType, pack) {
    if (cinematicAsset(pack)) {
      return renderBackdrop(pack, "show") + renderCinematicIntro({ pack, label: typeLabel(eventType), config: view.config });
    }
    return `
      ${renderBackdrop(pack, "show")}
      <div class="phase-intro">
        ${brandHeader()}
        ${namePlate(entry, eventType)}
      </div>`;
  }

  function renderPerformance(entry, eventType, pack) {
    // Handed over to the team: branding stays, motion drops to ambient so it never
    // competes with what is happening on stage.
    return `
      ${renderBackdrop(pack, "ambient")}
      <div class="phase-performance">
        <div class="perf-frame">
          ${namePlate(entry, eventType, { compact: true })}
        </div>
      </div>`;
  }

  function renderJudging(entry, eventType, pack) {
    return `
      ${renderBackdrop(pack, "ambient")}
      <div class="phase-judging">
        <div class="judging-centre">
          <div class="standby-jai judging-jai">|| JAI SRI GURUDEV ||${glints(JAI_GLINTS)}</div>
          ${medallion("judging-guru", GURU_GLINTS)}
        </div>
        <div class="perf-frame">
          ${namePlate(entry, eventType, { compact: true })}
        </div>
      </div>`;
  }

  function renderCountdown(entry, eventType, pack) {
    return `
      ${renderBackdrop(pack, "show")}
      <div class="phase-countdown">
        <div class="countdown-host"></div>
        <div class="countdown-entry">${namePlate(entry, eventType, { compact: true })}</div>
      </div>`;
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
        ${namePlate(entry, eventType, { compact: true, college: true })}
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

  function pageNoteText(index, total) {
    const first = index * LEADERBOARD_PAGE_SIZE + 1;
    const last = Math.min((index + 1) * LEADERBOARD_PAGE_SIZE, total);
    return first === last ? `Place ${first} of ${total}` : `Places ${first}–${last} of ${total}`;
  }

  function renderLeaderboard() {
    const ranked = view.leaderboard || [];
    if (!ranked.length) {
      return `
        ${renderBackdrop(packForActive(), "ambient")}
        <div class="phase-leaderboard">
          ${brandHeader()}
          <h2 class="lb-title">Standings</h2>
          <div class="lb-list"><div class="sr-empty">No results revealed yet</div></div>
        </div>`;
    }

    const pages = [];
    for (let start = 0; start < ranked.length; start += LEADERBOARD_PAGE_SIZE) {
      pages.push(ranked.slice(start, start + LEADERBOARD_PAGE_SIZE));
    }

    const pagesMarkup = pages
      .map((page, pageIndex) => {
        const rows = page
          .map((row, localIndex) => {
            const rank = pageIndex * LEADERBOARD_PAGE_SIZE + localIndex;
            return `
            <div class="lb-row${rank === 0 ? " is-leader" : ""}${pageIndex === 0 ? "" : " is-in"}" style="--i:${localIndex}">
              ${rank < 3 ? glints(ROW_GLINTS) : ""}
              <div class="lb-rank">${rank + 1}</div>
              <div class="lb-main">
                <div class="lb-team">${escapeHtml(row.teamName)}</div>
                <div class="lb-meta">${escapeHtml(row.college)} · ${escapeHtml(typeLabel((view.eventTypes || []).find((t) => t.id === row.eventTypeId) || { id: row.eventTypeId, label: row.eventTypeLabel }))}</div>
              </div>
              <div class="lb-score">${escapeHtml(row.label)}</div>
            </div>`;
          })
          .join("");
        return `<div class="lb-page${pageIndex === 0 ? " is-current" : ""}" data-page="${pageIndex}" aria-hidden="${pageIndex === 0 ? "false" : "true"}"><div class="lb-rows">${rows}</div></div>`;
      })
      .join("");

    return `
      ${renderBackdrop(packForActive(), "ambient")}
      <div class="phase-leaderboard">
        ${brandHeader()}
        <h2 class="lb-title">Standings</h2>
        <div class="lb-list">${pagesMarkup}</div>
        ${pages.length > 1 ? `<div class="lb-page-note" aria-live="polite">${pageNoteText(0, ranked.length)}</div>` : ""}
      </div>`;
  }

  /* --------------------------------------------------------- transitions */

  function clearRevealTimers() {
    revealRun += 1;
    for (const timer of revealTimers) clearTimeout(timer);
    revealTimers = [];
    if (lbTimer) {
      clearTimeout(lbTimer);
      lbTimer = null;
    }
  }

  function animateValue(node, duration = 350) {
    if (!node) return;
    const final = Number(node.dataset.final || 0);
    const start = performance.now();

    const step = (now) => {
      const t = Math.min((now - start) / duration, 1);
      const eased = 1 - (1 - t) ** 3;
      const value = final * eased;
      node.textContent = Number.isInteger(final) ? String(Math.round(value)) : value.toFixed(1);
      if (t < 1) requestAnimationFrame(step);
      else node.textContent = Number.isInteger(final) ? String(final) : final.toFixed(1);
    };
    requestAnimationFrame(step);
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

  function runScoreReveal(entry) {
    clearRevealTimers();
    if (!entry) return finishScoreReveal();
    const revealed = view.revealedScores[entry.id];
    const key = `${entry.id}:${view.showState.revealToken || 0}:${revealed ? revealed.revealedAt || "" : ""}`;
    const revealedAt = revealed ? Date.parse(revealed.revealedAt || "") || 0 : 0;
    const decision = shouldPlayReveal({ key, storedKey: readGuard(REVEAL_GUARD_KEY), revealedAt, now: Date.now() });
    writeGuard(REVEAL_GUARD_KEY, key);
    if (!decision) return finishScoreReveal();

    const run = revealRun;
    const isCurrent = () => run === revealRun;
    let firstImpactMissing = false;
    const cards = [...layers.querySelectorAll(".sr-card")];
    const big = layers.querySelector(".sr-big");
    const bigJudge = big ? big.querySelector(".sr-big-judge") : null;
    const bigValue = big ? big.querySelector(".sr-big-value") : null;
    const total = layers.querySelector(".sr-total");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const landCard = (index) => {
      const card = cards[index];
      if (!card) return;
      const value = card.querySelector(".sr-value");
      if (value) value.textContent = value.dataset.final;
      card.classList.add("is-landed", "is-revealed");
    };

    const showBig = (index) => {
      const card = cards[index];
      if (!card || !big) return;
      const judge = card.querySelector(".sr-judge");
      const source = card.querySelector(".sr-value");
      if (bigJudge) {
        bigJudge.textContent = judge ? judge.textContent : "";
        bigJudge.style.opacity = "";
      }
      if (bigValue) {
        bigValue.dataset.final = source ? source.dataset.final : "0";
        bigValue.style.transform = "";
        bigValue.textContent = bigValue.dataset.final;
      }
      big.classList.remove("is-bang");
      void big.offsetWidth;
      big.classList.add("is-visible", "is-bang");
    };

    // FLIP: fly the full-size number onto its card's value slot, then swap in the card.
    const flyToCard = (index, done) => {
      const card = cards[index];
      const target = card ? card.querySelector(".sr-value") : null;
      if (!big || !bigValue || !target || reduced) {
        if (big) big.classList.remove("is-visible", "is-bang");
        landCard(index);
        done();
        return;
      }
      if (bigJudge) bigJudge.style.opacity = "0";
      const from = bigValue.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      const dx = to.left + to.width / 2 - (from.left + from.width / 2);
      const dy = to.top + to.height / 2 - (from.top + from.height / 2);
      const scale = to.height / from.height;
      const flight = bigValue.animate(
        [
          { transform: "translate(0px, 0px) scale(1)" },
          { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${scale.toFixed(3)})` },
        ],
        { duration: REVEAL_FLY_MS, easing: "cubic-bezier(0.55, 0.05, 0.25, 1)", fill: "forwards" }
      );
      flight.onfinish = () => {
        flight.cancel();
        if (run !== revealRun) return;
        big.classList.remove("is-visible", "is-bang");
        landCard(index);
        done();
      };
    };

    const slamTotal = () => {
      const timer = setTimeout(() => {
        if (run !== revealRun) return;
        sound.playBang("total", { isCurrent }).then(() => {
          if (run !== revealRun) return;
          if (total) {
            const value = total.querySelector(".sr-total-value");
            if (value) value.textContent = value.dataset.final;
            total.classList.add("is-revealed");
          }
          if (fx.glitter) fx.glitter.explodeGlitter(320);
          if (fx.confettiCanvas) fx.launchConfetti(fx.confettiCanvas, 4500, { ignoreReducedMotion: true });
          const applauseTimer = setTimeout(() => sound.playApplause({
            onStarted: () => { if (isCurrent()) music.resumeForApplause(); },
          }), 650);
          revealTimers.push(applauseTimer);
        });
      }, 140);
      revealTimers.push(timer);
    };

    const step = (index) => {
      if (run !== revealRun) return;
      if (index >= cards.length) return slamTotal();
      const land = () => {
        if (run !== revealRun) return;
        showBig(index);
        const holdTimer = setTimeout(() => flyToCard(index, () => step(index + 1)), REVEAL_HOLD_MS);
        revealTimers.push(holdTimer);
      };
      if (index === 0 && !firstImpactMissing) land();
      else sound.playBang("judge", { isCurrent }).then(land);
    };

    // Start the riser now; the first number appears at its measured 1.85 s impact.
    sound.playBang("start", { isCurrent }).then((missingImpact) => {
      if (run !== revealRun) return;
      firstImpactMissing = missingImpact;
      const startTimer = setTimeout(() => {
        if (!cards.length) return slamTotal();
        step(0);
      }, REVEAL_RISER_MS);
      revealTimers.push(startTimer);
    });
  }

  /* The ornamental rule under "Dance" follows the word's rendered width, so it stays
     centred and close for every theme name and projector scale. */
  function fitCinemaTitle() {
    const word = scene.querySelector(".cinema-title-word");
    const rule = scene.querySelector(".cinema-title-rule");
    const title = word && word.closest(".cinema-title");
    if (!word || !rule || !title) return;
    const wordWidth = word.offsetWidth;
    const hostWidth = title.offsetWidth;
    if (!wordWidth || !hostWidth) return;
    rule.style.setProperty("--cinema-rule-w", `${Math.min(wordWidth, hostWidth).toFixed(1)}px`);
  }

  /* Long team/college names make rows taller; shrink the whole page just enough
     that six places never collide with the page counter. */
  function fitLeaderboardPage(page) {
    if (!page) return;
    const rowsHost = page.querySelector(".lb-rows");
    const list = page.closest(".lb-list");
    if (!rowsHost || !list) return;
    const available = list.clientHeight;
    const natural = rowsHost.offsetHeight;
    if (!available || !natural) return;
    const fit = Math.min(1, available / natural);
    rowsHost.style.setProperty("--lb-fit", fit >= 0.999 ? "1" : fit.toFixed(3));
  }

  function updatePageNote(index, total) {
    const note = layers.querySelector(".lb-page-note");
    if (note) note.textContent = pageNoteText(index, total);
  }

  function startLeaderboardPaging(pages, total, firstRevealRows) {
    if (pages.length < 2) return;
    let index = 0;
    const advance = (delay) => {
      lbTimer = setTimeout(() => {
        index = (index + 1) % pages.length;
        pages.forEach((page, pageIndex) => {
          const current = pageIndex === index;
          page.classList.toggle("is-current", current);
          page.setAttribute("aria-hidden", current ? "false" : "true");
          if (current) {
            for (const row of page.querySelectorAll(".lb-row")) row.classList.add("is-in");
          }
        });
        updatePageNote(index, total);
        fitLeaderboardPage(pages[index]);
        advance(LEADERBOARD_PAGE_MS);
      }, delay);
    };
    // Give page one its full row-stagger reveal before the first turn.
    advance(firstRevealRows * LEADERBOARD_STEP_MS + LEADERBOARD_PAGE_MS);
  }

  function runLeaderboard() {
    const rows = [...layers.querySelectorAll(".lb-row")];
    if (!rows.length) return;
    if (lbTimer) {
      clearTimeout(lbTimer);
      lbTimer = null;
    }

    const key = (view.leaderboard || []).map((row) => `${row.entryId}:${row.total}`).join("|");
    const decision = shouldPlayLeaderboard({ key, storedKey: readGuard(LEADERBOARD_GUARD_KEY) });
    writeGuard(LEADERBOARD_GUARD_KEY, key);

    const pages = [...layers.querySelectorAll(".lb-page")];
    const firstRows = pages.length ? [...pages[0].querySelectorAll(".lb-row")] : rows;

    if (!decision) {
      for (const row of rows) row.classList.add("is-in");
      startLeaderboardPaging(pages, rows.length, 0);
      return;
    }

    // Each rank lands on its own hit; the leader's row gets the biggest one.
    firstRows.forEach((row, index) => {
      const timer = setTimeout(() => {
        row.classList.add("is-in");
        sound.playBang("judge", { gain: index === 0 ? 1.15 : index === 1 ? 0.95 : 0.8 });
      }, index * LEADERBOARD_STEP_MS);
      revealTimers.push(timer);
    });
    startLeaderboardPaging(pages, rows.length, firstRows.length);
  }

  function onPhaseEntered(phase, pack) {
    clearRevealTimers();
    sound.stopApplause(0.3);
    paintParticles(pack);
    applySceneMusic(phase, pack, { newReveal: phase === PHASE.SCORE_REVEAL });

    if (phase === PHASE.INTRO) {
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

    if (phase === PHASE.LEADERBOARD) {
      runLeaderboard();
    }

    // Moving from reveal to hold (or back) re-renders the cards, which start at 0.
    if (phase === PHASE.RESULT_HOLD) finishScoreReveal();
  }

  function render() {
    if (!view) return;

    const phase = view.showState.phase;
    const entry = activeEntry();
    const pack = packForActive();
    const eventType = entry ? view.eventTypes.find((t) => t.id === entry.eventTypeId) : null;
    layers.dataset.typography = view.config.stageTypography === "original" ? "original" : "cinematic";

    // Warm the upcoming film's blob while the entry approaches the countdown.
    if (entry && (phase === PHASE.INTRO || phase === PHASE.PERFORMANCE || phase === PHASE.JUDGING)) {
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
      layers.classList.toggle("is-paused", Boolean(view.showState.paused));
      if (countdown) countdown.setPaused(Boolean(view.showState.paused));
      if (film) film.setPaused(Boolean(view.showState.paused));
      return;
    }

    // Never restart the countdown video for a text edit; it runs on a fixed clock.
    if (!structural && phase === PHASE.SCORE_COUNTDOWN) {
      layers.classList.toggle("is-paused", Boolean(view.showState.paused));
      if (countdown) countdown.setPaused(Boolean(view.showState.paused));
      if (film) film.setPaused(Boolean(view.showState.paused));
      return;
    }

    if (film) {
      if (phase === PHASE.SCORE_REVEAL && lastRendered.phase === PHASE.SCORE_COUNTDOWN) {
        // Crossfade the picture into the reveal and let the film's sound tail finish.
        film.reveal();
      } else if (phase === PHASE.JUDGING) {
        // Abort fades out over 0.3 s before the judging screen shows.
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
    layers.classList.toggle("is-paused", Boolean(view.showState.paused));
    layers.dataset.phase = phase;
    layers.dataset.backdrop = backdropKind(pack);

    let html = "";
    switch (phase) {
      case PHASE.INTRO:
        html = entry ? renderIntro(entry, eventType, pack) : renderStandby();
        break;
      case PHASE.PERFORMANCE:
        html = entry ? renderPerformance(entry, eventType, pack) : renderStandby();
        break;
      case PHASE.JUDGING:
        html = entry ? renderJudging(entry, eventType, pack) : renderStandby();
        break;
      case PHASE.SCORE_COUNTDOWN:
        html = entry ? renderCountdown(entry, eventType, pack) : renderStandby();
        break;
      case PHASE.SCORE_REVEAL:
      case PHASE.RESULT_HOLD:
        html = entry ? renderReveal(entry, eventType, pack) : renderStandby();
        break;
      case PHASE.LEADERBOARD:
        html = renderLeaderboard();
        break;
      default:
        html = renderStandby();
    }

    const frameKey = backdropKind(pack);
    scene.innerHTML = html + overrideMarkup();
    fitCinemaTitle();
    if (phase === PHASE.LEADERBOARD) fitLeaderboardPage(scene.querySelector(".lb-page.is-current"));
    if (frameKey !== lastFrameKey) {
      frame.innerHTML = stageBorder(pack);
      lastFrameKey = frameKey;
    }
    lastRendered = { ...signature, content };

    if (structural) onPhaseEntered(phase, pack);
    else {
      applySceneMusic(phase, pack);
      if (phase === PHASE.SCORE_REVEAL || phase === PHASE.RESULT_HOLD) finishScoreReveal();
      if (phase === PHASE.LEADERBOARD) runLeaderboard();
    }
    bindOverride();
  }

  /* ------------------------------------------- last-resort local override */

  function overrideMarkup() {
    if (!overrideOpen) return "";
    const phases = [PHASE.STANDBY, PHASE.INTRO, PHASE.PERFORMANCE, PHASE.JUDGING, PHASE.SCORE_COUNTDOWN, PHASE.SCORE_REVEAL, PHASE.LEADERBOARD];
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
        view = { ...view, showState: { ...view.showState, phase: forced } };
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
      view = nextView;
      render();
    },
    retryMedia() {
      if (countdown) countdown.retryPlayback();
      if (film) film.retryPlayback();
      if (sound && sound.ctx && sound.ctx.state === "running") reportStage({ type: "audio", unlocked: true });
    },
    destroy() {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibility);
      clearRevealTimers();
      sound.stopApplause(0.2);
      if (countdown) countdown.destroy();
      if (film) film.destroy();
      stopCountdownPreview();
      if (offPreview) offPreview();
      music.dispose();
      layers.remove();
    },
  };
}
