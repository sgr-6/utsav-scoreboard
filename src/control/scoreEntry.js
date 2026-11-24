/**
 * Score entry grid, shared by /control and /judge.
 *
 * One click on Enter, or the Enter key in the score box, saves the score straight away and
 * moves focus to the next judge's box. Submitted scores lock; re-opening unlocks one slot.
 */

import { formatScore } from "../show/scoring.js";
import { isScoreEntryOpen } from "../show/stateMachine.js";

export function createScoreEntry({ container, backend, getRole, large = false }) {
  let view = null;
  let builtFor = "";
  // After a save, the repaint focuses the next empty score box so the operator can keep typing.
  let focusNextInput = false;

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
        let saving = false;
        const save = async () => {
          if (saving || button.disabled) return;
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

          saving = true;
          button.disabled = true;
          focusNextInput = true;
          try {
            await backend.submitScore({ entryId: id, judgeId, value });
          } catch (err) {
            focusNextInput = false;
            saving = false;
            button.disabled = false;
            flash(slot, err.message);
          }
        };

        button.addEventListener("click", save);
        input?.addEventListener("keydown", (event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          save();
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
        focusNextInput = false;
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
      const replacement = typed ? container.querySelector(`[data-judge="${typed.judge}"] .se-input`) : null;
      if (replacement) {
        replacement.value = typed.value;
        replacement.focus();
      } else if (focusNextInput) {
        const next = container.querySelector(".se-input:not(:disabled)");
        if (next) {
          focusNextInput = false;
          next.focus();
        }
      }
    },
    destroy() {
      container.innerHTML = "";
    },
  };
}
