/**
 * Offline theme-music scanner.
 *
 * Reads the theme registry (audio-themes.json), scans one subfolder per theme in the
 * canonical audio folder, measures duration and integrated loudness with ffprobe/ffmpeg
 * when available, copies playable files into public/audio/themes/<theme>/ and writes
 * public/audio-manifest.json. The app only ever reads that manifest.
 *
 * Source folder: SHOW_AUDIO_DIR, or ../themewise audio relative to the project root.
 * This script never modifies or deletes the source files.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const THEMES_FILE = path.join(ROOT, "audio-themes.json");
const SOURCE_DIR = path.resolve(process.env.SHOW_AUDIO_DIR || path.join(ROOT, "..", "themewise audio"));
const OUT_AUDIO = path.join(ROOT, "public", "audio", "themes");
const OUT_MANIFEST = path.join(ROOT, "public", "audio-manifest.json");

const SUPPORTED = [".ogg", ".m4a", ".mp3", ".mpeg", ".wav"];
const PREFERENCE = [".ogg", ".m4a", ".mp3", ".mpeg", ".wav"];
const GENERIC_TOKENS = new Set(["loop", "music", "theme", "audio", "track", "song", "bgm", "final", "mix", "full", "inst", "instrumental"]);

const log = (...args) => console.log("[audio:scan]", ...args);
const warnings = [];

function warn(message) {
  warnings.push(message);
  console.warn("[audio:scan] WARN", message);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function tokenize(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part && !/^\d+$/.test(part) && part.length >= 3 && !GENERIC_TOKENS.has(part));
}

function slugify(text, fallback = "track") {
  const slug = String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || fallback;
}

function titleize(text) {
  const cleaned = String(text).replace(/^\s*\d+\s*[-_.]?\s*/, "").replace(/[_-]+/g, " ").trim();
  return cleaned.replace(/\b\w/g, (c) => c.toUpperCase()) || String(text);
}

/* ---------------------------------------------------------------- tooling */

function commandWorks(command, args) {
  try {
    const result = spawnSync(command, args, { encoding: "utf8", timeout: 15000, windowsHide: true });
    return result.status === 0;
  } catch {
    return false;
  }
}

const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const hasFfprobe = commandWorks(FFPROBE, ["-version"]);
const hasFfmpeg = commandWorks(FFMPEG, ["-version"]);

function probeDuration(file) {
  if (hasFfprobe) {
    const result = spawnSync(
      FFPROBE,
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file],
      { encoding: "utf8", timeout: 30000, windowsHide: true }
    );
    const value = Number(String(result.stdout || "").trim());
    if (result.status === 0 && Number.isFinite(value) && value > 0) return value;
  }
  return fallbackDuration(file);
}

function measureLoudness(file) {
  if (!hasFfmpeg) return null;
  const result = spawnSync(
    FFMPEG,
    ["-hide_banner", "-nostats", "-i", file, "-map", "0:a:0", "-af", "ebur128=peak=true", "-f", "null", "-"],
    { encoding: "utf8", timeout: 10 * 60 * 1000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }
  );
  const text = `${result.stdout || ""}\n${result.stderr || ""}`;
  const matches = [...text.matchAll(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g)];
  if (!matches.length) return null;
  const value = Number(matches[matches.length - 1][1]);
  return Number.isFinite(value) ? value : null;
}

/* ------------------------------------------------- header-only fallbacks */

function readHead(file, length) {
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    const read = fs.readSync(fd, buffer, 0, length, 0);
    return buffer.subarray(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

function readTail(file, length) {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, "r");
  try {
    const start = Math.max(0, size - length);
    const buffer = Buffer.alloc(size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    return buffer;
  } finally {
    fs.closeSync(fd);
  }
}

function wavDuration(buffer) {
  if (buffer.length < 12 || buffer.toString("ascii", 0, 4) !== "RIFF") return null;
  let offset = 12;
  let byteRate = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "fmt " && offset + 16 <= buffer.length) byteRate = buffer.readUInt32LE(offset + 16);
    if (id === "data") return byteRate > 0 ? size / byteRate : null;
    offset += 8 + size + (size % 2);
  }
  return null;
}

const MP3_BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_RATES = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 2.5: [11025, 12000, 8000] };

function mp3Duration(file) {
  const size = fs.statSync(file).size;
  const buffer = readHead(file, Math.min(size, 1024 * 1024));
  let offset = 0;
  if (buffer.length > 10 && buffer.toString("ascii", 0, 3) === "ID3") {
    offset = 10 + ((buffer[6] & 0x7f) << 21) + ((buffer[7] & 0x7f) << 14) + ((buffer[8] & 0x7f) << 7) + (buffer[9] & 0x7f);
  }
  let frame = -1;
  for (let i = offset; i + 4 < buffer.length; i += 1) {
    if (buffer[i] === 0xff && (buffer[i + 1] & 0xe0) === 0xe0) {
      frame = i;
      break;
    }
  }
  if (frame < 0) return null;
  const b1 = buffer[frame + 1];
  const b2 = buffer[frame + 2];
  const b3 = buffer[frame + 3];
  const versionBits = (b1 >> 3) & 0x03;
  const layerBits = (b1 >> 1) & 0x03;
  const version = versionBits === 3 ? 1 : versionBits === 2 ? 2 : versionBits === 0 ? 2.5 : null;
  if (!version || layerBits !== 1) return null;
  const bitrateIndex = (b2 >> 4) & 0x0f;
  const rateIndex = (b2 >> 2) & 0x03;
  const bitrate = MP3_BITRATES[version === 1 ? 1 : 2][bitrateIndex];
  const sampleRate = (MP3_RATES[version] || [])[rateIndex];
  if (!bitrate || !sampleRate) return null;
  const padding = (b2 >> 1) & 0x01;
  const frameLength = Math.floor(((version === 1 ? 144 : 72) * bitrate * 1000) / sampleRate) + padding;
  const mono = ((b3 >> 6) & 0x03) === 3;
  const sideInfo = version === 1 ? (mono ? 17 : 32) : mono ? 9 : 17;
  const xingOffset = frame + 4 + sideInfo;
  if (buffer.length > xingOffset + 12) {
    const tag = buffer.toString("ascii", xingOffset, xingOffset + 4);
    if (tag === "Xing" || tag === "Info") {
      const flags = buffer.readUInt32BE(xingOffset + 4);
      if (flags & 0x01) {
        const frames = buffer.readUInt32BE(xingOffset + 8);
        const samplesPerFrame = version === 1 ? 1152 : 576;
        if (frames > 0) return (frames * samplesPerFrame) / sampleRate;
      }
    }
  }
  return (size - offset) / ((bitrate * 1000) / 8);
}

function oggDuration(file) {
  const head = readHead(file, Math.min(fs.statSync(file).size, 128 * 1024));
  if (head.toString("ascii", 0, 4) !== "OggS") return null;
  let sampleRate = null;
  const vorbis = head.indexOf("vorbis", 0, "ascii");
  if (vorbis >= 0) sampleRate = head.readUInt32LE(vorbis + 11);
  let opusRate = 48000;
  if (head.indexOf("OpusHead", 0, "ascii") >= 0) sampleRate = opusRate;
  if (!sampleRate) return null;
  const tail = readTail(file, 256 * 1024);
  let last = -1;
  for (let i = 0; i + 8 <= tail.length; i += 1) {
    if (tail[i] === 0x4f && tail[i + 1] === 0x67 && tail[i + 2] === 0x67 && tail[i + 3] === 0x53) last = i;
  }
  if (last < 0 || last + 14 > tail.length) return null;
  const granule = tail.readBigUInt64LE(last + 6);
  return Number(granule) / sampleRate;
}

function m4aDuration(file) {
  const buffer = readHead(file, Math.min(fs.statSync(file).size, 2 * 1024 * 1024));
  const index = buffer.indexOf("mvhd", 0, "ascii");
  if (index < 0) return null;
  const version = buffer[index + 4];
  if (version === 1) {
    const timescale = buffer.readUInt32BE(index + 24);
    const duration = Number(buffer.readBigUInt64BE(index + 28));
    return timescale ? duration / timescale : null;
  }
  const timescale = buffer.readUInt32BE(index + 16);
  const duration = buffer.readUInt32BE(index + 20);
  return timescale ? duration / timescale : null;
}

function fallbackDuration(file) {
  const ext = path.extname(file).toLowerCase();
  try {
    const value = ext === ".wav" ? wavDuration(readHead(file, Math.min(fs.statSync(file).size, 1024 * 1024)))
      : ext === ".mp3" || ext === ".mpeg" ? mp3Duration(file)
      : ext === ".ogg" ? oggDuration(file)
      : ext === ".m4a" ? m4aDuration(file)
      : null;
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ scan */

function chooseFiles(files) {
  const byBase = new Map();
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!SUPPORTED.includes(ext)) continue;
    const base = path.basename(file, path.extname(file)).toLowerCase();
    const existing = byBase.get(base);
    if (!existing || PREFERENCE.indexOf(ext) < PREFERENCE.indexOf(existing.ext)) {
      byBase.set(base, { file, ext });
    }
  }
  return [...byBase.values()].sort((a, b) =>
    path.basename(a.file).localeCompare(path.basename(b.file), undefined, { numeric: true, sensitivity: "base" })
  );
}

function themeTokens(theme) {
  return new Set([...tokenize(theme.id), ...tokenize(theme.folder), ...tokenize(theme.name)]);
}

function copyIfChanged(source, destination) {
  const src = fs.statSync(source);
  let same = false;
  try {
    const dest = fs.statSync(destination);
    same = dest.size === src.size && dest.mtimeMs >= src.mtimeMs;
  } catch {
    same = false;
  }
  if (!same) {
    fs.copyFileSync(source, destination);
    return true;
  }
  return false;
}

function cleanCopies(directory, keep) {
  if (!fs.existsSync(directory)) return;
  for (const name of fs.readdirSync(directory)) {
    if (keep.has(name)) continue;
    const target = path.join(directory, name);
    if (fs.statSync(target).isFile()) fs.unlinkSync(target);
  }
}

function previousTrackMap(previous, themeId) {
  const theme = (previous?.themes || []).find((item) => item.id === themeId);
  return new Map((theme?.tracks || []).map((track) => [track.fileName, track]));
}

function scanTheme(theme, allTokens, previous) {
  const sourceFolder = path.join(SOURCE_DIR, theme.folder);
  const entry = {
    id: theme.id,
    folder: theme.folder,
    name: String(theme.name || theme.id),
    order: Number.isFinite(Number(theme.order)) ? Number(theme.order) : 0,
    kind: theme.kind === "standby" ? "standby" : "theme",
    defaultTrackId: theme.defaultTrackId || null,
    tracks: [],
  };

  if (!fs.existsSync(sourceFolder) || !fs.statSync(sourceFolder).isDirectory()) {
    warn(`Theme "${theme.id}": folder missing (${sourceFolder}).`);
    return entry;
  }

  const allFiles = chooseFiles(
    fs
      .readdirSync(sourceFolder)
      .map((name) => path.join(sourceFolder, name))
      .filter((file) => fs.statSync(file).isFile())
  );
  // .mpeg is a legacy container: only fall back to it when the folder has nothing newer.
  const chosen = allFiles.some(({ ext }) => ext !== ".mpeg") ? allFiles.filter(({ ext }) => ext !== ".mpeg") : allFiles;
  if (!chosen.length) {
    warn(`Theme "${theme.id}": no supported audio (${SUPPORTED.join(", ")}).`);
    return entry;
  }

  const ownTokens = themeTokens(theme);
  const previousTracks = previousTrackMap(previous, theme.id);
  const usedIds = new Set();
  const destinationFolder = path.join(OUT_AUDIO, theme.id);
  ensureDir(destinationFolder);
  const keep = new Set();

  chosen.forEach(({ file, ext }, index) => {
    const fileName = path.basename(file);
    const base = path.basename(file, path.extname(file));
    let id = slugify(base);
    if (usedIds.has(id)) id = `${id}-${index + 1}`;
    usedIds.add(id);

    const foreign = [...tokenize(base)].filter(
      (token) => !ownTokens.has(token) && allTokens.get(token) && allTokens.get(token) !== theme.id
    );
    if (foreign.length) {
      warn(`Theme "${theme.id}": "${fileName}" looks like a "${allTokens.get(foreign[0])}" file. It stays in this theme because the folder decides; check /control.`);
    }

    const destination = path.join(destinationFolder, fileName);
    const copied = copyIfChanged(file, destination);
    keep.add(fileName);

    // Reuse the previous measurement for an unchanged file, so running a scan
    // without ffmpeg on PATH does not silently reset loudness gain to 1.
    const stale = copied ? null : previousTracks.get(fileName);
    const durationSec = probeDuration(destination) ?? (Number.isFinite(stale?.durationSec) ? stale.durationSec : null);
    const measuredLoudness = measureLoudness(destination);
    const loudnessLufs = measuredLoudness !== null ? measuredLoudness : Number.isFinite(stale?.loudnessLufs) ? stale.loudnessLufs : null;
    if (!durationSec) warn(`Theme "${theme.id}": could not measure duration of ${fileName}.`);
    entry.tracks.push({
      id,
      theme: theme.id,
      fileName,
      path: `/audio/themes/${theme.id}/${fileName}`,
      trackNo: index + 1,
      format: ext.slice(1),
      durationSec: durationSec ? Math.round(durationSec * 1000) / 1000 : null,
      loudnessLufs: loudnessLufs === null ? null : Math.round(loudnessLufs * 10) / 10,
      name: titleize(base),
    });
    log(`${theme.id}/${fileName}: ${durationSec ? durationSec.toFixed(2) + "s" : "duration ?"} ${loudnessLufs === null ? "loudness ?" : loudnessLufs.toFixed(1) + " LUFS"}`);
  });

  if (entry.defaultTrackId && !entry.tracks.some((track) => track.id === entry.defaultTrackId)) {
    warn(`Theme "${theme.id}": defaultTrackId "${entry.defaultTrackId}" matches no track id. The app will use the first track instead.`);
  }
  cleanCopies(destinationFolder, keep);
  return entry;
}

function main() {
  log(`source : ${SOURCE_DIR}`);
  log(`tools  : ffprobe ${hasFfprobe ? "yes" : "no"} · ffmpeg ${hasFfmpeg ? "yes" : "no"}`);
  if (!hasFfmpeg) warn("ffmpeg is not on PATH: loudness is not measured. Install ffmpeg and run npm run audio:scan again.");

  if (!fs.existsSync(SOURCE_DIR)) {
    warn(`Audio source folder not found: ${SOURCE_DIR}. Existing manifest left untouched.`);
    process.exitCode = 0;
    return;
  }
  if (!fs.existsSync(THEMES_FILE)) {
    warn(`Theme registry missing: ${THEMES_FILE}`);
    process.exitCode = 0;
    return;
  }

  const registry = readJson(THEMES_FILE);
  const themesConfig = Array.isArray(registry.themes) ? registry.themes : [];
  const allTokens = new Map();
  for (const theme of themesConfig) {
    for (const token of themeTokens(theme)) if (!allTokens.has(token)) allTokens.set(token, theme.id);
  }

  ensureDir(OUT_AUDIO);
  let previous = null;
  try {
    previous = readJson(OUT_MANIFEST);
  } catch {
    previous = null;
  }
  const themes = themesConfig
    .map((theme) => scanTheme(theme, allTokens, previous))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

  const configuredIds = new Set(themes.map((theme) => theme.id));
  for (const name of fs.existsSync(OUT_AUDIO) ? fs.readdirSync(OUT_AUDIO) : []) {
    if (configuredIds.has(name)) continue;
    const stale = path.join(OUT_AUDIO, name);
    if (fs.statSync(stale).isDirectory()) fs.rmSync(stale, { recursive: true, force: true });
  }

  const eventTypeThemes = {};
  for (const [eventTypeId, themeId] of Object.entries(registry.eventTypeThemes || {})) {
    if (configuredIds.has(themeId)) eventTypeThemes[eventTypeId] = themeId;
    else warn(`Event type "${eventTypeId}" points at unknown theme "${themeId}".`);
  }

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: path.basename(SOURCE_DIR),
    targetLoudnessLufs: Number.isFinite(Number(registry.targetLoudnessLufs)) ? Number(registry.targetLoudnessLufs) : -16,
    defaultThemeId: configuredIds.has(registry.defaultThemeId) ? registry.defaultThemeId : themes[0]?.id || null,
    eventTypeThemes,
    tools: { ffprobe: hasFfprobe, ffmpeg: hasFfmpeg },
    themes,
    warnings,
  };

  ensureDir(path.dirname(OUT_MANIFEST));
  fs.writeFileSync(OUT_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);

  const total = themes.reduce((sum, theme) => sum + theme.tracks.length, 0);
  log(`wrote ${path.relative(ROOT, OUT_MANIFEST)} (${themes.length} themes, ${total} tracks)`);
  if (warnings.length) log(`${warnings.length} warning(s) — shown on /control only.`);
}

main();
