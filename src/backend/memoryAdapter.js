/**
 * Rehearsal adapter: the whole show in one browser tab, no server and no network.
 *
 * Same surface as the local adapter, and it applies the same pure rules
 * (src/show/stateMachine.js, src/show/scoring.js) so a dry run behaves like the real
 * thing. PINs are rehearsal codes, not credentials — nothing here leaves the device.
 */

import seed from "../../server/seed.json";
import { resolve, PHASE, ACTION, isScoreEntryOpen, normalizeSequenceSeconds, SEQUENCE_OPTIONS, COUNTDOWN_DURATION_MS } from "../show/stateMachine.js";
import { updateShowClock, showAdvanceDelay } from "../show/autoShow.js";
import { parseScore, formatScore, summarizeEntry, buildLeaderboard } from "../show/scoring.js";
import { resolvePackRefs } from "../theme/eventTypeRegistry.js";
import { isRevealLayout, normalizeRevealLayout, REVEAL_LAYOUTS, isBrandLogoPosition, normalizeBrandLogoPosition, BRAND_LOGO_POSITIONS, isCountdownStyle, normalizeCountdownStyle, COUNTDOWN_STYLES } from "../show/revealLayout.js";
import { normalizeAudioConfigPatch, normalizeSpeakerProfileId, normalizeApplauseTrack, normalizeApplauseSpeed, normalizeHeartbeatSound, normalizeAudioDelay, SPEAKER_PROFILE_IDS } from "../show/audioConfig.js";
import { COUNTDOWN_VIDEOS, normalizeCountdownVideo } from "../show/countdownConfig.js";
import { isMetroGlitter, normalizeMetroGlitter, METRO_GLITTER_OPTIONS } from "../theme/metroGlitter.js";
import { isStageFont, normalizeStageFonts } from "../show/stageFonts.js";
import { normalizeBrandLines, brandLinesError } from "../show/brandLines.js";
import { normalizeThemeNames, normalizeMusicLibrary, mergeThemeNames, mergeMusicLibrary } from "../show/musicLibrary.js";

const REHEARSAL_PINS = { operator: "0000", scorer: "1111" };

const CONFIG_KEYS = new Set([
  "festName", "occasion", "appTitle", "primaryBrand", "footerBrand", "judgeCount",
  "scoreScale", "revealMode", "autoAdvance", "footer", "musicVolume", "musicMuted",
  "countdownVideo", "countdownVideoVolume", "heartbeatVolume", "stageTypography",
  "bangVolume", "bangMuted", "applauseVolume", "applauseMuted", "sequenceSeconds", "metroGlitter",
  "speakerProfile", "revealFestCaption", "heartbeatFocus", "applauseTrack", "applauseSpeed", "heartbeatSound", "revealLayout", "brandLogoPosition", "countdownStyle", "audioDelayMs",
]);

const clone = (value) => JSON.parse(JSON.stringify(value));

function seedState() {
  const fresh = clone(seed);
  fresh.config = {
    ...fresh.config,
    stageTypography: fresh.config.stageTypography === "original" ? "original" : "cinematic",
    sequenceSeconds: normalizeSequenceSeconds(fresh.config.sequenceSeconds),
    metroGlitter: normalizeMetroGlitter(fresh.config.metroGlitter),
    stageFonts: normalizeStageFonts(fresh.config.stageFonts),
    revealFestCaption: fresh.config.revealFestCaption !== false,
    revealLayout: normalizeRevealLayout(fresh.config.revealLayout),
    brandLogoPosition: normalizeBrandLogoPosition(fresh.config.brandLogoPosition),
    countdownStyle: normalizeCountdownStyle(fresh.config.countdownStyle),
    brandLines: normalizeBrandLines(fresh.config.brandLines),
    heartbeatFocus: Boolean(fresh.config.heartbeatFocus),
    speakerProfile: normalizeSpeakerProfileId(fresh.config.speakerProfile),
    applauseTrack: normalizeApplauseTrack(fresh.config.applauseTrack),
    applauseSpeed: normalizeApplauseSpeed(fresh.config.applauseSpeed),
    heartbeatSound: normalizeHeartbeatSound(fresh.config.heartbeatSound),
    audioDelayMs: normalizeAudioDelay(fresh.config.audioDelayMs),
    countdownVideo: normalizeCountdownVideo(fresh.config.countdownVideo),
    themeNames: normalizeThemeNames(fresh.config.themeNames),
    musicLibrary: normalizeMusicLibrary(fresh.config.musicLibrary),
  };
  delete fresh.config.countdownMode;
  return { ...fresh, eventTypes: resolvePackRefs(fresh.eventTypes) };
}

export function createMemoryAdapter() {
  let state = seedState();
  let role = "stage";
  let status = "online";
  let lastView = null;

  const viewHandlers = new Set();
  const statusHandlers = new Set();
  const previewHandlers = new Set();
  const stageReportHandlers = new Set();

  const orderedEntries = () => [...state.entries].sort((a, b) => a.order - b.order);
  const activeEntry = () => state.entries.find((e) => e.id === state.showState.entryId) || null;

  /** Department and team-name data stay stored but are never read, shown, or exported:
      the college is the only name the application uses for an entry. */
  const publicEntry = (entry) => {
    const { department, teamName, ...rest } = entry;
    return rest;
  };

  function stageView() {
    return {
      role: "stage",
      config: state.config,
      eventTypes: state.eventTypes,
      entries: orderedEntries().map(publicEntry),
      judges: state.judges.map((j) => ({ id: j.id, slot: j.slot, label: j.label })),
      showState: state.showState,
      revealedScores: state.revealedScores,
      leaderboard: buildLeaderboard(state.revealedScores, state.entries, state.eventTypes),
      serverTime: Date.now(),
    };
  }

  function viewFor(wanted) {
    if (wanted === "operator") {
      return {
        ...stageView(),
        role: "operator",
        scores: state.scores,
        auditLog: state.auditLog.slice(-100).reverse(),
        entrySummaries: Object.fromEntries(
          state.entries.map((entry) => [
            entry.id,
            summarizeEntry({ judges: state.judges, scores: state.scores[entry.id] || {}, scale: state.config.scoreScale }),
          ])
        ),
      };
    }
    if (wanted === "scorer") {
      const entry = activeEntry();
      return {
        role: "scorer",
        config: state.config,
        eventTypes: state.eventTypes,
        judges: state.judges.map((j) => ({ id: j.id, slot: j.slot, label: j.label })),
        showState: state.showState,
        activeEntry: entry ? publicEntry(entry) : null,
        summary: entry
          ? summarizeEntry({ judges: state.judges, scores: state.scores[entry.id] || {}, scale: state.config.scoreScale })
          : null,
        revealedScores: state.revealedScores,
        serverTime: Date.now(),
      };
    }
    return stageView();
  }

  function broadcast(updateShowState = true) {
    if (updateShowState) state.showState.updatedAt = new Date().toISOString();
    lastView = null;
    // Defer so callers see the same async shape as the networked adapter.
    setTimeout(() => {
      const view = viewFor(role);
      lastView = view;
      for (const handler of viewHandlers) handler(view);
    }, 0);
  }

  function audit(actor, action, target, reason = "") {
    state.auditLog.push({ id: `${Date.now()}-${state.auditLog.length}`, ts: new Date().toISOString(), actor, action, target, reason });
  }

  function context() {
    const entries = orderedEntries();
    const entry = activeEntry();
    const index = entries.findIndex((e) => e.id === (entry ? entry.id : state.showState.entryId));
    const summary = summarizeEntry({
      judges: state.judges,
      scores: state.scores[state.showState.entryId] || {},
      scale: state.config.scoreScale,
    });
    return {
      phase: state.showState.phase,
      paused: state.showState.paused,
      standbyMode: state.showState.standbyMode,
      autoShow: state.showState.autoShow,
      hasEntry: Boolean(entry),
      hasPublishedReveal: Boolean(state.revealedScores[state.showState.entryId]),
      countdownDurationMs: activeCountdownDurationMs(),
      sequenceSeconds: normalizeSequenceSeconds(state.config.sequenceSeconds),
      filledCount: summary.filledCount,
      judgeCount: summary.judgeCount,
      allSlotsFilled: summary.allSlotsFilled,
      hasPreviousEntry: index > 0,
      hasNextEntry: index >= 0 && index < entries.length - 1,
      index,
      entries,
    };
  }

  function applyEffects(effects, entryId) {
    for (const effect of effects) {
      if (effect === "clearScores") delete state.scores[entryId];
      if (effect === "lockScores") Object.values(state.scores[entryId] || {}).forEach((r) => { r.locked = true; });
      if (effect === "unlockScores") Object.values(state.scores[entryId] || {}).forEach((r) => { r.locked = false; });
      if (effect === "retractReveal") delete state.revealedScores[entryId];
      if (effect === "replayReveal") state.showState.revealToken = (state.showState.revealToken || 0) + 1;
      if (effect === "publishReveal") {
        const summary = summarizeEntry({ judges: state.judges, scores: state.scores[entryId] || {}, scale: state.config.scoreScale });
        if (summary.total === null) continue;
        state.showState.revealToken = (state.showState.revealToken || 0) + 1;
        state.revealedScores[entryId] = {
          entryId,
          scores: summary.slots.filter((s) => s.status === "submitted").map((s) => ({ judgeId: s.judgeId, label: s.label, value: s.value })),
          total: summary.total,
          totalLabel: summary.totalLabel,
          judgeCount: summary.filledCount,
          revealedAt: new Date().toISOString(),
          revealedBy: "Rehearsal",
          revealToken: state.showState.revealToken,
        };
      }
    }
  }

  const fail = (message) => Promise.reject(new Error(message));

  let autoTimer = null;
  // Countdown films are retired; a manual countdown runs the standard 7 s.
  function activeCountdownDurationMs() {
    return COUNTDOWN_DURATION_MS;
  }
  function scheduleAuto() {
    clearTimeout(autoTimer);
    const delay = showAdvanceDelay(state.showState, activeCountdownDurationMs());
    if (delay === null) return;
    autoTimer = setTimeout(() => {
      if (state.showState.paused) return;
      if (!state.showState.autoShow && state.showState.phase !== PHASE.SCORE_COUNTDOWN) return;
      applyAction(ACTION.NEXT, {}, true);
    }, delay);
  }

  function applyAction(name, opts = {}, automatic = false) {
    const ctx = context();
    const result = resolve(ctx.phase, name, { ...ctx, force: Boolean(opts.force) });
    if (!result.ok) return fail(result.reason);
    const before = { ...state.showState };
    applyEffects(result.effects || [], state.showState.entryId);
    state.showState.phase = result.phase;
    if (result.standbyMode !== undefined) state.showState.standbyMode = result.standbyMode;
    if (result.paused !== undefined) state.showState.paused = result.paused;
    if (result.replay) state.showState.replayToken = (state.showState.replayToken || 0) + 1;
    if (result.entryDelta) {
      const nextIndex = Math.min(Math.max(ctx.index + result.entryDelta, 0), ctx.entries.length - 1);
      if (ctx.entries[nextIndex]) {
        state.showState.index = nextIndex;
        state.showState.entryId = ctx.entries[nextIndex].id;
      }
    }
    const clockTime = automatic && before.autoShow ? before.autoShow.deadlineAt : Date.now();
    updateShowClock(state.showState, before, result, name, clockTime, ctx.countdownDurationMs, ctx.sequenceSeconds);
    scheduleAuto();
    audit("Rehearsal", `show.${name.toLowerCase()}`, state.showState.entryId);
    broadcast();
    return Promise.resolve({ ok: true, showState: state.showState });
  }

  return {
    mode: "rehearsal",

    connect() {
      broadcast();
    },
    disconnect() { clearTimeout(autoTimer); },

    async login(pin) {
      const found = Object.entries(REHEARSAL_PINS).find(([, value]) => value === String(pin).trim());
      if (!found) throw new Error("Rehearsal codes: operator 0000, scorer 1111.");
      role = found[0];
      audit(role, "auth.login", role);
      broadcast();
      return { role, view: viewFor(role) };
    },

    async logout() {
      role = "stage";
      broadcast();
    },

    action(name, opts = {}) {
      if (!Object.values(ACTION).includes(name)) return fail(`Unknown action "${name}".`);
      if (role !== "operator") return fail("Rehearsal mode: sign in with the operator code to drive the show.");

      return applyAction(name, opts);
    },

    submitScore({ entryId, judgeId, value }) {
      if (role === "stage") return fail("Sign in to enter scores.");
      const entry = state.entries.find((e) => e.id === entryId);
      if (!entry) return fail("Unknown entry.");
      if (!state.judges.some((j) => j.id === judgeId)) return fail("Unknown judge slot.");
      if (!isScoreEntryOpen(state.showState)) return fail("Scores can only be entered in Standby or Team intro before Auto Show starts.");
      if (state.revealedScores[entryId]) return fail("Re-open scoring before changing a published result.");
      if (entryId !== state.showState.entryId) return fail("Only the entry currently on stage can be scored.");

      const parsed = parseScore(value, state.config.scoreScale);
      if (!parsed.ok) return fail(parsed.reason);

      const bucket = (state.scores[entryId] ||= {});
      if (bucket[judgeId] && bucket[judgeId].locked) return fail("Score is locked after reveal. Re-open scoring to change it.");

      bucket[judgeId] = { value: parsed.value, status: "submitted", submittedAt: new Date().toISOString(), submittedBy: "Rehearsal", locked: false };
      audit("Rehearsal", "score.submitted", `${entryId}/${judgeId}`);
      broadcast();
      return Promise.resolve({ ok: true });
    },

    reopenScore({ entryId, judgeId }) {
      if (role !== "operator") return fail("Operator only.");
      if (!isScoreEntryOpen(state.showState)) return fail("Scores can only be re-opened in Standby or Team intro before Auto Show starts.");
      if (state.revealedScores[entryId]) return fail("Re-open scoring before changing a published result.");
      if (entryId !== state.showState.entryId) return fail("Only the current entry's scores can be re-opened.");
      const record = (state.scores[entryId] || {})[judgeId];
      if (!record) return fail("No such score.");
      record.locked = false;
      record.status = "pending";
      broadcast();
      return Promise.resolve({ ok: true });
    },

    updateEntries(payload) {
      if (role !== "operator") return fail("Operator only.");
      if (state.showState.autoShow) return fail("Return to Standby before changing the running order.");
      if (payload.op === "create" || payload.op === "update") {
        const college = payload.entry && payload.entry.college;
        if ((payload.op === "create" || college !== undefined) && !String(college || "").trim()) return fail("College is required.");
      }
      if (payload.op === "reorder") {
        payload.ids.forEach((id, i) => {
          const entry = state.entries.find((e) => e.id === id);
          if (entry) entry.order = i + 1;
        });
      } else if (payload.op === "update") {
        const entry = state.entries.find((e) => e.id === payload.entry.id);
        if (entry) {
          const { department, teamName, ...patch } = payload.entry;
          Object.assign(entry, patch);
        }
      } else if (payload.op === "create") {
        const { department, teamName, ...fields } = payload.entry;
        state.entries.push({
          id: `e${Date.now().toString(36)}`,
          order: orderedEntries().length + 1,
          eventTypeId: fields.eventTypeId || state.eventTypes[0].id,
          college: "", logoUrl: null, performers: [], durationSec: null, status: "pending",
          ...fields,
        });
      } else if (payload.op === "select") {
        const entry = state.entries.find((e) => e.id === payload.id);
        if (entry) {
          const entries = orderedEntries();
          state.showState.entryId = entry.id;
          state.showState.index = entries.findIndex((e) => e.id === entry.id);
          state.showState.phase = PHASE.STANDBY;
          state.showState.standbyMode = "between";
          state.showState.paused = false;
          state.showState.countdownStartedAt = null;
          state.showState.countdownPausedAt = null;
          state.showState.countdownDurationMs = null;
          scheduleAuto();
        }
      } else if (payload.op === "delete") {
        state.entries = state.entries.filter((e) => e.id !== payload.id);
        delete state.scores[payload.id];
        delete state.revealedScores[payload.id];
      }
      audit("Rehearsal", `entries.${payload.op}`, payload.id || "running-order");
      broadcast();
      return Promise.resolve({ ok: true });
    },

    updateConfig(patch) {
      if (role !== "operator") return fail("Operator only.");
      if (state.showState.autoShow && ["judgeCount", "scoreScale", "countdownVideo", "sequenceSeconds"].some((key) => Object.hasOwn(patch, key))) {
        return fail("Return to Standby before changing scoring, countdown or sequence-time settings.");
      }
      if (Object.hasOwn(patch || {}, "sequenceSeconds") && !SEQUENCE_OPTIONS.includes(Number(patch.sequenceSeconds))) {
        return fail(`Sequence time must be ${SEQUENCE_OPTIONS.join(", ")} seconds.`);
      }
      if (Object.hasOwn(patch || {}, "stageTypography") && !["cinematic", "original"].includes(patch.stageTypography)) {
        return fail('Stage typography must be "cinematic" or "original".');
      }
      if (Object.hasOwn(patch || {}, "stageFonts")) {
        const fonts = patch.stageFonts;
        if (!fonts || typeof fonts !== "object" || Array.isArray(fonts) || Object.values(fonts).some((font) => !isStageFont(font))) {
          return fail('Stage font must be "bevan" or "theme" for each theme.');
        }
      }
      if (Object.hasOwn(patch || {}, "countdownStyle") && !isCountdownStyle(patch.countdownStyle)) {
        return fail(`Countdown look must be ${COUNTDOWN_STYLES.map((option) => `"${option.id}"`).join(", ")}.`);
      }
      if (Object.hasOwn(patch || {}, "brandLogoPosition") && !isBrandLogoPosition(patch.brandLogoPosition)) {
        return fail(`Logo position must be ${BRAND_LOGO_POSITIONS.map((option) => `"${option.id}"`).join(" or ")}.`);
      }
      if (Object.hasOwn(patch || {}, "revealLayout") && !isRevealLayout(patch.revealLayout)) {
        return fail(`Score screen layout must be ${REVEAL_LAYOUTS.map((layout) => `"${layout.id}"`).join(" or ")}.`);
      }
      if (Object.hasOwn(patch || {}, "revealFestCaption") && typeof patch.revealFestCaption !== "boolean") {
        return fail("The score screen caption setting must be on or off.");
      }
      if (Object.hasOwn(patch || {}, "brandLines") && brandLinesError(patch.brandLines)) {
        return fail(brandLinesError(patch.brandLines));
      }
      if (Object.hasOwn(patch || {}, "metroGlitter") && !isMetroGlitter(patch.metroGlitter)) {
        return fail(`Retro v/s Metro glitter must be ${METRO_GLITTER_OPTIONS.map((option) => option.id).join(", ")}.`);
      }
      if (Object.hasOwn(patch || {}, "speakerProfile") && !SPEAKER_PROFILE_IDS.includes(patch.speakerProfile)) {
        return fail(`Speaker setup must be ${SPEAKER_PROFILE_IDS.map((id) => `"${id}"`).join(" or ")}.`);
      }
      if (Object.hasOwn(patch || {}, "countdownVideo") && !COUNTDOWN_VIDEOS.some((video) => video.id === patch.countdownVideo)) {
        return fail('Countdown video must be "video-1" or "video-2".');
      }
      const next = {};
      for (const [key, value] of Object.entries(patch || {})) {
        if (CONFIG_KEYS.has(key)) next[key] = value;
      }
      Object.assign(state.config, next);
      state.config.sequenceSeconds = normalizeSequenceSeconds(state.config.sequenceSeconds);
      if (patch.stageFonts !== undefined) state.config.stageFonts = normalizeStageFonts({ ...state.config.stageFonts, ...patch.stageFonts });
      if (patch.brandLines !== undefined) state.config.brandLines = normalizeBrandLines(patch.brandLines);
      if (patch.themeNames !== undefined) state.config.themeNames = mergeThemeNames(state.config.themeNames, patch.themeNames);
      if (patch.musicLibrary !== undefined) state.config.musicLibrary = mergeMusicLibrary(state.config.musicLibrary, patch.musicLibrary);
      normalizeAudioConfigPatch(state.config, next);
      if (Number.isFinite(Number(patch.judgeCount))) {
        const wanted = Math.min(Math.max(Number(patch.judgeCount), 1), 8);
        state.config.judgeCount = wanted;
        state.judges = Array.from({ length: wanted }, (_, i) => ({ id: `j${i + 1}`, slot: i + 1, label: `Judge ${i + 1}`, active: true }));
        const keep = new Set(state.judges.map((j) => j.id));
        for (const bucket of Object.values(state.scores)) {
          for (const judgeId of Object.keys(bucket)) {
            if (!keep.has(judgeId)) delete bucket[judgeId];
          }
        }
        for (const [entryId, reveal] of Object.entries(state.revealedScores)) {
          const kept = reveal.scores.filter((s) => keep.has(s.judgeId));
          if (kept.length === reveal.scores.length) continue;
          if (!kept.length) {
            delete state.revealedScores[entryId];
            continue;
          }
          const total = kept.reduce((sum, s) => sum + s.value, 0);
          reveal.scores = kept;
          reveal.judgeCount = kept.length;
          reveal.total = total;
          reveal.totalLabel = formatScore(total);
        }
      }
      audit("Rehearsal", "config.updated", "config");
      // Video selection is presentation-only: leave the running show's state and clock untouched.
      broadcast(!Object.hasOwn(patch, "countdownVideo"));
      return Promise.resolve({ ok: true });
    },

    resetShow(scope) {
      if (role !== "operator") return fail("Operator only.");
      if (state.showState.autoShow) return fail("Return to Standby before resetting the show.");
      clearTimeout(autoTimer);
      if (scope === "all") state = seedState();
      else {
        state.showState = clone(seed).showState;
        state.scores = {};
        state.revealedScores = {};
      }
      broadcast();
      return Promise.resolve({ ok: true });
    },

    exportCsvUrl: () => null,
    backupUrl: () => null,
    soundCheck: (cue) => {
      if (!["bang", "applause", "heartbeat"].includes(cue)) return fail(`Unknown sound check cue "${cue}".`);
      if (role !== "operator") return fail("Operator only.");
      return Promise.resolve({ ok: true, stageClients: 0 });
    },
    preview(payload) {
      if (role !== "operator") return fail("Operator only.");
      const event = payload || {};
      setTimeout(() => { for (const handler of previewHandlers) handler(event); }, 0);
      return Promise.resolve({ ok: true, stageClients: 0 });
    },
    reportStage(payload) {
      if (!payload || !["warning", "audio"].includes(payload.type)) return fail("Unknown stage report type.");
      setTimeout(() => { for (const handler of stageReportHandlers) handler(payload); }, 0);
      return Promise.resolve({ ok: true });
    },
    onSoundCheck: () => () => {},
    onPreview(handler) {
      previewHandlers.add(handler);
      return () => previewHandlers.delete(handler);
    },
    onStageReport(handler) {
      stageReportHandlers.add(handler);
      return () => stageReportHandlers.delete(handler);
    },

    onView(handler) {
      viewHandlers.add(handler);
      if (lastView) handler(lastView);
      return () => viewHandlers.delete(handler);
    },
    onStatus(handler) {
      statusHandlers.add(handler);
      handler(status);
      return () => statusHandlers.delete(handler);
    },

    getStatus: () => status,
    getLastView: () => lastView,
    getRole: () => role,
    isAuthenticated: () => role !== "stage",
  };
}
