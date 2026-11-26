/**
 * Score screen layout (owner, 26 Nov 2026: "how about swamiji goes at top and total scores move
 * to left at scores screen ... keep an option to switch in control"). Chosen in Control -> Show
 * settings; the stage switches at once (data-reveal-layout on .stage-root, style.css).
 *   classic   Swamiji left, total score in the middle, judges right (the original layout)
 *   guru-top  Swamiji at the top, then the team, then the total on the left and the judges right
 */
export const REVEAL_LAYOUTS = [
  { id: "classic", label: "Swamiji left · score in the middle" },
  { id: "guru-top", label: "Swamiji at the top · score on the left" },
];
export const DEFAULT_REVEAL_LAYOUT = "classic";

export function isRevealLayout(value) {
  return REVEAL_LAYOUTS.some((layout) => layout.id === value);
}

export function normalizeRevealLayout(value) {
  return isRevealLayout(value) ? value : DEFAULT_REVEAL_LAYOUT;
}

/* Intro brand line (owner, 26 Nov 2026: "keep option to move sjb bgs logo above sjb bgs inst...
   text"): the BGS & SJB emblem beside the institution name (original) or above it. */
export const BRAND_LOGO_POSITIONS = [
  { id: "beside", label: "Logo beside the name" },
  { id: "above", label: "Logo above the name" },
];
export const DEFAULT_BRAND_LOGO_POSITION = "beside";

export function isBrandLogoPosition(value) {
  return BRAND_LOGO_POSITIONS.some((option) => option.id === value);
}

export function normalizeBrandLogoPosition(value) {
  return isBrandLogoPosition(value) ? value : DEFAULT_BRAND_LOGO_POSITION;
}
