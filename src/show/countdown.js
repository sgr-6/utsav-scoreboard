import { sound } from "../fx/audio.js";
import { COUNTDOWN_DURATION_MS } from "../show/stateMachine.js";

export function mountCountdown(container, options = {}) {
  const {
    onComplete = () => {},
    videoSrc = "/assets/countdown.mp4",
    startedAt = Date.now(),
    durationMs = COUNTDOWN_DURATION_MS,
    mode: requestedMode = "original",
  } = options;

  // Modes: original = theme loop + video/WAV, heartbeat = heartbeat only,
  // video = video sound + heartbeat. The mode is captured here so a change on
  // /control applies to the next countdown, never to a running one.
  const mode = requestedMode === "heartbeat" || requestedMode === "video" ? requestedMode : "original";
  const heartbeat = mode !== "original";

  // The 5→1 film runs at 1.5x so the whole countdown fits the shorter phase clock.
  const PLAYBACK_RATE = 1.5;

  container.innerHTML = `
    <div class="countdown-wrap">
      <video class="countdown-video" src="${videoSrc}" playsinline preload="auto"></video>
      <div class="countdown-digit fallback-hidden">5</div>
    </div>`;

  const video = container.querySelector(".countdown-video");
  const digit = container.querySelector(".countdown-digit");
  let clockStart = Number(startedAt) || Date.now();
  let timer = null;
  let tickTimer = null;
  let finished = false;
  let paused = false;
  let pausedAt = null;
  let fallbackActive = false;
  let fallbackCount = 5;
  let videoPlayRejected = false;
  let seeking = false;

  const elapsed = () => Math.min(Math.max(Date.now() - clockStart, 0), durationMs);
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
    sound.startCountdownHeartbeat({ elapsedSec: elapsed() / 1000 });
  }

  function stopHeartbeat() {
    sound.stopCountdownHeartbeat(0.15);
  }

  function clearTimers() {
    if (timer) clearTimeout(timer);
    if (tickTimer) clearInterval(tickTimer);
    timer = null;
    tickTimer = null;
  }

  function complete() {
    if (finished) return;
    finished = true;
    clearTimers();
    stopHeartbeat();
    sound.stopCountdownBgm(0.15);
    if (video && !fallbackActive) {
      try { video.pause(); } catch {}
    }
    onComplete();
  }

  function scheduleSafety() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(complete, remaining());
  }

  function paintDigit(value) {
    if (!digit) return;
    digit.textContent = String(value);
    digit.style.animation = "none";
    void digit.offsetWidth;
    digit.style.animation = "cdDigitPop 0.85s cubic-bezier(0.16, 1, 0.3, 1) forwards";
  }

  function startFallback() {
    if (finished || paused || fallbackActive) return;
    fallbackActive = true;
    videoPlayRejected = true;
    if (video) {
      try { video.pause(); } catch {}
      video.style.display = "none";
    }
    if (digit) digit.classList.remove("fallback-hidden");
    // In heartbeat-only mode the fallback keeps just the heartbeat and digits.
    if (!heartbeat) sound.startCountdownBgm();

    fallbackCount = Math.max(1, Math.min(5, Math.ceil(remaining() / 1000)));
    paintDigit(fallbackCount);
    if (tickTimer) clearInterval(tickTimer);
    const tickMs = Math.round(1000 / PLAYBACK_RATE);
    tickTimer = setInterval(() => {
      if (paused || finished) return;
      fallbackCount = Math.max(1, fallbackCount - 1);
      paintDigit(fallbackCount);
      if (fallbackCount <= 1 && tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
    }, tickMs);
  }

  function stopFallbackAudio() {
    if (fallbackActive) sound.stopCountdownBgm(0.1);
  }

  function seekVideo() {
    if (!video || seeking || paused || finished) return;
    const scaled = (elapsed() / 1000) * PLAYBACK_RATE;
    const target = Math.min(scaled, Math.max(0, (video.duration || 0) - 0.05));
    if (!Number.isFinite(target)) return;
    seeking = true;
    try {
      if (Math.abs(video.currentTime - target) > 0.25) video.currentTime = target;
    } catch {}
    seeking = false;
  }

  function attemptPlay() {
    if (!video || paused || finished) return;
    try {
      video.playbackRate = PLAYBACK_RATE;
    } catch {}
    seekVideo();
    const playing = video.play();
    if (!playing || typeof playing.catch !== "function") return;
    playing.catch(() => {
      if (!paused && !finished) startFallback();
    });
  }

  function handleLoadedMetadata() {
    seekVideo();
  }

  if (video) {
    applyVideoAudio();
    video.addEventListener("loadedmetadata", handleLoadedMetadata);
    video.addEventListener("ended", complete, { once: true });
    startHeartbeat();
    scheduleSafety();
    attemptPlay();
  } else {
    scheduleSafety();
    startFallback();
    startHeartbeat();
  }

  return {
    skip: complete,
    setPaused(nextPaused) {
      const value = Boolean(nextPaused);
      if (finished || paused === value) return;
      paused = value;

      if (paused) {
        pausedAt = Date.now();
        clearTimers();
        stopHeartbeat();
        stopFallbackAudio();
        if (video) video.pause();
        return;
      }

      if (pausedAt) clockStart += Date.now() - pausedAt;
      pausedAt = null;
      scheduleSafety();
      startHeartbeat();

      if (video && !fallbackActive) {
        attemptPlay();
      } else if (fallbackActive) {
        if (video) video.style.display = "none";
        if (!heartbeat) sound.startCountdownBgm();
        fallbackCount = Math.max(1, Math.min(5, Math.ceil(remaining() / 1000)));
        paintDigit(fallbackCount);
        if (tickTimer) clearInterval(tickTimer);
        const tickMs = Math.round(1000 / PLAYBACK_RATE);
        tickTimer = setInterval(() => {
          if (paused || finished) return;
          fallbackCount = Math.max(1, fallbackCount - 1);
          paintDigit(fallbackCount);
          if (fallbackCount <= 1 && tickTimer) {
            clearInterval(tickTimer);
            tickTimer = null;
          }
        }, tickMs);
      }
    },
    retryPlayback() {
      if (finished || paused) return;
      if (heartbeat && !sound.heartbeatSource && !sound.heartbeatSynthActive) startHeartbeat();
      if (!video || !videoPlayRejected) return;
      if (tickTimer) clearInterval(tickTimer);
      tickTimer = null;
      fallbackActive = false;
      videoPlayRejected = false;
      video.style.display = "";
      if (digit) digit.classList.add("fallback-hidden");
      sound.stopCountdownBgm(0.1);
      applyVideoAudio();
      attemptPlay();
    },
    destroy() {
      clearTimers();
      stopHeartbeat();
      if (video) {
        video.removeEventListener("loadedmetadata", handleLoadedMetadata);
        video.removeEventListener("ended", complete);
        video.pause();
      }
      sound.stopCountdownBgm(0.15);
      container.innerHTML = "";
    },
  };
}
