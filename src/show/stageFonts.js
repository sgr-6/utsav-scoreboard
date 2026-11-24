/**
 * Stage font per theme (owner, 25 Nov 2026: "use the font in teachers day on overall project
 * but keep option to switch back to now existing font separately for each theme").
 *
 *  - "bevan": the Teacher's Dance lettering (Bevan, the heavy vintage slab) on every heading:
 *    standby title, intro title, score screen and countdown numbers. The default.
 *  - "theme": the theme's own lettering as it was before: Cinzel and the Great Vibes script on
 *    Folk and Semi Classical, Audiowide on Retro Metro (Teacher's Dance is Bevan either way).
 *
 * Keyed by event type id ("folk-dance", "classical-dance", ...). Any theme without a saved
 * choice uses Bevan. The older single "stageTypography" setting is kept in saved shows for
 * compatibility but no longer drives the stage.
 */

export const STAGE_FONT_OPTIONS = [
  { id: "bevan", label: "Bevan (Teacher's Dance font)" },
  { id: "theme", label: "Theme's own font" },
];
export const DEFAULT_STAGE_FONT = "bevan";
const IDS = new Set(STAGE_FONT_OPTIONS.map((option) => option.id));
const KEY = /^[a-z0-9][a-z0-9-]{0,59}$/;

export function isStageFont(value) {
  return IDS.has(value);
}

/** A clean { eventTypeId: "bevan" | "theme" } map; unknown keys and values are dropped. */
export function normalizeStageFonts(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, font] of Object.entries(value)) {
    if (KEY.test(key) && IDS.has(font)) out[key] = font;
  }
  return out;
}

export function stageFontFor(config, eventTypeId) {
  const fonts = config && config.stageFonts;
  const chosen = fonts && eventTypeId ? fonts[eventTypeId] : null;
  return IDS.has(chosen) ? chosen : DEFAULT_STAGE_FONT;
}

/** Score screen: "BGS UTSAV 2026" under the Swamiji portrait, on unless switched off. */
export function showRevealFestCaption(config) {
  return !(config && config.revealFestCaption === false);
}
