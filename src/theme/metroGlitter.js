/* RETRO METRO background glitter styles (owner, 24 Nov 2026), switched from /control:
   - "lights"  rising colourful bokeh, glow dots and sparks
   - "streaks" rising light streaks, red/gold at the top to blue at the bottom
   - "both"    both together (default)
   - "off"     no glitter, only the drawn disco scene
   The server, the rehearsal backend, the control panel and the stage all read this list. */
export const METRO_GLITTER_OPTIONS = [
  { id: "both", label: "Lights + streaks" },
  { id: "lights", label: "Colour lights" },
  { id: "streaks", label: "Light streaks" },
  { id: "off", label: "Off" },
];
export const DEFAULT_METRO_GLITTER = "both";

export function isMetroGlitter(value) {
  return METRO_GLITTER_OPTIONS.some((option) => option.id === value);
}

export function normalizeMetroGlitter(value) {
  return isMetroGlitter(value) ? value : DEFAULT_METRO_GLITTER;
}
