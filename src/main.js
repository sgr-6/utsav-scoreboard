/**
 * Application boot: hash router + backend + shared effects.
 * One SPA, three surfaces. The stage surface ignores prefers-reduced-motion (a projector
 * must always animate); the operator and scorer surfaces stop the particle engine entirely.
 */

import { startRouter } from "./router.js";
import { createBackend, getBackendMode } from "./backend/client.js";
import { createStage } from "./stage/stage.js";
import { createControl } from "./control/control.js";
import { createJudge } from "./judge/judge.js";
import { ParticleBackground } from "./fx/particles.js";
import { GlitterEngine } from "./fx/glitter.js";
import { launchConfetti } from "./fx/confetti.js";
import { sound } from "./fx/audio.js";
import { music } from "./fx/music.js";

const appRoot = document.getElementById("app-root");
const particleCanvas = document.getElementById("particle-canvas");
const glitterCanvas = document.getElementById("glitter-canvas");
const audioGate = document.getElementById("audio-gate");
const prefersReducedMotion =
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const backend = createBackend(getBackendMode());

const fx = {
  particles: new ParticleBackground(particleCanvas, { ignoreReducedMotion: !prefersReducedMotion }),
  glitter: new GlitterEngine(glitterCanvas),
  confettiCanvas: glitterCanvas,
  launchConfetti,
};

let surface = null;

function showAudioGate(show) {
  if (!audioGate) return;
  audioGate.hidden = !show;
}

if (audioGate) {
  audioGate.addEventListener("click", () => {
    sound.init();
    music.unlock();
    surface?.retryMedia?.();
    showAudioGate(false);
  });
}

// Browsers block audio until a gesture; arm the engine on the first one anywhere.
window.addEventListener(
  "pointerdown",
  () => {
    sound.init();
    music.unlock();
    surface?.retryMedia?.();
  },
  { once: true }
);

function mount(path) {
  if (surface) {
    surface.destroy();
    surface = null;
  }

  document.body.dataset.route = path;
  appRoot.innerHTML = "";
  const host = document.createElement("div");
  host.className = "surface";
  appRoot.appendChild(host);

  const onStage = path === "/stage";
  particleCanvas.classList.toggle("is-hidden", !onStage);
  glitterCanvas.classList.toggle("is-hidden", !onStage);

  if (onStage) {
    fx.particles.start();
    surface = createStage({ root: host, backend, fx, sound });
    showAudioGate(true);
  } else {
    fx.particles.stop();
    showAudioGate(false);
    surface = path === "/control"
      ? createControl({ root: host, backend, onRequireReload: () => window.location.reload() })
      : createJudge({ root: host, backend });
  }

  const cached = backend.getLastView();
  if (cached) surface.render(cached);
}

backend.onView((view) => {
  if (view && view.config) {
    if (view.config.musicVolume !== undefined) music.setVolume(view.config.musicVolume);
    if (view.config.musicMuted !== undefined) music.setMuted(view.config.musicMuted);
    if (view.config.countdownMode !== undefined) music.setCountdownMode(view.config.countdownMode);
    sound.setAudioConfig(view.config);
  }
  if (surface) surface.render(view);
  if (view && view.config && view.config.appTitle) document.title = view.config.appTitle;
});

// Operator sound checks play on the stage only; they never touch show state.
let latestView = null;
let soundCheckStop = null;
let soundCheckRun = 0;
backend.onView((view) => { latestView = view; });
backend.onSoundCheck(({ cue } = {}) => {
  if (!cue || document.body.dataset.route !== "/stage") return;
  clearTimeout(soundCheckStop);
  soundCheckStop = null;
  const run = ++soundCheckRun;
  const phase = latestView?.showState?.phase;
  if (phase !== "SCORE_COUNTDOWN") sound.stopCountdownHeartbeat(0.05);
  if (cue === "bang") {
    sound.playBang("judge");
  } else if (cue === "applause") {
    sound.playApplause();
  } else if (cue === "heartbeat") {
    if (phase === "SCORE_COUNTDOWN") return; // a live countdown owns the heartbeat
    sound.startCountdownHeartbeat({ elapsedSec: 0 }).then((started) => {
      if (!started || run !== soundCheckRun) return;
      soundCheckStop = setTimeout(() => sound.stopCountdownHeartbeat(0.25), 3200);
    });
  }
});

backend.onStatus((status) => {
  document.body.dataset.connection = status;
});

startRouter(mount);
backend.connect();
