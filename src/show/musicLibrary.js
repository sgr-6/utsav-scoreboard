/**
 * Shared music-library rules: manifest access, theme resolution, per-track settings,
 * loudness gain and the persisted config shape.
 *
 * The scanner writes public/audio-manifest.json; the app never scans folders itself.
 * Imported by the server (normalization only) and by the browser surfaces.
 */

export const LOOP_MODES = ["seamless", "crossfade"];

export const TRACK_DEFAULTS = {
  name: "",
  trimDb: 0,
  loopMode: "crossfade",
  crossfadeSec: 3,
  loopStartSec: 0,
  loopEndSec: null,
};

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,59}$/;
const MAX_THEMES = 40;
const MAX_TRACKS_PER_THEME = 200;
const MAX_NAME = 80;

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(number, min), max);
};

const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const cleanText = (value, max = MAX_NAME) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function normalizeThemeNames(input) {
  const names = {};
  if (!input || typeof input !== "object") return names;
  for (const [themeId, value] of Object.entries(input)) {
    if (!ID_PATTERN.test(themeId)) continue;
    names[themeId] = cleanText(value);
  }
  return names;
}

export function normalizeTrackSettings(input) {
  const source = input && typeof input === "object" ? input : {};
  const loopStartSec = round(clamp(source.loopStartSec, 0, 7200, TRACK_DEFAULTS.loopStartSec), 2);
  const endRaw = source.loopEndSec;
  const endCandidate =
    endRaw === null || endRaw === undefined || endRaw === "" ? null : round(clamp(endRaw, 0, 7200, 0), 2);
  return {
    name: cleanText(source.name),
    trimDb: round(clamp(source.trimDb, -24, 12, TRACK_DEFAULTS.trimDb), 1),
    loopMode: source.loopMode === "seamless" ? "seamless" : "crossfade",
    crossfadeSec: round(clamp(source.crossfadeSec, 0.3, 10, TRACK_DEFAULTS.crossfadeSec), 1),
    loopStartSec,
    loopEndSec: endCandidate !== null && endCandidate > loopStartSec ? endCandidate : null,
  };
}

export function normalizeMusicLibrary(input) {
  const themes = {};
  const source = input && typeof input === "object" && input.themes && typeof input.themes === "object" ? input.themes : {};
  let themeCount = 0;
  for (const [themeId, raw] of Object.entries(source)) {
    if (themeCount >= MAX_THEMES) break;
    if (!ID_PATTERN.test(themeId) || !raw || typeof raw !== "object") continue;
    themeCount += 1;
    const tracks = {};
    let trackCount = 0;
    const rawTracks = raw.tracks && typeof raw.tracks === "object" ? raw.tracks : {};
    for (const [trackId, settings] of Object.entries(rawTracks)) {
      if (trackCount >= MAX_TRACKS_PER_THEME) break;
      if (!ID_PATTERN.test(trackId)) continue;
      trackCount += 1;
      tracks[trackId] = normalizeTrackSettings(settings);
    }
    const activeTrackId = typeof raw.activeTrackId === "string" && ID_PATTERN.test(raw.activeTrackId) ? raw.activeTrackId : null;
    themes[themeId] = { activeTrackId, tracks };
  }
  return { themes };
}

/** Merge a patch into the existing library so two control devices cannot erase each other's themes. */
export function mergeMusicLibrary(current, patch) {
  const base = normalizeMusicLibrary(current);
  const next = normalizeMusicLibrary(patch);
  const merged = { themes: { ...base.themes } };
  for (const [themeId, theme] of Object.entries(next.themes)) {
    const previous = base.themes[themeId] || { activeTrackId: null, tracks: {} };
    merged.themes[themeId] = {
      activeTrackId: theme.activeTrackId === null ? previous.activeTrackId : theme.activeTrackId,
      tracks: { ...previous.tracks, ...theme.tracks },
    };
  }
  return merged;
}

export function mergeThemeNames(current, patch) {
  return { ...normalizeThemeNames(current), ...normalizeThemeNames(patch) };
}

/* ------------------------------------------------------------- manifest */

let manifestCache = null;
let manifestPromise = null;

export async function loadManifest({ force = false } = {}) {
  if (!force && manifestCache) return manifestCache;
  if (!force && manifestPromise) return manifestPromise;
  manifestPromise = fetch(force ? `/audio-manifest.json?t=${Date.now()}` : "/audio-manifest.json", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
    .then((manifest) => {
      manifestCache = manifest;
      manifestPromise = null;
      return manifest;
    });
  return manifestPromise;
}

export function getManifest() {
  return manifestCache;
}

export function themeById(manifest, themeId) {
  return ((manifest && manifest.themes) || []).find((theme) => theme.id === themeId) || null;
}

export function themeIdForEventType(manifest, eventTypeId) {
  const mapped = manifest && manifest.eventTypeThemes ? manifest.eventTypeThemes[eventTypeId] : null;
  return mapped || (manifest ? manifest.defaultThemeId : null);
}

export function themeForEventType(manifest, eventTypeId) {
  return themeById(manifest, themeIdForEventType(manifest, eventTypeId));
}

export function displayThemeName(manifest, config, themeId) {
  const override = config && config.themeNames ? config.themeNames[themeId] : "";
  if (override) return override;
  const theme = themeById(manifest, themeId);
  return theme ? theme.name : "";
}

/** Editable theme name where a theme applies; otherwise the configured event label. */
export function eventTypeDisplayName(manifest, config, eventType) {
  if (!eventType) return "";
  const mappedId = manifest && manifest.eventTypeThemes ? manifest.eventTypeThemes[eventType.id] : null;
  const themeName = mappedId ? displayThemeName(manifest, config, mappedId) : "";
  return themeName || eventType.label || eventType.id || "";
}

export function resolveActiveTrack(manifest, config, themeId) {
  const theme = themeById(manifest, themeId);
  if (!theme || !Array.isArray(theme.tracks) || !theme.tracks.length) return null;
  const stored = config && config.musicLibrary && config.musicLibrary.themes ? config.musicLibrary.themes[themeId] : null;
  const wanted = stored && stored.activeTrackId;
  return (
    theme.tracks.find((track) => track.id === wanted) ||
    theme.tracks.find((track) => track.id === theme.defaultTrackId) ||
    theme.tracks[0] ||
    null
  );
}

export function storedTrackSettings(config, themeId, trackId) {
  const theme = config && config.musicLibrary && config.musicLibrary.themes ? config.musicLibrary.themes[themeId] : null;
  const stored = theme && theme.tracks ? theme.tracks[trackId] : null;
  return stored ? normalizeTrackSettings(stored) : null;
}

export function resolveTrackSettings(config, themeId, track) {
  const stored = track ? storedTrackSettings(config, themeId, track.id) : null;
  const settings = stored || normalizeTrackSettings({});
  return { ...settings, name: settings.name || (track && (track.name || track.fileName)) || "" };
}

/** Linear gain for the measured loudness target plus the operator's per-track trim. */
export function trackGain(manifest, track, settings) {
  const target = manifest ? Number(manifest.targetLoudnessLufs) : NaN;
  const raw = track ? track.loudnessLufs : null;
  const measured = raw !== null && raw !== undefined && raw !== "" && Number.isFinite(Number(raw));
  let db = 0;
  if (measured && Number.isFinite(target)) db = target - Number(raw);
  db += Number(settings && settings.trimDb) || 0;
  return 10 ** (Math.min(Math.max(db, -40), 12) / 20);
}
