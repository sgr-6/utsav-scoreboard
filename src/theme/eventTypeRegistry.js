/**
 * Event-type theme registry.
 *
 * A pack is pure data (palette, backdrop kind, motion, particles, typography), so a new
 * event type is added by writing one entry into server/seed.json plus optional assets —
 * no renderer changes. Anything a pack omits falls back to DEFAULT_PACK.
 *
 * THEME_PACKS holds the named festival themes (classical / folk / semiclassical). An event
 * type can point at one with `"pack": { "theme": "folk" }` and still override individual
 * fields on top, so a whole new theme is added by data alone.
 */

export const BACKDROP_KINDS = ["marigold", "temple", "rangoli", "deco", "classical", "chalkboard", "metro", "spotlight"];

const DEFAULT_PACK = {
  palette: {
    primary: "#ffd23f",
    secondary: "#e01e5a",
    accent: "#3fd8ff",
    glow: "rgba(255, 210, 63, 0.4)",
    ink: "#fff8ea",
    deep: "#160a14",
  },
  backdrop: { kind: "spotlight", layers: 4, speed: 1 },
  motion: { intro: "royalAscent", easing: "cubic-bezier(0.16, 1, 0.3, 1)", staggerMs: 150 },
  particles: { type: "glitter", density: 0.7, colors: ["#ffd23f", "#ff8a1f", "#3fd8ff"] },
  glitter: 0.7,
  typography: { title: "Bevan", subtitle: "Bevan" },
  audio: { track: "/assets/audio/royal_loop.ogg" },
  border: {
    metal: { light: "#fff7d6", mid: "#f7d774", dark: "#c58f1c" },
    chrome: "#eaf4ff",
    motif: "filigree",
    intensity: 0.8,
    speed: 1,
  },
};

export const THEME_PACKS = {
  folk: {
    palette: {
      primary: "#ff8a1f",
      secondary: "#ed6276",
      accent: "#ffd76d",
      glow: "rgba(255, 119, 82, 0.45)",
      ink: "#fff6e8",
      deep: "#300d23",
    },
    backdrop: { kind: "marigold", layers: 5, speed: 1 },
    motion: { intro: "royalAscent", easing: "cubic-bezier(0.16, 1, 0.3, 1)", staggerMs: 140 },
    particles: { type: "petals", density: 0.7, colors: ["#ffd23f", "#ff8a1f", "#e01e5a"] },
    glitter: 0.85,
    typography: { title: "Bevan", subtitle: "Bevan" },
    audio: { track: "/assets/audio/royal_loop.ogg" },
    border: {
      metal: { light: "#fff3d6", mid: "#ffcf6b", dark: "#b06a12" },
      chrome: "#ffe3c2",
      motif: "garland",
      intensity: 0.85,
      speed: 1.15,
    },
  },
  semiclassical: {
    palette: {
      primary: "#edc479",
      secondary: "#297c79",
      accent: "#e7af83",
      glow: "rgba(74, 173, 160, 0.4)",
      ink: "#fff9e6",
      deep: "#071f25",
    },
    backdrop: { kind: "temple", layers: 4, speed: 0.75 },
    motion: { intro: "crestElevate", easing: "cubic-bezier(0.22, 1, 0.36, 1)", staggerMs: 170 },
    particles: { type: "glitter", density: 0.85, colors: ["#ffd700", "#fff1a8", "#f59f00"] },
    glitter: 0.9,
    typography: { title: "Bevan", subtitle: "Bevan" },
    audio: { track: "/assets/audio/royal_loop.ogg" },
    border: {
      metal: { light: "#fffbe6", mid: "#ffd700", dark: "#8a5a00" },
      chrome: "#fff6e0",
      motif: "arch",
      intensity: 0.85,
      speed: 0.9,
    },
  },
  classical: {
    palette: {
      primary: "#f2c45c",
      secondary: "#681c4b",
      accent: "#f7e8c4",
      glow: "rgba(218, 171, 95, 0.34)",
      ink: "#fff6e8",
      deep: "#200c26",
    },
    backdrop: { kind: "classical", layers: 5, speed: 0.75 },
    motion: { intro: "panoramicReveal", easing: "cubic-bezier(0.33, 1, 0.68, 1)", staggerMs: 200 },
    particles: { type: "glitter", density: 0.8, colors: ["#f2c45c", "#fff3d2", "#e58a6a"] },
    glitter: 1,
    typography: { title: "Bevan", subtitle: "Bevan" },
    audio: { track: "/assets/audio/royal_loop.ogg" },
    border: {
      metal: { light: "#fff8de", mid: "#f2c45c", dark: "#a8701a" },
      chrome: "#fff0d0",
      motif: "filigree",
      intensity: 0.9,
      speed: 0.85,
    },
  },
  teachers: {
    palette: {
      primary: "#E8B84A",
      secondary: "#2E5A4C",
      accent: "#E8B84A",
      glow: "rgba(242, 239, 230, 0.18)",
      ink: "#F2EFE6",
      deep: "#1F3B33",
    },
    backdrop: { kind: "chalkboard", layers: 4, speed: 0.6 },
    motion: { intro: "chalkRise", easing: "cubic-bezier(0.16, 1, 0.3, 1)", staggerMs: 180 },
    particles: { type: "chalk", density: 0.45, colors: ["#F2EFE6", "#F2EFE6"] },
    glitter: 0.4,
    typography: { title: "Bevan", subtitle: "Bevan" },
    audio: { track: "/assets/audio/royal_loop.ogg" },
    border: {
      metal: { light: "#fff7d6", mid: "#f7d774", dark: "#c58f1c" },
      chrome: "#eaf4ff", motif: "filigree", intensity: 0.8, speed: 1,
    },
    // Owner-supplied score badge for Teacher's Dance only; its labels are part of the artwork.
    // Split at the solid dark ring: the petal border turns, the labelled centre stays still.
    scoreBadge: {
      ring: "/assets/themes/teachers/score/teachers-score-ring.webp",
      core: "/assets/themes/teachers/score/teachers-score-core.webp",
    },
  },
  retrometro: {
    palette: {
      primary: "#B6FF3B",
      secondary: "#2F6BFF",
      accent: "#B6FF3B",
      glow: "rgba(47, 107, 255, 0.35)",
      ink: "#D9DCE1",
      deep: "#0B0B0F",
    },
    backdrop: { kind: "metro", layers: 4, speed: 1 },
    motion: { intro: "metroSlide", easing: "cubic-bezier(0.22, 1, 0.36, 1)", staggerMs: 110 },
    particles: { type: "neon", density: 0.6, colors: ["#B6FF3B", "#2F6BFF"] },
    glitter: 0.75,
    typography: { title: "Audiowide", subtitle: "Bevan" },
    audio: { track: "/assets/audio/royal_loop.ogg" },
    border: {
      metal: { light: "#fff7d6", mid: "#f7d774", dark: "#c58f1c" },
      chrome: "#eaf4ff", motif: "filigree", intensity: 0.8, speed: 1,
    },
  },
};

function mergePack(base, overrides) {
  return {
    palette: { ...base.palette, ...(overrides.palette || {}) },
    backdrop: { ...base.backdrop, ...(overrides.backdrop || {}) },
    motion: { ...base.motion, ...(overrides.motion || {}) },
    particles: { ...base.particles, ...(overrides.particles || {}) },
    glitter: overrides.glitter !== undefined ? overrides.glitter : base.glitter,
    typography: { ...base.typography, ...(overrides.typography || {}) },
    audio: { ...base.audio, ...(overrides.audio || {}) },
    border: {
      ...(base.border || {}),
      ...(overrides.border || {}),
      metal: { ...((base.border || {}).metal || {}), ...((overrides.border || {}).metal || {}) },
    },
    scoreBadge: overrides.scoreBadge !== undefined ? overrides.scoreBadge : base.scoreBadge,
  };
}

/** Merge two already-resolved pack objects, keeping keys such as `theme`. */
function mergePackData(base, overrides) {
  return { ...(base || {}), ...(overrides || {}), ...mergePack(base || {}, overrides || {}) };
}

export function resolvePack(eventType) {
  const pack = (eventType && eventType.pack) || {};
  const theme = typeof pack.theme === "string" ? THEME_PACKS[pack.theme] : null;
  const base = theme ? mergePack(DEFAULT_PACK, theme) : DEFAULT_PACK;
  const { theme: _themeKey, ...overrides } = pack;
  return mergePack(base, overrides);
}

/** Fill only a missing pack audio track from the seed; never overwrite saved configuration. */
export function mergeAudioTrackDefaults(savedTypes = [], seedTypes = []) {
  const byId = new Map(seedTypes.map((type) => [type.id, type]));
  return savedTypes.map((type) => {
    if (type.pack && (type.pack.$ref || (type.pack.audio && type.pack.audio.track))) return type;
    const seedType = byId.get(type.id);
    const seedTrack = seedType && seedType.pack && seedType.pack.audio && seedType.pack.audio.track;
    if (!seedTrack) return type;
    return { ...type, pack: { ...(type.pack || {}), audio: { ...((type.pack || {}).audio || {}), track: seedTrack } } };
  });
}

/** Add missing seed types, preserving saved choices and any legacy type still used by an entry. */
export function mergeEventTypeDefaults(savedTypes = [], seedTypes = [], entries = []) {
  const retired = new Set(["drama", "singing", "fashion-show"]);
  const used = new Set(entries.map((entry) => entry.eventTypeId));
  const saved = mergeAudioTrackDefaults(savedTypes, seedTypes)
    .filter((type) => !retired.has(type.id) || used.has(type.id));
  const known = new Set(saved.map((type) => type.id));
  const missing = seedTypes.filter((type) => !known.has(type.id) && (!retired.has(type.id) || used.has(type.id)));
  return [...saved, ...missing];
}

/** Writes the pack onto a container as CSS custom properties; all stage CSS reads these. */
export function applyPackVars(container, pack) {
  if (!container) return;
  const { palette, motion, typography, border } = pack;
  const style = container.style;
  style.setProperty("--pk-primary", palette.primary);
  style.setProperty("--pk-secondary", palette.secondary);
  style.setProperty("--pk-accent", palette.accent);
  style.setProperty("--pk-glow", palette.glow);
  style.setProperty("--pk-ink", palette.ink);
  style.setProperty("--pk-deep", palette.deep);
  style.setProperty("--pk-easing", motion.easing);
  style.setProperty("--pk-stagger", `${motion.staggerMs}ms`);
  style.setProperty("--pk-font-title", `"${typography.title}", serif`);
  style.setProperty("--pk-font-sub", `"${typography.subtitle}", sans-serif`);
  if (pack.glitter !== undefined) style.setProperty("--pk-glitter", String(pack.glitter));
  if (border) {
    style.setProperty("--pk-border-light", border.metal.light);
    style.setProperty("--pk-border-mid", border.metal.mid);
    style.setProperty("--pk-border-dark", border.metal.dark);
    style.setProperty("--pk-border-chrome", border.chrome);
    style.setProperty("--pk-border-intensity", String(border.intensity));
  }
}

export function findEventType(eventTypes, id) {
  return eventTypes.find((t) => t.id === id) || null;
}

/**
 * Packs may reference another event type's pack ({ "$ref": "folk-dance" }) so a stub
 * category inherits a finished look. Both the server and the rehearsal adapter resolve
 * refs through here, so clients always receive a complete pack.
 */
export function resolvePackRefs(eventTypes) {
  const byId = new Map(eventTypes.map((t) => [t.id, t]));
  return eventTypes.map((type) => {
    if (!type.pack || !type.pack.$ref) return type;
    const source = byId.get(type.pack.$ref);
    if (!source || !source.pack) return { ...type, pack: null };
    const { $ref: ref, ...overrides } = type.pack;
    return { ...type, pack: mergePackData(source.pack, overrides), inheritsPack: ref };
  });
}

export function packFor(eventTypes, eventTypeId) {
  return resolvePack(findEventType(eventTypes, eventTypeId));
}
