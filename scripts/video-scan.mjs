/**
 * Offline countdown-video scanner.
 *
 * Scans public/video/countdown/<category>/ in place: the subfolder name is the
 * event-type id, so adding a category later needs only a folder, a video file and
 * its config entry — no code changes. Every .mp4 in a category folder appears in
 * that category's /control dropdown.
 *
 * Probes duration/resolution with ffprobe when available (MP4 mvhd header is the
 * duration fallback), reads optional <video>.json sidecars for cue points, and
 * writes public/video-manifest.json. Video files are never modified or deleted.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { VIDEO_CUE_DEFAULTS } from "../src/show/countdownVideoConfig.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCAN_DIR = path.resolve(process.env.SHOW_VIDEO_DIR || path.join(ROOT, "public", "video", "countdown"));
const OUT_MANIFEST = path.join(ROOT, "public", "video-manifest.json");
const SUPPORTED = [".mp4", ".m4v", ".webm"];

const log = (...args) => console.log("[video:scan]", ...args);
const warnings = [];
const warn = (message) => {
  warnings.push(message);
  console.warn("[video:scan] WARN", message);
};

const slugify = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "video";
const titleize = (text) =>
  String(text).replace(/[_-]+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase()) || String(text);

function commandWorks(command, args) {
  try {
    return spawnSync(command, args, { encoding: "utf8", timeout: 15000, windowsHide: true }).status === 0;
  } catch {
    return false;
  }
}

const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const hasFfprobe = commandWorks(FFPROBE, ["-version"]);

function probeVideo(file) {
  if (!hasFfprobe) return null;
  const result = spawnSync(
    FFPROBE,
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate:format=duration", "-of", "json", file],
    { encoding: "utf8", timeout: 30000, windowsHide: true }
  );
  if (result.status !== 0) return null;
  try {
    const parsed = JSON.parse(result.stdout);
    const stream = (parsed.streams || [])[0] || {};
    const duration = Number(parsed.format && parsed.format.duration);
    const [num, den] = String(stream.r_frame_rate || "0/1").split("/").map(Number);
    return {
      durationSec: Number.isFinite(duration) && duration > 0 ? duration : null,
      width: Number(stream.width) || null,
      height: Number(stream.height) || null,
      fps: num > 0 && den > 0 ? Math.round((num / den) * 100) / 100 : null,
    };
  } catch {
    return null;
  }
}

/** Duration straight from the MP4 mvhd box, so a scan without ffprobe still works. */
/** Head and tail chunks, so moov-at-end MP4s still expose mvhd/tkhd. */
function readProbeChunks(file, headBytes) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(Math.min(size, headBytes));
    fs.readSync(fd, head, 0, head.length, 0);
    const chunks = [head];
    if (size > head.length) {
      const tailSize = Math.min(size, 4 * 1024 * 1024);
      const tail = Buffer.alloc(tailSize);
      fs.readSync(fd, tail, 0, tail.length, size - tailSize);
      chunks.push(tail);
    }
    return chunks;
  } finally {
    fs.closeSync(fd);
  }
}

function mp4HeaderDuration(file) {
  let chunks;
  try {
    chunks = readProbeChunks(file, 2 * 1024 * 1024);
  } catch {
    return null;
  }
  for (const buffer of chunks) {
    const index = buffer.indexOf("mvhd", 0, "ascii");
    if (index < 0) continue;
    try {
      const version = buffer[index + 4];
      if (version === 1) {
        const timescale = buffer.readUInt32BE(index + 24);
        const duration = Number(buffer.readBigUInt64BE(index + 28));
        return timescale ? duration / timescale : null;
      }
      const timescale = buffer.readUInt32BE(index + 16);
      const duration = buffer.readUInt32BE(index + 20);
      return timescale ? duration / timescale : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Display size straight from the video track's tkhd box (16.16 fixed point). */
function mp4HeaderSize(file) {
  let chunks;
  try {
    chunks = readProbeChunks(file, 4 * 1024 * 1024);
  } catch {
    return null;
  }
  for (const buffer of chunks) {
    let index = 0;
    while ((index = buffer.indexOf("tkhd", index, "ascii")) >= 0) {
      const boxStart = index - 4;
      if (boxStart >= 0) {
        const boxSize = buffer.readUInt32BE(boxStart);
        const end = boxStart + boxSize;
        if (boxSize >= 8 && end <= buffer.length) {
          const width = buffer.readUInt32BE(end - 8) / 65536;
          const height = buffer.readUInt32BE(end - 4) / 65536;
          if (width >= 1 && height >= 1) return { width: Math.round(width), height: Math.round(height) };
        }
      }
      index += 4;
    }
  }
  return null;
}

function readSidecar(file) {
  const sidecar = file.slice(0, -path.extname(file).length) + ".json";
  if (!fs.existsSync(sidecar)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(sidecar, "utf8"));
    const cues = {};
    for (const key of ["startOffset", "burstTime", "countdownEnd"]) {
      if (parsed[key] !== undefined && Number.isFinite(Number(parsed[key]))) cues[key] = Number(parsed[key]);
      else if (parsed[key] !== undefined) warn(`${path.basename(sidecar)}: "${key}" is not a number; using the default.`);
    }
    return cues;
  } catch {
    warn(`${path.basename(sidecar)}: unreadable sidecar; using default cue points.`);
    return {};
  }
}

function resolveCues(file, durationSec) {
  const cues = { ...VIDEO_CUE_DEFAULTS, ...readSidecar(file) };
  const duration = Number(durationSec) > 0 ? Number(durationSec) : null;
  if (duration) {
    cues.startOffset = Math.min(Math.max(cues.startOffset, 0), Math.max(0, duration - 0.5));
    cues.burstTime = Math.min(Math.max(cues.burstTime, cues.startOffset + 0.5), duration);
    cues.countdownEnd = Math.min(Math.max(cues.countdownEnd, cues.burstTime), duration);
  } else {
    cues.burstTime = Math.max(cues.burstTime, cues.startOffset + 0.5);
    cues.countdownEnd = Math.max(cues.countdownEnd, cues.burstTime);
  }
  for (const key of ["startOffset", "burstTime", "countdownEnd"]) cues[key] = Math.round(cues[key] * 1000) / 1000;
  return cues;
}

function previousVideoMap(previous) {
  return new Map(((previous && previous.videos) || []).map((video) => [`${video.theme}/${video.fileName}`, video]));
}

function scanCategory(category, previousVideos) {
  const folder = path.join(SCAN_DIR, category);
  const files = fs
    .readdirSync(folder)
    .filter((name) => SUPPORTED.includes(path.extname(name).toLowerCase()))
    .filter((name) => fs.statSync(path.join(folder, name)).isFile())
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  if (!files.length) {
    warn(`Category "${category}": folder has no supported video (${SUPPORTED.join(", ")}).`);
    return [];
  }

  const usedIds = new Set();
  return files.map((fileName, index) => {
    const file = path.join(folder, fileName);
    const base = path.basename(fileName, path.extname(fileName));
    let id = slugify(base);
    if (usedIds.has(id)) id = `${id}-${index + 1}`;
    usedIds.add(id);

    const stat = fs.statSync(file);
    const stale = previousVideos.get(`${category}/${fileName}`);
    const unchanged = stale && stale.size === stat.size && stale.mtimeMs === stat.mtimeMs;
    const probed = probeVideo(file);
    const header = path.extname(fileName).toLowerCase() !== ".webm" ? mp4HeaderSize(file) : null;
    const durationSec =
      (probed && probed.durationSec) ??
      (path.extname(fileName).toLowerCase() !== ".webm" ? mp4HeaderDuration(file) : null) ??
      (unchanged && Number.isFinite(stale.durationSec) ? stale.durationSec : null);
    if (!durationSec) warn(`Category "${category}": could not measure duration of ${fileName}; default cue points are used.`);

    const cues = resolveCues(file, durationSec);
    const entry = {
      id,
      theme: category,
      fileName,
      path: `/video/countdown/${category}/${fileName}`,
      name: titleize(base),
      durationSec: durationSec ? Math.round(durationSec * 1000) / 1000 : null,
      width: (probed && probed.width) || (header && header.width) || (unchanged ? stale.width : null) || null,
      height: (probed && probed.height) || (header && header.height) || (unchanged ? stale.height : null) || null,
      fps: (probed && probed.fps) || (unchanged ? stale.fps : null) || null,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      ...cues,
    };
    log(`${category}/${fileName}: ${entry.durationSec ? entry.durationSec.toFixed(2) + "s" : "duration ?"} ${entry.width || "?"}×${entry.height || "?"} · start ${cues.startOffset}s · burst ${cues.burstTime}s`);
    return entry;
  });
}

function main() {
  log(`folder : ${SCAN_DIR}`);
  log(`tools  : ffprobe ${hasFfprobe ? "yes" : "no"}`);
  if (!hasFfprobe) warn("ffprobe is not on PATH: duration and resolution come from the MP4 header, frame rate stays unknown. Set FFPROBE_PATH and run npm run video:scan again for full metadata.");

  let previous = null;
  try {
    previous = JSON.parse(fs.readFileSync(OUT_MANIFEST, "utf8"));
  } catch {
    previous = null;
  }
  const previousVideos = previousVideoMap(previous);

  let videos = [];
  if (!fs.existsSync(SCAN_DIR)) {
    warn(`Video folder not found: ${SCAN_DIR}. Every category keeps the standard countdown.`);
  } else {
    const categories = fs
      .readdirSync(SCAN_DIR)
      .filter((name) => fs.statSync(path.join(SCAN_DIR, name)).isDirectory())
      .sort((a, b) => a.localeCompare(b));
    videos = categories.flatMap((category) => scanCategory(category, previousVideos));
  }

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    defaults: VIDEO_CUE_DEFAULTS,
    tools: { ffprobe: hasFfprobe },
    videos,
    warnings,
  };
  fs.mkdirSync(path.dirname(OUT_MANIFEST), { recursive: true });
  fs.writeFileSync(OUT_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  log(`wrote ${path.relative(ROOT, OUT_MANIFEST)} (${videos.length} video${videos.length === 1 ? "" : "s"})`);
  if (warnings.length) log(`${warnings.length} warning(s) — shown on /control only.`);
}

main();