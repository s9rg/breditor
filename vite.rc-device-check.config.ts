// Production build of the release-candidate device check page (experiments/rc-device-check/).
// It bundles the workspace @breditor/editor and @breditor/experimental-rich-content builds, including the
// packaged rich Wasm runtime. `npm run rc:device-check:build` builds those packages first.
import { defineConfig } from "vite";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = realpathSync(fileURLToPath(new URL(".", import.meta.url)));
const git = (...args: string[]) => execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trim();

export default defineConfig({
  root: resolve(repository, "experiments/rc-device-check"),
  base: "./",
  plugins: [{
    name: "rc-device-check-build-info",
    apply: "build",
    generateBundle() {
      const builtCommit = git("rev-parse", "HEAD");
      const builtDirty = git("status", "--porcelain", "--untracked-files=no").length > 0;
      this.emitFile({ type: "asset", fileName: "rc-build.json",
        source: JSON.stringify({ builtCommit, builtDirty, builtAt: new Date().toISOString() }) });
    },
  }],
  build: { outDir: resolve(repository, "target/rc-device-check/dist"), emptyOutDir: true,
    modulePreload: { polyfill: false }, target: "es2022", chunkSizeWarningLimit: 2048 },
});
