import { escapeHtml } from "../util/html.js";

export const STICKER_THEMES = ["teachers", "retrometro"];
const SLOTS = ["left-upper", "left-lower", "right-upper", "right-lower"];
const FILE_PATTERN = /^[a-z0-9][a-z0-9_-]*\.(png|webp)$/i;

export function normalizeStickers(manifest) {
  const used = new Set();
  return (Array.isArray(manifest?.stickers) ? manifest.stickers : []).flatMap((item) => {
    if (!item || !FILE_PATTERN.test(item.file || "") || !SLOTS.includes(item.slot) || used.has(item.slot)) return [];
    used.add(item.slot);
    const size = Number(item.size);
    const rotation = Number(item.rotation);
    return [{
      file: item.file,
      slot: item.slot,
      size: Number.isFinite(size) ? Math.min(200, Math.max(140, size)) : 180,
      rotation: Number.isFinite(rotation) ? Math.min(8, Math.max(-8, rotation)) : 0,
    }];
  });
}

export async function loadStickerManifest(theme) {
  if (!STICKER_THEMES.includes(theme)) return { stickers: [] };
  return fetch(`/assets/themes/${theme}/stickers/stickers.json`, { cache: "no-store" })
    .then((response) => response.ok ? response.json() : { stickers: [] })
    .catch(() => ({ stickers: [] }));
}

export function renderIntroStickers(theme, manifest) {
  if (!STICKER_THEMES.includes(theme)) return "";
  const stickers = normalizeStickers(manifest);
  if (!stickers.length) return "";
  return `<div class="intro-sticker-stage">${stickers.map((item, index) => `<div class="intro-sticker" data-slot="${item.slot}" style="--sticker-size:${item.size}px;--sticker-rotation:${item.rotation}deg;--sticker-delay:${(.3 + index * .18).toFixed(2)}s"><div class="intro-sticker-pop"><img src="/assets/themes/${theme}/stickers/${escapeHtml(item.file)}" alt="" aria-hidden="true" draggable="false" /></div></div>`).join("")}</div>`;
}
