import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { COUNTDOWN_DURATION_MS } from "../src/show/stateMachine.js";
import { mergeEventTypeDefaults } from "../src/theme/eventTypeRegistry.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const retiredTypeIds = ["drama", "singing", "fashion-show"];
const seedTypeIds = ["folk-dance", "classical-dance", "teachers-dance", "retro-metro-dance"];
let directory;
let server;
let base;
let token;
let serverErrors;

async function request(route, body, authenticated = true) {
  const response = await fetch(`${base}${route}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(authenticated && token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  expect(response.status).toBe(200);
  return response.headers.get("content-type").includes("application/json") ? response.json() : response.text();
}

async function startServer({ login = true } = {}) {
  serverErrors = "";
  server = spawn(process.execPath, [path.join(directory, "sync-server.mjs")], {
    cwd: directory,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", SHOW_OPERATOR_PIN: "test-operator", SHOW_SCORER_PIN: "test-scorer" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const port = await new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => reject(new Error(`Server startup timed out: ${serverErrors}`)), 10000);
    server.stderr.on("data", (chunk) => { serverErrors += chunk; });
    server.once("error", (error) => { clearTimeout(timeout); reject(error); });
    server.once("exit", (code) => { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${serverErrors}`)); });
    server.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/TEST_PORT=(\d+)/);
      if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
    });
  });
  base = `http://127.0.0.1:${port}`;
  token = login ? (await request("/api/login", { pin: "test-operator" }, false)).token : undefined;
}

async function stopServer() {
  if (server && server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
}

beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "bgs-scoring-test-"));
  const seedText = await fs.readFile(path.join(root, "server/seed.json"), "utf8");
  const saved = JSON.parse(seedText);
  saved.showState.phase = "SCORE_REVEAL";
  saved.showState.revealToken = 7;
  saved.scores.e1 = Object.fromEntries(saved.judges.map((judge, index) => [judge.id, {
    value: [80, 90, 100][index], status: "submitted", locked: true, submittedAt: "2026-11-17T10:00:00Z",
  }]));
  saved.revealedScores.e1 = {
    entryId: "e1",
    scores: saved.judges.map((judge, index) => ({ judgeId: judge.id, label: judge.label, value: [80, 90, 100][index] })),
    average: 90, averageLabel: "90", judgeCount: 3,
    revealToken: 7, revealedAt: "2026-11-17T10:00:00Z", revealedBy: "Operator",
  };
  saved.entries[0].college = "=SUM(1+1)";
  saved.eventTypes = saved.eventTypes.filter((type) => !["teachers-dance", "retro-metro-dance"].includes(type.id));
  saved.eventTypes.push(...retiredTypeIds.map((id, index) => ({
    id, label: id.toUpperCase(), order: 9 + index, enabled: true, stub: true, pack: { theme: "folk" },
  })));
  await fs.writeFile(path.join(directory, "seed.json"), seedText);
  await fs.writeFile(path.join(directory, ".show-data.json"), JSON.stringify(saved));
  // Static files and manifests are synthetic too; never inspect the live dist or runtime files.
  await fs.mkdir(path.join(directory, "public"));
  const source = (await fs.readFile(path.join(root, "server/sync-server.mjs"), "utf8"))
    .replace(/from "(\.\.\/src\/[^\"]+)"/g, (_, relative) => `from "${pathToFileURL(path.resolve(root, "server", relative)).href}"`)
    .replace('const ROOT = path.resolve(__dirname, "..");', `const ROOT = ${JSON.stringify(directory)};`)
    .replace("server.listen(PORT, HOST, () => {", 'server.listen(PORT, HOST, () => { console.log("TEST_PORT=" + server.address().port);');
  const script = path.join(directory, "sync-server.mjs");
  await fs.writeFile(script, source);
  await startServer();
}, 15000);

afterAll(async () => {
  await stopServer();
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

describe("event type defaults", () => {
  it("seeds the 2026 programme: Semi Classical, Teacher's Dance, Folk, Retro Metro in schedule order", async () => {
    const seed = JSON.parse(await fs.readFile(path.join(root, "server/seed.json"), "utf8"));
    expect(seed.eventTypes.map((type) => type.id)).toEqual(seedTypeIds);
    const order = Object.fromEntries(seed.eventTypes.map((type) => [type.id, type.order]));
    expect(order).toEqual({ "classical-dance": 1, "teachers-dance": 2, "folk-dance": 3, "retro-metro-dance": 4 });
    expect(seed.eventTypes.find((type) => type.id === "retro-metro-dance"))
      .toEqual({ id: "retro-metro-dance", label: "RETRO V/S METRO", order: 4, enabled: true, stub: false, pack: { theme: "retrometro" } });
    // From "teams scoreboard.pdf": Day I 27.11.2026 and Day II 28.11.2026.
    const counts = {};
    for (const entry of seed.entries) counts[entry.eventTypeId] = (counts[entry.eventTypeId] || 0) + 1;
    expect(counts).toEqual({ "classical-dance": 14, "teachers-dance": 13, "folk-dance": 14, "retro-metro-dance": 14 });
    expect(seed.entries).toHaveLength(55);
    const runOf = (typeId) => seed.entries.filter((entry) => entry.eventTypeId === typeId).map((entry) => entry.college);
    expect(runOf("classical-dance").slice(0, 3)).toEqual(["BGS NPS (H)", "BGS IPS", "BGS NPS (B)"]);
    expect(runOf("teachers-dance").at(-1)).toBe("SJBIT");
    expect(runOf("folk-dance")[0]).toBe("SJB CON");
    expect(runOf("retro-metro-dance").at(-1)).toBe("BGS B SCHOOL");
    // The schedule runs Semi Classical first, then Teacher's Dance, Folk and Retro Metro.
    expect([...new Set(seed.entries.map((entry) => entry.eventTypeId))]).toEqual(["classical-dance", "teachers-dance", "folk-dance", "retro-metro-dance"]);
    expect(seed.entries.map((entry) => entry.id)).toEqual(seed.entries.map((_, index) => `e${index + 1}`));
    expect(seed.entries.map((entry) => entry.order)).toEqual(seed.entries.map((_, index) => index + 1));
  });

  it("preserves every saved choice, including new themes, and is idempotent and non-mutating", async () => {
    const { eventTypes: seedTypes } = JSON.parse(await fs.readFile(path.join(root, "server/seed.json"), "utf8"));
    const savedTypes = [...seedTypes].reverse().map((type, index) => ({
      ...type, label: `Saved ${type.id}`, icon: "*", order: 20 + index, enabled: false, stub: true,
      pack: { theme: "classical", audio: { track: `/custom/${type.id}.mp3`, volume: 0.4 }, palette: { primary: "#123456" } },
    }));
    const before = JSON.stringify({ savedTypes, seedTypes });
    const merged = mergeEventTypeDefaults(savedTypes, seedTypes);
    expect(JSON.stringify(merged)).toBe(JSON.stringify(savedTypes));
    expect(JSON.stringify(mergeEventTypeDefaults(merged, seedTypes))).toBe(JSON.stringify(merged));
    expect(JSON.stringify({ savedTypes, seedTypes })).toBe(before);
    expect(merged[0]).toBe(savedTypes[0]);
    expect(mergeEventTypeDefaults(undefined, seedTypes)).toEqual(seedTypes);
  });

  it("keeps existing audio defaults and saved pack references while appending missing types", () => {
    const seedTypes = [
      { id: "folk-dance", pack: { audio: { track: "/seed/folk.mp3" } } },
      { id: "classical-dance", pack: { audio: { track: "/seed/classical.mp3" } } },
      { id: "teachers-dance", pack: { theme: "teachers" } },
    ];
    const savedTypes = [
      { id: "folk-dance", enabled: false, pack: { theme: "folk", audio: { volume: 0.25 } } },
      { id: "classical-dance", pack: { $ref: "folk-dance", palette: { primary: "#abcdef" } } },
    ];
    const before = JSON.stringify({ savedTypes, seedTypes });
    const merged = mergeEventTypeDefaults(savedTypes, seedTypes);
    expect(merged[0]).toEqual({
      ...savedTypes[0], pack: { ...savedTypes[0].pack, audio: { volume: 0.25, track: "/seed/folk.mp3" } },
    });
    expect(merged[1]).toBe(savedTypes[1]);
    expect(merged[2]).toBe(seedTypes[2]);
    expect(JSON.stringify({ savedTypes, seedTypes })).toBe(before);
  });

  it.each(retiredTypeIds)("removes only unused %s and preserves traditional/custom types and used stubs", (id) => {
    const traditional = { id: "traditional-dance", enabled: false, pack: { $ref: "folk-dance" } };
    const custom = { id: "custom-dance", label: "Custom", stub: true, pack: { theme: "folk" } };
    const retired = { id, enabled: true, stub: false, pack: { $ref: "folk-dance" } };
    const savedTypes = [traditional, retired, custom];
    const entries = [{ id: "legacy-1", eventTypeId: id }, { id: "legacy-2", eventTypeId: id }];
    const before = JSON.stringify({ savedTypes, entries });
    expect(mergeEventTypeDefaults(savedTypes, [])).toEqual([traditional, custom]);
    expect(mergeEventTypeDefaults(savedTypes, [], entries)).toEqual(savedTypes);
    // An old seed must not resurrect an unused retired category either.
    expect(mergeEventTypeDefaults([], [retired])).toEqual([]);
    expect(mergeEventTypeDefaults([], [retired], entries)).toEqual([retired]);
    expect(JSON.stringify({ savedTypes, entries })).toBe(before);
  });
});

describe("show server totals", () => {
  it.each([[null, 0], ["drama", 2], ["singing", 1], ["fashion-show", 2]])(
    "reconciles saved categories with used legacy type %s (%i references) without changing show data or writing immediately",
    async (usedTypeId, referenceCount) => {
      const { state: baseline } = await request("/api/backup.json");
      const saved = structuredClone(baseline);
      saved.eventTypes = saved.eventTypes.filter((type) => !["teachers-dance", "retro-metro-dance"].includes(type.id));
      saved.eventTypes[0] = {
        ...saved.eventTypes[0], label: "Operator folk label", icon: "F", order: 21, enabled: false,
        pack: { theme: "folk", audio: { track: "/custom/folk.mp3", volume: 0.3 }, palette: { primary: "#123456" } },
      };
      saved.eventTypes.push(...retiredTypeIds.map((id) => ({
        id, label: id.toUpperCase(), order: 30, enabled: false, stub: true,
        pack: { $ref: "folk-dance", palette: { primary: "#abcdef" } },
      })));
      const traditional = { id: "traditional-dance", label: "Traditional", order: 40, enabled: false, stub: false, pack: { theme: "folk" } };
      const custom = { id: "custom-dance", label: "Custom", order: 41, enabled: true, stub: true, pack: { theme: "classical" } };
      saved.eventTypes.push(traditional, custom);
      for (let index = 0; index < referenceCount; index += 1) saved.entries[index + 1].eventTypeId = usedTypeId;
      if (usedTypeId) saved.entries[5].eventTypeId = "traditional-dance";
      saved.judges[2].label = "Guest Judge";
      saved.config.themeNames = { folk: "Operator Folk" };
      const savedText = JSON.stringify(saved);
      await stopServer();
      try {
        await fs.writeFile(path.join(directory, ".show-data.json"), savedText);
        await startServer({ login: false });
        const snapshots = (await fs.readdir(path.join(directory, ".show-snapshots"))).sort();
        const { state: migrated } = JSON.parse(await fs.readFile(path.join(directory, ".show-snapshots", snapshots.at(-1)), "utf8"));
        expect(migrated.eventTypes.map((type) => type.id)).toEqual([
          "folk-dance", "classical-dance", ...(usedTypeId ? [usedTypeId] : []),
          "traditional-dance", "custom-dance", "teachers-dance", "retro-metro-dance",
        ]);
        expect(migrated.eventTypes[0]).toEqual(saved.eventTypes[0]);
        expect(migrated.eventTypes.find((type) => type.id === "traditional-dance")).toEqual(traditional);
        expect(migrated.eventTypes.find((type) => type.id === "custom-dance")).toEqual(custom);
        const seed = JSON.parse(await fs.readFile(path.join(directory, "seed.json"), "utf8"));
        expect(migrated.eventTypes.slice(-2)).toEqual(seed.eventTypes.slice(-2));
        for (const key of ["entries", "scores", "revealedScores", "judges", "showState", "config", "auditLog"]) {
          expect(JSON.stringify(migrated[key]), key).toBe(JSON.stringify(saved[key]));
        }
        expect(await fs.readFile(path.join(directory, ".show-data.json"), "utf8")).toBe(savedText);
        expect(serverErrors).not.toContain("no longer configured");
        if (usedTypeId) {
          const retained = migrated.eventTypes.find((type) => type.id === usedTypeId);
          expect(retained).toMatchObject({ enabled: false, stub: true, inheritsPack: "folk-dance", pack: { theme: "folk", palette: { primary: "#abcdef" } } });
          expect(serverErrors).toContain(`Retaining legacy event type "${usedTypeId}": ${referenceCount} saved entr${referenceCount === 1 ? "y references" : "ies reference"} it.`);
        } else {
          expect(serverErrors).not.toContain("Retaining legacy event type");
        }
        // Authentication is a normal subsequent persistence, not part of startup migration.
        token = (await request("/api/login", { pin: "test-operator" }, false)).token;
        const { state: expectedSaved } = await request("/api/backup.json");
        await expect.poll(async () => JSON.parse(await fs.readFile(path.join(directory, ".show-data.json"), "utf8")), {
          timeout: 3000, interval: 50,
        }).toEqual(expectedSaved);
        expect(expectedSaved.eventTypes).toEqual(migrated.eventTypes);
      } finally {
        await stopServer();
        await fs.writeFile(path.join(directory, ".show-data.json"), JSON.stringify(baseline));
        await startServer();
      }
    },
    // Two server restarts per case: allow for a busy machine (startServer itself allows 10 s).
    15000,
  );

  it.each([
    ["video-1", "video-1"],
    ["video-2", "video-2"],
    ["legacy", "video-1"],
    ["VIDEO-1", "video-1"],
    ["", "video-1"],
    [null, "video-1"],
    [0, "video-1"],
    [false, "video-1"],
    [{}, "video-1"],
    [[], "video-1"],
    [undefined, "video-1"],
  ])("normalizes saved countdown video %j to %s without changing scoring or show state", async (countdownVideo, expected) => {
    const before = await request("/api/bootstrap");
    const { state: saved } = await request("/api/backup.json");
    saved.config.countdownVideo = countdownVideo;
    await stopServer();
    await fs.writeFile(path.join(directory, ".show-data.json"), JSON.stringify(saved));
    await startServer();

    const after = await request("/api/bootstrap");
    expect(after.config.countdownVideo).toBe(expected);
    for (const key of ["scores", "judges", "entrySummaries", "revealedScores", "leaderboard", "showState"]) {
      expect(after[key]).toEqual(before[key]);
    }
  });

  it.each(["video-1", "video-2"])("persists countdown video %s across unrelated config edits and restart without changing scoring", async (countdownVideo) => {
    const before = await request("/api/bootstrap");
    const { view: after } = await request("/api/config", { config: { countdownVideo } });
    expect(after.config).toEqual({ ...before.config, countdownVideo });
    for (const key of ["showState", "scores", "judges", "entrySummaries", "revealedScores", "leaderboard"]) {
      expect(after[key]).toEqual(before[key]);
    }
    expect((await request("/api/bootstrap", undefined, false)).config.countdownVideo).toBe(countdownVideo);
    const unchanged = await request("/api/config", { config: { festName: before.config.festName } });
    expect(unchanged.view.config.countdownVideo).toBe(countdownVideo);

    const { state: expectedSaved } = await request("/api/backup.json");
    await expect.poll(async () => JSON.parse(await fs.readFile(path.join(directory, ".show-data.json"), "utf8")), {
      timeout: 3000, interval: 50,
    }).toEqual(expectedSaved);
    const persisted = await request("/api/bootstrap");
    await stopServer();
    await startServer();
    const restarted = await request("/api/bootstrap");
    expect(restarted.config.countdownVideo).toBe(countdownVideo);
    for (const key of ["showState", "scores", "judges", "entrySummaries", "revealedScores", "leaderboard"]) {
      expect(restarted[key]).toEqual(persisted[key]);
    }
  });

  it.each(["legacy", "", "VIDEO-1", "video-3", null, 0, false, {}, []].map((value) => [value]))(
    "rejects invalid countdown video %j with 400 before any mutation",
    async (countdownVideo) => {
      const { state: before } = await request("/api/backup.json");
      const response = await fetch(`${base}/api/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          config: {
            festName: "Must not change", judgeCount: 1, countdownVideo, stageTypography: "original", musicVolume: 0,
            themeNames: { folk: "Must not change" },
            musicLibrary: { themes: { folk: { activeTrackId: "must-not-change" } } },
          },
        }),
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain("Countdown video");
      expect((await request("/api/backup.json")).state).toEqual(before);
    }
  );

  it("restricts countdown video updates to the operator without mutating state", async () => {
    const scorerToken = (await request("/api/login", { pin: "test-scorer" }, false)).token;
    const { state: before } = await request("/api/backup.json");
    for (const sessionToken of [null, scorerToken]) {
      const response = await fetch(`${base}/api/config`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({ config: { countdownVideo: "video-2" } }),
      });
      expect(response.status).toBe(403);
    }
    expect((await request("/api/backup.json")).state).toEqual(before);
  });

  it.each([
    ["original", "original"],
    ["cinematic", "cinematic"],
    ["legacy", "cinematic"],
    [null, "cinematic"],
    [undefined, "cinematic"],
  ])("normalizes saved stage typography %s to %s without changing scores or reveals", async (stageTypography, expected) => {
    const before = await request("/api/bootstrap");
    const { state: saved } = await request("/api/backup.json");
    saved.config.stageTypography = stageTypography;
    await stopServer();
    await fs.writeFile(path.join(directory, ".show-data.json"), JSON.stringify(saved));
    await startServer();

    const after = await request("/api/bootstrap");
    expect(after.config.stageTypography).toBe(expected);
    for (const key of ["scores", "judges", "entrySummaries", "revealedScores", "leaderboard", "showState"]) {
      expect(after[key]).toEqual(before[key]);
    }
  });

  it.each(["original", "cinematic"])("accepts stage typography %s without changing scores or reveal state", async (stageTypography) => {
    const before = await request("/api/bootstrap");
    expect(before.showState.phase).toBe("SCORE_REVEAL");
    expect(before.revealedScores.e1.total).toBe(270);
    const { updatedAt, updatedBy, ...showState } = before.showState;
    const { view: after } = await request("/api/config", {
      config: { stageTypography, judgeCount: before.config.judgeCount },
    });

    expect(after.config).toEqual({ ...before.config, stageTypography });
    expect(after.showState).toMatchObject(showState);
    for (const key of ["scores", "judges", "entrySummaries", "revealedScores", "leaderboard"]) {
      expect(after[key]).toEqual(before[key]);
    }
    expect((await request("/api/bootstrap", undefined, false)).config.stageTypography).toBe(stageTypography);
    const unchanged = await request("/api/config", { config: { festName: before.config.festName } });
    expect(unchanged.view.config.stageTypography).toBe(stageTypography);
  });

  it.each(["legacy", "", "Original", "CINEMATIC", null, 0, false, {}, []].map((value) => [value]))(
    "rejects invalid stage typography %j with 400 and no mutations",
    async (stageTypography) => {
      const { state: before } = await request("/api/backup.json");
      const response = await fetch(`${base}/api/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          config: {
            festName: "Must not change", judgeCount: 1, stageTypography, musicVolume: 0,
            themeNames: { folk: "Must not change" },
            musicLibrary: { themes: { folk: { activeTrackId: "must-not-change" } } },
          },
        }),
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain("Stage typography");
      expect((await request("/api/backup.json")).state).toEqual(before);
    }
  );

  it("restricts stage typography updates to the operator", async () => {
    const scorerToken = (await request("/api/login", { pin: "test-scorer" }, false)).token;
    const { state: before } = await request("/api/backup.json");
    for (const sessionToken of [null, scorerToken]) {
      const response = await fetch(`${base}/api/config`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({ config: { stageTypography: "original" } }),
      });
      expect(response.status).toBe(403);
    }
    expect((await request("/api/backup.json")).state).toEqual(before);
  });

  it("converts saved averages from original scores without changing scores or reveal state", async () => {
    const view = await request("/api/bootstrap");
    expect(view.showState.phase).toBe("SCORE_REVEAL");
    expect(view.showState.revealToken).toBe(7);
    expect(view.scores.e1.j1.value).toBe(80);
    expect(view.entrySummaries.e1.total).toBe(270);
    expect(view.revealedScores.e1).toMatchObject({ total: 270, totalLabel: "270", judgeCount: 3, revealToken: 7, revealedAt: "2026-11-17T10:00:00Z" });
    expect(view.revealedScores.e1).not.toHaveProperty("average");
    expect(view.leaderboard[0]).toMatchObject({ total: 270, label: "270" });
    expect(view.entries[0]).not.toHaveProperty("department");
    expect(view.leaderboard[0]).not.toHaveProperty("department");
    const csv = await request("/api/export.csv");
    expect(csv).toContain("Total score");
    expect(csv).toContain(',"80","90","100","270",');
    expect(csv).toContain('"\'=SUM(1+1)"');
    expect(csv).not.toContain("Department");
  });

  it("hides stored team names from every role view, the leaderboard, and the export", async () => {
    const view = await request("/api/bootstrap");
    expect(view.entries.every((entry) => !("teamName" in entry))).toBe(true);
    expect(view.leaderboard.every((row) => !("teamName" in row))).toBe(true);
    expect((await request("/api/bootstrap", undefined, false)).entries.every((entry) => !("teamName" in entry))).toBe(true);
    const scorerToken = (await request("/api/login", { pin: "test-scorer" }, false)).token;
    const scorerView = await fetch(`${base}/api/bootstrap`, { headers: { Authorization: `Bearer ${scorerToken}` } }).then((r) => r.json());
    expect(scorerView.activeEntry).not.toHaveProperty("teamName");
    const csv = await request("/api/export.csv");
    expect(csv.split("\r\n")[0]).toBe('"Event","Order","College","Judge 1","Judge 2","Judge 3","Total score","Revealed"');
    // Writes can't set a team name, but the stored value is kept untouched in the full backup.
    const stored = (await request("/api/backup.json")).state.entries.find((entry) => entry.id === "e2").teamName;
    await request("/api/entries", { op: "update", entry: { id: "e2", teamName: "Should never be written" } });
    expect((await request("/api/backup.json")).state.entries.find((entry) => entry.id === "e2").teamName).toBe(stored);
  });

  it("requires a college for new entries and refuses to blank it", async () => {
    for (const body of [{ op: "create", entry: { eventTypeId: "folk-dance" } }, { op: "create", entry: { college: "   " } }, { op: "update", entry: { id: "e2", college: "" } }]) {
      const response = await fetch(`${base}/api/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("College is required.");
    }
  });

  it("hides stored department data from every role view, form, and export", async () => {
    await request("/api/entries", {
      op: "update",
      entry: { id: "e1", college: "BGSCET", department: "Should never be written" },
    });
    const view = await request("/api/bootstrap");
    expect(view.entries[0].college).toBe("BGSCET");
    expect(view.entries[0]).not.toHaveProperty("department");
    expect(view.leaderboard[0]).not.toHaveProperty("department");
    const stageView = await request("/api/bootstrap", undefined, false);
    expect(stageView.entries[0]).not.toHaveProperty("department");
    const scorerToken = (await request("/api/login", { pin: "test-scorer" }, false)).token;
    const scorerView = await fetch(`${base}/api/bootstrap`, { headers: { Authorization: `Bearer ${scorerToken}` } }).then((r) => r.json());
    expect(scorerView.activeEntry).not.toHaveProperty("department");
    const csv = await request("/api/export.csv");
    expect(csv).not.toContain("Department");
  });

  it("exposes offline LAN access information without credentials", async () => {
    const info = await request("/api/network");
    expect(info.internetRequired).toBe(false);
    expect(info.port).toBe(Number(new URL(base).port));
    expect(info.urls.judge).toBe(`http://localhost:${info.port}/#/judge`);
    expect(info).not.toHaveProperty("operatorPin");
    expect(info).not.toHaveProperty("scorerPin");
    expect(Array.isArray(info.phoneUrls)).toBe(true);

    for (const phone of info.phoneUrls) {
      expect(phone.judge).toBe(`http://${phone.address}:${info.port}/#/judge`);
      expect(phone.operator).toBe(`http://${phone.address}:${info.port}/#/control`);
    }

    if (info.lanReachable && info.addresses.length) {
      const response = await fetch(`http://${info.addresses[0]}:${info.port}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "test-operator" }),
      });
      expect(response.status).toBe(200);
      expect((await response.json()).role).toBe("operator");
    }
  });

  it("re-opens a score without a reason and records no reopen audit entry", async () => {
    await request("/api/action", { action: "REOPEN_SCORING" });
    const view = await request("/api/bootstrap");
    expect(view.showState.phase).toBe("INTRO");
    const unlocked = await request("/api/unlock", { entryId: "e1", judgeId: "j1", reason: "ignored by an old client" });
    expect(unlocked.ok).toBe(true);
    const after = await request("/api/bootstrap");
    expect(after.scores.e1.j1.status).toBe("pending");
    expect(after.scores.e1.j1).not.toHaveProperty("reopenReason");
    expect(after.auditLog.some((item) => item.action === "score.reopened")).toBe(false);
  });

  it("publishes a new total of 300 and removes a deleted judge from it", async () => {
    for (const judgeId of ["j1", "j2", "j3"]) {
      await request("/api/score", { entryId: "e1", judgeId, value: 100 });
    }
    const hidden = await request("/api/bootstrap", undefined, false);
    expect(hidden.revealedScores.e1).toBeUndefined();
    expect(hidden).not.toHaveProperty("scores");
    await request("/api/action", { action: "NEXT" });
    await request("/api/action", { action: "REVEAL_NOW" });
    let view = await request("/api/bootstrap");
    expect(view.revealedScores.e1.total).toBe(300);
    await request("/api/config", { config: { judgeCount: 2 } });
    view = await request("/api/bootstrap");
    expect(view.revealedScores.e1).toMatchObject({ total: 200, totalLabel: "200", judgeCount: 2 });
    expect(view.entrySummaries.e1.total).toBe(200);
    expect(view.scores.e1.j3).toBeUndefined();
    expect(view.leaderboard[0].total).toBe(200);
  });

  it("broadcasts clamped stage-music volume and mute through config", async () => {
    await request("/api/config", { config: { musicVolume: 0.35, musicMuted: true } });
    let view = await request("/api/bootstrap");
    expect(view.config.musicVolume).toBe(0.35);
    expect(view.config.musicMuted).toBe(true);
    await request("/api/config", { config: { musicVolume: 2, musicMuted: false } });
    view = await request("/api/bootstrap");
    expect(view.config.musicVolume).toBe(1);
    expect(view.config.musicMuted).toBe(false);
  });

  it("normalizes and broadcasts countdown and cue audio settings", async () => {
    let view = await request("/api/bootstrap");
    expect(view.config).toMatchObject({
      countdownVideoVolume: 1,
      heartbeatVolume: 1,
      bangVolume: 1,
      bangMuted: false,
      applauseVolume: 1,
      applauseMuted: false,
    });
    expect(view.config).not.toHaveProperty("countdownMode");

    await request("/api/config", {
      config: {
        countdownVideoVolume: 2,
        heartbeatVolume: -0.5,
        bangVolume: 0.55,
        bangMuted: true,
        applauseVolume: "loud",
        applauseMuted: true,
        spotlight: "ignored",
      },
    });
    view = await request("/api/bootstrap");
    expect(view.config).toMatchObject({
      countdownVideoVolume: 1,
      heartbeatVolume: 0,
      bangVolume: 0.55,
      bangMuted: true,
      applauseVolume: 1, // "loud" is invalid: back to the 100 % default
      applauseMuted: true,
    });
    expect(view.config).not.toHaveProperty("spotlight");

    // Applause recording and speed: only the offered choices are stored.
    expect(view.config).toMatchObject({ applauseTrack: "new", applauseSpeed: 1 });
    await request("/api/config", { config: { applauseTrack: "old", applauseSpeed: 0.8 } });
    view = await request("/api/bootstrap");
    expect(view.config).toMatchObject({ applauseTrack: "old", applauseSpeed: 0.8 });
    await request("/api/config", { config: { applauseTrack: "older", applauseSpeed: "fast" } });
    view = await request("/api/bootstrap");
    expect(view.config).toMatchObject({ applauseTrack: "new", applauseSpeed: 1 });

    // Heartbeat sound: only the offered sounds are stored.
    expect(view.config.heartbeatSound).toBe("film");
    await request("/api/config", { config: { heartbeatSound: "deep" } });
    view = await request("/api/bootstrap");
    expect(view.config.heartbeatSound).toBe("deep");
    await request("/api/config", { config: { heartbeatSound: "robot" } });
    view = await request("/api/bootstrap");
    expect(view.config.heartbeatSound).toBe("film");

    // Per-category countdown films are retired: the old setting is dropped, never stored.
    await request("/api/config", {
      config: { countdownVideos: { "folk-dance": { video: "countdown", startOffset: 3, revealCue: 10, volume: 0.7 } } },
    });
    view = await request("/api/bootstrap");
    expect(view.config).not.toHaveProperty("countdownVideos");

    const scorerToken = (await request("/api/login", { pin: "test-scorer" }, false)).token;
    const denied = await fetch(`${base}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${scorerToken}` },
      body: JSON.stringify({ config: { bangMuted: false } }),
    });
    expect(denied.status).toBe(403);
  });

  it("preserves remaining countdown time across pause and resume", async () => {
    await request("/api/action", { action: "PREVIOUS" });
    let view = await request("/api/bootstrap");
    expect(view.showState.phase).toBe("SCORE_COUNTDOWN");
    const startedAt = view.showState.countdownStartedAt;
    expect(startedAt).toBeGreaterThan(0);

    await request("/api/action", { action: "PAUSE" });
    view = await request("/api/bootstrap");
    expect(view.showState.paused).toBe(true);
    expect(view.showState.countdownStartedAt).toBe(startedAt);
    expect(view.showState.countdownPausedAt).toBeGreaterThan(0);
    const paused = structuredClone(view);
    const countdownVideo = view.config.countdownVideo === "video-1" ? "video-2" : "video-1";
    const { view: switched } = await request("/api/config", { config: { countdownVideo } });
    expect(switched.config.countdownVideo).toBe(countdownVideo);
    for (const key of ["showState", "scores", "judges", "entrySummaries", "revealedScores", "leaderboard"]) {
      expect(switched[key]).toEqual(paused[key]);
    }

    await new Promise((resolve) => setTimeout(resolve, 40));
    await request("/api/action", { action: "RESUME" });
    view = await request("/api/bootstrap");
    expect(view.showState.paused).toBe(false);
    expect(view.showState.countdownPausedAt).toBeNull();
    expect(view.showState.countdownStartedAt).toBeGreaterThanOrEqual(startedAt + 30);
  });

  it("serves an operator-only JSON backup without credentials", async () => {
    const response = await fetch(`${base}/api/backup.json`, { headers: { Authorization: `Bearer ${token}` } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain('filename="bgs-utsav-backup-');
    const body = await response.json();
    expect(body.app).toBe("BGS UTSAV 2026");
    expect(body.state.showState.phase).toBeTruthy();
    expect(body.state.scores).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain("operatorPin");
    expect(JSON.stringify(body)).not.toContain("scorerPin");

    const anonymous = await fetch(`${base}/api/backup.json`);
    expect(anonymous.status).toBe(403);
    const scorerToken = (await request("/api/login", { pin: "test-scorer" }, false)).token;
    const scorer = await fetch(`${base}/api/backup.json`, { headers: { Authorization: `Bearer ${scorerToken}` } });
    expect(scorer.status).toBe(403);
  });

  it("delivers sound checks to an authenticated stage, not to control surfaces", async () => {
    const controllers = [new AbortController(), new AbortController(), new AbortController()];
    try {
      const urls = [
        `${base}/api/stream?token=${encodeURIComponent(token)}&surface=stage`,
        `${base}/api/stream?token=${encodeURIComponent(token)}&surface=control`,
        `${base}/api/stream?surface=control`,
      ];
      const responses = await Promise.all(urls.map((url, i) => fetch(url, { signal: controllers[i].signal })));
      const readers = responses.map((response) => response.body.getReader());
      await Promise.all(readers.map((reader) => reader.read()));
      const sent = await request("/api/soundcheck", { cue: "heartbeat" });
      expect(sent).toMatchObject({ ok: true, stageClients: 1 });
      const event = await readers[0].read();
      expect(new TextDecoder().decode(event.value)).toContain('event: soundcheck\ndata: {"cue":"heartbeat"}');
    } finally {
      controllers.forEach((controller) => controller.abort());
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });

  it("sends sound-check cues only for the operator and only known cues", async () => {
    const sent = await request("/api/soundcheck", { cue: "applause" });
    expect(sent).toMatchObject({ ok: true, stageClients: 0 });

    const unknown = await fetch(`${base}/api/soundcheck`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ cue: "fireworks" }),
    });
    expect(unknown.status).toBe(400);

    const scorerToken = (await request("/api/login", { pin: "test-scorer" }, false)).token;
    const denied = await fetch(`${base}/api/soundcheck`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${scorerToken}` },
      body: JSON.stringify({ cue: "bang" }),
    });
    expect(denied.status).toBe(403);
  });

  it("exposes the new seed event types and merges theme names and the music library", async () => {
    let view = await request("/api/bootstrap");
    expect(view.eventTypes.map((type) => type.id)).toEqual(seedTypeIds);

    await request("/api/config", { config: { themeNames: { semiclassical: "Edited Theme", "bad id!": "ignored" } } });
    await request("/api/config", {
      config: {
        musicLibrary: {
          themes: {
            folk: { activeTrackId: "folk-loop", tracks: { "folk-loop": { trimDb: 2, loopMode: "seamless" } } },
          },
        },
      },
    });
    await request("/api/config", { config: { musicLibrary: { themes: { semiclassical: { activeTrackId: "classical-loop" } } } } });

    view = await request("/api/bootstrap");
    expect(view.config.themeNames).toEqual({ semiclassical: "Edited Theme" });
    expect(view.config.musicLibrary.themes.folk.activeTrackId).toBe("folk-loop");
    expect(view.config.musicLibrary.themes.folk.tracks["folk-loop"]).toMatchObject({ trimDb: 2, loopMode: "seamless" });
    expect(view.config.musicLibrary.themes.semiclassical.activeTrackId).toBe("classical-loop");
  });

  it("persists library settings for the next start and streams them to other surfaces", async () => {
    const controller = new AbortController();
    try {
      const response = await fetch(`${base}/api/stream?surface=stage`, { signal: controller.signal });
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      await reader.read();

      await request("/api/config", { config: { themeNames: { folk: "Persistence Check" } } });
      await request("/api/config", {
        config: { musicLibrary: { themes: { semiclassical: { tracks: { "classical-loop": { trimDb: -4 } } } } } },
      });

      let streamed = "";
      while (!streamed.includes("Persistence Check")) {
        const event = await reader.read();
        if (event.done) break;
        streamed += decoder.decode(event.value);
      }
      expect(streamed).toContain("Persistence Check");
    } finally {
      controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const savedPath = path.join(directory, ".show-data.json");
    let saved = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      try {
        saved = JSON.parse(await fs.readFile(savedPath, "utf8"));
        if (saved.config?.musicLibrary?.themes?.semiclassical?.tracks?.["classical-loop"]?.trimDb === -4) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(saved.config.themeNames.folk).toBe("Persistence Check");
    expect(saved.config.musicLibrary.themes.semiclassical.tracks["classical-loop"].trimDb).toBe(-4);
  });

  it("keeps simultaneous edits from two control devices", async () => {
    const second = (await request("/api/login", { pin: "test-operator" }, false)).token;
    const post = (sessionToken, config) => fetch(`${base}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({ config }),
    });
    const [first, other] = await Promise.all([
      post(token, { musicLibrary: { themes: { folk: { activeTrackId: "folk-loop", tracks: { "folk-loop": { name: "Device A" } } } } } }),
      post(second, {
        musicLibrary: { themes: { semiclassical: { activeTrackId: "classical-loop", tracks: { "classical-loop": { loopMode: "seamless" } } } } },
      }),
    ]);
    expect(first.status).toBe(200);
    expect(other.status).toBe(200);

    const view = await request("/api/bootstrap");
    expect(view.config.musicLibrary.themes.folk.activeTrackId).toBe("folk-loop");
    expect(view.config.musicLibrary.themes.folk.tracks["folk-loop"].name).toBe("Device A");
    expect(view.config.musicLibrary.themes.semiclassical.activeTrackId).toBe("classical-loop");
    expect(view.config.musicLibrary.themes.semiclassical.tracks["classical-loop"].loopMode).toBe("seamless");
  });

  it("delivers preview cues to the stage only for the operator", async () => {
    const controller = new AbortController();
    try {
      const response = await fetch(`${base}/api/stream?surface=stage`, { signal: controller.signal });
      const reader = response.body.getReader();
      await reader.read();
      const sent = await request("/api/preview", { action: "start", themeId: "folk", trackId: "folk-loop" });
      expect(sent).toMatchObject({ ok: true, action: "start", stageClients: 1 });
      const event = await reader.read();
      expect(new TextDecoder().decode(event.value)).toContain('event: preview\ndata: {"kind":"music","action":"start","themeId":"folk","trackId":"folk-loop"}');
    } finally {
      controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const scorerToken = (await request("/api/login", { pin: "test-scorer" }, false)).token;
    const denied = await fetch(`${base}/api/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${scorerToken}` },
      body: JSON.stringify({ action: "start", themeId: "folk", trackId: "folk-loop" }),
    });
    expect(denied.status).toBe(403);
  });

  it("auto-reveals at the end of the countdown even when the video switches mid-countdown", async () => {
    expect(COUNTDOWN_DURATION_MS).toBe(7000);
    await request("/api/reset", { scope: "all" });
    await request("/api/config", { config: { countdownMode: "video", countdownVideo: "video-1" } });
    await request("/api/action", { action: "START" });
    const judging = await request("/api/bootstrap");
    const entryId = judging.showState.entryId;
    for (const judge of judging.judges) {
      await request("/api/score", { entryId, judgeId: judge.id, value: 80 + judge.slot });
    }
    const { view: countdown } = await request("/api/action", { action: "NEXT" });
    expect(countdown.showState.phase).toBe("SCORE_COUNTDOWN");
    const startedAt = countdown.showState.countdownStartedAt;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, startedAt + 2000 - Date.now())));
    const { state: beforeInvalid } = await request("/api/backup.json");
    const invalid = await fetch(`${base}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ config: { countdownVideo: "video-3", judgeCount: 1, musicVolume: 0 } }),
    });
    expect(invalid.status).toBe(400);
    expect((await request("/api/backup.json")).state).toEqual(beforeInvalid);

    const beforeSwitch = await request("/api/bootstrap");
    const { view: switched } = await request("/api/config", { config: { countdownVideo: "video-2" } });
    expect(switched.config).toEqual({ ...beforeSwitch.config, countdownVideo: "video-2" });
    for (const key of ["showState", "scores", "judges", "entrySummaries", "revealedScores", "leaderboard"]) {
      expect(switched[key]).toEqual(beforeSwitch[key]);
    }
    expect((await request("/api/bootstrap", undefined, false)).config.countdownVideo).toBe("video-2");

    await new Promise((resolve) => setTimeout(resolve, Math.max(0, startedAt + COUNTDOWN_DURATION_MS - 250 - Date.now())));
    const stillCounting = await request("/api/bootstrap");
    expect(stillCounting.showState.phase).toBe("SCORE_COUNTDOWN");
    expect(stillCounting.showState.countdownStartedAt).toBe(startedAt);
    expect(stillCounting.revealedScores[entryId]).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, startedAt + COUNTDOWN_DURATION_MS + 100 - Date.now())));
    const revealed = await request("/api/bootstrap");
    expect(revealed.showState.phase).toBe("SCORE_REVEAL");
    expect(revealed.showState.countdownStartedAt).toBeNull();
    expect(revealed.config.countdownVideo).toBe("video-2");
    expect(revealed.scores).toEqual(countdown.scores);
    expect(revealed.judges).toEqual(countdown.judges);
    expect(revealed.revealedScores[entryId]).toMatchObject({ total: 246, totalLabel: "246", judgeCount: 3, revealedBy: "auto" });
    expect(Date.parse(revealed.revealedScores[entryId].revealedAt) - startedAt).toBeGreaterThanOrEqual(COUNTDOWN_DURATION_MS);
    expect(revealed.leaderboard[0].total).toBe(246);
  }, 15000);

  it.each([[undefined, "video-1"], ["legacy", "video-1"], ["video-2", "video-2"]])(
    "normalizes seed countdown video %j to %s at startup and a full reset",
    async (countdownVideo, expected) => {
      await stopServer();
      // All seed, persistence, secrets and snapshots belong to this suite's temporary directory.
      const seed = JSON.parse(await fs.readFile(path.join(root, "server/seed.json"), "utf8"));
      seed.config.countdownVideo = countdownVideo;
      await fs.writeFile(path.join(directory, "seed.json"), JSON.stringify(seed));
      await fs.rm(path.join(directory, ".show-data.json"), { force: true });
      await startServer();
      const started = await request("/api/bootstrap");
      expect(started.config.countdownVideo).toBe(expected);
      expect(started.showState).toEqual(seed.showState);
      expect(started.scores).toEqual(seed.scores);
      expect(started.revealedScores).toEqual(seed.revealedScores);
      await request("/api/config", { config: { countdownVideo: expected === "video-1" ? "video-2" : "video-1" } });
      const reset = await request("/api/reset", { scope: "all" });
      expect(reset.view.config.countdownVideo).toBe(expected);
    }
  );

  it("replays the countdown with a fresh clock and no scoring changes", async () => {
    await request("/api/action", { action: "START" });
    for (const judgeId of ["j1", "j2", "j3"]) {
      await request("/api/score", { entryId: "e1", judgeId, value: 80 });
    }
    const { view: countdown } = await request("/api/action", { action: "NEXT" });
    expect(countdown.showState.phase).toBe("SCORE_COUNTDOWN");

    const before = await request("/api/bootstrap");
    const started = Date.now();
    const { ok } = await request("/api/action", { action: "REPLAY_COUNTDOWN" });
    expect(ok).toBe(true);
    const after = await request("/api/bootstrap");
    expect(after.showState.phase).toBe("SCORE_COUNTDOWN");
    expect(after.showState.countdownToken).toBe((before.showState.countdownToken || 0) + 1);
    expect(after.showState.countdownStartedAt).toBeGreaterThanOrEqual(started - 50);
    expect(after.scores).toEqual(before.scores);
    expect(after.revealedScores).toEqual(before.revealedScores);
    expect(after.entries).toEqual(before.entries);

    // Leave the countdown so its auto-advance timer cannot touch later tests.
    await request("/api/action", { action: "REVEAL_NOW" });
  });

  it("accepts a countdown preview for the operator and validates the payload", async () => {
    const ok = await request("/api/preview", {
      kind: "countdown", action: "start", categoryId: "folk-dance", videoId: "countdown", startOffset: 3,
    });
    expect(ok).toMatchObject({ ok: true, action: "start" });
    expect(ok.stageClients).toBe(0);

    const missing = await fetch(`${base}/api/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ kind: "countdown", action: "start", categoryId: "folk-dance" }),
    });
    expect(missing.status).toBe(400);
  });

  it("restricts previews to the operator", async () => {
    const response = await fetch(`${base}/api/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "music", action: "start", themeId: "folk", trackId: "t1" }),
    });
    expect(response.status).toBe(403);
  });

  it("relays stage audio and warning reports without credentials or state changes", async () => {
    const { state: before } = await request("/api/backup.json");
    expect(await request("/api/stage-report", { type: "audio", unlocked: false }, false)).toEqual({ ok: true });
    expect(await request("/api/stage-report", { type: "warning", message: "Countdown film unavailable (missing)." }, false)).toEqual({ ok: true });
    const bad = await fetch(`${base}/api/stage-report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "bogus" }),
    });
    expect(bad.status).toBe(400);
    expect((await request("/api/backup.json")).state).toEqual(before);
  });
});
