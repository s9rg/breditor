import { expect, test as base } from "@playwright/test";
import { attachSelectionU32Candidate } from "./diagnostics/attach_selection_u32_candidate";
import {
  attachStartupProvenance, attachStartupRejections, observeStartupScripts,
} from "./diagnostics/attach_startup_provenance";

const test = base.extend<{
  restoreIterations: number;
  productionSelectionProbe: boolean;
  startupDiagnostics: boolean;
  startupScripts: ReadonlySet<string> | undefined;
}>({
  restoreIterations: [3_000, { option: true }],
  productionSelectionProbe: [false, { option: true }],
  startupDiagnostics: [false, { option: true }],
  startupScripts: [async ({ page, baseURL, startupDiagnostics, productionSelectionProbe }, use) => {
    const observed = startupDiagnostics && productionSelectionProbe && baseURL !== undefined
      ? observeStartupScripts(page, baseURL)
      : undefined;
    await use(observed);
  }, { auto: true }],
});

test.afterEach(async ({ page, baseURL, startupDiagnostics, startupScripts }, testInfo) => {
  await attachSelectionU32Candidate(page, testInfo);
  if (!startupDiagnostics || testInfo.status === testInfo.expectedStatus) return;

  // Capture independently even if the browser or one attachment is unavailable.
  const capture = startupScripts === undefined || baseURL === undefined
    ? undefined
    : attachStartupProvenance(baseURL, startupScripts, testInfo).catch(() =>
      testInfo.attach("startup-diagnostic-provenance-unavailable.json", {
        body: JSON.stringify({ status: "unavailable" }), contentType: "application/json",
      }));
  await Promise.allSettled([attachStartupRejections(page, testInfo, startupScripts === undefined), capture]);
});

const scenarios = [
  {
    title: "restored selection coordinates retain presence, zero offsets, and direction",
    mode: "restore",
    readsPerIteration: 3,
  },
  { title: "fresh document startup projects the exact seed", mode: "fresh", readsPerIteration: 1 },
] as const;

for (const scenario of scenarios) {
  test(scenario.title, async ({ page, restoreIterations, productionSelectionProbe, startupDiagnostics }, testInfo) => {
    // Stress configurations use the same oracle and browser limits.
    const iterations = scenario.mode === "fresh" ? 160 : restoreIterations;
    expect(Number.isSafeInteger(iterations) && iterations > 0 && iterations <= 10_000).toBe(true);
    const name = scenario.mode === "fresh" ? "breditorFreshDocumentProbe" : "breditorSelectionProbe";
    await page.goto(productionSelectionProbe ? "/" : "/selection-production/");
    await page.waitForFunction((entry) => entry in window, name);
    const result = await page.evaluate(({ iterations, name }) => {
      const fixture = window as unknown as Record<string,
        typeof import("./harness/selection_restore_probe").probeRestoredSelections>;
      const probe = fixture[name];
      if (typeof probe !== "function") throw new Error(`Missing browser probe: ${name}`);
      return probe(iterations);
    }, { iterations, name });
    const diagnostic = await page.evaluate(() => {
      const fixture = window as unknown as { breditorStartupDiagnostics?: () => unknown };
      return fixture.breditorStartupDiagnostics?.() ?? null;
    });
    if (startupDiagnostics) {
      expect(diagnostic).toMatchObject({
        format: "breditor/startup-rejections", version: 1, events: [], omitted: 0,
      });
      const mapping = await page.request.get("/startup-diagnostic-map.json");
      expect(mapping.ok(), "all startup diagnostic modules must be installed").toBe(true);
      const manifest = await mapping.json() as { modules: Record<string, unknown> };
      expect(Object.keys(manifest.modules).sort()).toEqual([
        "wasm_document_json.js", "wasm_engine_bootstrap.js", "wasm_profile_descriptor.js",
        "wasm_projection_adapter.js", "wasm_selection_adapter.js", "wasm_session_checkpoint.js",
      ]);
    }
    else expect(diagnostic).toBeNull();
    expect(result).toEqual({ iterations, reads: iterations * scenario.readsPerIteration });
  });
}
