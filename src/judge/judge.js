/**
 * /judge — score entry surface for a separate device (phone/tablet/laptop).
 *
 * Shows only the entry currently on stage and the score form. Never the running order,
 * never another judge's numbers, and it is never rendered on the projector.
 */

import { createScoreEntry } from "../control/scoreEntry.js";
import { formatScore } from "../show/scoring.js";
import { loadManifest, eventTypeDisplayName } from "../show/musicLibrary.js";
import { escapeHtml } from "../util/html.js";

export function createJudge({ root, backend }) {
  let view = null;
  let manifest = null;
  let scoreEntry = null;

  root.innerHTML = `
    <div class="scorer">
      <div class="gate" hidden>
        <form class="gate-card">
          <h1 class="gate-title">Score entry</h1>
          <p class="gate-hint">Enter the scorer PIN from the show server. Connect this phone to the show laptop's hotspot; no internet is needed.</p>
          <input class="gate-input" type="password" inputmode="numeric" autocomplete="current-password" placeholder="PIN" />
          <button class="btn btn-primary" type="submit">Sign in</button>
          <div class="gate-error" hidden></div>
        </form>
      </div>

      <div class="scorer-body" hidden>
        <header class="scorer-head">
          <div>
            <div class="scorer-fest"></div>
            <div class="scorer-phase"></div>
          </div>
          <div class="head-state">
            <span class="conn-dot" title="Connection"></span>
            <span class="conn-label">connecting</span>
            <span class="offline-badge">OFFLINE LAN</span>
            <button class="btn btn-ghost" data-act="logout">Sign out</button>
          </div>
        </header>

        <section class="scorer-now"></section>
        <section class="scorer-form"></section>
        <p class="scorer-note">Scores stay hidden from the stage screen until the operator reveals them.</p>
      </div>
    </div>`;

  const gate = root.querySelector(".gate");
  const gateForm = root.querySelector(".gate-card");
  const gateInput = root.querySelector(".gate-input");
  const gateError = root.querySelector(".gate-error");
  const body = root.querySelector(".scorer-body");

  function showForm() {
    gate.hidden = true;
    body.hidden = false;
    if (!scoreEntry) {
      scoreEntry = createScoreEntry({
        container: root.querySelector(".scorer-form"),
        backend,
        getRole: () => backend.getRole(),
        large: true,
      });
    }
    if (view) paint();
  }

  gateForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await backend.login(gateInput.value.trim());
      gateInput.value = "";
      showForm();
    } catch (err) {
      gateError.hidden = false;
      gateError.textContent = err.message;
    }
  });

  root.querySelector('[data-act="logout"]').addEventListener("click", async () => {
    await backend.logout();
    if (scoreEntry) scoreEntry.destroy();
    scoreEntry = null;
    body.hidden = true;
    gate.hidden = false;
    setTimeout(() => gateInput.focus(), 50);
  });

  function paint() {
    const entry = view.activeEntry || (view.entries || []).find((e) => e.id === view.showState.entryId);
    const type = entry ? (view.eventTypes || []).find((t) => t.id === entry.eventTypeId) : null;

    root.querySelector(".scorer-fest").textContent = view.config.festName || "";
    root.querySelector(".scorer-phase").textContent = (view.showState.phase || "").replace(/_/g, " ");

    root.querySelector(".scorer-now").innerHTML = entry
      ? `
        <div class="now-event">${escapeHtml(type ? [type.icon, eventTypeDisplayName(manifest, view.config, type)].filter(Boolean).join(" ") : "")}</div>
        <div class="now-team">${escapeHtml(entry.college || "")}</div>
        ${
          view.summary && view.summary.total !== null
            ? `<div class="now-total">Entered total ${formatScore(view.summary.total)}</div>`
            : ""
        }`
      : `<div class="now-meta">Waiting for the next performance…</div>`;

    if (scoreEntry) scoreEntry.update(view);
  }

  backend.onStatus((status) => {
    const dot = root.querySelector(".conn-dot");
    const label = root.querySelector(".conn-label");
    if (!dot) return;
    dot.dataset.status = status;
    label.textContent = status;
  });

  loadManifest().then((loaded) => {
    if (!loaded) return;
    manifest = loaded;
    if (view && !body.hidden) paint();
  });

  // The show server restarted (it forgets sign-ins): back to the PIN screen, with the reason.
  const offAuthLost = backend.onAuthLost?.(() => {
    if (scoreEntry) scoreEntry.destroy();
    scoreEntry = null;
    body.hidden = true;
    gate.hidden = false;
    gateError.hidden = false;
    gateError.textContent = "The show server restarted. Sign in again with the PIN.";
  });

  if (backend.isAuthenticated()) {
    showForm();
  } else {
    gate.hidden = false;
    body.hidden = true;
  }

  return {
    render(nextView) {
      view = nextView;
      if (!body.hidden) paint();
    },
    destroy() {
      offAuthLost?.();
      if (scoreEntry) scoreEntry.destroy();
      root.innerHTML = "";
    },
  };
}
