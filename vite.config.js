import { cp, readFile, writeFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { defineConfig } from "vite";

function copyShowPublicAssets() {
  const omitted = new Set([
    "assets/audio.mpeg",
    "assets/audio.mp3",
    "assets/ise-dept-logo-clean.png",
    "assets/sjbit-logo-clean.png",
    "audio/themes/standby/royal_loop.ogg",
  ]);
  let config;
  return {
    name: "copy-show-public-assets",
    apply: "build",
    configResolved(resolved) { config = resolved; },
    async writeBundle(options) {
      if (!config.publicDir) return;
      const outDir = resolve(config.root, options.dir || config.build.outDir);
      await cp(config.publicDir, outDir, {
        recursive: true,
        filter: (source) => !omitted.has(relative(config.publicDir, source).split(sep).join("/")),
      });
      // Change only the deployed path; keep the owner manifest and all settings intact.
      const manifestPath = resolve(outDir, "audio-manifest.json");
      const manifest = await readFile(manifestPath, "utf8");
      const deployed = manifest.replace(
        /("path"\s*:\s*")\/audio\/themes\/standby\/royal_loop\.ogg(")/g,
        "$1/assets/audio/royal_loop.ogg$2",
      );
      if (deployed !== manifest) await writeFile(manifestPath, deployed, "utf8");
    },
  };
}

export default defineConfig({
  plugins: [copyShowPublicAssets()],
  server: {
    host: true,
    port: 5173,
    // The show server owns /api; Vite only proxies so `npm run dev` keeps HMR.
    proxy: {
      "/api": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
    },
  },
  build: {
    copyPublicDir: false,
    outDir: "dist",
    emptyOutDir: true,
  },
});
