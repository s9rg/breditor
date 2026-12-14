import { fileURLToPath } from "node:url";
import { mergeConfig, type Plugin } from "vite";
import base from "./vite.selection-stress.config";
import { instrumentStartupModule, startupDiagnosticModuleCount } from "./tests/browser/diagnostics/startup_instrumentation";

import { startupManifest, startupMapPath, startupProvenancePath } from "./tests/browser/diagnostics/startup_provenance";

const recorder = fileURLToPath(new URL("./tests/browser/diagnostics/startup_recorder.ts", import.meta.url));
const projectionControl = fileURLToPath(new URL("./tests/browser/harness/startup_projection_control.ts", import.meta.url));
const manifest = new Map<string, unknown>();

const diagnosticPlugin: Plugin = {
  name: "breditor-startup-diagnostics", enforce: "pre",
  transform(code, id) {
    if (id.endsWith("/harness/selection-production/main.ts")) {
      return `import { readStartupRejections } from ${JSON.stringify(recorder)};\n${code}\nObject.assign(window, {
        breditorStartupDiagnostics: readStartupRejections,
        breditorStartupProjectionControl: async (control) =>
          (await import(${JSON.stringify(projectionControl)})).probeStartupProjectionRejection(control),
      });`;
    }
    const instrumented = instrumentStartupModule(code, id, recorder);
    if (instrumented === null) return null;
    manifest.set(id.split("/").at(-1)!, { sourceSha256: instrumented.sourceSha256, sites: instrumented.sites });
    return { code: instrumented.code, map: null };
  },
  generateBundle: {
    order: "post",
    handler(_options, bundle) {
      if (manifest.size !== startupDiagnosticModuleCount) {
        throw new Error(`Expected ${startupDiagnosticModuleCount} boundary diagnostic modules, found ${manifest.size}`);
      }
      const map = JSON.stringify({ version: 1, modules: Object.fromEntries([...manifest.keys()].sort().map(name => [name, manifest.get(name)])) });
      const emitted = new Map([[startupMapPath, map]]);
      const entries: string[] = [];
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk") continue;
        emitted.set(item.fileName, item.code);
        if (item.isEntry) entries.push(item.fileName);
      }
      if (entries.length !== 1) throw new Error("Expected one startup diagnostic entry chunk");
      this.emitFile({ type: "asset", fileName: startupMapPath, source: map });
      this.emitFile({ type: "asset", fileName: startupProvenancePath,
        source: JSON.stringify(startupManifest(entries[0]!, emitted), null, 2) });
    },
  },
};

/** Opt-in investigation build only. Public packages and normal builds are untouched. */
export default mergeConfig(base, {
  plugins: [diagnosticPlugin],
  build: { outDir: fileURLToPath(new URL("./target/startup-diagnostics", import.meta.url)) },
});
