import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Every server here runs from its own temporary folder; the live show files are never read.
const root = fileURLToPath(new URL("../", import.meta.url));
const running = [];
const folders = [];

async function makeFolder() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "bgs-resilience-test-"));
  folders.push(directory);
  await fs.copyFile(path.join(root, "server/seed.json"), path.join(directory, "seed.json"));
  const source = (await fs.readFile(path.join(root, "server/sync-server.mjs"), "utf8"))
    .replace(/from "(\.\.\/src\/[^\"]+)"/g, (_, relative) => `from "${pathToFileURL(path.resolve(root, "server", relative)).href}"`)
    .replace('const ROOT = path.resolve(__dirname, "..");', `const ROOT = ${JSON.stringify(directory)};`)
    .replace("server.listen(PORT, HOST, () => {", 'server.listen(PORT, HOST, () => { console.log("TEST_PORT=" + server.address().port);');
  await fs.writeFile(path.join(directory, "sync-server.mjs"), source);
  return directory;
}

async function seedShow(marker) {
  const show = JSON.parse(await fs.readFile(path.join(root, "server/seed.json"), "utf8"));
  show.entries[0].college = marker;
  return show;
}

async function start(directory) {
  const child = spawn(process.execPath, [path.join(directory, "sync-server.mjs")], {
    cwd: directory,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", SHOW_OPERATOR_PIN: "test-operator", SHOW_SCORER_PIN: "test-scorer" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  running.push(child);
  let output = "";
  let errors = "";
  child.stderr.on("data", (chunk) => { errors += chunk; });
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server startup timed out: ${errors}`)), 10000);
    child.once("exit", (code) => { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${errors}`)); });
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/TEST_PORT=(\d+)/);
      if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const login = await (await fetch(`${base}/api/login`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin: "test-operator" }),
  })).json();
  return { child, base, token: login.token, errors: () => errors };
}

async function backup(server) {
  return (await fetch(`${server.base}/api/backup.json`, { headers: { Authorization: `Bearer ${server.token}` } })).json();
}

async function waitFor(check, ms = 3000) {
  const until = Date.now() + ms;
  for (;;) {
    try {
      const value = await check();
      if (value) return value;
    } catch {}
    if (Date.now() > until) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const readJson = async (file) => JSON.parse(await fs.readFile(file, "utf8"));

afterEach(async () => {
  for (const child of running.splice(0)) {
    // A child ended by a signal (a test that killed it) has exitCode null but signalCode set.
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }
  // Windows may hold a just-killed server's folder for a moment.
  for (const directory of folders.splice(0)) await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("show data survives a damaged save", () => {
  it("keeps the damaged file and resumes from the newest readable snapshot", async () => {
    const directory = await makeFolder();
    const damaged = '{"entries": [{"college": "half-writ';
    await fs.writeFile(path.join(directory, ".show-data.json"), damaged);
    const snapshots = path.join(directory, ".show-snapshots");
    await fs.mkdir(snapshots);
    await fs.writeFile(path.join(snapshots, "show-2026-11-20T10-00-00-000Z.json"), JSON.stringify({
      app: "BGS UTSAV 2026", exportedAt: "2026-11-20T10:00:00.000Z", state: await seedShow("From snapshot"),
    }));
    // A newer snapshot cut short by a crash is skipped in favour of the older complete one.
    await fs.writeFile(path.join(snapshots, "show-2026-11-21T10-00-00-000Z.json"), '{"app": "BGS UTSAV 2026", "state": {');

    const server = await start(directory);
    expect((await backup(server)).state.entries[0].college).toBe("From snapshot");
    expect(server.errors()).toMatch(/restored from snapshot .*show-2026-11-20T10-00-00-000Z\.json/);

    const kept = (await fs.readdir(directory)).filter((name) => name.startsWith(".show-data.json.corrupt-"));
    expect(kept).toHaveLength(1);
    expect(await fs.readFile(path.join(directory, kept[0]), "utf8")).toBe(damaged);

    // The recovered show is written back at once, so a second restart does not lose it.
    const live = await waitFor(() => readJson(path.join(directory, ".show-data.json")));
    expect(live.entries[0].college).toBe("From snapshot");
  });

  it("falls back to the seed only without a readable snapshot, still keeping the damaged file", async () => {
    const directory = await makeFolder();
    await fs.writeFile(path.join(directory, ".show-data.json"), "");
    const server = await start(directory);
    const seed = await readJson(path.join(directory, "seed.json"));
    expect((await backup(server)).state.entries[0].college).toBe(seed.entries[0].college);
    expect(server.errors()).toMatch(/No readable snapshot/);
    expect((await fs.readdir(directory)).some((name) => name.startsWith(".show-data.json.corrupt-"))).toBe(true);
  });

  it("reads a healthy saved show as before, without setting anything aside", async () => {
    const directory = await makeFolder();
    await fs.writeFile(path.join(directory, ".show-data.json"), JSON.stringify(await seedShow("Saved team")));
    const server = await start(directory);
    expect((await backup(server)).state.entries[0].college).toBe("Saved team");
    expect((await fs.readdir(directory)).filter((name) => name.startsWith(".show-data.json."))).toEqual([]);
  });

  it("saves through a complete temporary copy and leaves no partial file behind", async () => {
    const directory = await makeFolder();
    await fs.writeFile(path.join(directory, ".show-data.json"), JSON.stringify(await seedShow("Before")));
    const server = await start(directory);
    const entry = (await backup(server)).state.entries[0];
    // Several quick edits: saves are serialised, and the last one must win.
    for (const name of ["One", "Two", "Three", "Final name"]) {
      const response = await fetch(`${server.base}/api/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${server.token}` },
        body: JSON.stringify({ op: "update", entry: { id: entry.id, college: name } }),
      });
      expect(response.status).toBe(200);
    }
    const saved = await waitFor(async () => {
      const data = await readJson(path.join(directory, ".show-data.json"));
      return data.entries.find((item) => item.id === entry.id).college === "Final name" && data;
    });
    expect(saved).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await fs.readdir(directory)).not.toContain(".show-data.json.tmp");
  });
});

describe("static files", () => {
  it("answers a missing build file with 503 and keeps the show server running", async () => {
    const directory = await makeFolder();
    // dist/ exists but is mid-rebuild: no index.html to fall back to.
    await fs.mkdir(path.join(directory, "dist", "assets"), { recursive: true });
    const server = await start(directory);

    const missing = await fetch(`${server.base}/assets/index-gone.js`);
    expect(missing.status).toBe(503);
    expect(missing.headers.get("retry-after")).toBe("2");
    await missing.text();

    const health = await fetch(`${server.base}/api/health`);
    expect(health.status).toBe(200);
    expect(server.child.exitCode).toBe(null);

    await fs.writeFile(path.join(directory, "dist", "index.html"), "<!doctype html><title>ok</title>");
    const page = await fetch(`${server.base}/#/stage`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<title>ok</title>");
  });

  it("still serves byte ranges for media", async () => {
    const directory = await makeFolder();
    await fs.mkdir(path.join(directory, "dist"), { recursive: true });
    await fs.writeFile(path.join(directory, "dist", "index.html"), "<!doctype html>");
    await fs.writeFile(path.join(directory, "dist", "clip.mp3"), Buffer.from("0123456789"));
    const server = await start(directory);
    const response = await fetch(`${server.base}/clip.mp3`, { headers: { Range: "bytes=2-5" } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await response.text()).toBe("2345");
  });
});

describe("sequence time setting", () => {
  const api = (server, route, body) => fetch(`${server.base}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${server.token}` },
    body: JSON.stringify(body),
  });

  it("stores 20/25/30 s, survives a restart, rejects anything else and locks during a run", async () => {
    const directory = await makeFolder();
    let server = await start(directory);
    expect((await backup(server)).state.config.sequenceSeconds).toBe(20);

    for (const bad of [22, 0, "fast", null, 45]) {
      const response = await api(server, "/api/config", { config: { sequenceSeconds: bad } });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/Sequence time must be 20, 25, 30/);
    }
    expect((await backup(server)).state.config.sequenceSeconds).toBe(20);

    const set = await api(server, "/api/config", { config: { sequenceSeconds: "25" } });
    expect(set.status).toBe(200);
    expect((await set.json()).view.config.sequenceSeconds).toBe(25);

    // The run uses the 25 s profile: standby 1 s, then a 9 s intro, a 7 s countdown, 8 s reveal.
    const entryId = (await backup(server)).state.showState.entryId;
    for (const judge of ["j1", "j2", "j3"]) await api(server, "/api/score", { entryId, judgeId: judge, value: 90 });
    const run = await (await api(server, "/api/action", { action: "RUN_AUTO" })).json();
    const auto = run.showState.autoShow;
    expect(auto.deadlineAt - auto.startedAt).toBe(1000);
    const skipped = await (await api(server, "/api/action", { action: "NEXT" })).json();
    expect(skipped.showState).toMatchObject({ phase: "INTRO" });
    expect(skipped.showState.autoShow.deadlineAt - skipped.showState.autoShow.stepStartedAt).toBe(9000);
    const countdown = await (await api(server, "/api/action", { action: "NEXT" })).json();
    expect(countdown.showState).toMatchObject({ phase: "SCORE_COUNTDOWN", countdownDurationMs: 7000 });
    expect(countdown.showState.autoShow.deadlineAt - countdown.showState.autoShow.stepStartedAt).toBe(7000);

    // The setting cannot change mid-run; the run is untouched.
    const locked = await api(server, "/api/config", { config: { sequenceSeconds: 30 } });
    expect(locked.status).toBe(409);
    expect((await backup(server)).state.config.sequenceSeconds).toBe(25);

    await api(server, "/api/action", { action: "BACK_TO_STANDBY" });
    const done = await (await api(server, "/api/config", { config: { sequenceSeconds: 30 } })).json();
    expect(done.view.config.sequenceSeconds).toBe(30);

    // It is saved with the show and still there after the server restarts.
    await waitFor(async () => (await readJson(path.join(directory, ".show-data.json"))).config.sequenceSeconds === 30);
    {
      server.child.kill();
      await once(server.child, "exit");
    }
    server = await start(directory);
    expect((await backup(server)).state.config.sequenceSeconds).toBe(30);
  }, 30000);

  it("stores the Retro Metro glitter style, rejects unknown styles and keeps it through a restart", async () => {
    const directory = await makeFolder();
    let server = await start(directory);
    expect((await backup(server)).state.config.metroGlitter).toBe("both");
    for (const bad of ["sparkles", "", null, 3]) {
      const response = await api(server, "/api/config", { config: { metroGlitter: bad } });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain("Retro v/s Metro glitter must be both, lights, streaks, off");
    }
    const set = await (await api(server, "/api/config", { config: { metroGlitter: "streaks" } })).json();
    expect(set.view.config.metroGlitter).toBe("streaks");
    await waitFor(async () => (await readJson(path.join(directory, ".show-data.json"))).config.metroGlitter === "streaks");
    server.child.kill();
    await once(server.child, "exit");
    server = await start(directory);
    expect((await backup(server)).state.config.metroGlitter).toBe("streaks");
  }, 30000);

  it("stores the speaker setup, rejects unknown setups and keeps it through a restart", async () => {
    const directory = await makeFolder();
    let server = await start(directory);
    expect((await backup(server)).state.config.speakerProfile).toBe("standard");
    for (const bad of ["subwoofer", "", null, 3]) {
      const response = await api(server, "/api/config", { config: { speakerProfile: bad } });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/Speaker setup must be "standard" or "compact"/);
    }
    const set = await (await api(server, "/api/config", { config: { speakerProfile: "compact" } })).json();
    expect(set.view.config.speakerProfile).toBe("compact");
    await waitFor(async () => (await readJson(path.join(directory, ".show-data.json"))).config.speakerProfile === "compact");
    server.child.kill();
    await once(server.child, "exit");
    server = await start(directory);
    expect((await backup(server)).state.config.speakerProfile).toBe("compact");
  }, 30000);

  it("reads a saved show without the setting as 20 seconds", async () => {
    const directory = await makeFolder();
    const show = await seedShow("Legacy");
    delete show.config.sequenceSeconds;
    await fs.writeFile(path.join(directory, ".show-data.json"), JSON.stringify(show));
    const server = await start(directory);
    expect((await backup(server)).state.config.sequenceSeconds).toBe(20);
  });
});
