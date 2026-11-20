import { sound } from "../fx/audio.js";
import { COUNTDOWN_DURATION_MS } from "./stateMachine.js";
import { COUNTDOWN_VIDEOS, normalizeCountdownVideo } from "./countdownConfig.js";

export function mountCountdown(container, options = {}) {
  const {
    onComplete = () => {},
    startedAt = Date.now(),
    durationMs = COUNTDOWN_DURATION_MS,
    mode: requestedMode = "original",
  } = options;
  const videoSrc = COUNTDOWN_VIDEOS.find((video) => video.id === normalizeCountdownVideo(options.video)).src;
  const mode = requestedMode === "heartbeat" || requestedMode === "video" ? requestedMode : "original";
  const heartbeat = mode !== "original";

  container.innerHTML = `
    <div class="countdown-wrap">
      <video class="countdown-video" src="${videoSrc}" playsinline preload="auto"></video>
      <div class="countdown-digit fallback-hidden">7</div>
    </div>`;

  const video = container.querySelector(".countdown-video");
  const digit = container.querySelector(".countdown-digit");
  let clockStart = Number(startedAt) || Date.now();
  let paused = Boolean(options.paused);
  let pausedAt = paused ? Number(options.pausedAt) || Date.now() : null;
  let timer = null;
  let tickTimer = null;
  let finished = false;
  let fallbackActive = false;
  let paintedDigit = null;
  let playAttempt = 0;
  let mutedByPolicy = false;

  const elapsed = () => Math.min(Math.max((paused ? pausedAt : Date.now()) - clockStart, 0), durationMs);
  const remaining = () => Math.max(0, durationMs - elapsed());

  function applyVideoAudio() {
    if (!video) return;
    video.dataset.audioMode = mode;
    const allowed = mode !== "heartbeat" && !sound.muted;
    video.muted = !allowed || sound.countdownVideoVolume <= 0;
    video.volume = allowed ? sound.countdownVideoVolume : 0;
  }

  function startHeartbeat() {
    if (!heartbeat || paused || finished) return;
    sound.startCountdownHeartbeat({ elapsedSec: elapsed() / 1000, durationSec: durationMs / 1000 });
  }

  function clearTimers() {
    clearTimeout(timer);
    clearTimeout(tickTimer);
    timer = null;
    tickTimer = null;
  }

  function stopAudio() {
    sound.stopCountdownHeartbeat(0.15);
    sound.stopCountdownBgm(0.15);
  }

  function complete() {
    if (finished) return;
    finished = true;
    playAttempt++;
    detachUnlock();
    clearTimers();
    stopAudio();
    if (video) video.pause();
    onComplete();
  }

  function scheduleSafety() {
    clearTimeout(timer);
    if (!paused && !finished) timer = setTimeout(complete, remaining());
  }

  function paintDigit() {
    if (!digit) return;
    const value = Math.max(1, Math.min(7, Math.ceil(remaining() / 1000)));
    if (value === paintedDigit) return;
    paintedDigit = value;
    digit.textContent = String(value);
    digit.style.animation = "none";
    void digit.offsetWidth;
    digit.style.animation = "cdDigitPop 0.85s cubic-bezier(0.16, 1, 0.3, 1) forwards";
  }

  function tickFallback() {
    clearTimeout(tickTimer);
    paintDigit();
    if (!paused && !finished && remaining() > 0) {
      tickTimer = setTimeout(tickFallback, remaining() % 1000 || 1000);
    }
  }

  function startFallbackAudio() {
    if (mode === "heartbeat" || paused || finished) return;
    sound.startCountdownBgm({ sourceUrl: videoSrc, elapsedSec: elapsed() / 1000 });
  }

  function startFallback() {
    if (finished || fallbackActive) return;
    fallbackActive = true;
    playAttempt++;
    if (video) {
      video.pause();
      video.style.display = "none";
    }
    if (digit) digit.classList.remove("fallback-hidden");
    startFallbackAudio();
    tickFallback();
  }

  function seekVideo() {
    if (!video || finished || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const target = Math.min(elapsed() / 1000, Math.max(0, video.duration - 0.05));
    try {
      if (Math.abs(video.currentTime - target) > 0.1) video.currentTime = target;
    } catch {}
  }

  function attemptPlay() {
    if (!video || paused || finished) return;
    const attempt = ++playAttempt;
    video.playbackRate = 1;
    seekVideo();
    const playNow = (allowMutedRetry) => {
      const failed = () => {
        if (attempt !== playAttempt || paused || finished) return;
        // An untouched stage may be denied audible autoplay. Keep the film itself
        // running (silent) instead of dropping to CSS digits; a later gesture or
        // retry restores the sound.
        if (allowMutedRetry && !video.muted) {
          video.muted = true;
          mutedByPolicy = true;
          playNow(false);
          return;
        }
        startFallback();
      };
      let playing;
      try {
        playing = video.play();
      } catch {
        failed();
        return;
      }
      if (playing && typeof playing.catch === "function") playing.catch(failed);
    };
    playNow(true);
  }

  function unlockAudio() {
    if (!mutedByPolicy || finished) return;
    mutedByPolicy = false;
    applyVideoAudio();
  }

  function handleEnded() {
    // Media decoding can end a frame early; only the shared clock completes the phase.
    if (remaining() <= 0 && !paused) complete();
    else startFallback();
  }

  const canListen = typeof window !== "undefined" && typeof window.addEventListener === "function";
  if (canListen && video) {
    window.addEventListener("pointerdown", unlockAudio);
    window.addEventListener("keydown", unlockAudio);
  }
  const detachUnlock = () => {
    if (!canListen) return;
    window.removeEventListener("pointerdown", unlockAudio);
    window.removeEventListener("keydown", unlockAudio);
  };

  if (video) {
    applyVideoAudio();
    video.addEventListener("loadedmetadata", seekVideo);
    video.addEventListener("ended", handleEnded);
    video.addEventListener("error", startFallback);
    seekVideo();
    attemptPlay();
  } else {
    startFallback();
  }
  startHeartbeat();
  scheduleSafety();

  return {
    skip: complete,
    setPaused(nextPaused) {
      const value = Boolean(nextPaused);
      if (finished || paused === value) return;
      if (value) {
        pausedAt = Date.now();
        paused = true;
        playAttempt++;
        clearTimers();
        stopAudio();
        if (video) video.pause();
        if (fallbackActive) paintDigit();
        return;
      }

      clockStart += Date.now() - pausedAt;
      paused = false;
      pausedAt = null;
      scheduleSafety();
      startHeartbeat();
      if (fallbackActive) {
        startFallbackAudio();
        tickFallback();
      } else {
        attemptPlay();
      }
    },
    retryPlayback() {
      if (finished || paused) return;
      if (heartbeat && !sound.heartbeatSource && !sound.heartbeatSynthActive) startHeartbeat();
      if (!video || !fallbackActive) return;
      clearTimeout(tickTimer);
      tickTimer = null;
      fallbackActive = false;
      video.style.display = "";
      if (digit) digit.classList.add("fallback-hidden");
      sound.stopCountdownBgm(0.1);
      applyVideoAudio();
      attemptPlay();
    },
    destroy() {
      finished = true;
      playAttempt++;
      detachUnlock();
      clearTimers();
      stopAudio();
      if (video) {
        video.removeEventListener("loadedmetadata", seekVideo);
        video.removeEventListener("ended", handleEnded);
        video.removeEventListener("error", startFallback);
        video.pause();
      }
      container.innerHTML = "";
    },
  };
}
