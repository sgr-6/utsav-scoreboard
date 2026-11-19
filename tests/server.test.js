import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
let directory;
let server;
let base;
let token;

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
  saved.entries[0].teamName = "=SUM(1+1)";
  saved.eventTypes.push({ id: "drama", label: "DRAMA", order: 9, enabled: true, stub: false, pack: { theme: "folk" } });
  await fs.writeFile(path.join(directory, "seed.json"), seedText);
  await fs.writeFile(path.join(directory, ".show-data.json"), JSON.stringify(saved));
  const source = (await fs.readFile(path.join(root, "server/sync-server.mjs"), "utf8"))
    .replace(/from "(\.\.\/src\/[^\"]+)"/g, (_, relative) => `from "${pathToFileURL(path.resolve(root, "server", relative)).href}"`)
    .replace('const ROOT = path.resolve(__dirname, "..");', `const ROOT = ${JSON.stringify(root)};`)
    .replace("server.listen(PORT, HOST, () => {", 'server.listen(PORT, HOST, () => { console.log("TEST_PORT=" + server.address().port);');
  const script = path.join(directory, "sync-server.mjs");
  await fs.writeFile(script, source);
  server = spawn(process.execPath, [script], {
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", SHOW_OPERATOR_PIN: "test-operator", SHOW_SCORER_PIN: "test-scorer" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const port = await new Promise((resolve, reject) => {
    let output = "";
    let errors = "";
    const timeout = setTimeout(() => reject(new Error(`Server startup timed out: ${errors}`)), 10000);
    server.stderr.on("data", (chunk) => { errors += chunk; });
    server.once("error", (error) => { clearTimeout(timeout); reject(error); });
    server.once("exit", (code) => { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${errors}`)); });
    server.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/TEST_PORT=(\d+)/);
      if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
    });
  });
  base = `http://127.0.0.1:${port}`;
  token = (await request("/api/login", { pin: "test-operator" }, false)).token;
}, 15000);

afterAll(async () => {
  if (server && server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

describe("show server totals", () => {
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
    expect(view.showState.phase).toBe("JUDGING");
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
      countdownMode: "original",
      countdownVideoVolume: 1,
      heartbeatVolume: 0.8,
      bangVolume: 0.8,
      bangMuted: false,
      applauseVolume: 0.8,
      applauseMuted: false,
    });

    await request("/api/config", {
      config: {
        countdownMode: "video",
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
      countdownMode: "video",
      countdownVideoVolume: 1,
      heartbeatVolume: 0,
      bangVolume: 0.55,
      bangMuted: true,
      applauseVolume: 0.8,
      applauseMuted: true,
    });
    expect(view.config).not.toHaveProperty("spotlight");

    await request("/api/config", { config: { countdownMode: "disco" } });
    view = await request("/api/bootstrap");
    expect(view.config.countdownMode).toBe("original");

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

  it("keeps only seed event types and merges theme names and the music library", async () => {
    let view = await request("/api/bootstrap");
    expect(view.eventTypes.map((type) => type.id)).toEqual(["folk-dance", "classical-dance"]);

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
      expect(new TextDecoder().decode(event.value)).toContain('event: preview\ndata: {"action":"start","themeId":"folk","trackId":"folk-loop"}');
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
});
