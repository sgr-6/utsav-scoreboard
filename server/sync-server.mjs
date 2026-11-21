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

import { resolve, PHASE, ACTION } from "../src/show/stateMachine.js";
import { parseScore, computeTotal, summarizeEntry, buildLeaderboard, formatScore } from "../src/show/scoring.js";
import { resolvePackRefs, mergeAudioTrackDefaults } from "../src/theme/eventTypeRegistry.js";
import { normalizeAudioConfigPatch } from "../src/show/audioConfig.js";
import { COUNTDOWN_VIDEOS, normalizeCountdownVideo } from "../src/show/countdownConfig.js";
import { normalizeThemeNames, normalizeMusicLibrary, mergeThemeNames, mergeMusicLibrary } from "../src/show/musicLibrary.js";
import { countdownDurationMs, mergeCountdownVideos, normalizeCountdownVideos } from "../src/show/countdownVideoConfig.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const DATA_FILE = path.join(__dirname, ".show-data.json");
const SECRETS_FILE = path.join(__dirname, ".show-secrets.json");
const SEED_FILE = path.join(__dirname, "seed.json");
const SNAPSHOT_DIR = path.join(__dirname, ".show-snapshots");
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const SNAPSHOT_KEEP = 72;

/** Countdown-video manifest, re-read only when the file changes (a rescan while running). */
let videoManifestCache = { file: null, mtimeMs: 0, data: null };
function readVideoManifest() {
  for (const file of [path.join(DIST, "video-manifest.json"), path.join(ROOT, "public", "video-manifest.json")]) {
    try {
      const stat = fs.statSync(file);
      if (videoManifestCache.file === file && videoManifestCache.mtimeMs === stat.mtimeMs) return videoManifestCache.data;
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      videoManifestCache = { file, mtimeMs: stat.mtimeMs, data };
      return data;
    } catch {}
  }
  return null;
}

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
const WIRELESS_INTERFACE = /^(wl|wlan)|wi-?fi|wireless/i;

function isPhoneInterface(name) {
  return SHOW_LAN_INTERFACE ? name === SHOW_LAN_INTERFACE : WIRELESS_INTERFACE.test(name);
}

function lanAddresses() {
  const seen = new Set();
  const addresses = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (!isPhoneInterface(name)) continue;
    for (const iface of list || []) {
      if (iface.family === "IPv4" && !iface.internal && !seen.has(iface.address)) {
        seen.add(iface.address);
        addresses.push(iface.address);
      }
    }
  }
  return addresses.sort();
}

function activePort() {
  const address = server.address();
  return address && typeof address === "object" ? address.port : PORT;
}

function urlFor(host, route) {
  return `http://${host}:${activePort()}${route}`;
}

function networkInfo() {
  const addresses = lanAddresses();
  const urls = {
    operator: urlFor("localhost", "/#/control"),
    stage: urlFor("localhost", "/#/stage"),
    judge: urlFor("localhost", "/#/judge"),
  };
  const phoneUrls = addresses.map((address) => ({
    address,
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
      ? "No Wi-Fi hotspot address was detected. Start the laptop hotspot and restart the server."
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
  config.countdownVideo = normalizeCountdownVideo(current?.countdownVideo);
  config.countdownVideos = normalizeCountdownVideos(config.countdownVideos, readVideoManifest());
  delete config.countdownMode;
  config.themeNames = normalizeThemeNames(current && current.themeNames);
  config.musicLibrary = normalizeMusicLibrary(current && current.musicLibrary);
  return config;
}

/** Event types are defined by seed.json; saved copies only keep their per-type overrides. */
function keepSeedEventTypes(savedTypes, seedTypes) {
  const keep = new Set(seedTypes.map((type) => type.id));
  const saved = mergeAudioTrackDefaults(savedTypes || [], seedTypes).filter((type) => keep.has(type.id));
  const byId = new Map(saved.map((type) => [type.id, type]));
  return resolvePackRefs(seedTypes.map((type) => byId.get(type.id) || type));
}

function loadState() {
  if (fs.existsSync(DATA_FILE)) {
    try {
      const saved = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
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
        eventTypes: keepSeedEventTypes(saved.eventTypes || [], seed.eventTypes),
      };
      const known = new Set(state.eventTypes.map((type) => type.id));
      const orphaned = (state.entries || []).filter((entry) => !known.has(entry.eventTypeId));
      if (orphaned.length) {
        console.warn(`[show] ${orphaned.length} entr${orphaned.length === 1 ? "y" : "ies"} reference an event type that is no longer configured.`);
      }
      return state;
    } catch (err) {
      console.warn("[show] Saved state unreadable, starting from seed:", err.message);
    }
  }
  return loadSeed();
}

let state = loadState();
let saveTimer = null;

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(DATA_FILE, JSON.stringify(state, null, 2), (err) => {
      if (err) console.warn("[show] Could not persist state:", err.message);
    });
  }, 150);
}

/* Timestamped restore points beside the live data. Never reads them back automatically;
   the operator restores by hand only if the live file is ever lost. */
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

/** Department data stays stored but is never read, shown, or exported. */
const publicEntry = (entry) => {
  const { department, ...rest } = entry;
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

function handleAction(body, actor) {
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

  if (result.replayCountdown && result.phase === PHASE.SCORE_COUNTDOWN) {
    state.showState.paused = false;
    state.showState.countdownStartedAt = Date.now();
    state.showState.countdownPausedAt = null;
    state.showState.countdownToken = (state.showState.countdownToken || 0) + 1;
  } else if (result.phase === PHASE.SCORE_COUNTDOWN) {
    if (before.phase !== PHASE.SCORE_COUNTDOWN) {
      state.showState.countdownStartedAt = Date.now();
      state.showState.countdownPausedAt = null;
    } else if (state.showState.paused && !before.paused && state.showState.countdownStartedAt) {
      state.showState.countdownPausedAt = Date.now();
    } else if (!state.showState.paused && before.paused && state.showState.countdownPausedAt) {
      state.showState.countdownStartedAt += Date.now() - state.showState.countdownPausedAt;
      state.showState.countdownPausedAt = null;
    }
  } else {
    state.showState.countdownStartedAt = null;
    state.showState.countdownPausedAt = null;
  }

  if (result.phase === PHASE.SCORE_COUNTDOWN && !state.showState.paused) {
    const startedAt = Number(state.showState.countdownStartedAt) || Date.now();
    scheduleCountdownAutoAdvance(Math.max(0, activeCountdownDurationMs() - (Date.now() - startedAt)));
  } else {
    clearTimeout(countdownAutoTimer);
  }

  commit(actor, {
    action: `show.${action.toLowerCase()}`,
    target: state.showState.entryId,
    before,
    after: { ...state.showState },
  });

  return { ok: true, showState: state.showState, view: operatorView() };
}

/**
 * The countdown drives itself: once the 5-to-1 video has played, the server publishes the
 * reveal without waiting for a click. The stage client is unauthenticated by design, so it
 * must never be the thing that advances the show.
 */
let countdownAutoTimer = null;

/** A category with a selected countdown video reveals at its own cue; otherwise 7 s. */
function activeCountdownDurationMs() {
  const entry = state.entries.find((e) => e.id === state.showState.entryId);
  return countdownDurationMs(readVideoManifest(), state.config, entry ? entry.eventTypeId : null);
}

function scheduleCountdownAutoAdvance(delayMs = activeCountdownDurationMs()) {
  clearTimeout(countdownAutoTimer);
  countdownAutoTimer = setTimeout(() => {
    if (state.showState.phase !== PHASE.SCORE_COUNTDOWN) return;
    if (state.showState.paused) {
      scheduleCountdownAutoAdvance(2000);
      return;
    }
    const result = resolve(PHASE.SCORE_COUNTDOWN, ACTION.NEXT, transitionContext());
    if (!result.ok) return;
    applyEffects(result.effects || [], state.showState.entryId, "auto");
    state.showState.phase = result.phase;
    state.showState.countdownStartedAt = null;
    state.showState.countdownPausedAt = null;
    commit("auto", {
      action: "show.next",
      target: state.showState.entryId,
      before: null,
      after: { ...state.showState },
    });
  }, delayMs);
}

function handleScore(body, actor, role) {
  const { entryId, judgeId } = body;
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) return { error: "Unknown entry.", status: 404 };

  const judge = state.judges.find((j) => j.id === judgeId);
  if (!judge) return { error: "Unknown judge slot.", status: 404 };

  if (state.showState.phase !== PHASE.JUDGING) {
    return { error: "Scores can only be entered while the entry is in judging.", status: 409 };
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
  if (state.showState.phase !== PHASE.JUDGING) {
    return { error: "Scores can only be re-opened while the entry is in judging.", status: 409 };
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
    const patch = body.entry || {};
    let entry;
    if (op === "update") {
      entry = state.entries.find((e) => e.id === patch.id);
      if (!entry) return { error: "Unknown entry.", status: 404 };
    } else {
      entry = {
        id: `e${Date.now().toString(36)}`,
        order: orderedEntries().length + 1,
        eventTypeId: patch.eventTypeId || state.eventTypes[0].id,
        teamName: "",
        college: "",
        logoUrl: null,
        performers: [],
        durationSec: null,
        status: "pending",
      };
      state.entries.push(entry);
    }
    const before = { ...entry };
    for (const key of ["eventTypeId", "teamName", "college", "logoUrl", "durationSec", "status"]) {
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
    state.showState.phase = PHASE.INTRO;
    state.showState.replayToken = (state.showState.replayToken || 0) + 1;
    state.showState.paused = false;
    state.showState.countdownStartedAt = null;
    commit(actor, { action: "entry.selected", target: entry.id, before, after: { ...state.showState } });
    return { ok: true, view: operatorView() };
  }

  return { error: `Unknown entries op "${op}".`, status: 400 };
}

function handleConfig(body, actor) {
  const before = { ...state.config };
  const patch = body.config || {};
  if (Object.hasOwn(patch, "stageTypography") && !["cinematic", "original"].includes(patch.stageTypography)) {
    return { error: 'Stage typography must be "cinematic" or "original".', status: 400 };
  }
  if (Object.hasOwn(patch, "countdownVideo") && !COUNTDOWN_VIDEOS.some((video) => video.id === patch.countdownVideo)) {
    return { error: 'Countdown video must be "video-1" or "video-2".', status: 400 };
  }
  const allowed = [
    "festName", "occasion", "appTitle", "primaryBrand", "footerBrand", "judgeCount",
    "scoreScale", "revealMode", "autoAdvance", "musicVolume", "musicMuted",
    "countdownVideo", "countdownVideoVolume", "heartbeatVolume", "stageTypography",
    "bangVolume", "bangMuted", "applauseVolume", "applauseMuted",
  ];
  for (const key of allowed) {
    if (patch[key] !== undefined) state.config[key] = patch[key];
  }
  if (patch.themeNames !== undefined) state.config.themeNames = mergeThemeNames(before.themeNames, patch.themeNames);
  if (patch.musicLibrary !== undefined) state.config.musicLibrary = mergeMusicLibrary(before.musicLibrary, patch.musicLibrary);
  if (patch.countdownVideos !== undefined) {
    if (!patch.countdownVideos || typeof patch.countdownVideos !== "object" || Array.isArray(patch.countdownVideos)) {
      return { error: "countdownVideos must be an object keyed by category.", status: 400 };
    }
    state.config.countdownVideos = normalizeCountdownVideos(
      mergeCountdownVideos(before.countdownVideos, patch.countdownVideos),
      readVideoManifest()
    );
  }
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
  commit(actor, { action: "config.updated", target: "config", before, after: { ...state.config } }, !Object.hasOwn(patch, "countdownVideo") && !Object.hasOwn(patch, "countdownVideos"));
  return { ok: true, view: operatorView() };
}

function handleReset(body, actor) {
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
  const rows = [["Event", "Order", "Team", "College", ...state.judges.map((j) => j.label), "Total score", "Revealed"]];
  for (const entry of orderedEntries()) {
    const type = state.eventTypes.find((t) => t.id === entry.eventTypeId);
    const revealed = state.revealedScores[entry.id];
    rows.push([
      type ? type.label : entry.eventTypeId,
      entry.order,
      entry.teamName,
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
  const stream = fs.createReadStream(filePath);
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
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    stream.destroy();
    return;
  }

  res.writeHead(200, headers);
  stream.pipe(res);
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
      if (session) sessions.delete((req.headers.authorization || "").replace("Bearer ", ""));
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

      const heartbeat = setInterval(() => res.write(": ping\n\n"), 25000);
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

/* A restart during the countdown must still finish it, or the show would sit there
   forever waiting for a click that the stage is not allowed to make. */
if (state.showState.phase === PHASE.SCORE_COUNTDOWN) {
  const startedAt = Number(state.showState.countdownStartedAt) || Date.now();
  scheduleCountdownAutoAdvance(Math.max(0, activeCountdownDurationMs() - (Date.now() - startedAt)));
}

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
