/**
 * Local show server: static hosting + REST + SSE.
 *
 * This process is the authority for the show. It owns the phase machine, validates
 * score ranges, computes the total and publishes reveals — so no score reaches the
 * projector's browser before the operator reveals it, and no client can invent a phase.
 *
 * Zero dependencies (node:http + SSE) so it runs on the operator laptop as-is.
 */

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import { resolve, PHASE, ACTION, isScoreEntryOpen, normalizeSequenceSeconds, SEQUENCE_OPTIONS, COUNTDOWN_DURATION_MS } from "../src/show/stateMachine.js";
import { isMetroGlitter, normalizeMetroGlitter, METRO_GLITTER_OPTIONS } from "../src/theme/metroGlitter.js";
import { isStageFont, normalizeStageFonts } from "../src/show/stageFonts.js";
import { normalizeBrandLines, brandLinesError } from "../src/show/brandLines.js";
import { updateShowClock, showAdvanceDelay, recoverShowClock } from "../src/show/autoShow.js";
import { parseScore, computeTotal, summarizeEntry, buildLeaderboard, formatScore } from "../src/show/scoring.js";
import { resolvePackRefs, mergeEventTypeDefaults } from "../src/theme/eventTypeRegistry.js";
import { phoneAddresses } from "../src/show/network.js";
import { isRevealLayout, normalizeRevealLayout, REVEAL_LAYOUTS, isBrandLogoPosition, normalizeBrandLogoPosition, BRAND_LOGO_POSITIONS, isCountdownStyle, normalizeCountdownStyle, COUNTDOWN_STYLES } from "../src/show/revealLayout.js";
import { normalizeAudioConfigPatch, normalizeSpeakerProfileId, normalizeApplauseTrack, normalizeApplauseSpeed, normalizeHeartbeatSound, normalizeAudioDelay, SPEAKER_PROFILE_IDS } from "../src/show/audioConfig.js";
import { COUNTDOWN_VIDEOS, normalizeCountdownVideo } from "../src/show/countdownConfig.js";
import { normalizeThemeNames, normalizeMusicLibrary, mergeThemeNames, mergeMusicLibrary } from "../src/show/musicLibrary.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const DATA_FILE = path.join(__dirname, ".show-data.json");
const SECRETS_FILE = path.join(__dirname, ".show-secrets.json");
const SEED_FILE = path.join(__dirname, "seed.json");
const SNAPSHOT_DIR = path.join(__dirname, ".show-snapshots");
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const SNAPSHOT_KEEP = 72;


const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".mpeg": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

const SHOW_LAN_INTERFACE = process.env.SHOW_LAN_INTERFACE?.trim() || "";

/* Read fresh on every call, so turning the hotspot on or off needs no server restart. */
function lanAddresses() {
  return phoneAddresses(os.networkInterfaces(), SHOW_LAN_INTERFACE);
}

function activePort() {
  const address = server.address();
  return address && typeof address === "object" ? address.port : PORT;
}

function urlFor(host, route) {
  return `http://${host}:${activePort()}${route}`;
}

function networkInfo() {
  const found = lanAddresses();
  const addresses = found.map((entry) => entry.address);
  const urls = {
    operator: urlFor("localhost", "/#/control"),
    stage: urlFor("localhost", "/#/stage"),
    judge: urlFor("localhost", "/#/judge"),
  };
  const phoneUrls = found.map(({ address, kind }) => ({
    address,
    kind,
    operator: urlFor(address, "/#/control"),
    stage: urlFor(address, "/#/stage"),
    judge: urlFor(address, "/#/judge"),
  }));
  const lanReachable = HOST === "0.0.0.0" || HOST === "::" || addresses.includes(HOST);

  return {
    ok: true,
    port: activePort(),
    bindHost: HOST,
    internetRequired: false,
    lanReachable,
    addresses,
    urls,
    phoneUrls,
    warning: !addresses.length
      ? "No hotspot or Wi-Fi address found. Turn on the laptop's Mobile Hotspot (or join the show Wi-Fi). This panel updates by itself within a few seconds."
      : lanReachable
        ? null
        : "This server is not listening on the LAN interface. Restart it with HOST=0.0.0.0.",
  };
}

/* ------------------------------------------------------------------ state */

function loadSeed() {
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, "utf8"));
  seed.config = normalizeConfig(seed.config, seed.config);
  return { ...seed, eventTypes: resolvePackRefs(seed.eventTypes) };
}

/** Current config wins, but new library fields always arrive normalized. */
function normalizeConfig(base, current) {
  const config = { ...base, ...(current || {}) };
  config.stageTypography = config.stageTypography === "original" ? "original" : "cinematic";
  config.sequenceSeconds = normalizeSequenceSeconds(config.sequenceSeconds);
  config.metroGlitter = normalizeMetroGlitter(config.metroGlitter);
  config.stageFonts = normalizeStageFonts(current?.stageFonts);
  config.revealFestCaption = current?.revealFestCaption !== false;
  config.revealLayout = normalizeRevealLayout(current?.revealLayout);
  config.brandLogoPosition = normalizeBrandLogoPosition(current?.brandLogoPosition);
  config.countdownStyle = normalizeCountdownStyle(current?.countdownStyle);
  config.brandLines = normalizeBrandLines(current?.brandLines);
  config.heartbeatFocus = Boolean(current?.heartbeatFocus);
  config.speakerProfile = normalizeSpeakerProfileId(config.speakerProfile);
  config.applauseTrack = normalizeApplauseTrack(config.applauseTrack);
  config.applauseSpeed = normalizeApplauseSpeed(config.applauseSpeed);
  config.heartbeatSound = normalizeHeartbeatSound(config.heartbeatSound);
  config.audioDelayMs = normalizeAudioDelay(config.audioDelayMs);
  config.countdownVideo = normalizeCountdownVideo(current?.countdownVideo);
  // Per-category countdown films are retired (24 Nov 2026): every countdown is drawn live.
  delete config.countdownVideos;
  delete config.countdownMode;
  config.themeNames = normalizeThemeNames(current && current.themeNames);
  config.musicLibrary = normalizeMusicLibrary(current && current.musicLibrary);
  return config;
}

/** Reconcile event types in memory; normal persistence saves the migration on the next edit. */
function reconcileEventTypes(savedTypes, seedTypes, entries) {
  const types = resolvePackRefs(mergeEventTypeDefaults(savedTypes, seedTypes, entries));
  for (const type of types) {
    if (!["drama", "singing", "fashion-show"].includes(type.id)) continue;
    const count = entries.filter((entry) => entry.eventTypeId === type.id).length;
    console.warn(`[show] Retaining legacy event type "${type.id}": ${count} saved entr${count === 1 ? "y references" : "ies reference"} it. Owner approval is required before changing these entries or retiring this type.`);
  }
  return types;
}

/* An unreadable live file is never overwritten: it is renamed aside for manual recovery,
   and the show resumes from the newest readable snapshot (at most five minutes old).
   Only with no readable snapshot does the server fall back to the seed. */
function loadState() {
  if (!fs.existsSync(DATA_FILE)) return { state: loadSeed(), recovered: false };
  try {
    return { state: hydrateState(JSON.parse(fs.readFileSync(DATA_FILE, "utf8"))), recovered: false };
  } catch (err) {
    const kept = `${DATA_FILE}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    try {
      fs.renameSync(DATA_FILE, kept);
    } catch {
      // If it can't be moved (locked on Windows), a copy still preserves it. If even that
      // fails the server stops here rather than ever writing over the only copy.
      fs.copyFileSync(DATA_FILE, kept);
    }
    console.error("");
    console.error(`  !!! Saved show data was unreadable (${err.message}).`);
    console.error(`  !!! The damaged file was kept, untouched, at: ${kept}`);
    const snapshot = newestReadableSnapshot();
    if (snapshot) {
      console.error(`  !!! Show restored from snapshot ${snapshot.file} (taken ${snapshot.exportedAt}).`);
      console.error("  !!! Check the latest scores in the operator panel before continuing.");
      console.error("");
      return { state: snapshot.state, recovered: true };
    }
    console.error("  !!! No readable snapshot was found; starting from the seed show.");
    console.error("");
    return { state: loadSeed(), recovered: true };
  }
}

function newestReadableSnapshot() {
  let files = [];
  try {
    files = fs.readdirSync(SNAPSHOT_DIR).filter((name) => /^show-.*\.json$/.test(name)).sort().reverse();
  } catch {
    return null;
  }
  for (const name of files) {
    const file = path.join(SNAPSHOT_DIR, name);
    try {
      const payload = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!payload || !payload.state || typeof payload.state !== "object") continue;
      return { file, exportedAt: payload.exportedAt || "unknown time", state: hydrateState(payload.state) };
    } catch {
      // A snapshot cut short by a crash is skipped; the next older one is tried.
    }
  }
  return null;
}

/* Retro Metro is now "Retro v/s Metro" (owner, 26 Nov 2026, from the official programme). A saved
   show still holding the old name gets the new one; any other name the operator set is kept. */
export const RETRO_OLD_NAME = "RETRO METRO";
export const RETRO_NEW_NAME = "RETRO V/S METRO";
/* No peacock on Semi Classical (owner, 26 Nov 2026: "remove the peacock logo on semiclassical
   everywhere"): a saved show still holding it loses it on load. */
const SEMI_CLASSICAL_OLD_ICON = "🦚";
function removeSemiClassicalPeacock(state) {
  for (const type of state.eventTypes || []) {
    if (type.id === "classical-dance" && type.icon === SEMI_CLASSICAL_OLD_ICON) delete type.icon;
  }
}

function upgradeRetroName(state) {
  const names = state.config && state.config.themeNames;
  if (names && String(names.retrometro || "").trim().toUpperCase() === RETRO_OLD_NAME) names.retrometro = RETRO_NEW_NAME;
  for (const type of state.eventTypes || []) {
    if (type.id === "retro-metro-dance" && String(type.label || "").trim().toUpperCase() === RETRO_OLD_NAME) type.label = RETRO_NEW_NAME;
  }
}

function hydrateState(saved) {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw new Error("not a saved show object");
  for (const reveal of Object.values(saved.revealedScores || {})) {
    const { total, count } = computeTotal(reveal.scores.map((score) => score.value));
    reveal.total = total;
    reveal.totalLabel = formatScore(total);
    reveal.judgeCount = count;
    delete reveal.average;
    delete reveal.averageLabel;
  }
  const seed = loadSeed();
  const state = {
    ...seed,
    ...saved,
    config: normalizeConfig(seed.config, saved.config),
    eventTypes: reconcileEventTypes(saved.eventTypes || [], seed.eventTypes, saved.entries || []),
  };
  upgradeRetroName(state);
  removeSemiClassicalPeacock(state);
  const known = new Set(state.eventTypes.map((type) => type.id));
  const orphaned = (state.entries || []).filter((entry) => !known.has(entry.eventTypeId));
  if (orphaned.length) {
    console.warn(`[show] ${orphaned.length} entr${orphaned.length === 1 ? "y" : "ies"} reference an event type that is no longer configured.`);
  }
  return state;
}

const loaded = loadState();
let state = loaded.state;
recoverShowClock(state.showState);
let saveTimer = null;
let saving = false;
let saveAgain = false;

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveState, 150);
}

/* Write a complete copy beside the live file, flush it to disk, then swap it in with a
   rename, so a crash or power cut mid-save leaves either the old or the new show intact,
   never a truncated file. Saves run one at a time so an older write can't land last. */
async function writeStateFile() {
  const tmp = `${DATA_FILE}.tmp`;
  const handle = await fs.promises.open(tmp, "w");
  try {
    await handle.writeFile(JSON.stringify(state, null, 2));
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fs.promises.rename(tmp, DATA_FILE);
  } catch (err) {
    // Windows refuses the swap while another program (antivirus, backup, an editor) holds
    // the live file open; a plain copy still saves the show rather than dropping the change.
    if (!["EPERM", "EACCES", "EBUSY"].includes(err.code)) throw err;
    await fs.promises.copyFile(tmp, DATA_FILE);
    await fs.promises.rm(tmp, { force: true });
  }
}

async function saveState() {
  if (saving) {
    saveAgain = true;
    return;
  }
  saving = true;
  try {
    await writeStateFile();
  } catch (err) {
    console.warn("[show] Could not persist state:", err.message);
  } finally {
    saving = false;
    if (saveAgain) {
      saveAgain = false;
      saveState();
    }
  }
}

// A recovered or replaced show is written straight away, so a second restart reads it
// back instead of finding no live file.
if (loaded.recovered) persist();

/* Timestamped restore points beside the live data. They are read back automatically only
   when the live file is unreadable at startup (see loadState); otherwise the operator
   restores by hand. */
function backupPayload() {
  return { app: "BGS UTSAV 2026", exportedAt: new Date().toISOString(), state };
}

function pruneSnapshots() {
  const files = fs.readdirSync(SNAPSHOT_DIR).filter((name) => /^show-.*\.json$/.test(name)).sort();
  for (const stale of files.slice(0, Math.max(0, files.length - SNAPSHOT_KEEP))) {
    try {
      fs.unlinkSync(path.join(SNAPSHOT_DIR, stale));
    } catch (err) {
      console.warn("[show] Could not prune old snapshot:", err.message);
    }
  }
}

function writeSnapshot() {
  try {
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.writeFileSync(path.join(SNAPSHOT_DIR, `show-${stamp}.json`), JSON.stringify(backupPayload(), null, 2));
    pruneSnapshots();
  } catch (err) {
    console.warn("[show] Could not write snapshot:", err.message);
  }
}

function loadSecrets() {
  if (process.env.SHOW_OPERATOR_PIN && process.env.SHOW_SCORER_PIN) {
    return {
      operatorPin: String(process.env.SHOW_OPERATOR_PIN),
      scorerPin: String(process.env.SHOW_SCORER_PIN),
      source: "environment",
    };
  }
  try {
    if (fs.existsSync(SECRETS_FILE)) {
      return { ...JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8")), source: SECRETS_FILE };
    }
  } catch {
    /* fall through and regenerate */
  }
  const generated = {
    operatorPin: String(crypto.randomInt(100000, 1000000)),
    scorerPin: String(crypto.randomInt(100000, 1000000)),
    source: "generated",
  };
  fs.writeFileSync(SECRETS_FILE, JSON.stringify({ operatorPin: generated.operatorPin, scorerPin: generated.scorerPin }, null, 2));
  return generated;
}

const secrets = loadSecrets();
const sessions = new Map();

function audit(actor, action, target, before, after, reason = "") {
  state.auditLog.push({
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    actor,
    action,
    target,
    before,
    after,
    reason,
  });
  if (state.auditLog.length > 500) state.auditLog.splice(0, state.auditLog.length - 500);
}

/* ------------------------------------------------------------------ views */

const orderedEntries = () => [...state.entries].sort((a, b) => a.order - b.order);

function activeEntry() {
  return state.entries.find((e) => e.id === state.showState.entryId) || null;
}

/** Department and team-name data stay stored but are never read, shown, or exported:
    the college is the only name the application uses for an entry. */
const publicEntry = (entry) => {
  const { department, teamName, ...rest } = entry;
  return rest;
};

/** Everything the projector may see. Unrevealed scores are structurally absent. */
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

function operatorView() {
  return {
    ...stageView(),
    role: "operator",
    scores: state.scores,
    auditLog: state.auditLog.slice(-100).reverse(),
    entrySummaries: Object.fromEntries(
      state.entries.map((entry) => [
        entry.id,
        summarizeEntry({
          judges: state.judges,
          scores: state.scores[entry.id] || {},
          scale: state.config.scoreScale,
        }),
      ])
    ),
  };
}

function scorerView() {
  const entry = activeEntry();
  const entryId = entry ? entry.id : null;
  return {
    role: "scorer",
    config: state.config,
    eventTypes: state.eventTypes,
    judges: state.judges.map((j) => ({ id: j.id, slot: j.slot, label: j.label })),
    showState: state.showState,
    activeEntry: entry ? publicEntry(entry) : null,
    summary: entryId
      ? summarizeEntry({
          judges: state.judges,
          scores: state.scores[entryId] || {},
          scale: state.config.scoreScale,
        })
      : null,
    revealedScores: state.revealedScores,
    serverTime: Date.now(),
  };
}

function viewFor(role) {
  if (role === "operator") return operatorView();
  if (role === "scorer") return scorerView();
  return stageView();
}

/* -------------------------------------------------------------- transport */

const clients = new Set();

function broadcast() {
  for (const client of clients) {
    client.send(viewFor(client.role));
  }
}

function commit(actor, note, updateShowState = true) {
  if (updateShowState) {
    state.showState.updatedAt = new Date().toISOString();
    state.showState.updatedBy = actor;
  }
  if (note) audit(actor, note.action, note.target, note.before, note.after, note.reason);
  persist();
  broadcast();
}

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        rejectBody(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) return resolveBody({});
      try {
        resolveBody(JSON.parse(raw));
      } catch {
        rejectBody(new Error("Malformed JSON body"));
      }
    });
    req.on("error", rejectBody);
  });
}

function authenticate(req, url) {
  const header = req.headers.authorization || "";
  const token = (header.startsWith("Bearer ") ? header.slice(7) : "") || url.searchParams.get("token") || "";
  return sessions.get(token) || null;
}

/* ------------------------------------------------------------- mutations */

function transitionContext() {
  const entry = activeEntry();
  const entries = orderedEntries();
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

function applyEffects(effects, entryId, actor) {
  for (const effect of effects) {
    if (effect === "clearScores") {
      const before = state.scores[entryId] || {};
      if (Object.keys(before).length) {
        delete state.scores[entryId];
        audit(actor, "scores.cleared", entryId, before, null, "");
      }
    }
    if (effect === "unlockScores") {
      const scores = state.scores[entryId] || {};
      for (const record of Object.values(scores)) record.locked = false;
    }
    if (effect === "lockScores") {
      const scores = state.scores[entryId] || {};
      for (const record of Object.values(scores)) record.locked = true;
    }
    if (effect === "replayReveal") state.showState.revealToken = (state.showState.revealToken || 0) + 1;
    if (effect === "retractReveal" && state.revealedScores[entryId]) {
      const before = state.revealedScores[entryId];
      delete state.revealedScores[entryId];
      audit(actor, "reveal.retracted", entryId, before, null, "");
    }
    if (effect === "publishReveal") {
      const summary = summarizeEntry({
        judges: state.judges,
        scores: state.scores[entryId] || {},
        scale: state.config.scoreScale,
      });
      if (summary.total === null) continue;
      state.revealedScores[entryId] = {
        entryId,
        scores: summary.slots.filter((s) => s.status === "submitted").map((s) => ({
          judgeId: s.judgeId,
          label: s.label,
          value: s.value,
        })),
        total: summary.total,
        totalLabel: summary.totalLabel,
        judgeCount: summary.filledCount,
        revealedAt: new Date().toISOString(),
        revealedBy: actor,
        revealToken: (state.showState.revealToken || 0) + 1,
      };
      state.showState.revealToken = state.revealedScores[entryId].revealToken;
      audit(actor, "reveal.published", entryId, null, state.revealedScores[entryId], "");
    }
  }
}

function handleAction(body, actor, automatic = false) {
  const action = body.action;
  if (!Object.values(ACTION).includes(action)) {
    return { error: `Unknown action "${action}".`, status: 400 };
  }

  const ctx = transitionContext();
  const result = resolve(ctx.phase, action, { ...ctx, force: Boolean(body.force) });
  if (!result.ok) return { error: result.reason, status: 409 };

  const before = { ...state.showState };
  const entryId = state.showState.entryId;

  if (result.effects) applyEffects(result.effects, entryId, actor);

  state.showState.phase = result.phase;
  if (result.standbyMode !== undefined) state.showState.standbyMode = result.standbyMode;
  if (result.paused !== undefined) state.showState.paused = result.paused;
  if (result.replay) state.showState.replayToken = (state.showState.replayToken || 0) + 1;

  if (result.entryDelta) {
    const nextIndex = Math.min(Math.max(ctx.index + result.entryDelta, 0), ctx.entries.length - 1);
    const nextEntry = ctx.entries[nextIndex];
    if (nextEntry) {
      state.showState.index = nextIndex;
      state.showState.entryId = nextEntry.id;
    }
  }

  const clockTime = automatic && before.autoShow ? before.autoShow.deadlineAt : Date.now();
  updateShowClock(state.showState, before, result, action, clockTime, ctx.countdownDurationMs, ctx.sequenceSeconds);
  scheduleShowAdvance();

  commit(actor, {
    action: `show.${action.toLowerCase()}`,
    target: state.showState.entryId,
    before,
    after: { ...state.showState },
  });

  return { ok: true, showState: state.showState, view: operatorView() };
}

let showAutoTimer = null;

/** A manual countdown runs the standard 7 s; an Auto Show run uses its sequence profile. */
function activeCountdownDurationMs() {
  return COUNTDOWN_DURATION_MS;
}

function scheduleShowAdvance() {
  clearTimeout(showAutoTimer);
  const delay = showAdvanceDelay(state.showState, activeCountdownDurationMs());
  if (delay === null) return;
  showAutoTimer = setTimeout(() => {
    if (state.showState.paused) return;
    if (!state.showState.autoShow && state.showState.phase !== PHASE.SCORE_COUNTDOWN) return;
    handleAction({ action: ACTION.NEXT }, "auto", true);
  }, delay);
}

function handleScore(body, actor, role) {
  const { entryId, judgeId } = body;
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) return { error: "Unknown entry.", status: 404 };

  const judge = state.judges.find((j) => j.id === judgeId);
  if (!judge) return { error: "Unknown judge slot.", status: 404 };

  if (!isScoreEntryOpen(state.showState)) {
    return { error: "Scores can only be entered in Standby or Team intro before Auto Show starts.", status: 409 };
  }
  if (state.revealedScores[entryId]) {
    return { error: "Re-open scoring before changing a published result.", status: 409 };
  }
  if (entryId !== state.showState.entryId) {
    return { error: "Only the entry currently on stage can be scored.", status: 403 };
  }

  const parsed = parseScore(body.value, state.config.scoreScale);
  if (!parsed.ok) return { error: parsed.reason, status: 400 };

  const bucket = (state.scores[entryId] ||= {});
  const existing = bucket[judgeId];
  if (existing && existing.locked) {
    return { error: "Score is locked after reveal. Re-open scoring to change it.", status: 409 };
  }

  const before = existing ? { ...existing } : null;
  bucket[judgeId] = {
    value: parsed.value,
    status: "submitted",
    submittedAt: new Date().toISOString(),
    submittedBy: actor,
    locked: Boolean(existing && existing.locked),
    revisions: existing && existing.revisions ? [...existing.revisions] : [],
  };
  if (before) bucket[judgeId].revisions.push({ ...before, supersededAt: new Date().toISOString() });

  commit(actor, { action: "score.submitted", target: `${entryId}/${judgeId}`, before, after: bucket[judgeId] });
  return { ok: true, view: viewFor(role) };
}

function handleUnlock(body, actor) {
  const { entryId, judgeId } = body;
  if (!isScoreEntryOpen(state.showState)) {
    return { error: "Scores can only be re-opened in Standby or Team intro before Auto Show starts.", status: 409 };
  }
  if (state.revealedScores[entryId]) {
    return { error: "Re-open scoring before changing a published result.", status: 409 };
  }
  if (entryId !== state.showState.entryId) {
    return { error: "Only the current entry's scores can be re-opened.", status: 403 };
  }
  const bucket = state.scores[entryId];
  const record = bucket && bucket[judgeId];
  if (!record) return { error: "No such score.", status: 404 };

  record.locked = false;
  record.status = "pending";
  record.reopenedAt = new Date().toISOString();
  record.reopenedBy = actor;

  commit(actor);
  return { ok: true, view: operatorView() };
}

function handleEntries(body, actor) {
  if (state.showState.autoShow) return { error: "Return to Standby before changing the running order.", status: 409 };
  const op = body.op;

  if (op === "reorder") {
    const ids = Array.isArray(body.ids) ? body.ids : null;
    if (!ids) return { error: "reorder needs an ids array.", status: 400 };
    const before = orderedEntries().map((e) => e.id);
    ids.forEach((id, i) => {
      const entry = state.entries.find((e) => e.id === id);
      if (entry) entry.order = i + 1;
    });
    const current = activeEntry();
    state.showState.index = Math.max(0, orderedEntries().findIndex((e) => e.id === (current ? current.id : "")));
    commit(actor, { action: "entries.reordered", target: "running-order", before, after: ids });
    return { ok: true, view: operatorView() };
  }

  if (op === "update" || op === "create") {
    const patch = { ...(body.entry || {}) };
    // The college is the entry's only name on every screen and report, so it can't be blank.
    if (patch.college !== undefined) patch.college = String(patch.college).trim();
    if ((op === "create" || patch.college !== undefined) && !patch.college) return { error: "College is required.", status: 400 };
    let entry;
    if (op === "update") {
      entry = state.entries.find((e) => e.id === patch.id);
      if (!entry) return { error: "Unknown entry.", status: 404 };
    } else {
      entry = {
        id: `e${Date.now().toString(36)}`,
        order: orderedEntries().length + 1,
        eventTypeId: patch.eventTypeId || state.eventTypes[0].id,
        college: "",
        logoUrl: null,
        performers: [],
        durationSec: null,
        status: "pending",
      };
      state.entries.push(entry);
    }
    const before = { ...entry };
    for (const key of ["eventTypeId", "college", "logoUrl", "durationSec", "status"]) {
      if (patch[key] !== undefined) entry[key] = patch[key];
    }
    if (Array.isArray(patch.performers)) entry.performers = patch.performers;
    if (Number.isFinite(Number(patch.order))) entry.order = Number(patch.order);
    commit(actor, { action: `entry.${op}`, target: entry.id, before, after: { ...entry } });
    return { ok: true, view: operatorView() };
  }

  if (op === "delete") {
    const entry = state.entries.find((e) => e.id === body.id);
    if (!entry) return { error: "Unknown entry.", status: 404 };
    const before = { ...entry };
    state.entries = state.entries.filter((e) => e.id !== entry.id);
    delete state.scores[entry.id];
    delete state.revealedScores[entry.id];
    if (state.showState.entryId === entry.id) {
      const remaining = orderedEntries();
      state.showState.entryId = remaining.length ? remaining[0].id : null;
      state.showState.index = 0;
      if (!remaining.length) state.showState.phase = PHASE.STANDBY;
    }
    commit(actor, { action: "entry.deleted", target: entry.id, before, after: null });
    return { ok: true, view: operatorView() };
  }

  if (op === "select") {
    const entry = state.entries.find((e) => e.id === body.id);
    if (!entry) return { error: "Unknown entry.", status: 404 };
    const before = { ...state.showState };
    const entries = orderedEntries();
    state.showState.entryId = entry.id;
    state.showState.index = entries.findIndex((e) => e.id === entry.id);
    state.showState.phase = PHASE.STANDBY;
    state.showState.standbyMode = "between";
    state.showState.paused = false;
    state.showState.countdownStartedAt = null;
    state.showState.countdownPausedAt = null;
    state.showState.countdownDurationMs = null;
    scheduleShowAdvance();
    commit(actor, { action: "entry.selected", target: entry.id, before, after: { ...state.showState } });
    return { ok: true, view: operatorView() };
  }

  return { error: `Unknown entries op "${op}".`, status: 400 };
}

function handleConfig(body, actor) {
  const before = { ...state.config };
  const patch = body.config || {};
  if (state.showState.autoShow && ["judgeCount", "scoreScale", "countdownVideo", "sequenceSeconds"].some((key) => Object.hasOwn(patch, key))) {
    return { error: "Return to Standby before changing scoring, countdown or sequence-time settings.", status: 409 };
  }
  if (Object.hasOwn(patch, "sequenceSeconds") && !SEQUENCE_OPTIONS.includes(Number(patch.sequenceSeconds))) {
    return { error: `Sequence time must be ${SEQUENCE_OPTIONS.join(", ")} seconds.`, status: 400 };
  }
  if (Object.hasOwn(patch, "stageTypography") && !["cinematic", "original"].includes(patch.stageTypography)) {
    return { error: 'Stage typography must be "cinematic" or "original".', status: 400 };
  }
  if (Object.hasOwn(patch, "stageFonts")) {
    const fonts = patch.stageFonts;
    if (!fonts || typeof fonts !== "object" || Array.isArray(fonts) || Object.values(fonts).some((font) => !isStageFont(font))) {
      return { error: 'Stage font must be "bevan" or "theme" for each theme.', status: 400 };
    }
  }
  if (Object.hasOwn(patch, "countdownStyle") && !isCountdownStyle(patch.countdownStyle)) {
    return { error: `Countdown look must be ${COUNTDOWN_STYLES.map((option) => `"${option.id}"`).join(", ")}.`, status: 400 };
  }
  if (Object.hasOwn(patch, "brandLogoPosition") && !isBrandLogoPosition(patch.brandLogoPosition)) {
    return { error: `Logo position must be ${BRAND_LOGO_POSITIONS.map((option) => `"${option.id}"`).join(" or ")}.`, status: 400 };
  }
  if (Object.hasOwn(patch, "revealLayout") && !isRevealLayout(patch.revealLayout)) {
    return { error: `Score screen layout must be ${REVEAL_LAYOUTS.map((layout) => `"${layout.id}"`).join(" or ")}.`, status: 400 };
  }
  if (Object.hasOwn(patch, "revealFestCaption") && typeof patch.revealFestCaption !== "boolean") {
    return { error: "The score screen caption setting must be on or off.", status: 400 };
  }
  if (Object.hasOwn(patch, "brandLines") && brandLinesError(patch.brandLines)) {
    return { error: brandLinesError(patch.brandLines), status: 400 };
  }
  if (Object.hasOwn(patch, "metroGlitter") && !isMetroGlitter(patch.metroGlitter)) {
    return { error: `Retro v/s Metro glitter must be ${METRO_GLITTER_OPTIONS.map((option) => option.id).join(", ")}.`, status: 400 };
  }
  if (Object.hasOwn(patch, "speakerProfile") && !SPEAKER_PROFILE_IDS.includes(patch.speakerProfile)) {
    return { error: `Speaker setup must be ${SPEAKER_PROFILE_IDS.map((id) => `"${id}"`).join(" or ")}.`, status: 400 };
  }
  if (Object.hasOwn(patch, "countdownVideo") && !COUNTDOWN_VIDEOS.some((video) => video.id === patch.countdownVideo)) {
    return { error: 'Countdown video must be "video-1" or "video-2".', status: 400 };
  }
  const allowed = [
    "festName", "occasion", "appTitle", "primaryBrand", "footerBrand", "judgeCount",
    "scoreScale", "revealMode", "autoAdvance", "musicVolume", "musicMuted",
    "countdownVideo", "countdownVideoVolume", "heartbeatVolume", "stageTypography",
    "bangVolume", "bangMuted", "applauseVolume", "applauseMuted", "sequenceSeconds", "metroGlitter",
    "revealFestCaption", "revealLayout", "brandLogoPosition", "countdownStyle",
  ];
  for (const key of allowed) {
    if (patch[key] !== undefined) state.config[key] = patch[key];
  }
  state.config.sequenceSeconds = normalizeSequenceSeconds(state.config.sequenceSeconds);
  // One theme's font can change without touching the others.
  if (patch.stageFonts !== undefined) state.config.stageFonts = normalizeStageFonts({ ...before.stageFonts, ...patch.stageFonts });
  if (patch.brandLines !== undefined) state.config.brandLines = normalizeBrandLines(patch.brandLines);
  if (patch.themeNames !== undefined) state.config.themeNames = mergeThemeNames(before.themeNames, patch.themeNames);
  if (patch.musicLibrary !== undefined) state.config.musicLibrary = mergeMusicLibrary(before.musicLibrary, patch.musicLibrary);
  normalizeAudioConfigPatch(state.config, patch);
  if (Number.isFinite(Number(patch.judgeCount))) {
    const wanted = Math.min(Math.max(Number(patch.judgeCount), 1), 8);
    state.config.judgeCount = wanted;
    while (state.judges.length < wanted) {
      state.judges.push({
        id: `j${state.judges.length + 1}`,
        slot: state.judges.length + 1,
        label: `Judge ${state.judges.length + 1}`,
        active: true,
      });
    }
    state.judges = state.judges.slice(0, wanted).map((j, i) => ({ ...j, slot: i + 1, label: `Judge ${i + 1}` }));

    // Dropping a judge slot must drop its scores too, or summaries, CSV and reveals
    // would keep counting a judge who no longer exists.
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
      const { total } = computeTotal(kept.map((s) => s.value));
      reveal.scores = kept;
      reveal.judgeCount = kept.length;
      reveal.total = total;
      reveal.totalLabel = formatScore(total);
    }
  }
  // Video selection is presentation-only: leave the running show's state and clock untouched.
  commit(actor, { action: "config.updated", target: "config", before, after: { ...state.config } }, !Object.hasOwn(patch, "countdownVideo"));
  return { ok: true, view: operatorView() };
}

function handleReset(body, actor) {
  if (state.showState.autoShow) return { error: "Return to Standby before resetting the show.", status: 409 };
  clearTimeout(showAutoTimer);
  const before = { showState: { ...state.showState } };
  if (body.scope === "all") {
    state = loadSeed();
    audit(actor, "show.reset", "all", before, null, body.reason || "");
  } else {
    state.showState = { ...loadSeed().showState };
    state.scores = {};
    state.revealedScores = {};
    audit(actor, "show.reset", "show", before, null, body.reason || "");
  }
  commit(actor);
  return { ok: true, view: operatorView() };
}

const csvCell = (value) => {
  const text = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

function exportCsv() {
  const rows = [["Event", "Order", "College", ...state.judges.map((j) => j.label), "Total score", "Revealed"]];
  for (const entry of orderedEntries()) {
    const type = state.eventTypes.find((t) => t.id === entry.eventTypeId);
    const revealed = state.revealedScores[entry.id];
    rows.push([
      type ? type.label : entry.eventTypeId,
      entry.order,
      entry.college,
      ...state.judges.map((j) => {
        const record = (state.scores[entry.id] || {})[j.id];
        return record && record.status === "submitted" ? String(record.value) : "";
      }),
      revealed ? formatScore(revealed.total) : "",
      revealed ? revealed.revealedAt : "",
    ]);
  }
  return rows
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}

/* ---------------------------------------------------------------- server */

function serveStatic(req, res, url) {
  if (!fs.existsSync(DIST)) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("App not built yet. Run: npm run build  (or use the Vite dev server on :5173)");
    return;
  }

  const requested = decodeURIComponent(url.pathname);
  let filePath = path.join(DIST, requested);
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST, "index.html");
  }

  const ext = path.extname(filePath).toLowerCase();
  const isMedia = [".mp4", ".mp3", ".mpeg", ".ogg", ".wav", ".m4a"].includes(ext);
  const headers = {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
    "Accept-Ranges": "bytes",
  };

  const range = req.headers.range;
  if (isMedia && range) {
    const { size } = fs.statSync(filePath);
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const start = match && match[1] ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : size - 1;
    sendFile(res, filePath, 206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 }, { start, end });
    return;
  }

  sendFile(res, filePath, 200, headers);
}

/* A file can vanish between the existence check and the read: `npm run build` empties
   dist/ while the show is live. Headers go out only once the file is open, and a read
   error answers that one request instead of crashing the show server. */
function sendFile(res, filePath, status, headers, options) {
  const stream = fs.createReadStream(filePath, options);
  stream.on("open", () => {
    res.writeHead(status, headers);
    stream.pipe(res);
  });
  stream.on("error", (err) => {
    console.warn(`[show] Could not serve ${path.relative(DIST, filePath)}: ${err.code || err.message}`);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "2" });
    res.end("This file is briefly unavailable (the app may be rebuilding). Refresh in a moment.");
  });
  res.on("close", () => stream.destroy());
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const route = url.pathname;

  try {
    if (route === "/api/network") {
      return send(res, 200, networkInfo());
    }

    if (route === "/api/health") {
      return send(res, 200, { ok: true, phase: state.showState.phase, clients: clients.size });
    }

    if (route === "/api/login" && req.method === "POST") {
      const body = await readBody(req);
      const pin = String(body.pin || "").trim();
      let role = null;
      if (pin && pin === secrets.operatorPin) role = "operator";
      else if (pin && pin === secrets.scorerPin) role = "scorer";
      if (!role) return send(res, 401, { error: "Incorrect PIN." });

      const token = crypto.randomBytes(24).toString("hex");
      sessions.set(token, { role, actor: role === "operator" ? "Operator" : "Scorer", createdAt: Date.now() });
      audit(role, "auth.login", role, null, null, "");
      persist();
      return send(res, 200, { token, role, view: viewFor(role) });
    }

    if (route === "/api/logout" && req.method === "POST") {
      const session = authenticate(req, url);
      if (session) {
        sessions.delete((req.headers.authorization || "").replace("Bearer ", ""));
        for (const client of clients) {
          if (client.session !== session) continue;
          client.role = "stage";
          client.session = null;
          client.send(stageView());
        }
      }
      return send(res, 200, { ok: true });
    }

    if (route === "/api/bootstrap") {
      const session = authenticate(req, url);
      return send(res, 200, viewFor(session ? session.role : "stage"));
    }

    if (route === "/api/stream") {
      const session = authenticate(req, url);
      const role = session ? session.role : "stage";

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });

      const requestedSurface = url.searchParams.get("surface");
      const surface = ["stage", "control", "judge"].includes(requestedSurface) ? requestedSurface : null;
      const client = {
        role,
        session,
        surface,
        send(view) {
          res.write(`event: state\ndata: ${JSON.stringify(view)}\n\n`);
        },
        event(name, payload) {
          res.write(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`);
        },
      };
      clients.add(client);
      client.send(viewFor(role));

      // A named event (not a comment) so screens can tell a live link from a half-open one.
      const heartbeat = setInterval(() => res.write("event: ping\ndata: {}\n\n"), 25000);
      req.on("close", () => {
        clearInterval(heartbeat);
        clients.delete(client);
      });
      return;
    }

    if (route === "/api/export.csv") {
      const session = authenticate(req, url);
      if (!session || session.role !== "operator") return send(res, 403, { error: "Operator PIN required." });
      const csv = exportCsv();
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="bgs-utsav-results.csv"`,
      });
      return res.end(csv);
    }

    if (route === "/api/backup.json") {
      const session = authenticate(req, url);
      if (!session || session.role !== "operator") return send(res, 403, { error: "Operator PIN required." });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const body = JSON.stringify(backupPayload(), null, 2);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="bgs-utsav-backup-${stamp}.json"`,
        "Cache-Control": "no-store",
        "Content-Length": Buffer.byteLength(body),
      });
      return res.end(body);
    }

    if (req.method === "POST" && route.startsWith("/api/")) {
      const session = authenticate(req, url);
      const body = await readBody(req);
      const actor = session ? session.actor : "anonymous";

      if (route === "/api/soundcheck") {
        if (!session || session.role !== "operator") return send(res, 403, { error: "Operator PIN required." });
        const cue = String(body.cue || "");
        if (!["bang", "applause", "heartbeat"].includes(cue)) return send(res, 400, { error: "Unknown sound check cue." });
        let stageClients = 0;
        for (const client of clients) {
          if (client.surface ? client.surface !== "stage" : client.role !== "stage") continue;
          client.event("soundcheck", { cue });
          stageClients += 1;
        }
        return send(res, 200, { ok: true, stageClients });
      }

      if (route === "/api/preview") {
        if (!session || session.role !== "operator") return send(res, 403, { error: "Operator PIN required." });
        const action = body.action === "stop" ? "stop" : "start";
        const kind = body.kind === "countdown" ? "countdown" : "music";
        const themeId = typeof body.themeId === "string" ? body.themeId.slice(0, 60) : "";
        const trackId = typeof body.trackId === "string" ? body.trackId.slice(0, 60) : "";
        const categoryId = typeof body.categoryId === "string" ? body.categoryId.slice(0, 60) : "";
        const videoId = typeof body.videoId === "string" ? body.videoId.slice(0, 60) : "";
        const startOffset = Number.isFinite(Number(body.startOffset))
          ? Math.min(Math.max(Number(body.startOffset), 0), 600)
          : undefined;
        if (action === "start" && kind === "music" && (!themeId || !trackId)) {
          return send(res, 400, { error: "themeId and trackId are required." });
        }
        if (action === "start" && kind === "countdown" && (!categoryId || !videoId)) {
          return send(res, 400, { error: "categoryId and videoId are required." });
        }
        const payload = kind === "countdown"
          ? { kind, action, categoryId, videoId, startOffset }
          : { kind: "music", action, themeId, trackId };
        let stageClients = 0;
        for (const client of clients) {
          if (client.surface ? client.surface !== "stage" : client.role !== "stage") continue;
          client.event("preview", payload);
          stageClients += 1;
        }
        return send(res, 200, { ok: true, action, stageClients });
      }

      // Unauthenticated: the stage is anonymous by design. Reports are relayed to the
      // operator control surface only (never shown on the projector).
      if (route === "/api/stage-report") {
        const type = body.type === "audio" ? "audio" : body.type === "warning" ? "warning" : "";
        if (!type) return send(res, 400, { error: "Unknown stage report type." });
        const payload = type === "audio"
          ? { type, unlocked: Boolean(body.unlocked) }
          : { type, message: String(body.message || "").slice(0, 240) };
        for (const client of clients) {
          if (!(client.surface === "control" || client.role === "operator")) continue;
          client.event("stagereport", payload);
        }
        return send(res, 200, { ok: true });
      }

      if (route === "/api/action") {
        if (!session || session.role !== "operator") return send(res, 403, { error: "Operator PIN required." });
        const result = handleAction(body, actor);
        return result.error ? send(res, result.status, { error: result.error }) : send(res, 200, result);
      }

      if (route === "/api/score") {
        if (!session) return send(res, 403, { error: "PIN required." });
        const result = handleScore(body, actor, session.role);
        return result.error ? send(res, result.status, { error: result.error }) : send(res, 200, result);
      }

      if (route === "/api/unlock" || route === "/api/entries" || route === "/api/config" || route === "/api/reset") {
        if (!session || session.role !== "operator") return send(res, 403, { error: "Operator PIN required." });
        const result =
          route === "/api/unlock" ? handleUnlock(body, actor)
          : route === "/api/entries" ? handleEntries(body, actor)
          : route === "/api/config" ? handleConfig(body, actor)
          : handleReset(body, actor);
        return result.error ? send(res, result.status, { error: result.error }) : send(res, 200, result);
      }

      return send(res, 404, { error: "Unknown endpoint." });
    }

    return serveStatic(req, res, url);
  } catch (err) {
    console.error("[show] Request failed:", err);
    if (!res.headersSent) send(res, 500, { error: err.message });
  }
});

scheduleShowAdvance();

writeSnapshot();
setInterval(writeSnapshot, SNAPSHOT_INTERVAL_MS).unref();

server.listen(PORT, HOST, () => {
  const network = networkInfo();

  console.log("");
  console.log("  BGS UTSAV 2026 - show server");
  console.log("  Offline LAN mode: no internet required");
  console.log(`  Operator panel : ${network.urls.operator}`);
  console.log(`  Stage screen   : ${network.urls.stage}`);
  console.log(`  Score entry    : ${network.urls.judge}`);
  for (const phone of network.phoneUrls) {
    console.log(`  Phone ${phone.address} : controller ${phone.operator}`);
    console.log(`  Phone ${phone.address} : judges    ${phone.judge}`);
  }
  if (!network.lanReachable) console.log(`  WARNING: ${network.warning}`);
  if (!fs.existsSync(DIST)) {
    console.log("  (dist/ not built yet - run: npm run build)");
  }
  console.log("");
  console.log(`  Operator PIN : ${secrets.operatorPin}`);
  console.log(`  Scorer PIN   : ${secrets.scorerPin}`);
  console.log(`  (source: ${secrets.source}; set SHOW_OPERATOR_PIN / SHOW_SCORER_PIN to override)`);
  console.log(`  Auto backups : ${SNAPSHOT_DIR} (every 5 min, keeping ${SNAPSHOT_KEEP})`);
  console.log("");
});
