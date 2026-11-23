import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDistStale, newestMtime } from "../scripts/show.mjs";

const roots = [];
const day = 24 * 60 * 60 * 1000;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "utsav-show-launcher-"));
  roots.push(root);
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "public"));
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "index.html"), "");
  writeFileSync(join(root, "vite.config.js"), "");
  writeFileSync(join(root, "package.json"), "");
  writeFileSync(join(root, "src", "main.js"), "");
  writeFileSync(join(root, "public", "asset.png"), "");
  writeFileSync(join(root, "dist", "index.html"), "");
  return root;
}

const at = (date) => new Date(Date.now() - date);

afterEach(() => {
  while (roots.length) rmSync(roots.pop(), { recursive: true, force: true });
});

describe("show launcher freshness", () => {
  it("starts without a rebuild when dist is at least as new as the source", () => {
    const root = fixture();
    for (const name of ["index.html", "vite.config.js", "package.json", "src/main.js", "public/asset.png"]) {
      utimesSync(join(root, name), at(day), at(day));
    }
    utimesSync(join(root, "dist/index.html"), at(day / 2), at(day / 2));
    expect(isDistStale(root)).toBe(false);
  });

  it("rebuilds when a source or public file changed after the build", () => {
    const root = fixture();
    for (const name of ["index.html", "vite.config.js", "package.json", "src/main.js", "public/asset.png"]) {
      utimesSync(join(root, name), at(day), at(day));
    }
    utimesSync(join(root, "dist/index.html"), at(day / 2), at(day / 2));
    utimesSync(join(root, "src/main.js"), at(0), at(0));
    expect(isDistStale(root)).toBe(true);
  });

  it("treats a missing dist as stale and tolerates missing optional inputs", () => {
    const root = fixture();
    rmSync(join(root, "dist/index.html"));
    expect(isDistStale(root)).toBe(true);
    expect(newestMtime(join(root, "src/missing.js"))).toBe(0);
  });
});
