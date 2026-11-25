/**
 * One-command show start: serve the built app, rebuilding only when the source is
 * newer than dist. A stale dist previously left the live server serving an old UI.
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const BUILD_INPUTS = ["index.html", "vite.config.js", "package.json", "src", "public"];

export function newestMtime(target) {
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  if (!stat) return 0;
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    newest = Math.max(newest, newestMtime(path.join(target, entry.name)));
  }
  return newest;
}

export function isDistStale(root = ROOT) {
  if (!fs.existsSync(path.join(root, "dist", "index.html"))) return true;
  const builtAt = newestMtime(path.join(root, "dist"));
  return BUILD_INPUTS.some((name) => newestMtime(path.join(root, name)) > builtAt + 2000);
}

/* Windows refuses to rename a folder while anything (antivirus scanning the fresh build,
   the search indexer, a dev server's file watcher, an Explorer window) has a handle inside
   it. Those holds are brief, so retry for a few seconds before giving up. */
const BUSY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
export function renameWithRetry(from, to, { attempts = 20, delayMs = 250, rename = fs.renameSync, wait = sleepSync } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      rename(from, to);
      return;
    } catch (error) {
      if (!BUSY_CODES.has(error.code) || attempt >= attempts) throw error;
      wait(delayMs);
    }
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Put the new build in place; if the folder stays locked, copy it in instead. */
function installBuild(next) {
  const backup = `${DIST}.previous`;
  fs.rmSync(backup, { recursive: true, force: true });
  if (fs.existsSync(DIST)) renameWithRetry(DIST, backup);
  try {
    renameWithRetry(next, DIST);
  } catch (error) {
    if (!BUSY_CODES.has(error.code)) {
      if (!fs.existsSync(DIST) && fs.existsSync(backup)) renameWithRetry(backup, DIST);
      throw error;
    }
    console.log(`[show] ${path.basename(next)} is still in use by another program; copying the build into place instead.`);
    try {
      fs.cpSync(next, DIST, { recursive: true });
    } catch (copyError) {
      fs.rmSync(DIST, { recursive: true, force: true });
      if (fs.existsSync(backup)) renameWithRetry(backup, DIST);
      throw copyError;
    }
    try { fs.rmSync(next, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* removed on the next build */ }
  }
  try { fs.rmSync(backup, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* removed on the next build */ }
}

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (used) => { socket.destroy(); resolve(used); };
    socket.setTimeout(700, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function main() {
  const buildOnly = process.argv.includes("--build-only");
  const port = Number(process.env.PORT || 8787);
  if (await portInUse(port)) {
    console.log(`[show] A show server is already answering on port ${port}. Nothing to ${buildOnly ? "rebuild" : "start"}.`);
    return;
  }
  if (isDistStale()) {
    console.log(`[show] The built app is older than the source; rebuilding${buildOnly ? "." : " once before start."}`);
    const next = `${DIST}.next`;
    fs.rmSync(next, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, "node_modules", "vite", "bin", "vite.js"), "build", "--outDir", "dist.next", "--emptyOutDir"],
      { cwd: ROOT, stdio: "inherit", env: process.env }
    );
    if (result.status !== 0 || !fs.existsSync(path.join(next, "index.html"))) {
      fs.rmSync(next, { recursive: true, force: true });
      console.error("[show] Build failed, so the existing build and show server were left untouched. Fix the error and run npm run show again.");
      process.exit(result.status || 1);
    }
    installBuild(next);
  } else if (buildOnly) {
    console.log("[show] The built app is already current.");
  }
  if (buildOnly) return;
  const child = spawn(process.execPath, [path.join(ROOT, "server", "sync-server.mjs")], {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  child.on("exit", (code) => process.exit(code ?? 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
