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
import { playHeartbeatPreview, prepareHeartbeat } from "./stage/countdownScene.js";

const appRoot = document.getElementById("app-root");
const particleCanvas = document.getElementById("particle-canvas");
const glitterCanvas = document.getElementById("glitter-canvas");
const prefersReducedMotion =
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

async function boot() {
  const backend = await createBackend(getBackendMode());

  const fx = {
    particles: new ParticleBackground(particleCanvas, { ignoreReducedMotion: !prefersReducedMotion }),
    glitter: new GlitterEngine(glitterCanvas),
    confettiCanvas: glitterCanvas,
    launchConfetti,
  };

  let surface = null;

  // Tell the operator panel whether this stage screen can actually make sound.
  function reportStageAudio() {
    if (document.body.dataset.route !== "/stage") return;
    if (typeof backend.reportStage !== "function") return;
    const unlocked = Boolean(sound.ctx && sound.ctx.state === "running");
    Promise.resolve(backend.reportStage({ type: "audio", unlocked })).catch(() => {});
  }

  const audioRunning = () => Boolean(sound.ctx && sound.ctx.state === "running");

  function unlockAudio() {
    sound.init();
    music.unlock();
    surface?.retryMedia?.();
    if (audioRunning()) {
      reportStageAudio();
      stopListeningForGesture();
    } else if (sound.ctx && typeof sound.ctx.resume === "function") {
      sound.ctx.resume().then(() => {
        reportStageAudio();
        if (audioRunning()) stopListeningForGesture();
      }).catch(() => {});
    }
  }

  // Browsers block audio until a gesture. There is no on-screen prompt (owner, 24 Nov):
  // any click, tap or key press on the stage unlocks it, and the operator panel shows
  // "Stage audio: needs one click on the stage screen" until it does.
  const GESTURES = ["pointerdown", "keydown", "touchstart"];
  function stopListeningForGesture() {
    for (const type of GESTURES) window.removeEventListener(type, unlockAudio, true);
  }
  for (const type of GESTURES) window.addEventListener(type, unlockAudio, true);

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
      // Audio often starts silently once the browser has seen a gesture this session;
      // if it is still locked, tell the operator panel (nothing is drawn on the stage).
      unlockAudio();
      setTimeout(() => {
        if (document.body.dataset.route !== "/stage") return;
        reportStageAudio();
      }, 600);
    } else {
      fx.particles.stop();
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
      sound.setAudioConfig(view.config);
      if (document.body.dataset.route === "/stage") prepareHeartbeat(view.config.speakerProfile);
    }
    if (surface) surface.render(view);
    if (view && view.config && view.config.appTitle) document.title = view.config.appTitle;
  });

  // Operator sound checks play on the stage only; they never touch show state.
  let latestView = null;
  let soundCheckStop = null;
  let soundCheckRun = 0;
  let heartbeatPreviewStop = null;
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
      // The countdown's own beat and speaker profile, so the test sounds like the show.
      heartbeatPreviewStop?.();
      heartbeatPreviewStop = null;
      playHeartbeatPreview({ beats: 3 }).then((stop) => {
        if (stop) {
          if (run === soundCheckRun) heartbeatPreviewStop = stop;
          else stop();
          return;
        }
        // Fallback: the older ramp cue, if the countdown beat cannot load.
        sound.startCountdownHeartbeat({ elapsedSec: 0 }).then((started) => {
          if (!started || run !== soundCheckRun) return;
          soundCheckStop = setTimeout(() => sound.stopCountdownHeartbeat(0.25), 3200);
        });
      });
    }
    // A sound check doubles as an audio-state probe for the operator panel.
    setTimeout(reportStageAudio, 80);
  });

  backend.onStatus((status) => {
    document.body.dataset.connection = status;
  });

  startRouter(mount);
  backend.connect();
}

boot();
