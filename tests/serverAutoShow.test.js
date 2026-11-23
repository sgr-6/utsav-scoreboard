import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

async function request(route, body, authToken = token) {
  const response = await fetch(`${base}${route}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, ...(await response.json()) };
}

async function startServer() {
  server = spawn(process.execPath, [path.join(directory, "sync-server.mjs")], {
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", SHOW_OPERATOR_PIN: "test-operator", SHOW_SCORER_PIN: "test-scorer" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const port = await new Promise((resolve, reject) => {
    let output = "";
    let errors = "";
    const timer = setTimeout(() => reject(new Error(`Startup timeout: ${errors}`)), 10000);
    server.stderr.on("data", (chunk) => { errors += chunk; });
    server.once("error", (error) => { clearTimeout(timer); reject(error); });
    server.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Exited ${code}: ${errors}`)); });
    server.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/TEST_PORT=(\d+)/);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
  });
  base = `http://127.0.0.1:${port}`;
  token = (await request("/api/login", { pin: "test-operator" }, null)).token;
}

async function stopServer() {
  if (server && server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
}

async function enterScores() {
  const view = await request("/api/bootstrap");
  const entryId = view.showState.entryId;
  for (const [index, judge] of view.judges.entries()) {
    expect((await request("/api/score", { entryId, judgeId: judge.id, value: [80, 90, 100][index] })).status).toBe(200);
  }
  return entryId;
}

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "bgs-auto-show-test-"));
  await fs.copyFile(path.join(root, "server/seed.json"), path.join(directory, "seed.json"));
  const source = (await fs.readFile(path.join(root, "server/sync-server.mjs"), "utf8"))
    .replace(/from "(\.\.\/src\/[^\"]+)"/g, (_, relative) => `from "${pathToFileURL(path.resolve(root, "server", relative)).href}"`)
    .replace('const ROOT = path.resolve(__dirname, "..");', `const ROOT = ${JSON.stringify(root)};`)
    .replace("server.listen(PORT, HOST, () => {", 'server.listen(PORT, HOST, () => { console.log("TEST_PORT=" + server.address().port);');
  await fs.writeFile(path.join(directory, "sync-server.mjs"), source);
  await startServer();
}, 15000);

afterEach(async () => {
  await stopServer();
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

describe("server-authoritative Auto Show", () => {
  it("runs at 1/13/20 seconds without controller requests, publishes once and stays on the score screen", async () => {
    const entryId = await enterScores();
    const run = await request("/api/action", { action: "RUN_AUTO" });
    expect(run.status).toBe(200);
    const startedAt = run.showState.autoShow.startedAt;
    expect(run.showState.autoShow.deadlineAt).toBe(startedAt + 1000);
    expect(Object.values(run.view.scores[entryId]).every((record) => record.locked)).toBe(true);
    expect((await request("/api/bootstrap", undefined, null)).revealedScores[entryId]).toBeUndefined();
    const boundaries = [["INTRO", 1000, 12000], ["SCORE_COUNTDOWN", 13000, 7000], ["SCORE_REVEAL", 20000, 10000]];
    for (const [phase, at, duration] of boundaries) {
      await expect.poll(async () => (await request("/api/bootstrap", undefined, null)).showState.phase, { timeout: 15000, interval: 40 }).toBe(phase);
      const stage = await request("/api/bootstrap", undefined, null);
      expect(stage.scores).toBeUndefined();
      if (duration) {
        expect(stage.showState.autoShow.stepStartedAt).toBe(startedAt + at);
        expect(stage.showState.autoShow.deadlineAt).toBe(startedAt + at + duration);
      }
      if (at < 20000) expect(stage.revealedScores[entryId]).toBeUndefined();
      else expect(stage.revealedScores[entryId]).toMatchObject({ total: 270, totalLabel: "270", revealToken: 1, revealedBy: "auto" });
    }
    await expect.poll(async () => (await request("/api/bootstrap", undefined, null)).showState.autoShow, { timeout: 15000, interval: 40 }).toBeNull();
    const finished = await request("/api/bootstrap");
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(30000);
    expect(Date.now() - startedAt).toBeLessThan(31500);
    expect(finished.showState).toMatchObject({ phase: "SCORE_REVEAL", entryId, autoShow: null });
    expect(finished.auditLog.filter((item) => item.action === "reveal.published")).toHaveLength(1);
  }, 50000);

  it("gates authentication, complete scores and running mutations before changing any state", async () => {
    expect((await request("/api/action", { action: "RUN_AUTO" }, null)).status).toBe(403);
    const scorer = (await request("/api/login", { pin: "test-scorer" }, null)).token;
    expect((await request("/api/action", { action: "RUN_AUTO" }, scorer)).status).toBe(403);
    expect((await request("/api/action", { action: "RUN_AUTO", force: true })).status).toBe(409);
    const entryId = await enterScores();
    expect((await request("/api/action", { action: "RUN_AUTO" })).status).toBe(200);
    const before = (await request("/api/backup.json")).state;
    for (const [route, body] of [
      ["/api/action", { action: "RUN_AUTO" }],
      ["/api/score", { entryId, judgeId: "j1", value: 0 }],
      ["/api/unlock", { entryId, judgeId: "j1" }],
      ["/api/entries", { op: "select", id: "e2" }],
      ["/api/entries", { op: "delete", id: entryId }],
      ["/api/config", { config: { judgeCount: 1, festName: "Must not change" } }],
      ["/api/config", { config: { countdownVideos: { "folk-dance": { revealCue: 8 } } } }],
      ["/api/reset", { scope: "all" }],
    ]) expect((await request(route, body)).status).toBe(409);
    expect((await request("/api/backup.json")).state).toEqual(before);
    expect((await request("/api/action", { action: "BACK_TO_STANDBY" })).status).toBe(200);
    const stopped = await request("/api/bootstrap");
    expect(stopped.showState.autoShow).toBeNull();
    expect(Object.values(stopped.scores[entryId]).every((record) => !record.locked)).toBe(true);
    expect(stopped.revealedScores).toEqual({});
  });

  it("revokes score visibility on an existing stream when its operator signs out", async () => {
    const entryId = await enterScores();
    const otherToken = (await request("/api/login", { pin: "test-operator" }, null)).token;
    const controller = new AbortController();
    try {
      const response = await fetch(`${base}/api/stream?token=${token}&surface=control`, { signal: controller.signal });
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const nextView = async () => {
        let event = "";
        while (!event.includes("\n\n")) event += decoder.decode((await reader.read()).value);
        return JSON.parse(event.split("\n").find((line) => line.startsWith("data: ")).slice(6));
      };
      expect((await nextView()).scores[entryId].j1.value).toBe(80);
      await request("/api/logout", {});
      expect(await nextView()).not.toHaveProperty("scores");
      await request("/api/action", { action: "RUN_AUTO" }, otherToken);
      const streamed = await nextView();
      expect(streamed.role).toBe("stage");
      expect(streamed).not.toHaveProperty("scores");
      expect(streamed.revealedScores).toEqual({});
    } finally {
      controller.abort();
    }
  });

  it("recovers an interrupted saved auto run paused with scores and IDs preserved", async () => {
    const entryId = await enterScores();
    await request("/api/action", { action: "RUN_AUTO" });
    await request("/api/action", { action: "NEXT" });
    const paused = await request("/api/action", { action: "PAUSE" });
    const originalDeadline = paused.showState.autoShow.deadlineAt;
    const saved = (await request("/api/backup.json")).state;
    saved.showState.paused = false;
    saved.showState.autoShow.pausedAt = null;
    const original = JSON.stringify(saved);
    await stopServer();
    await fs.writeFile(path.join(directory, ".show-data.json"), original);
    await startServer();
    const recovered = await request("/api/bootstrap");
    expect(recovered.showState).toMatchObject({ phase: "INTRO", entryId, paused: true });
    expect(recovered.showState.autoShow.deadlineAt).toBe(originalDeadline);
    expect(recovered.showState.autoShow.pausedAt).toBeGreaterThan(0);
    for (const key of ["entries", "scores", "revealedScores", "judges"]) expect(recovered[key]).toEqual(paused.view[key]);
    expect(await fs.readFile(path.join(directory, ".show-data.json"), "utf8")).toBe(original);
    expect((await request("/api/action", { action: "RESUME" })).status).toBe(200);
    expect((await request("/api/action", { action: "BACK_TO_STANDBY" })).status).toBe(200);
  });

  it.each(["PERFORMANCE", "JUDGING", "RESULT_HOLD"])("keeps saved legacy %s operable without rewriting its data on startup", async (phase) => {
    const entryId = await enterScores();
    const saved = (await request("/api/backup.json")).state;
    saved.showState.phase = phase;
    const original = JSON.stringify(saved);
    await stopServer();
    await fs.writeFile(path.join(directory, ".show-data.json"), original);
    await startServer();
    const view = await request("/api/bootstrap");
    expect(view.showState.phase).toBe(phase === "RESULT_HOLD" ? "SCORE_REVEAL" : "INTRO");
    expect(view.showState.entryId).toBe(entryId);
    expect(view.scores).toEqual(saved.scores);
    expect(view.entries).toEqual(saved.entries.map(({ department, ...entry }) => entry));
    expect(await fs.readFile(path.join(directory, ".show-data.json"), "utf8")).toBe(original);
    expect((await request("/api/action", { action: "BACK_TO_STANDBY" })).status).toBe(200);
  });
});
