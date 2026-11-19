/**
 * Operator music-library panel: theme folders, track selection, per-track
 * loudness trim and looping settings, theme display names, and preview
 * playback (optionally mirrored to the stage).
 */

import {
  LOOP_MODES,
  themeById,
  themeIdForEventType,
  displayThemeName,
  resolveActiveTrack,
  resolveTrackSettings,
  normalizeTrackSettings,
  trackGain,
} from "../show/musicLibrary.js";
import { escapeHtml } from "../util/html.js";

export function libraryMarkup() {
  return `
        <section class="library" aria-labelledby="library-title">
          <div class="library-head">
            <h2 class="col-title" id="library-title">Music library</h2>
            <div class="library-tools">
              <input class="library-search" type="search" placeholder="Search tracks…" aria-label="Search music library" />
              <button class="btn btn-tiny" type="button" data-lib="reload">Reload manifest</button>
              <label class="library-stage-toggle">
                <input type="checkbox" class="library-stage-preview" /> Also play preview on stage
              </label>
            </div>
          </div>
          <div class="library-now" role="status" aria-live="polite"></div>
          <p class="library-hint">
            Add audio to <code>themewise audio/&lt;theme&gt;/</code>, then run <code>npm run audio:scan</code>
            (<code>npm run dev</code> and <code>npm run build</code> do it automatically). The folder decides the theme.
          </p>
          <div class="library-warnings" hidden></div>
          <div class="library-themes"></div>
          <div class="library-preview" aria-label="Track preview">
            <span class="lp-title">No preview</span>
            <button class="btn btn-tiny" type="button" data-lib="pp" disabled>Play</button>
            <input class="lp-seek" type="range" min="0" max="1000" step="1" value="0" aria-label="Preview position" disabled />
            <span class="lp-time">0:00 / 0:00</span>
            <button class="btn btn-tiny" type="button" data-lib="pstop" disabled>Stop</button>
          </div>
          <audio class="library-audio" preload="none"></audio>
        </section>`;
}

export function createMusicLibraryPanel({
  root,
  backend,
  getView,
  getManifest,
  notify,
  pushAudioConfig,
  reloadManifest,
  onThemeNameSaved,
}) {
  const libraryHost = root.querySelector(".library-themes");
  const librarySearch = root.querySelector(".library-search");
  const libraryStage = root.querySelector(".library-stage-preview");
  const libraryWarnings = root.querySelector(".library-warnings");
  const libraryNow = root.querySelector(".library-now");
  const libraryAudio = root.querySelector(".library-audio");
  const previewUI = {
    title: root.querySelector(".lp-title"),
    play: root.querySelector('[data-lib="pp"]'),
    seek: root.querySelector(".lp-seek"),
    time: root.querySelector(".lp-time"),
    stop: root.querySelector('[data-lib="pstop"]'),
  };

  let librarySearchValue = "";
  let librarySignature = "";
  const preview = { themeId: null, trackId: null, playing: false };

  const formatTime = (seconds) => {
    const total = Number(seconds);
    if (!Number.isFinite(total) || total < 0) return "0:00";
    return `${Math.floor(total / 60)}:${String(Math.floor(total % 60)).padStart(2, "0")}`;
  };
  const formatDb = (value) => {
    const number = Number(value) || 0;
    return `${number > 0 ? "+" : ""}${number.toFixed(1)} dB`;
  };

  function previewDuration() {
    const manifest = getManifest();
    return libraryAudio.duration || (() => {
      const theme = themeById(manifest, preview.themeId);
      const track = theme && theme.tracks.find((item) => item.id === preview.trackId);
      return (track && track.durationSec) || 0;
    })();
  }

  function paintPreviewProgress() {
    const duration = previewDuration();
    const current = libraryAudio.currentTime || 0;
    if (document.activeElement !== previewUI.seek) {
      previewUI.seek.value = duration ? String(Math.round((current / duration) * 1000)) : "0";
    }
    previewUI.seek.disabled = !duration;
    previewUI.time.textContent = `${formatTime(current)} / ${formatTime(duration)}`;
  }

  function stageNowPlaying() {
    const view = getView();
    const manifest = getManifest();
    if (!view || !manifest) return "Stage: —";
    const phase = view.showState.phase;
    if (phase === "PERFORMANCE") return "Stage: silent (performance)";
    if (phase === "SCORE_REVEAL" || phase === "RESULT_HOLD") return "Stage: silent (score appearance)";
    if (phase === "SCORE_COUNTDOWN") {
      return view.config.countdownMode === "original"
        ? "Stage: theme track, ducked under the countdown"
        : "Stage: countdown audio only";
    }
    if (phase === "STANDBY" || phase === "LEADERBOARD") {
      const standby = (manifest.themes || []).find((theme) => theme.kind === "standby");
      const track = standby ? resolveActiveTrack(manifest, view.config, standby.id) : null;
      const name = standby && track ? resolveTrackSettings(view.config, standby.id, track).name : "global default";
      return `Stage: standby · ${name}`;
    }
    const entry = (view.entries || []).find((item) => item.id === view.showState.entryId);
    const themeId = entry ? themeIdForEventType(manifest, entry.eventTypeId) : null;
    const track = themeId ? resolveActiveTrack(manifest, view.config, themeId) : null;
    const themeName = themeId ? displayThemeName(manifest, view.config, themeId) : "no theme";
    const trackName = themeId && track ? resolveTrackSettings(view.config, themeId, track).name : "global default";
    return `Stage: ${themeName} · ${trackName}`;
  }

  function paintNowPlaying() {
    const view = getView();
    const manifest = getManifest();
    const parts = [stageNowPlaying()];
    if (view && view.config && view.config.musicMuted) parts[0] += " (muted)";
    if (preview.themeId && preview.trackId) {
      const theme = themeById(manifest, preview.themeId);
      const track = theme && theme.tracks.find((item) => item.id === preview.trackId);
      const name = track ? resolveTrackSettings(view && view.config, preview.themeId, track).name : preview.trackId;
      parts.push(`${preview.playing ? "Previewing" : "Preview paused"}: ${name}${libraryStage.checked ? " (stage too)" : " (this device)"}`);
    }
    libraryNow.textContent = parts.join("  ·  ");
  }

  function libraryWarningList() {
    const view = getView();
    const manifest = getManifest();
    const list = [];
    if (!manifest) list.push("No audio manifest found. Add files and run npm run audio:scan.");
    else {
      if (!manifest.tools || !manifest.tools.ffmpeg) {
        list.push("Loudness was not measured because ffmpeg is not available. Install ffmpeg, then run npm run audio:scan.");
      }
      for (const warning of manifest.warnings || []) {
        if (!manifest.tools || !manifest.tools.ffmpeg) {
          if (/ffmpeg/i.test(warning)) continue;
        }
        list.push(warning);
      }
      for (const theme of manifest.themes || []) {
        const stored = view && view.config && view.config.musicLibrary ? view.config.musicLibrary.themes[theme.id] : null;
        const wanted = stored && stored.activeTrackId;
        if (wanted && !theme.tracks.some((track) => track.id === wanted)) {
          list.push(`Theme "${theme.name}": the selected track "${wanted}" is missing. The theme default is used instead.`);
        }
        if (!theme.tracks.length) list.push(`Theme "${theme.name}" has no usable tracks. The global default is used instead.`);
      }
    }
    return [...new Set(list)];
  }

  function paintLibraryWarnings() {
    const list = libraryWarningList();
    libraryWarnings.hidden = !list.length;
    libraryWarnings.innerHTML = list.map((message) => `<p>${escapeHtml(message)}</p>`).join("");
  }

  function trackMatches(theme, track) {
    const view = getView();
    const manifest = getManifest();
    const query = librarySearchValue.trim().toLowerCase();
    if (!query) return true;
    const settings = resolveTrackSettings(view && view.config, theme.id, track);
    return [theme.name, displayThemeName(manifest, view && view.config, theme.id), track.fileName, track.id, settings.name]
      .some((value) => String(value || "").toLowerCase().includes(query));
  }

  function trackMarkup(theme, track, isActive) {
    const view = getView();
    const manifest = getManifest();
    const settings = resolveTrackSettings(view && view.config, theme.id, track);
    const gain = trackGain(manifest, track, settings);
    const hasLoudness = track.loudnessLufs !== null && track.loudnessLufs !== undefined && Number.isFinite(Number(track.loudnessLufs));
    const loudness = hasLoudness ? `${Number(track.loudnessLufs).toFixed(1)} LUFS` : "loudness not measured";
    return `
      <div class="lib-track ${isActive ? "is-active" : ""}" data-theme="${theme.id}" data-track="${track.id}">
        <label class="lib-track-pick">
          <input type="radio" name="lib-theme-${theme.id}" value="${track.id}" ${isActive ? "checked" : ""} aria-label="Make ${escapeHtml(settings.name)} the active track" />
          <span class="lib-active-badge">${isActive ? "Active" : "Set active"}</span>
        </label>
        <div class="lib-track-main">
          <div class="lib-track-title">${escapeHtml(settings.name)} <span class="lib-track-file">${escapeHtml(track.fileName)}</span></div>
          <div class="lib-track-meta">Track ${track.trackNo} · ${escapeHtml(track.format)} · ${track.durationSec ? formatTime(track.durationSec) : "duration ?"} · ${escapeHtml(loudness)} · gain ${gain.toFixed(2)}×</div>
        </div>
        <div class="lib-track-actions">
          <button class="btn btn-tiny" type="button" data-lib="preview" data-theme="${theme.id}" data-track="${track.id}">Preview</button>
        </div>
        <div class="lib-track-fields">
          <label class="lib-field">Display name
            <input data-lib-field="name" value="${escapeHtml(settings.name)}" maxlength="80" />
          </label>
          <label class="lib-field lib-field-trim">Trim
            <input type="range" min="-24" max="12" step="0.5" data-lib-field="trimDb" value="${settings.trimDb}" aria-label="Volume trim for ${escapeHtml(settings.name)}" />
            <span class="lib-trim-value">${formatDb(settings.trimDb)}</span>
          </label>
          <details class="lib-advanced">
            <summary>Loop &amp; crossfade</summary>
            <div class="lib-advanced-grid">
              <label class="lib-field">Loop mode
                <select data-lib-field="loopMode">
                  ${LOOP_MODES.map((mode) => `<option value="${mode}" ${settings.loopMode === mode ? "selected" : ""}>${mode === "seamless" ? "Seamless (direct loop)" : "Crossfade loop"}</option>`).join("")}
                </select>
              </label>
              <label class="lib-field">Overlap (s)
                <input type="number" min="0.3" max="10" step="0.1" data-lib-field="crossfadeSec" value="${settings.crossfadeSec}" />
              </label>
              <label class="lib-field">Loop start (s)
                <input type="number" min="0" max="7200" step="0.1" data-lib-field="loopStartSec" value="${settings.loopStartSec}" />
              </label>
              <label class="lib-field">Loop end (s)
                <input type="number" min="0" max="7200" step="0.1" data-lib-field="loopEndSec" value="${settings.loopEndSec === null ? "" : settings.loopEndSec}" placeholder="auto" />
              </label>
            </div>
          </details>
        </div>
      </div>`;
  }

  function buildLibrary() {
    const view = getView();
    const manifest = getManifest();
    if (!manifest) {
      libraryHost.innerHTML = `<p class="library-empty">Loading the audio manifest… If this stays empty, run <code>npm run audio:scan</code>.</p>`;
      return;
    }
    const themes = [...(manifest.themes || [])].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    libraryHost.innerHTML = themes
      .map((theme) => {
        const tracks = theme.tracks.filter((track) => trackMatches(theme, track));
        if (!tracks.length && librarySearchValue.trim()) return "";
        const active = resolveActiveTrack(manifest, view && view.config, theme.id);
        return `
          <section class="lib-theme" data-theme="${theme.id}">
            <header class="lib-theme-head">
              <span class="lib-kind">${theme.kind === "standby" ? "Standby" : "Theme"}</span>
              <input class="lib-theme-name" data-lib-theme-name="${theme.id}" value="${escapeHtml(displayThemeName(manifest, view && view.config, theme.id))}" aria-label="Display name for ${escapeHtml(theme.name)}" maxlength="80" />
              <span class="lib-theme-meta">${theme.tracks.length} track${theme.tracks.length === 1 ? "" : "s"}${active ? ` · active: ${escapeHtml(active.fileName)}` : ""}</span>
            </header>
            <div class="lib-track-list">
              ${tracks.map((track) => trackMarkup(theme, track, Boolean(active && active.id === track.id))).join("") || `<p class="library-empty">No tracks match this search.</p>`}
            </div>
          </section>`;
      })
      .join("") || `<p class="library-empty">No themes are configured. Add an entry to audio-themes.json and rescan.</p>`;
  }

  function syncLibrary() {
    const view = getView();
    const manifest = getManifest();
    if (!manifest) return;
    for (const section of libraryHost.querySelectorAll(".lib-theme")) {
      const theme = themeById(manifest, section.dataset.theme);
      if (!theme) continue;
      const nameInput = section.querySelector(".lib-theme-name");
      if (nameInput && document.activeElement !== nameInput) {
        nameInput.value = displayThemeName(manifest, view && view.config, theme.id);
      }
      const active = resolveActiveTrack(manifest, view && view.config, theme.id);
      const meta = section.querySelector(".lib-theme-meta");
      if (meta) {
        meta.textContent = `${theme.tracks.length} track${theme.tracks.length === 1 ? "" : "s"}${active ? ` · active: ${active.fileName}` : ""}`;
      }
    }
    for (const row of libraryHost.querySelectorAll(".lib-track")) {
      const theme = themeById(manifest, row.dataset.theme);
      const track = theme && theme.tracks.find((item) => item.id === row.dataset.track);
      if (!track) continue;
      const active = resolveActiveTrack(manifest, view && view.config, theme.id);
      const isActive = Boolean(active && active.id === track.id);
      row.classList.toggle("is-active", isActive);
      const radio = row.querySelector('input[type="radio"]');
      if (radio && document.activeElement !== radio) radio.checked = isActive;
      const badge = row.querySelector(".lib-active-badge");
      if (badge) badge.textContent = isActive ? "Active" : "Set active";
      const settings = resolveTrackSettings(view && view.config, theme.id, track);
      const meta = row.querySelector(".lib-track-meta");
      if (meta) {
        const hasLoudness = track.loudnessLufs !== null && track.loudnessLufs !== undefined && Number.isFinite(Number(track.loudnessLufs));
        const loudness = hasLoudness ? `${Number(track.loudnessLufs).toFixed(1)} LUFS` : "loudness not measured";
        meta.textContent = `Track ${track.trackNo} · ${track.format} · ${track.durationSec ? formatTime(track.durationSec) : "duration ?"} · ${loudness} · gain ${trackGain(manifest, track, settings).toFixed(2)}×`;
      }
      for (const [field, value] of [
        ["name", settings.name],
        ["trimDb", settings.trimDb],
        ["loopMode", settings.loopMode],
        ["crossfadeSec", settings.crossfadeSec],
        ["loopStartSec", settings.loopStartSec],
        ["loopEndSec", settings.loopEndSec === null ? "" : settings.loopEndSec],
      ]) {
        const input = row.querySelector(`[data-lib-field="${field}"]`);
        if (input && document.activeElement !== input) input.value = value;
      }
      const trimLabel = row.querySelector(".lib-trim-value");
      if (trimLabel) trimLabel.textContent = formatDb(settings.trimDb);
    }
  }

  function paint() {
    const manifest = getManifest();
    paintLibraryWarnings();
    const signature = JSON.stringify([
      manifest ? manifest.generatedAt : "none",
      (manifest ? manifest.themes : []).map((theme) => [theme.id, theme.tracks.map((track) => `${track.id}:${track.fileName}`)]),
      librarySearchValue,
    ]);
    if (signature !== librarySignature) {
      librarySignature = signature;
      buildLibrary();
    }
    syncLibrary();
    paintNowPlaying();
    paintPreviewProgress();
  }

  function rememberLibrary(themeId, { activeTrackId = null, trackId = null, settings = null, themeName = null } = {}) {
    const view = getView();
    if (!view || !view.config) return;
    if (!view.config.musicLibrary) view.config.musicLibrary = { themes: {} };
    if (!view.config.musicLibrary.themes[themeId]) view.config.musicLibrary.themes[themeId] = { activeTrackId: null, tracks: {} };
    const theme = view.config.musicLibrary.themes[themeId];
    if (activeTrackId) theme.activeTrackId = activeTrackId;
    if (trackId && settings) theme.tracks[trackId] = settings;
    if (themeName !== null) {
      view.config.themeNames = { ...(view.config.themeNames || {}), [themeId]: themeName };
    }
  }

  function selectActiveTrack(themeId, trackId) {
    rememberLibrary(themeId, { activeTrackId: trackId });
    pushAudioConfig({ musicLibrary: { themes: { [themeId]: { activeTrackId: trackId, tracks: {} } } } });
    syncLibrary();
    paintNowPlaying();
  }

  function saveTrackField(row, field, input) {
    const view = getView();
    const manifest = getManifest();
    const theme = themeById(manifest, row.dataset.theme);
    const track = theme && theme.tracks.find((item) => item.id === row.dataset.track);
    if (!theme || !track) return;
    const current = resolveTrackSettings(view && view.config, theme.id, track);
    let value;
    if (field === "name" || field === "loopMode") value = input.value;
    else if (field === "loopEndSec") value = input.value === "" ? null : Number(input.value);
    else value = Number(input.value);
    const next = normalizeTrackSettings({ ...current, [field]: value });
    rememberLibrary(theme.id, { trackId: track.id, settings: next });
    pushAudioConfig({ musicLibrary: { themes: { [theme.id]: { tracks: { [track.id]: next } } } } });
    if (field === "trimDb") {
      const label = row.querySelector(".lib-trim-value");
      if (label) label.textContent = formatDb(next.trimDb);
      paintNowPlaying();
    }
  }

  async function sendStagePreview(action, themeId = preview.themeId, trackId = preview.trackId) {
    if (!themeId || !trackId) return;
    try {
      const result = await backend.preview({ action, themeId, trackId });
      if (action === "start") {
        const view = getView();
        if (!result || !result.stageClients) notify("No stage screen is connected for stage preview.");
        else if (view && view.config && view.config.musicMuted) notify("Preview sent to stage, but the stage master is muted.");
      }
    } catch (err) {
      notify(err.message);
    }
  }

  async function startPreview(themeId, trackId) {
    const view = getView();
    const manifest = getManifest();
    const theme = themeById(manifest, themeId);
    const track = theme && theme.tracks.find((item) => item.id === trackId);
    if (!track) return notify("That track is no longer in the manifest. Rescan the library.");
    const stageWasOn = Boolean(preview.themeId) && libraryStage.checked;
    if (stageWasOn) sendStagePreview("stop");
    const settings = resolveTrackSettings(view && view.config, themeId, track);
    preview.themeId = themeId;
    preview.trackId = trackId;
    libraryAudio.src = track.path;
    libraryAudio.volume = Math.min(1, trackGain(manifest, track, settings));
    previewUI.title.textContent = `${displayThemeName(manifest, view && view.config, themeId)} · ${settings.name}`;
    previewUI.play.disabled = false;
    previewUI.stop.disabled = false;
    try {
      await libraryAudio.play();
    } catch {
      notify("Preview could not start. Click Preview again to allow audio.");
    }
    if (libraryStage.checked) sendStagePreview("start");
    paintPreviewProgress();
    paintNowPlaying();
  }

  function stopPreview({ leaveStage = false } = {}) {
    const stageIds = libraryStage.checked && preview.themeId && preview.trackId
      ? { themeId: preview.themeId, trackId: preview.trackId }
      : null;
    libraryAudio.pause();
    libraryAudio.removeAttribute("src");
    libraryAudio.load();
    preview.playing = false;
    preview.themeId = null;
    preview.trackId = null;
    previewUI.title.textContent = "No preview";
    previewUI.play.textContent = "Play";
    previewUI.play.disabled = true;
    previewUI.seek.disabled = true;
    previewUI.seek.value = "0";
    previewUI.stop.disabled = true;
    previewUI.time.textContent = "0:00 / 0:00";
    if (stageIds && !leaveStage) sendStagePreview("stop", stageIds.themeId, stageIds.trackId);
    paintNowPlaying();
  }

  libraryAudio.addEventListener("play", () => {
    preview.playing = true;
    previewUI.play.textContent = "Pause";
    paintNowPlaying();
  });
  libraryAudio.addEventListener("pause", () => {
    preview.playing = false;
    previewUI.play.textContent = "Play";
    paintNowPlaying();
  });
  libraryAudio.addEventListener("timeupdate", paintPreviewProgress);
  libraryAudio.addEventListener("loadedmetadata", paintPreviewProgress);
  libraryAudio.addEventListener("ended", () => stopPreview());

  previewUI.play.addEventListener("click", () => {
    if (!preview.themeId) return;
    if (libraryAudio.paused) libraryAudio.play().catch(() => notify("Preview could not start. Click Play again to allow audio."));
    else libraryAudio.pause();
  });
  previewUI.stop.addEventListener("click", () => stopPreview());
  previewUI.seek.addEventListener("input", () => {
    const duration = previewDuration();
    if (!duration) return;
    libraryAudio.currentTime = (Number(previewUI.seek.value) / 1000) * duration;
    paintPreviewProgress();
  });

  librarySearch.addEventListener("input", () => {
    librarySearchValue = librarySearch.value;
    paint();
  });

  root.querySelector('[data-lib="reload"]').addEventListener("click", async () => {
    const loaded = await reloadManifest();
    paint();
    notify(loaded ? "Audio manifest reloaded." : "No manifest found. Run npm run audio:scan.", loaded ? "ok" : "error");
  });

  libraryStage.addEventListener("change", () => {
    if (!preview.themeId) return paintNowPlaying();
    if (libraryStage.checked && preview.playing) sendStagePreview("start");
    else if (!libraryStage.checked) sendStagePreview("stop");
    paintNowPlaying();
  });

  libraryHost.addEventListener("click", (event) => {
    const button = event.target.closest('[data-lib="preview"]');
    if (!button) return;
    startPreview(button.dataset.theme, button.dataset.track);
  });

  libraryHost.addEventListener("change", (event) => {
    const nameInput = event.target.closest("[data-lib-theme-name]");
    if (nameInput) {
      const themeId = nameInput.dataset.libThemeName;
      const value = nameInput.value.trim().slice(0, 80);
      rememberLibrary(themeId, { themeName: value });
      pushAudioConfig({ themeNames: { [themeId]: value } });
      if (onThemeNameSaved) onThemeNameSaved();
      notify("Theme name saved.", "ok");
      return;
    }
    const row = event.target.closest(".lib-track");
    if (!row) return;
    if (event.target.type === "radio") {
      selectActiveTrack(row.dataset.theme, row.dataset.track);
      return;
    }
    const field = event.target.dataset.libField;
    if (field) saveTrackField(row, field, event.target);
  });

  libraryHost.addEventListener("input", (event) => {
    const row = event.target.closest(".lib-track");
    if (!row || event.target.dataset.libField !== "trimDb") return;
    const label = row.querySelector(".lib-trim-value");
    if (label) label.textContent = formatDb(event.target.value);
    saveTrackField(row, "trimDb", event.target);
  });

  return {
    paint,
    destroy: () => stopPreview(),
  };
}
