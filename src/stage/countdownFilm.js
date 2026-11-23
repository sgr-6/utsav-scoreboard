/**
 * Theme countdown film for /stage.
 *
 * Plays the selected category film fullscreen and letterboxed above the backdrop,
 * synced to the server's shared countdown clock. The server is the reveal authority;
 * this player only keeps picture and audio aligned, then crossfades into the reveal
 * when the phase flips and lets the film's own burst/sound tail finish.
 *
 * Falls back cleanly: if the blob cannot be fetched, decoded, or made ready in time,
 * the caller drops to the existing countdown.
 */

import { sound } from "../fx/audio.js";

const SYNC_SKEW_SEC = 0.25;
const READY_TIMEOUT_MS = 2500;
const ABORT_FADE_MS = 300;
const TAIL_MARGIN_MS = 1500;

// One blob per film per session. The films are large (~20 MB); the show laptop has
// room for both categories and this avoids re-fetching between entries.
const blobCache = new Map();

export function filmCacheKey(film) {
  return film && film.video ? `${film.video.path}?v=${film.video.mtimeMs}` : "";
}

export function preloadFilm(film) {
  const key = filmCacheKey(film);
  if (!key) return Promise.reject(new Error("No countdown film selected."));
  if (!blobCache.has(key)) {
    const promise = fetch(key, { cache: "force-cache" })
      .then((response) => {
        if (!response.ok) throw new Error(`Film not found (HTTP ${response.status}).`);
        return response.blob();
      })
      .then((blob) => URL.createObjectURL(blob))
      .catch((error) => {
        blobCache.delete(key);
        throw error;
      });
    blobCache.set(key, promise);
  }
  return blobCache.get(key);
}

function waitForFrame(video, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 2) return resolve();
    let settled = false;
    const cleanup = () => {
      video.removeEventListener("loadeddata", done);
      video.removeEventListener("canplay", done);
      video.removeEventListener("error", fail);
      clearTimeout(timer);
    };
    const done = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const fail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Film could not be decoded."));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Film did not become ready in time."));
    }, timeoutMs);
    video.addEventListener("loadeddata", done);
    video.addEventListener("canplay", done);
    video.addEventListener("error", fail);
  });
}

export function createCountdownFilm(container, { onFailure = () => {}, onAutoplayBlocked = () => {}, onAudioReady = () => {} } = {}) {
  const layer = document.createElement("div");
  layer.className = "stage-film";
  layer.hidden = true;
  const video = document.createElement("video");
  video.className = "stage-film-video";
  video.setAttribute("playsinline", "");
  video.preload = "auto";
  layer.appendChild(video);
  container.appendChild(layer);

  let film = null;
  let startedAt = 0;
  let pausedAt = null;
  let paused = false;
  let finished = false;
  let revealed = false;
  let ready = false;
  let mutedByPolicy = false;
  let syncHandle = null;
  let usingRVFC = false;
  let revealTimer = null;
  let lastVolume = -1;
  let lastMuted = null;

  const elapsedSec = () => {
    if (!film) return 0;
    const at = paused && pausedAt ? pausedAt : Date.now();
    return Math.max(0, (at - startedAt) / 1000);
  };

  const targetTime = () => {
    if (!film) return 0;
    const duration = Number(video.duration) > 0 ? video.duration : film.startOffset + film.durationMs / 1000;
    return Math.min(film.startOffset + elapsedSec(), Math.max(0, duration - 0.05));
  };

  function applyVolume() {
    const trim = film ? film.volume : 1;
    const master = Number.isFinite(Number(sound.countdownVideoVolume)) ? Number(sound.countdownVideoVolume) : 1;
    const level = Math.min(1, Math.max(0, trim * master));
    const muted = Boolean(sound.muted) || level <= 0 || mutedByPolicy;
    const value = muted ? 0 : level;
    if (value === lastVolume && muted === lastMuted) return;
    lastVolume = value;
    lastMuted = muted;
    try {
      video.muted = muted;
      video.volume = value;
    } catch {
      /* property unsupported */
    }
  }

  function seekToTarget(force = false) {
    if (!ready) return;
    try {
      const target = targetTime();
      if (force || Math.abs(video.currentTime - target) > SYNC_SKEW_SEC) video.currentTime = target;
    } catch {
      /* not seekable yet */
    }
  }

  function scheduleSync() {
    syncHandle = null;
    if (finished || !film || !ready) return;
    if (typeof video.requestVideoFrameCallback === "function") {
      usingRVFC = true;
      syncHandle = video.requestVideoFrameCallback(onFrame);
    } else {
      usingRVFC = false;
      syncHandle = setTimeout(onFrame, 250);
    }
  }

  function onFrame() {
    if (finished || !film || !ready) return;
    applyVolume();
    if (!paused && !revealed) seekToTarget();
    scheduleSync();
  }

  function stopSync() {
    if (syncHandle == null) return;
    if (usingRVFC && typeof video.cancelVideoFrameCallback === "function") {
      try { video.cancelVideoFrameCallback(syncHandle); } catch { /* ignore */ }
    } else {
      clearTimeout(syncHandle);
    }
    syncHandle = null;
  }

  async function playAudible() {
    video.muted = false;
    lastMuted = null;
    applyVolume();
    try {
      await video.play();
      onAudioReady();
      return { ok: true, audible: !video.muted };
    } catch {
      // Audible autoplay was blocked. Keep the picture running but muted, and make the
      // block explicit to the operator instead of starting silently by accident.
      mutedByPolicy = true;
      lastMuted = null;
      applyVolume();
      onAutoplayBlocked();
      try {
        await video.play();
        return { ok: true, audible: false };
      } catch {
        return { ok: false, audible: false };
      }
    }
  }

  function teardown() {
    finished = true;
    stopSync();
    if (revealTimer) {
      clearTimeout(revealTimer);
      revealTimer = null;
    }
    try { video.pause(); } catch { /* ignore */ }
    try {
      video.removeAttribute("src");
      video.load();
    } catch { /* ignore */ }
    layer.hidden = true;
    layer.remove();
  }

  return {
    async start({ film: nextFilm, startedAt: start, paused: startPaused = false, pausedAt: startPausedAt = null } = {}) {
      film = nextFilm;
      startedAt = Number(start) || Date.now();
      paused = Boolean(startPaused);
      pausedAt = paused ? Number(startPausedAt) || Date.now() : null;
      finished = false;
      revealed = false;
      ready = false;
      mutedByPolicy = false;
      lastVolume = -1;
      lastMuted = null;
      layer.style.transition = "none";
      layer.style.opacity = "0";
      layer.hidden = false;

      let url;
      try {
        url = await preloadFilm(film);
      } catch (error) {
        onFailure("missing", error);
        layer.hidden = true;
        return false;
      }
      if (finished) return false;

      video.src = url;
      try {
        await waitForFrame(video, READY_TIMEOUT_MS);
      } catch (error) {
        if (finished) return false;
        onFailure("decode", error);
        layer.hidden = true;
        return false;
      }
      if (finished) return false;

      ready = true;
      seekToTarget(true);
      // Reveal the layer only once a frame is decoded, so there is no black flash.
      layer.style.transition = "opacity 200ms ease";
      layer.style.opacity = "1";

      if (!paused) {
        const result = await playAudible();
        if (finished) return false;
        if (!result.ok) {
          onFailure("playback", new Error("Film playback failed."));
          layer.hidden = true;
          return false;
        }
      } else {
        applyVolume();
      }
      scheduleSync();
      return true;
    },

    reveal() {
      if (finished || revealed) return;
      revealed = true;
      stopSync();
      // The reveal owns the screen from this frame. Cut the film picture instantly: its
      // dark, vignetted 16:9 edges otherwise read as a black rectangle over the scores
      // while fading. The film's own burst and sound tail keep playing to their end.
      layer.style.background = "transparent";
      video.style.visibility = "hidden";
      layer.style.transition = "none";
      layer.style.opacity = "0";
      setTimeout(() => {
        if (!finished) layer.style.visibility = "hidden";
      }, 80);
      const finish = () => {
        if (finished) return;
        teardown();
      };
      if (video.ended) {
        finish();
        return;
      }
      video.addEventListener("ended", finish, { once: true });
      const duration = Number(video.duration) > 0 ? video.duration : 0;
      const remainingMs = duration ? Math.max(0, (duration - video.currentTime) * 1000) : 0;
      revealTimer = setTimeout(finish, remainingMs + TAIL_MARGIN_MS);
    },

    abort() {
      if (finished) return;
      stopSync();
      layer.style.transition = `opacity ${ABORT_FADE_MS}ms ease`;
      layer.style.opacity = "0";
      setTimeout(() => {
        if (!finished) teardown();
      }, ABORT_FADE_MS + 30);
    },

    setPaused(next) {
      if (finished || revealed) return;
      const value = Boolean(next);
      if (value === paused) return;
      if (value) {
        pausedAt = Date.now();
        paused = true;
        stopSync();
        try { video.pause(); } catch { /* ignore */ }
      } else {
        if (pausedAt) startedAt += Date.now() - pausedAt;
        pausedAt = null;
        paused = false;
        seekToTarget(true);
        video.play().catch(() => {});
        scheduleSync();
      }
    },

    retryPlayback() {
      if (finished) return;
      if (mutedByPolicy) {
        mutedByPolicy = false;
        lastMuted = null;
        applyVolume();
        if (!video.muted) {
          video.play().then(() => onAudioReady()).catch(() => {});
        }
        return;
      }
      if (video.paused && !paused && !revealed) {
        video.play().catch(() => {});
        scheduleSync();
      }
    },

    isActive() {
      return Boolean(film) && !finished;
    },

    destroy() {
      if (finished && !layer.isConnected) return;
      teardown();
    },
  };
}
