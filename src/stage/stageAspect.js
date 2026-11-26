/**
 * Screen shape for the stage (owner, 26 Nov 2026: "the stage setup is for 1:1 ratio please
 * gracefully set up everything for that ratio"). Screens narrower than 3:2 (1:1, 5:4, 4:3)
 * use the square layouts in style.css (`.stage-root[data-aspect="square"]`), designed on a
 * 1350 x 1350 base; wider screens keep the original 1920 x 1080 design.
 */
export const SQUARE_BASE = 1350;
export const SQUARE_MAX_RATIO = 1.5;

export function isSquareScreen(width, height) {
  const w = Number(width);
  const h = Number(height);
  return w > 0 && h > 0 && w / h < SQUARE_MAX_RATIO;
}
