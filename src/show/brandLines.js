/**
 * The three title lines on the standby and score screens (owner, 25 Nov 2026: "give total
 * control of it ... increase font, order etc in control login"):
 *
 *   primary   "BGS & SJB GROUP OF INSTITUTIONS"   (config.primaryBrand)
 *   fest      "BGS UTSAV 2026"                    (config.festName)
 *   occasion  "18th Founder's Day"                (config.occasion)
 *
 * config.brandLines = { lines: [{ id, size, visible }, ...], gap }
 *   - lines: all three, in stage order (top first)
 *   - size:  percent of the line's designed size, BRAND_SIZE_MIN..BRAND_SIZE_MAX
 *   - gap:   percent of the designed space between lines, BRAND_GAP_MIN..BRAND_GAP_MAX
 * The words themselves stay in festName / occasion / primaryBrand.
 */

export const BRAND_LINES = [
  { id: "primary", label: "Line: group name", field: "primaryBrand" },
  { id: "fest", label: "Line: fest name", field: "festName" },
  { id: "occasion", label: "Line: occasion", field: "occasion" },
];
export const BRAND_SIZE_MIN = 40;
export const BRAND_SIZE_MAX = 250;
export const BRAND_SIZE_STEP = 5;
export const BRAND_GAP_MIN = 0;
export const BRAND_GAP_MAX = 400;
export const BRAND_GAP_STEP = 25;

const IDS = BRAND_LINES.map((line) => line.id);

const clamp = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

export function defaultBrandLines() {
  return { lines: IDS.map((id) => ({ id, size: 100, visible: true })), gap: 100 };
}

/** Always a complete, valid setting: unknown ids dropped, missing lines appended at default. */
export function normalizeBrandLines(value) {
  const out = defaultBrandLines();
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  const seen = new Set();
  const lines = [];
  for (const line of Array.isArray(value.lines) ? value.lines : []) {
    if (!line || !IDS.includes(line.id) || seen.has(line.id)) continue;
    seen.add(line.id);
    lines.push({
      id: line.id,
      size: clamp(line.size, BRAND_SIZE_MIN, BRAND_SIZE_MAX, 100),
      visible: line.visible !== false,
    });
  }
  for (const id of IDS) if (!seen.has(id)) lines.push({ id, size: 100, visible: true });
  out.lines = lines;
  out.gap = clamp(value.gap, BRAND_GAP_MIN, BRAND_GAP_MAX, 100);
  return out;
}

/** Strict check for an incoming patch; returns an error message or "". */
export function brandLinesError(value) {
  const message = "Title lines must list group, fest and occasion once each, with sizes and spacing in range.";
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.lines)) return message;
  if (value.lines.length !== IDS.length) return message;
  const ids = new Set(value.lines.map((line) => line && line.id));
  if (ids.size !== IDS.length || IDS.some((id) => !ids.has(id))) return message;
  for (const line of value.lines) {
    const size = Number(line.size);
    if (!Number.isFinite(size) || size < BRAND_SIZE_MIN || size > BRAND_SIZE_MAX) return message;
    if (typeof line.visible !== "boolean") return message;
  }
  if (value.gap !== undefined) {
    const gap = Number(value.gap);
    if (!Number.isFinite(gap) || gap < BRAND_GAP_MIN || gap > BRAND_GAP_MAX) return message;
  }
  return "";
}
