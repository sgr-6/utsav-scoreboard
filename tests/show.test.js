import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve, PHASE, ACTION, INTRO_DURATION_MS } from "../src/show/stateMachine.js";
import {
  parseScore,
  computeTotal,
  formatScore,
  summarizeEntry,
  buildLeaderboard,
} from "../src/show/scoring.js";
import { resolvePack, resolvePackRefs, mergeAudioTrackDefaults, BACKDROP_KINDS } from "../src/theme/eventTypeRegistry.js";
import { backdropKind, backdropSvg, renderBackdrop, borderSvg, stageBorder } from "../src/stage/backdrops.js";
import { cinematicAsset, cinematicCast, renderCinematicIntro, renderCinematicScenery } from "../src/stage/cinematic.js";
import { shouldPlayReveal } from "../src/stage/revealGuard.js";
import { normalizeStickers, renderIntroStickers } from "../src/stage/stickers.js";

const ctx = (over = {}) => ({
  phase: PHASE.STANDBY,
  paused: false,
  force: false,
  standbyMode: null,
  allSlotsFilled: true,
  filledCount: 3,
  judgeCount: 3,
  hasPreviousEntry: false,
  hasNextEntry: true,
  ...over,
});

describe("show state machine", () => {
  it("walks the full happy path for one performance", () => {
    const path = [
      [PHASE.STANDBY, ACTION.START, PHASE.INTRO],
      [PHASE.INTRO, ACTION.NEXT, PHASE.SCORE_COUNTDOWN],
      [PHASE.SCORE_COUNTDOWN, ACTION.NEXT, PHASE.SCORE_REVEAL],
      [PHASE.SCORE_REVEAL, ACTION.BACK_TO_STANDBY, PHASE.STANDBY],
    ];
    for (const [phase, action, expected] of path) {
      const result = resolve(phase, action, ctx({ phase, hasPublishedReveal: true }));
      expect(result.ok, `${phase} + ${action} => ${result.reason}`).toBe(true);
      expect(result.phase).toBe(expected);
    }
  });

  it("keeps the score on screen after the reveal", () => {
    const result = resolve(PHASE.SCORE_REVEAL, ACTION.NEXT, ctx({ phase: PHASE.SCORE_REVEAL }));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Go to Standby/);
  });

  it("moves to standby with the next entry pre-selected when the operator leaves the score screen", () => {
    const result = resolve(PHASE.SCORE_REVEAL, ACTION.BACK_TO_STANDBY,
      ctx({ phase: PHASE.SCORE_REVEAL, hasPublishedReveal: true }));
    expect(result.phase).toBe(PHASE.STANDBY);
    expect(result.entryDelta).toBe(1);
    expect(result.standbyMode).toBe("between");
  });

  it("uses final standby after the last entry and refuses to restart the show", () => {
    const toStandby = resolve(PHASE.SCORE_REVEAL, ACTION.BACK_TO_STANDBY,
      ctx({ phase: PHASE.SCORE_REVEAL, hasPublishedReveal: true, hasNextEntry: false }));
    expect(toStandby.phase).toBe(PHASE.STANDBY);
    expect(toStandby.standbyMode).toBe("final");
    const restart = resolve(PHASE.STANDBY, ACTION.START, ctx({ phase: PHASE.STANDBY, standbyMode: "final" }));
    expect(restart.ok).toBe(false);
  });

  it("replays the same team's show from the score screen", () => {
    const result = resolve(PHASE.SCORE_REVEAL, ACTION.REPLAY_SHOW,
      ctx({ phase: PHASE.SCORE_REVEAL, hasPublishedReveal: true }));
    expect(result.ok).toBe(true);
    expect(result.phase).toBe(PHASE.INTRO);
    expect(result.startAutoFrom).toBe(1);
    expect(result.replay).toBe(true);
    expect(resolve(PHASE.STANDBY, ACTION.REPLAY_SHOW, ctx()).ok).toBe(false);
  });

  it("keeps the legacy result hold as a single-press reveal alias", () => {
    const toStandby = resolve("RESULT_HOLD", ACTION.BACK_TO_STANDBY,
      ctx({ phase: "RESULT_HOLD", hasPublishedReveal: true }));
    expect(toStandby.phase).toBe(PHASE.STANDBY);

    const back = resolve("RESULT_HOLD", ACTION.PREVIOUS, ctx({ phase: "RESULT_HOLD" }));
    expect(back.phase).toBe(PHASE.SCORE_COUNTDOWN);
  });

  it("starts the pre-selected team from between-team standby", () => {
    const result = resolve(PHASE.STANDBY, ACTION.NEXT, ctx({ phase: PHASE.STANDBY, standbyMode: "between" }));
    expect(result.phase).toBe(PHASE.INTRO);
    expect(result.standbyMode).toBeNull();
  });

  it("keeps skip as a direct jump to the next intro", () => {
    const result = resolve(PHASE.SCORE_REVEAL, ACTION.SKIP, ctx({ phase: PHASE.SCORE_REVEAL }));
    expect(result.phase).toBe(PHASE.INTRO);
    expect(result.standbyMode).toBeUndefined();
  });

  it("refuses to reveal while judge slots are unfilled, and allows a forced reveal", () => {
    const blocked = resolve(PHASE.INTRO, ACTION.NEXT, ctx({ phase: PHASE.INTRO, allSlotsFilled: false, filledCount: 1 }));
    expect(blocked.ok).toBe(false);
    expect(blocked.reason).toMatch(/1 of 3/);

    const forced = resolve(PHASE.INTRO, ACTION.NEXT, ctx({ phase: PHASE.INTRO, allSlotsFilled: false, filledCount: 1, force: true }));
    expect(forced.ok).toBe(true);
    expect(forced.phase).toBe(PHASE.SCORE_COUNTDOWN);
  });

  it("refuses to reveal when no judge has scored, even when forced", () => {
    const empty = { phase: PHASE.INTRO, allSlotsFilled: false, filledCount: 0, judgeCount: 3 };
    const next = resolve(PHASE.INTRO, ACTION.NEXT, ctx({ ...empty, force: true }));
    expect(next.ok).toBe(false);
    expect(next.reason).toMatch(/No judge scores/);

    const now = resolve(PHASE.INTRO, ACTION.REVEAL_NOW, ctx(empty));
    expect(now.ok).toBe(false);
  });

  it("locks scores when entering countdown and publishes the reveal on reveal", () => {
    const countdown = resolve(PHASE.INTRO, ACTION.REVEAL_NOW, ctx({ phase: PHASE.INTRO }));
    expect(countdown.effects).toContain("lockScores");

    const reveal = resolve(PHASE.SCORE_COUNTDOWN, ACTION.REVEAL_NOW, ctx({ phase: PHASE.SCORE_COUNTDOWN }));
    expect(reveal.effects).toContain("publishReveal");
  });

  it("re-opens scoring by retracting the reveal and unlocking scores", () => {
    const result = resolve(PHASE.SCORE_REVEAL, ACTION.REOPEN_SCORING, ctx({ phase: PHASE.SCORE_REVEAL }));
    expect(result.ok).toBe(true);
    expect(result.phase).toBe(PHASE.INTRO);
    expect(result.effects).toEqual(expect.arrayContaining(["retractReveal", "unlockScores"]));
  });

  it("replays the intro without changing entry", () => {
    const result = resolve(PHASE.INTRO, ACTION.REPLAY_INTRO, ctx({ phase: PHASE.INTRO }));
    expect(result.phase).toBe(PHASE.INTRO);
    expect(result.replay).toBe(true);
    expect(result.entryDelta).toBe(0);
  });

  it("replays the countdown without unlocking scores", () => {
    const result = resolve(PHASE.SCORE_COUNTDOWN, ACTION.REPLAY_COUNTDOWN, ctx({ phase: PHASE.SCORE_COUNTDOWN }));
    expect(result.ok).toBe(true);
    expect(result.phase).toBe(PHASE.SCORE_COUNTDOWN);
    expect(result.replayCountdown).toBe(true);
    expect(result.effects || []).not.toContain("unlockScores");
    expect(result.effects || []).not.toContain("publishReveal");
  });

  it("refuses to replay the countdown outside the countdown", () => {
    for (const phase of [PHASE.STANDBY, PHASE.SCORE_REVEAL, PHASE.INTRO]) {
      expect(resolve(phase, ACTION.REPLAY_COUNTDOWN, ctx({ phase })).ok).toBe(false);
    }
  });

  it("reset entry clears scores and returns to intro", () => {
    const result = resolve(PHASE.SCORE_REVEAL, ACTION.RESET_ENTRY, ctx({ phase: PHASE.SCORE_REVEAL }));
    expect(result.phase).toBe(PHASE.INTRO);
    expect(result.effects).toContain("clearScores");
  });

  it("skips forward to the next entry from any performance phase", () => {
    for (const phase of [PHASE.INTRO, "PERFORMANCE", "JUDGING"]) {
      const result = resolve(phase, ACTION.SKIP, ctx({ phase }));
      expect(result.phase).toBe(PHASE.INTRO);
      expect(result.entryDelta).toBe(1);
    }
  });

  it("toggles pause as an overlay without changing phase", () => {
    const paused = resolve(PHASE.INTRO, ACTION.PAUSE, ctx({ phase: PHASE.INTRO }));
    expect(paused.phase).toBe(PHASE.INTRO);
    expect(paused.paused).toBe(true);

    const doublePause = resolve(PHASE.INTRO, ACTION.PAUSE, ctx({ phase: PHASE.INTRO, paused: true }));
    expect(doublePause.ok).toBe(false);

    const resumed = resolve(PHASE.INTRO, ACTION.RESUME, ctx({ phase: PHASE.INTRO, paused: true }));
    expect(resumed.paused).toBe(false);
  });

  it("steps back through phases and to the previous entry from intro", () => {
    expect(resolve(PHASE.SCORE_COUNTDOWN, ACTION.PREVIOUS, ctx({ phase: PHASE.SCORE_COUNTDOWN })).phase).toBe(PHASE.INTRO);

    const backAnEntry = resolve(PHASE.INTRO, ACTION.PREVIOUS, ctx({ phase: PHASE.INTRO, hasPreviousEntry: true }));
    expect(backAnEntry.phase).toBe(PHASE.INTRO);
    expect(backAnEntry.entryDelta).toBe(-1);

    const atShowStart = resolve(PHASE.INTRO, ACTION.PREVIOUS, ctx({ phase: PHASE.INTRO }));
    expect(atShowStart.phase).toBe(PHASE.STANDBY);
  });

  it("rejects unknown actions and illegal transitions", () => {
    expect(resolve(PHASE.INTRO, "FLY", ctx({ phase: PHASE.INTRO })).ok).toBe(false);
    expect(resolve(PHASE.STANDBY, ACTION.PREVIOUS, ctx({ phase: PHASE.STANDBY })).ok).toBe(false);
    expect(resolve("BOGUS", ACTION.NEXT, ctx()).ok).toBe(false);
  });
});

describe("scoring", () => {
  it("validates the 0-100 integer scale", () => {
    expect(parseScore(87).ok).toBe(true);
    expect(parseScore(0).value).toBe(0);
    expect(parseScore(100).value).toBe(100);
    expect(parseScore(101).ok).toBe(false);
    expect(parseScore(-1).ok).toBe(false);
    expect(parseScore("").ok).toBe(false);
    expect(parseScore("abc").ok).toBe(false);
    expect(parseScore(86.5).ok).toBe(false);
    expect(parseScore(86.5, { min: 0, max: 100, decimals: 1 }).value).toBe(86.5);
  });

  it("adds submitted judges without averaging", () => {
    expect(computeTotal([80, 90, 100])).toEqual({ count: 3, total: 270 });
    expect(computeTotal([80, 90]).total).toBe(170);
    expect(computeTotal([100, 100, 100]).total).toBe(300);
    expect(computeTotal([0, 0, 0])).toEqual({ count: 3, total: 0 });
    expect(computeTotal([]).total).toBe(null);
    expect(computeTotal([null, 70, undefined]).total).toBe(70);
  });

  it("displays the total as it is, trimming a trailing .0", () => {
    expect(formatScore(87)).toBe("87");
    expect(formatScore(86.666666)).toBe("86.7");
    expect(formatScore(90.0)).toBe("90");
    expect(formatScore(87.25)).toBe("87.3");
    expect(formatScore(null)).toBe("—");
  });

  it("summarises an entry's slots", () => {
    const judges = [
      { id: "j1", label: "Judge 1" },
      { id: "j2", label: "Judge 2" },
      { id: "j3", label: "Judge 3" },
    ];
    const scores = {
      j1: { value: 80, status: "submitted" },
      j3: { value: 90, status: "submitted" },
      j2: { value: null, status: "pending" },
    };
    const summary = summarizeEntry({ judges, scores });
    expect(summary.filledCount).toBe(2);
    expect(summary.judgeCount).toBe(3);
    expect(summary.allSlotsFilled).toBe(false);
    expect(summary.total).toBe(170);
    expect(summary.totalLabel).toBe("170");
    expect(summary.slots.map((s) => s.status)).toEqual(["submitted", "pending", "submitted"]);
  });

  it("builds the leaderboard from revealed scores only, best first", () => {
    const entries = [
      { id: "e1", teamName: "Alpha", college: "BGS", department: "CSE", eventTypeId: "folk-dance" },
      { id: "e2", teamName: "Bravo", college: "SJBIT", department: "ISE", eventTypeId: "folk-dance" },
      { id: "e3", teamName: "Unrevealed", college: "BGSCET", department: "ECE", eventTypeId: "folk-dance" },
    ];
    const revealed = {
      e1: { total: 246 },
      e2: { total: 273 },
    };
    const board = buildLeaderboard(revealed, entries, [{ id: "folk-dance", label: "FOLK DANCE" }]);
    expect(board).toHaveLength(2);
    expect(board[0].college).toBe("SJBIT");
    expect(board[0]).not.toHaveProperty("teamName");
    expect(board[0].total).toBe(273);
    expect(board[0].label).toBe("273");
    expect(board[1].label).toBe("246");
    expect(board[0].eventTypeLabel).toBe("FOLK DANCE");
    expect(board[0]).not.toHaveProperty("department");
  });
});

describe("event theme audio", () => {
  it("supports the classical backdrop and falls back for unknown kinds", () => {
    expect(BACKDROP_KINDS).toContain("deco");
    expect(BACKDROP_KINDS).toContain("classical");
    expect(backdropKind({ backdrop: { kind: "classical" } })).toBe("classical");
    expect(backdropKind({ backdrop: { kind: "unknown" } })).toBe("spotlight");
  });

  it("falls back to the default stage-music track", () => {
    expect(resolvePack(null).audio.track).toBe("/assets/audio/royal_loop.ogg");
    expect(resolvePack({ pack: { palette: { primary: "#fff" } } }).audio.track).toBe("/assets/audio/royal_loop.ogg");
  });

  it("uses a configured per-event track", () => {
    const pack = resolvePack({ pack: { audio: { track: "/assets/audio/other.ogg" } } });
    expect(pack.audio.track).toBe("/assets/audio/other.ogg");
  });

  it("fills only missing tracks from seed without overwriting saved choices", () => {
    const seed = [
      { id: "a", pack: { audio: { track: "/assets/audio/a.ogg" } } },
      { id: "b", pack: { audio: { track: "/assets/audio/b.ogg" } } },
    ];
    const saved = [
      { id: "a", pack: { palette: { primary: "#fff" } } },
      { id: "b", pack: { audio: { track: "/assets/audio/custom.ogg" } } },
      { id: "c", pack: { $ref: "a" } },
    ];
    const merged = mergeAudioTrackDefaults(saved, seed);
    expect(merged[0].pack.audio.track).toBe("/assets/audio/a.ogg");
    expect(merged[0].pack.palette.primary).toBe("#fff");
    expect(merged[1].pack.audio.track).toBe("/assets/audio/custom.ogg");
    expect(merged[2].pack).toEqual({ $ref: "a" });
  });

  it("resolves named theme packs to distinct looks and audio", () => {
    const folk = resolvePack({ pack: { theme: "folk" } });
    expect(folk.backdrop.kind).toBe("marigold");
    expect(folk.palette.primary).toBe("#ff8a1f");
    expect(folk.audio.track).toBe("/assets/audio/royal_loop.ogg");   // theme music comes from the scanned library

    const semi = resolvePack({ pack: { theme: "semiclassical" } });
    expect(semi.backdrop.kind).toBe("temple");
    expect(semi.audio.track).toBe("/assets/audio/royal_loop.ogg");

    const classical = resolvePack({ pack: { theme: "classical" } });
    expect(classical.backdrop.kind).toBe("classical");
    expect(classical.palette.primary).toBe("#f2c45c");
    expect(classical.glitter).toBe(1);
    expect(classical.audio.track).toBe("/assets/audio/royal_loop.ogg");
  });

  it("lets an event type override fields on top of a named theme", () => {
    const pack = resolvePack({ pack: { theme: "classical", backdrop: { speed: 0.5 }, glitter: 0.4 } });
    expect(pack.backdrop.kind).toBe("classical");
    expect(pack.backdrop.speed).toBe(0.5);
    expect(pack.glitter).toBe(0.4);
    expect(pack.audio.track).toBe("/assets/audio/royal_loop.ogg");
  });

  it("falls back to the default pack for unknown themes", () => {
    expect(resolvePack({ pack: { theme: "nope" } }).backdrop.kind).toBe("spotlight");
    expect(resolvePack({ pack: { theme: "nope" } }).audio.track).toBe("/assets/audio/royal_loop.ogg");
  });

  it("fills saved theme-ref packs with the seed audio track", () => {
    const seed = [
      { id: "folk-dance", pack: { theme: "folk", audio: { track: "/assets/audio/royal_loop.ogg" } } },
      { id: "classical-dance", pack: { theme: "classical", audio: { track: "/assets/audio/classical_loop.ogg" } } },
    ];
    const saved = [
      { id: "folk-dance", pack: { theme: "folk" } },
      { id: "classical-dance", pack: { theme: "classical" } },
    ];
    const merged = mergeAudioTrackDefaults(saved, seed);
    expect(merged[0].pack.audio.track).toBe("/assets/audio/royal_loop.ogg");
    expect(merged[1].pack.audio.track).toBe("/assets/audio/classical_loop.ogg");
  });
});

describe("ornamental stage border", () => {
  it("gives every pack a theme-tunable border", () => {
    const folk = resolvePack({ pack: { theme: "folk" } });
    expect(folk.border.motif).toBe("garland");
    expect(folk.border.metal.mid).toBe("#ffcf6b");

    const semi = resolvePack({ pack: { theme: "semiclassical" } });
    expect(semi.border.motif).toBe("arch");
    expect(semi.border.metal.mid).toBe("#ffd700");

    const classical = resolvePack({ pack: { theme: "classical" } });
    expect(classical.border.motif).toBe("filigree");
    expect(classical.border.chrome).toBe("#fff0d0");

    expect(resolvePack(null).border.motif).toBe("filigree");
  });

  it("keeps metal colors when an override changes another border field", () => {
    const pack = resolvePack({ pack: { border: { intensity: 0.5 } } });
    expect(pack.border.intensity).toBe(0.5);
    expect(pack.border.metal.mid).toBe("#f7d774");
    expect(pack.border.chrome).toBe("#eaf4ff");
  });

  it("renders the single approved floral frame for every theme", () => {
    const folk = borderSvg(resolvePack({ pack: { theme: "folk" } }));
    expect(folk).toContain('class="stage-frame-art"');
    expect(folk).toContain("/assets/bgs/stage/golden-floral-frame.png");
    expect(folk).not.toContain("<svg");

    const classical = borderSvg(resolvePack({ pack: { theme: "classical" } }));
    expect(classical).toBe(folk);
  });

  it("keeps only the singular approved frame in the persistent frame host", () => {
    for (const theme of ["folk", "semiclassical", "classical", "teachers", "retrometro", "unknown"]) {
      const frame = stageBorder(resolvePack({ pack: { theme } }));
      expect(frame).toBe(borderSvg());
      expect(frame.match(/<img\b/g)).toHaveLength(1);
      expect(frame).not.toMatch(/<svg|bd-dancer|ghungroo|marigold-flower/);
    }
  });

  it("uses the supplied score badge artwork for Teacher's Dance only, split into a turning ring and a still centre", () => {
    const ring = "/assets/themes/teachers/score/teachers-score-ring.webp";
    const core = "/assets/themes/teachers/score/teachers-score-core.webp";
    expect(resolvePack({ pack: { theme: "teachers" } }).scoreBadge).toEqual({ ring, core });
    for (const theme of ["folk", "semiclassical", "classical", "retrometro", "unknown"]) {
      expect(resolvePack({ pack: { theme } }).scoreBadge).toBeUndefined();
    }
    expect(resolvePack(null).scoreBadge).toBeUndefined();
    for (const image of [ring, core]) {
      expect(readFileSync(new URL(`../public${image}`, import.meta.url)).subarray(8, 12).toString()).toBe("WEBP");
    }
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.score-badge-rim \{[^}]*animation: scoreRimTurn/);
    expect(css).toMatch(/\.score-badge-ring \{[^}]*animation: scoreRimTurn/);
    expect(css).not.toMatch(/\.score-badge-core \{[^}]*animation/);
  });
});

describe("native cultural backdrop art", () => {
  const themes = ["folk", "semiclassical", "classical", "teachers", "retrometro"];
  const kinds = ["marigold", "temple", "classical", "chalkboard", "metro"];
  const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  const backdropCss = css.slice(css.indexOf("/* backdrops */"), css.indexOf("/* countdown */"));

  it("gives all five themes distinct palettes and actual entrance animations", () => {
    const packs = themes.map((theme) => resolvePack({ pack: { theme } }));
    for (const key of ["deep", "secondary", "accent"]) {
      expect(new Set(packs.map((pack) => pack.palette[key])).size).toBe(5);
    }
    expect(new Set(packs.map((pack) => pack.motion.intro)).size).toBe(5);
    packs.forEach((pack, i) => {
      expect(pack.backdrop.kind).toBe(kinds[i]);
      expect(backdropCss).toContain(`.stage-root[data-backdrop="${kinds[i]}"] .phase-intro .nameplate { animation: ${pack.motion.intro}`);
      expect(backdropCss).toContain(`@keyframes ${pack.motion.intro}`);
      expect(pack.typography).toEqual({ title: themes[i] === "retrometro" ? "Audiowide" : "Bevan", subtitle: "Bevan" });
    });
  });

  it("preserves reference inheritance and saved theme overrides", () => {
    const types = resolvePackRefs([
      { id: "source", pack: { theme: "semiclassical", audio: { track: "/assets/audio/custom.ogg" } } },
      { id: "ref", pack: { $ref: "source", palette: { accent: "#ffffff" }, backdrop: { speed: 0.4 } } },
    ]);
    const pack = resolvePack(types[1]);
    expect(types[1].inheritsPack).toBe("source");
    expect(pack.backdrop).toMatchObject({ kind: "temple", speed: 0.4 });
    expect(pack.palette).toMatchObject({ deep: "#071f25", accent: "#ffffff" });
    expect(pack.audio.track).toBe("/assets/audio/custom.ogg");
    expect(pack.motion.intro).toBe("crestElevate");
  });

  it("builds substantial, distinct inline ornaments for each culture", () => {
    const folk = backdropSvg("marigold");
    const semi = backdropSvg("temple");
    const classical = backdropSvg("classical");
    expect(new Set([folk, semi, classical]).size).toBe(3);
    expect(folk).toMatch(/marigold-flower/);
    for (const motif of ["bd-marigold-swag", "bd-pennant", "bd-dhol", "bd-dhol-stick", "bd-rosette"]) expect(folk).toContain(motif);
    for (const motif of ["bd-court-arches", "bd-temple-bell", "bd-bell-clapper", "bd-diya", "bd-flame", "temple-lotus", "bd-light-sweep"]) expect(semi).toContain(motif);
    for (const motif of ["classical-ghungroo", "bd-foot-bell", "bd-frond", "bd-radial-halo", "classical-lotus"]) expect(classical).toContain(motif);
    for (const svg of [folk, semi, classical]) expect(svg).not.toMatch(/bd-dancer|bd-arm|bd-forearm|bd-costume-fan|var\(--dancer-/);
    expect(classical.match(/class="bd-foot-bell"/g)).toHaveLength(28);
    expect(classical).not.toContain("bgsDancer");
    expect(folk).not.toContain("ghungroo");
    expect(semi).not.toContain("bd-dhol");
  });

  it("renders chalkboard and metro motifs with transform/opacity-only motion", () => {
    const teachers = backdropSvg("chalkboard");
    const metro = backdropSvg("metro");
    for (const motif of ["bd-chalk-texture", "bd-chalk-strokes", "bd-book-stack", "bd-book-page", "bd-pen-nib", "bd-globe", "bd-graduation-cap"]) expect(teachers).toContain(motif);
    for (const motif of ["bd-disco-ball", "bd-disco-beams", "bd-vinyl-spin", "metro-cassette", "bd-neon-grid", "bd-metro-train", "bd-city-lights"]) expect(metro).toContain(motif);
    expect(teachers).not.toBe(metro);
    expect(BACKDROP_KINDS).toEqual(expect.arrayContaining(["chalkboard", "metro"]));
    for (const name of ["chalkRise", "metroSlide", "chalkPageTurn", "chalkDustDrift", "metroBeamTurn", "metroBallTurn", "metroTrainPass", "metroVinylTurn", "stickerPopIn", "stickerSway"]) {
      const motion = backdropCss.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n?\\}`))?.[1];
      expect(motion).toBeTruthy();
      expect(motion).not.toMatch(/clip-path|filter|stroke-dash|background-position|\bleft:|\btop:/);
    }
  });

  it("namespaces every SVG ID and resolves every local reference without external assets", () => {
    const allIds = [];
    for (const kind of kinds) {
      const svg = backdropSvg(kind);
      const ids = [...svg.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
      expect(ids.length).toBeGreaterThan(2);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every((id) => id.startsWith(`${kind}-`))).toBe(true);
      const refs = [...svg.matchAll(/href="#([^"]+)"|url\(#([^)]+)\)/g)].map((match) => match[1] || match[2]);
      expect(refs.length).toBeGreaterThan(0);
      refs.forEach((ref) => expect(ids).toContain(ref));
      expect(svg).not.toMatch(/https?:|data:|<image\b|<img\b|<foreignObject\b|<text\b|<script\b/);
      expect(svg).toContain('aria-hidden="true"');
      expect(svg).toContain('focusable="false"');
      expect(svg).toContain("pointer-events:none");
      expect(svg.match(/<svg\b/g)).toHaveLength(1);
      allIds.push(...ids);
    }
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it("mounts art behind content inside the backdrop, never in standby scenery", () => {
    for (const theme of themes) {
      const pack = resolvePack({ pack: { theme } });
      const show = renderBackdrop(pack);
      expect(show).toContain('data-intensity="show"');
      expect(show).toContain(backdropSvg(pack.backdrop.kind));
      const scenery = renderCinematicScenery(pack);
      expect(show).toContain(scenery);
      if (cinematicAsset(pack)) {
        expect(show.indexOf(scenery)).toBeGreaterThan(show.indexOf(backdropSvg(pack.backdrop.kind)));
        expect(show.indexOf(scenery)).toBeLessThan(show.indexOf('class="bd-layer bd-grain"'));
        expect(show).toContain('class="cinema-edge-photo"');
        expect(show).toContain(`src="${cinematicAsset(pack)}"`);
        expect(show).toContain('class="cinema-mandala"');
      } else {
        expect(scenery).toBe("");
        expect(show).not.toMatch(/<img|cinema-edge-photo/);
      }
      expect(show).not.toContain("bd-dancer");
      expect(show).toContain('class="bd"');
      expect(show).not.toContain("stage-frame-art");
      const ambient = renderBackdrop(pack, "ambient");
      expect(ambient).toContain('data-intensity="ambient"');
      expect(ambient).toContain(backdropSvg(pack.backdrop.kind));
      expect(ambient).toContain(scenery);
    }
    expect(renderBackdrop({ backdrop: { kind: "deco", speed: 0.6 } }, "ambient")).not.toContain("<svg");
    for (const kind of ["deco", "spotlight", "rangoli", "unknown"]) expect(backdropSvg(kind)).toBe("");
  });

  it("uses separate dance rhythms and freezes all art under pause/reduced motion", () => {
    for (const rhythm of ["folkDanceBounce", "templeDanceGlide", "classicalDanceBeat", "classicalWristMudra", "diyaFlicker", "dholStickTap", "footBellSwing", "chalkPageTurn", "chalkDustDrift", "metroBeamTurn", "metroBallTurn", "metroTrainPass", "metroVinylTurn"]) {
      expect(backdropCss).toContain(`@keyframes ${rhythm}`);
    }
    expect(backdropCss).toContain(':is(.is-tab-hidden, .is-paused) .bd *');
    expect(backdropCss).toContain(':is(.is-tab-hidden, .is-paused) .phase-intro .nameplate');
    expect(backdropCss).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.bd \*,[\s\S]*?animation: none !important/);
    expect(backdropCss).toContain('.bd[data-intensity="ambient"] .bd-svg { opacity: 0.18;');
    expect(backdropCss).toContain('@keyframes ambientArtRecede');
    expect(backdropCss).toContain('.stage-root[data-phase="SCORE_COUNTDOWN"] .stage-frame-art { opacity: 0; }');
    expect(backdropCss).toMatch(/\.stage-root\[data-phase="SCORE_COUNTDOWN"\] \.bd-svg,\s*\.stage-root\[data-phase="STANDBY"\] \.bd-svg \{ visibility: hidden; \}/);
  });
});

describe("cinematic stage renderers", () => {
  const assets = [
    ["marigold", "/assets/bgs/dancers/folk-duo-v1.webp", "Folk Dance", "Folk"],
    ["temple", "/assets/bgs/dancers/semiclassical-duo-v1.webp", "Semiclassical Dance", "Semiclassical"],
    ["classical", "/assets/bgs/dancers/semiclassical-duo-v1.webp", "Classical Dance", "Classical"],
  ];

  it("selects local dancer photography by backdrop kind", () => {
    for (const [kind, asset] of assets) {
      expect(cinematicAsset({ backdrop: { kind } })).toBe(asset);
    }
  });

  it("renders an intro paced to the Auto Show intro step without exposing scoring data", () => {
    const config = Object.freeze({ occasion: "Annual Day", festName: "UTSAV", primaryBrand: "BGS" });
    for (const [kind, asset, label, heading] of assets) {
      const pack = Object.freeze({ backdrop: Object.freeze({ kind }) });
      const args = Object.freeze({ pack, label, config, entry: Object.freeze({ teamName: "Team & One", college: "BGS <College>" }) });
      const intro = renderCinematicIntro(args);
      expect(renderCinematicIntro(args)).toBe(intro);
      expect(intro).toContain('class="phase-intro cinematic-intro"');
      expect(INTRO_DURATION_MS).toBe(6000);
      expect(intro).toContain('data-intro-duration="6" style="--intro-duration:6s"');
      expect(intro).toContain('class="cinema-header"');
      expect(intro).toContain("Annual Day &amp; UTSAV");
      expect(intro).toContain(`aria-label="${heading}"`);
      expect(intro).toContain('<div class="cinema-title-dance"><span class="cinema-title-word">Dance</span></div>');
      expect(intro).toContain('class="cinema-brand-logo" src="/assets/bgs/brand/bgs-sjb-emblem.webp"');
      expect(intro).toContain('class="cinema-brand-name">BGS</span>');
      expect(intro).toContain(`src="${asset}"`);
      expect(intro).toContain(`--cinema-photo:url('${asset}')`);
      expect(intro).toContain('class="cinema-team">BGS &lt;College&gt;');
      expect(intro).not.toContain("Team &amp; One");
      expect(intro).not.toContain("cinema-college");
      expect(intro).not.toMatch(/judge|score|countdown|leaderboard/i);
      expect(intro).not.toContain("stage-frame-art");
    }
  });

  it("uses exactly 24 decorative photo tiles and an accessible category title", () => {
    const intro = renderCinematicIntro({ pack: { backdrop: { kind: "marigold" } }, label: "Folk Dance" });
    expect(intro.match(/class="cinema-photo-tile"/g)).toHaveLength(24);
    expect(intro).toContain('class="cinema-performers" aria-hidden="true"');
    expect(intro).toMatch(/<img class="cinema-photo-solid"[^>]*alt=""[^>]*draggable="false"/);
    expect(intro).toContain('class="cinema-title-category" aria-label="Folk"');
    expect(intro.match(/<span aria-hidden="true" style="--letter-delay:/g)).toHaveLength(4);
  });

  it("escapes user labels and all rendered configuration text", () => {
    const intro = renderCinematicIntro({
      pack: { backdrop: { kind: "temple" } },
      label: '<img src=x onerror="alert(1)"> & \' Dance',
      config: {
        occasion: '<script>alert("occasion")</script>',
        festName: 'Fest & "Name"',
        primaryBrand: "<b>Brand's</b>",
      },
    });
    expect(intro).toContain('aria-label="&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;"');
    expect(intro).toContain('&lt;script&gt;alert(&quot;occasion&quot;)&lt;/script&gt; &amp; Fest &amp; &quot;Name&quot;');
    expect(intro).toContain("&lt;b&gt;Brand&#39;s&lt;/b&gt;");
    expect(intro).toContain('s">&lt;</span>');
    expect(intro).toContain('s">&quot;</span>');
    expect(intro).toContain('s">&amp;</span>');
    expect(intro).toContain('s">&#39;</span>');
    expect(intro).not.toMatch(/<script|<b>|<img src=x|onerror="alert/);
  });

  it("renders decorative mandala, lights, dust and edge photography without scoring", () => {
    for (const [kind, asset] of assets) {
      const pack = Object.freeze({ backdrop: Object.freeze({ kind }) });
      const scenery = renderCinematicScenery(pack);
      expect(renderCinematicScenery(pack)).toBe(scenery);
      expect(scenery).toContain('class="cinema-scenery" aria-hidden="true"');
      expect(scenery).toContain('class="cinema-mandala"');
      expect(scenery).toContain('aria-hidden="true" focusable="false"');
      expect(scenery).toContain('class="cinema-beams"');
      expect(scenery).toContain('class="cinema-dust"');
      expect(scenery).toContain(`<img class="cinema-edge-photo" src="${asset}" alt="" draggable="false"`);
      expect(scenery.match(/<img\b/g)).toHaveLength(1);
      expect(scenery).not.toMatch(/bd-dancer|team[- ]?name|nameplate|judge|score|countdown|leaderboard|stage-frame-art/i);
    }
  });

  it("keeps deco and every unsupported backdrop free of cinematic scenery", () => {
    for (const kind of ["deco", "spotlight", "rangoli", "unknown"]) {
      const pack = { backdrop: { kind } };
      expect(cinematicAsset(pack)).toBeNull();
      expect(renderCinematicScenery(pack)).toBe("");
      expect(renderBackdrop(pack)).not.toContain("cinema-");
    }
    for (const pack of [null, undefined, {}, { backdrop: {} }]) {
      expect(cinematicAsset(pack)).toBeNull();
      expect(renderCinematicScenery(pack)).toBe("");
    }
  });

  it.each([
    ["teachers", "TEACHER'S DANCE", "TEACHER&#39;S", ">Dance</span>", 1],
    ["retrometro", "RETRO V/S METRO", "", ">RETRO V/S METRO</span>", 1],
  ])("renders %s with the approved cast scenes and a measured word underline", (theme, label, heading, word, scenes) => {
    const pack = resolvePack({ pack: { theme } });
    const intro = renderCinematicIntro({ pack, label, entry: { teamName: "Faculty & Friends", college: "Staff & Co" } });
    expect(intro).toContain("cast-intro");
    expect(intro).not.toContain("theme-intro");
    expect(intro).toContain(`data-count="${scenes}"`);
    expect(intro.match(/class="cinema-performers"/g)).toHaveLength(scenes);
    for (let index = 1; index <= scenes; index += 1) {
      expect(intro).toContain(`/assets/themes/${theme}/cast/${theme}-cast-0${index}.webp`);
    }
    for (let index = 0; index < scenes; index += 1) {
      expect(intro).toContain(`--scene-delay:${(index * (INTRO_DURATION_MS / 1000) / scenes).toFixed(3)}s`);
    }
    expect(intro.match(/class="cinema-photo-tile"/g)).toHaveLength(24 * scenes);
    expect(intro).toContain(word);
    expect(intro).toContain('class="cinema-title-rule"');
    expect(intro).toContain('class="cinema-team">Staff &amp; Co');
    expect(intro).not.toContain("Faculty");
    expect(intro).not.toContain("url('null')");
    if (heading) expect(intro).toContain(`aria-label="${heading}"`);
    else {
      expect(intro).toContain("cinema-title-full");
      expect(intro).not.toContain(">Dance</span>");
    }
  });

  it("keeps cast scenes local to the two supplied themes", () => {
    for (const kind of ["marigold", "temple", "classical", "deco", "spotlight", "unknown"]) {
      expect(cinematicCast({ backdrop: { kind } })).toEqual([]);
    }
    expect(cinematicCast({ backdrop: { kind: "chalkboard" } })).toHaveLength(1);
    expect(cinematicCast({ backdrop: { kind: "metro" } })).toHaveLength(1);
    for (const pack of [null, undefined, {}, { backdrop: {} }]) expect(cinematicCast(pack)).toEqual([]);
  });

  it("shows every cast together in one scene, never cycling dancers one after another", () => {
    for (const kind of ["chalkboard", "metro"]) {
      const scenes = cinematicCast({ backdrop: { kind } });
      expect(scenes).toHaveLength(1);
      expect(existsSync(new URL(`../public${scenes[0]}`, import.meta.url))).toBe(true);
    }
    expect(existsSync(new URL("../public/assets/themes/retrometro/cast/retrometro-cast-02.webp", import.meta.url))).toBe(false);
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    expect(css).not.toMatch(/cinemaCastCycle2|data-count="2"/);
  });
});

describe("intro sticker manifests", () => {
  it.each(["teachers", "retrometro"])("ships an empty %s manifest until approved photos arrive", (theme) => {
    const manifest = JSON.parse(readFileSync(new URL(`../public/assets/themes/${theme}/stickers/stickers.json`, import.meta.url), "utf8"));
    expect(manifest).toEqual({ stickers: [] });
    expect(renderIntroStickers(theme, manifest)).toBe("");
  });

  it("renders four distinct safe slots with local cut-outs and staggered CSS motion", () => {
    const manifest = { stickers: ["left-upper", "left-lower", "right-upper", "right-lower"].map((slot, i) => ({ file: `teacher-${i}.webp`, slot, size: 180, rotation: i - 2 })) };
    const html = renderIntroStickers("teachers", manifest);
    expect(html.match(/<img /g)).toHaveLength(4);
    expect(html).toContain('/assets/themes/teachers/stickers/teacher-0.webp');
    expect(html).toContain('--sticker-delay:0.30s');
    expect(html).toContain('--sticker-delay:0.84s');
    expect(html).not.toMatch(/<video|https?:|onload|onerror/);
  });

  it("rejects paths, remote images, invalid slots and duplicates and clamps geometry", () => {
    const manifest = { stickers: [
      { file: "https://example.invalid/person.png", slot: "left-upper" },
      { file: "../person.png", slot: "left-upper" },
      { file: "person.svg", slot: "left-upper" },
      { file: "person.png", slot: "center" },
      { file: "teacher.png", slot: "left-upper", size: 999, rotation: -90 },
      { file: "another.webp", slot: "left-upper" },
      { file: "retro.webp", slot: "right-lower", size: "invalid", rotation: "invalid" },
    ] };
    expect(normalizeStickers(manifest)).toEqual([
      { file: "teacher.png", slot: "left-upper", size: 200, rotation: -8 },
      { file: "retro.webp", slot: "right-lower", size: 180, rotation: 0 },
    ]);
    expect(renderIntroStickers("unknown", manifest)).toBe("");
    expect(normalizeStickers({ stickers: {} })).toEqual([]);
  });
});

describe("reveal hit guard", () => {
  const now = 1_000_000;

  it("plays exactly once per revealToken, then settles on reloads and re-renders", () => {
    const key = "e1:7:2026-11-18T10:00:00Z";
    expect(shouldPlayReveal({ key, storedKey: null, revealedAt: now - 200, now })).toBe(true);
    expect(shouldPlayReveal({ key, storedKey: key, revealedAt: now - 200, now })).toBe(false);
  });

  it("plays for a fresh token after a re-reveal", () => {
    expect(shouldPlayReveal({ key: "e1:8:2026-11-18T10:05:00Z", storedKey: "e1:7:2026-11-18T10:00:00Z", revealedAt: now - 100, now })).toBe(true);
  });

  it("settles silently for a stage joining long after the reveal", () => {
    expect(shouldPlayReveal({ key: "e1:7:x", storedKey: null, revealedAt: now - 60000, now })).toBe(false);
  });
});
