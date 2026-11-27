/**
 * /control — the operator panel. Drives the show, manages the running order and enters
 * every judge's score (judges do not use the app; the operator collects them verbally).
 */

import { PHASE, ACTION, SEQUENCE_OPTIONS, autoShowSteps, sequenceTimings, normalizeSequenceSeconds, resolve, normalizePhase, COUNTDOWN_DURATION_MS } from "../show/stateMachine.js";

// Operator copy and the timeline are generated from the real Auto Show steps for the chosen
// sequence time, so they can never drift from what the show actually does.
const AUTO_STEP_LABELS = { STANDBY: "Standby", INTRO: "Team intro", SCORE_COUNTDOWN: "Countdown", SCORE_REVEAL: "Reveal" };
const planText = (seconds) => autoShowSteps(seconds).map((step) => `${AUTO_STEP_LABELS[step.phase]} ${step.durationMs / 1000}s`).join(" → ");
const sequenceSwitches = SEQUENCE_OPTIONS.map((seconds) => `
              <button type="button" role="radio" class="seq-switch" data-seq="${seconds}" aria-checked="false" tabindex="-1">
                <span class="seq-num">${seconds}</span><span class="seq-unit">seconds</span>
              </button>`).join("");
import { formatScore } from "../show/scoring.js";
import { buildStandingsHtml } from "../show/export.js";
import { createScoreEntry } from "./scoreEntry.js";
import { createMusicLibraryPanel, libraryMarkup } from "./musicLibraryPanel.js";
import { BACKEND_MODES, isLanAccess, setBackendMode } from "../backend/client.js";
import { REVEAL_LAYOUTS, normalizeRevealLayout, BRAND_LOGO_POSITIONS, normalizeBrandLogoPosition, COUNTDOWN_STYLES, normalizeCountdownStyle } from "../show/revealLayout.js";
import { AUDIO_DELAY_MAX_MS, AUDIO_DELAY_STEP_MS, normalizeAudioDelay, AUDIO_VOLUME_DEFAULTS, APPLAUSE_TRACKS, APPLAUSE_SPEEDS, normalizeApplauseTrack, normalizeApplauseSpeed, HEARTBEAT_SOUNDS, normalizeHeartbeatSound } from "../show/audioConfig.js";
import { playHeartbeatPreview } from "../stage/countdownScene.js";
import { loadManifest, displayThemeName, eventTypeDisplayName } from "../show/musicLibrary.js";
import { escapeHtml } from "../util/html.js";
import { qrSvg } from "../util/qrcode.js";
import { SPEAKER_PROFILES } from "../fx/speakerProfile.js";
import { STAGE_FONT_OPTIONS, stageFontFor, showRevealFestCaption } from "../show/stageFonts.js";
import {
  BRAND_LINES, normalizeBrandLines,
  BRAND_SIZE_MIN, BRAND_SIZE_MAX, BRAND_SIZE_STEP, BRAND_GAP_MIN, BRAND_GAP_MAX, BRAND_GAP_STEP,
} from "../show/brandLines.js";

const NETWORK_POLL_MS = 8000;
import { METRO_GLITTER_OPTIONS, normalizeMetroGlitter } from "../theme/metroGlitter.js";
import { sound } from "../fx/audio.js";

export function createControl({ root, backend, onRequireReload }) {
  let view = null;
  let scoreEntry = null;
  let networkInfo = null;
  let networkSignature = "";
  let networkTimer = null;
  // Which phone address has its QR code open, and whether it opens the controller or judge login.
  let qrAddress = null;
  let qrTarget = "operator";
  let connectionStatus = backend.getStatus();

  root.innerHTML = `
    <div class="panel">
      <div class="gate" hidden>
        <form class="gate-card">
          <h1 class="gate-title">Operator sign in</h1>
          <p class="gate-hint">Enter the operator PIN printed by the show server. Works on this laptop or a phone on its hotspot — no internet needed.</p>
          <input class="gate-input" type="password" inputmode="numeric" autocomplete="current-password" placeholder="PIN" />
          <button class="btn btn-primary" type="submit">Sign in</button>
          <div class="gate-error" hidden></div>
        </form>
      </div>

      <div class="panel-body" hidden>
        <header class="panel-head">
          <div class="head-id">
            <div class="head-fest"></div>
            <div class="head-brand"></div>
          </div>
          <div class="head-state">
            <span class="conn-dot" title="Connection"></span>
            <span class="conn-label">connecting</span>
            <span class="phase-badge">STANDBY</span>
            <span class="paused-badge" hidden>Paused</span>
          </div>
          <div class="head-tools">
            <select class="mode-select" aria-label="Backend mode"></select>
            <a class="btn btn-ghost" href="#/stage" target="_blank" rel="noopener">Open stage</a>
            <button class="btn btn-danger" data-act="reset-all" title="Clears every entered score and published result. Asks to confirm.">Reset whole show</button>
            <button class="btn btn-ghost" data-act="logout">Sign out</button>
          </div>
        </header>

        <section class="offline-setup" hidden>
          <div class="offline-setup-head">
            <span class="offline-badge">OFFLINE LAN</span>
            <h2 class="col-title">Phone access</h2>
          </div>
          <p class="offline-hint">Connect phones to this laptop's hotspot, then open a phone URL below or scan its QR code. Sign in with the PIN from the server terminal. The app blocks external connections, so internet is not used.</p>
          <div class="network-list"></div>
          <div class="network-qr" hidden></div>
          <p class="network-warning" hidden></p>
        </section>

        <section class="sequence-picker" aria-labelledby="seq-title">
          <div class="sequence-head">
            <span id="seq-title" class="sequence-title">Sequence time per team</span>
            <span class="sequence-note" aria-live="polite"></span>
          </div>
          <div class="sequence-switches" role="radiogroup" aria-labelledby="seq-title">${sequenceSwitches}
          </div>
          <div class="sequence-plan" aria-hidden="true"></div>
        </section>

        <section class="transport">
          <button class="btn btn-primary" data-act="${ACTION.RUN_AUTO}">Run Auto Show</button>
          <button class="btn" data-act="pause">Pause</button>
          <button class="btn" data-act="${ACTION.REPLAY_SHOW}">Replay this team</button>
          <button class="btn btn-danger" data-act="${ACTION.BACK_TO_STANDBY}">Go to Standby</button>
          <button class="btn btn-danger btn-hold" type="button" data-hold="${ACTION.RESET_ENTRY}" title="Press and hold for 1.5 s">
            <span class="hold-fill" aria-hidden="true"></span>
            <span class="hold-label">Hold to reset team</span>
          </button>
          <span class="auto-show-status" aria-live="polite"></span>
        </section>
        <p class="sound-check-hint">Confirm all scores, then run once: <span class="sequence-plan-text"></span>. The score stays on screen; use Go to Standby for the next team or Replay this team to run it again. A team that already has a score can be selected again at any time and replayed with that same score. Click once anywhere on the stage screen before the show so it can play sound.</p>
        <details class="manual-controls">
          <summary>Manual controls</summary>
          <section class="transport">
          <button class="btn" data-act="${ACTION.START}">Team intro</button>
          <button class="btn" data-act="${ACTION.PREVIOUS}">Previous</button>
          <button class="btn btn-primary" data-act="${ACTION.NEXT}">Next</button>
          <button class="btn" data-act="${ACTION.REPLAY_INTRO}">Replay intro</button>
          <button class="btn" data-act="${ACTION.REPLAY_COUNTDOWN}">Replay countdown</button>
          <button class="btn" data-act="${ACTION.SKIP}">Skip</button>
          <button class="btn btn-accent" data-act="${ACTION.REVEAL_NOW}">Reveal scores</button>
          <button class="btn" data-act="${ACTION.REOPEN_SCORING}">Re-open scoring</button>
          <label class="force-toggle"><input type="checkbox" data-act="force" /> Force manual reveal (ignore missing scores)</label>
          </section>
        </details>
        <div class="stage-alerts" hidden></div>

        <main class="panel-main">
          <section class="col-now">
            <h2 class="col-title">On stage now</h2>
            <div class="now-card"></div>
            <h2 class="col-title">Judge scores</h2>
            <div class="scores-host"></div>
          </section>

          <section class="col-order">
            <h2 class="col-title">Running order</h2>
            <div class="order-tabs" role="tablist" aria-label="Event themes"></div>
            <div class="order-list" role="tabpanel"></div>
            <button class="btn btn-ghost add-team" data-entry="new">+ Add team</button>
            <form class="entry-form" hidden>
              <label>College <input name="college" /></label>
              <label>Event <select name="eventTypeId"></select></label>
              <label class="span-2">Performers <input name="performers" placeholder="Names separated by commas" /></label>
              <div class="entry-actions span-2">
                <button class="btn btn-primary" type="submit">Save team</button>
                <button class="btn btn-ghost" type="button" data-entry="cancel">Cancel</button>
                <button class="btn btn-danger" type="button" data-entry="delete" hidden>Remove team</button>
              </div>
            </form>
            <h2 class="col-title">Show settings</h2>
            <form class="config-form"></form>
            <div class="audio-controls">
              <h3 class="col-title">Audio</h3>
              <div class="speaker-setup">
                <span class="audio-name" id="speaker-setup-label">Speaker setup</span>
                <div class="speaker-options" role="group" aria-labelledby="speaker-setup-label">
                  ${SPEAKER_PROFILES.map((profile) => `
                    <button type="button" class="speaker-option" data-speaker="${profile.id}" aria-pressed="false">
                      <span class="speaker-option-name">${escapeHtml(profile.label)}</span>
                      <span class="speaker-option-hint">${escapeHtml(profile.hint)}</span>
                    </button>`).join("")}
                </div>
              </div>
              <div class="audio-row audio-delay-row">
                <span class="audio-name" id="audio-delay-label">Audio delay</span>
                <input class="audio-range audio-delay" type="range" min="0" max="${AUDIO_DELAY_MAX_MS}" step="${AUDIO_DELAY_STEP_MS}" value="0" aria-labelledby="audio-delay-label" />
                <output class="audio-delay-value" for="audio-delay">0 ms</output>
              </div>
              <p class="sound-check-hint">If the projector or screen shows the picture late, hold the sound back by the same amount: replay a countdown and move this until the heartbeat thump lands with the heart's squeeze. Changes the stage at once; 0 ms is no delay.</p>
              <label class="audio-focus" title="For big halls: the countdown heartbeat stands out. Changes the stage at once.">
                <input class="heartbeat-focus" type="checkbox" />
                <span class="audio-focus-text"><strong>Heartbeat focus</strong> Music, bangs, score sounds and applause at 50 %; the countdown heartbeat stays at full volume.</span>
              </label>
              <div class="audio-row">
                <span class="audio-name">Heartbeat</span>
                <input class="audio-range heartbeat-volume" type="range" min="0" max="1" step="0.05" value="1" aria-label="Heartbeat volume" />
                <span class="audio-mute audio-mute-spacer" aria-hidden="true"><input type="checkbox" tabindex="-1" disabled /> Mute</span>
              </div>
              <div class="heartbeat-sounds">
                <span class="audio-name" id="heartbeat-sound-label">Heartbeat sound</span>
                <div class="heartbeat-sound-options" role="group" aria-labelledby="heartbeat-sound-label">
                  ${HEARTBEAT_SOUNDS.map((item) => `
                    <div class="heartbeat-sound" data-heartbeat-card="${item.id}">
                      <button type="button" class="heartbeat-sound-pick" data-heartbeat-sound="${item.id}" aria-pressed="false">
                        <span class="heartbeat-sound-name">${escapeHtml(item.label)}</span>
                        <span class="heartbeat-sound-hint">${escapeHtml(item.hint)}</span>
                      </button>
                      <button type="button" class="heartbeat-sound-listen" data-heartbeat-listen="${item.id}" aria-label="Listen to ${escapeHtml(item.label)} on this device" title="Listen here (this device, 4 beats)">▶</button>
                    </div>`).join("")}
                </div>
                <p class="sound-check-hint">▶ plays 4 beats on this device; choosing one sets the stage's countdown from the next countdown. Use Test heartbeat to hear it on the stage. The Laptop &amp; phone speaker setup rebuilds any heartbeat for small speakers.</p>
              </div>
              <div class="audio-row">
                <span class="audio-name">Music</span>
                <input class="audio-range music-volume" type="range" min="0" max="1" step="0.05" value="1" aria-label="Music volume" />
                <label class="audio-mute"><input class="music-mute" type="checkbox" /> Mute</label>
              </div>
              <div class="audio-row">
                <span class="audio-name">Bang</span>
                <input class="audio-range bang-volume" type="range" min="0" max="1" step="0.05" value="1" aria-label="Bang volume" />
                <label class="audio-mute"><input class="bang-mute" type="checkbox" /> Mute</label>
              </div>
              <div class="audio-row">
                <span class="audio-name">Applause</span>
                <input class="audio-range applause-volume" type="range" min="0" max="1" step="0.05" value="1" aria-label="Applause volume" />
                <label class="audio-mute"><input class="applause-mute" type="checkbox" /> Mute</label>
              </div>
              <div class="audio-row">
                <span class="audio-name" id="applause-track-label">Recording</span>
                <div class="audio-choices" role="group" aria-labelledby="applause-track-label">
                  ${APPLAUSE_TRACKS.map((track) => `<button type="button" class="audio-choice" data-applause-track="${track.id}" aria-pressed="false">${escapeHtml(track.label)}</button>`).join("")}
                </div>
              </div>
              <div class="audio-row">
                <span class="audio-name" id="applause-speed-label">Speed</span>
                <div class="audio-choices" role="group" aria-labelledby="applause-speed-label">
                  ${APPLAUSE_SPEEDS.map((speed) => `<button type="button" class="audio-choice" data-applause-speed="${speed}" aria-pressed="false">${speed}×</button>`).join("")}
                </div>
              </div>
              <p class="sound-check-hint">Applause recording and speed apply to the next applause; slower also sounds slightly deeper. Use Test applause to hear it.</p>
              <h3 class="col-title">Sound check</h3>
              <div class="sound-check-row">
                <button class="btn btn-tiny" type="button" data-soundcheck="bang">Test bang</button>
                <button class="btn btn-tiny" type="button" data-soundcheck="applause">Test applause</button>
                <button class="btn btn-tiny" type="button" data-soundcheck="heartbeat">Test heartbeat</button>
                <button class="btn btn-tiny" type="button" data-audio-enable>Enable audio</button>
                <span class="stage-audio-state" data-state="unknown">Stage audio: not checked</span>
              </div>
              <p class="sound-check-hint">Click Enable audio (and click the stage screen once if the browser asks). Tests play there only. Music is silent during score appearances and the countdown transition.</p>
            </div>
            <div class="export-row">
              <a class="btn btn-ghost" data-act="export" href="#">Export CSV</a>
              <a class="btn btn-ghost" data-act="backup" href="#">Download backup (JSON)</a>
              <button class="btn btn-ghost" data-act="print">Print standings (PDF)</button>
            </div>
          </section>
        </main>

        ${libraryMarkup()}

        <div class="toast" hidden></div>
      </div>
    </div>`;

  const gate = root.querySelector(".gate");
  const gateForm = root.querySelector(".gate-card");
  const gateInput = root.querySelector(".gate-input");
  const gateError = root.querySelector(".gate-error");
  const body = root.querySelector(".panel-body");
  const toast = root.querySelector(".toast");

  /* ------------------------------------------------------------- sign in */

  gateForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await backend.login(gateInput.value.trim());
      gateInput.value = "";
      showPanel();
    } catch (err) {
      gateError.hidden = false;
      gateError.textContent = err.message;
    }
  });

  function showPanel() {
    gate.hidden = true;
    body.hidden = false;
    if (!scoreEntry) {
      scoreEntry = createScoreEntry({
        container: root.querySelector(".scores-host"),
        backend,
        getRole: () => backend.getRole(),
      });
    }
    if (!manifest) {
      loadManifest().then((loaded) => {
        manifest = loaded;
        if (!body.hidden && view) paint();
      });
    }
    if (view) paint();
    loadNetworkInfo();
  }

  function showGate() {
    gate.hidden = false;
    body.hidden = true;
    setTimeout(() => gateInput.focus(), 50);
  }

  function paintNetwork() {
    const panel = root.querySelector(".offline-setup");
    if (!networkInfo || backend.mode !== "local") {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;

    // The list and QR are rebuilt only when the addresses change, so polling never flickers.
    const signature = JSON.stringify([networkInfo.phoneUrls, networkInfo.warning]);
    if (signature === networkSignature) return;
    networkSignature = signature;

    const phones = networkInfo.phoneUrls;
    const list = root.querySelector(".network-list");
    list.innerHTML = phones
      .map(
        (phone) => `
          <div class="network-row" data-address="${escapeHtml(phone.address)}">
            <span class="network-address">${escapeHtml(phone.address)}
              <span class="network-kind network-kind-${phone.kind === "hotspot" ? "hotspot" : "wifi"}">${phone.kind === "hotspot" ? "Laptop hotspot" : "Same Wi-Fi only"}</span>
            </span>
            <a class="network-link" href="${escapeHtml(phone.operator)}" target="_blank" rel="noopener">Controller</a>
            <a class="network-link" href="${escapeHtml(phone.judge)}" target="_blank" rel="noopener">Judge login</a>
            <button type="button" class="network-link network-qr-toggle" data-qr="${escapeHtml(phone.address)}"
              aria-expanded="${qrAddress === phone.address}">${qrAddress === phone.address ? "Hide QR" : "Show QR"}</button>
          </div>`
      )
      .join("");

    if (qrAddress && !phones.some((phone) => phone.address === qrAddress)) qrAddress = null;
    paintQr();

    const warning = root.querySelector(".network-warning");
    warning.hidden = !networkInfo.warning;
    warning.textContent = networkInfo.warning || "";
  }

  function paintQr() {
    const host = root.querySelector(".network-qr");
    const phone = networkInfo && qrAddress ? networkInfo.phoneUrls.find((p) => p.address === qrAddress) : null;
    for (const button of root.querySelectorAll(".network-qr-toggle")) {
      const open = Boolean(phone) && button.dataset.qr === phone.address;
      button.textContent = open ? "Hide QR" : "Show QR";
      button.setAttribute("aria-expanded", String(open));
    }
    if (!phone) {
      host.hidden = true;
      host.innerHTML = "";
      return;
    }
    const url = qrTarget === "judge" ? phone.judge : phone.operator;
    const name = qrTarget === "judge" ? "Judge login" : "Controller login";
    let code;
    try {
      code = qrSvg(url, { label: `QR code for ${name}: ${url}` });
    } catch {
      code = `<p class="offline-hint">This address is too long for a QR code.</p>`;
    }
    host.innerHTML = `
      <div class="qr-image">${code}</div>
      <div class="qr-side">
        <div class="qr-targets" role="group" aria-label="QR code opens">
          <button type="button" class="qr-target ${qrTarget === "operator" ? "is-active" : ""}" data-qr-target="operator" aria-pressed="${qrTarget === "operator"}">Controller</button>
          <button type="button" class="qr-target ${qrTarget === "judge" ? "is-active" : ""}" data-qr-target="judge" aria-pressed="${qrTarget === "judge"}">Judge login</button>
        </div>
        <p class="qr-title">Scan to open the ${escapeHtml(name)}</p>
        <p class="qr-url">${escapeHtml(url)}</p>
        <p class="offline-hint">${phone.kind === "hotspot"
          ? "The phone must first join this laptop's hotspot."
          : "The phone must be on the same Wi-Fi network as this laptop."} Then sign in with the PIN.</p>
        <button type="button" class="btn btn-ghost qr-close">Close</button>
      </div>`;
    host.hidden = false;
  }

  root.querySelector(".network-list").addEventListener("click", (event) => {
    const toggle = event.target.closest("[data-qr]");
    if (!toggle) return;
    qrAddress = qrAddress === toggle.dataset.qr ? null : toggle.dataset.qr;
    paintQr();
  });

  root.querySelector(".network-qr").addEventListener("click", (event) => {
    const target = event.target.closest("[data-qr-target]");
    if (target) {
      qrTarget = target.dataset.qrTarget === "judge" ? "judge" : "operator";
      paintQr();
      return;
    }
    if (event.target.closest(".qr-close")) {
      qrAddress = null;
      paintQr();
    }
  });

  async function loadNetworkInfo() {
    clearTimeout(networkTimer);
    if (backend.mode !== "local") {
      networkInfo = null;
      networkSignature = "";
      paintNetwork();
      return;
    }
    try {
      const response = await fetch("/api/network");
      if (!response.ok) throw new Error(`Network check failed (${response.status})`);
      networkInfo = await response.json();
      paintNetwork();
    } catch {
      networkInfo = null;
      networkSignature = "";
      paintNetwork();
    }
    // Turning the hotspot on or off shows up here within a few seconds, with no restart.
    if (!body.hidden) networkTimer = setTimeout(loadNetworkInfo, NETWORK_POLL_MS);
  }

  /* ------------------------------------------------------------ actions */

  function printStandings() {
    const html = buildStandingsHtml(view);
    if (!html) return notify("No scores have been revealed yet.");

    const win = window.open("", "_blank");
    if (!win) return notify("Allow pop-ups for this page to print the standings.");
    win.document.write(html);
    win.document.close();
    const printButton = win.document.querySelector(".print-btn");
    if (printButton) printButton.addEventListener("click", () => win.print());
  }

  function notify(message, kind = "error") {
    toast.hidden = false;
    toast.textContent = message;
    toast.className = `toast toast-${kind}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { toast.hidden = true; }, 4000);
  }

  async function act(action, opts = {}) {
    const button = root.querySelector(`[data-act="${action}"]`);
    if (button) button.disabled = true;
    try {
      await backend.action(action, opts);
    } catch (err) {
      notify(err.message);
    } finally {
      if (view) paint();
    }
  }

  /* -------------------------------------------------------- hold to reset */

  const HOLD_MS = 1500;
  let holdTimer = null;
  let holdButton = null;

  function cancelHold() {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = null;
    if (holdButton) holdButton.classList.remove("is-holding");
    holdButton = null;
  }

  function startHold(button) {
    if (holdTimer || button.disabled) return;
    holdButton = button;
    button.classList.add("is-holding");
    holdTimer = setTimeout(async () => {
      holdTimer = null;
      holdButton = null;
      button.classList.remove("is-holding");
      const force = root.querySelector('[data-act="force"]').checked;
      try {
        await backend.action(button.dataset.hold, { force });
        notify("Entry reset.", "ok");
      } catch (err) {
        notify(err.message);
      }
    }, HOLD_MS);
  }

  root.addEventListener("pointerdown", (event) => {
    const button = event.target.closest("[data-hold]");
    if (!button) return;
    event.preventDefault();
    startHold(button);
  });
  root.addEventListener("pointerup", (event) => {
    if (event.target.closest("[data-hold]")) cancelHold();
  });
  root.addEventListener("pointercancel", cancelHold);
  root.addEventListener("pointerleave", (event) => {
    if (holdButton && !holdButton.contains(event.relatedTarget)) cancelHold();
  }, true);
  root.addEventListener("keydown", (event) => {
    const button = event.target.closest("[data-hold]");
    if (!button || event.repeat) return;
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    startHold(button);
  });
  root.addEventListener("keyup", (event) => {
    if (!event.target.closest("[data-hold]")) return;
    if (event.key === " " || event.key === "Enter") cancelHold();
  });
  root.addEventListener("focusout", (event) => {
    if (event.target.closest("[data-hold]")) cancelHold();
  });

  root.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-act]");
    if (!button) return;
    const action = button.dataset.act;

    if (action === "logout") {
      await backend.logout();
      showGate();
      return;
    }
    if (action === "print") {
      printStandings();
      return;
    }
    if (action === "export") {
      const url = backend.exportCsvUrl();
      if (!url) return notify("CSV export needs the show server (not available in rehearsal mode).");
      button.setAttribute("href", url);
      return;
    }
    if (action === "backup") {
      const url = backend.backupUrl();
      if (!url) return notify("Backup download needs the show server (not available in rehearsal mode).");
      button.setAttribute("href", url);
      return;
    }
    if (action === "force" || action === "pause") return;
    if (action === "reset-all") {
      if (!window.confirm("Reset the whole show? All entered scores are cleared.")) return;
      try {
        await backend.resetShow("show", "Operator reset from /control");
        notify("Show reset.", "ok");
      } catch (err) {
        notify(err.message);
      }
      return;
    }

    if (!Object.values(ACTION).includes(action)) return;
    const force = root.querySelector('[data-act="force"]').checked;
    await act(action, { force });
  });

  root.querySelector('[data-act="pause"]').addEventListener("click", async () => {
    const paused = view && view.showState.paused;
    await act(paused ? ACTION.RESUME : ACTION.PAUSE);
  });

  root.querySelector('[data-act="force"]').addEventListener("change", () => {
    if (view) paint();
  });

  root.querySelector(".sound-check-row").addEventListener("click", async (event) => {
    const enable = event.target.closest("[data-audio-enable]");
    if (enable) {
      sound.init(); // unlocks previews on this laptop
      try {
        const result = await backend.soundCheck("bang");
        if (!result || !result.stageClients) notify("No stage screen is connected to this server.");
        else notify("Audio cue sent. If a stage still says it needs a click, click that screen once.", "ok");
      } catch (err) {
        notify(err.message);
      }
      return;
    }
    const button = event.target.closest("[data-soundcheck]");
    if (!button) return;
    try {
      const result = await backend.soundCheck(button.dataset.soundcheck);
      if (!result || !result.stageClients) notify("No stage screen is connected to this server.");
      else notify(`Sound check sent to the stage: ${button.dataset.soundcheck}.`, "ok");
    } catch (err) {
      notify(err.message);
    }
  });

  /* ------------------------------------------------- stage warnings + audio */

  const stageAlerts = root.querySelector(".stage-alerts");
  const audioState = root.querySelector(".stage-audio-state");
  let stageAlertTimer = null;

  function paintStageAudio(unlocked) {
    if (!audioState) return;
    audioState.dataset.state = unlocked ? "ok" : "warn";
    audioState.textContent = unlocked ? "Stage audio: ready" : "Stage audio: needs one click on the stage screen";
  }

  function showStageAlert(message) {
    if (!stageAlerts) return;
    stageAlerts.textContent = message;
    stageAlerts.hidden = false;
    clearTimeout(stageAlertTimer);
    stageAlertTimer = setTimeout(() => { stageAlerts.hidden = true; }, 20000);
  }

  const offStageReport = typeof backend.onStageReport === "function"
    ? backend.onStageReport((payload) => {
        if (!payload) return;
        if (payload.type === "audio") paintStageAudio(Boolean(payload.unlocked));
        else if (payload.type === "warning" && payload.message) showStageAlert(payload.message);
      })
    : null;

  root.querySelector(".mode-select").addEventListener("change", (event) => {
    setBackendMode(event.target.value);
    notify("Backend mode saved. Reload to apply.", "ok");
    if (onRequireReload) onRequireReload();
  });

  /* -------------------------------------------------------- running order */

  // One tab per event theme; the running order shows only the selected theme's teams.
  // Until the operator picks a tab, it follows the theme of the team on stage.
  let orderTab = null;

  function orderedTypes() {
    return [...(view.eventTypes || [])].filter((t) => t.enabled !== false).sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  function activeOrderTab() {
    const types = orderedTypes();
    if (orderTab && types.some((t) => t.id === orderTab)) return orderTab;
    const current = (view.entries || []).find((e) => e.id === view.showState.entryId);
    if (current && types.some((t) => t.id === current.eventTypeId)) return current.eventTypeId;
    return types.length ? types[0].id : null;
  }

  function paintOrderTabs(selected) {
    const tabs = root.querySelector(".order-tabs");
    const entries = view.entries || [];
    const currentEntry = entries.find((e) => e.id === view.showState.entryId);
    tabs.innerHTML = orderedTypes()
      .map((type) => {
        const count = entries.filter((e) => e.eventTypeId === type.id).length;
        const live = currentEntry && currentEntry.eventTypeId === type.id;
        return `
          <button type="button" role="tab" class="order-tab ${type.id === selected ? "is-active" : ""} ${live ? "is-live" : ""}"
            data-tab="${escapeHtml(type.id)}" aria-selected="${type.id === selected}">
            <span class="order-tab-name">${escapeHtml(eventTypeDisplayName(manifest, view.config, type))}</span>
            <span class="order-tab-count">${count}</span>
          </button>`;
      })
      .join("");
  }

  root.querySelector(".order-tabs").addEventListener("click", (event) => {
    const tab = event.target.closest("[data-tab]");
    if (!tab) return;
    orderTab = tab.dataset.tab;
    paintOrder();
  });

  function paintOrder() {
    const list = root.querySelector(".order-list");
    const selected = activeOrderTab();
    paintOrderTabs(selected);
    const entries = (view.entries || []).filter((e) => e.eventTypeId === selected);
    const currentId = view.showState.entryId;

    if (!entries.length) {
      list.innerHTML = `<p class="order-empty">No teams in this theme yet.</p>`;
      return;
    }

    list.innerHTML = entries
      .map((entry, position) => {
        const type = (view.eventTypes || []).find((t) => t.id === entry.eventTypeId);
        const summary = (view.entrySummaries || {})[entry.id];
        return `
          <div class="order-row ${entry.id === currentId ? "is-current" : ""}" data-id="${entry.id}">
            <span class="order-num">${position + 1}</span>
            <span class="order-main">
              <span class="order-team">${escapeHtml(entry.college || "(no college)")}</span>
              <span class="order-meta">${escapeHtml(type ? eventTypeDisplayName(manifest, view.config, type) : entry.eventTypeId)}</span>
            </span>
            <span class="order-score">${summary && summary.total !== null ? formatScore(summary.total) : "—"}</span>
            <span class="order-tools">
              <button class="btn btn-tiny" data-order="up" title="Move earlier">▲</button>
              <button class="btn btn-tiny" data-order="down" title="Move later">▼</button>
              <button class="btn btn-tiny" data-order="select" title="Make current">●</button>
              <button class="btn btn-tiny" data-order="edit" title="Edit team">✎</button>
            </span>
          </div>`;
      })
      .join("");
  }

  /* ------------------------------------------------- sequence time (20 / 25 / 30 s) */

  const sequenceBox = root.querySelector(".sequence-picker");
  const sequenceButtons = [...root.querySelectorAll(".seq-switch")];

  /* Run Auto Show, or for a team that already has a published score, a replay with that score. */
  function paintRunLabel(timings = sequenceTimings(normalizeSequenceSeconds(view?.config?.sequenceSeconds))) {
    const runButton = root.querySelector('[data-act="RUN_AUTO"]');
    if (!runButton) return;
    const seconds = timings.totalMs / 1000;
    runButton.textContent = runButton.dataset.replay === "1"
      ? `Replay show (saved score) · ${seconds} seconds`
      : `Run Auto Show · ${seconds} seconds`;
  }

  function paintSequence(locked) {
    const seconds = normalizeSequenceSeconds(view?.config?.sequenceSeconds);
    const timings = sequenceTimings(seconds);
    for (const button of sequenceButtons) {
      const active = Number(button.dataset.seq) === seconds;
      button.setAttribute("aria-checked", String(active));
      button.classList.toggle("is-active", active);
      // Roving tabindex: the radio group is one tab stop; arrows move within it.
      button.tabIndex = active ? 0 : -1;
      button.disabled = locked;
      button.title = locked ? "Return to Standby to change the sequence time." : `Run each team's show in ${button.dataset.seq} seconds`;
    }
    sequenceBox.classList.toggle("is-locked", locked);
    sequenceBox.querySelector(".sequence-note").textContent = locked ? "Locked while Auto Show runs" : `Total ${timings.totalMs / 1000} s per team`;
    const plan = sequenceBox.querySelector(".sequence-plan");
    const steps = autoShowSteps(seconds);
    const key = steps.map((step) => step.durationMs).join(",");
    if (plan.dataset.key !== key) {
      plan.dataset.key = key;
      plan.innerHTML = steps.map((step) => `
        <span class="seq-step seq-step-${step.phase.toLowerCase()}" style="flex-grow:${step.durationMs}" title="${AUTO_STEP_LABELS[step.phase]} ${step.durationMs / 1000} s">
          <span class="seq-step-name">${AUTO_STEP_LABELS[step.phase]}</span><span class="seq-step-time">${step.durationMs / 1000}s</span>
        </span>`).join("");
    }
    paintRunLabel(timings);
    root.querySelector(".sequence-plan-text").textContent = planText(seconds);
  }

  async function chooseSequence(seconds) {
    if (view?.showState?.autoShow || normalizeSequenceSeconds(view?.config?.sequenceSeconds) === seconds) return;
    try {
      await backend.updateConfig({ sequenceSeconds: seconds });
      notify(`Sequence time set to ${seconds} seconds per team.`, "ok");
    } catch (err) {
      notify(err.message);
    }
  }

  for (const button of sequenceButtons) {
    button.addEventListener("click", () => chooseSequence(Number(button.dataset.seq)));
    button.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = sequenceButtons[(sequenceButtons.indexOf(button) + step + sequenceButtons.length) % sequenceButtons.length];
      next.focus();
      chooseSequence(Number(next.dataset.seq));
    });
  }

  let editingId = null;
  const entryForm = root.querySelector(".entry-form");

  function openEntryForm(entry = null) {
    editingId = entry ? entry.id : null;
    const typeSelect = entryForm.querySelector('[name="eventTypeId"]');
    typeSelect.innerHTML = (view.eventTypes || [])
      .map((type) => `<option value="${type.id}">${escapeHtml(type.icon ? `${type.icon} ${type.label}` : type.label)}</option>`)
      .join("");
    if (view.eventTypes && view.eventTypes.length) typeSelect.value = entry ? entry.eventTypeId : activeOrderTab() || view.eventTypes[0].id;
    entryForm.querySelector('[name="college"]').value = entry ? entry.college || "" : "";
    entryForm.querySelector('[name="performers"]').value = entry ? (entry.performers || []).join(", ") : "";
    entryForm.querySelector('[data-entry="delete"]').hidden = !entry;
    entryForm.hidden = false;
    entryForm.querySelector('[name="college"]').focus();
  }

  function closeEntryForm() {
    entryForm.hidden = true;
    editingId = null;
  }

  root.querySelector('[data-entry="new"]').addEventListener("click", () => openEntryForm());

  entryForm.querySelector('[data-entry="cancel"]').addEventListener("click", closeEntryForm);

  entryForm.querySelector('[data-entry="delete"]').addEventListener("click", async () => {
    const entry = (view.entries || []).find((e) => e.id === editingId);
    if (!entry) return closeEntryForm();
    if (!window.confirm(`Remove ${entry.college || "this entry"}? Their scores will be deleted.`)) return;
    try {
      await backend.updateEntries({ op: "delete", id: entry.id });
      closeEntryForm();
      notify("Team removed.", "ok");
    } catch (err) {
      notify(err.message);
    }
  });

  entryForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(entryForm).entries());
    const college = String(data.college || "").trim();
    if (!college) return notify("College is required.");

    const payload = {
      eventTypeId: data.eventTypeId,
      college,
      performers: String(data.performers || "").split(",").map((name) => name.trim()).filter(Boolean),
    };

    try {
      if (editingId) {
        await backend.updateEntries({ op: "update", entry: { id: editingId, ...payload } });
        closeEntryForm();
        notify("Team updated.", "ok");
      } else {
        await backend.updateEntries({ op: "create", entry: payload });
        closeEntryForm();
        notify("Team added.", "ok");
      }
    } catch (err) {
      notify(err.message);
    }
  });

  root.querySelector(".order-list").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-order]");
    if (!button) return;
    const row = button.closest(".order-row");
    const id = row.dataset.id;
    const entries = view.entries || [];
    if (button.dataset.order === "edit") {
      const entry = entries.find((e) => e.id === id);
      if (entry) openEntryForm(entry);
      return;
    }
    try {
      if (button.dataset.order === "select") {
        await backend.updateEntries({ op: "select", id });
        return;
      }
      // Swap with the neighbouring team of the same theme, leaving other themes in place.
      const ids = entries.map((e) => e.id);
      const themeId = entries.find((e) => e.id === id)?.eventTypeId;
      const sameTheme = entries.filter((e) => e.eventTypeId === themeId).map((e) => e.id);
      const position = sameTheme.indexOf(id);
      const neighbour = sameTheme[button.dataset.order === "up" ? position - 1 : position + 1];
      if (!neighbour) return;
      const index = ids.indexOf(id);
      const swapWith = ids.indexOf(neighbour);
      [ids[index], ids[swapWith]] = [ids[swapWith], ids[index]];
      await backend.updateEntries({ op: "reorder", ids });
    } catch (err) {
      notify(err.message);
    }
  });

  /* ------------------------------------------------------------- config */

  function paintConfig() {
    const form = root.querySelector(".config-form");
    if (form.dataset.built) {
      const judgeCount = form.querySelector('[name="judgeCount"]');
      if (judgeCount && document.activeElement !== judgeCount) judgeCount.value = view.config.judgeCount;
      const caption = form.querySelector('[name="revealFestCaption"]');
      if (caption && document.activeElement !== caption) caption.checked = showRevealFestCaption(view.config);
      paintStageFontFields();
      paintBrandLineFields();
      const revealLayout = form.querySelector('[name="revealLayout"]');
      if (revealLayout && document.activeElement !== revealLayout) revealLayout.value = normalizeRevealLayout(view.config.revealLayout);
      const countdownStyle = form.querySelector('[name="countdownStyle"]');
      if (countdownStyle && document.activeElement !== countdownStyle) countdownStyle.value = normalizeCountdownStyle(view.config.countdownStyle);
      const brandLogo = form.querySelector('[name="brandLogoPosition"]');
      if (brandLogo && document.activeElement !== brandLogo) brandLogo.value = normalizeBrandLogoPosition(view.config.brandLogoPosition);
      const metroGlitter = form.querySelector('[name="metroGlitter"]');
      if (metroGlitter && document.activeElement !== metroGlitter) metroGlitter.value = normalizeMetroGlitter(view.config.metroGlitter);
      paintThemeNameFields();
      return;
    }
    const c = view.config;
    form.innerHTML = `
      <div class="brand-line-fields span-2" data-brand-line-host>
        <p class="config-sub">Title lines <span class="config-hint">Standby and score screens. Order, size, spacing and show/hide change the stage at once; words change on Save settings.</span></p>
        <div class="brand-line-list">${BRAND_LINES.map((line) => `
          <div class="brand-line-row" data-brand-line="${line.id}">
            <div class="brand-line-order">
              <button type="button" class="btn btn-ghost brand-btn" data-brand-move="-1" title="Move this line up">▲</button>
              <button type="button" class="btn btn-ghost brand-btn" data-brand-move="1" title="Move this line down">▼</button>
            </div>
            <label class="brand-line-text">${escapeHtml(line.label)}
              <input name="${line.field}" value="${escapeHtml(c[line.field] || "")}" />
            </label>
            <div class="brand-line-size" title="Text size, percent of the designed size">
              <button type="button" class="btn btn-ghost brand-btn" data-brand-size="-1" title="Smaller">A−</button>
              <input type="number" data-brand-size-input min="${BRAND_SIZE_MIN}" max="${BRAND_SIZE_MAX}" step="${BRAND_SIZE_STEP}" aria-label="${escapeHtml(line.label)} size in percent" />
              <span class="brand-unit">%</span>
              <button type="button" class="btn btn-ghost brand-btn" data-brand-size="1" title="Bigger">A+</button>
            </div>
            <label class="config-check brand-line-show"><input type="checkbox" data-brand-visible /> Show</label>
          </div>`).join("")}
        </div>
        <div class="brand-line-foot">
          <div class="brand-line-size" title="Space between the lines, percent of the designed spacing">
            <span class="brand-foot-label">Line spacing</span>
            <button type="button" class="btn btn-ghost brand-btn" data-brand-gap="-1" title="Closer">−</button>
            <input type="number" data-brand-gap-input min="${BRAND_GAP_MIN}" max="${BRAND_GAP_MAX}" step="${BRAND_GAP_STEP}" aria-label="Line spacing in percent" />
            <span class="brand-unit">%</span>
            <button type="button" class="btn btn-ghost brand-btn" data-brand-gap="1" title="Further apart">+</button>
          </div>
          <button type="button" class="btn btn-ghost brand-reset" data-brand-reset>Reset order, sizes &amp; spacing</button>
        </div>
      </div>
      <label>Judges <input name="judgeCount" type="number" min="1" max="8" value="${c.judgeCount}" /></label>
      <div class="stage-font-fields span-2" data-stage-font-host></div>
      <label class="config-check span-2" title="Shows the fest name under the Swamiji portrait on every score screen. Changes the stage at once.">
        <input type="checkbox" name="revealFestCaption"${showRevealFestCaption(c) ? " checked" : ""} />
        Show "${escapeHtml(c.festName || "BGS UTSAV 2026")}" under Swamiji on the score screen
      </label>
      <label class="span-2">Score screen layout
        <select name="revealLayout" title="How the score screen is arranged. Changes the stage at once, even while a score is showing.">
          ${REVEAL_LAYOUTS.map((layout) => `<option value="${layout.id}"${normalizeRevealLayout(c.revealLayout) === layout.id ? " selected" : ""}>${escapeHtml(layout.label)}</option>`).join("")}
        </select>
      </label>
      <label class="span-2">Countdown
        <select name="countdownStyle" title="The countdown's beating heart in the theme's colour or in red, or the previous rings. Changes the stage at once, even mid-countdown.">
          ${COUNTDOWN_STYLES.map((option) => `<option value="${option.id}"${normalizeCountdownStyle(c.countdownStyle) === option.id ? " selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}
        </select>
      </label>
      <label class="span-2">Intro: BGS &amp; SJB logo
        <select name="brandLogoPosition" title="Where the BGS &amp; SJB emblem sits on the team intro's bottom line. Changes the stage at once.">
          ${BRAND_LOGO_POSITIONS.map((option) => `<option value="${option.id}"${normalizeBrandLogoPosition(c.brandLogoPosition) === option.id ? " selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}
        </select>
      </label>
      <label>Retro v/s Metro glitter
        <select name="metroGlitter" title="Background glitter on the RETRO V/S METRO stage. Changes the stage at once.">
          ${METRO_GLITTER_OPTIONS.map((option) => `<option value="${option.id}"${normalizeMetroGlitter(c.metroGlitter) === option.id ? " selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}
        </select>
      </label>
      <div class="theme-name-fields" data-theme-name-host></div>
      <button class="btn btn-primary" type="submit">Save settings</button>`;
    form.dataset.built = "1";
    paintThemeNameFields();
    paintStageFontFields();
    paintBrandLineFields();
    wireBrandLineFields(form);

    // Looks, not show settings: these switch the stage at once.
    form.querySelector("[data-stage-font-host]").addEventListener("change", async (event) => {
      const select = event.target.closest("[data-stage-font]");
      if (!select) return;
      try {
        await backend.updateConfig({ stageFonts: { [select.dataset.stageFont]: select.value } });
        notify("Stage font updated.", "ok");
      } catch (err) {
        notify(err.message);
      }
    });
    form.querySelector('[name="revealFestCaption"]').addEventListener("change", async (event) => {
      try {
        await backend.updateConfig({ revealFestCaption: event.target.checked });
        notify(event.target.checked ? "Fest name shown under Swamiji." : "Fest name hidden under Swamiji.", "ok");
      } catch (err) {
        notify(err.message);
      }
    });

    form.querySelector('[name="revealLayout"]').addEventListener("change", async (event) => {
      try {
        await backend.updateConfig({ revealLayout: event.target.value });
        const chosen = REVEAL_LAYOUTS.find((layout) => layout.id === event.target.value);
        notify(`Score screen: ${chosen ? chosen.label : event.target.value}.`, "ok");
      } catch (err) {
        notify(err.message);
      }
    });

    form.querySelector('[name="countdownStyle"]').addEventListener("change", async (event) => {
      try {
        await backend.updateConfig({ countdownStyle: event.target.value });
        const chosen = COUNTDOWN_STYLES.find((option) => option.id === event.target.value);
        notify(`Countdown: ${chosen ? chosen.label : event.target.value}.`, "ok");
      } catch (err) {
        notify(err.message);
      }
    });

    form.querySelector('[name="brandLogoPosition"]').addEventListener("change", async (event) => {
      try {
        await backend.updateConfig({ brandLogoPosition: event.target.value });
        const chosen = BRAND_LOGO_POSITIONS.find((option) => option.id === event.target.value);
        notify(`Intro: ${chosen ? chosen.label.toLowerCase() : event.target.value}.`, "ok");
      } catch (err) {
        notify(err.message);
      }
    });

    // The glitter style is a look, not a show setting: it switches the stage at once.
    form.querySelector('[name="metroGlitter"]')?.addEventListener("change", async (event) => {
      try {
        await backend.updateConfig({ metroGlitter: event.target.value });
        notify("Retro v/s Metro glitter updated.", "ok");
      } catch (err) {
        notify(err.message);
      }
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      delete data.revealFestCaption;
      for (const key of Object.keys(data)) if (key.startsWith("stageFont:")) delete data[key];
      data.judgeCount = Number(data.judgeCount);
      const themeNames = {};
      for (const input of form.querySelectorAll("[data-theme-name]")) {
        themeNames[input.dataset.themeName] = input.value.trim().slice(0, 80);
      }
      if (Object.keys(themeNames).length) data.themeNames = themeNames;
      try {
        await backend.updateConfig(data);
        notify("Settings saved.", "ok");
      } catch (err) {
        notify(err.message);
      }
    });
  }

  /* One font choice per theme (event type), applied to the stage at once. */
  function paintStageFontFields() {
    const host = root.querySelector(".config-form [data-stage-font-host]");
    if (!host) return;
    const types = [...(view.eventTypes || [])].filter((type) => type.enabled !== false).sort((a, b) => (a.order || 0) - (b.order || 0));
    const rows = types.map((type) => ({ id: type.id, name: eventTypeDisplayName(manifest, view.config, type), font: stageFontFor(view.config, type.id) }));
    const signature = JSON.stringify(rows);
    if (host.dataset.signature === signature) return;
    // Never rebuild under the operator's open menu.
    if (host.contains(document.activeElement)) return;
    host.dataset.signature = signature;
    host.innerHTML = `
      <p class="config-sub">Stage font <span class="config-hint">Bevan is the Teacher's Dance lettering. Changes the stage at once.</span></p>
      <div class="stage-font-grid">${rows.map((row) => `
        <label>${escapeHtml(row.name)}
          <select name="stageFont:${escapeHtml(row.id)}" data-stage-font="${escapeHtml(row.id)}">
            ${STAGE_FONT_OPTIONS.map((option) => `<option value="${option.id}"${row.font === option.id ? " selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}
          </select>
        </label>`).join("")}
      </div>`;
  }

  /** Rows are built once; repaint only reorders them and refreshes numbers not being edited. */
  function paintBrandLineFields() {
    const host = root.querySelector(".config-form [data-brand-line-host]");
    if (!host) return;
    const settings = normalizeBrandLines(view.config.brandLines);
    const list = host.querySelector(".brand-line-list");
    settings.lines.forEach((line, index) => {
      const row = list.querySelector(`[data-brand-line="${line.id}"]`);
      if (!row) return;
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
      const size = row.querySelector("[data-brand-size-input]");
      if (document.activeElement !== size) size.value = line.size;
      const visible = row.querySelector("[data-brand-visible]");
      if (document.activeElement !== visible) visible.checked = line.visible;
      row.classList.toggle("is-hidden-line", !line.visible);
      row.querySelector('[data-brand-move="-1"]').disabled = index === 0;
      row.querySelector('[data-brand-move="1"]').disabled = index === settings.lines.length - 1;
    });
    const gap = host.querySelector("[data-brand-gap-input]");
    if (document.activeElement !== gap) gap.value = settings.gap;
  }

  function wireBrandLineFields(form) {
    const host = form.querySelector("[data-brand-line-host]");
    const clampNum = (value, min, max) => Math.min(max, Math.max(min, Math.round(Number(value) || 0)));
    const save = async (change) => {
      const settings = normalizeBrandLines(view.config.brandLines);
      change(settings);
      try {
        await backend.updateConfig({ brandLines: settings });
      } catch (err) {
        notify(err.message);
      }
    };
    const lineOf = (el) => el.closest("[data-brand-line]")?.dataset.brandLine;
    host.addEventListener("click", (event) => {
      const btn = event.target.closest("button");
      if (!btn) return;
      const id = lineOf(btn);
      if (btn.dataset.brandMove) {
        save((s) => {
          const i = s.lines.findIndex((line) => line.id === id);
          const j = i + Number(btn.dataset.brandMove);
          if (i < 0 || j < 0 || j >= s.lines.length) return;
          [s.lines[i], s.lines[j]] = [s.lines[j], s.lines[i]];
        });
      } else if (btn.dataset.brandSize) {
        save((s) => {
          const line = s.lines.find((l) => l.id === id);
          if (line) line.size = clampNum(line.size + Number(btn.dataset.brandSize) * BRAND_SIZE_STEP, BRAND_SIZE_MIN, BRAND_SIZE_MAX);
        });
      } else if (btn.dataset.brandGap) {
        save((s) => { s.gap = clampNum(s.gap + Number(btn.dataset.brandGap) * BRAND_GAP_STEP, BRAND_GAP_MIN, BRAND_GAP_MAX); });
      } else if (btn.dataset.brandReset !== undefined) {
        save((s) => {
          const fresh = normalizeBrandLines(null);
          s.lines = fresh.lines;
          s.gap = fresh.gap;
        });
      }
    });
    host.addEventListener("change", (event) => {
      const el = event.target;
      const id = lineOf(el);
      if (el.matches("[data-brand-visible]")) {
        save((s) => { const line = s.lines.find((l) => l.id === id); if (line) line.visible = el.checked; });
      } else if (el.matches("[data-brand-size-input]")) {
        const size = clampNum(el.value, BRAND_SIZE_MIN, BRAND_SIZE_MAX);
        el.value = size;
        save((s) => { const line = s.lines.find((l) => l.id === id); if (line) line.size = size; });
      } else if (el.matches("[data-brand-gap-input]")) {
        const gap = clampNum(el.value, BRAND_GAP_MIN, BRAND_GAP_MAX);
        el.value = gap;
        save((s) => { s.gap = gap; });
      }
    });
    // Enter in a number box applies it without submitting the whole settings form.
    host.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target.matches("[data-brand-size-input], [data-brand-gap-input]")) {
        event.preventDefault();
        event.target.blur();
      }
    });
  }

  function paintThemeNameFields() {
    const host = root.querySelector(".config-form [data-theme-name-host]");
    if (!host) return;
    const themes = manifest ? [...manifest.themes].sort((a, b) => a.order - b.order) : [];
    const signature = JSON.stringify(themes.map((theme) => [theme.id, displayThemeName(manifest, view.config, theme.id)]));
    if (host.dataset.signature === signature) return;
    host.dataset.signature = signature;
    host.innerHTML = themes.length
      ? `<p class="config-sub">Theme display names <span class="config-hint">Shown on the stage. Folder names stay unchanged.</span></p>${themes
          .map(
            (theme) => `
              <label>${escapeHtml(theme.name)}
                <input data-theme-name="${theme.id}" value="${escapeHtml(displayThemeName(manifest, view.config, theme.id))}" maxlength="80" />
              </label>`
          )
          .join("")}`
      : `<p class="config-sub">Theme display names load with the audio manifest.</p>`;
  }

  const audioInputs = {
    musicVolume: root.querySelector(".music-volume"),
    musicMuted: root.querySelector(".music-mute"),
    heartbeatVolume: root.querySelector(".heartbeat-volume"),
    heartbeatFocus: root.querySelector(".heartbeat-focus"),
    bangVolume: root.querySelector(".bang-volume"),
    bangMuted: root.querySelector(".bang-mute"),
    applauseVolume: root.querySelector(".applause-volume"),
    applauseMuted: root.querySelector(".applause-mute"),
  };
  let audioTimer = null;
  let pendingAudioPatch = {};

  function pushAudioConfig(patch) {
    const merge = (base, next) => {
      if (!base || typeof base !== "object" || Array.isArray(base)) return next;
      const merged = { ...base };
      for (const [key, value] of Object.entries(next || {})) {
        merged[key] = value && typeof value === "object" && !Array.isArray(value) ? merge(base[key], value) : value;
      }
      return merged;
    };
    pendingAudioPatch = merge(pendingAudioPatch, patch);
    clearTimeout(audioTimer);
    audioTimer = setTimeout(() => {
      const payload = pendingAudioPatch;
      pendingAudioPatch = {};
      backend.updateConfig(payload).catch((err) => notify(err.message));
    }, 200);
  }

  for (const [key, input] of Object.entries(audioInputs)) {
    if (!input) continue;
    if (input.type === "checkbox") {
      input.addEventListener("change", () => pushAudioConfig({ [key]: input.checked }));
    } else {
      input.addEventListener("input", () => pushAudioConfig({ [key]: Number(input.value) }));
    }
  }

  // Applause recording (new / old) and speed (0.8x, 0.9x, 1x): the next applause uses them.
  root.querySelector(".audio-controls").addEventListener("click", (event) => {
    const button = event.target.closest("[data-applause-track], [data-applause-speed]");
    if (!button || button.getAttribute("aria-pressed") === "true") return;
    const patch = button.dataset.applauseTrack !== undefined
      ? { applauseTrack: button.dataset.applauseTrack }
      : { applauseSpeed: Number(button.dataset.applauseSpeed) };
    pushAudioConfig(patch);
    paintAudio();
  });

  // Audio delay: the readout follows the slider at once; the stage gets it with the other audio settings.
  const delayInput = root.querySelector(".audio-delay");
  const delayValue = root.querySelector(".audio-delay-value");
  const paintDelay = (ms) => { delayValue.textContent = `${normalizeAudioDelay(ms)} ms`; };
  delayInput.addEventListener("input", () => {
    paintDelay(delayInput.value);
    pushAudioConfig({ audioDelayMs: normalizeAudioDelay(delayInput.value) });
  });

  // Heartbeat sound: pick one for the stage, or ▶ to hear it here first.
  let listenStop = null;
  let listenRun = 0;
  root.querySelector(".heartbeat-sound-options").addEventListener("click", async (event) => {
    const pick = event.target.closest("[data-heartbeat-sound]");
    if (pick) {
      if (pick.getAttribute("aria-pressed") !== "true") {
        pushAudioConfig({ heartbeatSound: pick.dataset.heartbeatSound });
        paintAudio();
        const chosen = HEARTBEAT_SOUNDS.find((item) => item.id === pick.dataset.heartbeatSound);
        notify(`Heartbeat sound: ${chosen ? chosen.label : pick.dataset.heartbeatSound}. Use Test heartbeat to hear it on the stage.`, "ok");
      }
      return;
    }
    const listen = event.target.closest("[data-heartbeat-listen]");
    if (!listen) return;
    const run = ++listenRun;
    listenStop?.();
    listenStop = null;
    for (const button of root.querySelectorAll("[data-heartbeat-listen]")) button.classList.toggle("is-playing", button === listen);
    try {
      const stop = await playHeartbeatPreview({ beats: 4, soundId: listen.dataset.heartbeatListen });
      if (run !== listenRun) { stop?.(); return; }
      if (!stop) {
        listen.classList.remove("is-playing");
        notify("This device could not play the heartbeat. Check its sound, then try again.");
        return;
      }
      listenStop = stop;
      setTimeout(() => { if (run === listenRun) listen.classList.remove("is-playing"); }, 4100);
    } catch {
      listen.classList.remove("is-playing");
    }
  });

  function paintHeartbeatSound(config) {
    const chosen = normalizeHeartbeatSound(config.heartbeatSound);
    for (const button of root.querySelectorAll("[data-heartbeat-sound]")) {
      const on = button.dataset.heartbeatSound === chosen;
      button.setAttribute("aria-pressed", String(on));
      button.closest(".heartbeat-sound").classList.toggle("is-active", on);
    }
  }

  function paintApplauseChoices(config) {
    const track = normalizeApplauseTrack(config.applauseTrack);
    const speed = normalizeApplauseSpeed(config.applauseSpeed);
    for (const button of root.querySelectorAll("[data-applause-track]")) {
      const on = button.dataset.applauseTrack === track;
      button.setAttribute("aria-pressed", String(on));
      button.classList.toggle("is-active", on);
    }
    for (const button of root.querySelectorAll("[data-applause-speed]")) {
      const on = Number(button.dataset.applauseSpeed) === speed;
      button.setAttribute("aria-pressed", String(on));
      button.classList.toggle("is-active", on);
    }
  }

  // Speaker setup applies on the stage at once, even mid-countdown.
  let pendingSpeakerProfile = null;
  root.querySelector(".speaker-options").addEventListener("click", async (event) => {
    const option = event.target.closest("[data-speaker]");
    if (!option || option.getAttribute("aria-pressed") === "true") return;
    pendingSpeakerProfile = option.dataset.speaker;
    paintSpeakerSetup(pendingSpeakerProfile);
    try {
      await backend.updateConfig({ speakerProfile: option.dataset.speaker });
      const chosen = SPEAKER_PROFILES.find((profile) => profile.id === option.dataset.speaker);
      notify(`Speaker setup: ${chosen ? chosen.label : option.dataset.speaker}. Use Test heartbeat to hear it on the stage.`, "ok");
    } catch (err) {
      notify(err.message);
    } finally {
      pendingSpeakerProfile = null;
      paintAudio();
    }
  });

  function paintSpeakerSetup(active) {
    for (const option of root.querySelectorAll(".speaker-option")) {
      const on = option.dataset.speaker === active;
      option.setAttribute("aria-pressed", String(on));
      option.classList.toggle("is-active", on);
    }
  }

  function paintAudio() {
    const config = (view && view.config) || {};
    paintSpeakerSetup(pendingSpeakerProfile || config.speakerProfile || "standard");
    paintApplauseChoices({ ...config, ...pendingAudioPatch });
    paintHeartbeatSound({ ...config, ...pendingAudioPatch });
    if (document.activeElement !== delayInput) {
      const ms = normalizeAudioDelay(pendingAudioPatch.audioDelayMs ?? config.audioDelayMs);
      delayInput.value = String(ms);
      paintDelay(ms);
    }
    for (const [key, input] of Object.entries(audioInputs)) {
      if (!input) continue;
      if (input.type === "checkbox") {
        input.checked = Boolean(config[key]);
      } else if (document.activeElement !== input) {
        const value = Number(config[key]);
        input.value = Number.isFinite(value) ? value : AUDIO_VOLUME_DEFAULTS[key];
      }
    }
  }

  /* ---------------------------------------------------------- music library */

  let manifest = null;

  async function reloadManifest() {
    manifest = await loadManifest({ force: true });
    return manifest;
  }

  const libraryPanel = createMusicLibraryPanel({
    root,
    backend,
    getView: () => view,
    getManifest: () => manifest,
    notify,
    pushAudioConfig,
    reloadManifest,
    onThemeNameSaved: () => paintOrder(),
  });

  /* -------------------------------------------------------------- paint */

  function paint() {
    if (!view) return;
    const show = view.showState;
    const entry = (view.entries || []).find((e) => e.id === show.entryId);
    const type = entry ? (view.eventTypes || []).find((t) => t.id === entry.eventTypeId) : null;
    const summary = entry ? (view.entrySummaries || {})[entry.id] : null;

    root.querySelector(".head-fest").textContent = view.config.festName || "";
    root.querySelector(".head-brand").textContent = view.config.primaryBrand || "";
    const phase = normalizePhase(show.phase);
    const phaseLabels = { STANDBY: "Standby", INTRO: "Team intro", SCORE_COUNTDOWN: "Score reveal · transition", SCORE_REVEAL: "Score reveal" };
    root.querySelector(".phase-badge").textContent = phaseLabels[phase] || phase;
    root.querySelector(".auto-show-status").textContent = show.autoShow
      ? `Auto Show ${show.paused ? "paused" : "running"} · step ${show.autoShow.step + 1}/4`
      : "Manual / ready";
    root.querySelector(".paused-badge").hidden = !show.paused;
    root.querySelector('[data-act="pause"]').textContent = show.paused ? "Resume" : "Pause";

    const entries = view.entries || [];
    const index = entries.findIndex((e) => e.id === show.entryId);
    const actionContext = {
      paused: show.paused,
      autoShow: show.autoShow,
      standbyMode: show.standbyMode,
      hasEntry: Boolean(entry),
      hasPublishedReveal: Boolean(view.revealedScores?.[show.entryId]),
      countdownDurationMs: COUNTDOWN_DURATION_MS,
      sequenceSeconds: normalizeSequenceSeconds(view.config.sequenceSeconds),
      force: root.querySelector('[data-act="force"]').checked,
      filledCount: summary ? summary.filledCount : 0,
      judgeCount: summary ? summary.judgeCount : (view.judges || []).length,
      allSlotsFilled: summary ? summary.allSlotsFilled : false,
      index,
      hasPreviousEntry: index > 0,
      hasNextEntry: index >= 0 && index < entries.length - 1,
    };
    for (const button of root.querySelectorAll(".transport [data-act]")) {
      if (!Object.values(ACTION).includes(button.dataset.act)) continue;
      const result = resolve(show.phase, button.dataset.act, actionContext);
      button.disabled = !result.ok;
      button.title = result.ok ? "" : result.reason || "";
    }
    const resetHold = root.querySelector("[data-hold]");
    if (resetHold) {
      const result = resolve(show.phase, resetHold.dataset.hold, actionContext);
      resetHold.disabled = !result.ok;
      resetHold.title = result.ok ? "Press and hold for 1.5 s" : result.reason || "";
      if (resetHold.disabled) cancelHold();
    }
    const nextButton = root.querySelector('[data-act="NEXT"]');
    const startButton = root.querySelector('[data-act="START"]');
    nextButton.textContent = show.autoShow ? "Skip current step"
      : phase === PHASE.SCORE_REVEAL ? "Score stays up"
      : phase === PHASE.INTRO ? "Reveal scores"
      : "Team intro";
    startButton.textContent = show.standbyMode === "final" ? "Show complete" : "Team intro";
    const runButton = root.querySelector('[data-act="RUN_AUTO"]');
    // A team that already has a published score replays its show with that same score.
    const replaying = actionContext.hasPublishedReveal && phase === PHASE.STANDBY;
    runButton.classList.toggle("is-replay", replaying);
    runButton.dataset.replay = replaying ? "1" : "";
    paintRunLabel();
    if (replaying && !runButton.disabled) runButton.title = "Runs this team's show again with its published score. No scores change.";
    if (connectionStatus !== "online") {
      runButton.disabled = true;
      runButton.title = "Wait for the show server connection before starting.";
    }

    root.querySelector(".now-card").innerHTML = entry
      ? `
        <div class="now-event">${escapeHtml(type ? [type.icon, eventTypeDisplayName(manifest, view.config, type)].filter(Boolean).join(" ") : entry.eventTypeId)}</div>
        <div class="now-team">${escapeHtml(entry.college || "(no college)")}</div>
        <div class="now-slots">${
          summary
            ? summary.slots.map((s) => `<span class="slot ${s.status}">${escapeHtml(s.label)}: ${s.status === "submitted" ? formatScore(s.value) : "—"}</span>`).join("")
            : ""
        }</div>`
      : `<div class="now-meta">No entry selected.</div>`;

    paintSequence(Boolean(show.autoShow));
    paintOrder();
    paintConfig();
    paintAudio();
    libraryPanel.paint();
    for (const button of root.querySelectorAll('.order-tools button, [data-entry="new"], .entry-form button[type="submit"], [data-entry="delete"], [data-act="reset-all"], .config-form button[type="submit"]')) {
      button.disabled = Boolean(show.autoShow);
    }

    if (scoreEntry) scoreEntry.update(view);
  }

  /* ------------------------------------------------------------- public */

  const modeSelect = root.querySelector(".mode-select");
  modeSelect.innerHTML = BACKEND_MODES.map((m) => `<option value="${m.id}" ${m.id === backend.mode ? "selected" : ""}>${m.label}</option>`).join("");
  if (isLanAccess()) {
    modeSelect.hidden = true;
    modeSelect.title = "Phones on the show network always use the live show server.";
  }

  backend.onStatus((status) => {
    connectionStatus = status;
    if (view && !body.hidden) paint();
    const dot = root.querySelector(".conn-dot");
    const label = root.querySelector(".conn-label");
    if (!dot) return;
    dot.dataset.status = status;
    label.textContent = status;
  });

  // The show server restarted (it forgets sign-ins): back to the PIN screen, with the reason.
  const offAuthLost = backend.onAuthLost?.(() => {
    showGate();
    gateError.hidden = false;
    gateError.textContent = "The show server restarted. Sign in again with the operator PIN.";
  });

  if (backend.isAuthenticated() && backend.getRole() === "operator") showPanel();
  else showGate();

  return {
    render(nextView) {
      view = nextView;
      if (!body.hidden) paint();
    },
    destroy() {
      offAuthLost?.();
      cancelHold();
      clearTimeout(networkTimer);
      clearTimeout(audioTimer);
      clearTimeout(stageAlertTimer);
      if (offStageReport) offStageReport();
      libraryPanel.destroy();
      if (scoreEntry) scoreEntry.destroy();
      root.innerHTML = "";
    },
  };
}
