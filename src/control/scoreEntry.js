/**
 * Score entry grid, shared by /control and /judge.
 *
 * Two-click confirm instead of a blocking dialog: the button becomes "Confirm 87?" and
 * only then writes. Submitted scores lock; re-opening unlocks one slot immediately.
 */

import { formatScore } from "../show/scoring.js";
import { isScoreEntryOpen } from "../show/stateMachine.js";

export function createScoreEntry({ container, backend, getRole, large = false }) {
  let view = null;
  let pendingJudge = null;
  let builtFor = "";

  function entryId() {
    if (!view) return null;
    return view.activeEntry ? view.activeEntry.id : view.showState.entryId;
  }

  function summaryFor(id) {
    if (!view) return null;
    if (view.entrySummaries && view.entrySummaries[id]) return view.entrySummaries[id];
    if (view.summary && entryId() === id) return view.summary;
    return null;
  }

  function paint() {
    // A repaint rebuilds the buttons, so any half-finished confirm must be redone.
    pendingJudge = null;
    const id = entryId();
    if (!id) {
      container.innerHTML = `<p class="se-empty">No entry selected.</p>`;
      return;
    }

    const summary = summaryFor(id);
    const judges = view.judges || [];
    const scale = (view.config && view.config.scoreScale) || { min: 0, max: 100, decimals: 0 };
    const isOperator = getRole() === "operator";
    const canScore = Boolean(view.showState && isScoreEntryOpen(view.showState) && !view.revealedScores?.[id]);

    container.innerHTML = `
      <div class="se-grid ${large ? "se-grid-large" : ""}">
        ${judges
          .map((judge) => {
            const slot = summary ? summary.slots.find((s) => s.judgeId === judge.id) : null;
            const submitted = slot && slot.status === "submitted";
            const record = (view.scores && view.scores[id] && view.scores[id][judge.id]) || null;
            const locked = Boolean(record && record.locked);

            return `
              <div class="se-slot ${submitted ? "is-submitted" : ""} ${locked ? "is-locked" : ""}" data-judge="${judge.id}">
                <div class="se-slot-head">
                  <span class="se-judge">${judge.label}</span>
                  <span class="se-status">${locked ? "Locked" : submitted ? "Submitted" : "Pending"}</span>
                </div>

                ${
                  submitted
                    ? `<div class="se-value">${formatScore(slot.value)}</div>`
                    : `<input class="se-input" type="number" inputmode="decimal" min="${scale.min}" max="${scale.max}"
                        step="${scale.decimals ? 0.5 : 1}" placeholder="${scale.min}–${scale.max}" aria-label="${judge.label} score"
                        ${canScore ? "" : "disabled"} />`
                }

                <div class="se-actions">
                  ${
                    submitted
                      ? isOperator
                        ? `<button type="button" class="btn btn-ghost" data-act="reopen"
                            ${canScore ? "" : `disabled title="Return to Standby and re-open scoring before editing."`}>Re-open</button>`
                        : ""
                      : `<button type="button" class="btn btn-primary" data-act="save"
                          ${canScore ? "" : `disabled title="Enter scores in Standby or Team intro, before starting Auto Show."`}>Enter</button>`
                  }
                </div>
              </div>`;
          })
          .join("")}
      </div>
      <div class="se-summary">
        <span>Entered: ${summary ? summary.filledCount : 0} / ${judges.length}</span>
        ${
          summary && summary.allSlotsFilled
            ? `<span class="se-ready">All judges in</span>`
            : canScore
              ? `<span class="se-waiting">Waiting</span>`
              : `<span class="se-waiting">Return to Standby before editing scores</span>`
        }
      </div>`;

    bind(id, scale);
  }

  function bind(id, scale) {
    for (const slot of container.querySelectorAll(".se-slot")) {
      const judgeId = slot.dataset.judge;
      const input = slot.querySelector(".se-input");
      const button = slot.querySelector("[data-act]");
      if (!button) continue;

      if (button.dataset.act === "save") {
        input?.addEventListener("input", () => {
          if (pendingJudge === judgeId) {
            pendingJudge = null;
            button.textContent = "Enter";
            button.classList.remove("is-confirming");
          }
        });

        button.addEventListener("click", async () => {
          const raw = input ? input.value : "";
          const value = Number(raw);

          if (raw === "" || !Number.isFinite(value)) {
            flash(slot, "Enter a number first.");
            return;
          }
          if (value < scale.min || value > scale.max) {
            flash(slot, `Must be ${scale.min}–${scale.max}.`);
            return;
          }

          if (pendingJudge !== judgeId) {
            for (const other of container.querySelectorAll('[data-act="save"].is-confirming')) {
              other.textContent = "Enter";
              other.classList.remove("is-confirming");
            }
            pendingJudge = judgeId;
            button.textContent = `Confirm ${formatScore(value)}?`;
            button.classList.add("is-confirming");
            return;
          }

          pendingJudge = null;
          button.disabled = true;
          try {
            await backend.submitScore({ entryId: id, judgeId, value });
          } catch (err) {
            button.disabled = false;
            flash(slot, err.message);
          }
        });
      }

      if (button.dataset.act === "reopen") {
        button.addEventListener("click", async () => {
          try {
            await backend.reopenScore({ entryId: id, judgeId });
          } catch (err) {
            flash(slot, err.message);
          }
        });
      }
    }
  }

  function flash(slot, message) {
    const note = document.createElement("div");
    note.className = "se-error";
    note.textContent = message;
    slot.appendChild(note);
    setTimeout(() => note.remove(), 2600);
  }

  return {
    update(nextView) {
      const previous = view;
      view = nextView;
      // Rebuild only when the entry or the panel size changes, so typing is never interrupted.
      const signature = `${entryId()}:${(nextView.judges || []).length}:${large}`;
      if (signature !== builtFor || !previous) {
        builtFor = signature;
        pendingJudge = null;
        paint();
        return;
      }
      // In place: refresh statuses without touching a focused input.
      const focused = container.querySelector(":focus");
      const typed =
        focused && focused.classList && focused.classList.contains("se-input")
          ? { judge: focused.closest(".se-slot")?.dataset.judge, value: focused.value }
          : null;
      paint();
      if (typed) {
        const replacement = container.querySelector(`[data-judge="${typed.judge}"] .se-input`);
        if (replacement) {
          replacement.value = typed.value;
          replacement.focus();
        }
      }
    },
    destroy() {
      container.innerHTML = "";
    },
  };
}
