/**
 * Operator countdown-video panel: one card per category (event type). The film
 * dropdown is auto-discovered from public/video/countdown/<category>/ via the
 * video manifest; start offset, reveal cue and volume persist in config.countdownVideos
 * and sync to every surface. Preview plays on the operator's device, and optionally
 * on the stage screen via the shared preview channel.
 */

import {
  VIDEO_CUE_DEFAULTS,
  loadVideoManifest,
  videosForCategory,
  resolveCountdownVideo,
} from "../show/countdownVideoConfig.js";
import { eventTypeDisplayName } from "../show/musicLibrary.js";
import { escapeHtml } from "../util/html.js";

export function countdownVideoMarkup() {
  return `
            <div class="countdown-videos">
              <div class="cv-head">
                <h3 class="col-title">Countdown videos by category</h3>
                <button class="btn btn-tiny" type="button" data-cv="reload">Reload manifest</button>
              </div>
              <p class="sound-check-hint">
                Add a film to <code>public/video/countdown/&lt;category&gt;/</code>, then run <code>npm run video:scan</code>
                (<code>npm run dev</code> / <code>npm run build</code> do it automatically). The folder decides the category.
                A category with no film keeps the standard 7-second countdown.
              </p>
              <div class="cv-warnings" hidden></div>
              <div class="cv-categories"></div>
              <div class="cv-preview" hidden>
                <video class="cv-preview-video" playsinline preload="auto"></video>
                <div class="cv-preview-bar">
                  <span class="cv-preview-title"></span>
                  <label class="cv-stage-toggle"><input type="checkbox" class="cv-stage" /> Play on stage</label>
                  <button class="btn btn-tiny" type="button" data-cv="pstop">Stop preview</button>
                </div>
              </div>
            </div>`;
}

export function createCountdownVideoPanel({ root, backend, getView, getAudioManifest, pushAudioConfig, notify }) {
  const host = root.querySelector(".cv-categories");
  const warningsBox = root.querySelector(".cv-warnings");
  const previewBox = root.querySelector(".cv-preview");
  const previewVideo = root.querySelector(".cv-preview-video");
  const previewTitle = root.querySelector(".cv-preview-title");
  const stageToggle = root.querySelector(".cv-stage");
  const stopButton = root.querySelector('[data-cv="pstop"]');
  const reloadButton = root.querySelector('[data-cv="reload"]');

  let videoManifest = null;
  let signature = "";
  let previewCategory = null;
  let stagePreview = null;

  const formatTime = (seconds) => {
    const value = Number(seconds);
    if (!Number.isFinite(value) || value < 0) return "0:00";
    return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
  };

  function categories() {
    const view = getView();
    return (view && view.eventTypes) || [];
  }

  function settingFor(categoryId) {
    const view = getView();
    return (view && view.config && view.config.countdownVideos && view.config.countdownVideos[categoryId]) || {};
  }

  function rebuild() {
    const view = getView();
    const types = categories();
    const nextSignature = JSON.stringify([
      types.map((type) => type.id),
      videoManifest && videoManifest.generatedAt,
      ((videoManifest && videoManifest.videos) || []).map((video) => `${video.theme}/${video.id}/${video.mtimeMs}`),
    ]);
    if (nextSignature === signature) return;
    signature = nextSignature;

    host.innerHTML = types
      .map((type) => {
        const videos = videosForCategory(videoManifest, type.id);
        const name = eventTypeDisplayName(getAudioManifest(), view ? view.config : null, type) || type.label || type.id;
        const options = [`<option value="">Standard countdown (no film)</option>`]
          .concat(
            videos.map(
              (video) =>
                `<option value="${escapeHtml(video.id)}">${escapeHtml(video.name)}${video.durationSec ? ` · ${formatTime(video.durationSec)}` : ""}</option>`
            )
          )
          .join("");
        return `
          <div class="cv-card" data-category="${escapeHtml(type.id)}">
            <div class="cv-name">${escapeHtml(name)}</div>
            <label class="cv-row"><span>Film</span>
              <select class="cv-select" data-cv="video" aria-label="Countdown film for ${escapeHtml(name)}">${options}</select>
            </label>
            <div class="cv-fields">
              <label>Start (s)<input class="cv-start" data-cv="startOffset" type="number" min="0" step="0.1" aria-label="Start offset seconds" /></label>
              <label>Reveal (s)<input class="cv-reveal" data-cv="revealCue" type="number" min="0" step="0.1" aria-label="Reveal cue seconds" /></label>
              <label class="cv-volume-row">Volume<input class="cv-volume" data-cv="volume" type="range" min="0" max="1" step="0.05" aria-label="Film volume" /></label>
            </div>
            <div class="cv-actions">
              <button class="btn btn-tiny" type="button" data-cv="preview">Preview</button>
              <span class="cv-meta"></span>
            </div>
          </div>`;
      })
      .join("");

    const warnings = (videoManifest && videoManifest.warnings) || [];
    warningsBox.hidden = !warnings.length;
    warningsBox.innerHTML = warnings.map((warning) => `<div class="cv-warning">${escapeHtml(warning)}</div>`).join("");
  }

  function paint() {
    rebuild();
    for (const card of host.querySelectorAll(".cv-card")) {
      const categoryId = card.dataset.category;
      const setting = settingFor(categoryId);
      const resolved = resolveCountdownVideo(videoManifest, getView() && getView().config, categoryId);
      const select = card.querySelector(".cv-select");
      if (document.activeElement !== select) select.value = setting.video || "";
      const hasFilm = Boolean(resolved);
      const start = card.querySelector(".cv-start");
      const reveal = card.querySelector(".cv-reveal");
      const volume = card.querySelector(".cv-volume");
      const cues = resolved
        ? { startOffset: resolved.startOffset, revealCue: resolved.revealCue, volume: resolved.volume }
        : { startOffset: VIDEO_CUE_DEFAULTS.startOffset, revealCue: VIDEO_CUE_DEFAULTS.burstTime, volume: 1 };
      if (document.activeElement !== start) start.value = String(cues.startOffset);
      if (document.activeElement !== reveal) reveal.value = String(cues.revealCue);
      if (document.activeElement !== volume) volume.value = String(cues.volume);
      for (const input of [start, reveal, volume]) input.disabled = !hasFilm;
      card.querySelector('[data-cv="preview"]').disabled = !hasFilm;
      const meta = card.querySelector(".cv-meta");
      meta.textContent = resolved
        ? `${resolved.video.width || "?"}×${resolved.video.height || "?"} · ${formatTime(resolved.video.durationSec)} · reveals ${resolved.durationMs / 1000}s after start`
        : videosForCategory(videoManifest, categoryId).length
          ? "Pick a film to use it for this category."
          : "No film scanned for this category yet.";
    }
  }

  function stopStagePreview() {
    if (!stagePreview || !backend) return;
    const { categoryId, videoId } = stagePreview;
    stagePreview = null;
    backend.preview({ kind: "countdown", action: "stop", categoryId, videoId }).catch(() => {});
  }

  function stopPreview() {
    previewVideo.pause();
    previewBox.hidden = true;
    previewCategory = null;
    stopStagePreview();
  }

  function playPreview(categoryId) {
    const resolved = resolveCountdownVideo(videoManifest, getView() && getView().config, categoryId);
    if (!resolved) {
      notify("Pick a film for this category first.");
      return;
    }
    stopPreview();
    previewCategory = categoryId;
    previewBox.hidden = false;
    previewTitle.textContent = `${resolved.video.name} · from ${resolved.startOffset}s`;
    previewVideo.src = `${resolved.video.path}?v=${resolved.video.mtimeMs}`;
    previewVideo.volume = resolved.volume;
    previewVideo.muted = false;
    const seek = () => {
      try { previewVideo.currentTime = resolved.startOffset; } catch {}
    };
    if (previewVideo.readyState >= 1) seek();
    else previewVideo.addEventListener("loadedmetadata", seek, { once: true });
    previewVideo.play().catch(() => notify("Preview blocked — click the panel once, then try again."));

    if (stageToggle && stageToggle.checked && backend) {
      const request = { kind: "countdown", action: "start", categoryId, videoId: resolved.video.id, startOffset: resolved.startOffset };
      backend.preview(request)
        .then((result) => {
          if (!result || !result.stageClients) {
            notify("No stage screen is connected for the stage preview.");
            return;
          }
          stagePreview = { categoryId, videoId: resolved.video.id };
        })
        .catch((err) => notify(err.message));
    }
  }

  function onField(event) {
    const card = event.target.closest(".cv-card");
    if (!card) return;
    const categoryId = card.dataset.category;
    const field = event.target.dataset.cv;
    if (field === "video") {
      pushAudioConfig({ countdownVideos: { [categoryId]: { video: event.target.value || null } } });
    } else if (field === "startOffset" || field === "revealCue") {
      const value = Number(event.target.value);
      if (Number.isFinite(value)) pushAudioConfig({ countdownVideos: { [categoryId]: { [field]: value } } });
    } else if (field === "volume") {
      pushAudioConfig({ countdownVideos: { [categoryId]: { volume: Number(event.target.value) } } });
    }
  }

  function onClick(event) {
    const button = event.target.closest("[data-cv]");
    if (!button) return;
    if (button.dataset.cv === "preview") {
      const card = button.closest(".cv-card");
      if (card) playPreview(card.dataset.category);
    } else if (button.dataset.cv === "pstop") {
      stopPreview();
    } else if (button.dataset.cv === "reload") {
      reload();
    }
  }

  function reload() {
    return loadVideoManifest({ force: true })
      .then((manifest) => {
        videoManifest = manifest;
        signature = "";
        paint();
        if (!manifest) notify("Video manifest unavailable — run npm run video:scan.");
      })
      .catch(() => notify("Could not reload the video manifest."));
  }

  host.addEventListener("change", onField);
  host.addEventListener("input", (event) => {
    if (event.target.dataset.cv === "volume") onField(event);
  });
  host.addEventListener("click", onClick);
  stopButton.addEventListener("click", stopPreview);
  reloadButton.addEventListener("click", reload);
  previewVideo.addEventListener("ended", stopPreview);

  loadVideoManifest().then((manifest) => {
    videoManifest = manifest;
    paint();
  });

  return {
    paint,
    reload,
    destroy() {
      stopPreview();
      previewVideo.removeAttribute("src");
      host.innerHTML = "";
    },
  };
}